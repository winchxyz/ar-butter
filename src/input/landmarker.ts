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

/**
 * The three scopes this project's landmarkers are built in, as a value.
 *
 * Lifted out of `createLandmarker` because the decision below was wrong twice
 * running and neither wrong version could be executed by a test while it sat
 * inside a function that also builds a MediaPipe graph. Habit 9: a predicate
 * over two globals is arithmetic, and it belongs somewhere it can be run.
 */
export interface LoaderScope {
  document?: unknown
  importScripts?: unknown
}

/**
 * Whether tasks-vision must be given its ES-MODULE runtime in this scope.
 *
 * IT IS NOT A PROPERTY OF `importScripts` BEING DEFINED, and that is the whole
 * history of this function. Measured in Chrome, all three scopes, by posting
 * `typeof` out of a blob worker rather than by reading the spec:
 *
 *   scope           document   importScripts   calling it        useModule
 *   main thread     object     undefined       n/a               false
 *   module worker   undefined  FUNCTION        TypeError         TRUE
 *   classic worker  undefined  FUNCTION        ok                false
 *
 * `importScripts` is defined in BOTH workers — it is on `WorkerGlobalScope`
 * either way, and in a module worker it exists and throws. So the predicate
 * that shipped on 2026-08-13, `typeof document === 'undefined' && typeof
 * importScripts === 'undefined'`, is `false` in every scope there is. It fixed
 * the production build and broke dev in the same edit, and each half was
 * verified by loading something: the built artefact detects a hand on 12 of 12
 * frames, and `__butter.replay` on the dev server threw
 * "Error: ModuleFactory not set." — the classic loader imported as a module,
 * where its top-level `var` never becomes a global.
 *
 * The only thing that separates the two workers is what CALLING it does, so
 * this calls it. A data-URL import of nothing costs one parse of `void 0` and
 * is memoised. If a CSP forbids `data:` script the call throws something that
 * is not a TypeError and we report module mode wrongly — but a classic worker
 * that cannot `importScripts` cannot load tasks-vision's classic runtime
 * either, so that deployment is broken on the line below regardless.
 */
export function usesModuleRuntime(scope: LoaderScope): boolean {
  // Main thread: tasks-vision injects a <script> tag, which is the classic
  // build. Asking for the module build here gives a bare "ModuleFactory not
  // set." — measured when the offline video scan inherited the worker's flag.
  if (typeof scope.document !== 'undefined') return false
  const importScripts = scope.importScripts as ((url: string) => void) | undefined
  // No importScripts at all is not a scope this project has met. Treat it as
  // module: it is what a worker with the classic loader removed would be.
  if (typeof importScripts !== 'function') return true
  try {
    importScripts('data:text/javascript,void 0')
    return false
  } catch {
    return true
  }
}

/** Memoised because it is asked once per landmarker and the answer cannot change. */
let moduleRuntime: boolean | null = null

export async function createLandmarker(
  { wasmBase, modelPath, numHands }: LandmarkerPaths,
  delegate: 'GPU' | 'CPU',
): Promise<HandLandmarker> {
  // `useModule` is not a preference, it is which of three loaders tasks-vision
  // reaches for, and the right answer differs by scope. Both wrong answers have
  // now been shipped and both were fatal at the first create — "Cannot use
  // 'import.meta' outside a module" in the production classic worker, and
  // "ModuleFactory not set." in the dev module worker. `usesModuleRuntime`
  // above holds the measured table and the reason it is a call, not a sniff.
  //
  // Nobody saw either because typecheck, tests and `vite build` between them
  // never LOAD the artefact. `artefactLoad.test.ts` is what closes that: it
  // builds the bundle and runs the shipped worker chunk in all three scopes.
  moduleRuntime ??= usesModuleRuntime(globalThis as LoaderScope)
  const useModule = moduleRuntime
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
