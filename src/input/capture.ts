/**
 * Recorded landmarks from a real camera, and the replay that feeds them back in.
 *
 * `testing.ts` builds hands parametrically, and its own docblock is honest about
 * why: a synthetic pose lets a test say exactly what it varies. What it cannot
 * say is where a real hand SITS. Every threshold in the gesture layer —
 * `FIST_OPENNESS`, `SUMMON_OPENNESS`, `ROLL_OPENNESS` — is a number compared
 * against `handOpenness` of MediaPipe's world landmarks, and the synthetic hand
 * carries one fixed canonical skeleton whose openness never changes with the
 * pose being tested. So the four green tests around the grab latch prove the
 * latch logic and prove nothing at all about whether a fist trips it.
 *
 * That is how a green suite sat on top of "I cannot grab it" for a whole
 * session. A recorded capture closes the hole: real landmarks, real noise, real
 * inference gaps, replayed deterministically.
 */
import type { HandFrame } from './handWorker'
import { LANDMARK_COUNT } from './landmarks'

export interface CaptureHand {
  handedness: 'Left' | 'Right'
  score: number
  /** 63 numbers, normalized image space, y down — as MediaPipe emits them. */
  landmarks: number[]
  /** 63 numbers, metres, origin at the hand's centre. */
  world: number[]
}

export interface CaptureFrame {
  /** Milliseconds since the first recorded detection. */
  t: number
  hands: CaptureHand[]
}

export interface LandmarkCapture {
  /** Where the pixels came from, so the numbers can be re-derived. */
  source: string
  /** What the player was doing. Without this the frames are unreadable. */
  note: string
  videoWidth: number
  videoHeight: number
  frames: CaptureFrame[]
}

/** Rounded on the way out: 5 decimals is ~10 nm on a metric landmark. */
const round = (v: number): number => +v.toFixed(5)

export function toCaptureFrame(hands: readonly HandFrame[], t: number): CaptureFrame {
  return {
    t: +t.toFixed(1),
    hands: hands.map((h) => ({
      handedness: h.handedness,
      score: +h.score.toFixed(4),
      landmarks: Array.from(h.landmarks, round),
      world: Array.from(h.world, round),
    })),
  }
}

/** Back into the shape `HandInputModel.update` consumes. */
export function toHandFrames(frame: CaptureFrame): HandFrame[] {
  return frame.hands.map((h) => ({
    handedness: h.handedness,
    score: h.score,
    landmarks: Float32Array.from(h.landmarks),
    world: Float32Array.from(h.world),
  }))
}

/**
 * Records detections as they arrive, for a fixed span.
 *
 * Wraps the tracker's own callback rather than sampling the render loop: the
 * point is to preserve the tracker's actual update times, gaps and all. A
 * capture resampled to 60 Hz would smooth over the very thing being measured.
 */
export class CaptureRecorder {
  private readonly frames: CaptureFrame[] = []
  private startMs = 0
  private running = false

  start(): void {
    this.frames.length = 0
    this.startMs = 0
    this.running = true
  }

  note(hands: readonly HandFrame[], nowMs: number): void {
    if (!this.running) return
    if (this.startMs === 0) this.startMs = nowMs
    this.frames.push(toCaptureFrame(hands, nowMs - this.startMs))
  }

  stop(meta: Omit<LandmarkCapture, 'frames'>): LandmarkCapture {
    this.running = false
    return { ...meta, frames: [...this.frames] }
  }

  get count(): number {
    return this.frames.length
  }
}

/** Guard against a fixture that silently lost its hands in transit. */
export function validate(capture: LandmarkCapture): void {
  if (capture.frames.length === 0) throw new Error('capture has no frames')
  for (const f of capture.frames) {
    for (const h of f.hands) {
      if (h.landmarks.length !== LANDMARK_COUNT * 3 || h.world.length !== LANDMARK_COUNT * 3) {
        throw new Error(`capture frame at t=${f.t} has a truncated hand`)
      }
    }
  }
}
