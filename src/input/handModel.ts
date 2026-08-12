/**
 * Turns raw MediaPipe landmarks into the handful of numbers the game actually
 * plays with: where each fingertip is in world space, how fast it is moving,
 * how hard it is pressing, and whether the hand is pinching.
 *
 * The hard part is DEPTH. A single webcam gives no real Z, so "pressing into
 * the butter" is inferred from apparent hand size: move your hand toward the
 * camera and the wrist-to-knuckle distance grows. That needs a per-player rest
 * distance, which is learned continuously rather than asked for up front —
 * nobody wants a calibration screen in a toy.
 */
import type { Fingertip, HandState, InputFrame } from '../core/types'
import { GrabLatch, GRAB_LATCH, type GrabLatchTuning } from './grabLatch'
import { handOpenness } from './handPose'
import type { HandFrame } from './handWorker'
import { FINGERTIPS, LANDMARK_COUNT, LM } from './landmarks'
import { LandmarkFilter, OneEuroFilter } from './oneEuro'

const MAX_HANDS = 2

const TUNING = {
  /** How much bigger the hand looks at full press, as a fraction of rest size. */
  pressRange: 0.35,
  /** Per-update blend of the learned rest distance. Slow, so pressing doesn't erase it. */
  restAdapt: 0.015,
  /** thumb-to-index distance / hand scale: above = open, below = pinched. */
  pinchOpen: 0.55,
  pinchClosed: 0.22,
  /**
   * Grab latch. Ultraleap publishes 0.8 engage / 0.7 release for exactly this
   * decision and is the only vendor that publishes a pair at all; ours is wider
   * because our pinch is a smoothstep over a normalised distance rather than
   * their strength curve, and a wide band is the safer error.
   */
  grabOn: 0.7,
  grabOff: 0.45,
  /**
   * How long the pinch must hold its new state before the latch follows, ms.
   *
   * Amplitude hysteresis alone still flickers when a landmark jumps across the
   * threshold for a single inference — at 30 Hz that is one frame, and it
   * drops the object. The touchless-interface literature pairs hysteresis with
   * a ~100 ms temporal debounce for this reason.
   */
  grabDebounceMs: 100,
  /** Fingertip collider radius in world units, at zero and full press. */
  radiusMin: 0.05,
  radiusMax: 0.095,
  /**
   * Confidence reaches 0 this long after a hand was last seen (ms), and past
   * it nothing is delivered at all — no markers, no colliders, no drawn hand.
   *
   * 500, and 220 IS WHAT IT WAS. The old value was shorter than the tracker's
   * own p90 interval between detections, which `docs/CAMERA-01.md` measured at
   * 259-486 ms, so an ordinary stall — not a dropout, a stall — blanked the
   * hand. Nothing said so, because every gate in this repo feeds the model at a
   * uniform 10 Hz and 100 ms is comfortably inside 220.
   *
   * Swept on the owner's own 648 frames, feeding at fixed intervals and asking
   * how often a hand is really in front of the camera and none is delivered:
   *
   *   feed interval    46    77   100   180   259   350   486 ms
   *   fade 220 %      0.2   0.0   0.0   2.0  14.0  37.2  52.9   <- was
   *   fade 350 %      0.0   0.0   0.0   1.1   1.7   0.9  26.4
   *   fade 500 %      0.0   0.0   0.0   0.5   1.1   0.5   0.0   <- ships
   *   fade 700 %      0.0   0.0   0.0   0.0   0.3   0.0   0.0
   *
   * 500 is the knee: it takes the worst measured p90 to zero, and 700 buys
   * 0.3 points at one interval for another 200 ms of ghost.
   *
   * The price is a hand drawn with none in front of the camera, and this
   * fixture CANNOT price it — every hand-free stretch in it is 1-5 frames, so
   * all 15 such frames sit inside a fade window at 220 as well as at 700, and
   * the ghost count is identical across the whole sweep. What is bounded by
   * construction: the ghost is stationary, because `maxExtrapolationMs` stops
   * carrying it after 110 ms, and it is fading, because that is what this
   * constant does. Judge it against a real camera.
   *
   * Two consumers change with it, both in the right direction. A grip is
   * released at confidence 0 (`main.ts:414`), so it now survives a stall
   * instead of dropping the butter for no reason — the exact complaint
   * `grabDebounceMs` above exists for. And the summon's `confidence > 0.5`
   * window goes 110 ms to 250; it needs 550 ms of continuous open palm, so a
   * stale sample extends a dwell rather than inventing one.
   */
  lostFadeMs: 500,
  /**
   * How far the hand is carried past its last tracked frame, ms.
   *
   * 45 ms, and that was simply too short. Measured on this machine replaying the
   * owner's own session, detections arrive a median 46-77 ms apart with a p90 of
   * 259-486 ms, so past 45 ms the delivered hand stopped dead — frozen for the
   * back half of a typical gap and for most of a long one, then jumping. That is
   * what `docs/CAMERA-01.md` Q4 read off the markers ("piecewise-constant for ~3
   * video frames, then move 25-32 px") and called an update interval rather than
   * a fault. It is both.
   *
   * Swept against 30 Hz ground truth over 3318 real detections, as the distance
   * in pixels between the fingertip the game DRAWS and the one the camera saw,
   * median / p90 across the three captures:
   *
   *     no extrapolation   18.3/110.7   32.4/127.5   21.6/210.2
   *     cap  45 ms         14.8/ 78.8   25.8/ 86.0   18.7/131.4   <- shipped
   *     cap  75 ms         13.6/ 69.6   23.2/ 75.0   17.1/ 96.5
   *     cap 110 ms         13.5/ 69.2   23.1/ 72.1   16.9/ 91.6   <- best
   *     cap 200 ms         13.6/ 69.2   23.1/ 73.4   17.2/ 99.3
   *
   * Flat past ~130 ms because `lostFadeMs` has dropped the hand by then anyway.
   *
   * An exponential ease — lead = tau*(1 - exp(-age/tau)), so the hand glides to
   * a halt instead of stopping — was tried first and is REFUTED: at every tau it
   * measured worse than a hard cap at the same value (ease 90 gave 14.8/80.9
   * against the cap's 13.5/69.2), because for a young sample it delivers less
   * lead than the sample's own age and the young samples are most of them.
   */
  maxExtrapolationMs: 110,
  /**
   * Openness is the fist signal, and it was read RAW.
   *
   * `filter` above smooths the normalized image landmarks; the metric world
   * landmarks that `handOpenness` reads were passed straight through. Measured
   * over 3400 real detections, |Δ openness| between consecutive frames has a
   * median of 0.02-0.04 but a p90 of 0.13-0.30 — and the whole distance from
   * the closed-hand mode (1.10) to the valley (1.33) is 0.23. So one frame of
   * ordinary noise is the width of the decision.
   *
   * One Euro rather than a plain low-pass for the usual reason: a fist has to
   * be able to open quickly without the release lagging behind the hand.
   */
  opennessCutoff: 1.0,
  opennessBeta: 2.0,
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0))
  return t * t * (3 - 2 * t)
}

class Slot {
  active = false
  handedness: 'Left' | 'Right' = 'Left'
  readonly filter = new LandmarkFilter(LANDMARK_COUNT * 3)
  /** Smoothed landmarks, still in normalized image space. */
  readonly smoothed = new Float32Array(LANDMARK_COUNT * 3)
  /** Smoothed landmarks in world space, xy interleaved. */
  readonly world = new Float32Array(LANDMARK_COUNT * 2)
  readonly velocity = new Float32Array(LANDMARK_COUNT * 2)
  private readonly prevWorld = new Float32Array(LANDMARK_COUNT * 2)
  private hasPrev = false
  /**
   * Largest RAW landmark step on the most recent inference, in normalized image
   * units. Measurement only — nothing reads it to decide anything.
   *
   * Raw rather than filtered on purpose: this is meant to answer "how far does
   * the world move when the tracker finally speaks", which is the size of the
   * step the player feels. `docs/CAMERA-01.md` Q4 measured the same quantity off
   * the rendered markers at 25-32 px and could not tell it apart from tracking
   * failure; here the two are separable, because a filtered signal moving 25 px
   * while the raw signal moved 25 px is an update interval, not a glitch.
   */
  lastJump = 0
  private readonly prevRaw = new Float32Array(LANDMARK_COUNT * 3)
  private hasRaw = false

  restScale = 0
  press = 0
  pinch = 0
  grabbing = false
  /** Smoothed `handOpenness`: about 1.1 for a closed hand, 1.7 for a flat palm. */
  openness = 0
  /** The latched half of `grabbing` that came from a closed hand, not a pinch. */
  fist = false
  /** When the pinch first asked to flip the latch, ms. 0 = not asking. */
  private grabSince = 0
  private readonly opennessFilter = new OneEuroFilter({
    minCutoff: TUNING.opennessCutoff,
    beta: TUNING.opennessBeta,
    dCutoff: 1,
  })
  private readonly grip = new GrabLatch()
  lastSeenMs = -Infinity

  reset(): void {
    this.filter.reset()
    this.velocity.fill(0)
    this.hasPrev = false
    this.hasRaw = false
    this.lastJump = 0
    this.restScale = 0
    this.press = 0
    this.pinch = 0
    this.grabbing = false
    this.pinchLatched = false
    this.grabSince = 0
    this.openness = 0
    this.fist = false
    this.opennessFilter.reset()
    this.grip.reset()
  }

  /** Metric landmarks, passed straight through for orientation maths. */
  readonly metric = new Float32Array(LANDMARK_COUNT * 3)

  /** Overridable so a gate can replay the same landmarks against both tunings. */
  latchTuning: GrabLatchTuning = GRAB_LATCH

  ingest(frame: HandFrame, dt: number, nowMs: number, aspect: number): void {
    this.handedness = frame.handedness
    this.lastSeenMs = nowMs
    if (frame.world.length === this.metric.length) this.metric.set(frame.world)

    if (this.hasRaw) {
      let worst = 0
      for (let i = 0; i < LANDMARK_COUNT; i++) {
        const dx = frame.landmarks[i * 3]! - this.prevRaw[i * 3]!
        const dy = frame.landmarks[i * 3 + 1]! - this.prevRaw[i * 3 + 1]!
        const d = Math.hypot(dx, dy)
        if (d > worst) worst = d
      }
      this.lastJump = worst
    }
    this.prevRaw.set(frame.landmarks)
    this.hasRaw = true

    this.filter.filterInto(frame.landmarks, this.smoothed, dt)

    // Mirror x so moving your hand right moves it right on screen, and flip y
    // because image space counts down from the top while world space counts up.
    for (let i = 0; i < LANDMARK_COUNT; i++) {
      this.world[i * 2] = (1 - 2 * this.smoothed[i * 3]!) * aspect
      this.world[i * 2 + 1] = 1 - 2 * this.smoothed[i * 3 + 1]!
    }

    if (this.hasPrev && dt > 0) {
      for (let i = 0; i < LANDMARK_COUNT * 2; i++) {
        this.velocity[i] = (this.world[i]! - this.prevWorld[i]!) / dt
      }
    }
    this.prevWorld.set(this.world)
    this.hasPrev = true

    this.updateDepth()
    this.updatePinch(nowMs)
    this.updateGrip(dt, nowMs)
    this.active = true
  }

  /**
   * The one latched answer to "is this hand holding it".
   *
   * `main.ts` used to compute the fist half itself, as a bare threshold on raw
   * openness, and OR it with this class's carefully latched pinch. Two halves,
   * one latched and one not, and the unlatched one set the flicker rate of the
   * pair: measured over the owner's own recordings the shipped test flipped
   * 7.3 times per 10 s of tracked hand, against 2.5 with the same signal put
   * through hysteresis and a debounce. See `grabLatch.ts` for where the band
   * comes from.
   */
  private updateGrip(dt: number, nowMs: number): void {
    const raw = handOpenness(this.metric)
    // A hand whose metric landmarks did not arrive reads 0, which is not "a
    // very tight fist" — it is no measurement, and feeding it to the filter
    // would drag the smoothed value through the whole band.
    if (raw > 0) {
      this.openness = this.latchTuning.smoothOpenness
        ? this.opennessFilter.filter(raw, dt)
        : raw
    }
    this.grabbing = this.grip.update(this.openness, this.pinchLatched, nowMs, this.latchTuning)
    this.fist = this.openness > 0 && this.grip.fistAt(this.openness, this.latchTuning)
  }

  /** The pinch's own latch, kept separate so the grip can be told what caused it. */
  private pinchLatched = false

  /** Apparent hand size, in normalized image units. Our only depth cue. */
  private get scale(): number {
    const dx = this.smoothed[LM.MIDDLE_MCP * 3]! - this.smoothed[LM.WRIST * 3]!
    const dy = this.smoothed[LM.MIDDLE_MCP * 3 + 1]! - this.smoothed[LM.WRIST * 3 + 1]!
    return Math.hypot(dx, dy)
  }

  private updateDepth(): void {
    const scale = this.scale
    if (scale <= 1e-4) return

    if (this.restScale <= 0) {
      this.restScale = scale
    } else {
      // Only relax the rest distance while the player is NOT pressing, otherwise
      // holding a press for a few seconds would quietly redefine "at rest" and
      // the butter would spring back under a finger that never moved.
      const adapt = TUNING.restAdapt * (1 - this.press)
      this.restScale += (scale - this.restScale) * adapt
    }

    this.press = clamp01((scale / this.restScale - 1) / TUNING.pressRange)
  }

  private updatePinch(nowMs: number): void {
    const scale = this.scale
    if (scale <= 1e-4) return

    const dx = this.smoothed[LM.THUMB_TIP * 3]! - this.smoothed[LM.INDEX_TIP * 3]!
    const dy = this.smoothed[LM.THUMB_TIP * 3 + 1]! - this.smoothed[LM.INDEX_TIP * 3 + 1]!
    const ratio = Math.hypot(dx, dy) / scale

    this.pinch = smoothstep(TUNING.pinchOpen, TUNING.pinchClosed, ratio)

    // Hysteresis: a bare threshold makes the grab chatter on and off while the
    // player holds their fingers right at the boundary, which feels broken.
    //
    // Plus a temporal debounce on top. Amplitude hysteresis alone still drops
    // the object when a landmark jumps across the band for a single inference,
    // and at 30 Hz that is one frame — invisible to the player, who only sees
    // the butter fall out of their hand for no reason.
    const wants = this.pinchLatched ? this.pinch >= TUNING.grabOff : this.pinch > TUNING.grabOn
    if (wants === this.pinchLatched) {
      this.grabSince = 0
      return
    }
    if (this.grabSince === 0) this.grabSince = nowMs
    if (nowMs - this.grabSince >= TUNING.grabDebounceMs) {
      this.pinchLatched = wants
      this.grabSince = 0
    }
  }

  /** How long confidence takes to reach zero, ms. Set by the model. */
  fadeMs = TUNING.lostFadeMs

  confidenceAt(nowMs: number): number {
    if (!this.active) return 0
    const since = nowMs - this.lastSeenMs
    return 1 - clamp01(since / this.fadeMs)
  }
}

export class HandInputModel {
  private readonly slots = [new Slot(), new Slot()]
  private lastUpdateMs = 0
  aspect = 1

  /**
   * How far the delivered hand is carried past its last detection, ms, and
   * whether it eases toward that bound or stops dead at it. Both public so a
   * sweep can put a number on the choice rather than arguing it — which is how
   * the ease came to be refuted. See `maxExtrapolationMs`.
   */
  extrapolationTauMs = TUNING.maxExtrapolationMs
  extrapolationEase = false

  /**
   * How long a hand survives without a detection, ms. See `lostFadeMs`.
   * Public for the same reason as the two above: so it can be swept.
   */
  get lostFadeMs(): number {
    return this.slots[0]!.fadeMs
  }
  set lostFadeMs(ms: number) {
    for (const s of this.slots) s.fadeMs = ms
  }

  /** @param tuning grab-latch band, overridable so a gate can compare tunings. */
  constructor(tuning: GrabLatchTuning = GRAB_LATCH) {
    for (const s of this.slots) s.latchTuning = tuning
  }

  /** Feed one detection result. Call from HandTracker.onResult. */
  update(frames: HandFrame[], nowMs: number): void {
    const dt = this.lastUpdateMs > 0 ? (nowMs - this.lastUpdateMs) / 1000 : 1 / 30
    this.lastUpdateMs = nowMs

    const claimed = [false, false]

    // Keep a hand in the same slot across frames so its filter history — and
    // therefore its learned rest distance — survives.
    for (const frame of frames.slice(0, MAX_HANDS)) {
      let idx = this.slots.findIndex(
        (s, i) => !claimed[i] && s.active && s.handedness === frame.handedness,
      )
      if (idx < 0) idx = claimed.findIndex((c) => !c)
      if (idx < 0) continue

      claimed[idx] = true
      const slot = this.slots[idx]!
      // A hand that has been gone a while is a new hand: drop the filter state
      // so it appears where it actually is instead of sliding in from limbo.
      if (nowMs - slot.lastSeenMs > slot.fadeMs * 4) slot.reset()
      slot.ingest(frame, dt, nowMs, this.aspect)
    }

    for (let i = 0; i < MAX_HANDS; i++) {
      if (!claimed[i] && this.slots[i]!.confidenceAt(nowMs) <= 0) {
        this.slots[i]!.active = false
      }
    }
  }

  /**
   * Read the current input, extrapolated to `nowMs`. Tracking runs at ~30 Hz
   * and rendering at 60+, so without this the fingertips visibly step.
   */
  sample(nowMs: number): InputFrame {
    const hands: HandState[] = []
    const fingertips: Fingertip[] = []

    for (let h = 0; h < MAX_HANDS; h++) {
      const slot = this.slots[h]!
      const confidence = slot.confidenceAt(nowMs)
      if (confidence <= 0) continue

      const age = Math.max(0, nowMs - slot.lastSeenMs)
      const tau = this.extrapolationTauMs
      const lead = this.extrapolationEase
        ? (tau * (1 - Math.exp(-age / tau))) / 1000
        : Math.min(age, tau) / 1000
      const points = new Float32Array(LANDMARK_COUNT * 2)
      for (let i = 0; i < LANDMARK_COUNT * 2; i++) {
        points[i] = slot.world[i]! + slot.velocity[i]! * lead
      }

      const tips: Fingertip[] = []
      for (let f = 0; f < FINGERTIPS.length; f++) {
        const lm = FINGERTIPS[f]!

        // Press comes from apparent hand closure ALONE — the hand growing on
        // screen as it comes toward the camera — and never from landmark z.
        //
        // It used to add `-z / restScale` at gain 0.5, so up to half the press
        // could come from MediaPipe's z. That axis is supervised on synthetic
        // data, Google calls the output 2.5D, and it is relative to the wrist,
        // so it is the noisiest channel the model emits. The intent was good
        // (jab one finger at the camera and it should press without moving your
        // whole hand) but the signal cannot carry it, and the result was a press
        // that jumped around under a still hand. `handContacts.ts`'s own
        // docblock already promised this — "never a z coordinate" — while the
        // model quietly did the opposite.
        const press = clamp01(slot.press) * confidence

        tips.push({
          x: points[lm * 2]!,
          y: points[lm * 2 + 1]!,
          vx: slot.velocity[lm * 2]!,
          vy: slot.velocity[lm * 2 + 1]!,
          press,
          radius: TUNING.radiusMin + (TUNING.radiusMax - TUNING.radiusMin) * press,
          handIndex: h,
          fingerIndex: f,
        })
      }

      hands.push({
        index: h,
        handedness: slot.handedness,
        points,
        world: slot.metric,
        fingertips: tips,
        pinch: slot.pinch,
        grabbing: slot.grabbing,
        fist: slot.fist,
        openness: slot.openness,
        press: slot.press,
        confidence,
        jump: slot.lastJump,
        sinceUpdateMs: nowMs - slot.lastSeenMs,
      })
      fingertips.push(...tips)
    }

    return { hands, fingertips, tracking: hands.length > 0, source: 'camera' }
  }
}
