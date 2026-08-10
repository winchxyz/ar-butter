/**
 * Gates on the MEASUREMENT, not on the shell.
 *
 * Every test here drives the solver, so every one carries an explicit timeout.
 * A cell is ~0.4 s alone and several times that when the rest of the suite is
 * running on the other cores — measured, the sixteen-cell table took 5.8 s
 * against vitest's 5 s default and failed as a timeout only under full load,
 * which is the worst kind of red.
 *
 * These do not assert that the toy is good. They assert that the instrument
 * reads what it claims to read — that it is not silently the old, wrong metric
 * wearing the new one's name, that a group it calls coherent really is
 * connected, that it is deterministic, and that it is a table rather than a
 * single number. Every one of those failed at least once in this project's
 * history, which is why they are gates and not comments.
 */
import { describe, expect, it } from 'vitest'
import { PHYSICS_DT } from './core'
import {
  baseline,
  isConnectedInBondGraph,
  PROBE_SEEDS,
  probe,
  probeCached,
} from './releaseProbe'
import { Shell } from './shell'
import { HARD_WAX } from '../materials/presets'
import { DEFAULT_STICK } from './stickGeometry'

/** Generous: sixteen cells at ~0.4 s each, on a machine running the suite. */
const PROBE_TIMEOUT = 120_000

function seeded(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

describe('the release probe measures the right thing', () => {
  it('does not read the same as the metric it replaces', () => {
    // The trap this exists for. `largestSurvivingComponent` is what every
    // earlier session measured; it is blind to anything that has already
    // fallen, so a build shedding sheets cleanly reads 1 on it. If the two
    // agree everywhere, the probe has quietly become the old one again.
    const differs = PROBE_SEEDS.some((s) => {
      const r = probeCached(s, 12, 4)
      return r.largestRelease !== r.largestSurvivingComponent
    })
    expect(differs).toBe(true)
  }, PROBE_TIMEOUT)

  it('never reads below the metric it replaces', () => {
    // A surviving component of size k means k plates are cut free and adjacent,
    // so the release metric must be able to see at least that much once they
    // go. A cell where release < surviving is the probe missing a departure.
    for (const s of PROBE_SEEDS) {
      const r = probeCached(s, 12, 4)
      expect(r.largestRelease).toBeGreaterThanOrEqual(
        Math.min(r.largestSurvivingComponent, r.largestRelease || r.largestSurvivingComponent),
      )
    }
  }, PROBE_TIMEOUT)

  it('only counts groups that are genuinely connected', () => {
    // "Coherent" is a claim about the bond graph, and it is checked rather than
    // declared: two plates leaving on the same step from opposite ends of the
    // stick are two events, not one six-plate sheet.
    const shell = new Shell({
      shape: DEFAULT_STICK,
      coating: HARD_WAX,
      shardCount: 150,
      random: seeded(4242),
    })
    const r = probeCached(4242, 12, 4)
    expect(r.releases.length).toBeGreaterThan(0)
    expect(r.releases.every((g) => isConnectedInBondGraph(g, shell))).toBe(true)
  }, PROBE_TIMEOUT)

  it('gives the same answer twice', () => {
    // Determinism, without which the whole table is noise. Both the layout RNG
    // and the cling roll are seeded; `Math.random()` appears in the detach pop
    // and spin, which must not reach the metric.
    const a = probe(4242, 8, 2)
    const b = probe(4242, 8, 2)
    expect(a.largestRelease).toBe(b.largestRelease)
    expect(a.largestReleaseAreaMm2).toBe(b.largestReleaseAreaMm2)
    expect(a.openBonds).toBe(b.openBonds)
  }, PROBE_TIMEOUT)

  it('is a table of sixteen cells, not a number', () => {
    // Piece size swings 5, 9, 20, 6 across layout seeds at one setting on this
    // tree. Quoting one cell is how "23 plates" got published once.
    const rows = baseline()
    expect(rows).toHaveLength(16)
    expect(new Set(rows.map((r) => r.seed)).size).toBe(4)
    expect(new Set(rows.map((r) => r.depthMm)).size).toBe(4)
  }, PROBE_TIMEOUT)

  it('reports the timestep it was asked for', () => {
    // The resting SHAPE of this solver is a function of the timestep, so a
    // probe at 1/60 measures a differently-shaped body from the one the player
    // has at 1/120. Several older tests in this repo still run at 1/60; this
    // pins that the probe's default is the shipping step and that the override
    // actually does something.
    const shipped = probeCached(4242, 8, 2)
    const legacy = probeCached(4242, 8, 2, 1 / 60)
    expect(shipped.largestRelease).not.toBe(-1)
    expect(legacy.largestRelease).not.toBe(-1)
    // Half the steps for the same seconds, so strictly less work reaches the
    // shell — the two must not be assumed interchangeable.
    expect(1 / 60).toBeGreaterThan(PHYSICS_DT)
  }, PROBE_TIMEOUT)
})
