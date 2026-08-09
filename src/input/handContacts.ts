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
import { Matrix4, Quaternion, Raycaster, Vector2, Vector3, type Camera, type Object3D } from 'three'
import type { InputFrame } from '../core/types'
import type { SphereContact } from '../sim3d/core'
import { mat3ToQuat, palmNormal, twoHandFrame } from './handPose'
import { LM } from './landmarks'

/** Fingertip collider radius, metres. */
const FINGER_RADIUS = 0.011
/** Indentation at full press. */
const MAX_DEPTH = 0.006
/** Below this the finger is hovering, not touching. */
const PRESS_FLOOR = 0.06
/**
 * Only these fingers push. Ten simultaneous colliders turn every press into a
 * whole-palm mash, and the reference gesture is a fingertip.
 */
const PUSHING_FINGERS = [0, 1, 2] // thumb, index, middle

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

    for (const hand of frame.hands) {
      for (const f of PUSHING_FINGERS) {
        const tip = hand.fingertips[f]
        if (!tip || tip.press < PRESS_FLOOR) continue

        // Stage space is x in [-aspect, aspect], y in [-1, 1]; NDC is [-1, 1].
        this.ndc.set(tip.x / aspect, tip.y)
        this.raycaster.setFromCamera(this.ndc, camera)
        const hit = this.raycaster.intersectObject(target, false)[0]
        if (!hit) continue

        const local = hit.point.clone().applyMatrix4(this.inverse)
        // The stick's axis is x, so the outward direction is the radial part.
        _dir.set(0, local.y, local.z)
        if (_dir.lengthSq() < 1e-12) _dir.set(0, 1, 0)
        _dir.normalize()

        const depth = MAX_DEPTH * tip.press
        contacts.push({
          x: local.x + _dir.x * (FINGER_RADIUS - depth),
          y: local.y + _dir.y * (FINGER_RADIUS - depth),
          z: local.z + _dir.z * (FINGER_RADIUS - depth),
          radius: FINGER_RADIUS,
          strength: hand.confidence,
        })
      }
    }

    return { contacts, ...this.rotation(frame) }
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

const _dir = new Vector3()
const _q = new Quaternion()
const _delta = new Quaternion()
