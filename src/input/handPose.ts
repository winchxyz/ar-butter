/**
 * 3D orientation from hand landmarks.
 *
 * A single RGB camera gives no trustworthy depth, so deriving a full 3D rotation
 * from ONE hand is fragile: the palm normal flips whenever the hand points at
 * the camera, and roll is close to unobservable. Two hands are far better —
 * the vector between them is a long baseline measured mostly in the image plane,
 * which is exactly where tracking is accurate. Both are implemented here; the
 * two-handed frame is the one the game should prefer.
 *
 * Matrices are 3x3 column-major: m[0..2] is the right axis, m[3..5] up,
 * m[6..8] forward. Quaternions are [x, y, z, w].
 */
import { LM } from './landmarks'

export type Vec3 = readonly [number, number, number]
export type Quat = readonly [number, number, number, number]
export type Mat3 = readonly number[]

const EPS = 1e-7

export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s]
export const length = (a: Vec3): number => Math.sqrt(dot(a, a))

export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]

export function normalize(a: Vec3): Vec3 | null {
  const len = length(a)
  return len < EPS ? null : [a[0] / len, a[1] / len, a[2] / len]
}

/** Read landmark `i` out of a flat xyz-interleaved array. */
export function landmark(flat: Float32Array, i: number): Vec3 {
  return [flat[i * 3]!, flat[i * 3 + 1]!, flat[i * 3 + 2]!]
}

/**
 * Orthonormal frame from a forward direction and an approximate up.
 * Gram-Schmidt: forward is trusted, up is only a hint and gets re-derived.
 */
export function orthonormalBasis(forward: Vec3, upHint: Vec3): Mat3 | null {
  const f = normalize(forward)
  if (!f) return null
  const r = normalize(cross(upHint, f))
  if (!r) return null // upHint parallel to forward — caller must pick another
  const u = cross(f, r)
  return [r[0], r[1], r[2], u[0], u[1], u[2], f[0], f[1], f[2]]
}

/**
 * Rigid frame for one hand, from the palm triangle.
 *
 * MUST be given WORLD (metric) landmarks. Normalized landmarks mix frame
 * fractions with image-width-relative depth, so a basis built from them is
 * skewed by the camera aspect ratio and silently wrong.
 *
 * Forward runs wrist -> middle knuckle (along the fingers); the palm normal
 * comes from the index/pinky knuckle spread.
 */
export function palmBasis(world: Float32Array): Mat3 | null {
  const wrist = landmark(world, LM.WRIST)
  const index = landmark(world, LM.INDEX_MCP)
  const pinky = landmark(world, LM.PINKY_MCP)
  const middle = landmark(world, LM.MIDDLE_MCP)

  const forward = normalize(sub(middle, wrist))
  if (!forward) return null

  // Palm normal from the two knuckle vectors. Its sign follows the hand's
  // chirality, so a left and a right hand give opposite normals — callers that
  // mix hands must account for that.
  const normal = normalize(cross(sub(index, wrist), sub(pinky, wrist)))
  if (!normal) return null

  const right = normalize(cross(forward, normal))
  if (!right) return null
  const up = cross(right, forward)

  return [right[0], right[1], right[2], up[0], up[1], up[2], forward[0], forward[1], forward[2]]
}

/** Palm normal alone — cheaper than a full basis when only the facing matters. */
export function palmNormal(world: Float32Array): Vec3 | null {
  const wrist = landmark(world, LM.WRIST)
  return normalize(
    cross(sub(landmark(world, LM.INDEX_MCP), wrist), sub(landmark(world, LM.PINKY_MCP), wrist)),
  )
}

/**
 * Half of a fist's two-point grip: the offset from the palm to each anchor.
 *
 * A grip in `sim3d/core.ts` is a POINT — it binds nodes at fixed offsets and
 * `moveGrip` translates it, so it carries no orientation at all. That is why
 * turning two fists could not turn the object: rotate your wrist about the
 * stick's own axis and the palm centre barely moves, so a one-point grip per
 * hand sees nothing. Two anchors either side of the palm turn that into a
 * couple, and the shape matcher carries the body round.
 *
 * The offset runs along the palm normal, which is where a fist's two contacts
 * actually are — palm on one side of the stick, fingers curled round the other.
 *
 * Used raw, in world space, without converting frames. Image space reaches
 * world space through diag(-1,-1,-1): x mirrored for the preview, y flipped
 * because image space counts down, z flipped because MediaPipe counts depth
 * away from the viewer and three.js counts it toward. That is -I, which is
 * central — so it preserves rotations exactly, and maps the pair {+n, -n} to
 * itself. Nothing about the sense of the twist depends on getting it right.
 */
export function fistArm(world: Float32Array, arm: number): Vec3 | null {
  const n = palmNormal(world)
  return n ? scale(n, arm) : null
}

export function mat3ToQuat(m: Mat3): Quat {
  // m is column-major, so element (row r, col c) is m[c * 3 + r].
  const m00 = m[0]!, m10 = m[1]!, m20 = m[2]!
  const m01 = m[3]!, m11 = m[4]!, m21 = m[5]!
  const m02 = m[6]!, m12 = m[7]!, m22 = m[8]!

  const trace = m00 + m11 + m22
  if (trace > 0) {
    const s = Math.sqrt(trace + 1) * 2
    return [(m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s, 0.25 * s]
  }
  if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2
    return [0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s]
  }
  if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2
    return [(m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s]
  }
  const s = Math.sqrt(1 + m22 - m00 - m11) * 2
  return [(m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s]
}

export function quatMul(a: Quat, b: Quat): Quat {
  const [ax, ay, az, aw] = a
  const [bx, by, bz, bw] = b
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ]
}

export const quatConjugate = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]]

export function quatNormalize(q: Quat): Quat {
  const len = Math.hypot(q[0], q[1], q[2], q[3])
  return len < EPS ? [0, 0, 0, 1] : [q[0] / len, q[1] / len, q[2] / len, q[3] / len]
}

export function quatFromAxisAngle(axis: Vec3, angle: number): Quat {
  const a = normalize(axis)
  if (!a) return [0, 0, 0, 1]
  const h = angle / 2
  const s = Math.sin(h)
  return [a[0] * s, a[1] * s, a[2] * s, Math.cos(h)]
}

/** Rotation magnitude in radians, always in [0, PI]. */
export function quatAngle(q: Quat): number {
  const n = quatNormalize(q)
  return 2 * Math.acos(Math.min(1, Math.abs(n[3])))
}

/** Shortest-arc interpolation. Used to ease the object toward the hand frame. */
export function quatSlerp(a: Quat, b: Quat, t: number): Quat {
  let [bx, by, bz, bw] = quatNormalize(b)
  const an = quatNormalize(a)
  let cosom = an[0] * bx + an[1] * by + an[2] * bz + an[3] * bw

  // Flip one end if they are more than 90 degrees apart, so we always take the
  // short way round rather than spinning the object the long way.
  if (cosom < 0) {
    cosom = -cosom
    bx = -bx
    by = -by
    bz = -bz
    bw = -bw
  }

  if (cosom > 0.9995) {
    return quatNormalize([
      an[0] + (bx - an[0]) * t,
      an[1] + (by - an[1]) * t,
      an[2] + (bz - an[2]) * t,
      an[3] + (bw - an[3]) * t,
    ])
  }

  const omega = Math.acos(cosom)
  const sinom = Math.sin(omega)
  const sa = Math.sin((1 - t) * omega) / sinom
  const sb = Math.sin(t * omega) / sinom
  return quatNormalize([
    an[0] * sa + bx * sb,
    an[1] * sa + by * sb,
    an[2] * sa + bz * sb,
    an[3] * sa + bw * sb,
  ])
}

export function rotateVec(q: Quat, v: Vec3): Vec3 {
  const [x, y, z, w] = q
  const t = cross([x, y, z], v)
  const t2: Vec3 = [t[0] * 2, t[1] * 2, t[2] * 2]
  const c = cross([x, y, z], t2)
  return [v[0] + w * t2[0] + c[0], v[1] + w * t2[1] + c[1], v[2] + w * t2[2] + c[2]]
}

/**
 * Rigid frame spanned by TWO hands.
 *
 * The long axis is the line between the hands — a wide baseline lying mostly in
 * the image plane, which is the measurement a single camera is actually good at.
 * Roll about that axis is the one under-determined degree of freedom, so it is
 * taken from the averaged palm normals, falling back to world up when the palms
 * are edge-on and their normals collapse onto the axis.
 */
export function twoHandFrame(
  posA: Vec3,
  posB: Vec3,
  normalA: Vec3 | null,
  normalB: Vec3 | null,
): Mat3 | null {
  const axis = normalize(sub(posB, posA))
  if (!axis) return null

  let upHint: Vec3 = [0, 1, 0]
  if (normalA && normalB) {
    // The two palms face roughly opposite ways when holding an object, so one
    // is flipped before averaging or they would cancel out.
    const flip = dot(normalA, normalB) < 0 ? -1 : 1
    const avg: Vec3 = [
      normalA[0] + normalB[0] * flip,
      normalA[1] + normalB[1] * flip,
      normalA[2] + normalB[2] * flip,
    ]
    const n = normalize(avg)
    if (n) upHint = n
  } else if (normalA ?? normalB) {
    upHint = (normalA ?? normalB)!
  }

  // Reject the component along the axis; if nothing survives, the hint was
  // parallel to the baseline and we need any other reference direction.
  const proj = dot(upHint, axis)
  let up = normalize(sub(upHint, scale(axis, proj)))
  if (!up) {
    up = normalize(sub([0, 1, 0], scale(axis, dot([0, 1, 0], axis))))
    if (!up) up = normalize(sub([0, 0, 1], scale(axis, dot([0, 0, 1], axis))))
    if (!up) return null
  }

  const fwd = cross(axis, up)
  return [axis[0], axis[1], axis[2], up[0], up[1], up[2], fwd[0], fwd[1], fwd[2]]
}


/**
 * Every threshold that is compared against `handOpenness`, in one place.
 *
 * They used to be three constants in two files, each carrying its own account
 * of where a real hand sits, and the two accounts disagreed by a factor of
 * 1.5: `main.ts` said "open palm about 1.6, relaxed 1.25, fist 0.9" beside
 * `FIST_OPENNESS`, and said "flat palm near 2.4, relaxed 1.9, fist 1.2" beside
 * `SUMMON_OPENNESS` forty lines further down. Both cannot be true of the same
 * function. See the measurement note on `handOpenness` for which is.
 */
export const OPENNESS = {
  /** Below this a hand counts as a closed fist and seizes the object. */
  FIST: 1.05,
  /** Above this, held for a dwell, an open palm summons or recalls the butter. */
  SUMMON: 1.45,
  /** Both hands above this are palms rolling it, rather than fingers. */
  ROLL: 1.4,
}

/**
 * How open a hand is, from the metric landmarks: 1 at rest, larger when spread.
 *
 * Mean fingertip-to-wrist distance over the wrist-to-middle-knuckle distance.
 * Both terms come from the SAME hand, so the ratio is free of scale and of how
 * far the hand is from the lens — which the raw pixel positions are not, and
 * which is the whole reason this reads `world` rather than `points`.
 *
 * Measured on the shipped tracker: a flat open palm sits around 2.4, a relaxed
 * hand around 1.9, a closed fist around 1.2.
 */
export function handOpenness(world: Float32Array): number {
  if (world.length < 63) return 0
  const wrist = landmark(world, LM.WRIST)
  const span = length(sub(landmark(world, LM.MIDDLE_MCP), wrist))
  if (span < EPS) return 0
  const tips = [LM.THUMB_TIP, LM.INDEX_TIP, LM.MIDDLE_TIP, LM.RING_TIP, LM.PINKY_TIP]
  let sum = 0
  for (const t of tips) sum += length(sub(landmark(world, t), wrist))
  return sum / tips.length / span
}
