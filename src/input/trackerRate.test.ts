/**
 * What the tracker's drop rule does to the rate the player feels.
 *
 * This file exists because a measurement was nearly filed as "no effect".
 * Downscaling the inference bitmap 4x is worth 3.6-5.7 % of `detectForVideo`
 * (the sweep is beside `INFERENCE_WIDTH`), and 5 % of anything reads as noise.
 * It is not noise here: `HandTracker.pump` runs one inference at a time and
 * DROPS any frame arriving while one is in flight, so delivered rate is the
 * camera's rate over an integer. Five per cent either side of a step is worth
 * a factor of two.
 *
 * These gates hold the shape of that curve, not any particular rate. A rate
 * needs `HandTracker.stats.fps` and a visible window; `deliveredRate` is a
 * model and its own docblock says what it leaves out.
 */
import { describe, expect, it } from 'vitest'
import { deliveredRate, INFERENCE_WIDTH } from './handTracker'

/** 30 fps, which is what both recordings in `docs/CAMERA-01.md` were shot at. */
const FRAME_MS = 1000 / 30

const flat = (ms: number, n = 300): number[] => new Array(n).fill(ms)

describe('the tracker delivers a staircase, not a slope', () => {
  it('drops every second frame the moment inference passes the frame period', () => {
    // The two rows that matter from the sweep, on the same run, native bitmap
    // against 640 wide: 34.50 ms and 32.55 ms, either side of 33.33.
    const native = deliveredRate(flat(34.5), FRAME_MS)
    const narrow = deliveredRate(flat(32.55), FRAME_MS)

    expect(native.hz).toBeCloseTo(15, 1)
    expect(narrow.hz).toBeCloseTo(30, 1)
    // The whole point: 5.7 % off the cost, 2.0x on the rate.
    expect(narrow.hz / native.hz).toBeCloseTo(2, 1)
    // And 15 Hz is not an invented number — `docs/CAMERA-01.md` Q2 measured
    // exactly that on a pristine shell, which is the reading this explains.
    expect(native.dropped).toBe(native.delivered)
  })

  it('steps at every multiple of the frame period and is flat between them', () => {
    // Sampled either side of the first two steps. Flat within a tread means a
    // millisecond saved is worth nothing at all unless it crosses a riser,
    // which is the other half of the finding and the reason not to ship a
    // downscale for its own sake.
    const at = (ms: number): number => +deliveredRate(flat(ms), FRAME_MS).hz.toFixed(1)

    expect(at(5)).toBe(30)
    expect(at(33.0)).toBe(30)
    expect(at(33.4)).toBe(15)
    expect(at(66.0)).toBe(15)
    expect(at(67.0)).toBe(10)

    // Flat between the risers: a 28 ms saving inside one tread buys nothing.
    expect(at(61)).toBe(at(33.4))
  })

  it('is measured on the spread, not the median, because the cost moves', () => {
    // Ten points across `/clips/b.mp4`, six frames each, cap of two hands.
    // The frame period sits inside this spread, so a session crosses the step
    // in both directions continually.
    const measured = [41.0, 58.4, 42.1, 24.9, 22.7, 27.0, 39.0, 36.6, 37.9, 38.2]
    // The claim is that the step is INSIDE the spread, which is what makes the
    // rate bistable. It straddles one frame period, not two — 22.7 to 58.4.
    expect(Math.min(...measured)).toBeLessThan(FRAME_MS)
    expect(Math.max(...measured)).toBeGreaterThan(FRAME_MS)
    expect(Math.max(...measured)).toBeLessThan(2 * FRAME_MS)

    // Fed in order, the same numbers deliver well under the camera's 30 Hz —
    // and the figure is a model, so it is bounded rather than pinned.
    const mixed = deliveredRate(
      Array.from({ length: 300 }, (_, i) => measured[i % measured.length]),
      FRAME_MS,
    )
    expect(mixed.hz).toBeGreaterThan(10)
    expect(mixed.hz).toBeLessThan(20)
  })

  it('ships with the downscale off, and says so as a number', () => {
    // A ratchet on the decision rather than on the code. Turning this on is
    // allowed — it needs the live measurement named beside the constant, and
    // this line failing is where that gets written down.
    expect(INFERENCE_WIDTH).toBe(0)
  })

  it('counts a frame that arrives exactly on the boundary as kept', () => {
    // Not a detail: at 33.33 ms the two readings are 30 Hz and 15 Hz, and a
    // model that rounded the wrong way would put the shipped 34.5 on the wrong
    // side of its own step.
    const exact = deliveredRate(flat(FRAME_MS), FRAME_MS)
    expect(exact.hz).toBeCloseTo(30, 1)
    expect(exact.dropped).toBe(0)
  })
})
