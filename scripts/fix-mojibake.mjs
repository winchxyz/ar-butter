/**
 * Repair UTF-8 text that was round-tripped through a latin1 decode.
 * PowerShell's Get-Content/Set-Content pair does this to any non-ASCII source,
 * which is why source edits should go through the editor, not the shell.
 */
import { readFileSync, writeFileSync } from 'node:fs'

const REPLACEMENTS = [
  ['â€”', '—'], // em dash
  ['â€“', '–'], // en dash
  ['â€™', '’'], // right single quote
  ['â€œ', '“'], // left double quote
  ['â€', '”'], // right double quote
  ['Ã©', 'é'],
]

let changed = 0
for (const file of process.argv.slice(2)) {
  let text = readFileSync(file, 'utf8')
  const before = text
  for (const [bad, good] of REPLACEMENTS) text = text.split(bad).join(good)
  if (text !== before) {
    writeFileSync(file, text, 'utf8')
    changed++
    console.log(`repaired ${file}`)
  } else {
    console.log(`clean    ${file}`)
  }
}
console.log(`${changed} file(s) repaired`)
