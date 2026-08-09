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
  type Mesh,
  type Object3D,
} from 'three'
import type { InputFrame } from '../core/types'
import type { SphereContact } from '../sim3d/core'
import { mat3ToQuat, palmNormal, twoHandFrame } from './handPose'
import { LM } from './landmarks'

/** Fingertip collider radius, metres. */
const FINGER_RADIUS = 0.011
/** Indentation at full press. */
const MAX_DEPTH = 0.006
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
      for (const [a, b] of CALIPER_PAIRS) {
        this.squeeze(hand, a, b, camera, target, aspect, contacts)
      }
    }

    return { contacts, ...this.rotation(frame) }
  }

  /** Where each tracked fingertip lands on the object, for the on-object markers. */
  readonly cursors: Array<{ point: Vector3; over: boolean; squeeze: number }> = []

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
    if (!a || !b) return

    // Both fingertips on the object's own depth plane, which is where the
    // markers are drawn too — so what the player sees IS what is measured.
    const pa = this.onPlane(a.x, a.y, camera, target, aspect, _pa)
    const pb = this.onPlane(b.x, b.y, camera, target, aspect, _pb)
    if (!pa || !pb) return

    this.cursors.push({ point: pa.clone(), over: true, squeeze: 0 })
    this.cursors.push({ point: pb.clone(), over: true, squeeze: 0 })

    _axis.copy(pb).sub(pa)
    const gap = _axis.length()
    if (gap < 1e-5) return
    _axis.multiplyScalar(1 / gap)

    // The object's own width along that axis, measured from the render proxy's
    // world-space bounds rather than assumed, so it stays right as the body
    // deforms and turns.
    const width = this.widthAlong(target, _axis)
    if (width <= 0) return

    const compression = width - gap
    if (compression <= 0) return

    const depth = Math.min(MAX_DEPTH * 2, compression * 0.5)
    this.cursors[this.cursors.length - 2]!.squeeze = depth
    this.cursors[this.cursors.length - 1]!.squeeze = depth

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
      })
    }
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

  /** World-space extent of the target along a unit axis. */
  private widthAlong(target: Object3D, axis: Vector3): number {
    const geo = (target as Mesh).geometry
    if (!geo) return 0
    const pos = geo.getAttribute('position')
    if (!pos) return 0
    let lo = Infinity
    let hi = -Infinity
    // A fixed sample COUNT, not a fixed stride. A stride of 8 quietly took three
    // vertices of one face on a 24-vertex box and reported a width of zero, so
    // the caliper never fired. Roughly 200 samples of a smooth lofted solid land
    // within a fraction of a millimetre of the true extent.
    const stride = Math.max(1, Math.floor(pos.count / 200))
    for (let i = 0; i < pos.count; i += stride) {
      _v.set(pos.getX(i), pos.getY(i), pos.getZ(i)).applyMatrix4(target.matrixWorld)
      const d = _v.dot(axis)
      if (d < lo) lo = d
      if (d > hi) hi = d
    }
    return hi > lo ? hi - lo : 0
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
const _v = new Vector3()
const _plane = new Plane()
const _q = new Quaternion()
const _delta = new Quaternion()
