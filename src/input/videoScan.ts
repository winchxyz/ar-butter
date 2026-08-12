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

export interface InterleaveResult {
  period: number
  /** Cost of the cheap steady-state calls, which is the number that decides it. */
  cheapMs: Spread
  /** Cost of the periodic probe that looks for a second hand. */
  probeMs: Spread
  /** Mean over every call, cheap and probe together. */
  averageMs: number
  cheapHandsPerCall: number
  probeHandsPerCall: number
  calls: { cheap: number; probe: number }
  /**
   * How far the two instances disagree about the SAME hand on the SAME frame,
   * in pixels of a 1280-wide frame — the discontinuity a switch would hand the
   * gesture layer. Empty when no frame had a hand both instances agreed to see.
   */
  switchJumpPx: Spread
}

/**
 * Does a landmarker stay cheap when it is not called every frame?
 *
 * The whole `numHands` fix rests on this and nothing else. Measured, a cap of
 * two costs 43.9 ms with one hand in frame against 21.0 for a cap of one,
 * because short of its cap MediaPipe re-runs palm detection every frame. The
 * obvious exploit is to run a cap-1 landmarker as the steady state and a cap-2
 * one every Nth frame to notice a second hand going up.
 *
 * The obvious exploit has an obvious way to fail, and it is why this exists
 * rather than the switch. `detectForVideo` skips detection only when it has a
 * hand tracked FROM THE PREVIOUS CALL. An instance called one frame in ten sees
 * a stream with nine-frame gaps, and if that loses the track then every one of
 * its calls takes the detection path — and the cheap instance may be paying the
 * same on its own gaps. Two expensive landmarkers would measure worse than the
 * one expensive landmarker that ships today.
 *
 * So the quantity to read is `cheapMs`, against the 21.0 ms a cap-1 landmarker
 * costs when it is called on every frame. If they match, the fix is real.
 *
 * `switchJumpPx` is the second question, and it is about correctness rather
 * than cost. Two instances track independently, so the frame where the app
 * changes which one it believes is a frame where every landmark can move for
 * no reason the player did. `handModel.ts` smooths positions with a One Euro
 * filter tuned to keep aiming lag low, so a jump goes most of the way through
 * to the grab. On probe frames both instances are run on the same bitmap and
 * the worst per-landmark disagreement is recorded.
 *
 * MEASURED, t=6.0 of `/clips/b.mp4`, 60 frames, one hand in frame throughout:
 *
 * | period | cheap | probe | average | jump px med | p90   |
 * |--------|-------|-------|---------|-------------|-------|
 * | 0      | 23.0  | —     | 23.54   | —           | —     |
 * | 20     | 22.9  | 32.65 | 23.46   | 16.10       | 40.02 |
 * | 10     | 23.7  | 33.20 | 26.06   | 11.17       | 29.91 |
 * | 5      | 24.4  | 35.10 | 27.71   | —           | —     |
 *
 * **The cost risk is refuted and the correctness one is real.** A cap-1
 * instance called one frame in twenty still costs 22.9 ms against a 23.0 ms
 * control, so gaps do not lose it its track — the average falls from the 43.9
 * that ships to 23.5-26.1, which is 40 % and crosses the frame period.
 *
 * But the two instances disagree by **11-16 px median and 30-40 px at p90**,
 * which at the shipped 817 mm frame is 0.64 mm a pixel: **7-10 mm typically and
 * 19-26 mm at p90**, every period frames. `CLOSURE_TAU_MS` exists because the
 * tracker's worst single step was 16 mm and that was judged a defect worth a
 * filter. So ALTERNATING THE PUBLISHED STREAM IS REFUTED — it buys 40 % of
 * inference by re-injecting the noise a previous session spent itself removing.
 *
 * What survives is not to switch the stream at all: run the cheap instance on
 * EVERY frame, so the hand the player is aiming with always comes from one
 * tracker, and run the probe additionally on every Nth frame purely to answer
 * "is a second hand up?". At N=10 that averages 23.7 + 33.2/10 = 27.0 ms
 * against 43.9, still clears the step, and has no jump on the primary hand at
 * all. The one switch left is the moment a second hand IS found, which is a
 * frame where the player is raising a hand rather than mid-gesture with it.
 */
export async function benchInterleaved(opts: {
  url: string
  paths: LandmarkerPaths
  /** Run the cap-2 probe every `period` frames. 0 disables it — the control. */
  period: number
  from?: number
  reps?: number
}): Promise<InterleaveResult> {
  const video = await openVideo(opts.url)
  const reps = opts.reps ?? 60
  const from = opts.from ?? 0

  const make = async (numHands: number): Promise<HandLandmarker> => {
    try {
      return await createLandmarker({ ...opts.paths, numHands }, 'GPU')
    } catch {
      return await createLandmarker({ ...opts.paths, numHands }, 'CPU')
    }
  }
  const cheap = await make(1)
  const probe = await make(2)

  const cheapMs: number[] = []
  const probeMs: number[] = []
  let cheapHands = 0
  let probeHands = 0
  // Counted, not inferred from the arrays: a "have we warmed up" test written as
  // `cheapMs.length === 0` never clears, because the branch it guards is the
  // only thing that would push. It discarded every sample and reported zeros.
  let cheapCalls = 0
  let probeCalls = 0

  for (let i = 0; i < reps; i++) {
    const t = from + i / 30
    await seek(video, t)
    const bitmap = await createImageBitmap(video)
    const usesProbe = opts.period > 0 && i % opts.period === 0
    const target = usesProbe ? probe : cheap
    const t0 = performance.now()
    let found = 0
    try {
      found = flattenResult(target.detectForVideo(bitmap, Math.round(t * 1000))).length
    } finally {
      bitmap.close()
    }
    const ms = performance.now() - t0
    // Warm-up is the first call each instance makes, not the first of the loop.
    if (usesProbe) {
      if (probeCalls++ > 0) {
        probeMs.push(ms)
        probeHands += found
      }
    } else if (cheapCalls++ > 0) {
      cheapMs.push(ms)
      cheapHands += found
    }
  }
  cheap.close()
  probe.close()

  // The jump gets its OWN pass and its own instances. Measuring it needs the
  // cheap instance called on a probe frame, which is one call the real design
  // would not make — done in the timing loop it would shorten every gap and
  // quietly improve the number that decides this.
  const jumps: number[] = []
  if (opts.period > 0) {
    const cheap2 = await make(1)
    const probe2 = await make(2)
    for (let i = 0; i < reps; i++) {
      const t = from + i / 30
      await seek(video, t)
      const bitmap = await createImageBitmap(video)
      const stamp = Math.round(t * 1000)
      try {
        if (i % opts.period === 0) {
          const a = flattenResult(probe2.detectForVideo(bitmap, stamp))
          const b = flattenResult(cheap2.detectForVideo(bitmap, stamp))
          for (const ha of a) {
            const hb = b.find((h) => h.handedness === ha.handedness)
            if (!hb) continue
            let worst = 0
            for (let k = 0; k < ha.landmarks.length; k += 3) {
              const dx = (ha.landmarks[k] - hb.landmarks[k]) * video.videoWidth
              const dy = (ha.landmarks[k + 1] - hb.landmarks[k + 1]) * video.videoHeight
              worst = Math.max(worst, Math.hypot(dx, dy))
            }
            jumps.push(worst)
          }
        } else {
          cheap2.detectForVideo(bitmap, stamp)
        }
      } finally {
        bitmap.close()
      }
    }
    cheap2.close()
    probe2.close()
  }

  const all = [...cheapMs, ...probeMs]
  return {
    period: opts.period,
    switchJumpPx: spread(jumps.length ? jumps : [0]),
    cheapMs: spread(cheapMs.length ? cheapMs : [0]),
    probeMs: spread(probeMs.length ? probeMs : [0]),
    averageMs: +(all.reduce((a, b) => a + b, 0) / Math.max(1, all.length)).toFixed(2),
    cheapHandsPerCall: +(cheapHands / Math.max(1, cheapMs.length)).toFixed(2),
    probeHandsPerCall: +(probeHands / Math.max(1, probeMs.length)).toFixed(2),
    calls: { cheap: cheapMs.length, probe: probeMs.length },
  }
}
