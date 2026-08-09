/**
 * Synthetic hand builder for tests.
 *
 * Real landmark captures would be better fixtures, but they pin the tests to one
 * person's hand geometry. Building hands parametrically lets a test say exactly
 * what it is varying — "same hand, 35% closer to the camera" — which is the
 * property under test, not the pose.
 */
import type { HandFrame } from './handWorker'
import { LANDMARK_COUNT, LM } from './landmarks'

export interface SyntheticHand {
  /** Centre of the hand in normalized image space, [0,1]. */
  cx: number
  cy: number
  /**
   * Wrist-to-middle-knuckle distance in normalized units. This is the apparent
   * size the depth model keys off: bigger = closer to the camera.
   */
  scale: number
  /** Thumb-tip to index-tip distance, as a multiple of `scale`. */
  pinchRatio: number
  handedness?: 'Left' | 'Right'
  /** Landmark z for the index fingertip; negative points at the camera. */
  indexZ?: number
  /**
   * Rotation applied to the METRIC world landmarks only. Lets a test pose the
   * same hand at a known orientation and assert that the derived basis recovers
   * it — the core property the 3D rotation gesture depends on.
   */
  rotate?: { axis: [number, number, number]; angle: number }
}

/** Canonical right hand in metres, palm facing +Z, fingers along +Y. */
const CANONICAL: ReadonlyArray<readonly [number, number, number]> = (() => {
  const p: Array<[number, number, number]> = Array.from({ length: LANDMARK_COUNT }, () => [0, 0, 0])
  p[LM.WRIST] = [0, -0.055, 0]
  p[LM.THUMB_CMC] = [-0.025, -0.035, 0.005]
  p[LM.THUMB_MCP] = [-0.042, -0.012, 0.012]
  p[LM.THUMB_IP] = [-0.052, 0.008, 0.018]
  p[LM.THUMB_TIP] = [-0.058, 0.026, 0.022]
  p[LM.INDEX_MCP] = [-0.021, 0.030, 0]
  p[LM.INDEX_PIP] = [-0.024, 0.062, 0]
  p[LM.INDEX_DIP] = [-0.026, 0.082, 0]
  p[LM.INDEX_TIP] = [-0.027, 0.098, 0]
  p[LM.MIDDLE_MCP] = [0.001, 0.033, 0]
  p[LM.MIDDLE_PIP] = [0.001, 0.068, 0]
  p[LM.MIDDLE_DIP] = [0.001, 0.090, 0]
  p[LM.MIDDLE_TIP] = [0.001, 0.108, 0]
  p[LM.RING_MCP] = [0.022, 0.030, 0]
  p[LM.RING_PIP] = [0.024, 0.062, 0]
  p[LM.RING_DIP] = [0.026, 0.082, 0]
  p[LM.RING_TIP] = [0.027, 0.098, 0]
  p[LM.PINKY_MCP] = [0.041, 0.023, 0]
  p[LM.PINKY_PIP] = [0.045, 0.048, 0]
  p[LM.PINKY_DIP] = [0.047, 0.064, 0]
  p[LM.PINKY_TIP] = [0.049, 0.078, 0]
  return p
})()

/** Rodrigues rotation of a point about a unit axis. */
function rotatePoint(
  p: readonly [number, number, number],
  axis: [number, number, number],
  angle: number,
): [number, number, number] {
  const len = Math.hypot(axis[0], axis[1], axis[2]) || 1
  const [kx, ky, kz] = [axis[0] / len, axis[1] / len, axis[2] / len]
  const c = Math.cos(angle)
  const s = Math.sin(angle)
  const dot = kx * p[0] + ky * p[1] + kz * p[2]
  return [
    p[0] * c + (ky * p[2] - kz * p[1]) * s + kx * dot * (1 - c),
    p[1] * c + (kz * p[0] - kx * p[2]) * s + ky * dot * (1 - c),
    p[2] * c + (kx * p[1] - ky * p[0]) * s + kz * dot * (1 - c),
  ]
}

export function makeHand({
  cx,
  cy,
  scale,
  pinchRatio,
  handedness = 'Right',
  indexZ = 0,
  rotate,
}: SyntheticHand): HandFrame {
  const lm = new Float32Array(LANDMARK_COUNT * 3)
  const set = (i: number, x: number, y: number, z = 0) => {
    lm[i * 3] = x
    lm[i * 3 + 1] = y
    lm[i * 3 + 2] = z
  }

  // Fill every landmark first so none are left at the origin, which would make
  // the hand's bounding geometry nonsense for anything that scans all 21.
  for (let i = 0; i < LANDMARK_COUNT; i++) set(i, cx, cy)

  set(LM.WRIST, cx, cy + scale / 2)
  set(LM.MIDDLE_MCP, cx, cy - scale / 2)
  set(LM.INDEX_MCP, cx - scale * 0.3, cy - scale * 0.45)
  set(LM.PINKY_MCP, cx + scale * 0.35, cy - scale * 0.4)

  const halfPinch = (pinchRatio * scale) / 2
  set(LM.THUMB_TIP, cx - halfPinch, cy - scale)
  set(LM.INDEX_TIP, cx + halfPinch, cy - scale, indexZ)
  set(LM.MIDDLE_TIP, cx, cy - scale * 1.25)
  set(LM.RING_TIP, cx + scale * 0.25, cy - scale * 1.15)
  set(LM.PINKY_TIP, cx + scale * 0.45, cy - scale)

  const world = new Float32Array(LANDMARK_COUNT * 3)
  for (let i = 0; i < LANDMARK_COUNT; i++) {
    const p = rotate ? rotatePoint(CANONICAL[i]!, rotate.axis, rotate.angle) : CANONICAL[i]!
    world[i * 3] = p[0]
    world[i * 3 + 1] = p[1]
    world[i * 3 + 2] = p[2]
  }

  return { handedness, score: 0.95, landmarks: lm, world }
}
