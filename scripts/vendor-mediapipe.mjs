/**
 * Vendors every MediaPipe runtime asset into public/ so the game has ZERO
 * network dependency at runtime.
 *
 * This is not a nicety: a Steam build must run offline, and the default
 * MediaPipe examples pull both the WASM runtime and the .task model from a
 * Google CDN. Everything here is regenerable, so public/mediapipe is gitignored.
 *
 *   npm run vendor
 */
import { cp, mkdir, stat, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = join(root, 'public', 'mediapipe')

/** float16 is half the size of float32 and the landmark delta is imperceptible. */
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task'

const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MB`

async function vendorWasm() {
  // The package does not export ./package.json, but it does export the wasm
  // loader — resolve that and walk up to its directory.
  const loader = require.resolve('@mediapipe/tasks-vision/vision_wasm_internal.js')
  const src = dirname(loader)
  const dest = join(outDir, 'wasm')
  await cp(src, dest, { recursive: true })
  console.log(`  wasm runtime  -> public/mediapipe/wasm`)
  return dest
}

async function vendorModel() {
  const dest = join(outDir, 'models', 'hand_landmarker.task')
  await mkdir(dirname(dest), { recursive: true })

  const res = await fetch(MODEL_URL)
  if (!res.ok) {
    throw new Error(`model download failed: ${res.status} ${res.statusText} <- ${MODEL_URL}`)
  }
  const bytes = new Uint8Array(await res.arrayBuffer())
  if (bytes.byteLength < 1_000_000) {
    throw new Error(`model looks truncated (${bytes.byteLength} bytes) — refusing to write`)
  }
  await writeFile(dest, bytes)
  console.log(`  hand model    -> public/mediapipe/models/hand_landmarker.task (${mb(bytes.byteLength)})`)
}

console.log('vendoring MediaPipe assets...')
await mkdir(outDir, { recursive: true })
const wasmDir = await vendorWasm()
await vendorModel()

// Report what we actually shipped, so bundle bloat never sneaks up on us.
const { readdir } = await import('node:fs/promises')
let total = 0
for (const f of await readdir(wasmDir)) total += (await stat(join(wasmDir, f))).size
console.log(`done. wasm payload ${mb(total)} (only one variant is fetched at runtime)`)
