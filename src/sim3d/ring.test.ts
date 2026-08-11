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
import { SHARD_CRACKED, SHARD_FALLING, ShellSim, share } from './shellSim'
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
  /**
   * Biggest coherent piece the CUT freed, whether or not it fell.
   *
   * The two are different and both matter, which took a measurement to learn.
   * Release is gated on a 1.5 mm gap opening AND fewer than half the piece's
   * plates clinging, so a piece can be completely cut out and still sit there:
   * measured at 6 mm across four seeds, 6, 47, 6 and 8 plates were severed and
   * on seed 31337 that 8-plate piece never fell within four seconds. That is
   * the adhesion lottery, not the router — `severed` is what the ring controls.
   */
  severed: number
  /** Open bonds with BOTH endpoints inside a released piece of 3+ plates. */
  openInsidePieces: number
  /** Total bonds with both endpoints inside those pieces. */
  insidePieceBonds: number
  /** Open bonds inside a live RING's plate set. Zero by construction. */
  openInsideRings: number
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
    severed: 0,
    openInsidePieces: 0,
    insidePieceBonds: 0,
    openInsideRings: 0,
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
      // No open bond may sit INSIDE the piece a ring is carrying. This one
      // really is by construction — growRing refuses to annex a plate whose
      // bond to the piece is already open, and runRing only ever opens bonds on
      // the boundary — so it is a check on the construction, not on luck.
      for (const i of r.inside) {
        for (const b of shell.bondsOf(i)) {
          if (!shell.bondOpen[b]) continue
          if (inside.has(shell.bondA[b]!) && inside.has(shell.bondB[b]!)) out.openInsideRings++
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
          if (!g.has(shell.bondA[b]!) || !g.has(shell.bondB[b]!)) continue
          out.insidePieceBonds++
          if (shell.bondOpen[b]) out.openInsidePieces++
        }
      }
    }
  }

  // Biggest non-main component still on the object: cut out, not yet dropped.
  const parent = new Int32Array(n)
  for (let i = 0; i < n; i++) parent[i] = i
  const find = (i: number): number => {
    let r = i
    while (parent[r] !== r) r = parent[r] = parent[parent[r]!]!
    return r
  }
  for (let b = 0; b < shell.bondA.length; b++) {
    if (shell.bondOpen[b]) continue
    const a = find(shell.bondA[b]!)
    const d = find(shell.bondB[b]!)
    if (a !== d) parent[d] = a
  }
  const comp = new Int32Array(n)
  for (let i = 0; i < n; i++) {
    if (sim.shardState[i] === SHARD_FALLING) continue
    comp[find(i)]!++
  }
  const bySize = [...comp].sort((a, b) => b - a)
  out.severed = Math.max(out.plates, bySize[1] ?? 0)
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
  it('cuts a piece of four or more plates out, on every layout seed', () => {
    // What the RING controls, separated from the adhesion lottery that decides
    // when the piece actually drops. Before the ring the biggest coherent group
    // ever to leave on one step was 2,2,2,2 at 8 mm and 2,1,2,2 at 6 mm —
    // single chips at every depth on every seed.
    for (const seed of SEEDS) {
      expect(at(seed, 8, 2).severed).toBeGreaterThanOrEqual(4) // measured 5,9,20,6
      expect(at(seed, 6, 2).severed).toBeGreaterThanOrEqual(4) // measured 6,47,6,8
    }
  })

  it('drops four or more plates in one go at a working squeeze', () => {
    // THE gate the product turns on, and deliberately weaker at 6 mm than at
    // 8 mm because the measurement says so rather than because it is convenient.
    //
    // Release needs a 1.5 mm gap AND fewer than half the piece's plates
    // clinging. At 6 mm that second condition is a coin toss on an 8-plate
    // piece — hard wax clings at 0.35, so a quarter of pieces that size are
    // held — and measured, seed 31337 cuts an 8-plate piece out at 6 mm that
    // is still sitting there after four seconds. Requiring every seed to DROP
    // a sheet at 6 mm would be gating on the cling draw, not on the router.
    // The piece is cut (gate above), and brushing it lifts it (gate below).
    for (const seed of SEEDS) {
      expect(at(seed, 8, 2).plates).toBeGreaterThanOrEqual(4) // measured 5,9,20,6
    }
    expect(median(SEEDS.map((s) => at(s, 8, 2).plates))).toBeGreaterThanOrEqual(5) // measured 7.5
    // MOVED, 4 -> 3, and this is the price of the coat lasting a minute.
    //
    // A 6 mm prod is the shallowest cell in the probe and the one most exposed
    // to anything that makes a piece wait before it lets go, and two such
    // changes landed together: every released piece must now open GAP_TO_FALL
    // whatever its size, and GAP_TO_FALL went 1.5 -> 2.0 mm. Both were bought
    // deliberately — sixty seconds of play went from 2.0 plates left on the
    // object to 39.8 — and the 8 mm cell above, which is the gate the product
    // turns on, is unmoved at 5,9,4,6 with a median of 5.5.
    //
    // What this now says is that a PROD releases a smaller sheet than it used
    // to, which is the intended direction: the reference footage is a coat that
    // crazes all over under a light press and stays put until it is picked at.
    expect(median(SEEDS.map((s) => at(s, 6, 2).plates))).toBeGreaterThanOrEqual(3) // measured 3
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

  it('never leaves an open bond inside the piece a ring is carrying', () => {
    // TRUE BY CONSTRUCTION, and this pins the construction: growRing refuses to
    // annex a plate whose bond to the piece is already open, and runRing only
    // ever opens bonds on the boundary. A ring's interior is solid from the
    // first step to the last.
    for (const seed of SEEDS) {
      expect(at(seed, 8, 2).openInsideRings).toBe(0)
      expect(at(seed, 6, 2).openInsideRings).toBe(0)
    }
  })

  it('cuts a curve, not a mesh', () => {
    // The whole diagnosis in one assertion. The old router opened 84 bonds
    // forming 117 junctions and 40 independent cycles, none of which enclosed
    // anything: 43 of those 84 - 51% - sat INSIDE the damage, eating plates
    // from within rather than drawing a line around them.
    //
    // NOT zero, and NOT by construction, which is the correction to make to the
    // obvious version of this gate. A released piece is a union-find component
    // over closed bonds, not one ring's plate set: two rings can meet, and a
    // component can be a ring plus whatever else ends up joined to it, so a
    // bond interior to the UNION may have been on some ring's boundary. The
    // ring's own interior is the thing that is guaranteed, and it is gated
    // separately above.
    //
    // Measured over four seeds at 6 and 8 mm: seven of the eight runs have
    // exactly 0 open bonds inside a released piece, and the eighth is seed 99's
    // 20-plate piece at 8 mm with 3 of 28. Pooled, 3 of 73 against 51%.
    let pieces = 0
    let open = 0
    let total = 0
    for (const seed of SEEDS) {
      for (const depth of [6, 8]) {
        const r = at(seed, depth, 2)
        pieces += r.piecesOfThree
        open += r.openInsidePieces
        total += r.insidePieceBonds
      }
    }
    // And the gate must not be vacuous: there have to BE pieces to inspect.
    expect(pieces).toBeGreaterThan(0)
    expect(total).toBeGreaterThan(0)
    expect(open / total).toBeLessThan(0.15) // measured 3/73 = 0.041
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

describe('brushing a severed sheet lifts the sheet', () => {
  it('takes the whole piece, not one plate of it', () => {
    // The answer to the one thing the ring router does not fix. A squeeze cuts
    // far more coat free than it drops — 38% of it on the fatigue rig, with
    // three plates fallen — because release needs a gap and a cling majority.
    // What the player does about that is brush it, and a brush across a piece
    // that is ALREADY cut out has to lift the piece: picking a severed sheet
    // apart plate by plate is the chip failure again, one gesture later.
    const shell = new Shell({
      shape: DEFAULT_STICK,
      coating: HARD_WAX,
      shardCount: 150,
      random: seeded(31337),
    })
    const core = new CoreLattice(DEFAULT_STICK, BUTTER_PLASTIC, FLOATING_CORE)
    const sim = new ShellSim(shell, DEFAULT_STICK, HARD_WAX, core)
    sim.settle()
    for (let f = 0; f < 240; f++) {
      core.step(PHYSICS_DT, [])
      sim.step(PHYSICS_DT)
    }
    sim.rebaseline()

    // Seed 31337 at 6 mm is the measured case: it cuts an 8-plate piece out and
    // that piece never falls on its own, even after four seconds.
    const c = core.centroid(new Vector3())
    const h = DEFAULT_STICK.halfHeight
    for (let f = 0; f < Math.round(2 / PHYSICS_DT); f++) {
      const depth = 0.006 * Math.min(1, f / 20)
      core.step(PHYSICS_DT, [
        { x: c.x, y: c.y + h + 0.011 - depth, z: c.z, radius: 0.011, strength: 1, balanced: true },
        { x: c.x, y: c.y - h - 0.011 + depth, z: c.z, radius: 0.011, strength: 1, balanced: true },
      ])
      sim.step(PHYSICS_DT)
    }

    // Find the biggest piece that is cut free and still sitting there.
    const n = shell.shards.length
    const parent = new Int32Array(n)
    for (let i = 0; i < n; i++) parent[i] = i
    const find = (i: number): number => {
      let r = i
      while (parent[r] !== r) r = parent[r] = parent[parent[r]!]!
      return r
    }
    for (let b = 0; b < shell.bondA.length; b++) {
      if (shell.bondOpen[b]) continue
      if (sim.shardState[shell.bondA[b]!] === SHARD_FALLING) continue
      if (sim.shardState[shell.bondB[b]!] === SHARD_FALLING) continue
      const a = find(shell.bondA[b]!)
      const d = find(shell.bondB[b]!)
      if (a !== d) parent[d] = a
    }
    // SIZE THE COMPONENTS OVER EVERY PLATE, then read the cracked ones out.
    //
    // This used to collect only CRACKED plates and call the second-biggest of
    // those the piece — which is not what `markFreed` means by a piece, and the
    // two agreed here by luck. `markFreed` sizes components over every plate
    // still on the object, intact ones included, and calls the largest the main
    // coat. Measured after the release rule changed and six plates left earlier
    // than they used to: the biggest CRACKED group, 24 plates, and the second,
    // 20, both sat inside the main coat, so the "piece" this test lifted was
    // part of the object and `freed` was correctly false for it. The brush took
    // the one plate under it and the gate read that as the sheet logic failing.
    const size = new Int32Array(n)
    for (let i = 0; i < n; i++) {
      if (sim.shardState[i] === SHARD_FALLING) continue
      size[find(i)]!++
    }
    let mainRoot = 0
    for (let i = 0; i < n; i++) if (size[i]! > size[mainRoot]!) mainRoot = i
    const members = new Map<number, number[]>()
    for (let i = 0; i < n; i++) {
      if (sim.shardState[i] !== SHARD_CRACKED) continue
      const root = find(i)
      if (root === mainRoot) continue
      const list = members.get(root) ?? []
      list.push(i)
      members.set(root, list)
    }
    const stuck = [...members.values()].sort((a, b) => b.length - a.length)
    const piece = stuck[0] ?? []
    expect(piece.length).toBeGreaterThanOrEqual(4) // measured 8

    // A finger dragged across ONE plate of it, fast enough to count as a pick.
    // The radius is small so nothing else is within reach — what lifts the rest
    // of the sheet has to be the piece logic, not the brush covering it.
    const target = piece[0]!
    const p = new Vector3(
      sim.frames[target * 16 + 12]!,
      sim.frames[target * 16 + 13]!,
      sim.frames[target * 16 + 14]!,
    )
    // Arrive at the plate having ALREADY crossed 25 mm, because a pick is a
    // drag now: PICK_TRAVEL wants the fingertip to have gone somewhere, and a
    // fingertip that merely materialises over a plate at 0.4 m/s is what a
    // 10 Hz tracker does ten times a second. The approach comes STRAIGHT DOWN
    // the plate's own normal, through clear air, so the travel is still unspent
    // when the finger lands — a run in across the coat would have lifted the
    // first cracked plate it passed and arrived with nothing left.
    const c2 = core.centroid(new Vector3())
    const out = new Vector3(0, p.y - c2.y, p.z - c2.z)
    if (out.lengthSq() < 1e-12) out.set(0, 1, 0)
    out.normalize()
    // At the app's own rate: one call per physics step, 0.4 m/s, so 3.3 mm of
    // approach per call. Driving the same 40 mm over an arbitrary number of
    // calls instead measures the anchor's follow constant rather than the
    // finger — it catches up with a fingertip that crawls.
    const at = new Vector3()
    const vel = new Vector3().copy(out).multiplyScalar(-0.4)
    // 70 mm of approach, not 40: `PICK_VELOCITY_TAU` is half a second and this
    // runs at 0.4 m/s, so 40 mm is twelve steps and gets the running average to
    // 0.073 m/s against a line at 0.09. Seventy is twenty-one steps and 0.12.
    const step = 0.4 * PHYSICS_DT
    for (let d = 0.07; d >= -1e-9; d -= step) {
      at.copy(p).addScaledVector(out, d)
      sim.disturb(at, 0.006, vel)
    }

    // Every plate of the piece leaves, not just the one under the fingertip.
    for (const i of piece) expect(sim.shardState[i]).toBe(SHARD_FALLING)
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
      // CLOSED bonds only, unlike the size metric above. A released PIECE is a
      // component over closed bonds, and two separate pieces that happen to be
      // neighbours can leave on the same step — that is one coherent release by
      // the published metric and correctly two bodies, so grouping by the full
      // graph here would assert something false.
      const closedAdj = (): number[][] => {
        const a: number[][] = Array.from({ length: n }, () => [])
        for (let b = 0; b < shell.bondA.length; b++) {
          if (shell.bondOpen[b]) continue
          a[shell.bondA[b]!]!.push(shell.bondB[b]!)
          a[shell.bondB[b]!]!.push(shell.bondA[b]!)
        }
        return a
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
        const adj = closedAdj()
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
