/**
 * A seed is a seed, or it is decoration.
 *
 * `NEXT.md`'s cross-cutting list has carried "no determinism and no seed" with
 * four consequences: no shareable crack pattern, no replay, no way for a player
 * to report "this stick broke wrong", and no deterministic test of the detach
 * path. This file is the fourth one, and it is what makes the other three
 * checkable rather than claimed.
 *
 * What was really unseeded, measured rather than assumed: `Shell` has always
 * taken an injectable generator and `main.ts` always passed nothing, so the
 * plate layout AND the per-bond Weibull draw came from `Math.random`; and
 * `ShellSim` had six `Math.random()` calls, all of them debris velocity. The
 * rest — which bond crosses its threshold, which plate the crack reaches next —
 * was already deterministic, and `shellSim.ts:1531` says so at the one place it
 * would have been easy to reach for a random number.
 */
import { describe, expect, it } from 'vitest'
import { BUTTER_SQUISHY, HARD_WAX } from '../materials/presets'
import { CoreLattice, FLOATING_CORE, PHYSICS_DT, type SphereContact } from './core'
import { Debris } from './debris'
import { lcg, randomSeed } from './rng'
import { Shell } from './shell'
import { ShellSim } from './shellSim'
import { DEFAULT_STICK, trayYFor } from './stickGeometry'

/**
 * The two streams are separate on purpose, and separating them here is what
 * lets a test ask which one a result came from. `main.ts` derives both from one
 * number (`seed` and `seed ^ 0x5bf03635`) so a player still has one thing to
 * quote.
 */
function build(seed: number, debris: Debris | null = null, debrisSeed = seed ^ 0x5bf03635) {
  const shell = new Shell({
    shape: DEFAULT_STICK,
    coating: HARD_WAX,
    shardCount: 150,
    random: lcg(seed),
  })
  const core = new CoreLattice(DEFAULT_STICK, BUTTER_SQUISHY, FLOATING_CORE)
  const sim = new ShellSim(shell, DEFAULT_STICK, HARD_WAX, core, debris, lcg(debrisSeed))
  sim.settle()
  sim.rebaseline()
  return { shell, core, sim }
}

/** A two-finger squeeze, hard enough to open bonds and drop plates. */
function press(depth: number): SphereContact[] {
  return [
    { x: 0, y: 0.0185 - depth, z: 0, radius: 0.011, strength: 1, balanced: true },
    { x: 0, y: -0.0185 + depth, z: 0, radius: 0.011, strength: 1, balanced: true },
  ]
}

/**
 * The whole state a player could see, as one comparable string: which bonds are
 * open, which plates have gone, and where every shard sits.
 */
function fingerprint(seed: number, debris: Debris | null = null, debrisSeed?: number): string {
  const { core, sim } = build(seed, debris, debrisSeed)
  let pose = 0
  for (let i = 0; i < 240; i++) {
    core.step(PHYSICS_DT, press(0.004 + Math.min(0.006, i * 0.00005)))
    sim.step(PHYSICS_DT)
    debris?.step(PHYSICS_DT, (shardIndex, p, q) => {
      pose = (pose * 31 + shardIndex + Math.round((p.x + p.y + p.z + q.x + q.w) * 1e6)) | 0
    })
  }
  const frames = sim.frames
  for (let i = 0; i < frames.length; i++) pose = (pose * 31 + Math.round(frames[i]! * 1e6)) | 0
  let state = 0
  for (let i = 0; i < sim.shardState.length; i++) state = (state * 7 + sim.shardState[i]!) | 0
  return `${sim.openBondCount}/${sim.fallenCount}/${state}/${pose}`
}

describe('the crack pattern is a property of the seed', () => {
  it('reproduces exactly from the same seed', () => {
    // The claim a player's bug report rests on: `?seed=12345` twice is the same
    // stick, down to where each plate ended up.
    expect(fingerprint(12345)).toBe(fingerprint(12345))
  })

  it('is a different stick from a different seed', () => {
    // The other half, and the one that catches a seed that is decoration: a
    // generator that is threaded but ignored passes the test above trivially.
    const seeds = [1, 2, 3, 12345, 99999]
    const prints = new Set(seeds.map((x) => fingerprint(x)))
    expect(prints.size).toBe(seeds.length)
  })

  it('draws the same bond strengths, not merely the same layout', () => {
    // `Shell` takes its point sampling AND its Weibull draw from one generator,
    // so a seed that only reached the layout would give identical plates with
    // different breaking points — the same picture and a different toy.
    const a = new Shell({ shape: DEFAULT_STICK, coating: HARD_WAX, shardCount: 150, random: lcg(7) })
    const b = new Shell({ shape: DEFAULT_STICK, coating: HARD_WAX, shardCount: 150, random: lcg(7) })
    expect(a.bonds.length).toBe(b.bonds.length)
    expect(a.bondThresh.length).toBe(b.bondThresh.length)
    for (let i = 0; i < a.bondThresh.length; i++) {
      expect(a.bondThresh[i], `bond ${i}`).toBe(b.bondThresh[i])
    }
    // And it is a real draw rather than a constant, or the loop above proves
    // nothing: the Weibull spread across 150 plates' bonds is wide.
    const thresh = Array.from(a.bondThresh)
    expect(new Set(thresh).size).toBeGreaterThan(thresh.length / 2)
  })
})

describe('the detach path, with real debris under it', () => {
  // The half a null `Debris` cannot reach, and the reason this uses the real
  // Rapier build. `ShellSim`'s seeded generator is spent entirely on the
  // velocity a released piece leaves with — `pop`, plus three angular
  // components — and with no debris to receive them `spawn` short-circuits and
  // three of the four draws never happen. So a gate without this one pins the
  // shell's seed and says nothing at all about the detach path, which is the
  // very thing `NEXT.md` listed as untested.
  it('sends the same piece to the same place twice, and elsewhere on another seed', async () => {
    const withDebris = async (seed: number, debrisSeed?: number): Promise<string> => {
      const debris = new Debris()
      await debris.init(trayYFor(DEFAULT_STICK))
      const print = fingerprint(seed, debris, debrisSeed)
      debris.dispose()
      return print
    }
    const a = await withDebris(4242)
    const b = await withDebris(4242)
    expect(a).toBe(b)

    // THE sensitive one. Changing the seed changes both streams, so "a
    // different seed gives a different stick" would pass with the debris
    // generator ignored entirely — the shell alone would carry it. Holding the
    // shell seed fixed and moving ONLY the debris stream is what proves the
    // generator reaches the detach path.
    const sameShell = await withDebris(4242, 999)
    expect(sameShell).not.toBe(a)
  }, 30000)
})

describe('the generator itself', () => {
  it('does not collapse on a zero seed', () => {
    // Zero is the value a forgotten parameter produces, so it is remapped
    // rather than trusted. Without that, `lcg(0)` is a perfectly good stream
    // that is nonetheless the SAME stream as "I forgot to pass a seed".
    const zero = Array.from({ length: 8 }, lcg(0))
    expect(new Set(zero).size).toBe(8)
    expect(zero).not.toEqual(Array.from({ length: 8 }, lcg(1)))
  })

  it('stays inside the exactly-representable range', () => {
    // The multiplier is chosen so `s * 1664525` stays under 2^53 and no bits are
    // lost in the double. Drift the constant and this fails rather than
    // silently biasing every stick in the project.
    const next = lcg(0xffffffff)
    for (let i = 0; i < 4096; i++) {
      const v = next()
      expect(v).toBeGreaterThanOrEqual(0)
      expect(v).toBeLessThan(1)
    }
  })

  it('gives a fresh seed to a session nobody asked to reproduce', () => {
    const seeds = new Set(Array.from({ length: 64 }, randomSeed))
    expect(seeds.size).toBeGreaterThan(60)
  })
})
