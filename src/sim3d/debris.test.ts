/**
 * Released pieces are ONE body with one collider per plate.
 *
 * This runs the real Rapier build rather than a stub, because the claim being
 * tested is about Rapier's many-colliders-per-body relation specifically —
 * `world.createCollider(desc, body)` called repeatedly, with each collider
 * placed in the parent's frame. A stub would test the stub.
 */
import { Vector3 } from 'three'
import { beforeAll, describe, expect, it } from 'vitest'
import { Debris } from './debris'
import { Shell } from './shell'
import { HARD_WAX } from '../materials/presets'
import { DEFAULT_STICK } from './stickGeometry'

function seeded(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

const TRAY_Y = -0.031

let shell: Shell
beforeAll(() => {
  shell = new Shell({
    shape: DEFAULT_STICK,
    coating: HARD_WAX,
    shardCount: 60,
    random: seeded(4242),
  })
})

function hullOf(i: number): Float32Array {
  return shell.shards[i]!.geometry.getAttribute('position').array as Float32Array
}

/** A component of plates, positioned where they actually sit on the stick. */
function compoundOf(members: number[]) {
  return {
    members: members.map((i) => ({
      shardIndex: i,
      hull: hullOf(i),
      position: shell.shards[i]!.restPosition.clone(),
      quaternion: shell.shards[i]!.restQuaternion.clone(),
    })),
    velocity: new Vector3(0, 0.05, 0),
    angular: new Vector3(0, 0, 0),
    areaMm2: members.reduce((s, i) => s + shell.shards[i]!.areaMm2, 0),
  }
}

describe('Debris compound release', () => {
  it('gives a released sheet one body and one collider per plate', async () => {
    // The gate that decides whether anyone can SEE the sheet-cutting change.
    // Per-plate detachment gave each plate its own pop and its own spin, so a
    // six-plate sheet came apart on the frame it left the object.
    const debris = new Debris()
    await debris.init(TRAY_Y)

    const piece = [0, 1, 2, 3, 4, 5]
    expect(debris.spawnCompound(compoundOf(piece))).toBe(true)
    expect(debris.bodyCountFor(piece)).toBe(1)
    expect(debris.colliderCountFor(piece)).toBe(piece.length)
    // One body for six plates, where the old path would have made six.
    expect(debris.awakeCount).toBe(1)
    debris.dispose()
  })

  it('holds the plates rigid relative to each other as it falls', async () => {
    // A compound body is only worth having if the sheet stays a sheet. The
    // plates must keep the separations they had at the moment of release, to
    // within the numerical noise of a hundred physics steps.
    const debris = new Debris()
    await debris.init(TRAY_Y)
    const piece = [0, 1, 2, 3, 4, 5]
    debris.spawnCompound(compoundOf(piece))

    const rest = new Map<number, Vector3>()
    for (const i of piece) rest.set(i, shell.shards[i]!.restPosition.clone())
    const at = new Map<number, Vector3>()
    for (let f = 0; f < 100; f++) {
      debris.step(1 / 120, (shardIndex, p) => {
        at.set(shardIndex, p.clone())
      })
    }
    expect(at.size).toBe(piece.length)

    for (const a of piece) {
      for (const b of piece) {
        if (a >= b) continue
        const was = rest.get(a)!.distanceTo(rest.get(b)!)
        const now = at.get(a)!.distanceTo(at.get(b)!)
        expect(Math.abs(now - was)).toBeLessThan(1e-6)
      }
    }
    debris.dispose()
  })

  it('still spawns a lone plate as its own body', async () => {
    // `spawn` is now `spawnCompound` with one member, and the single-plate path
    // is still what a pick produces.
    const debris = new Debris()
    await debris.init(TRAY_Y)
    expect(
      debris.spawn({
        shardIndex: 7,
        hull: hullOf(7),
        position: shell.shards[7]!.restPosition.clone(),
        quaternion: shell.shards[7]!.restQuaternion.clone(),
        velocity: new Vector3(0, 0.05, 0),
        angular: new Vector3(0, 0, 0),
        areaMm2: shell.shards[7]!.areaMm2,
      }),
    ).toBe(true)
    expect(debris.bodyCountFor([7])).toBe(1)
    expect(debris.colliderCountFor([7])).toBe(1)
    debris.dispose()
  })

  it('refuses to spawn a shard twice', async () => {
    const debris = new Debris()
    await debris.init(TRAY_Y)
    expect(debris.spawnCompound(compoundOf([0, 1]))).toBe(true)
    expect(debris.spawnCompound(compoundOf([0, 1]))).toBe(false)
    expect(debris.awakeCount).toBe(1)
    debris.dispose()
  })

  it('makes one landing sound for a sheet, carrying the whole sheet\'s area', async () => {
    // A six-plate slab hitting the tray is one clack, not six, and it should
    // sound like a slab. The landing record used to hardcode areaMm2: 0.
    const debris = new Debris()
    await debris.init(TRAY_Y)
    const piece = [0, 1, 2, 3, 4, 5]
    const spawn = compoundOf(piece)
    // Dropped from a height, so it is genuinely moving when it arrives.
    for (const m of spawn.members) m.position.y += 0.08
    spawn.velocity.set(0, -0.6, 0)
    debris.spawnCompound(spawn)

    const heard: number[] = []
    for (let f = 0; f < 400; f++) {
      debris.step(1 / 120, () => {})
      for (const l of debris.landings) heard.push(l.areaMm2)
    }
    expect(heard.length).toBeGreaterThan(0)
    expect(heard[0]).toBeCloseTo(spawn.areaMm2, 3)
    debris.dispose()
  })
})
