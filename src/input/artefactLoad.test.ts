/**
 * The gate that BUILDS the artefact and then LOADS it.
 *
 * WHY IT EXISTS, and it is the most expensive lesson in this repository so far.
 * `npm run smoke` is `tsc --noEmit && vitest run && vite build`, and no stage of
 * it ever executes what the last stage produces. So the toy shipped for its
 * entire history with hand tracking broken in every production build — the
 * bundled worker is CLASSIC, the runtime predicate said "any worker is a module
 * worker", and tasks-vision died on "Cannot use 'import.meta' outside a module"
 * before the first landmarker existed. 346 green tests, a clean typecheck and a
 * clean build, all of them true and none of them touching the defect.
 *
 * The fix for that shipped on 2026-08-13 and broke the DEV server in the same
 * edit, with the mirror-image error — "ModuleFactory not set." — for the same
 * reason: nothing loaded anything. Two opposite bugs, one blind spot.
 *
 * WHAT IT DOES. It runs `vite build` into a temp directory, finds the worker
 * chunk the built entry actually constructs, and executes that chunk in a Node
 * `vm` context shaped like each of the three scopes the project runs in. Then it
 * asks the only question that separates them: WHICH wasm loader did the artefact
 * ask for? Measured against the built bundle, not the source:
 *
 *   scope           importScripts        loader requested
 *   classic worker  works                vision_wasm_internal.js
 *   module worker   throws TypeError     vision_wasm_module_internal.js
 *   main thread     absent, document     vision_wasm_internal.js  (<script> tag)
 *
 * The classic and module rows differ in NOTHING but whether calling
 * `importScripts` throws, and they demand different loaders. So any predicate
 * that reads a global instead of calling one is a constant, and a constant fails
 * one of those two rows whichever way it is written. That is the discrimination
 * this file buys, and both shipped bugs are inside it. Checked by breaking it:
 * with the predicate as it shipped that morning the module row asks for
 * `vision_wasm_internal.js` and this file goes red.
 *
 * WHAT IT DOES NOT DO. It does not detect a hand — no wasm is instantiated, no
 * GPU, no model. That still needs a browser, and it has now been taken there:
 * `vite preview`, the shipped chunk driven directly (there is no `__butter` in a
 * production build), 12 of 12 frames of `clips/b.mp4` at t=6.0 returning exactly
 * one hand at handedness 0.63-0.95. Every number in this docblock came from
 * loading something. If a session changes `worker.format`, the predicate, or the
 * tasks-vision version, re-take that reading — this gate proves the artefact
 * asks for the right file, not that the file works.
 *
 * Cost: 0.9 s for the build (which copies public/, ~103 MB, into a temp dir) and
 * a few ms for the three scope runs.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { beforeAll, describe, expect, it } from 'vitest'

const root = fileURLToPath(new URL('../..', import.meta.url))
const outDir = path.join(os.tmpdir(), 'ar-butter-artefact-gate')

/** Thrown out of a loader stub so nothing actually fetches. Never a TypeError:
 *  tasks-vision treats TypeError as "importScripts refused, try import()". */
class Sentinel extends Error {}

interface Artefact {
  entry: string
  entrySrc: string
  workerName: string
  workerSrc: string
}
let art: Artefact

beforeAll(() => {
  execFileSync(
    process.execPath,
    [
      path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'),
      'build',
      '--outDir',
      outDir,
      '--emptyOutDir',
      '--logLevel',
      'error',
    ],
    { cwd: root, stdio: 'pipe' },
  )

  const html = readFileSync(path.join(outDir, 'index.html'), 'utf8')
  const entry = html.match(/src="([^"]*index[^"]*\.js)"/)?.[1]?.replace(/^\.?\//, '')
  if (!entry) throw new Error('no entry chunk in the built index.html')
  const entrySrc = readFileSync(path.join(outDir, entry), 'utf8')
  const workerName = entrySrc.match(/handWorker-[\w-]+\.js/)?.[0]
  if (!workerName) throw new Error('the built entry names no handWorker chunk')
  const assets = path.join(outDir, 'assets')
  const found = readdirSync(assets).find((f) => f === workerName)
  if (!found) throw new Error(`${workerName} is named by the entry but not emitted`)
  art = { entry, entrySrc, workerName, workerSrc: readFileSync(path.join(assets, workerName), 'utf8') }
}, 180_000)

/** Enough of an OffscreenCanvas to get past the delegate choice. Node has none,
 *  so without this `createFromOptions` reaches for `document.createElement`. */
class FakeCanvas {
  constructor(
    public width = 1,
    public height = 1,
  ) {}
  getContext() {
    return { canvas: this, getExtension: () => null, getParameter: () => 0 }
  }
}

interface ScopeShape {
  /** Present only on the main thread. */
  document?: boolean
  /** How this scope's importScripts behaves, or absent for the main thread. */
  importScripts?: 'runs' | 'throws-typeerror'
}

interface ScopeRun {
  /** Every URL the artefact asked for a runtime from, in order. */
  asked: Array<{ via: 'importScripts' | 'import' | 'script-tag'; url: string }>
  /** What the worker posted back, which on these runs is its own error path. */
  posted: string[]
}

/**
 * Run the BUILT worker chunk in one scope and record what it asks for.
 *
 * The chunk is executed, not parsed: `new vm.Script` compiles it with classic
 * script semantics, which is the same compile a classic Worker does, and any
 * `import.meta` or ESM syntax that reached a classic bundle throws here exactly
 * as it did in the browser.
 */
async function runScope(shape: ScopeShape): Promise<ScopeRun> {
  const asked: ScopeRun['asked'] = []
  const posted: string[] = []
  const sandbox: Record<string, unknown> = {
    console: { log() {}, warn() {}, error() {} },
    WebAssembly,
    TextDecoder,
    TextEncoder,
    URL,
    URLSearchParams,
    performance,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    queueMicrotask,
    navigator: { userAgent: 'node' },
    fetch: async () => {
      throw new Sentinel('fetch')
    },
    postMessage: (m: { type: string; message?: string }) => posted.push(m.message ?? m.type),
    // tasks-vision prefers `self.import` over a bare dynamic import, which is
    // the hook that lets a vm see the module path without --experimental-vm-modules.
    import: (url: string) => {
      asked.push({ via: 'import', url: String(url) })
      throw new Sentinel('import')
    },
  }
  sandbox.self = sandbox
  if (shape.document) {
    sandbox.document = {
      createElement: (tag: string) =>
        tag === 'canvas' ? new FakeCanvas() : ({ addEventListener() {} } as Record<string, unknown>),
      body: {
        appendChild: (el: { src: string }) => asked.push({ via: 'script-tag', url: String(el.src) }),
      },
    }
  } else {
    sandbox.OffscreenCanvas = FakeCanvas
  }
  vm.createContext(sandbox)

  // `instanceof` does not cross a vm realm, and tasks-vision's fallback to
  // dynamic import is guarded by `e instanceof TypeError`. A TypeError minted
  // out here reads as an ordinary error in there, so the module-worker scope
  // would rethrow where a browser falls back — the harness would invent a bug.
  const realmTypeError = vm.runInContext('(m) => new TypeError(m)', sandbox) as (m: string) => Error
  if (shape.importScripts === 'runs') {
    sandbox.importScripts = (url: string) => {
      // A real classic worker runs data: URLs, and `usesModuleRuntime` probes
      // with one. Refusing it here would make every scope look like a module.
      if (String(url).startsWith('data:')) return
      asked.push({ via: 'importScripts', url: String(url) })
      throw new Sentinel('importScripts')
    }
  } else if (shape.importScripts === 'throws-typeerror') {
    sandbox.importScripts = () => {
      throw realmTypeError("Failed to execute 'importScripts' on 'WorkerGlobalScope'")
    }
  }

  new vm.Script(art.workerSrc, { filename: art.workerName }).runInContext(sandbox)
  const onmessage = sandbox.onmessage as ((e: { data: unknown }) => void) | undefined
  if (typeof onmessage !== 'function') throw new Error('the worker chunk installed no onmessage')
  onmessage({
    data: {
      type: 'init',
      wasmBase: 'https://gate.invalid/mediapipe/wasm',
      modelPath: 'https://gate.invalid/mediapipe/models/hand_landmarker.task',
      numHands: 2,
    },
  })
  // init is async and the SIMD probe is a real WebAssembly.instantiate. Yield
  // until a request appears rather than guessing a number of turns.
  for (let i = 0; i < 500 && asked.length === 0; i++) await new Promise((r) => setImmediate(r))
  return { asked, posted }
}

const loaderName = (url: string): string => url.split('/').pop()!.split('?')[0]!

describe('the built artefact', () => {
  it('ships a CLASSIC worker, and the entry constructs it as one', () => {
    // `vite.config.ts` asks for `worker.format: 'es'` and the build does not
    // give it: the emitted chunk is a classic script and the entry constructs it
    // with no `type: "module"`. That disagreement is why the predicate matters,
    // and it is measured here rather than assumed from the config.
    const construct = art.entrySrc.match(/new Worker\([^)]*handWorker[^)]*\)/)?.[0] ?? ''
    expect(construct).not.toBe('')
    expect(construct).not.toMatch(/type\s*:\s*["'`]module["'`]/)
    expect(art.workerSrc).not.toContain('import.meta')
  })

  it('compiles as a classic script', () => {
    // The exact compile a classic Worker does. `import.meta` in a chunk loaded
    // this way is a SyntaxError, which is the browser error that started all of
    // this — reproduced verbatim in Chrome from this same bundle with the old
    // predicate: "Failed to execute 'importScripts' on 'WorkerGlobalScope':
    // Cannot use 'import.meta' outside a module".
    expect(() => new vm.Script(art.workerSrc, { filename: art.workerName })).not.toThrow()
  })

  it('asks a CLASSIC worker for the classic runtime', async () => {
    const run = await runScope({ importScripts: 'runs' })
    expect(run.asked.length).toBeGreaterThan(0)
    expect(run.asked[0]!.via).toBe('importScripts')
    expect(loaderName(run.asked[0]!.url)).toBe('vision_wasm_internal.js')
    expect(run.asked.every((a) => !a.url.includes('_module_'))).toBe(true)
  })

  it('asks a MODULE worker for the module runtime', async () => {
    const run = await runScope({ importScripts: 'throws-typeerror' })
    expect(run.asked.length).toBeGreaterThan(0)
    // Not importScripts: in a module worker it exists, throws TypeError, and
    // tasks-vision falls through to a dynamic import.
    expect(run.asked[0]!.via).toBe('import')
    expect(loaderName(run.asked[0]!.url)).toBe('vision_wasm_module_internal.js')
  })

  it('gives the second module-mode create a DISTINCT loader URL', async () => {
    // The worker builds two landmarkers (`handSchedule.ts`). An ES module import
    // is cached and tasks-vision CONSUMES globalThis.ModuleFactory, so a second
    // create against the same URL finds nothing and throws "ModuleFactory not
    // set." `landmarker.ts` appends `?take=n`; this is that fix, gated on the
    // built bundle rather than on the source it came from.
    const run = await runScope({ importScripts: 'throws-typeerror' })
    const imports = run.asked.filter((a) => a.via === 'import')
    expect(imports.length).toBeGreaterThanOrEqual(2)
    expect(imports[0]!.url).not.toBe(imports[1]!.url)
    expect(imports[1]!.url).toMatch(/\?take=\d+$/)
  })

  it('asks the MAIN THREAD for the classic runtime, via a script tag', async () => {
    const run = await runScope({ document: true })
    expect(run.asked.length).toBeGreaterThan(0)
    expect(run.asked[0]!.via).toBe('script-tag')
    expect(loaderName(run.asked[0]!.url)).toBe('vision_wasm_internal.js')
  })

  it('asks for files `npm run vendor` actually provides', async () => {
    // `vendorWasm()` copies the tasks-vision package's whole wasm directory into
    // public/mediapipe/wasm, so what the package ships is what the app serves.
    // public/ is gitignored, so this checks the package rather than the copy —
    // it holds in a fresh clone that has never run `npm run vendor`.
    //
    // The `>= 2` is load-bearing and was the third failure when the constant
    // predicate was put back to check this file discriminates: an artefact that
    // asks every scope for the same file is one whose predicate does not read
    // the scope at all, whatever its value.
    const vendored = path.join(root, 'node_modules', '@mediapipe', 'tasks-vision', 'wasm')
    const runs = await Promise.all([
      runScope({ importScripts: 'runs' }),
      runScope({ importScripts: 'throws-typeerror' }),
      runScope({ document: true }),
    ])
    const names = [...new Set(runs.flatMap((r) => r.asked.map((a) => loaderName(a.url))))]
    expect(names.length).toBeGreaterThanOrEqual(2)
    for (const name of names) {
      expect(existsSync(path.join(vendored, name)), `${name} is not in the vendored set`).toBe(true)
    }
  })
})
