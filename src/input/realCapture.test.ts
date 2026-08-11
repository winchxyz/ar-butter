/**
 * The gesture layer, against landmarks a camera actually produced.
 *
 * Every other hand test in this repo is fed `makeHand()`, and `testing.ts` is
 * honest in its header about why parametric hands are useful. What it does not
 * say — because nobody had checked — is that its metric skeleton is ONE fixed
 * canonical pose. `handOpenness` of a synthetic hand measures 1.63 whatever
 * `pinchRatio` a test passes, and 1.63 is a real OPEN PALM. So the synthetic
 * hand cannot make a fist, and no test built on it has ever been evidence about
 * one. That is how four green tests around the grab latch came to sit on top of
 * "I cannot grab it, every time I managed it was by accident".
 *
 * `fixtures/hands-real.json` is the answer: two windows of the owner's own
 * session, run back through the shipped MediaPipe at the recordings' own frame
 * rate. Synthetic hands stay — they say what they vary — but they are no longer
 * the only input.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { validate, type LandmarkCapture } from './capture'
import { countFlips, isLatched, longestRun } from './gestureTrace'
import { GRAB_LATCH, GRAB_LATCH_BEFORE } from './grabLatch'
import { handOpenness } from './handPose'
import { deliveredError, replayCapture } from './replayHarness'
import { makeHand } from './testing'

interface Fixture {
  source: string
  note: string
  videoWidth: number
  videoHeight: number
  windows: Record<string, { source: string; frames: LandmarkCapture['frames'] }>
}

const FIXTURE: Fixture = JSON.parse(
  readFileSync('src/input/fixtures/hands-real.json', 'utf8'),
) as Fixture

const window = (name: 'hold' | 'squeeze' | 'flicker'): LandmarkCapture => ({
  source: FIXTURE.source,
  note: FIXTURE.windows[name]!.source,
  videoWidth: FIXTURE.videoWidth,
  videoHeight: FIXTURE.videoHeight,
  frames: FIXTURE.windows[name]!.frames,
})

/**
 * Feed every 3rd detection. The fixture is at the recordings' 30 fps; the live
 * tracker in those same sessions managed about 10 Hz, and the flicker being
 * gated is a property of the rate the player actually had.
 */
const FEED_EVERY = 3

/**
 * WHICH LENS these numbers were taken through: 45 deg at 0.5 m, a 414 mm frame
 * — the shipped one, and the one `docs/CAMERA-01.md` was measured through. See
 * the header of `replayHarness.ts`.
 *
 * It splits this file in two, and the split is the useful part. The grab gates
 * are lens-INDEPENDENT: `handOpenness` is a ratio between two distances inside
 * one hand, so it never touches a camera matrix and a wider lens cannot move it.
 * The caliper and delivered-error gates are lens-DEPENDENT, because both are
 * built from screen-space rays cast onto the object's plane, and their bounds
 * will need re-taking when `claude/youthful-curran-b92d31` lands with its 817 mm
 * frame. Both are marked at the assertion.
 */
const LENS = '45 deg at 0.5 m, 414 mm frame'

/**
 * The longest stretch the player held their hand closed, read from openness
 * alone at the valley between the two measured modes.
 *
 * Deliberately NOT either threshold under test: an episode defined by the
 * decision would be a measurement of itself.
 */
const CLOSED = 1.4

function holdWindow(samples: ReturnType<typeof replayCapture>['samples'], index: number) {
  const closed = samples.map((s) => {
    const h = s.hands.find((x) => x.index === index)
    return h ? h.openness < CLOSED : undefined
  })
  const run = longestRun(closed, true)
  const slice = samples.slice(run.start, run.end)
  return {
    seconds: slice.length > 1 ? (slice[slice.length - 1]!.t - slice[0]!.t) / 1000 : 0,
    rows: slice.map((s) => s.hands.find((x) => x.index === index)),
  }
}

/**
 * Flips AFTER the latch first engages, so the engagement the player asked for
 * is not counted as a drop. The first version of this counted it and read 1 on
 * a hold that never once let go.
 */
function dropsAfterEngaging(vals: ReadonlyArray<boolean | undefined>): number {
  const first = vals.findIndex((v) => v === true)
  return first < 0 ? 0 : countFlips(vals.slice(first))
}

describe('the fixture itself', () => {
  it('is real landmarks, and enough of them', () => {
    for (const name of ['hold', 'squeeze', 'flicker'] as const) {
      const cap = window(name)
      validate(cap)
      expect(cap.frames.length, name).toBeGreaterThan(60)
      // Real captures drop hands; a fixture with a hand in every single frame
      // would be synthetic by another name.
      const withHands = cap.frames.filter((f) => f.hands.length > 0).length
      expect(withHands, name).toBeGreaterThan(60)
      expect(withHands, name).toBeLessThanOrEqual(cap.frames.length)
    }
  })

  it('spans both hand poses, which the synthetic hand cannot', () => {
    // THE reason this file exists. `makeHand` rotates one canonical skeleton, so
    // its openness is a constant — measured 1.63, which is an open palm — and
    // `pinchRatio` moves only the normalized landmarks, never the metric ones
    // `handOpenness` reads.
    const wide = handOpenness(makeHand({ cx: 0.5, cy: 0.5, scale: 0.15, pinchRatio: 1.4 }).world)
    const shut = handOpenness(makeHand({ cx: 0.5, cy: 0.5, scale: 0.15, pinchRatio: 0.1 }).world)
    expect(shut).toBeCloseTo(wide, 6)
    expect(wide).toBeGreaterThan(1.5)

    // The real capture does both, and the two poses are separated.
    const o = window('hold')
      .frames.flatMap((f) => f.hands.map((h) => handOpenness(Float32Array.from(h.world))))
      .sort((a, b) => a - b)
    const at = (q: number): number => o[Math.floor(o.length * q)]!
    expect(at(0.05)).toBeLessThan(GRAB_LATCH.fistOn)
    expect(at(0.95)).toBeGreaterThan(GRAB_LATCH.fistOff)
  })
})

describe('the grab holds a real fist', () => {
  it('does not drop the object through the longest hold in the recording', () => {
    // (a) from the task. The recordings contain no ten-second hold; the longest
    // continuous closed-hand episode in either is 6.6 s, and this is it.
    //
    // LENS-INDEPENDENT. `handOpenness` is a ratio inside one hand, so nothing
    // here survives or fails because of how wide the camera is assumed to be.
    const r = replayCapture(window('hold'), { feedEvery: FEED_EVERY, summon: true })
    let checked = 0
    for (const index of [0, 1]) {
      const w = holdWindow(r.samples, index)
      if (w.seconds < 2) continue
      checked++
      expect(dropsAfterEngaging(w.rows.map((x) => x?.grabbing)), `hand ${index}`).toBe(0)
    }
    expect(checked).toBeGreaterThan(0)
  })

  it('is a real improvement, not a re-tuned metric', () => {
    // The same landmarks through the same code path, with the shipped constants
    // — a bare 1.05 threshold on raw openness, no hysteresis, no debounce. The
    // `flicker` window is the 3.9 s closed hold this failed hardest on, found by
    // sweeping the whole recording rather than by picking a promising-looking
    // moment: 17 drops, against 0.
    const cap = window('flicker')
    const worstDrops = (tuning: typeof GRAB_LATCH): number => {
      const r = replayCapture(cap, { feedEvery: FEED_EVERY, summon: true, tuning })
      let worst = 0
      for (const index of [0, 1]) {
        const w = holdWindow(r.samples, index)
        if (w.seconds < 0.5) continue
        worst = Math.max(worst, dropsAfterEngaging(w.rows.map((x) => x?.grabbing)))
      }
      return worst
    }
    const before = worstDrops(GRAB_LATCH_BEFORE)
    const after = worstDrops(GRAB_LATCH)
    expect(before).toBeGreaterThan(10)
    expect(after).toBe(0)
  })

  it('still lets go when the hand genuinely opens', () => {
    // A latch that never releases is not a fix. Over the whole fixture the grab
    // must both engage and release, or the band has swallowed the gesture.
    const r = replayCapture(window('squeeze'), { feedEvery: FEED_EVERY, summon: true })
    const held = r.samples.map((s) => s.hands.some((h) => h.grabbing))
    expect(held.some(Boolean)).toBe(true)
    expect(held.some((v) => !v)).toBe(true)
  })
})

describe('the caliper on a real hand', () => {
  it('does not thrash its latch while a finger stays on the object', () => {
    // (b) from the task, and the window is chosen rather than assumed — say why.
    //
    // Measured first over the whole span from the first contact to the last, it
    // reads 4 flips in 4.6 s, 2.6 per 3 s, and fails. That measurement is wrong
    // here: the replayed object is placed where the summon put it and then
    // stays, while the player in the recording was carrying theirs around, so
    // most of that span is the hand genuinely somewhere else and a latch it
    // rightly does not hold. Over the longest CONTINUOUS stretch with a finger
    // on the object — the only window in which a flip can only be flicker —
    // the same run reads 1 flip in 3.58 s, and `reEarned` is 0: the caliper is
    // never made to be opened around the object twice.
    //
    // What this therefore does NOT cover: the 1-3 frame orange bursts in
    // `docs/CAMERA-01.md` Q4. Those are the SQUEEZE state, where
    // `compression = chord - gap` crosses zero with no hysteresis at all, and
    // reproducing them needs an object that moves with the hand.
    const r = replayCapture(window('squeeze'), { feedEvery: FEED_EVERY, summon: true })
    const run = longestRun(
      r.samples.map((s) => s.hands.some((h) => h.caliper !== 'off')),
      true,
    )
    expect(run.length).toBeGreaterThan(10)
    const span = r.samples.slice(run.start, run.end)
    const seconds = (span[span.length - 1]!.t - span[0]!.t) / 1000
    expect(seconds).toBeGreaterThan(2)
    const flips = countFlips(span.map((s) => s.hands.some((h) => isLatched(h.caliper))))
    // LENS-DEPENDENT: the caliper is screen-space rays onto the object's plane,
    // so this bound is only meaningful at `LENS`. Re-take it at 817 mm.
    expect((flips / seconds) * 3, LENS).toBeLessThanOrEqual(1)
    expect(r.reEarned, LENS).toBe(0)
  })
})

describe('the delivered hand keeps up', () => {
  it('is closer to the truth than no extrapolation, and than the shipped cap', () => {
    // (c) from the task, as the half of it a test can hold: how far the
    // fingertip the game DRAWS is from the one the camera saw, in pixels, with
    // the model fed at the rate the tracker really achieves.
    const cap = window('hold')
    const none = deliveredError(cap, { feedEvery: FEED_EVERY, tauMs: 0 })
    const shipped = deliveredError(cap, { feedEvery: FEED_EVERY, tauMs: 45 })
    const now = deliveredError(cap, { feedEvery: FEED_EVERY })

    // Measured on this window: 16.02/91.05 with no extrapolation, 14.24/73.05
    // at the shipped 45 ms cap, 13.63/64.82 now.
    // LENS-DEPENDENT in its units — the error is in image pixels, and a wider
    // lens changes what a pixel is worth — but the COMPARISON between three
    // extrapolation settings on one capture is not, since all three share it.
    expect(now.median, LENS).toBeLessThan(shipped.median)
    expect(now.p90, LENS).toBeLessThan(shipped.p90)
    // The p90 is where most of it is — that is the freeze at the end of a long
    // inference gap, and it comes down by 29% against not extrapolating at all.
    expect(now.p90).toBeLessThan(none.p90 * 0.8)
  })
})
