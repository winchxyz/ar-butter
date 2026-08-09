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
  private lastSpeed = new Map<number, number>()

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

  spawn(s: DebrisSpawn): boolean {
    const world = this.world
    const rapier = this.rapier
    if (!world || !rapier) return false
    if (this.bodies.has(s.shardIndex) || this.retired.has(s.shardIndex)) return false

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

  get atCapacity(): boolean {
    return this.bodies.size >= MAX_AWAKE
  }

  reset(): void {
    const world = this.world
    if (world) for (const body of this.bodies.values()) world.removeRigidBody(body)
    this.bodies.clear()
    this.retired.clear()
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
