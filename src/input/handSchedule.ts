/**
 * Which MediaPipe instance runs on each camera frame, and which one the player
 * is aimed by.
 *
 * **The measurement this exists for.** `numHands` is a CAP, not a count, and a
 * cap of two costs 43.9 ms an inference with ONE hand in frame against 21.0 for
 * a cap of one — and 9.6 ms MORE than actually finding two hands (34.3). Short
 * of its cap MediaPipe re-runs palm detection every frame hunting for the hand
 * it is missing, so the toy is at its most expensive exactly when the player has
 * one hand up, which is what summon, squeeze and grab all are. Medians of 30
 * frames a row, three repeats, one hand verified in frame at 1.00 hands/frame;
 * the full table is in `handTracker.ts` beside `INFERENCE_WIDTH`.
 *
 * `HandTracker.pump` drops any frame arriving mid-inference, so delivered rate
 * is the camera's 30 Hz over an INTEGER. 43.9 ms is above the 33.33 ms frame
 * period and 21.0 is below it, which is the 15 Hz `docs/CAMERA-01.md` measured
 * and the owner played at. The renderer was blamed for it and is not near it:
 * the whole of `scene.render()` with `gl.finish()` forced is 0.6 ms.
 *
 * **The design that did NOT survive measurement, kept so it is not re-proposed.**
 * Alternating the PUBLISHED stream — cap 1 on nine frames in ten, cap 2 on the
 * tenth — is cheaper still and is wrong. Two instances tracking independently
 * disagree about the same hand on the same frame by 11-16 px median and 30-40 at
 * p90, which at 0.64 mm a pixel is 7-10 mm typically and 19-26 mm at p90,
 * injected straight into the aiming signal every Nth frame. `CLOSURE_TAU_MS`
 * exists because the worst single tracker step was 16 mm. That design buys 40 %
 * of inference by putting back the noise a previous session spent itself
 * removing. Measured by `benchInterleaved` in `videoScan.ts`.
 *
 * **What survives, and is what this file schedules.** Never switch the stream.
 * Run cap 1 on EVERY frame, so the hand being aimed with always comes from one
 * tracker, and run cap 2 additionally one frame in {@link PROBE_PERIOD} purely
 * to answer "is a second hand up?" — 23.7 + 33.2/10 = 27.0 ms against 43.9,
 * still under the step. The only switch left is the frame a second hand IS
 * found, which is a frame where the player is raising a hand rather than
 * gesturing with it.
 *
 * The cost risk on that design is refuted rather than assumed: a cap-1
 * landmarker called one frame in twenty still costs 22.9 ms against a 23.0 ms
 * control, so the gaps do not lose it its track.
 *
 * **Why this is a module and not eight lines inside the worker.** It was
 * specified and measured a session before it was built, and not built, because
 * `handWorker.ts` cannot be reached by any test — vitest has no DOM, no
 * `ImageBitmap` and no MediaPipe — so the change would have gone into the
 * most-complained-about subsystem with no way to run it. `NEXT.md` says the same
 * thing about `main.ts`'s grip bookkeeping after that bit twice: lift it out
 * into something importable rather than keep probing by hand. Everything here is
 * arithmetic over integers and milliseconds, so the policy is gated in
 * `handSchedule.test.ts` and the worker is left holding only the MediaPipe calls
 * that genuinely need a browser.
 */

/** A `numHands` value. This project only ever asks for one or two. */
export type Cap = 1 | 2

export interface FramePlan {
  /** The instance whose result carries the hand the player aims with. */
  primary: Cap
  /**
   * Run the cap-2 instance on this frame AS WELL, on the same bitmap, purely to
   * answer "is a second hand up?". Never instead of the primary — that is the
   * refuted design.
   */
  probe: boolean
}

export interface FrameFound {
  /** Hands returned by the primary instance. */
  primary: number
  /** Hands returned by the probe, or `null` if none ran on this frame. */
  probe: number | null
}

/** Which of the frame's two results the worker posts. */
export type Source = 'primary' | 'probe'

/**
 * Camera frames between cap-2 probes while one hand is up.
 *
 * 10, which is what `benchInterleaved` was swept at and what the 27.0 ms average
 * above is quoted for. At a 30 fps camera it is 333 ms to notice a second hand
 * going up — inside the summon's own 550 ms dwell, and inside the approach of
 * every two-handed gesture this toy has (tear, roll, twist all start with both
 * hands travelling in over about a second).
 *
 * It trades against cost linearly and against latency linearly, and neither end
 * is near a cliff: the probe frame costs 23.7 + 33.2 = 56.9 ms, which is between
 * one and two frame periods, so it drops exactly ONE camera frame however often
 * it fires. Period 10 therefore delivers 9 frames in 10.
 */
export const PROBE_PERIOD = 10

/**
 * How long a second hand must be absent before the primary drops back to cap 1,
 * ms.
 *
 * 500, and it is TIED rather than swept: it is `HandInputModel`'s `lostFadeMs`,
 * the point past which a hand with no detection is not delivered at all — no
 * markers, no colliders, no drawn hand. A second hand that has been gone longer
 * than the fade is a hand the app has already stopped drawing, so falling back
 * then cannot take away anything the player can still see.
 * `handSchedule.test.ts` holds the two equal, so moving one moves the other or
 * fails.
 *
 * It has to be a hold rather than an immediate drop because falling back is the
 * one remaining stream switch and MediaPipe loses a tracked hand routinely:
 * `docs/CAMERA-01.md`'s flicker window has three genuine dropouts, of 3, 5 and 3
 * frames at 30 fps. At cap 2's ~15 Hz delivered, 500 ms is about 8 delivered
 * frames, which clears all three with margin.
 */
export const SECOND_HAND_HOLD_MS = 500

/**
 * `detectForVideo`, ms, per instance and per situation. Every row is measured;
 * the provenance is in `handTracker.ts` beside `INFERENCE_WIDTH`.
 *
 * These are here rather than in the test because the whole justification for the
 * policy above is this table, and a gate that carried its own copy could pass
 * while the schedule it is gating was reasoning from different numbers.
 *
 * Read the levels with the caveat the source carries: absolute levels differ by
 * about 7 ms between runs an hour apart, and only the RATIOS reproduced. The
 * `cap1` / `probe` pair came from one run of `benchInterleaved` and so are
 * comparable with each other, which is the comparison the schedule turns on.
 */
export const INFERENCE_MS = {
  /** Cap 1, the hand it is tracking in frame. `benchInterleaved`'s cheap leg. */
  cap1: 23.7,
  /** Cap 2 run as the probe, same run as `cap1`. */
  probe: 33.2,
  /** Cap 2 with ONE hand in frame — the palm detector hunting. What ships today. */
  cap2Hunting: 43.9,
  /** Cap 2 with its full complement of two. Cheaper than hunting for one. */
  cap2Full: 34.3,
} as const

/** 30 fps, which is what both recordings in `docs/CAMERA-01.md` were shot at. */
export const FRAME_PERIOD_MS = 1000 / 30

export interface ScheduleTuning {
  probePeriod: number
  secondHandHoldMs: number
  /**
   * Start at cap 2 and never probe, which is what shipped before this module.
   *
   * **TRUE, and the reason is the owner's hands rather than a bench.** The
   * schedule above optimises the MEAN frame and this file's own arithmetic shows
   * what it does to the WORST one: the probe frame costs `cap1 + probe` =
   * 23.7 + 33.2 = **56.9 ms**, and `HandTracker.pump` drops every camera frame
   * that arrives mid-inference. So one-handed play ran nine frames at 30 Hz and
   * then stalled for two frame periods, three times a second, where the old
   * single instance ran a flat 43.9 ms — steady 15 Hz with no gaps at all.
   *
   * The mean improved, 43.9 → 27.0. The owner played both and reported the new
   * one as "лагает, пропадает" and the old one as smooth, and he is right:
   * a periodic hole is far more visible than a uniformly lower rate. `NEXT.md`
   * §4h has the arithmetic. Nobody measured jitter, only the mean — this is
   * habit 4 with the metric itself as the thing that was wrong.
   *
   * Set false to get the probe schedule back, and if you do, gate the WORST
   * inter-delivery gap and not the average, or this returns.
   */
  pinnedToCap2: boolean
}

export const SCHEDULE_TUNING: ScheduleTuning = {
  probePeriod: PROBE_PERIOD,
  secondHandHoldMs: SECOND_HAND_HOLD_MS,
  pinnedToCap2: true,
}

/**
 * The policy, as a state machine over camera frames.
 *
 * `plan()` and `settle()` must be called in pairs, once per frame, and `plan()`
 * deliberately mutates nothing — the plan is passed back in so a frame that was
 * planned and then abandoned (a bitmap that failed to decode) cannot advance the
 * probe cadence behind the scheduler's back.
 */
export class HandSchedule {
  private cap: Cap = 1
  /** Frames until the next probe. 0 means probe on the next `plan()`. */
  private untilProbe = 0
  /** When the second hand was last missed at cap 2, ms. −1 = both present. */
  private aloneSinceMs = -1

  /** Probes run, and times the published instance changed. For `trackerStats`. */
  probes = 0
  switches = 0

  /**
   * @param maxHands the app's own `numHands`. At 1 there is nothing to schedule
   *   — one instance, no probe — and the whole class degenerates to a constant.
   */
  constructor(
    private readonly maxHands: Cap = 2,
    private readonly tuning: ScheduleTuning = SCHEDULE_TUNING,
  ) {}

  /** The instance currently carrying the aiming stream. */
  get mode(): Cap {
    return this.tuning.pinnedToCap2 ? 2 : this.cap
  }

  plan(): FramePlan {
    if (this.maxHands === 1) return { primary: 1, probe: false }
    // See `pinnedToCap2`: a flat 43.9 ms beats 27.0 ms mean with a 56.9 ms hole
    // three times a second, because the hole is what a player feels.
    if (this.tuning.pinnedToCap2) return { primary: 2, probe: false }
    if (this.cap === 2) return { primary: 2, probe: false }
    return { primary: 1, probe: this.untilProbe <= 0 }
  }

  /**
   * Record what the frame found and say which result to post.
   *
   * @param nowMs a clock, for the fallback hold only. Frame indices would not
   *   do: the rate this schedule changes is the same rate they would be counted
   *   at, so a hold expressed in frames would be a hold that lengthens exactly
   *   when the tracker slows down.
   */
  settle(plan: FramePlan, found: FrameFound, nowMs: number): Source {
    if (plan.probe) {
      this.probes++
      this.untilProbe = this.tuning.probePeriod - 1
    } else {
      this.untilProbe--
    }

    if (this.cap === 1) {
      // The switch happens on the frame the second hand is FOUND, not the one
      // after it: the probe's result is the only one on this frame that has both
      // hands in it, and we have already paid for it.
      if (plan.probe && (found.probe ?? 0) >= 2) {
        this.cap = 2
        this.aloneSinceMs = -1
        this.switches++
        return 'probe'
      }
      return 'primary'
    }

    // At cap 2 the primary IS the two-hand instance, so it reports the second
    // hand leaving without any probe of its own.
    if (found.primary >= 2) {
      this.aloneSinceMs = -1
    } else if (this.aloneSinceMs < 0) {
      this.aloneSinceMs = nowMs
    } else if (nowMs - this.aloneSinceMs >= this.tuning.secondHandHoldMs) {
      this.cap = 1
      this.aloneSinceMs = -1
      this.untilProbe = this.tuning.probePeriod - 1
      this.switches++
    }
    return 'primary'
  }
}

/**
 * What a frame costs, given the plan and how many hands are really in front of
 * the camera.
 *
 * A model over {@link INFERENCE_MS}, and it exists so the rate gate is a
 * CONSEQUENCE of the policy rather than a hand-written array beside it. Feed its
 * output to `deliveredRate` in `handTracker.ts` to get the staircase.
 *
 * Its one unmeasured cell is stated rather than hidden: cap 1 with TWO hands
 * really in frame. It has its full complement, so by the mechanism above it
 * should skip palm detection and cost about what `cap1` costs, and that is what
 * this returns — but nobody has taken it, and the schedule only sits there for
 * at most one probe period before the probe promotes it to cap 2.
 */
export function frameCostMs(plan: FramePlan, handsInFrame: number): number {
  const primary =
    plan.primary === 1
      ? INFERENCE_MS.cap1
      : handsInFrame >= 2
        ? INFERENCE_MS.cap2Full
        : INFERENCE_MS.cap2Hunting
  const probe = plan.probe
    ? handsInFrame >= 2
      ? INFERENCE_MS.cap2Full
      : INFERENCE_MS.probe
    : 0
  return primary + probe
}
