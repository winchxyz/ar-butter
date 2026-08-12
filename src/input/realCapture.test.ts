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
import { CLOSURE_TAU_MS } from './handContacts'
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
  it('holds its latch over more of the capture, for one more flip', () => {
    // (b) from the task, and THE WINDOW THIS USED TO BE MEASURED IN WAS CHOSEN
    // BY THE CODE UNDER TEST. That is worth spelling out, because it is habit 4
    // and it cost this gate its meaning.
    //
    // It used to read the longest CONTINUOUS stretch with any caliper off
    // `off`, and bound the flips inside it at 1 per 3 s. With the fingertip
    // pairs alone that stretch is 216 samples of 420, 3.58 s, 1 flip — 0.84,
    // passing. Add the plate jaw and the same definition returns 420 samples,
    // 6.98 s and 6 flips — 2.58, failing — because the stretch is now the
    // WHOLE capture. The gate got worse by the caliper being engaged for twice
    // as long, which is the opposite of what it was written to detect.
    //
    // Measured both ways on spans that are not chosen by the answer:
    //
    //   span                    | pairs only        | + plate jaw
    //   the old code's 216      | 1 flip / 204 held | 1 flip / 204 held
    //   the whole 420 samples   | 5 flips / 243     | 6 flips / 368
    //
    // Identical inside the old window, to the sample. Over the whole capture
    // the caliper is latched on 88 % of it against 58 %, and the price is one
    // extra flip — 0.98 flips per latched second against 1.24. So it thrashes
    // LESS per second of gesture while giving half as much again of one.
    //
    // What this still does NOT cover: the 1-3 frame orange bursts in
    // `docs/CAMERA-01.md` Q4. Those are the SQUEEZE state, where
    // `compression = chord - gap` crosses zero with no hysteresis at all, and
    // reproducing them needs an object that moves with the hand.
    const read = (plateJaw: boolean) => {
      const r = replayCapture(window('squeeze'), { feedEvery: FEED_EVERY, summon: true, plateJaw })
      const seconds = (r.samples[r.samples.length - 1]!.t - r.samples[0]!.t) / 1000
      const latched = r.samples.map((s) => s.hands.some((h) => isLatched(h.caliper)))
      const held = latched.filter(Boolean).length
      return {
        held,
        flips: countFlips(latched),
        perLatchedSecond: countFlips(latched) / ((held / r.samples.length) * seconds),
        reEarned: r.reEarned,
        n: r.samples.length,
      }
    }
    const pairs = read(false)
    const both = read(true)
    // LENS-DEPENDENT: the caliper is screen-space rays onto the object's plane,
    // so these bounds are only meaningful at `LENS`. Re-take them at 817 mm.
    expect(both.held / both.n, LENS).toBeGreaterThan(0.85)
    expect(both.held, LENS).toBeGreaterThan(pairs.held * 1.4)
    expect(both.perLatchedSecond, LENS).toBeLessThan(pairs.perLatchedSecond)
    expect(both.perLatchedSecond, LENS).toBeLessThanOrEqual(1.1)
    // One re-earning, against none. A latch opened around the object twice is
    // the plate jaw's, and one over seven seconds is not the 1-3 frame burst
    // this file exists to catch.
    expect(both.reEarned, LENS).toBeLessThanOrEqual(1)
  })

  it('stops the orange bursts, and it is the closure filter that stops them', () => {
    // `docs/CAMERA-01.md` Q4: orange at f717, gone f718-723, back f724-726.
    // `NEXT.md` §4 has carried that as "the caliper's `squeeze` state has no
    // hysteresis... not reproduced in the replay rig and so not fixed", with a
    // band on `compression` as the named cure. BOTH HALVES ARE NOW ANSWERED AND
    // THE SECOND ONE IS WRONG.
    //
    // It reproduces, and what it needed was the control that did not exist when
    // it was last tried: `followGrip`, the object between the fingers, because
    // the recorded player was carrying theirs while the replay parked it. At
    // the 414 mm lens the player used, on the `squeeze` window, gaps between
    // runs of `squeeze` in 60 Hz samples — 2 to 6 of them is the 1-3 video
    // frames CAMERA-01 counted:
    //
    //   closure filter off (0 ms)   [25, 41, 6, 6, 11]   <- two bursts, and an 11
    //   closure filter on (90 ms)   [25, 41, 35]         <- none
    //
    // So the cure is already in the tree and it was built for something else:
    // `CLOSURE_TAU_MS` exists because a tracked finger gap steps 16 mm in one
    // 8.3 ms substep, and killing the flicker is a second thing it buys that
    // nobody had measured. A band on compression would be a second mechanism
    // for a symptom that no longer has one.
    //
    // Not the tracker, either: the delivered hand never vanishes in this run
    // (`lostFadeMs` carries it), and the `squeeze` window has a hand on 211 of
    // 211 raw frames. The `flicker` window does have three real dropouts, of 3,
    // 5 and 3 frames — that is a different mechanism and it is NOT this one.
    const spans = (closureTauMs: number) => {
      const r = replayCapture(window('squeeze'), {
        feedEvery: FEED_EVERY,
        summon: true,
        followGrip: true,
        closureTauMs,
      })
      const runsBetween = (flags: boolean[]): number[] => {
        const out: number[] = []
        let seen = false
        let run = 0
        for (const f of flags) {
          if (f) {
            if (seen && run > 0) out.push(run)
            seen = true
            run = 0
          } else if (seen) run++
        }
        return out
      }
      return {
        gaps: runsBetween(r.samples.map((s) => s.hands.some((h) => h.caliper === 'squeeze'))),
        handGaps: runsBetween(r.samples.map((s) => s.hands.length > 0)),
      }
    }
    const burst = (g: number[]): number[] => g.filter((x) => x >= 2 && x <= 6)
    const raw = spans(0)
    const filtered = spans(CLOSURE_TAU_MS)
    // LENS-DEPENDENT in the same way everything else here is; the COMPARISON
    // between two filter settings on one capture is not.
    expect(burst(raw.gaps).length, LENS).toBeGreaterThanOrEqual(2)
    expect(burst(filtered.gaps), LENS).toHaveLength(0)
    expect(filtered.gaps.length, LENS).toBeLessThan(raw.gaps.length)
    // The hand itself is present throughout, so nothing here is the tracker
    // dropping out — which is the other candidate and it is excluded, not
    // assumed away.
    expect(raw.handGaps, LENS).toHaveLength(0)
  })

  it('still reports the old window unchanged, which is what says the rest is new', () => {
    // The control for the test above: inside the span the fingertip pairs were
    // measured in, the plate jaw is not merely similar, it is identical — same
    // sample count, same flips, same latched count. Everything it adds, it adds
    // where the pairs had nothing.
    const spanOf = (plateJaw: boolean, at: { start: number; end: number } | null) => {
      const r = replayCapture(window('squeeze'), { feedEvery: FEED_EVERY, summon: true, plateJaw })
      const run =
        at ??
        longestRun(
          r.samples.map((s) => s.hands.some((h) => h.caliper !== 'off')),
          true,
        )
      const span = r.samples.slice(run.start, run.end)
      const latched = span.map((s) => s.hands.some((h) => isLatched(h.caliper)))
      return {
        run: { start: run.start, end: run.end },
        samples: span.length,
        latched: latched.filter(Boolean).length,
        flips: countFlips(latched),
      }
    }
    const pairs = spanOf(false, null)
    expect(pairs.samples, LENS).toBeGreaterThan(10)
    const both = spanOf(true, pairs.run)
    expect(both.latched, LENS).toBe(pairs.latched)
    expect(both.flips, LENS).toBe(pairs.flips)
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

const squeezeAt = (
  distanceM: number,
  opts: { grip?: boolean; plateJaw?: boolean } = {},
): number => {
  let n = 0
  for (const name of ['hold', 'squeeze', 'flicker'] as const) {
    n += replayCapture(window(name), {
      feedEvery: FEED_EVERY,
      summon: true,
      followGrip: opts.grip === true,
      plateJaw: opts.plateJaw ?? true,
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
    // denominator. Swept over the whole range, samples reaching `squeeze`,
    // with the fingertip pairs alone and then with the plate jaw as well:
    //
    //   ratio  0.40  0.61  0.81  1.04  1.30  1.50  1.65  1.82  2.02  2.27  3.46
    //   pairs     0     0     0   124   210    10   162   261    33    11     0
    //   + plate   0    72   127   145   210    61   162   263    42    71     0
    //
    // THE ZEROS AT AND BELOW THE SHIPPED SIZE WERE THE PINCH'S, NOT THE HAND'S,
    // and that is the whole of what the plate jaw found. This file used to
    // assert `toBe(0)` at the shipped size and call it "zero at every size at
    // or below the one that ships" — true of two nominated fingertips closing
    // on a 37 mm object, and false of a hand. Both readings are kept below so
    // the claim cannot quietly come back.
    //
    // The lottery caveat still holds and is why the gate that follows is on the
    // held column: with the object parked, whether the hand ever arrives over
    // it is re-rolled by every change of distance, and 61 sits between 210 and
    // 162 with nothing between them but luck.
    expect(squeezeAt(SIZES.shipped, { plateJaw: false })).toBe(0)
    expect(squeezeAt(SIZES.shipped)).toBeGreaterThan(50)
    expect(squeezeAt(SIZES.ratio2)).toBeGreaterThan(0)
  })

  it('doubles at 1.5 with the object held, which is the gate', () => {
    // `followGrip`: the object between thumb and index, where a hand that is
    // holding something holds it. It is the control that isolates size — the
    // lottery above is gone and the curve is smooth — and it is the fair test,
    // because the question is whether a squeeze WORKS, not whether the player
    // happened to reach the right patch of air.
    //
    //   ratio    0.40  0.61  0.81  1.04  1.30  1.50  1.65 | 1.82  2.02  2.27
    //   pairs     118   295   265   298   514   594   565 |  156     0    21
    //   + plate   118   312   385   323   514   594   571 |  156     0    21
    //
    // Identical through the whole middle of the band, and that is correct
    // rather than suspicious: the plate jaw runs only when no fingertip pair
    // is squeezing, so where the pinch works it is not consulted at all.
    const shipped = squeezeAt(SIZES.shipped, { grip: true })
    const big = squeezeAt(SIZES.ratio1_5, { grip: true })
    expect(shipped).toBeGreaterThan(250)
    expect(big).toBeGreaterThan(300)
    expect(big).toBeGreaterThan(shipped * 1.8)
  })

  it('has a ceiling, and the second jaw does not lift it', () => {
    // §4c predicted that thumb-against-fingers-and-palm was "the gesture that
    // would reach past 1.8". MEASURED, IT IS NOT, and the refutation is the
    // useful part of building it. Held, at the top of the range:
    //
    //   ratio    1.82  2.02  2.27  2.50  2.79  3.00  3.46
    //   pairs     156     0    21    20    25     0     0
    //   + plate   156     0    21    20    40    25     0
    //
    // Tens against the hundreds below 1.82, and 3.46 is zero either way. The
    // jaw IS wider — the widest gap the caliper evaluates goes 148.9 mm to
    // 179.7, +21 %, because thumb-to-pinky beats thumb-to-index — but a 21 %
    // aperture does not answer an object that has doubled. The ceiling is the
    // hand, exactly as it was: you cannot straddle something wider than you.
    //
    // What the plate jaw answers instead is the other two thirds of §4's
    // marker-outs — `noChord` and `straddleLost`, the LINE between two points
    // missing a small object. With the object parked at the shipped size,
    // samples reaching `ready` go 48 of 1320 to 301, and `squeeze` 0 to 72.
    // A bigger target, not a bigger aperture.
    //
    // The near clamp is deliberately past the playable band — the owner asked
    // for "чуть ли не на весь экран" and gets it — so this gate keeps the fact
    // recorded rather than forbidding the size.
    expect(squeezeAt(0.121, { grip: true })).toBeLessThan(50)
    expect(squeezeAt(SIZES.ratio1_5, { grip: true })).toBeGreaterThan(
      10 * squeezeAt(0.121, { grip: true }),
    )
    expect(squeezeAt(SIZES.ratio1_5, { grip: true })).toBeGreaterThan(
      squeezeAt(SIZES.ratio2, { grip: true }),
    )
  })

  it('opens the caliper where the pinch never found the object', () => {
    // THE gate for the plate jaw, and it is on `ready` rather than on
    // `squeeze`: `ready` is the caliper open around the object, which is the
    // thing the fingertip pairs could not get to with the object parked where
    // the summon left it. 48 samples of 1320 against 301.
    //
    // Squeeze follows it, 0 to 72, but squeeze is also whether the player
    // happened to close their hand in those samples, so the bound sits on the
    // half of it the gesture layer controls.
    const readyAt = (plateJaw: boolean): number => {
      let n = 0
      for (const name of ['hold', 'squeeze', 'flicker'] as const) {
        const r = replayCapture(window(name), {
          feedEvery: FEED_EVERY,
          summon: true,
          plateJaw,
          lens: LENSES.wide,
          objectDistanceM: SIZES.shipped,
        })
        n += r.samples.filter((s) =>
          s.hands.some((h) => h.caliper === 'ready' || h.caliper === 'squeeze'),
        ).length
      }
      return n
    }
    const pairs = readyAt(false)
    const both = readyAt(true)
    expect(pairs).toBeLessThan(100)
    expect(both).toBeGreaterThan(250)
    expect(both).toBeGreaterThan(pairs * 4)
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
