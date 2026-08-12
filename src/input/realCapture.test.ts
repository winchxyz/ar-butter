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
import { deliveredError, LENSES, replayCapture } from './replayHarness'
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

/*
 * What SIZE buys the caliper, on the owner's own hands.
 *
 * The 817 mm lens is physically right and it made the squeeze four times
 * harder: `NEXT.md` §4 replays these landmarks at both lenses and reads 440
 * frames reaching `squeeze` at 414 mm against 0 at 817. That was not a bug to
 * undo — the object really is 37 mm and the hand really is 190 — so the only
 * lever left is how big the object is CHOSEN to be, and this file is where the
 * choice has to pay for itself.
 *
 * Distance, not lens: the camera keeps its field of view and the object stands
 * closer, so the hand — which is projected onto the object's plane — lands
 * smaller in world units while the stick stays 115 mm. A lens change moves both
 * and cannot move their ratio; this moves one.
 *
 * Ratios below are `sizeRatioAt`'s: 115 mm of stick over a 190 mm hand assumed
 * at the lens's own 0.6 m, which is `docs/CAMERA-01.md` Q5's quantity and reads
 * 0.605 at the size that ships.
 */
const SIZES = { shipped: 0.6, ratio1: 0.3632, ratio1_5: 0.2421, ratio2: 0.1816 }

const squeezeAt = (distanceM: number, opts: { grip?: boolean } = {}): number => {
  let n = 0
  for (const name of ['hold', 'squeeze', 'flicker'] as const) {
    n += replayCapture(window(name), {
      feedEvery: FEED_EVERY,
      summon: true,
      followGrip: opts.grip === true,
      lens: LENSES.wide,
      objectDistanceM: distanceM,
    }).squeezeFrames
  }
  return n
}

describe('a bigger butter is a squeezable butter', () => {
  it('goes from never to hundreds, with the object where the summon put it', () => {
    // The headline, and the same measurement `NEXT.md` §4's "0 of 7953" is: the
    // object parked where an open palm left it, the player's hand wandering.
    // 1320 samples here rather than 7953 — this fixture is three windows of that
    // scan, not the whole of it — so read the counts against their own
    // denominator. Swept over the whole range, samples reaching `squeeze`:
    //
    //   ratio  0.40  0.52  0.61  0.73  0.81  0.91 |  1.04  1.21  1.30  1.40
    //   parked    0     0     0     0     0     0 |   123   167   205   232
    //
    //   ratio  1.50  1.65  1.82 | 2.02  2.27  2.79  3.46
    //   parked   10   162   261 |   33    11     8     0
    //
    // Zero at every size at or below the one that ships, and never zero above
    // it until the object outgrows the hand. The 10 at 1.50 is why the gate
    // below is not on this number: with the object parked, whether the hand
    // ever arrives over it is a lottery that every change of distance re-rolls,
    // and 10 sits between 232 and 162 with nothing between them but luck.
    expect(squeezeAt(SIZES.shipped)).toBe(0)
    expect(squeezeAt(SIZES.ratio2)).toBeGreaterThan(0)
  })

  it('doubles at 1.5 with the object held, which is the gate', () => {
    // `followGrip`: the object between thumb and index, where a hand that is
    // holding something holds it. It is the control that isolates size — the
    // lottery above is gone and the curve is smooth — and it is the fair test,
    // because the question is whether a squeeze WORKS, not whether the player
    // happened to reach the right patch of air.
    //
    //   ratio  0.40  0.61  1.04  1.30  1.50  1.65 | 1.82  2.02  2.27  3.46
    //   held    118   293   295   512   594   565 |  156     0    20     0
    const shipped = squeezeAt(SIZES.shipped, { grip: true })
    const big = squeezeAt(SIZES.ratio1_5, { grip: true })
    expect(shipped).toBeGreaterThan(250)
    expect(big).toBeGreaterThan(300)
    expect(big).toBeGreaterThan(shipped * 1.8)
  })

  it('has a ceiling, and it is the hand rather than a bug', () => {
    // Past a ratio of about 1.8 the caliper stops, and it is not a regression:
    // it must get two fingertips OUTSIDE the object, and a hand cannot straddle
    // something wider than itself. The near clamp is deliberately past this —
    // the owner asked for "чуть ли не на весь экран" and gets it — so this gate
    // exists to keep the fact recorded rather than to forbid the size.
    expect(squeezeAt(0.121, { grip: true })).toBe(0)
    expect(squeezeAt(SIZES.ratio1_5, { grip: true })).toBeGreaterThan(
      squeezeAt(SIZES.ratio2, { grip: true }),
    )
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
