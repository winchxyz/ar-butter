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
import type { HandFrame } from './handWorker'
import { FINGERTIPS, LANDMARK_COUNT, LM } from './landmarks'
import { LandmarkFilter } from './oneEuro'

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
  /** Confidence reaches 0 this long after a hand was last seen (ms). */
  lostFadeMs: 220,
  /** Never extrapolate further than this past the last tracked frame (ms). */
  maxExtrapolationMs: 45,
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

  restScale = 0
  press = 0
  pinch = 0
  grabbing = false
  /** When the pinch first asked to flip the latch, ms. 0 = not asking. */
  private grabSince = 0
  lastSeenMs = -Infinity

  reset(): void {
    this.filter.reset()
    this.velocity.fill(0)
    this.hasPrev = false
    this.restScale = 0
    this.press = 0
    this.pinch = 0
    this.grabbing = false
    this.grabSince = 0
  }

  /** Metric landmarks, passed straight through for orientation maths. */
  readonly metric = new Float32Array(LANDMARK_COUNT * 3)

  ingest(frame: HandFrame, dt: number, nowMs: number, aspect: number): void {
    this.handedness = frame.handedness
    this.lastSeenMs = nowMs
    if (frame.world.length === this.metric.length) this.metric.set(frame.world)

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
    this.active = true
  }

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
    const wants = this.grabbing ? this.pinch >= TUNING.grabOff : this.pinch > TUNING.grabOn
    if (wants === this.grabbing) {
      this.grabSince = 0
      return
    }
    if (this.grabSince === 0) this.grabSince = nowMs
    if (nowMs - this.grabSince >= TUNING.grabDebounceMs) {
      this.grabbing = wants
      this.grabSince = 0
    }
  }

  confidenceAt(nowMs: number): number {
    if (!this.active) return 0
    const since = nowMs - this.lastSeenMs
    return 1 - clamp01(since / TUNING.lostFadeMs)
  }
}

export class HandInputModel {
  private readonly slots = [new Slot(), new Slot()]
  private lastUpdateMs = 0
  aspect = 1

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
      if (nowMs - slot.lastSeenMs > TUNING.lostFadeMs * 4) slot.reset()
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

      const lead = Math.min(nowMs - slot.lastSeenMs, TUNING.maxExtrapolationMs) / 1000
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
        press: slot.press,
        confidence,
      })
      fingertips.push(...tips)
    }

    return { hands, fingertips, tracking: hands.length > 0, source: 'camera' }
  }
}
