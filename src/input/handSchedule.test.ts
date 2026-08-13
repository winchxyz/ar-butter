/**
 * The interleaved `numHands` schedule, gated as a policy.
 *
 * `handWorker.ts` cannot be reached by any test — no DOM, no `ImageBitmap`, no
 * MediaPipe — which is why this change was specified and measured a session
 * before it was built and then not built. Everything that decides anything lives
 * in `handSchedule.ts` and is arithmetic over integers and milliseconds, so it
 * is held here; the worker keeps only the MediaPipe calls that genuinely need a
 * browser.
 *
 * Two of these gates are on the property the measurement BOUGHT rather than on
 * the saving, and they are the ones to keep if the rest ever have to go: the
 * published stream never alternates, and it switches only when the number of
 * hands in front of the camera really changes. The cheaper design that violates
 * both is refuted in `handSchedule.ts`'s docblock and is worth 7-10 mm of
 * injected aiming noise.
 */
import { describe, expect, it } from 'vitest'
import {
  FRAME_PERIOD_MS,
  frameCostMs,
  HandSchedule,
  INFERENCE_MS,
  PROBE_PERIOD,
  SCHEDULE_TUNING,
  SECOND_HAND_HOLD_MS,
  type Cap,
} from './handSchedule'
import { deliveredRate } from './handTracker'
import { HandInputModel } from './handModel'

interface Frame {
  /** The instance whose result was published on this frame. */
  published: Cap
  /** How many hands that result carried. */
  hands: number
  probed: boolean
  costMs: number
}

/**
 * Run the schedule over a script of "how many hands are really in frame".
 *
 * The instances are modelled the only way this can be modelled without
 * MediaPipe: cap 1 returns at most one of them, cap 2 returns all of them. That
 * is exactly the property `numHands` names, and it is the only property of the
 * detector this policy reads.
 */
/**
 * The probe schedule is no longer what ships — see `pinnedToCap2`. Every test
 * below that describes the probe passes this, so the policy stays gated and
 * re-enabling it is a one-line change with its gates already written. The
 * SHIPPED policy is gated separately at the bottom of the file, on the worst
 * gap rather than the mean, which is the quantity that chose it.
 */
const PROBING = { ...SCHEDULE_TUNING, pinnedToCap2: false }

function run(
  handsInFrame: readonly number[],
  maxHands: Cap = 2,
  periodMs = FRAME_PERIOD_MS,
  tuning = PROBING,
): Frame[] {
  const schedule = new HandSchedule(maxHands, tuning)
  const out: Frame[] = []
  for (let i = 0; i < handsInFrame.length; i++) {
    const real = handsInFrame[i]!
    const plan = schedule.plan()
    const found = {
      primary: plan.primary === 1 ? Math.min(real, 1) : real,
      probe: plan.probe ? real : null,
    }
    const source = schedule.settle(plan, found, i * periodMs)
    out.push({
      published: source === 'probe' ? 2 : plan.primary,
      hands: source === 'probe' ? (found.probe ?? 0) : found.primary,
      probed: plan.probe,
      costMs: frameCostMs(plan, real),
    })
  }
  return out
}

/** Frames on which the published instance differs from the frame before. */
const switches = (frames: readonly Frame[]): number[] =>
  frames.reduce<number[]>((acc, f, i) => {
    if (i > 0 && f.published !== frames[i - 1]!.published) acc.push(i)
    return acc
  }, [])

const oneHand = (n: number): number[] => new Array(n).fill(1)
const flat = (ms: number, n = 600): number[] => new Array(n).fill(ms)

describe('the aiming stream comes from one tracker', () => {
  it('publishes cap 1 on EVERY frame while one hand is up', () => {
    const frames = run(oneHand(300))

    expect(frames.every((f) => f.published === 1)).toBe(true)
    expect(switches(frames)).toEqual([])

    // And it did run the probe — otherwise this passes by never looking.
    expect(frames.filter((f) => f.probed).length).toBe(30)
  })

  it('runs the cap-2 probe exactly one frame in PROBE_PERIOD', () => {
    const frames = run(oneHand(100))
    const at = frames.flatMap((f, i) => (f.probed ? [i] : []))

    expect(at[0]).toBe(0)
    const gaps = at.slice(1).map((v, i) => v - at[i]!)
    expect(new Set(gaps)).toEqual(new Set([PROBE_PERIOD]))
  })

  it('never publishes a probe result that does not carry a second hand', () => {
    // The refuted design publishes the cap-2 instance one frame in ten whatever
    // it found, which is where the 11-16 px median disagreement gets in.
    const frames = run(oneHand(100))
    expect(frames.some((f) => f.probed && f.published === 2)).toBe(false)
  })

  it('has nothing to schedule at a cap of one, and does not pretend to', () => {
    const frames = run(oneHand(50), 1)
    expect(frames.some((f) => f.probed)).toBe(false)
    expect(frames.every((f) => f.published === 1)).toBe(true)
  })
})

describe('the stream switches when the hands change and not otherwise', () => {
  it('notices a second hand within one probe period and switches once', () => {
    const raisedAt = 40
    const frames = run([...oneHand(raisedAt), ...new Array(200).fill(2)])

    const flips = switches(frames)
    expect(flips.length).toBe(1)
    expect(flips[0]! - raisedAt).toBeLessThanOrEqual(PROBE_PERIOD)

    // The switching frame is the probe frame itself: its result is the only one
    // on that frame carrying both hands, and it is already paid for.
    expect(frames[flips[0]!]!.probed).toBe(true)
    expect(frames[flips[0]!]!.hands).toBe(2)

    // Two hands delivered from then on, from one instance, with no further
    // probes — cap 2 sees the second hand leave without being asked. Counted
    // from the frame AFTER the switch, because the switching frame is itself the
    // probe frame that caused it.
    const after = frames.slice(flips[0]! + 1)
    expect(frames.slice(flips[0]!).every((f) => f.published === 2 && f.hands === 2)).toBe(true)
    expect(after.some((f) => f.probed)).toBe(false)
  })

  it('holds through the dropouts a real tracker takes', () => {
    // `docs/CAMERA-01.md`'s flicker window has three genuine dropouts, of 3, 5
    // and 3 frames at 30 fps. None of them is the player putting a hand down.
    const script = [...oneHand(20), ...new Array(300).fill(2)]
    for (const [at, len] of [
      [60, 3],
      [120, 5],
      [200, 3],
    ] as const) {
      for (let i = at; i < at + len; i++) script[i] = 1
    }
    const frames = run(script)

    expect(switches(frames).length).toBe(1)
    expect(frames.at(-1)!.published).toBe(2)
  })

  it('falls back a fade after the second hand really goes, and not before', () => {
    const downAt = 120
    const script = [...oneHand(20), ...new Array(100).fill(2), ...oneHand(200)]
    const fellBackAfter = (periodMs: number): number => {
      const flips = switches(run(script, 2, periodMs))
      expect(flips.length).toBe(2)
      return flips[1]! - downAt
    }

    // Two frame periods of slack, and both are real rather than margin: the hold
    // expires between frames so the frame that notices is up to one late, and
    // that frame's `plan()` was already made so the published switch is one
    // later again. Bounded in FRAMES because the boundary sample here misses by
    // 5e-13 ms — `i * FRAME_PERIOD_MS` reaching 4500.0 two ways — which is an
    // artefact of a synthetic clock and cannot arise on `performance.now()`.
    const holdFrames = SECOND_HAND_HOLD_MS / FRAME_PERIOD_MS
    const at30 = fellBackAfter(FRAME_PERIOD_MS)
    expect(at30).toBeGreaterThanOrEqual(Math.floor(holdFrames))
    expect(at30).toBeLessThanOrEqual(Math.ceil(holdFrames) + 2)

    // The hold is a DURATION and this is what says so: halve the tracker's rate
    // and it falls back after HALF the frames, over the same milliseconds. A
    // hold counted in frames would take the same count at both rates — which is
    // a hold that lengthens exactly when the tracker slows down, and the tracker
    // slowing down is the entire subject of this file.
    const at15 = fellBackAfter(2 * FRAME_PERIOD_MS)
    expect(at15).toBeLessThan(at30)
    expect(at15 * 2 * FRAME_PERIOD_MS).toBeGreaterThanOrEqual(SECOND_HAND_HOLD_MS)
    expect(at15 * 2).toBeLessThanOrEqual(at30 + 2)

    // And it is back to publishing cap 1 every frame, probe included.
    const frames = run(script)
    const after = frames.slice(switches(frames)[1]!)
    expect(after.every((f) => f.published === 1)).toBe(true)
    expect(after.some((f) => f.probed)).toBe(true)
  })

  it('ties the fallback hold to the fade past which no hand is drawn', () => {
    // Not a swept constant. Past `lostFadeMs` the hand is not delivered at all —
    // no markers, no colliders, no drawn hand — so a second hand gone longer
    // than the fade is one the app has already stopped showing, and dropping the
    // cap then cannot take away anything the player can still see. A ratchet:
    // moving one moves the other or fails here.
    expect(SECOND_HAND_HOLD_MS).toBe(new HandInputModel().lostFadeMs)
  })
})

describe('what it is worth, on the drop rule that produces the 15 Hz', () => {
  const rate = (costs: readonly number[]): number =>
    +deliveredRate(costs, FRAME_PERIOD_MS).hz.toFixed(1)

  it('clears the frame period during one-handed play, which is the whole point', () => {
    // Summon, squeeze and grab are all one-handed, and one hand up is where a
    // cap of two is at its most expensive — 43.9 ms, above the 33.33 ms period,
    // so every second camera frame is dropped.
    const today = rate(flat(INFERENCE_MS.cap2Hunting))
    expect(today).toBeCloseTo(15, 1)

    const scheduled = rate(run(oneHand(600)).map((f) => f.costMs))
    expect(scheduled).toBeGreaterThan(25)
    expect(scheduled / today).toBeGreaterThan(1.7)
  })

  it('averages the 27.0 ms the design was quoted at', () => {
    // 23.7 + 33.2/10. Asserted against the schedule's own decisions rather than
    // restated, so a change to `PROBE_PERIOD` that broke the arithmetic would
    // fail here rather than pass a copy of the answer.
    const costs = run(oneHand(600)).map((f) => f.costMs)
    const mean = costs.reduce((a, b) => a + b, 0) / costs.length
    expect(mean).toBeCloseTo(27.0, 1)

    // The probe frame costs between one and two frame periods, so it drops
    // exactly one camera frame however often it fires. That is why the period
    // is not near a cliff in either direction.
    const probeFrame = INFERENCE_MS.cap1 + INFERENCE_MS.probe
    expect(probeFrame).toBeGreaterThan(FRAME_PERIOD_MS)
    expect(probeFrame).toBeLessThan(2 * FRAME_PERIOD_MS)
  })

  it('costs two-handed play nothing, because it is already cap 2 there', () => {
    // Tear, roll and twist need both hands and therefore need cap 2, at 34.3 ms
    // and 15 Hz. That is what ships today and what ships after. The change is
    // one-handed play only, and saying so is the honest size of it.
    // Measured on the steady state, past the one-handed lead-in: the ramp is
    // cheap frames and averaging them in would have this reading 15.4 and
    // claiming two-handed play got faster, which it did not.
    const frames = run([...oneHand(20), ...new Array(580).fill(2)])
    const settled = frames.slice(switches(frames)[0]! + 1)
    expect(settled.every((f) => f.published === 2)).toBe(true)
    expect(rate(settled.map((f) => f.costMs))).toBeCloseTo(rate(flat(INFERENCE_MS.cap2Full)), 1)
  })

  it('is dearer than the refuted design, which is the price of not switching', () => {
    // Alternating the published stream is cheaper — it runs one instance a frame
    // instead of two on probe frames — and it puts 7-10 mm of disagreement into
    // the aiming signal every tenth frame. Held so the cheaper number cannot be
    // quoted without the reason it was not taken.
    const alternating = Array.from({ length: 600 }, (_, i) =>
      i % PROBE_PERIOD === 0 ? INFERENCE_MS.probe : INFERENCE_MS.cap1,
    )
    expect(rate(alternating)).toBeGreaterThan(rate(run(oneHand(600)).map((f) => f.costMs)))
  })
})

describe('what SHIPS, gated on the worst gap and not the mean', () => {
  const shipped = (hands: readonly number[]): Frame[] =>
    run(hands, 2, FRAME_PERIOD_MS, SCHEDULE_TUNING)

  it('never probes, so no frame costs more than a steady cap-2 inference', () => {
    const costs = shipped(oneHand(600)).map((f) => f.costMs)
    expect(Math.max(...costs)).toBeCloseTo(INFERENCE_MS.cap2Hunting, 1)
    expect(new Set(costs).size).toBe(1)
  })

  it('is flat: the worst frame equals the mean, which the probe schedule is not', () => {
    const flatCosts = shipped(oneHand(600)).map((f) => f.costMs)
    const mean = flatCosts.reduce((a, b) => a + b, 0) / flatCosts.length
    expect(Math.max(...flatCosts) - mean).toBeCloseTo(0, 6)

    // The refuted alternative, for contrast: a better mean bought with a hole.
    const probed = run(oneHand(600)).map((f) => f.costMs)
    const probedMean = probed.reduce((a, b) => a + b, 0) / probed.length
    expect(probedMean).toBeLessThan(mean)
    expect(Math.max(...probed)).toBeGreaterThan(mean)
  })

  it('publishes cap 2 from the first frame, so a second hand needs no discovery', () => {
    const f = shipped([1, 1, 2, 2, 1, 1])
    expect(f.every((x) => x.published === 2)).toBe(true)
    expect(switches(f)).toEqual([])
    expect(f[2]!.hands).toBe(2)
  })
})
