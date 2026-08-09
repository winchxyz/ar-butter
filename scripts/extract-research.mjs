/**
 * Pulls the markdown document out of a workflow .output file and writes it to
 * docs/, then prints its table of contents. Research results are worth keeping
 * in the repo — they are the justification for most of the tuning constants.
 *
 *   node scripts/extract-research.mjs <task.output> <docs/NAME.md>
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

const [, , src, dest] = process.argv
if (!src || !dest) {
  console.error('usage: node scripts/extract-research.mjs <input.output> <output.md>')
  process.exit(1)
}

const raw = await readFile(src, 'utf8')
const parsed = JSON.parse(raw)

// The task envelope wraps the workflow's return value under `result`.
const doc = parsed.result?.doc ?? parsed.doc ?? ''
if (!doc) {
  console.error('no `doc` field found; top-level keys were:', Object.keys(parsed).join(', '))
  process.exit(1)
}
await mkdir(dirname(dest), { recursive: true })
await writeFile(dest, doc, 'utf8')

console.log(`wrote ${dest} (${doc.length.toLocaleString()} chars)`)
console.log('---- table of contents ----')
for (const line of doc.split('\n')) {
  if (/^#{1,3} /.test(line)) console.log(line)
}
