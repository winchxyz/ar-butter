/**
 * The wall must not be in the picture — at either lens, at any window shape.
 *
 * The shipped 320 mm was safe against the 414 mm frame and is not safe against
 * the 817 mm one `claude/youthful-curran-b92d31` measured. This gate is written
 * against BOTH, so the merge that changes the lens cannot quietly put a wall
 * back in the shot, and so a future lens change fails here rather than in
 * somebody's hands.
 */
import { describe, expect, it } from 'vitest'
import { halfFrameAt, roomBoundM } from './roomBounds'
import { DEFAULT_STICK } from '../sim3d/stickGeometry'

/**
 * The two lenses, as `render3d/scene.ts` states them: distance in metres and
 * HORIZONTAL field in degrees. `applyLens` derives the vertical field from the
 * horizontal one and the viewport, so a test that wants to be about the shipped
 * rig has to do the same.
 */
const LENSES = {
  'shipped 45 deg at 0.5 m': { distance: 0.5, hFovDeg: 45 },
  'measured 68.5 deg at 0.6 m': { distance: 0.6, hFovDeg: 68.5 },
} as const

/** What `applyLens` puts on the camera for a given viewport. */
function cameraFor(lens: { distance: number; hFovDeg: number }, aspect: number): number {
  const halfW = Math.tan((lens.hFovDeg * Math.PI) / 360) * lens.distance
  const halfH = halfW / aspect
  return 2 * Math.atan(halfH / lens.distance) * (180 / Math.PI)
}

/** Every window shape a browser might reasonably be: wide, square, portrait. */
const ASPECTS = [21 / 9, 16 / 9, 4 / 3, 1, 3 / 4, 9 / 16]

describe('the augmented room has no wall in shot', () => {
  it('states the frame widths the two lenses actually give', () => {
    // The arithmetic these bounds rest on, pinned so the table in
    // `roomBounds.ts` cannot drift from the code.
    const wide = halfFrameAt(cameraFor(LENSES['shipped 45 deg at 0.5 m'], 16 / 9), 16 / 9, 0.5)
    expect(wide.halfW * 2000).toBeCloseTo(414, 0)
    const measured = halfFrameAt(
      cameraFor(LENSES['measured 68.5 deg at 0.6 m'], 16 / 9),
      16 / 9,
      0.6,
    )
    expect(measured.halfW * 2000).toBeCloseTo(817, 0)
  })

  it('puts the walls beyond the picture at every lens and window shape', () => {
    for (const [name, lens] of Object.entries(LENSES)) {
      for (const aspect of ASPECTS) {
        const frame = halfFrameAt(cameraFor(lens, aspect), aspect, lens.distance)
        const bound = roomBoundM(frame, DEFAULT_STICK.length)
        const label = `${name} at aspect ${aspect.toFixed(2)}`
        // Not merely outside: a whole stick clear of it, so the object can leave
        // the shot entirely before any node meets a wall.
        expect(bound, label).toBeGreaterThan(frame.halfW + DEFAULT_STICK.length * 0.99)
        expect(bound, label).toBeGreaterThan(frame.halfH + DEFAULT_STICK.length * 0.99)
      }
    }
  })

  it('shows what the constant it replaced would have done', () => {
    // The refutation, kept with its number: 320 mm was 155 % of the old
    // half-frame and is 78 % of the new one.
    const SHIPPED_BOUND = 0.32
    const old = halfFrameAt(cameraFor(LENSES['shipped 45 deg at 0.5 m'], 16 / 9), 16 / 9, 0.5)
    const now = halfFrameAt(cameraFor(LENSES['measured 68.5 deg at 0.6 m'], 16 / 9), 16 / 9, 0.6)
    expect((SHIPPED_BOUND / old.halfW) * 100).toBeCloseTo(155, 0)
    expect((SHIPPED_BOUND / now.halfW) * 100).toBeCloseTo(78, 0)
    // And it is inside the picture at the new lens, which is the whole point.
    expect(SHIPPED_BOUND).toBeLessThan(now.halfW)
  })

  it('does not put the recall leash inside the picture either', () => {
    // Found while fixing the walls, and the same class of bug: RECALL_DISTANCE
    // was 0.16 m beside a comment claiming that was "comfortably outside the
    // frame's 414 mm width". 414 mm is the frame's FULL width and the test is
    // on distance from the middle, so the number to clear was 207 mm — it was
    // already inside at the old lens, and is at 39 % of the half-frame at the
    // new one, where an open palm would snatch back a butter still in shot.
    const SHIPPED_RECALL = 0.16
    for (const [name, lens] of Object.entries(LENSES)) {
      const frame = halfFrameAt(cameraFor(lens, 16 / 9), 16 / 9, lens.distance)
      expect(SHIPPED_RECALL, `${name} — the constant this replaced`).toBeLessThan(frame.halfW)
      // Derived, it reaches the frame edge: the object is half out of shot
      // before the rescue fires.
      const derived = Math.max(frame.halfW, frame.halfH)
      expect(derived, name).toBeGreaterThanOrEqual(frame.halfW)
    }
  })

  it('grows the walls when the window turns portrait', () => {
    // Half-height is half-width over the aspect, so a tall window pushes the
    // ceiling out rather than the sides. A single constant cannot track that.
    const lens = LENSES['measured 68.5 deg at 0.6 m']
    const wide = halfFrameAt(cameraFor(lens, 16 / 9), 16 / 9, lens.distance)
    const tall = halfFrameAt(cameraFor(lens, 9 / 16), 9 / 16, lens.distance)
    expect(tall.halfH).toBeGreaterThan(wide.halfH * 2)
    expect(roomBoundM(tall, DEFAULT_STICK.length)).toBeGreaterThan(
      roomBoundM(wide, DEFAULT_STICK.length),
    )
  })
})
