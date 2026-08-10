/**
 * The one way in this repo to measure what a squeeze actually takes off.
 *
 * WHY THIS EXISTS. Every session before this one measured the wrong quantity,
 * twice by the same author, and the two look alike enough that nobody noticed:
 *
 *   largestSurvivingComponent — the biggest non-main component still on the
 *     object. Blind to anything that has already fallen, so a piece that leaves
 *     cleanly reads as zero.
 *   largestRelease — plates that turn SHARD_FALLING on the SAME step and are
 *     adjacent in the bond graph. This is the product-visible one: it is the
 *     sheet the player sees come away in one go.
 *
 * On one tree those two read 1-3 and 1. Gate on the second.
 *
 * Two rules come with it and are not optional:
 *
 * 1. **Never quote a single seed.** Piece size is strongly layout-dependent —
 *    5, 9, 20, 6 at one setting on this tree — so a lone number is noise. Use
 *    `baseline()`, which is sixteen cells.
 * 2. **Never quote a single depth.** A 4 mm prod and a 12 mm crush are
 *    different mechanisms; a change that improves one routinely wrecks the
 *    other, and the dynamic range between them is a product requirement.
 *
 * This module is deliberately free of anything added by the ring router, so the
 * same file can be dropped into an older worktree and run there for an A/B.
 */
import { Vector3 } from 'three'
import { HARD_WAX, BUTTER_PLASTIC } from '../materials/presets'
import { CoreLattice, FLOATING_CORE, PHYSICS_DT } from './core'
import { Shell } from './shell'
import { SHARD_FALLING, ShellSim } from './shellSim'
import { DEFAULT_STICK } from './stickGeometry'

/** Layout seeds. Four, because one is noise — see the header. */
export const PROBE_SEEDS = [4242, 7, 99, 31337] as const
/**
 * Depths in mm, and the seconds of squeeze each gets.
 *
 * 4 mm is a prod and must stay a prod; 6 and 8 are the working range a player
 * spends their time in; 12 is the crush that finds runaways. The deeper two get
 * 4 s because a deep squeeze keeps yielding — at 2 s the 12 mm cell was still
 * climbing and the number said more about the window than the shell.
 */
export const PROBE_CELLS = [
  { depthMm: 4, seconds: 2 },
  { depthMm: 6, seconds: 2 },
  { depthMm: 8, seconds: 2 },
  { depthMm: 12, seconds: 4 },
] as const

/**
 * Steps the contact takes to reach full depth.
 *
 * Twenty, where the older `press()` helper in shellSim.test.ts uses ten. At
 * PHYSICS_DT that is a sixth of a second, which is about as fast as a hand
 * closes; ramping in ten steps at 1/120 is a slap, and it opens bonds through
 * the transient rather than through the load being asked about.
 */
const RAMP_STEPS = 20
/**
 * Idle steps between `settle()` and `rebaseline()`.
 *
 * Two seconds at PHYSICS_DT. `settle()` runs the gravity sag out, but the
 * lattice is still ringing when it returns, and re-baselining on a ringing body
 * bakes that ring in as zero strain. Measured, the residual is quiet by ~180
 * steps; 240 is the round number above it.
 */
const SETTLE_IDLE = 240
/** Contact sphere radius, metres. Matches every other rig in the suite. */
const CONTACT_R = 0.011

export interface ProbeResult {
  seed: number
  depthMm: number
  seconds: number
  /** THE metric: biggest coherent group of plates to leave on one step. */
  largestRelease: number
  /** Its area. Plate count hides plate size; flakeAreaMm2 is authored in mm². */
  largestReleaseAreaMm2: number
  /** The quantity every previous session measured instead. Kept for contrast. */
  largestSurvivingComponent: number
  /** Every coherent group that left, in order. Used to check connectivity. */
  releases: number[][]
  openBonds: number
  crackedPlates: number
  fallenPlates: number
}

interface Rig {
  shell: Shell
  core: CoreLattice
  sim: ShellSim
}

function seeded(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

/**
 * The shipped configuration, loaded the way main.ts loads it.
 *
 * Plastic core and FLOATING_CORE because that is what the player squeezes; a
 * gravity-resting rig measures a different body. `setCoating()` is deliberately
 * never called — it rebuilds core, shell and sim, and a probe holding
 * references taken before the call measures a ghost. That has published a wrong
 * number in this repo once already.
 */
function build(seed: number): Rig {
  const shell = new Shell({
    shape: DEFAULT_STICK,
    coating: HARD_WAX,
    shardCount: 150,
    random: seeded(seed),
  })
  const core = new CoreLattice(DEFAULT_STICK, BUTTER_PLASTIC, FLOATING_CORE)
  const sim = new ShellSim(shell, DEFAULT_STICK, HARD_WAX, core)
  sim.settle()
  for (let f = 0; f < SETTLE_IDLE; f++) {
    core.step(PHYSICS_DT, [])
    sim.step(PHYSICS_DT)
  }
  sim.rebaseline()
  return { shell, core, sim }
}

/** Neighbour lists over the FULL bond graph, open bonds included. */
function adjacency(shell: Shell): number[][] {
  const adj: number[][] = Array.from({ length: shell.shards.length }, () => [])
  for (let b = 0; b < shell.bondA.length; b++) {
    adj[shell.bondA[b]!]!.push(shell.bondB[b]!)
    adj[shell.bondB[b]!]!.push(shell.bondA[b]!)
  }
  return adj
}

/** Is every plate of this group reachable from every other, in the bond graph? */
export function isConnectedInBondGraph(group: readonly number[], shell: Shell): boolean {
  if (group.length <= 1) return true
  const adj = adjacency(shell)
  const want = new Set(group)
  const seen = new Set<number>([group[0]!])
  const stack = [group[0]!]
  while (stack.length) {
    const p = stack.pop()!
    for (const q of adj[p]!) {
      if (!want.has(q) || seen.has(q)) continue
      seen.add(q)
      stack.push(q)
    }
  }
  return seen.size === group.length
}

/**
 * Squeeze one stick between opposed contacts and report what came off.
 *
 * `dt` exists for one measurement only — the timestep column. The default is
 * PHYSICS_DT because the resting SHAPE of this solver is a function of the
 * timestep (0.03 mm of residual sag at 144 Hz, 0.57 at 60, 2.50 at 30), so a
 * probe at 1/60 is measuring a differently-shaped body from the one the player
 * has. Several older tests in this repo still run at 1/60 and inherit that.
 */
export function probe(
  seed: number,
  depthMm: number,
  seconds: number,
  dt: number = PHYSICS_DT,
): ProbeResult {
  const { shell, core, sim } = build(seed)
  const n = shell.shards.length
  const adj = adjacency(shell)
  const c = core.centroid(new Vector3())
  const h = DEFAULT_STICK.halfHeight
  const gone = new Uint8Array(n)
  const releases: number[][] = []

  for (let f = 0; f < Math.round(seconds / dt); f++) {
    // OPPOSED contacts, not one fingertip. A single finger stopped stripping
    // the shell at all once solveShapeMatch was restored for plastic materials
    // — poking butter does not shed its coating, squeezing it does — so a
    // one-sided rig measures almost nothing at these depths.
    const depth = (depthMm / 1000) * Math.min(1, f / RAMP_STEPS)
    core.step(dt, [
      {
        x: c.x,
        y: c.y + h + CONTACT_R - depth,
        z: c.z,
        radius: CONTACT_R,
        strength: 1,
        balanced: true,
      },
      {
        x: c.x,
        y: c.y - h - CONTACT_R + depth,
        z: c.z,
        radius: CONTACT_R,
        strength: 1,
        balanced: true,
      },
    ])
    sim.step(dt)

    // Per STEP. The grouping is only meaningful within one step: plates that
    // leave a frame apart are two events to the player however adjacent they
    // are, and pooling them is how a chip-shedding build reads as a sheet.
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
      releases.push(group)
    }
  }

  let largestRelease = 0
  let largestReleaseAreaMm2 = 0
  for (const g of releases) {
    const area = g.reduce((s, i) => s + shell.shards[i]!.areaMm2, 0)
    if (g.length > largestRelease || (g.length === largestRelease && area > largestReleaseAreaMm2)) {
      largestRelease = g.length
      largestReleaseAreaMm2 = area
    }
  }

  return {
    seed,
    depthMm,
    seconds,
    largestRelease,
    largestReleaseAreaMm2: Math.round(largestReleaseAreaMm2),
    largestSurvivingComponent: survivingComponent(shell, sim),
    releases,
    openBonds: sim.openBondCount,
    crackedPlates: sim.crackedCount,
    fallenPlates: sim.fallenCount,
  }
}

/**
 * The OLD metric: biggest non-main component still attached.
 *
 * Union-find over closed bonds, skipping plates that have already fallen — so a
 * piece that came away cleanly contributes nothing, which is exactly why this
 * number ran at 1 while sheets were or were not coming off.
 */
function survivingComponent(shell: Shell, sim: ShellSim): number {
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
    const a = shell.bondA[b]!
    const c = shell.bondB[b]!
    if (sim.shardState[a] === SHARD_FALLING || sim.shardState[c] === SHARD_FALLING) continue
    const ra = find(a)
    const rc = find(c)
    if (ra !== rc) parent[rc] = ra
  }
  const size = new Int32Array(n)
  for (let i = 0; i < n; i++) {
    if (sim.shardState[i] === SHARD_FALLING) continue
    size[find(i)]!++
  }
  const sorted = [...size].sort((a, b) => b - a)
  return sorted[1] ?? 0
}

/** Memoised: a cell costs ~0.4 s and several callers want the same one. */
const cache = new Map<string, ProbeResult>()
export function probeCached(
  seed: number,
  depthMm: number,
  seconds: number,
  dt: number = PHYSICS_DT,
): ProbeResult {
  const key = `${seed}:${depthMm}:${seconds}:${dt}`
  let hit = cache.get(key)
  if (!hit) {
    hit = probe(seed, depthMm, seconds, dt)
    cache.set(key, hit)
  }
  return hit
}

/** Sixteen cells: four layout seeds by four depths. Never quote fewer. */
export function baseline(): ProbeResult[] {
  const out: ProbeResult[] = []
  for (const cell of PROBE_CELLS) {
    for (const seed of PROBE_SEEDS) {
      out.push(probeCached(seed, cell.depthMm, cell.seconds))
    }
  }
  return out
}

/** The sixteen cells as a fixed-width table, for pasting into a document. */
export function formatBaseline(rows: ProbeResult[] = baseline()): string {
  const lines = ['depth   seed    release  area mm2  surviving  open  cracked  fallen']
  for (const r of rows) {
    lines.push(
      [
        `${String(r.depthMm).padStart(2)}mm/${r.seconds}s`,
        String(r.seed).padStart(6),
        String(r.largestRelease).padStart(8),
        String(r.largestReleaseAreaMm2).padStart(9),
        String(r.largestSurvivingComponent).padStart(10),
        String(r.openBonds).padStart(5),
        String(r.crackedPlates).padStart(8),
        String(r.fallenPlates).padStart(7),
      ].join(' '),
    )
  }
  return lines.join('\n')
}
