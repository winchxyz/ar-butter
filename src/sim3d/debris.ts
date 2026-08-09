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
 * - **Retire on sleep.** Once a body sleeps, its final matrix is frozen into the
 *   BatchedMesh and the body is removed from the world. Debris then costs one
 *   matrix and nothing in physics, so the tray can accumulate indefinitely.
 *   Measured: awake step cost rises from 0.65 ms p95 at 32 bodies to 3.36 ms at
 *   128, but asleep it is 0.002 ms at any count.
 */
import type RAPIER from '@dimforge/rapier3d-compat'
import { Quaternion, Vector3 } from 'three'

/** Above this many awake bodies, new debris is retired immediately on landing. */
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
  private readonly bodies = new Map<number, RigidBody>()
  /** Shards whose body has been retired; their matrix is frozen where it fell. */
  private readonly retired = new Set<number>()
  /** Shards knocked clean out of the play area. Not drawn at all any more. */
  private readonly lost = new Set<number>()
  private trayY = 0
  private lastSpeed = new Map<number, number>()
  /** Kinematic stand-in for the stick, so debris does not fall through it. */
  private obstacle: RigidBody | null = null
  private readonly obstacleHalf = new Vector3()

  readonly landings: DebrisLanding[] = []

  get ready(): boolean {
    return this.world !== null
  }

  get awakeCount(): number {
    return this.bodies.size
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
   * Retiring the oldest is the right trade: it has been settling longest, so it
   * is the one most likely to already be at rest.
   */
  private makeRoom(): void {
    const world = this.world
    if (!world) return
    const oldest = this.bodies.keys().next()
    if (oldest.done) return
    const body = this.bodies.get(oldest.value)!
    world.removeRigidBody(body)
    this.bodies.delete(oldest.value)
    this.lastSpeed.delete(oldest.value)
    this.retired.add(oldest.value)
  }

  spawn(s: DebrisSpawn): boolean {
    const world = this.world
    const rapier = this.rapier
    if (!world || !rapier) return false
    if (this.bodies.has(s.shardIndex) || this.retired.has(s.shardIndex)) return false
    if (this.bodies.size >= MAX_AWAKE) this.makeRoom()

    const collider = rapier.ColliderDesc.convexHull(s.hull)
    if (!collider) return false
    collider.setDensity(900).setRestitution(0.1).setFriction(0.7)

    const body = world.createRigidBody(
      rapier.RigidBodyDesc.dynamic()
        .setTranslation(s.position.x, s.position.y, s.position.z)
        .setRotation({ x: s.quaternion.x, y: s.quaternion.y, z: s.quaternion.z, w: s.quaternion.w })
        .setLinvel(s.velocity.x, s.velocity.y, s.velocity.z)
        .setAngvel({ x: s.angular.x, y: s.angular.y, z: s.angular.z })
        // A plate that has just let go should flick away, not slide limply.
        .setLinearDamping(0.15)
        .setAngularDamping(0.4),
    )
    world.createCollider(collider, body)
    this.bodies.set(s.shardIndex, body)
    this.lastSpeed.set(s.shardIndex, s.velocity.length())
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

    for (const [shardIndex, body] of this.bodies) {
      const t = body.translation()
      const r = body.rotation()
      _p.set(t.x, t.y, t.z)
      _q.set(r.x, r.y, r.z, r.w)
      writeFrame(shardIndex, _p, _q)

      const v = body.linvel()
      const speed = Math.hypot(v.x, v.y, v.z)
      const prev = this.lastSpeed.get(shardIndex) ?? 0
      // A sharp drop in speed is an impact — that is the click when a piece
      // lands, and it is a far better trigger than a contact-event callback
      // because it scales with how hard the piece actually hit.
      if (prev > 0.25 && speed < prev * 0.4) {
        this.landings.push({ shardIndex, speed: prev, areaMm2: 0 })
      }
      this.lastSpeed.set(shardIndex, speed)

      // Off the edge of the world. The ground is a finite slab with no walls —
      // deliberately, since a bowl turns into a jammed pile — so anything swept
      // past its rim free-falls forever. Measured before this: a piece knocked
      // off the tray was 65 metres down four seconds later, still being drawn.
      // Cull it rather than tracking a body that can never come back.
      const gone =
        t.y < this.trayY - 0.05 ||
        Math.abs(t.x) > PLAY_HALF ||
        Math.abs(t.z) > PLAY_HALF
      if (gone) {
        world.removeRigidBody(body)
        this.bodies.delete(shardIndex)
        this.lastSpeed.delete(shardIndex)
        this.retired.add(shardIndex)
        this.lost.add(shardIndex)
        continue
      }

      if (body.isSleeping() || this.bodies.size > MAX_AWAKE * 2) {
        world.removeRigidBody(body)
        this.bodies.delete(shardIndex)
        this.retired.add(shardIndex)
        this.lastSpeed.delete(shardIndex)
      }
    }
  }

  /** True when this shard should keep being driven by physics. */
  isLive(shardIndex: number): boolean {
    return this.bodies.has(shardIndex)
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
    const body = this.bodies.get(shardIndex)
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
   */
  revive(
    shardIndex: number,
    hull: Float32Array,
    position: Vector3,
    quaternion: Quaternion,
    velocity: Vector3,
  ): boolean {
    if (this.bodies.has(shardIndex)) return false
    if (this.bodies.size >= MAX_AWAKE) return false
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
   * Track the stick itself as a kinematic box, so debris rests against it and
   * can be swept off it instead of falling straight through the object it came
   * from. An axis-aligned box is a coarse stand-in for a deforming lofted
   * superellipse, but the alternative on offer was no collider at all.
   */
  syncObstacle(centre: Vector3, half: Vector3): void {
    const world = this.world
    const rapier = this.rapier
    if (!world || !rapier) return
    if (!this.obstacle) {
      this.obstacle = world.createRigidBody(
        rapier.RigidBodyDesc.kinematicPositionBased().setTranslation(centre.x, centre.y, centre.z),
      )
      world.createCollider(
        rapier.ColliderDesc.cuboid(half.x, half.y, half.z).setFriction(0.8).setRestitution(0.05),
        this.obstacle,
      )
      this.obstacleHalf.copy(half)
      return
    }
    this.obstacle.setNextKinematicTranslation({ x: centre.x, y: centre.y, z: centre.z })
  }

  get atCapacity(): boolean {
    return this.bodies.size >= MAX_AWAKE
  }

  reset(): void {
    const world = this.world
    if (world) for (const body of this.bodies.values()) world.removeRigidBody(body)
    if (world && this.obstacle) world.removeRigidBody(this.obstacle)
    this.obstacle = null
    this.bodies.clear()
    this.retired.clear()
    this.lost.clear()
    this.lastSpeed.clear()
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
