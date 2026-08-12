/**
 * Run the hand tracker over a recording, frame by frame, off the clock.
 *
 * `HANDOFF.md`: "Nobody has used it on a real camera except the owner, and every
 * session so far has found something no test could." The gap that leaves is not
 * a missing test — it is that a session cannot reproduce ANY of it, so every
 * hand argument has been settled by reasoning against synthetic poses.
 *
 * This seeks a video to each frame in turn and asks MediaPipe what it sees, in
 * order, through the same `runningMode: 'VIDEO'` temporal tracking the game
 * uses. Deterministic and rate-independent: nothing here measures how FAST the
 * tracker is (see `HandTracker.stats` for that, which needs the real loop) —
 * only what it SEES, which is what every threshold in the gesture layer is
 * compared against.
 *
 * The output is a `LandmarkCapture`, so the same frames that produced a live
 * number can be committed and replayed in vitest.
 */
import type { HandLandmarker } from '@mediapipe/tasks-vision'
import { toCaptureFrame, type LandmarkCapture } from './capture'
import { createLandmarker, flattenResult, type LandmarkerPaths } from './landmarker'

export interface ScanOptions {
  url: string
  paths: LandmarkerPaths
  /** Seconds. Defaults to the whole file. */
  from?: number
  to?: number
  /** Seconds between sampled frames. Defaults to 1/30, the recordings' rate. */
  step?: number
  /**
   * Width of the bitmap given to MediaPipe. 0 keeps the file's own.
   *
   * The live tracker downscales before inference (`INFERENCE_WIDTH`), and what
   * that costs in ACCURACY cannot be read off a rate measurement. This is the
   * deterministic half: the same frames at two widths, landmark against
   * landmark.
   */
  inferenceWidth?: number
  note?: string
  onProgress?: (t: number, end: number, hands: number) => void
}

/** Load a video element and wait until it can be seeked and drawn. */
async function openVideo(url: string): Promise<HTMLVideoElement> {
  const video = document.createElement('video')
  video.src = url
  video.muted = true
  video.playsInline = true
  await new Promise<void>((resolve, reject) => {
    video.onloadeddata = () => resolve()
    video.onerror = () => reject(new Error(`videoScan: cannot load ${url}`))
  })
  return video
}

function seek(video: HTMLVideoElement, t: number): Promise<void> {
  return new Promise((resolve) => {
    // `seeked` is the only event that guarantees the decoded frame at `t` is the
    // one a draw would read. Polling currentTime is not enough — it updates
    // before the frame is presentable, and the scan then reads the previous one.
    video.onseeked = () => resolve()
    video.currentTime = t
  })
}

export async function scanVideo(opts: ScanOptions): Promise<LandmarkCapture> {
  const video = await openVideo(opts.url)
  const step = opts.step ?? 1 / 30
  const width = opts.inferenceWidth ?? 0
  const from = opts.from ?? 0
  const to = Math.min(opts.to ?? video.duration, video.duration)

  let landmarker: HandLandmarker
  try {
    landmarker = await createLandmarker(opts.paths, 'GPU')
  } catch {
    landmarker = await createLandmarker(opts.paths, 'CPU')
  }

  const frames: LandmarkCapture['frames'] = []
  // detectForVideo demands strictly increasing timestamps or it silently
  // stalls, so the video's own clock is used in milliseconds.
  for (let t = from; t <= to + 1e-6; t += step) {
    await seek(video, t)
    // Same rule as `HandTracker.pump`: width only, so the aspect — and every
    // normalised landmark with it — is untouched.
    const resize =
      width > 0 && video.videoWidth > width
        ? ({ resizeWidth: width, resizeQuality: 'medium' } as ImageBitmapOptions)
        : undefined
    const bitmap = await createImageBitmap(video, resize)
    let hands: ReturnType<typeof flattenResult> = []
    try {
      hands = flattenResult(landmarker.detectForVideo(bitmap, Math.round(t * 1000)))
    } finally {
      bitmap.close()
    }
    frames.push(toCaptureFrame(hands, (t - from) * 1000))
    opts.onProgress?.(t, to, hands.length)
  }

  landmarker.close()
  return {
    source: opts.url,
    note: opts.note ?? '',
    videoWidth: video.videoWidth,
    videoHeight: video.videoHeight,
    frames,
  }
}

export interface BenchRow {
  width: number
  numHands: number
  /** What the bitmap actually came out as, which is not always what was asked. */
  bitmap: [number, number]
  /** Milliseconds to build the bitmap, and to infer from it. */
  uploadMs: Spread
  detectMs: Spread
  /** Hands returned per frame, averaged — the landmark model runs once each. */
  handsPerFrame: number
}

interface Spread {
  median: number
  mean: number
  p90: number
}

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b)
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2
}

const spread = (xs: number[]): Spread => {
  const s = [...xs].sort((a, b) => a - b)
  return {
    median: +median(s).toFixed(2),
    mean: +(s.reduce((a, b) => a + b, 0) / s.length).toFixed(2),
    p90: +s[Math.min(s.length - 1, Math.floor(s.length * 0.9))].toFixed(2),
  }
}

/**
 * What one inference COSTS at a given bitmap width, with nothing else running.
 *
 * The sibling of `scanVideo` and it answers a different question. `HandTracker`
 * reports the rate the tracker actually achieved, which needs the real loop and
 * a compositing window; this one seeks once and then re-infers the same few
 * frames, so it isolates the cost of the work from every question about who
 * gets scheduled. Neither is a substitute for the other: a downscale that halves
 * inference time still has to be checked against a live renderer, because the
 * contention it is meant to relieve is not visible here.
 *
 * `reps` frames are used rather than one, because `detectForVideo` carries
 * temporal state and re-running a single frame measures the tracked path only.
 */
export async function benchInference(opts: {
  url: string
  paths: LandmarkerPaths
  /** One row per entry. `width` 0 keeps the file's own. */
  configs: ReadonlyArray<{ width: number; numHands?: number }>
  from?: number
  reps?: number
}): Promise<BenchRow[]> {
  const video = await openVideo(opts.url)
  const reps = opts.reps ?? 20
  const from = opts.from ?? 0
  const rows: BenchRow[] = []

  for (const cfg of opts.configs) {
    const width = cfg.width
    const numHands = cfg.numHands ?? opts.paths.numHands
    const paths = { ...opts.paths, numHands }
    let landmarker: HandLandmarker
    try {
      landmarker = await createLandmarker(paths, 'GPU')
    } catch {
      landmarker = await createLandmarker(paths, 'CPU')
    }
    const uploads: number[] = []
    const detects: number[] = []
    let handsSeen = 0
    let size: [number, number] = [0, 0]
    for (let i = 0; i < reps; i++) {
      const t = from + i / 30
      await seek(video, t)
      const resize =
        width > 0 && video.videoWidth > width
          ? ({ resizeWidth: width, resizeQuality: 'medium' } as ImageBitmapOptions)
          : undefined
      const u0 = performance.now()
      const bitmap = await createImageBitmap(video, resize)
      uploads.push(performance.now() - u0)
      size = [bitmap.width, bitmap.height]
      const d0 = performance.now()
      try {
        handsSeen += flattenResult(landmarker.detectForVideo(bitmap, Math.round(t * 1000))).length
      } finally {
        bitmap.close()
      }
      detects.push(performance.now() - d0)
    }
    landmarker.close()
    // The first inference of a fresh landmarker builds its pipeline, and it is
    // 20-100x the rest. Warm-up is not what the player waits for every frame.
    rows.push({
      width,
      numHands,
      bitmap: size,
      uploadMs: spread(uploads.slice(1)),
      detectMs: spread(detects.slice(1)),
      handsPerFrame: +(handsSeen / reps).toFixed(2),
    })
  }
  return rows
}
