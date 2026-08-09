/**
 * Dump the structure of a .glb: meshes, materials, textures, sizes, bounds.
 *
 *   node scripts/inspect-glb.mjs <file.glb>
 */
import { readFileSync } from 'node:fs'

const path = process.argv[2]
if (!path) {
  console.error('usage: node scripts/inspect-glb.mjs <file.glb>')
  process.exit(1)
}

const buf = readFileSync(path)
const magic = buf.readUInt32LE(0)
if (magic !== 0x46546c67) {
  console.error('not a GLB (bad magic). Is it a .gltf JSON file?')
  process.exit(1)
}
console.log(`file      : ${path}`)
console.log(`size      : ${(buf.length / 1024 / 1024).toFixed(2)} MB`)
console.log(`glTF ver  : ${buf.readUInt32LE(4)}`)

let offset = 12
let json = null
let binLength = 0
while (offset < buf.length) {
  const chunkLength = buf.readUInt32LE(offset)
  const chunkType = buf.readUInt32LE(offset + 4)
  const body = buf.subarray(offset + 8, offset + 8 + chunkLength)
  if (chunkType === 0x4e4f534a) json = JSON.parse(body.toString('utf8'))
  else if (chunkType === 0x004e4942) binLength = chunkLength
  offset += 8 + chunkLength + ((4 - (chunkLength % 4)) % 4)
}
if (!json) {
  console.error('no JSON chunk found')
  process.exit(1)
}

console.log(`bin chunk : ${(binLength / 1024 / 1024).toFixed(2)} MB`)
console.log(`generator : ${json.asset?.generator ?? '?'}`)
console.log()

const count = (k) => (json[k] ? json[k].length : 0)
console.log('--- counts ---')
for (const k of ['scenes', 'nodes', 'meshes', 'materials', 'textures', 'images', 'samplers', 'accessors', 'bufferViews', 'animations', 'skins']) {
  console.log(`${k.padEnd(12)}: ${count(k)}`)
}

console.log('\n--- meshes ---')
for (const [i, mesh] of (json.meshes ?? []).entries()) {
  for (const [p, prim] of mesh.primitives.entries() ?? []) {
    const posAcc = json.accessors[prim.attributes.POSITION]
    const idxAcc = prim.indices != null ? json.accessors[prim.indices] : null
    console.log(
      `#${i}.${p} "${mesh.name ?? ''}" verts=${posAcc?.count ?? '?'} tris=${idxAcc ? idxAcc.count / 3 : '?'}` +
        ` attrs=[${Object.keys(prim.attributes).join(',')}] mat=${prim.material ?? '-'}`,
    )
    if (posAcc?.min && posAcc?.max) {
      const size = posAcc.max.map((v, k) => (v - posAcc.min[k]).toFixed(4))
      console.log(`      bounds min=[${posAcc.min.map((v) => v.toFixed(3))}] max=[${posAcc.max.map((v) => v.toFixed(3))}] size=[${size}]`)
    }
  }
}

console.log('\n--- materials ---')
for (const [i, m] of (json.materials ?? []).entries()) {
  const pbr = m.pbrMetallicRoughness ?? {}
  console.log(
    `#${i} "${m.name ?? ''}" baseColor=${JSON.stringify(pbr.baseColorFactor ?? null)}` +
      ` metal=${pbr.metallicFactor ?? '-'} rough=${pbr.roughnessFactor ?? '-'}` +
      ` maps=[${[
        pbr.baseColorTexture ? 'baseColor' : null,
        pbr.metallicRoughnessTexture ? 'metalRough' : null,
        m.normalTexture ? 'normal' : null,
        m.occlusionTexture ? 'ao' : null,
        m.emissiveTexture ? 'emissive' : null,
      ].filter(Boolean).join(',')}]`,
  )
}

console.log('\n--- images ---')
for (const [i, img] of (json.images ?? []).entries()) {
  const bv = img.bufferView != null ? json.bufferViews[img.bufferView] : null
  console.log(
    `#${i} "${img.name ?? ''}" mime=${img.mimeType ?? img.uri ?? '?'}` +
      ` bytes=${bv ? (bv.byteLength / 1024).toFixed(0) + ' KB' : 'external'}`,
  )
}
