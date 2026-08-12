/**
 * Rigid-body debris: broken plates that tumble, land and stay.
 *
 * Rapier 0.20 specifically. 0.12 (which `@types/three` drags in as a typings
 * dependency) is unusable here and it is not a style preference: a 6 mm x 0.9 mm
 * convex plate at true metric scale gets launched metres into the air on contact
 * and never settles. Spheres at the same scale are fine — it is specifically
 * thin convex hulls.
 *
 * Two rules keep the cost flat:
 *
 * - **One hull per shard, never one per component.** Over an 11 mm chord on the
 *   13.75 mm-radius stick the sagitta is ~0.91 mm, comparable to the entire
 *   shell thickness, so a single hull spanning a curved multi-plate piece would
 *   visibly float above the surface it is supposed to be resting on.
 *
 *   This is NOT an argument against one BODY per component, and the difference
 *   is the whole of `spawnCompound`. A compound body carries N colliders, each
 *   still the plate's own hull, placed in the parent's frame — so the sagitta
 *   error is exactly zero and a six-plate sheet still lands as a sheet. What
 *   the rule forbids is one hull SPANNING the plates, which is a different
 *   thing entirely.
 * - **Retire on sleep.** Once a body sleeps, its final matrix is frozen into the
 *   BatchedMesh and the body is removed from the world. Debris then costs one
 *   matrix and nothing in physics, so the tray can accumulate indefinitely.
 *   Measured: awake step cost rises from 0.65 ms p95 at 32 bodies to 3.36 ms at
 *   128, but asleep it is 0.002 ms at any count.
 */
import type RAPIER from '@dimforge/rapier3d-compat'
import { Quaternion, Vector3 } from 'three'

/**
 * Above this many awake PIECES, new debris is retired immediately on landing.
 *
 * Pieces, not plates, since a released sheet is one body however many plates it
 * holds. That is strictly cheaper than the old per-plate count: the same wax
 * coming off the object now costs fewer bodies, never more.
 */
const MAX_AWAKE = 32

/**
 * Ceiling on how fast a nudged plate may end up going, m/s, and on its spin.
 *
 * Not a polish detail — without it the feature is unusable. `nudge` applies an
 * impulse per call and a contact resting inside a pile calls it every substep,
 * so the energy compounds with nothing to stop it: measured, sweeping a finger
 * through 15 pieces for 0.75 s sent every one of them 61 to 118 METRES away.
 * Clamping the impulse instead would not fix it, because the problem is the
 * accumulation over calls, not the size of any one of them. Clamp the state.
 */
const MAX_NUDGE_SPEED = 1.2
const MAX_NUDGE_SPIN = 25

/**
 * Height above the tray below which a resting plate counts as grounded.
 *
 * A plate is about 2 mm thick and lands at a tilt, so a few millimetres of
 * clearance is ordinary; 8 mm is comfortably above that and far below the
 * ~20 mm at which a plate would be sitting on top of the stick.
 */
const ALOFT = 0.008

/** Half-width of the area a piece may end up in before it counts as lost. */
const PLAY_HALF = 0.2

export interface DebrisSpawn {
  shardIndex: number
  hull: Float32Array
  position: Vector3
  quaternion: Quaternion
  velocity: Vector3
  angular: Vector3
  areaMm2: number
}

/** One plate of a released piece, with where it sits at the moment of release. */
export interface CompoundMember {
  shardIndex: number
  hull: Float32Array
  position: Vector3
  quaternion: Quaternion
}

export interface DebrisCompound {
  members: CompoundMember[]
  velocity: Vector3
  angular: Vector3
  areaMm2: number
}

/**
 * A released piece: ONE rigid body, one collider per plate.
 *
 * Without this the whole sheet-cutting change passes every size gate and still
 * ships chips. Detachment used to be per plate, and each plate got an
 * independent pop along its own normal and an independent random spin on three
 * axes — so a six-plate sheet separated into six chips on the frame it left the
 * object, and nobody could see that it had ever been a sheet.
 */
interface Piece {
  body: RigidBody
  members: Array<{ shardIndex: number; offset: Vector3; rotation: Quaternion }>
  /** Speed last step, for the impact detection that makes the landing click. */
  lastSpeed: number
  areaMm2: number
}

export interface DebrisLanding {
  shardIndex: number
  /** Impact speed, m/s. Drives the click when a piece hits the tray. */
  speed: number
  areaMm2: number
}

type World = RAPIER.World
type RigidBody = RAPIER.RigidBody

export class Debris {
  private world: World | null = null
  private rapier: typeof RAPIER | null = null
  /** Live pieces, oldest first — `makeRoom` relies on the order. */
  private readonly pieces: Piece[] = []
  /** Which piece a shard belongs to, for O(1) isLive/nudge. */
  private readonly pieceOf = new Map<number, Piece>()
  /** Shards whose body has been retired; their matrix is frozen where it fell. */
  private readonly retired = new Set<number>()
  /** Shards knocked clean out of the play area. Not drawn at all any more. */
  private readonly lost = new Set<number>()
  private trayY = 0
  /** The tray slab, kept so a room without one can drop it. */
  private groundBody: unknown = null
  /** Half-width of the region a piece may occupy before it is culled, metres. */
  private playHalf = PLAY_HALF
  /** How far below the tray a piece falls before it is given up on, metres. */
  private cullBelow = 0.05
  /** Kinematic stand-in for the stick, so debris does not fall through it. */
  /** One kinematic box per PIECE of the object. See syncObstacles. */
  private readonly obstacles: RigidBody[] = []
  private obstacleGeneration = -1

  readonly landings: DebrisLanding[] = []

  get ready(): boolean {
    return this.world !== null
  }

  get awakeCount(): number {
    return this.pieces.length
  }

  /** Bodies carrying this shard. One, once it has been released as a piece. */
  bodyCountFor(shardIndices: readonly number[]): number {
    const seen = new Set<Piece>()
    for (const i of shardIndices) {
      const piece = this.pieceOf.get(i)
      if (piece) seen.add(piece)
    }
    return seen.size
  }

  /** Colliders across the bodies carrying these shards — one per plate. */
  colliderCountFor(shardIndices: readonly number[]): number {
    const seen = new Set<Piece>()
    for (const i of shardIndices) {
      const piece = this.pieceOf.get(i)
      if (piece) seen.add(piece)
    }
    let n = 0
    for (const piece of seen) n += piece.body.numColliders()
    return n
  }

  /**
   * Load the WASM and build the world. Rapier's compat build inlines its WASM as
   * base64, so this needs no extra network fetch and works offline.
   */
  async init(trayY: number): Promise<void> {
    const mod = await import('@dimforge/rapier3d-compat')
    const rapier = (mod.default ?? mod) as unknown as typeof RAPIER
    await rapier.init()
    this.rapier = rapier

    // lengthUnit stays at its default 1.0. Counter-intuitively, setting it to
    // the shard size makes settling markedly worse.
    this.world = new rapier.World({ x: 0, y: -9.81, z: 0 })

    // Sunk by its own half-thickness so the collider's TOP FACE lands exactly on
    // trayY. Centring the cuboid on trayY instead put the surface pieces rest on
    // 5 mm above the drawn tray, so every landed shard floated over the plane it
    // was supposed to be lying on.
    const HALF = 0.005
    this.trayY = trayY
    const ground = this.world.createRigidBody(
      rapier.RigidBodyDesc.fixed().setTranslation(0, trayY - HALF, 0),
    )
    // Flat and wide, with no bowl and no walls: a jammed pile is the absorbing
    // failure state, far more than raw body count.
    this.world.createCollider(
      rapier.ColliderDesc.cuboid(0.5, HALF, 0.5).setFriction(0.9).setRestitution(0.05),
      ground,
    )
    this.groundBody = ground

    // TELL RAPIER HOW BIG THINGS ARE HERE.
    //
    // Its tolerances are normalised against `lengthUnit`, which defaults to 1 —
    // one metre, the scale of a crate or a person. Everything in this world is a
    // wax plate about 11 mm across and 0.9 mm thick, so the default allowed
    // linear error of 0.005 works out LARGER THAN A PLATE IS THICK. A centimetre
    // is the right unit here and takes it to 0.05 mm, well under the thickness
    // rather than well over it.
    //
    // RESEARCH-05 section 6 predicts that bodies then never sleep and one sinks
    // through the tray, and MEASURED, that does not happen: a single plate
    // dropped on the tray sleeps at 0.62 s either way, and a 24-plate pile has
    // all 24 asleep and none through the floor at both settings. What the fix
    // actually buys is contact accuracy — deepest penetration into the tray goes
    // from 0.048 mm to 0.021 mm. Worth having, and worth not overclaiming.
    this.world.integrationParameters.lengthUnit = 0.01
  }

  /**
   * Take the tray away, for a room that has one of its own.
   *
   * With the studio tray hidden the slab is still there and still catching wax:
   * plates would settle into a neat layer 31 mm below the middle of the player's
   * kitchen, resting on nothing. Falling out of frame is both the honest
   * behaviour and the better one — you crack wax off something and it drops away
   * — so the collider goes and the cull distance grows to let a piece leave the
   * picture before it is given up on. The frame is 325 mm tall at the assumed
   * hand distance, so 350 mm of fall clears it.
   */
  setGrounded(on: boolean, playHalf = PLAY_HALF, cullBelow = 0.05): void {
    this.playHalf = playHalf
    this.cullBelow = cullBelow
    const world = this.world as { removeRigidBody?: (b: unknown) => void } | null
    if (!on && this.groundBody && world?.removeRigidBody) {
      world.removeRigidBody(this.groundBody)
      this.groundBody = null
    }
  }

  /**
   * Retire the longest-awake body to make room for a new one.
   *
   * Refusing the spawn instead was catastrophic and not obviously so: `detach`
   * promoted the plate to FALLING regardless, and a FALLING plate with no body
   * is drawn from its break point — so past the cap, every further plate froze
   * in mid-air beside the object. Measured, shedding the whole shell left 86 of
   * 150 plates hanging at up to +7 mm with the tray at -31 mm.
   *
   * Retiring the oldest GROUNDED body is the right trade: it has been settling
   * longest, so it is the one most likely to be at rest, and the ground is the
   * one support that cannot walk away. Retiring by age alone freezes plates that
   * are still in the air or perched on the stick, and a perch moves — measured
   * after a tear, 33 plates hung 50 mm over the tray with nothing beneath them.
   * If every body is aloft there is nothing safe to freeze, so the spawn is
   * refused instead and the caller leaves the plate attached.
   */
  private makeRoom(): boolean {
    const world = this.world
    if (!world) return false
    for (const piece of this.pieces) {
      if (piece.body.translation().y >= this.trayY + ALOFT) continue
      this.retire(piece)
      return true
    }
    return false
  }

  /** Take a piece out of the world, freezing every plate of it where it lies. */
  private retire(piece: Piece, lost = false): void {
    this.world?.removeRigidBody(piece.body)
    const at = this.pieces.indexOf(piece)
    if (at >= 0) this.pieces.splice(at, 1)
    for (const m of piece.members) {
      this.pieceOf.delete(m.shardIndex)
      this.retired.add(m.shardIndex)
      if (lost) this.lost.add(m.shardIndex)
    }
  }

  spawn(s: DebrisSpawn): boolean {
    return this.spawnCompound({
      members: [
        {
          shardIndex: s.shardIndex,
          hull: s.hull,
          position: s.position,
          quaternion: s.quaternion,
        },
      ],
      velocity: s.velocity,
      angular: s.angular,
      areaMm2: s.areaMm2,
    })
  }

  /**
   * Release a whole component as ONE body with one collider per plate.
   *
   * The body sits at the centroid of its plates and is world-aligned, so each
   * collider's offset is just its plate's world position minus that centroid
   * and its rotation is the plate's own. Rapier derives mass and inertia from
   * the colliders, so a wide flat sheet gets a wide flat sheet's inertia and
   * tumbles like one.
   *
   * Verified against the shipped Rapier 0.20: `world.createCollider(desc, body)`
   * is callable repeatedly against one body, `ColliderDesc.setTranslation` and
   * `setRotation` place each collider in the parent's frame, and
   * `RigidBody.numColliders()` confirms the many-per-body relation.
   */
  spawnCompound(s: DebrisCompound): boolean {
    const world = this.world
    const rapier = this.rapier
    if (!world || !rapier) return false

    const members = s.members.filter(
      (m) => !this.pieceOf.has(m.shardIndex) && !this.retired.has(m.shardIndex),
    )
    if (!members.length) return false
    if (this.pieces.length >= MAX_AWAKE && !this.makeRoom()) return false

    // Build every collider BEFORE touching the world, so a hull Rapier refuses
    // cannot leave a half-built body behind.
    const descs: Array<{ member: CompoundMember; desc: RAPIER.ColliderDesc }> = []
    const centre = new Vector3()
    for (const m of members) {
      const desc = rapier.ColliderDesc.convexHull(m.hull)
      if (!desc) continue
      desc.setDensity(900).setRestitution(0.1).setFriction(0.7)
      descs.push({ member: m, desc })
      centre.add(m.position)
    }
    if (!descs.length) return false
    centre.multiplyScalar(1 / descs.length)

    const body = world.createRigidBody(
      rapier.RigidBodyDesc.dynamic()
        .setTranslation(centre.x, centre.y, centre.z)
        .setLinvel(s.velocity.x, s.velocity.y, s.velocity.z)
        .setAngvel({ x: s.angular.x, y: s.angular.y, z: s.angular.z })
        // A piece that has just let go should flick away, not slide limply.
        .setLinearDamping(0.15)
        .setAngularDamping(0.4),
    )

    const piece: Piece = {
      body,
      members: [],
      lastSpeed: s.velocity.length(),
      areaMm2: s.areaMm2,
    }
    for (const { member, desc } of descs) {
      const offset = new Vector3().subVectors(member.position, centre)
      const rotation = member.quaternion.clone()
      desc.setTranslation(offset.x, offset.y, offset.z)
      desc.setRotation({ x: rotation.x, y: rotation.y, z: rotation.z, w: rotation.w })
      world.createCollider(desc, body)
      piece.members.push({ shardIndex: member.shardIndex, offset, rotation })
      this.pieceOf.set(member.shardIndex, piece)
    }
    this.pieces.push(piece)
    return true
  }

  /**
   * Advance the world and write each live body's transform into `frames`.
   * Bodies that have gone to sleep are retired, leaving their last matrix.
   */
  step(dt: number, writeFrame: (shardIndex: number, p: Vector3, q: Quaternion) => void): void {
    const world = this.world
    if (!world) return

    world.timestep = Math.min(dt, 1 / 30)
    world.step()
    this.landings.length = 0

    // A snapshot, because retiring a piece splices the array underneath us.
    for (const piece of [...this.pieces]) {
      const body = piece.body
      const t = body.translation()
      const r = body.rotation()
      _bodyP.set(t.x, t.y, t.z)
      _bodyQ.set(r.x, r.y, r.z, r.w)

      // Each plate is drawn at the body's transform composed with the offset it
      // held at the moment of release, so a sheet stays a sheet.
      for (const m of piece.members) {
        _p.copy(m.offset).applyQuaternion(_bodyQ).add(_bodyP)
        _q.copy(_bodyQ).multiply(m.rotation)
        writeFrame(m.shardIndex, _p, _q)
      }

      const v = body.linvel()
      const speed = Math.hypot(v.x, v.y, v.z)
      const prev = piece.lastSpeed
      // A sharp drop in speed is an impact — that is the click when a piece
      // lands, and it is a far better trigger than a contact-event callback
      // because it scales with how hard the piece actually hit. One click per
      // PIECE: a sheet hitting the tray is one sound, not six.
      if (prev > 0.25 && speed < prev * 0.4) {
        this.landings.push({
          shardIndex: piece.members[0]!.shardIndex,
          speed: prev,
          areaMm2: piece.areaMm2,
        })
      }
      piece.lastSpeed = speed

      // Off the edge of the world. The ground is a finite slab with no walls —
      // deliberately, since a bowl turns into a jammed pile — so anything swept
      // past its rim free-falls forever. Measured before this: a piece knocked
      // off the tray was 65 metres down four seconds later, still being drawn.
      // Cull it rather than tracking a body that can never come back.
      const gone =
        t.y < this.trayY - this.cullBelow ||
        Math.abs(t.x) > this.playHalf ||
        Math.abs(t.z) > this.playHalf
      if (gone) {
        this.retire(piece, true)
        continue
      }

      // Retiring freezes a plate's matrix where it lies, forever. That is only
      // safe once it is lying on the GROUND, which is the one support that
      // cannot walk away. A plate that came to rest on the butter is resting on
      // a kinematic box that moves — and measured after a tear, 21 detached
      // plates hung 50 mm above the tray, asleep, because the butter they were
      // sitting on had been pulled out from under them and nothing was left in
      // the world to notice.
      const grounded = t.y < this.trayY + ALOFT
      if (grounded && (body.isSleeping() || this.pieces.length > MAX_AWAKE * 2)) {
        this.retire(piece)
      }
    }
  }

  /** True when this shard should keep being driven by physics. */
  isLive(shardIndex: number): boolean {
    return this.pieceOf.has(shardIndex)
  }

  /** True once a piece has left the play area and should stop being drawn. */
  isLost(shardIndex: number): boolean {
    return this.lost.has(shardIndex)
  }

  /**
   * Shove a body that is still awake. Returns false if it is not live, so the
   * caller can fall back to `revive`.
   */
  nudge(shardIndex: number, direction: Vector3, strength: number): boolean {
    const body = this.pieceOf.get(shardIndex)?.body
    if (!body) return false
    body.wakeUp()
    // An impulse, scaled by the body's own mass so a big slab and a chip react
    // alike to the same flick — the alternative sends small pieces to orbit.
    const m = body.mass()
    body.applyImpulse(
      { x: direction.x * strength * m, y: direction.y * strength * m, z: direction.z * strength * m },
      true,
    )
    this.clampMotion(body)
    return true
  }

  private clampMotion(body: RigidBody): void {
    const v = body.linvel()
    const speed = Math.hypot(v.x, v.y, v.z)
    if (speed > MAX_NUDGE_SPEED) {
      const k = MAX_NUDGE_SPEED / speed
      body.setLinvel({ x: v.x * k, y: v.y * k, z: v.z * k }, true)
    }
    const w = body.angvel()
    const spin = Math.hypot(w.x, w.y, w.z)
    if (spin > MAX_NUDGE_SPIN) {
      const k = MAX_NUDGE_SPIN / spin
      body.setAngvel({ x: w.x * k, y: w.y * k, z: w.z * k }, true)
    }
  }

  /**
   * Put a retired plate back into the world so it can be knocked about again.
   *
   * Retirement DESTROYS the body — that is the whole reason a settled tray costs
   * nothing — so waking one is a fresh spawn at wherever it came to rest, not a
   * flag flip. Without this a piece is inert the moment it stops moving, which
   * is most of the time, and "the tray accumulates" quietly means "the tray
   * fills with scenery".
   *
   * Per PLATE, not per piece, even though release is per piece: what the player
   * is doing is running a finger over one bit of the wreckage. A retired sheet
   * therefore comes back one plate at a time as it is worked at, which is also
   * what picking at a settled sheet of wax does.
   */
  revive(
    shardIndex: number,
    hull: Float32Array,
    position: Vector3,
    quaternion: Quaternion,
    velocity: Vector3,
  ): boolean {
    if (this.pieceOf.has(shardIndex)) return false
    if (this.pieces.length >= MAX_AWAKE) return false
    this.retired.delete(shardIndex)
    return this.spawn({
      shardIndex,
      hull,
      position,
      quaternion,
      velocity,
      angular: new Vector3(
        (velocity.z - velocity.y) * 20,
        (velocity.x - velocity.z) * 20,
        (velocity.y - velocity.x) * 20,
      ),
      areaMm2: 0,
    })
  }

  /**
   * Track the object as one kinematic box PER PIECE, so debris rests against it
   * and can be swept off it instead of falling through what it came from.
   *
   * Per piece, not per body, and that distinction is load-bearing. A single box
   * fitted to every node spans the gap the instant the butter is torn in two,
   * and debris happily settles on the middle of it: measured after a tear, 22
   * plates lay in a row across empty air between halves 270 mm apart.
   *
   * ORIENTED with the piece, and that is the second such lesson. A world-aligned
   * box around a stick rolled about its own axis measures up to **1.65x** the
   * object's volume through the shipped twist gesture, standing 5.4 mm proud of
   * a 30 mm thickness — so wax that should sit on the butter sits above it. Both
   * defects are the same one: a box that describes the object's EXTENT rather
   * than the object.
   *
   * Rapier cannot resize a collider, so the set is rebuilt whenever the
   * partition changes — rare, and it is the only moment the sizes are wrong.
   * Rotation is not a resize, so it rides the kinematic path every frame.
   */
  syncObstacles(
    boxes: ReadonlyArray<{ centre: Vector3; half: Vector3; quat?: Quaternion }>,
    generation: number,
  ): void {
    const world = this.world
    const rapier = this.rapier
    if (!world || !rapier) return

    if (generation !== this.obstacleGeneration || this.obstacles.length !== boxes.length) {
      this.obstacleGeneration = generation
      for (const body of this.obstacles) world.removeRigidBody(body)
      this.obstacles.length = 0
      for (const box of boxes) {
        const q = box.quat ?? _identity
        const body = world.createRigidBody(
          rapier.RigidBodyDesc.kinematicPositionBased()
            .setTranslation(box.centre.x, box.centre.y, box.centre.z)
            .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }),
        )
        world.createCollider(
          rapier.ColliderDesc.cuboid(box.half.x, box.half.y, box.half.z)
            .setFriction(0.8)
            .setRestitution(0.05),
          body,
        )
        this.obstacles.push(body)
      }
      // Whatever was resting on the old boxes has just lost them.
      this.wakeAloft()
      return
    }

    let shifted = false
    for (let i = 0; i < boxes.length; i++) {
      const body = this.obstacles[i]!
      const box = boxes[i]!
      const at = body.translation()
      if (
        Math.hypot(at.x - box.centre.x, at.y - box.centre.y, at.z - box.centre.z) > 0.002
      ) {
        shifted = true
      }
      body.setNextKinematicTranslation({
        x: box.centre.x,
        y: box.centre.y,
        z: box.centre.z,
      })
      const q = box.quat ?? _identity
      // 0.9994 is about 4 degrees of turn, the same order as the 2 mm the
      // translation test uses: enough that a plate perched on the face has been
      // carried somewhere else, and not so fine that resting wax never sleeps.
      const was = body.rotation()
      if (Math.abs(was.x * q.x + was.y * q.y + was.z * q.z + was.w * q.w) < 0.9994) {
        shifted = true
      }
      body.setNextKinematicRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
    }
    // A sleeping body is not re-simulated just because the collider it was
    // touching moved away, so a plate perched on the stick would stay asleep in
    // the air while the stick walked out from under it.
    if (shifted) this.wakeAloft()
  }

  private wakeAloft(): void {
    for (const piece of this.pieces) {
      if (!piece.body.isSleeping()) continue
      if (piece.body.translation().y < this.trayY + ALOFT) continue
      piece.body.wakeUp()
    }
  }

  get atCapacity(): boolean {
    return this.pieces.length >= MAX_AWAKE
  }

  reset(): void {
    const world = this.world
    if (world) for (const piece of this.pieces) world.removeRigidBody(piece.body)
    if (world) for (const body of this.obstacles) world.removeRigidBody(body)
    this.obstacles.length = 0
    this.obstacleGeneration = -1
    this.pieces.length = 0
    this.pieceOf.clear()
    this.retired.clear()
    this.lost.clear()
    this.landings.length = 0
  }

  dispose(): void {
    this.reset()
    this.world?.free()
    this.world = null
  }
}

const _p = new Vector3()
const _q = new Quaternion()
/** For a caller that supplies no orientation — the old world-aligned box. */
const _identity = new Quaternion()
const _bodyP = new Vector3()
const _bodyQ = new Quaternion()
