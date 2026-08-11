/**
 * Hand tracking worker.
 *
 * Runs MediaPipe HandLandmarker off the main thread so a 15–25 ms inference
 * never stalls the 60 fps render loop. Frames arrive as transferred ImageBitmaps
 * and results go back as transferred Float32Arrays, so nothing is structurally
 * cloned on the hot path.
 *
 * This is bundled as a CLASSIC worker (vite.config.ts -> worker.format: 'iife').
 * See the comment there before changing it.
 */
import type { HandLandmarker } from '@mediapipe/tasks-vision'
import { createLandmarker, flattenResult } from './landmarker'

export interface HandFrame {
  handedness: 'Left' | 'Right'
  score: number
  /** 63 floats: xyz per landmark, normalized image space, y down. */
  landmarks: Float32Array
  /**
   * 63 floats: xyz per landmark in METRES, origin at the hand's geometric
   * centre. Normalized landmarks are useless for orientation because their z is
   * expressed in image-width units while x and y are in frame fractions — a
   * basis built from them is skewed by the camera's aspect ratio. World
   * landmarks are isotropic, so they are what 3D rotation must be derived from.
   */
  world: Float32Array
}

export type WorkerIn =
  | { type: 'init'; wasmBase: string; modelPath: string; numHands: number }
  | { type: 'frame'; bitmap: ImageBitmap; timestamp: number }

export type WorkerOut =
  | { type: 'ready'; delegate: 'GPU' | 'CPU' }
  | { type: 'error'; message: string }
  | { type: 'result'; timestamp: number; detectMs: number; hands: HandFrame[] }

const ctx = self as unknown as {
  onmessage: ((e: MessageEvent<WorkerIn>) => void) | null
  postMessage: (msg: WorkerOut, transfer?: Transferable[]) => void
}

let landmarker: HandLandmarker | null = null
/** detectForVideo demands strictly increasing timestamps or it silently stalls. */
let lastTimestamp = -1

async function init(msg: Extract<WorkerIn, { type: 'init' }>): Promise<void> {
  let delegate: 'GPU' | 'CPU' = 'GPU'
  try {
    landmarker = await createLandmarker(msg, 'GPU')
  } catch (gpuErr) {
    // Integrated GPUs and locked-down drivers do fail here. CPU is ~2x slower
    // but still fast enough, and a slow toy beats a broken one.
    console.warn('[handWorker] GPU delegate unavailable, falling back to CPU:', gpuErr)
    delegate = 'CPU'
    landmarker = await createLandmarker(msg, 'CPU')
  }
  ctx.postMessage({ type: 'ready', delegate })
}

function detect(msg: Extract<WorkerIn, { type: 'frame' }>): void {
  if (!landmarker) {
    msg.bitmap.close()
    return
  }

  // Guard against a non-monotonic clock across the postMessage boundary.
  const timestamp = msg.timestamp <= lastTimestamp ? lastTimestamp + 1 : msg.timestamp
  lastTimestamp = timestamp

  const t0 = performance.now()
  let hands: HandFrame[] = []
  try {
    hands = flattenResult(landmarker.detectForVideo(msg.bitmap, timestamp))
  } catch (err) {
    ctx.postMessage({ type: 'error', message: String(err) })
  } finally {
    msg.bitmap.close()
  }

  ctx.postMessage(
    { type: 'result', timestamp, detectMs: performance.now() - t0, hands },
    hands.flatMap((h) => [h.landmarks.buffer, h.world.buffer]),
  )
}

ctx.onmessage = (e: MessageEvent<WorkerIn>) => {
  const msg = e.data
  if (msg.type === 'init') {
    init(msg).catch((err) => ctx.postMessage({ type: 'error', message: String(err) }))
  } else {
    detect(msg)
  }
}
