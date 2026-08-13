/**
 * One place that says what MediaPipe is configured with.
 *
 * The worker and the offline video scan must ask for the SAME model and the
 * same confidences or the scan measures a tracker the game does not run. That
 * is not hypothetical: the thresholds this project argues about are compared
 * against landmarks, and landmarks move when `minTrackingConfidence` moves.
 */
import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision'

export interface LandmarkerPaths {
  wasmBase: string
  modelPath: string
  numHands: number
}

/** tasks-vision declares `WasmFileset` but does not export it. */
type VisionFileset = Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>

/**
 * Landmarkers built in this thread so far, in ES-module mode.
 *
 * THE SECOND ONE FAILS WITHOUT THIS, and the mechanism is the same one
 * `useModule` below is about. tasks-vision loads its runtime with
 * `await import(wasmLoaderPath)` and expects the `_module_internal` build's
 * top-level side effect to have set `globalThis.ModuleFactory`. It then CONSUMES
 * it — the minified source is
 * `self.ModuleFactory(self.Module||i), self.ModuleFactory = self.Module = void 0`
 * — and ES module imports are cached, so on a second create the side effect does
 * not re-run, the global is `undefined`, and it throws a bare "ModuleFactory not
 * set."
 *
 * Measured, not reasoned about: `handWorker` asked for a cap-1 instance beside
 * its cap-2 one and got exactly that, `interleaved` came back false, and the
 * schedule fell back to the single-instance path that shipped before it.
 * Caching the FILESET was tried first and changes nothing — the throw is inside
 * `createFromOptions`, not inside `forVisionTasks`.
 *
 * A distinct loader URL per create is what makes the import miss the module
 * cache and re-run. `wasmBinaryPath` is untouched, so the 8 MB of wasm is still
 * fetched once and served from the HTTP cache after that; only the ~1 MB loader
 * is re-imported.
 *
 * `benchInterleaved` could not have caught this and did not. It builds FOUR
 * landmarkers and works, because it runs on the MAIN thread where `useModule` is
 * false, tasks-vision injects a `<script>` tag, and re-running a classic script
 * re-assigns the global every time. An instrument that runs somewhere else
 * measures somewhere else — which is the whole reason `handTracker.step()`
 * exists.
 */
let moduleModeCreates = 0

export async function createLandmarker(
  { wasmBase, modelPath, numHands }: LandmarkerPaths,
  delegate: 'GPU' | 'CPU',
): Promise<HandLandmarker> {
  // `useModule` is not a preference, it is which of three loaders tasks-vision
  // reaches for, and the right answer differs by thread.
  //
  // In the ES module WORKER it must be true: the runtime arrives through
  // `await import()`, and only the `_module_internal` build assigns
  // globalThis.ModuleFactory — the default one relies on a top-level `var`
  // becoming a global, which module scope prevents.
  //
  // On the MAIN thread it must be false: there tasks-vision injects a <script>
  // tag, which is the classic build, and asking for the module build gives a
  // bare "ModuleFactory not set." Measured: the offline video scan died on
  // exactly that when it inherited the worker's flag.
  //
  // AND IN THE CLASSIC WORKER IT MUST ALSO BE FALSE, which is what this test
  // got wrong until 2026-08-13 and why NO PRODUCTION BUILD OF THIS PROJECT HAS
  // EVER HAD HAND TRACKING IN IT. `typeof document === 'undefined'` reads as
  // "am I in a worker", and it is true in BOTH workers this project runs: the
  // ES module one Vite serves in dev, and the CLASSIC one it bundles. Only the
  // first can execute a module, so the shipped artefact asked for the module
  // build and died on "Cannot use 'import.meta' outside a module" before the
  // first landmarker existed. Verified on the built artefact rather than
  // reasoned about: `assets/handWorker-*.js` carries 0 `import.meta` and 2
  // `importScripts`, and `assets/index-*.js` constructs its one `new Worker`
  // with no `type: "module"`.
  //
  // Nobody saw it because typecheck, tests and `vite build` between them never
  // LOAD the artefact. Two chats found it independently on the same day.
  //
  //   scope              document  importScripts  useModule
  //   main thread        yes       no             false
  //   module worker      no        no             TRUE
  //   classic worker     no        YES            false
  //
  // `importScripts` is the thing that actually differs between the two workers.
  const useModule =
    typeof document === 'undefined' && typeof (globalThis as { importScripts?: unknown }).importScripts === 'undefined'
  let fileset: VisionFileset = await FilesetResolver.forVisionTasks(wasmBase, useModule)
  if (useModule) {
    const n = moduleModeCreates++
    if (n > 0) fileset = { ...fileset, wasmLoaderPath: `${fileset.wasmLoaderPath}?take=${n}` }
  }
  return HandLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: modelPath, delegate },
    numHands,
    runningMode: 'VIDEO',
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

/** MediaPipe's result shape, flattened into the arrays the rest of the app uses. */
export function flattenResult(result: {
  landmarks: Array<Array<{ x: number; y: number; z: number }>>
  worldLandmarks: Array<Array<{ x: number; y: number; z: number }>>
  handedness: Array<Array<{ categoryName: string; score: number }>>
}): Array<{
  handedness: 'Left' | 'Right'
  score: number
  landmarks: Float32Array
  world: Float32Array
}> {
  return result.landmarks.map((lms, i) => {
    const flat = new Float32Array(lms.length * 3)
    for (let j = 0; j < lms.length; j++) {
      const lm = lms[j]!
      flat[j * 3] = lm.x
      flat[j * 3 + 1] = lm.y
      flat[j * 3 + 2] = lm.z
    }
    const wlms = result.worldLandmarks[i] ?? []
    const world = new Float32Array(Math.max(wlms.length, lms.length) * 3)
    for (let j = 0; j < wlms.length; j++) {
      const lm = wlms[j]!
      world[j * 3] = lm.x
      world[j * 3 + 1] = lm.y
      world[j * 3 + 2] = lm.z
    }
    const cat = result.handedness[i]?.[0]
    return {
      // MediaPipe labels handedness from the subject's point of view on a
      // NON-mirrored image. We mirror for display, so the label the player
      // perceives is the opposite one; we flip it here so the rest of the
      // codebase can just trust it.
      handedness: (cat?.categoryName === 'Left' ? 'Right' : 'Left') as 'Left' | 'Right',
      score: cat?.score ?? 0,
      landmarks: flat,
      world,
    }
  })
}
