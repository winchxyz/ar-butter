/**
 * The sheet gates: does a squeeze take wax off in PIECES?
 *
 * The metric here is the one thing to get right, and every previous session got
 * it wrong — twice in this repo's own notes. It is the **largest coherent
 * single-step release**: plates that transition to SHARD_FALLING on the SAME
 * step and are adjacent in the full bond graph. It is *not* "largest surviving
 * non-main component", which is what the earlier probes measured; on one tree
 * those two read 1-3 and 1 respectively, and a severed piece that has not
 * dropped yet is invisible to the second one entirely.
 *
 * Piece size is also strongly seed-dependent — 6, 20, 6, 7 at one setting — so
 * every gate below runs four layout seeds. A single-seed number is noise and
 * must never be quoted on its own.
 */
import { Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { BUTTER_PLASTIC, HARD_WAX } from '../materials/presets'
import { CoreLattice, FLOATING_CORE, PHYSICS_DT } from './core'
import { Debris } from './debris'
import { Shell } from './shell'
import { SHARD_FALLING, ShellSim, share } from './shellSim'
import { DEFAULT_STICK } from './stickGeometry'

const SEEDS = [4242, 7, 99, 31337] as const

function seeded(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

interface Release {
  /** Plates in the biggest group that left on one step, adjacent in the graph. */
  plates: number
  areaMm2: number
  /** Open bonds with BOTH endpoints inside a released piece of 3+ plates. */
  openInsidePieces: number
  piecesOfThree: number
  maxRingPlates: number
  maxRingGirth: number
  boundaryViolations: number
}

/**
 * An opposed caliper squeeze, ramped in over 20 steps.
 *
 * Deliberately the shipped configuration — plastic core, floating, hard wax —
 * because that is what the player squeezes. `settle()` then 240 idle steps then
 * `rebaseline()` is the load sequence main.ts performs; skipping it measures a
 * shell that thinks its own resting sag is strain.
 */
function squeeze(seed: number, depthMm: number, seconds: number): Release {
  const shell = new Shell({
    shape: DEFAULT_STICK,
    coating: HARD_WAX,
    shardCount: 150,
    random: seeded(seed),
  })
  const core = new CoreLattice(DEFAULT_STICK, BUTTER_PLASTIC, FLOATING_CORE)
  const sim = new ShellSim(shell, DEFAULT_STICK, HARD_WAX, core)
  sim.settle()
  for (let f = 0; f < 240; f++) {
    core.step(PHYSICS_DT, [])
    sim.step(PHYSICS_DT)
  }
  sim.rebaseline()

  const n = shell.shards.length
  const adj: number[][] = Array.from({ length: n }, () => [])
  for (let b = 0; b < shell.bondA.length; b++) {
    adj[shell.bondA[b]!]!.push(shell.bondB[b]!)
    adj[shell.bondB[b]!]!.push(shell.bondA[b]!)
  }

  const c = core.centroid(new Vector3())
  const h = DEFAULT_STICK.halfHeight
  const R = 0.011
  const gone = new Uint8Array(n)
  const out: Release = {
    plates: 0,
    areaMm2: 0,
    openInsidePieces: 0,
    piecesOfThree: 0,
    maxRingPlates: 0,
    maxRingGirth: 0,
    boundaryViolations: 0,
  }

  for (let f = 0; f < Math.round(seconds / PHYSICS_DT); f++) {
    const depth = (depthMm / 1000) * Math.min(1, f / 20)
    core.step(PHYSICS_DT, [
      { x: c.x, y: c.y + h + R - depth, z: c.z, radius: R, strength: 1, balanced: true },
      { x: c.x, y: c.y - h - R + depth, z: c.z, radius: R, strength: 1, balanced: true },
    ])
    sim.step(PHYSICS_DT)

    for (const r of sim.liveRings) {
      out.maxRingPlates = Math.max(out.maxRingPlates, r.inside.length)
      out.maxRingGirth = Math.max(out.maxRingGirth, r.girthTurns)
      const inside = new Set(r.inside)
      for (const b of r.boundary) {
        // Exactly one endpoint inside is what makes the front a closed curve.
        if (inside.has(shell.bondA[b]!) === inside.has(shell.bondB[b]!)) {
          out.boundaryViolations++
        }
      }
    }

    const went: number[] = []
    for (let i = 0; i < n; i++) {
      if (sim.shardState[i] === SHARD_FALLING && !gone[i]) {
        gone[i] = 1
        went.push(i)
      }
    }
    if (!went.length) continue

    const leaving = new Set(went)
    const seen = new Set<number>()
    for (const start of went) {
      if (seen.has(start)) continue
      const stack = [start]
      seen.add(start)
      const group: number[] = []
      while (stack.length) {
        const p = stack.pop()!
        group.push(p)
        for (const q of adj[p]!) {
          if (leaving.has(q) && !seen.has(q)) {
            seen.add(q)
            stack.push(q)
          }
        }
      }
      const areaMm2 = group.reduce((s, i) => s + shell.shards[i]!.areaMm2, 0)
      if (group.length > out.plates || (group.length === out.plates && areaMm2 > out.areaMm2)) {
        out.plates = group.length
        out.areaMm2 = areaMm2
      }
      if (group.length >= 3) {
        out.piecesOfThree++
        const g = new Set(group)
        for (let b = 0; b < shell.bondA.length; b++) {
          if (!shell.bondOpen[b]) continue
          if (g.has(shell.bondA[b]!) && g.has(shell.bondB[b]!)) out.openInsidePieces++
        }
      }
    }
  }
  return out
}

/** Each squeeze costs ~0.4 s, and several gates read the same one. */
const cache = new Map<string, Release>()
function at(seed: number, depthMm: number, seconds: number): Release {
  const key = `${seed}:${depthMm}:${seconds}`
  let hit = cache.get(key)
  if (!hit) {
    hit = squeeze(seed, depthMm, seconds)
    cache.set(key, hit)
  }
  return hit
}

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b)
  return s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2
}

describe('the cut frees sheets, not chips', () => {
  it('takes off four or more plates in one go at a working squeeze', () => {
    // THE gate the product turns on. Before the ring, the largest group of
    // plates ever to leave on a single step was 2,2,2,2 at 8 mm and 2,1,2,2 at
    // 6 mm — single chips, whatever the depth, on every layout seed.
    for (const seed of SEEDS) {
      expect(at(seed, 8, 2).plates).toBeGreaterThanOrEqual(4) // measured 6,7,6,6
      expect(at(seed, 6, 2).plates).toBeGreaterThanOrEqual(4) // measured 6,5,6,5
    }
    expect(median(SEEDS.map((s) => at(s, 8, 2).plates))).toBeGreaterThanOrEqual(5) // measured 6
  })

  it('releases an area near the one the coating asks for', () => {
    // Plate count hides plate size, and `flakeAreaMm2` is calibrated in mm².
    // HARD_WAX asks for 400; measured 444 against a baseline of 207.
    expect(at(4242, 8, 2).areaMm2).toBeGreaterThan(300)
  })

  it('still only chips under a light press', () => {
    // Dynamic range, and it is what stops the toy having one gear. A 4 mm press
    // is a prod rather than a squeeze and must not shed a sheet.
    for (const seed of SEEDS) {
      expect(at(seed, 4, 2).plates).toBeLessThanOrEqual(3) // measured 1,1,2,2
    }
  })

  it('cannot lose an entire end of the coat to one hard squeeze', () => {
    // THE runaway guard, and the gate this design most needs: it fails first if
    // GIRTH_CAP or flakeAreaMm2 is ever loosened. Without the girth cap a ring
    // wraps the tube — a circumferential cut on a tube separates, a longitudinal
    // one does not — and measured, that reaches 44-62 of 150 plates.
    for (const seed of SEEDS) {
      expect(at(seed, 12, 4).plates).toBeLessThanOrEqual(25) // measured 15,16,6,7
    }
  })

  it('cuts a curve, not a mesh', () => {
    // The whole diagnosis in one assertion. The old router opened 84 bonds
    // forming 117 junctions and 40 independent cycles, none of which enclosed
    // anything: 43 of those 84 sat INSIDE the damage, eating plates from within
    // rather than drawing a line around them. A released piece must have no
    // open bond in its interior.
    //
    // True by construction — `growRing` refuses to annex a plate whose bond to
    // the piece is already open — so this gate pins the construction, not luck.
    let pieces = 0
    for (const seed of SEEDS) {
      const r = at(seed, 8, 2)
      pieces += r.piecesOfThree
      expect(r.openInsidePieces).toBe(0)
    }
    // And the gate must not be vacuous: there have to BE pieces to inspect.
    expect(pieces).toBeGreaterThan(0) // measured 8 across the four seeds
  })

  it('keeps every ring a bounded, closed curve', () => {
    // The three invariants, checked on every step of every squeeze above.
    for (const seed of SEEDS) {
      const r = at(seed, 8, 2)
      expect(r.boundaryViolations).toBe(0)
      expect(r.maxRingPlates).toBeLessThanOrEqual(16)
      expect(r.maxRingGirth).toBeLessThanOrEqual(0.3)
    }
  })
})

describe('a released sheet reaches physics as one body', () => {
  it('spawns one body with one collider per plate, from a real squeeze', () => {
    // End to end, with the real Rapier world attached rather than a stub: the
    // gates above prove the CUT frees a sheet, and this proves the sheet
    // survives the hand-off. Without it the whole change passes every size gate
    // and still ships chips, because per-plate detachment gave each plate its
    // own pop and its own spin on the frame it left.
    const debris = new Debris()
    return debris.init(-0.031).then(() => {
      const shell = new Shell({
        shape: DEFAULT_STICK,
        coating: HARD_WAX,
        shardCount: 150,
        random: seeded(4242),
      })
      const core = new CoreLattice(DEFAULT_STICK, BUTTER_PLASTIC, FLOATING_CORE)
      const sim = new ShellSim(shell, DEFAULT_STICK, HARD_WAX, core, debris)
      sim.settle()
      for (let f = 0; f < 240; f++) {
        core.step(PHYSICS_DT, [])
        sim.step(PHYSICS_DT)
      }
      sim.rebaseline()

      const n = shell.shards.length
      const adj: number[][] = Array.from({ length: n }, () => [])
      for (let b = 0; b < shell.bondA.length; b++) {
        adj[shell.bondA[b]!]!.push(shell.bondB[b]!)
        adj[shell.bondB[b]!]!.push(shell.bondA[b]!)
      }
      const c = core.centroid(new Vector3())
      const h = DEFAULT_STICK.halfHeight
      const gone = new Uint8Array(n)
      let checked = 0
      let biggest = 0

      for (let f = 0; f < Math.round(2 / PHYSICS_DT); f++) {
        const depth = 0.008 * Math.min(1, f / 20)
        core.step(PHYSICS_DT, [
          {
            x: c.x,
            y: c.y + h + 0.011 - depth,
            z: c.z,
            radius: 0.011,
            strength: 1,
            balanced: true,
          },
          {
            x: c.x,
            y: c.y - h - 0.011 + depth,
            z: c.z,
            radius: 0.011,
            strength: 1,
            balanced: true,
          },
        ])
        sim.step(PHYSICS_DT)

        const went: number[] = []
        for (let i = 0; i < n; i++) {
          if (sim.shardState[i] === SHARD_FALLING && !gone[i]) {
            gone[i] = 1
            went.push(i)
          }
        }
        if (!went.length) continue
        const leaving = new Set(went)
        const seen = new Set<number>()
        for (const start of went) {
          if (seen.has(start)) continue
          const stack = [start]
          seen.add(start)
          const group: number[] = []
          while (stack.length) {
            const p = stack.pop()!
            group.push(p)
            for (const q of adj[p]!) {
              if (leaving.has(q) && !seen.has(q)) {
                seen.add(q)
                stack.push(q)
              }
            }
          }
          if (group.length < 2) continue
          // Checked on the step it leaves: bodies retire when they fall asleep
          // on the tray, and a retired piece is a frozen matrix, not a body.
          expect(debris.bodyCountFor(group)).toBe(1)
          expect(debris.colliderCountFor(group)).toBe(group.length)
          checked++
          biggest = Math.max(biggest, group.length)
        }
      }

      // Not vacuous: there must have been multi-plate pieces to check.
      expect(checked).toBeGreaterThan(0) // measured 2
      expect(biggest).toBeGreaterThanOrEqual(4) // measured 6
      debris.dispose()
    })
  })
})

describe('the ligament share is an identity', () => {
  it('is exactly 1 - open/total, with no gain and no floor', () => {
    // A pure unit test with no sim in it, because the value of `share` is that
    // it is derived rather than tuned. It exists to fail the moment somebody
    // quietly reintroduces a coefficient here.
    expect(share(0, 20)).toBe(1)
    expect(share(10, 20)).toBeCloseTo(0.5, 9)
    expect(share(19, 20)).toBeCloseTo(0.05, 9)
    expect(share(20, 20)).toBe(0)
  })
})
