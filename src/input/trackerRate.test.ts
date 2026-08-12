/**
 * What the tracker's drop rule does to the rate the player feels.
 *
 * `HandTracker.pump` runs one inference at a time and DROPS any frame arriving
 * while one is in flight, so delivered rate is the camera's rate over an
 * integer. That makes it a staircase, and a staircase is why a change worth a
 * few per cent of inference can be worth a factor of two of rate — or worth
 * exactly nothing. Which one it is depends entirely on where the cost
 * distribution sits, and this file holds both halves so neither can be quoted
 * without the other.
 *
 * The trap it exists to close: the first version of these gates asserted "5.7 %
 * off the cost is worth 2.0x the rate" from two CONSTANT costs either side of a
 * step, and that reads as a claim about this app. It is not. Fed the cost
 * distribution actually measured off `/clips/b.mp4`, the same 1.75 ms is worth
 * 0.0 Hz. The gate was flattering the change being considered, which is the one
 * thing this repository has learned to distrust.
 *
 * `deliveredRate` is a MODEL and its own docblock says what it omits. A rate
 * needs `HandTracker.stats.fps` and a window somebody can see.
 */
import { describe, expect, it } from 'vitest'
import { deliveredRate, INFERENCE_WIDTH } from './handTracker'

/** 30 fps, which is what both recordings in `docs/CAMERA-01.md` were shot at. */
const FRAME_MS = 1000 / 30

const flat = (ms: number, n = 300): number[] => new Array(n).fill(ms)

/**
 * `detectForVideo`, ms, at ten points across `/clips/b.mp4` — six frames each,
 * cap of two hands, GPU delegate, taken with `__butter.benchInference`.
 */
const MEASURED = [41.0, 58.4, 42.1, 24.9, 22.7, 27.0, 39.0, 36.6, 37.9, 38.2]

/** The measured spread shifted by `ms`, long enough for the rate to settle. */
const shifted = (ms: number, n = 3000): number[] =>
  Array.from({ length: n }, (_, i) => MEASURED[i % MEASURED.length] + ms)

describe('the tracker delivers a staircase, not a slope', () => {
  it('drops every second frame the moment a CONSTANT cost passes the period', () => {
    // Two rows from the width sweep, same run, native against 640 wide.
    // This is the staircase at its sharpest, and it is a property of the drop
    // rule rather than a prediction about the app — see the spread gates below.
    expect(deliveredRate(flat(34.5), FRAME_MS).hz).toBeCloseTo(15, 1)
    expect(deliveredRate(flat(32.55), FRAME_MS).hz).toBeCloseTo(30, 1)
  })

  it('steps at every multiple of the frame period and is flat between them', () => {
    const at = (ms: number): number => +deliveredRate(flat(ms), FRAME_MS).hz.toFixed(1)

    expect(at(5)).toBe(30)
    expect(at(33.0)).toBe(30)
    expect(at(33.4)).toBe(15)
    expect(at(66.0)).toBe(15)
    expect(at(67.0)).toBe(10)

    // Flat within a tread: 28 ms saved inside one buys nothing whatsoever.
    expect(at(61)).toBe(at(33.4))
  })

  it('counts a frame that arrives exactly on the boundary as kept', () => {
    // Not a detail: at 33.33 the two readings are 30 Hz and 15 Hz, so a model
    // that rounded the wrong way would put the shipped 34.5 on the wrong side
    // of its own step. `deliveredRate`'s epsilon is here to be held.
    const exact = deliveredRate(flat(FRAME_MS), FRAME_MS)
    expect(exact.hz).toBeCloseTo(30, 1)
    expect(exact.dropped).toBe(0)
  })

  it('is bistable on the REAL cost, because the step sits inside the spread', () => {
    // 22.7 to 58.4 ms straddles one frame period — not two — which is what
    // makes a session cross the step in both directions continually, and is the
    // mechanism behind every "erratic" tracker reading in `NEXT.md`.
    expect(Math.min(...MEASURED)).toBeLessThan(FRAME_MS)
    expect(Math.max(...MEASURED)).toBeGreaterThan(FRAME_MS)
    expect(Math.max(...MEASURED)).toBeLessThan(2 * FRAME_MS)

    // And the rate it produces brackets what was measured live on this clip —
    // 12.9 Hz with the render on, 21.7 with it a no-op.
    const hz = deliveredRate(shifted(0), FRAME_MS).hz
    expect(hz).toBeGreaterThan(12.9)
    expect(hz).toBeLessThan(21.7)
  })

  it('says a small saving is worth NOTHING here, which is the governing result', () => {
    const at = (shift: number): number => +deliveredRate(shifted(shift), FRAME_MS).hz.toFixed(1)
    const base = at(0)

    // The whole of the bitmap downscale — 1.95 ms off detect, 0.2 ms back on
    // the upload — moves no sample of the distribution across the step.
    expect(at(-1.75)).toBe(base)
    expect(at(-3)).toBe(base)

    // It takes about 5 ms to move at all, and about 10 to be worth having.
    expect(at(-5)).toBeGreaterThan(base)
    expect(at(-10)).toBeGreaterThan(at(-5))
    expect(at(-10) / base).toBeGreaterThan(1.4)
  })

  it('puts the numHands cap on opposite sides of the step, which is the lever', () => {
    // Same window, ONE hand in frame on every frame, 30 frames a row, three
    // repeats: a cap of two medians 43.9 ms and a cap of one medians 21.0.
    // The cap of two is also 9.6 ms dearer than actually FINDING two hands
    // (34.3), which is the palm detector re-running to hunt for the hand it is
    // missing. Held here because it is the one measured change big enough to
    // reclassify the distribution — and the app pays it during summon, squeeze
    // and grab, all of which are one-handed.
    const capTwoOneHand = deliveredRate(flat(43.9), FRAME_MS)
    const capOneOneHand = deliveredRate(flat(21.0), FRAME_MS)
    const capTwoTwoHands = deliveredRate(flat(34.3), FRAME_MS)

    expect(capTwoOneHand.hz).toBeCloseTo(15, 1)
    expect(capOneOneHand.hz).toBeCloseTo(30, 1)
    expect(capTwoTwoHands.hz).toBeCloseTo(15, 1)

    // The design that survived measurement, from `benchInterleaved`: cap 1 on
    // EVERY frame so the aiming stream never switches tracker, plus a cap-2
    // probe on every tenth purely to notice a second hand — 23.7 ms, and 23.7 +
    // 33.2 on the probe frames. What is asserted is that it clears the step,
    // because clearing the step is the whole of the benefit.
    const survives = Array.from({ length: 3000 }, (_, i) => (i % 10 === 0 ? 23.7 + 33.2 : 23.7))
    expect(deliveredRate(survives, FRAME_MS).hz).toBeGreaterThan(25)

    // And the design that did NOT survive, kept so it is not re-proposed. It is
    // cheaper still, and it publishes a stream that jumps 11-16 px median and
    // 30-40 at p90 between trackers — 7-10 mm at the shipped frame, against a
    // 16 mm worst step that was judged bad enough to build `CLOSURE_TAU_MS` for.
    const alternating = Array.from({ length: 3000 }, (_, i) => (i % 10 === 0 ? 33.2 : 23.7))
    expect(deliveredRate(alternating, FRAME_MS).hz).toBeGreaterThan(
      deliveredRate(survives, FRAME_MS).hz,
    )
  })

  it('ships with the downscale off, and the reason is the line above', () => {
    // A ratchet on the decision, not on the code. Turning this on needs the
    // live measurement named beside the constant AND a saving big enough to
    // reclassify part of the distribution; 1.75 ms is not one.
    expect(INFERENCE_WIDTH).toBe(0)
  })
})
