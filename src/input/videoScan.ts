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
    const bitmap = await createImageBitmap(video)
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
