import { writeFile, mkdir } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vite'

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

export default defineConfig({
  plugins: [captureToDisk()],

  // Relative base is what lets the exact same build load from a file:// URL
  // inside an Electron/Tauri shell for the Steam release. Do not change to '/'.
  base: './',

  server: {
    host: '127.0.0.1',
    port: 5173,
    // getUserMedia needs a secure context; 127.0.0.1 counts as one.
    open: false,
  },

  worker: {
    // ES module workers, paired with `useModule: true` on FilesetResolver.
    //
    // tasks-vision picks its wasm loader three ways: importScripts in a classic
    // worker, a <script> tag on the main thread, or `await import()` otherwise.
    // Under dynamic import it must be given the `_module_internal` variant,
    // which ends with `globalThis.ModuleFactory = ModuleFactory` — the plain
    // variant only declares a top-level `var`, which never escapes module scope,
    // and the task then dies with a bare "ModuleFactory not set."
    format: 'es',
  },

  build: {
    target: 'es2022',
    assetsInlineLimit: 0,
    sourcemap: true,
  },
})
