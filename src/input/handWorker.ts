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
import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision'
import { LANDMARK_COUNT } from './landmarks'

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

async function createLandmarker(
  wasmBase: string,
  modelPath: string,
  numHands: number,
  delegate: 'GPU' | 'CPU',
): Promise<HandLandmarker> {
  // `true` = useModule. Required because this runs in an ES module worker,
  // where tasks-vision loads its runtime with `await import()` rather than
  // importScripts. Only the `_module_internal` build assigns
  // globalThis.ModuleFactory; the default one relies on a top-level `var`
  // becoming a global, which module scope prevents.
  const fileset = await FilesetResolver.forVisionTasks(wasmBase, true)
  return HandLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: modelPath, delegate },
    numHands,
    runningMode: 'VIDEO',
    // Detection is the expensive stage; tracking is cheap. Keeping detection
    // strict and tracking loose means we re-detect rarely but hold onto a hand
    // through partial occlusion, which is most of the game.
    // Detection is what FINDS a hand that is not currently tracked; presence and
    // tracking are what KEEP one. Lowering the two that keep it is what stops a
    // hand blinking out mid-gesture — reported as fingers that "теряются
    // иногда" — while leaving detection where it is, so the toy does not start
    // hallucinating hands in a busy background.
    minHandDetectionConfidence: 0.5,
    minHandPresenceConfidence: 0.3,
    minTrackingConfidence: 0.25,
  })
}

async function init(msg: Extract<WorkerIn, { type: 'init' }>): Promise<void> {
  let delegate: 'GPU' | 'CPU' = 'GPU'
  try {
    landmarker = await createLandmarker(msg.wasmBase, msg.modelPath, msg.numHands, 'GPU')
  } catch (gpuErr) {
    // Integrated GPUs and locked-down drivers do fail here. CPU is ~2x slower
    // but still fast enough, and a slow toy beats a broken one.
    console.warn('[handWorker] GPU delegate unavailable, falling back to CPU:', gpuErr)
    delegate = 'CPU'
    landmarker = await createLandmarker(msg.wasmBase, msg.modelPath, msg.numHands, 'CPU')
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
    const result = landmarker.detectForVideo(msg.bitmap, timestamp)
    hands = result.landmarks.map((lms, i) => {
      const flat = new Float32Array(LANDMARK_COUNT * 3)
      for (let j = 0; j < lms.length; j++) {
        const lm = lms[j]!
        flat[j * 3] = lm.x
        flat[j * 3 + 1] = lm.y
        flat[j * 3 + 2] = lm.z
      }
      const world = new Float32Array(LANDMARK_COUNT * 3)
      const wlms = result.worldLandmarks[i]
      if (wlms) {
        for (let j = 0; j < wlms.length; j++) {
          const lm = wlms[j]!
          world[j * 3] = lm.x
          world[j * 3 + 1] = lm.y
          world[j * 3 + 2] = lm.z
        }
      }
      const cat = result.handedness[i]?.[0]
      return {
        // MediaPipe labels handedness from the subject's point of view on a
        // NON-mirrored image. We mirror for display, so the label the player
        // perceives is the opposite one; we flip it here so the rest of the
        // codebase can just trust it.
        handedness: cat?.categoryName === 'Left' ? 'Right' : 'Left',
        score: cat?.score ?? 0,
        landmarks: flat,
        world,
      }
    })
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
