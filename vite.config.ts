import { writeFile, mkdir } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import type { Plugin } from 'vite'
import { defineConfig } from 'vitest/config'

/**
 * Dev-only: POST a data URL to /__capture and it lands on disk. Tuning a shader
 * by eye needs a fast look-at-it loop, and this gives one without depending on
 * a visible browser window. Never registered in a production build.
 */
function captureToDisk(): Plugin {
  return {
    name: 'capture-to-disk',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__capture', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405
          res.end()
          return
        }
        const chunks: Buffer[] = []
        req.on('data', (c: Buffer) => chunks.push(c))
        req.on('end', () => {
          void (async () => {
            const body = Buffer.concat(chunks).toString('utf8')
            const comma = body.indexOf(',')
            const name = (req.headers['x-capture-name'] as string) || 'capture'
            const out = resolve(process.cwd(), '.captures', `${name}.jpg`)
            await mkdir(dirname(out), { recursive: true })
            await writeFile(out, Buffer.from(body.slice(comma + 1), 'base64'))
            res.setHeader('content-type', 'application/json')
            res.end(JSON.stringify({ ok: true, path: out }))
          })()
        })
      })
    },
  }
}

/** The port the launcher assigned us, if any. See `server.port` below. */
const assignedPort = Number(
  (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.PORT,
)

/**
 * Dev-only: POST JSON to /__json and it lands under `.captures/`.
 *
 * The sibling of `captureToDisk` for measurements rather than pixels. A landmark
 * scan of a two-minute recording is a few megabytes — far past what a console
 * return value can carry — and the whole point of taking it is to distil a
 * fixture out of it and commit that. `x-json-name` may contain forward slashes
 * so a scan can be filed in a subdirectory; anything climbing out of the
 * capture directory is refused.
 */
function jsonToDisk(): Plugin {
  return {
    name: 'json-to-disk',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__json', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405
          res.end()
          return
        }
        const chunks: Buffer[] = []
        req.on('data', (c: Buffer) => chunks.push(c))
        req.on('end', () => {
          void (async () => {
            const name = ((req.headers['x-json-name'] as string) || 'data').replace(/\\/g, '/')
            const root = resolve(process.cwd(), '.captures')
            const out = resolve(root, `${name}.json`)
            if (!out.startsWith(root)) {
              res.statusCode = 400
              res.end('name escapes .captures')
              return
            }
            await mkdir(dirname(out), { recursive: true })
            await writeFile(out, Buffer.concat(chunks))
            res.setHeader('content-type', 'application/json')
            res.end(JSON.stringify({ ok: true, path: out, bytes: Buffer.concat(chunks).length }))
          })()
        })
      })
    },
  }
}

export default defineConfig({
  plugins: [captureToDisk(), jsonToDisk()],

  // Relative base is what lets the exact same build load from a file:// URL
  // inside an Electron/Tauri shell for the Steam release. Do not change to '/'.
  base: './',

  server: {
    host: '127.0.0.1',
    /*
     * 5173 by default, but yield to an assigned PORT.
     *
     * This repo is worked on from several git worktrees at once and they all
     * run `npm run dev`, so a hardcoded port means the second one to start
     * either fails or silently lands on 5174 while its tooling still looks at
     * 5173. Nothing here needs 5173 specifically: the only reason the port is
     * pinned at all is that getUserMedia needs a secure context, and EVERY
     * 127.0.0.1 port is one.
     *
     * The `process` read is deliberately narrowed rather than pulled in via
     * tsconfig's `types`. vite.config.ts runs in Node so the read itself is
     * ordinary, but adding node globals would make them visible to `src/` too
     * — and a `process.env` read that reached client code took this whole app
     * down in the browser once already. Keeping the boundary tight is cheap.
     */
    port: assignedPort || 5173,
    // getUserMedia needs a secure context; 127.0.0.1 counts as one.
    open: false,
  },

  worker: {
    // ASKED FOR, AND NOT GRANTED BY THE BUILD — which is measured rather than
    // deduced, and is the single most expensive fact in this file's history.
    // `vite dev` serves an ES module worker, `vite build` emits a CLASSIC one:
    // the built chunk carries 0 `import.meta` and the built entry constructs it
    // with no `type: "module"`. `artefactLoad.test.ts` asserts the artefact half
    // so this cannot drift silently again.
    //
    // It matters because tasks-vision picks its wasm loader three ways —
    // importScripts in a classic worker, a <script> tag on the main thread, or
    // `await import()` otherwise — and the module path must be given the
    // `_module_internal` variant, which ends with `globalThis.ModuleFactory =
    // ModuleFactory`. The plain variant only declares a top-level `var`, which
    // never escapes module scope, and the task then dies on a bare
    // "ModuleFactory not set."
    //
    // Two sessions in a row wrote a predicate that assumed one scope and shipped
    // it to the other. `usesModuleRuntime` in `landmarker.ts` asks the scope
    // instead, so this line no longer has to be right for the app to work.
    format: 'es',
  },

  test: {
    /*
     * The suite is `src/`, and only `src/`.
     *
     * Background design agents prototype in this working tree — they leave
     * whole directories of experiments beside the real code, and their sweeps
     * fail by design while they explore. Left in the default glob those failures
     * read as the shipping build being broken. One of them also put a
     * `process.env` read into shell.ts and took the app down in the browser
     * entirely, which is a different lesson about the same habit.
     */
    include: ['src/**/*.test.ts'],
    // Agents scribble under src/ too, not only in top-level lab directories.
    exclude: ['**/node_modules/**', '**/__*/**', '**/__*.test.ts'],
    /*
     * 30 s, and it is a measurement of the slowest gates rather than a guess.
     *
     * The physics gates step a 425-node lattice and a 150-plate shell for whole
     * simulated seconds: `ring.test.ts` takes 17.2 s for its eleven tests, and
     * its longest single test 7.1 s when the machine is also doing something
     * else. Against vitest's 5 s default that suite is a coin toss — one full
     * run here failed SEVEN tests across four files, every one of them a
     * timeout, and a different set each run, while a second run of the same
     * tree failed one. That reads as a broken build and is not one.
     *
     * A bound rather than none, so a genuinely hung test still fails.
     */
    testTimeout: 30_000,
  },

  build: {
    target: 'es2022',
    assetsInlineLimit: 0,
    sourcemap: true,
  },
})
