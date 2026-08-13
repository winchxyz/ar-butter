/**
 * Hand tracking worker.
 *
 * Runs MediaPipe HandLandmarker off the main thread so a 15–25 ms inference
 * never stalls the 60 fps render loop. Frames arrive as transferred ImageBitmaps
 * and results go back as transferred Float32Arrays, so nothing is structurally
 * cloned on the hot path.
 *
 * It holds TWO landmarkers, one capped at a hand and one at two, and
 * `handSchedule.ts` says which of them runs on each frame and which result is
 * posted. The measurement behind that — a cap of two costs 43.9 ms with ONE
 * hand in frame against 21.0 for a cap of one, which is the 15 Hz the owner
 * played at — is in that file's docblock, and the policy is gated there because
 * nothing in THIS file can be reached by a test: vitest has no DOM, no
 * `ImageBitmap` and no MediaPipe. Keep it that way. Anything here that decides
 * something belongs next door.
 *
 * This is bundled as a CLASSIC worker and served in dev as an ES MODULE worker,
 * and it does not choose either: `vite.config.ts` asks for `worker.format: 'es'`
 * and the build does not give it. Measured on the artefact — the emitted chunk
 * carries 0 `import.meta`, and the built entry constructs it with no
 * `type: "module"` — and asserted in `artefactLoad.test.ts`, which is also where
 * the consequence lives: tasks-vision needs a different wasm loader per scope,
 * and the predicate that picks one has now been wrong in both directions.
 * Nothing here needs to know which it is running in. `landmarker.ts` finds out.
 */
import type { HandLandmarker } from '@mediapipe/tasks-vision'
import { createLandmarker, flattenResult } from './landmarker'
import { HandSchedule, type Cap, type FramePlan } from './handSchedule'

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
  | { type: 'ready'; delegate: 'GPU' | 'CPU'; interleaved: boolean }
  | { type: 'error'; message: string }
  | {
      type: 'result'
      timestamp: number
      detectMs: number
      /** The `numHands` cap of the instance this result came from. */
      cap: Cap
      /** Whether the cap-2 probe also ran on this frame. */
      probed: boolean
      hands: HandFrame[]
    }

const ctx = self as unknown as {
  onmessage: ((e: MessageEvent<WorkerIn>) => void) | null
  postMessage: (msg: WorkerOut, transfer?: Transferable[]) => void
}

/** Capped at one hand. Carries the aiming stream whenever one hand is up. */
let solo: HandLandmarker | null = null
/**
 * Capped at two: the probe, and the primary once a second hand is found.
 *
 * Null when the app asked for one hand. That is not a hypothetical branch to
 * tidy away — building a cap-2 instance for a caller who wants one hand is the
 * 43.9 ms configuration this whole file exists to stop paying.
 */
let pair: HandLandmarker | null = null
let schedule: HandSchedule | null = null
/** The plan when there is only one instance: run it, publish it, never probe. */
let single: FramePlan = { primary: 2, probe: false }

/**
 * detectForVideo demands strictly increasing timestamps or it silently stalls.
 *
 * One counter for both instances rather than one each, which is enough and is
 * the simpler thing to be sure of: the values it hands out strictly increase, so
 * the subsequence either instance actually sees strictly increases too. On a
 * probe frame both are called with the SAME value, and each sees it once.
 */
let lastTimestamp = -1

async function init(msg: Extract<WorkerIn, { type: 'init' }>): Promise<void> {
  let delegate: 'GPU' | 'CPU' = 'GPU'
  const make = (numHands: number): Promise<HandLandmarker> =>
    createLandmarker({ ...msg, numHands }, delegate)

  // The app's own cap. Everything below is an optimisation inside it, and none
  // of it may hand back a hand the caller did not ask for.
  const cap: Cap = msg.numHands >= 2 ? 2 : 1
  single = { primary: cap, probe: false }

  const first = async (): Promise<HandLandmarker> => {
    try {
      return await make(cap)
    } catch (gpuErr) {
      // Integrated GPUs and locked-down drivers do fail here. CPU is ~2x slower
      // but still fast enough, and a slow toy beats a broken one.
      console.warn('[handWorker] GPU delegate unavailable, falling back to CPU:', gpuErr)
      delegate = 'CPU'
      return make(cap)
    }
  }

  if (cap === 1) {
    // Nothing to schedule: one instance, and it is already the cheap one.
    solo = await first()
    ctx.postMessage({ type: 'ready', delegate, interleaved: false })
    return
  }

  pair = await first()
  // The second instance is an OPTIMISATION and is treated as one. If a machine
  // will not give us two landmarkers — two sets of weights and, on the GPU
  // delegate, two lots of device memory — the toy still works, at the rate it
  // shipped at before. Failing the whole tracker to save 17 ms would be trading
  // the product for the improvement, and `interleaved` in `TrackerStats` is how
  // a session finds out which of the two it got.
  try {
    solo = await make(1)
    schedule = new HandSchedule(2)
  } catch (err) {
    console.warn('[handWorker] second landmarker unavailable, running cap 2 only:', err)
    solo = null
    schedule = null
  }

  ctx.postMessage({ type: 'ready', delegate, interleaved: schedule !== null })
}

/** Runs one instance and returns what it found, or `[]` if it threw. */
function look(landmarker: HandLandmarker, bitmap: ImageBitmap, timestamp: number): HandFrame[] {
  try {
    return flattenResult(landmarker.detectForVideo(bitmap, timestamp))
  } catch (err) {
    ctx.postMessage({ type: 'error', message: String(err) })
    return []
  }
}

function detect(msg: Extract<WorkerIn, { type: 'frame' }>): void {
  if (!solo && !pair) {
    msg.bitmap.close()
    return
  }

  // Guard against a non-monotonic clock across the postMessage boundary.
  const timestamp = msg.timestamp <= lastTimestamp ? lastTimestamp + 1 : msg.timestamp
  lastTimestamp = timestamp

  const plan = schedule && solo && pair ? schedule.plan() : single
  const t0 = performance.now()
  let primary: HandFrame[] = []
  let probe: HandFrame[] | null = null
  try {
    // The primary goes FIRST on a probe frame. Both results are posted together
    // either way, so this buys no latency — it is so that a throw in the probe
    // cannot cost the player the frame they are aiming with.
    primary = look(plan.primary === 1 ? solo! : pair!, msg.bitmap, timestamp)
    if (plan.probe && pair) probe = look(pair, msg.bitmap, timestamp)
  } finally {
    msg.bitmap.close()
  }
  const detectMs = performance.now() - t0

  const source =
    schedule?.settle(plan, { primary: primary.length, probe: probe?.length ?? null }, t0) ??
    'primary'
  const hands = source === 'probe' ? probe! : primary

  ctx.postMessage(
    {
      type: 'result',
      timestamp,
      detectMs,
      cap: source === 'probe' ? 2 : plan.primary,
      probed: plan.probe,
      hands,
    },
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
