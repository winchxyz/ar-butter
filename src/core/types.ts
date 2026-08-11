/**
 * World space: y is UP, origin at the centre of the stage.
 * These are the hand-input types, shared by the camera and pointer paths so
 * nothing downstream can tell which one produced a frame.
 */

export interface Vec2 {
  x: number
  y: number
}

/** One tracked fingertip, in world space, as the simulation consumes it. */
export interface Fingertip {
  x: number
  y: number
  /** World units per second. Drives impact energy and therefore crack loudness. */
  vx: number
  vy: number
  /** 0 = hovering at rest distance, 1 = pressed hard toward the camera. */
  press: number
  /** Collider radius in world units; grows with press, like a fingertip flattening. */
  radius: number
  handIndex: number
  /** 0 = thumb .. 4 = pinky. */
  fingerIndex: number
}

export interface HandState {
  index: number
  handedness: 'Left' | 'Right'
  /** Smoothed landmarks in stage space, xy interleaved (42 floats). */
  points: Float32Array
  /**
   * Metric landmarks in metres, xyz interleaved (63 floats), origin at the
   * hand's centre. Stage-space `points` cannot substitute: they are a 2D
   * projection, so any orientation derived from them is meaningless.
   */
  world: Float32Array
  fingertips: Fingertip[]
  /** 0 = open, 1 = thumb and index touching. */
  pinch: number
  /**
   * Latched: this hand is holding the object, whether by pinch or by fist.
   *
   * Both halves are latched HERE now. `main.ts` used to OR this with its own
   * bare `handOpenness(...) < FIST_OPENNESS`, so the half the owner actually
   * uses had no hysteresis and no debounce at all.
   */
  grabbing: boolean
  /** Which pose earned the latch: a closed hand rather than a pinch. */
  fist: boolean
  /** Smoothed `handOpenness`. Closed hand about 1.1, flat palm about 1.7. */
  openness: number
  press: number
  /** Fades 1 -> 0 over a few frames when tracking drops, so nothing snaps. */
  confidence: number
  /**
   * Largest raw landmark step on the last inference, normalized image units.
   * Diagnostic only — multiply by video width for the pixel figure the HUD and
   * `docs/CAMERA-01.md` both quote.
   */
  jump: number
  /**
   * Age of the tracked pose this sample was extrapolated from, ms. At a 10 Hz
   * tracker this runs 0 -> 100 between updates, and `maxExtrapolationMs` caps
   * the extrapolation well before the top of that range.
   */
  sinceUpdateMs: number
}

export interface InputFrame {
  hands: HandState[]
  /** All fingertips across all hands, flattened — what the solver iterates. */
  fingertips: Fingertip[]
  /** True when at least one hand is currently tracked. */
  tracking: boolean
  /** Where the input came from, for the HUD to explain itself. */
  source: 'camera' | 'mouse'
}
