/**
 * Whether a hand is holding the object — the decision, on its own.
 *
 * It lived inline in `main.ts` as one expression:
 *
 *     const fist = handOpenness(hand.world) < FIST_OPENNESS
 *     const wants = hand.grabbing || fist
 *
 * `hand.grabbing` is the PINCH latch, which has amplitude hysteresis and a
 * 100 ms debounce and four green tests. `fist` had neither — a bare threshold,
 * and it is the half the owner actually uses ("хватаешь всеми пальцами и
 * сжимаешь кулаки"). The two are OR'd, so the unlatched half sets the flicker
 * rate of the pair.
 *
 * Out here it can be driven from a recorded capture, which is the only evidence
 * that counts in this area. Every other hand test in this repo is fed
 * `makeHand()`, whose metric skeleton is ONE fixed canonical pose — measured,
 * its `handOpenness` is 1.63 whatever `pinchRatio` the test passes, and 1.63 is
 * a real open palm. So the synthetic hand cannot make a fist, and no synthetic
 * test can have been evidence about one.
 */

export interface GrabLatchTuning {
  /** Openness below which a hand starts counting as closed. */
  fistOn: number
  /** It stays closed until openness climbs back past this. */
  fistOff: number
  /** How long a new state must persist before the latch follows it, ms. */
  debounceMs: number
  /**
   * Put openness through a One Euro filter before comparing it.
   *
   * Part of the tuning rather than always-on so that one code path can replay a
   * capture as the shipped build saw it and as it sees it now. On the longest
   * closed hold in either recording the three changes contribute separately:
   * smoothing alone took 18 transitions to 10, and the band and debounce took
   * the remaining 10 to 0.
   */
  smoothOpenness: boolean
}

/**
 * Where a real hand sits, measured — not where the comments said it did.
 *
 * 3318 frames of the owner's own two sessions were run back through MediaPipe
 * (`__butter.scanVideo`, recordings in `docs/CAMERA-01.md`). `handOpenness` of
 * the world landmarks is BIMODAL, with the two poses at:
 *
 *     closed hand   peak 1.0-1.2   (video A 1:25-1:40, 90% of frames held a hand)
 *     open palm     peak 1.6-1.8
 *
 * and a clean valley between them at about 1.3-1.45. Neither figure in the
 * source matched: `handPose.ts` claimed "flat palm 2.4, relaxed 1.9, fist 1.2"
 * and `main.ts` claimed "open palm 1.6, relaxed 1.25, fist 0.9", forty lines
 * apart, about the same function.
 *
 * The shipped `FIST_OPENNESS = 1.05` therefore sat ON the closed-hand mode —
 * the single worst place to put a bare threshold, because half the frames of a
 * deliberate fist land on each side of it. Measured over the longest closed-hand
 * hold in either recording, that read 23 grab transitions in 10 s.
 *
 * `fistOn` moves to the bottom of the valley and `fistOff` to the top of it, so
 * closing is decided where the two poses are actually separable and letting go
 * takes a hand that has genuinely opened. The debounce is the same 100 ms the
 * pinch latch already uses, and for the same reason.
 */
export const GRAB_LATCH: GrabLatchTuning = {
  fistOn: 1.3,
  fistOff: 1.5,
  debounceMs: 100,
  smoothOpenness: true,
}

/** The shipped behaviour before any of this, kept so a gate can show the delta. */
export const GRAB_LATCH_BEFORE: GrabLatchTuning = {
  fistOn: 1.05,
  fistOff: 1.05,
  debounceMs: 0,
  smoothOpenness: false,
}

/** One hand's latch. */
export class GrabLatch {
  private held = false
  private wantSince = 0

  /** @returns whether this hand counts as closed on the object right now. */
  update(
    openness: number,
    pinchGrabbing: boolean,
    nowMs: number,
    t: GrabLatchTuning = GRAB_LATCH,
  ): boolean {
    const fist = this.held ? openness < t.fistOff : openness < t.fistOn
    const wants = pinchGrabbing || fist
    if (wants === this.held) {
      this.wantSince = 0
      return this.held
    }
    if (this.wantSince === 0) this.wantSince = nowMs
    if (nowMs - this.wantSince >= t.debounceMs) {
      this.held = wants
      this.wantSince = 0
    }
    return this.held
  }

  /** True while the hand is closed enough to be a fist, ignoring the pinch. */
  fistAt(openness: number, t: GrabLatchTuning = GRAB_LATCH): boolean {
    return this.held ? openness < t.fistOff : openness < t.fistOn
  }

  get holding(): boolean {
    return this.held
  }

  reset(): void {
    this.held = false
    this.wantSince = 0
  }
}
