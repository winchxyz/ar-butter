import { describe, expect, it } from 'vitest'
import {
  cross,
  handOpenness,
  dot,
  landmark,
  length,
  mat3ToQuat,
  OrientationAccumulator,
  palmBasis,
  palmNormal,
  quatAngle,
  quatConjugate,
  quatFromAxisAngle,
  quatMul,
  rotateVec,
  twoHandFrame,
  type Mat3,
  type Vec3,
} from './handPose'
import { LANDMARK_COUNT, LM } from './landmarks'
import { makeHand } from './testing'

const RIGHT = (m: Mat3): Vec3 => [m[0]!, m[1]!, m[2]!]
const UP = (m: Mat3): Vec3 => [m[3]!, m[4]!, m[5]!]
const FWD = (m: Mat3): Vec3 => [m[6]!, m[7]!, m[8]!]

function expectOrthonormal(m: Mat3) {
  const r = RIGHT(m)
  const u = UP(m)
  const f = FWD(m)
  expect(length(r)).toBeCloseTo(1, 5)
  expect(length(u)).toBeCloseTo(1, 5)
  expect(length(f)).toBeCloseTo(1, 5)
  expect(dot(r, u)).toBeCloseTo(0, 5)
  expect(dot(r, f)).toBeCloseTo(0, 5)
  expect(dot(u, f)).toBeCloseTo(0, 5)
}

const baseHand = { cx: 0.5, cy: 0.5, scale: 0.15, pinchRatio: 0.9 } as const

describe('palmBasis', () => {
  it('produces an orthonormal frame from a canonical hand', () => {
    const m = palmBasis(makeHand(baseHand).world)!
    expect(m).not.toBeNull()
    expectOrthonormal(m)
  })

  it('points forward along the fingers', () => {
    const m = palmBasis(makeHand(baseHand).world)!
    // The canonical hand has fingers running along +Y.
    expect(dot(FWD(m), [0, 1, 0])).toBeGreaterThan(0.95)
  })

  it('recovers a known rotation applied to the hand', () => {
    const angle = 0.7
    const axis: [number, number, number] = [0, 1, 0]
    const rest = palmBasis(makeHand(baseHand).world)!
    const turned = palmBasis(makeHand({ ...baseHand, rotate: { axis, angle } }).world)!

    // Rotating the rest frame's forward by the same amount must land on the
    // turned frame's forward.
    const expected = rotateVec(quatFromAxisAngle(axis, angle), FWD(rest))
    expect(dot(expected, FWD(turned))).toBeCloseTo(1, 4)
  })

  it('returns null for degenerate input rather than NaNs', () => {
    expect(palmBasis(new Float32Array(63))).toBeNull()
  })
})

describe('palmNormal', () => {
  it('flips sign between a hand and its mirror image', () => {
    const hand = makeHand(baseHand)
    const mirrored = makeHand(baseHand)
    // Mirroring x turns a right hand into a left hand; the palm normal, being a
    // cross product, must reverse. Code that mixes hands has to handle this.
    for (let i = 0; i < 21; i++) mirrored.world[i * 3] = -mirrored.world[i * 3]!

    const a = palmNormal(hand.world)!
    const b = palmNormal(mirrored.world)!
    expect(dot(a, b)).toBeLessThan(0)
  })
})

describe('twoHandFrame', () => {
  it('spans its long axis between the two hands', () => {
    const m = twoHandFrame([-0.2, 0, 0], [0.2, 0, 0], null, null)!
    expectOrthonormal(m)
    expect(dot(RIGHT(m), [1, 0, 0])).toBeCloseTo(1, 5)
  })

  it('tracks rotation of the baseline between the hands', () => {
    const angle = Math.PI / 3
    const a: Vec3 = [-0.2, 0, 0]
    const b: Vec3 = [0.2, 0, 0]
    const q = quatFromAxisAngle([0, 0, 1], angle)
    const m = twoHandFrame(rotateVec(q, a), rotateVec(q, b), null, null)!
    expect(dot(RIGHT(m), rotateVec(q, [1, 0, 0]))).toBeCloseTo(1, 4)
  })

  it('stays orthonormal when the palm normals lie along the baseline', () => {
    // Degenerate roll reference: the hint is parallel to the axis and must be
    // rejected in favour of a fallback rather than producing a zero vector.
    const m = twoHandFrame([-0.2, 0, 0], [0.2, 0, 0], [1, 0, 0], [1, 0, 0])!
    expect(m).not.toBeNull()
    expectOrthonormal(m)
  })

  it('returns null when the hands coincide', () => {
    expect(twoHandFrame([0, 0, 0], [0, 0, 0], null, null)).toBeNull()
  })

  it('averages opposing palm normals instead of cancelling them', () => {
    // Two palms facing each other around an object point in opposite directions.
    const m = twoHandFrame([-0.2, 0, 0], [0.2, 0, 0], [0, 1, 0], [0, -1, 0])!
    expectOrthonormal(m)
    expect(Math.abs(dot(UP(m), [0, 1, 0]))).toBeCloseTo(1, 4)
  })
})

describe('mat3ToQuat', () => {
  it('round-trips a rotation through matrix and quaternion form', () => {
    for (const axis of [[1, 0, 0], [0, 1, 0], [0, 0, 1], [0.577, 0.577, 0.577]] as Vec3[]) {
      for (const angle of [0.1, 1.0, 2.5, 3.0]) {
        const q = quatFromAxisAngle(axis, angle)
        const m: Mat3 = [
          ...rotateVec(q, [1, 0, 0]),
          ...rotateVec(q, [0, 1, 0]),
          ...rotateVec(q, [0, 0, 1]),
        ]
        const back = mat3ToQuat(m)
        // q and -q are the same rotation, so compare the relative angle.
        expect(quatAngle(quatMul(back, quatConjugate(q)))).toBeLessThan(1e-3)
      }
    }
  })

  it('handles the negative-trace branches (large rotations)', () => {
    const q = quatFromAxisAngle([0, 0, 1], Math.PI - 0.01)
    const m: Mat3 = [
      ...rotateVec(q, [1, 0, 0]),
      ...rotateVec(q, [0, 1, 0]),
      ...rotateVec(q, [0, 0, 1]),
    ]
    expect(quatAngle(quatMul(mat3ToQuat(m), quatConjugate(q)))).toBeLessThan(1e-3)
  })
})

describe('OrientationAccumulator', () => {
  const frameFor = (angle: number): Mat3 => {
    const q = quatFromAxisAngle([0, 1, 0], angle)
    return [...rotateVec(q, [1, 0, 0]), ...rotateVec(q, [0, 1, 0]), ...rotateVec(q, [0, 0, 1])]
  }

  it('does not snap the object when a grab begins', () => {
    const acc = new OrientationAccumulator()
    // Engaging with an already-rotated hand must leave the object where it was.
    const out = acc.update(frameFor(1.2), true, 1 / 60)
    expect(quatAngle(out)).toBeCloseTo(0, 5)
  })

  it('applies the hand rotation delta while engaged', () => {
    const acc = new OrientationAccumulator()
    acc.update(frameFor(0), true, 1 / 60)
    const out = acc.update(frameFor(0.5), true, 1 / 60)
    expect(quatAngle(out)).toBeCloseTo(0.5, 3)
  })

  it('holds orientation across a release and re-grab (clutching)', () => {
    const acc = new OrientationAccumulator()
    acc.update(frameFor(0), true, 1 / 60)
    acc.update(frameFor(0.8), true, 1 / 60)

    // Let residual spin die down completely before re-engaging.
    for (let i = 0; i < 400; i++) acc.update(null, false, 1 / 60)
    const afterRelease = quatAngle(acc.value)

    // Re-grabbing from a totally different hand pose must not move the object...
    acc.update(frameFor(-2.0), true, 1 / 60)
    expect(quatAngle(acc.value)).toBeCloseTo(afterRelease, 2)

    // ...and further movement continues to accumulate from where it left off.
    acc.update(frameFor(-1.5), true, 1 / 60)
    expect(quatAngle(acc.value)).toBeGreaterThan(afterRelease)
  })

  it('spins on after release, then settles', () => {
    const acc = new OrientationAccumulator()
    acc.update(frameFor(0), true, 1 / 60)
    for (let i = 1; i <= 6; i++) acc.update(frameFor(i * 0.12), true, 1 / 60)

    const atRelease = quatAngle(acc.value)
    acc.update(null, false, 1 / 60)
    const justAfter = quatAngle(acc.value)
    expect(justAfter).toBeGreaterThan(atRelease)

    for (let i = 0; i < 600; i++) acc.update(null, false, 1 / 60)
    const settled = quatAngle(acc.value)
    for (let i = 0; i < 60; i++) acc.update(null, false, 1 / 60)
    expect(quatAngle(acc.value)).toBeCloseTo(settled, 4)
  })
})

describe('vector helpers', () => {
  it('cross product is right-handed', () => {
    expect(cross([1, 0, 0], [0, 1, 0])).toEqual([0, 0, 1])
  })

  it('reads landmarks at the right offsets', () => {
    const hand = makeHand(baseHand)
    const wrist = landmark(hand.world, LM.WRIST)
    const middle = landmark(hand.world, LM.MIDDLE_MCP)
    expect(middle[1]).toBeGreaterThan(wrist[1])
  })
})

describe('handOpenness', () => {
  /**
   * A hand at `curl`, where 1 is fully open and 0 a closed fist.
   *
   * Fingers reach REAL proportions, and getting this wrong is what shipped an
   * unreachable threshold: the first version put all five tips the same distance
   * from the wrist, which no hand does. Against a wrist-to-middle-knuckle span
   * of 1, a real open hand puts the middle tip near 1.9, index 1.8, ring 1.75,
   * little 1.5 and thumb only 1.1 — so the mean over five is about 1.6, not the
   * 2.3 the uniform model suggested.
   */
  function poseWorld(curl: number): Float32Array {
    const w = new Float32Array(LANDMARK_COUNT * 3)
    w[LM.MIDDLE_MCP * 3 + 1] = 1
    for (const [tip, reach, spread] of [
      [LM.THUMB_TIP, 1.1, -0.6],
      [LM.INDEX_TIP, 1.8, -0.2],
      [LM.MIDDLE_TIP, 1.9, 0],
      [LM.RING_TIP, 1.75, 0.2],
      [LM.PINKY_TIP, 1.5, 0.45],
    ] as const) {
      // Curling brings a tip back toward the knuckles, not toward the wrist.
      const r = 0.55 + (reach - 0.55) * curl
      w[tip * 3] = spread * r
      w[tip * 3 + 1] = r
    }
    return w
  }

  it('separates a spread palm from a curled hand', () => {
    // The summoning gesture must not fire on any pose the toy already asks for,
    // and it MUST fire on a flat palm — the first threshold could not be reached
    // by a human hand at all, which is a worse failure than a jumpy one.
    const fist = handOpenness(poseWorld(0.1))
    const relaxed = handOpenness(poseWorld(0.55))
    const open = handOpenness(poseWorld(1))
    expect(fist).toBeLessThan(relaxed)
    expect(relaxed).toBeLessThan(open)
    // The shipped threshold is 1.45.
    expect(open).toBeGreaterThan(1.45)
    expect(relaxed).toBeLessThan(1.45)
    expect(fist).toBeLessThan(1.45)
  })

  it('does not care how big the hand is', () => {
    const small = poseWorld(1)
    const large = new Float32Array(small.length)
    for (let i = 0; i < small.length; i++) large[i] = small[i]! * 3.7
    expect(handOpenness(large)).toBeCloseTo(handOpenness(small), 6)
  })

  it('returns 0 rather than NaN when there are no world landmarks', () => {
    expect(handOpenness(new Float32Array(0))).toBe(0)
    expect(handOpenness(new Float32Array(LANDMARK_COUNT * 3))).toBe(0)
  })
})

