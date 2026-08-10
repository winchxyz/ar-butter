/**
 * Turns tracked hands into 3D contacts and object rotation.
 *
 * The governing constraint: a single RGB camera has no trustworthy depth, so
 * nothing here uses MediaPipe's z as a position. Instead:
 *
 * - WHERE you touch is a screen-space ray from the fingertip through the camera
 *   onto the object. That is measured entirely in the image plane, which is the
 *   one thing monocular tracking is actually good at.
 * - HOW HARD you press is the apparent-hand-closure scalar the input model
 *   already derives (the hand grows on screen as it comes toward the camera),
 *   never a z coordinate.
 * - ROTATION comes from the vector BETWEEN two hands. That baseline is ~0.4 m
 *   against a palm's ~0.08 m, so it carries roughly an order of magnitude better
 *   angular signal-to-noise, and it is measured in the image plane too.
 */
import {
  Matrix4,
  Plane,
  Quaternion,
  Raycaster,
  Vector2,
  Vector3,
  type Camera,
  type Object3D,
} from 'three'
import type { InputFrame } from '../core/types'
import type { SphereContact } from '../sim3d/core'
import { handOpenness, mat3ToQuat, palmNormal, twoHandFrame } from './handPose'
import { LM } from './landmarks'

/** Fingertip collider radius, metres. */
const FINGER_RADIUS = 0.011
/** Indentation at full press. */
const MAX_DEPTH = 0.006
/** How far outside the object the chord rays start, metres. */
const CAST_BACKOFF = 0.5
/**
 * Slack on the straddle test, metres. Tracking noise on a fingertip is a few
 * millimetres; without slack the caliper would drop out of engagement whenever
 * a finger jittered a hair inside the silhouette.
 */
const STRADDLE_TOL = 0.004
/** cos(30 deg): how far a caliper may turn and still be the same caliper. */
const AXIS_HOLD_COS = 0.87
/** How open both hands must be to count as palms rather than fingers. */
const ROLL_OPENNESS = 1.4
/** A palm is a wide contact, not a point. Metres. */
const PALM_RADIUS = 0.028
/**
 * Opposed fingertip pairs, by index into `fingertips` (thumb, index, middle,
 * ring, pinky). Thumb against index is the pinch everyone reaches for first;
 * thumb against middle is the wider one people use for a bigger object.
 *
 * Deliberately not every pair: ten colliders turn any gesture into a whole-palm
 * mash, and two opposed pairs already cover both natural squeezes.
 */
const CALIPER_PAIRS: ReadonlyArray<readonly [number, number]> = [
  [0, 1],
  [0, 2],
]

export interface HandContactResult {
  contacts: SphereContact[]
  /** Rotation delta about the stick's long axis this frame, radians. */
  spinDelta: number
  /** True while both hands are tracked and driving rotation. */
  rotating: boolean
}

export class HandContactMapper {
  private readonly raycaster = new Raycaster()
  private readonly ndc = new Vector2()
  private readonly inverse = new Matrix4()
  private lastTwoHandQuat: Quaternion | null = null
  /**
   * Calipers currently around the object, and the AXIS each was opened on.
   *
   * The axis is half the identity of a caliper. Keyed on the finger pair alone,
   * a latch earned by straddling the 37 mm thickness is spent on any later pose
   * those same two fingers take — measured live: straddle vertically, close to a
   * legitimate squeeze, then lay both fingers ALONG the stick 20 mm apart and it
   * reads 20 mm of compression against the 115 mm chord and presses at the full
   * cap. In an end-to-end sweep of idle poses that leaked 270 open bonds.
   */
  private readonly engaged = new Map<number, Vector3>()

  /**
   * @param aspect stage aspect, so world-space hand x can be mapped back to NDC
   */
  map(
    frame: InputFrame,
    camera: Camera,
    target: Object3D,
    aspect: number,
  ): HandContactResult {
    const contacts: SphereContact[] = []

    // The turntable rotates, so every hit has to come back through its
    // transform. Without this, pressing only works at rotation zero and the
    // contact slides off the object as it turns.
    this.inverse.copy(target.matrixWorld).invert()

    this.cursors.length = 0

    for (const hand of frame.hands) {
      // A marker for EVERY fingertip, before the caliper runs. Only the three
      // fingers a caliper uses used to get one, and the report that came back
      // was "only the thumb, middle and index are tracked" — all twenty-one
      // landmarks were tracked all along, but a player can only believe what is
      // drawn. The caliper then upgrades its own two from `over` to `ready` or
      // `squeeze`, so the pair that matters still stands out.
      for (let f = 0; f < hand.fingertips.length; f++) {
        if (f === 0 || f === 1 || f === 2) continue
        const tip = hand.fingertips[f]
        if (!tip) continue
        const p = this.onPlane(tip.x, tip.y, camera, target, aspect, _pa)
        if (p) this.cursors.push({ point: p.clone(), state: 'off', squeeze: 0 })
      }
      for (const [a, b] of CALIPER_PAIRS) {
        this.squeeze(hand, a, b, camera, target, aspect, contacts)
      }
    }

    this.roll(frame, camera, target, aspect, contacts)

    return { contacts, ...this.rotation(frame) }
  }

  /** Forget every latched caliper. Call when the object is replaced. */
  reset(): void {
    this.engaged.clear()
    this.lastTwoHandQuat = null
  }

  /**
   * Where each tracked fingertip lands on the object, for the on-object markers.
   *
   * `state` is the whole point of these now. A caliper that must be opened
   * around the object before it will close is an invisible rule unless the
   * player can see when it is ready: without the READY state they close their
   * fingers, nothing happens, and they conclude the tracking is broken.
   *
   * - `off`    the finger line does not cross the object at all
   * - `over`   on the object, but this caliper has not been opened around it
   * - `ready`  open around it — close now and it will squeeze
   * - `squeeze` closing on it
   */
  readonly cursors: Array<{
    point: Vector3
    state: 'off' | 'over' | 'ready' | 'squeeze'
    squeeze: number
  }> = []

  /**
   * A CALIPER: two fingertips closing ACROSS the object's silhouette.
   *
   * The old model made press the apparent closure of the whole hand — how big
   * it looks, i.e. how close it is to the camera — and any fingertip over the
   * object with press above a floor pushed in. So simply holding an open palm
   * up near the camera dented the butter, which is exactly the report, and
   * there was no gesture that read as SQUEEZING at all. Deforming something by
   * moving your whole hand toward the lens is not what a squish is.
   *
   * With one camera both fingers are necessarily on the camera side, so the
   * caliper cannot straddle the object in depth. It straddles it in SCREEN
   * SPACE instead: put a finger either side of the silhouette and bring them
   * together. Compression is how far the gap has closed past the object's own
   * width along that axis, so an open hand — gap wider than the object —
   * produces exactly zero, and closing produces exactly as much as you closed.
   *
   * Entirely depth-free. Nothing here reads MediaPipe z.
   */
  private squeeze(
    hand: InputFrame['hands'][number],
    ia: number,
    ib: number,
    camera: Camera,
    target: Object3D,
    aspect: number,
    out: SphereContact[],
  ): void {
    const a = hand.fingertips[ia]
    const b = hand.fingertips[ib]
    const latchKey = hand.index * 100 + ia * 10 + ib
    if (!a || !b) {
      this.engaged.delete(latchKey)
      return
    }

    // Both fingertips on the object's own depth plane, which is where the
    // markers are drawn too — so what the player sees IS what is measured.
    const pa = this.onPlane(a.x, a.y, camera, target, aspect, _pa)
    const pb = this.onPlane(b.x, b.y, camera, target, aspect, _pb)
    if (!pa || !pb) {
      this.engaged.delete(latchKey)
      return
    }

    const ca = { point: pa.clone(), state: 'off' as const, squeeze: 0 }
    const cb = { point: pb.clone(), state: 'off' as const, squeeze: 0 }
    this.cursors.push(ca, cb)
    const mark = (state: 'off' | 'over' | 'ready' | 'squeeze'): void => {
      ;(ca as { state: string }).state = state
      ;(cb as { state: string }).state = state
    }

    _axis.copy(pb).sub(pa)
    const gap = _axis.length()
    if (gap < 1e-5) {
      this.engaged.delete(latchKey)
      return
    }
    _axis.multiplyScalar(1 / gap)

    // The object's width along the axis WHERE THE FINGERS ARE, not its global
    // extent. Measuring the global extent is what made every hand pose a crush:
    // a caliper laid along the stick compared a 25 mm finger gap against the
    // stick's 115 mm LENGTH and reported 90 mm of squeeze, and so did a hand
    // sitting off at the edge of frame, because the infinite line through two
    // fingertips passes near the object from almost anywhere. Measured before
    // this fix: a hand far to the left, above, below, or off to the right all
    // produced four contacts at the full 12 mm penetration cap, every frame.
    const span = this.chordAlong(target, _axis, pa)
    if (!span) {
      this.engaged.delete(latchKey)
      return
    }
    const chord = span.hi - span.lo
    if (chord <= 0) {
      this.engaged.delete(latchKey)
      return
    }

    const ta = pa.dot(_axis)
    const tb = pb.dot(_axis)

    // A caliper has to be OPENED AROUND the thing before it can close on it.
    // Without that latch there is no way to tell "two fingers squeezing a 37 mm
    // stick" from "two fingers resting 25 mm apart on top of it", and the second
    // one is most of what a hand does while the player is just looking at the
    // object. Engagement needs the fingers strictly outside both ends; release
    // is the same test, so opening your hand lets go.
    // Validity, checked every frame and not only at latch time: the SEGMENT
    // between the two fingers has to overlap the object's span along the axis.
    // Without it the latch is sticky in the wrong way — open your hand around
    // the butter to engage, then raise it clear, and both fingers end up on the
    // same side of the object while the infinite line still crosses it, so the
    // caliper keeps squeezing something it is no longer holding. Measured: a
    // hand held ABOVE the stick pressed 2 contacts in and shed 99 plates.
    if (ta >= span.hi || tb <= span.lo) {
      this.engaged.delete(latchKey)
      return
    }
    mark('over')

    if (ta <= span.lo + STRADDLE_TOL && tb >= span.hi - STRADDLE_TOL) {
      const held = this.engaged.get(latchKey)
      if (held) held.copy(_axis)
      else this.engaged.set(latchKey, _axis.clone())
    }
    const openedOn = this.engaged.get(latchKey)
    if (!openedOn) return
    // Turn the caliper away from the direction it was opened on and it is no
    // longer that caliper. 30 degrees is loose enough for a hand rolling as it
    // squeezes and tight enough to exclude the perpendicular.
    if (openedOn.dot(_axis) < AXIS_HOLD_COS) {
      this.engaged.delete(latchKey)
      return
    }
    mark('ready')

    const compression = chord - gap
    if (compression <= 0) return
    mark('squeeze')

    const depth = Math.min(MAX_DEPTH * 2, compression * 0.5)
    ca.squeeze = depth
    cb.squeeze = depth

    // One sphere per finger, each pushed in along the axis by half the closure.
    for (const [p, sign] of [
      [pa, 1],
      [pb, -1],
    ] as const) {
      _hit.copy(p).addScaledVector(_axis, sign * (FINGER_RADIUS - depth))
      const local = _hit.applyMatrix4(this.inverse)
      out.push({
        x: local.x,
        y: local.y,
        z: local.z,
        radius: FINGER_RADIUS,
        strength: hand.confidence,
        // The two halves of a caliper push toward each other; between them they
        // must not move the butter anywhere.
        balanced: true,
      })
    }
  }

  /**
   * Two open palms closing on it from either side, and moving as they close.
   *
   * The one gesture the toy was missing, asked for directly: "не смог скатать
   * его в шарик". The mechanic was already there — 24 caliper squeezes from
   * rotating directions measured the body from 115x37x30 mm to 77x123x61 and
   * its roundness from 0.26 to 0.50 — but a caliper closes on ONE axis at a
   * time, and rounding something needs palms cupping it from several at once
   * while they turn it.
   *
   * A palm is a wide, high-friction contact rather than a point. The friction
   * is what does the work: solveContacts already carries a position-level
   * Coulomb law at 1.2/0.9, so a palm sliding across the surface drags it round
   * rather than skidding over it, and the plastic flow takes care of the rest.
   * Balanced, like the caliper, so two palms closing cannot throw the object.
   */
  private roll(
    frame: InputFrame,
    camera: Camera,
    target: Object3D,
    aspect: number,
    out: SphereContact[],
  ): void {
    if (frame.hands.length < 2) return
    const [h1, h2] = frame.hands
    if (!h1 || !h2) return
    if (handOpenness(h1.world) < ROLL_OPENNESS || handOpenness(h2.world) < ROLL_OPENNESS) return
    if (h1.confidence < 0.5 || h2.confidence < 0.5) return

    const p1 = this.palmPoint(h1, camera, target, aspect, _pa)
    const p2 = this.palmPoint(h2, camera, target, aspect, _pb)
    if (!p1 || !p2) return

    _axis.copy(p2).sub(p1)
    const gap = _axis.length()
    if (gap < 1e-5) return
    _axis.multiplyScalar(1 / gap)

    const span = this.chordAlong(target, _axis, p1)
    if (!span) return
    const chord = span.hi - span.lo
    const t1 = p1.dot(_axis)
    const t2 = p2.dot(_axis)
    // The object has to be BETWEEN the palms, or this is two hands waving.
    if (t1 >= span.hi || t2 <= span.lo) return

    const compression = chord - gap
    if (compression <= 0) return

    const depth = Math.min(MAX_DEPTH * 2, compression * 0.5)
    const strength = Math.min(h1.confidence, h2.confidence)
    const mid = _mid.copy(p1).add(p2).multiplyScalar(0.5)

    for (const [p, sign] of [
      [p1, 1],
      [p2, -1],
    ] as const) {
      _hit.copy(p).addScaledVector(_axis, sign * (PALM_RADIUS - depth))
      const local = _hit.applyMatrix4(this.inverse)
      out.push({
        x: local.x,
        y: local.y,
        z: local.z,
        radius: PALM_RADIUS,
        strength,
        balanced: true,
      })
      this.cursors.push({ point: p.clone(), state: 'squeeze', squeeze: depth })
    }

    // And a matching pair along the VIEW axis, which is the only way this
    // gesture can ever make a ball.
    //
    // Both palms are necessarily on the camera side, so a screen-plane squeeze
    // presses x and y and leaves depth free — measured, thirty passes of rolling
    // took the stick from 115x37x30 mm to 120x125x51, a pancake in the screen
    // plane rather than a ball, roundness 0.41. One camera cannot see a hand
    // behind the object and never will.
    //
    // The intent is unambiguous though: two open palms working something round
    // are cupping it, not pressing it flat. So the same closure is applied
    // through the depth axis as well. That is an interpretation of a gesture
    // rather than a physical claim, and it is the same bargain the caliper
    // already makes when it reads screen-space closure as a squeeze.
    camera.getWorldDirection(_n)
    const halfDepth = this.chordAlong(target, _n, mid)
    if (!halfDepth) return
    const through = halfDepth.hi - halfDepth.lo
    const wanted = Math.max(0, through - (chord - compression))
    if (wanted <= 0) return
    const dz = Math.min(MAX_DEPTH * 2, wanted * 0.5)
    for (const sign of [1, -1] as const) {
      _hit
        .copy(mid)
        .addScaledVector(_n, sign * ((through / 2) + PALM_RADIUS - dz))
      const local = _hit.applyMatrix4(this.inverse)
      out.push({
        x: local.x,
        y: local.y,
        z: local.z,
        radius: PALM_RADIUS,
        strength,
        balanced: true,
      })
    }
  }

  /** The steadiest point on an open hand: midway wrist to middle knuckle. */
  private palmPoint(
    hand: InputFrame['hands'][number],
    camera: Camera,
    target: Object3D,
    aspect: number,
    out: Vector3,
  ): Vector3 | null {
    const x = (hand.points[LM.WRIST * 2]! + hand.points[LM.MIDDLE_MCP * 2]!) / 2
    const y = (hand.points[LM.WRIST * 2 + 1]! + hand.points[LM.MIDDLE_MCP * 2 + 1]!) / 2
    return this.onPlane(x, y, camera, target, aspect, out)
  }

  /**
   * Project a stage-space fingertip onto the plane the object sits on.
   *
   * The plane, not the surface: a finger beside the object still has a defined
   * position, which is what lets the caliper measure a gap wider than the body.
   * Raycasting the mesh would return nothing there and the gesture would only
   * exist once you were already touching.
   */
  private onPlane(
    x: number,
    y: number,
    camera: Camera,
    target: Object3D,
    aspect: number,
    out: Vector3,
  ): Vector3 | null {
    this.ndc.set(x / aspect, y)
    this.raycaster.setFromCamera(this.ndc, camera)
    target.getWorldPosition(_centre)
    _plane.setFromNormalAndCoplanarPoint(camera.getWorldDirection(_n).negate(), _centre)
    return this.raycaster.ray.intersectPlane(_plane, out)
  }

  /**
   * Where the object's silhouette starts and ends along the caliper line.
   *
   * Two rays fired inward from well outside, one from each side. That is exact
   * for any mesh and, crucially, LOCAL: it answers "how wide is the object right
   * here, on this line" rather than "how wide is the object overall".
   *
   * The global extent is what made every hand pose a crush. A caliper laid along
   * the stick compared a 25 mm finger gap against the stick's 115 mm LENGTH and
   * reported 90 mm of squeeze; so did a hand sitting at the edge of frame, since
   * the infinite line through two fingertips passes near the object from almost
   * anywhere. Measured before this fix: a hand far to the left, above, below or
   * off to the right each produced four contacts at the full 12 mm penetration
   * cap, every single frame.
   *
   * Sampling vertices inside a slab was the first attempt and it is quietly
   * fragile — a coarse mesh may have no vertex near the line at all (a box has
   * only its eight corners), and the chord silently vanishes.
   */
  private chordAlong(
    target: Object3D,
    axis: Vector3,
    through: Vector3,
  ): { lo: number; hi: number } | null {
    const back = _rayFrom.copy(through).addScaledVector(axis, -CAST_BACKOFF)
    this.raycaster.set(back, axis)
    const near = this.raycaster.intersectObject(target, false)[0]
    if (!near) return null

    const front = _rayFrom.copy(through).addScaledVector(axis, CAST_BACKOFF)
    _reverse.copy(axis).negate()
    this.raycaster.set(front, _reverse)
    const far = this.raycaster.intersectObject(target, false)[0]
    if (!far) return null

    const lo = near.point.dot(axis)
    const hi = far.point.dot(axis)
    return hi > lo ? { lo, hi } : null
  }

  /**
   * Two-handed twist. The frame built from both hands is converted to a
   * quaternion and differenced against last frame; only the component about the
   * stick's long axis is kept, because that is the only rotation the turntable
   * exposes and letting the other two leak in makes it feel noisy.
   */
  private rotation(frame: InputFrame): { spinDelta: number; rotating: boolean } {
    if (frame.hands.length < 2) {
      this.lastTwoHandQuat = null
      return { spinDelta: 0, rotating: false }
    }

    const a = frame.hands[0]!
    const b = frame.hands[1]!
    if (!a.world.length || !b.world.length || !a.points.length || !b.points.length) {
      this.lastTwoHandQuat = null
      return { spinDelta: 0, rotating: false }
    }

    // The baseline BETWEEN hands comes from stage space, because metric world
    // landmarks are each centred on their own hand and carry no information
    // about where the hands are relative to each other. The palm normals do come
    // from the metric landmarks — that is the one thing they are good for.
    const basis = twoHandFrame(
      [a.points[LM.WRIST * 2]!, a.points[LM.WRIST * 2 + 1]!, 0],
      [b.points[LM.WRIST * 2]!, b.points[LM.WRIST * 2 + 1]!, 0],
      palmNormal(a.world),
      palmNormal(b.world),
    )
    if (!basis) {
      this.lastTwoHandQuat = null
      return { spinDelta: 0, rotating: false }
    }

    const q = mat3ToQuat(basis)
    const current = _q.set(q[0], q[1], q[2], q[3])
    if (!this.lastTwoHandQuat) {
      this.lastTwoHandQuat = current.clone()
      return { spinDelta: 0, rotating: true }
    }

    _delta.copy(this.lastTwoHandQuat).invert().premultiply(current)
    this.lastTwoHandQuat.copy(current)

    // Signed angle about x, from the quaternion's x component.
    const sin = _delta.x
    const angle = 2 * Math.asin(Math.max(-1, Math.min(1, sin)))
    // Ignore implausibly large jumps: those are tracking glitches, not motion.
    return { spinDelta: Math.abs(angle) > 0.6 ? 0 : angle, rotating: true }
  }
}

const _pa = new Vector3()
const _pb = new Vector3()
const _axis = new Vector3()
const _hit = new Vector3()
const _centre = new Vector3()
const _n = new Vector3()
const _mid = new Vector3()
const _rayFrom = new Vector3()
const _reverse = new Vector3()
const _plane = new Plane()
const _q = new Quaternion()
const _delta = new Quaternion()
