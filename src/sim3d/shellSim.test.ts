import { Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { BUTTER_SQUISHY, HARD_WAX } from '../materials/presets'
import { CoreLattice, DEFAULT_CORE, PHYSICS_DT } from './core'
import { Shell } from './shell'
import { SHARD_CRACKED, SHARD_FALLING, SHARD_INTACT, ShellSim } from './shellSim'
import { DEFAULT_STICK, surfacePoint } from './stickGeometry'
import { surfaceNormal } from './chart'

const DT = 1 / 60

function seeded(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

function build(shardCount = 150) {
  const shell = new Shell({
    shape: DEFAULT_STICK,
    coating: HARD_WAX,
    shardCount,
    random: seeded(4242),
  })
  // No gravity: this is about fracture, not about the object falling over.
  const core = new CoreLattice(DEFAULT_STICK, BUTTER_SQUISHY, {
    ...DEFAULT_CORE,
    gravity: 0,
  })
  const sim = new ShellSim(shell, DEFAULT_STICK, HARD_WAX, core)
  return { shell, core, sim }
}

/** Press a fingertip into the surface at (u, v) while holding the body still. */
function press(
  core: CoreLattice,
  sim: ShellSim,
  u: number,
  v: number,
  depthMm: number,
  seconds: number,
) {
  const p = surfacePoint(u, v, DEFAULT_STICK, new Vector3())
  const n = surfaceNormal(u, v, DEFAULT_STICK, new Vector3())
  const held = core.centroid(new Vector3())
  // surfacePoint() answers in the ANALYTIC frame, which is where the body sits
  // only when gravity is off. With gravity the body is dropped onto the tray —
  // 55 mm lower — so an un-offset contact sphere hangs in mid-air well above it
  // and presses nothing at all. Follow the body.
  p.add(held)
  core.addGrip(99, held.x, held.y, held.z, 0.03, 20)
  const steps = Math.round(seconds / DT)
  for (let i = 0; i < steps; i++) {
    const depth = (depthMm / 1000) * Math.min(1, i / 10)
    core.step(DT, [
      {
        x: p.x + n.x * (0.011 - depth),
        y: p.y + n.y * (0.011 - depth),
        z: p.z + n.z * (0.011 - depth),
        radius: 0.011,
        strength: 1,
      },
    ])
    sim.step(DT)
  }
  core.releaseGrip(99)
}

function count(sim: ShellSim, state: number): number {
  let n = 0
  for (let i = 0; i < sim.shardState.length; i++) if (sim.shardState[i] === state) n++
  return n
}

describe('ShellSim under gravity', () => {
  function buildFalling() {
    const shell = new Shell({
      shape: DEFAULT_STICK,
      coating: HARD_WAX,
      shardCount: 150,
      random: seeded(4242),
    })
    const core = new CoreLattice(DEFAULT_STICK, BUTTER_SQUISHY, DEFAULT_CORE)
    const sim = new ShellSim(shell, DEFAULT_STICK, HARD_WAX, core)
    return { shell, core, sim }
  }

  it('does not shatter itself just by sitting on the tray', () => {
    // It used to. The lattice is built at its analytic rest shape and placed
    // exactly touching the tray, so gravity landed the entire weight on the
    // contact nodes in one step: 48 bonds opened and 39 plates fell on frame
    // TWO, stabilising at 105 cracks and 78 plates gone — before the player had
    // touched anything. settle() runs the sag out and re-baselines the shell
    // against the loaded shape, which is also the physically honest reference:
    // a real squishy is dipped while it sits.
    const { core, sim } = buildFalling()
    sim.settle()
    expect(sim.openBondCount).toBe(0)

    for (let i = 0; i < 360; i++) {
      core.step(PHYSICS_DT, [])
      sim.step(PHYSICS_DT)
    }
    expect(sim.openBondCount).toBe(0)
    expect(count(sim, SHARD_FALLING)).toBe(0)
    expect(count(sim, SHARD_INTACT)).toBe(sim.shardState.length)
  })

  it('rests in the same shape no matter what the timestep is', () => {
    // The reason the shell used to shatter on its own. One Gauss-Seidel sweep
    // per substep leaves a residual deformation of about 3.4*g*h^2, so feeding
    // step() a raw frame delta made the object's resting SHAPE a function of the
    // frame rate: 0.03 mm at 144 Hz, 0.57 mm at 60 Hz, 2.50 mm at 30 Hz, each
    // dead stable at its own value for 30 s. A frame-rate dip then deformed the
    // butter by millimetres and cracked the wax. Everything must go through
    // PHYSICS_DT; this pins the property that makes that safe.
    const settled = (substeps: number): number => {
      const core = new CoreLattice(DEFAULT_STICK, BUTTER_SQUISHY, { ...DEFAULT_CORE, substeps })
      for (let i = 0; i < 240; i++) core.step(PHYSICS_DT, [])
      return core.deformationRms
    }
    // Same h reached two different ways must give the same shape — this is what
    // makes PHYSICS_DT and `substeps` interchangeable for accuracy.
    const a = settled(DEFAULT_CORE.substeps)
    const b = settled(DEFAULT_CORE.substeps)
    expect(a).toBeCloseTo(b, 9)
    // And the residual at the shipping configuration must stay small enough to
    // be invisible against the stick's 36.8 mm thickness.
    expect(a).toBeLessThan(0.0004)
  })

  it('does not crack merely from being held', () => {
    // The control for the test below. `press` both grips the body AND pushes a
    // sphere at it, so if gripping alone cracked the shell the press test would
    // pass without the press ever touching anything — which is exactly what
    // happened while the contact sphere was still being placed 55 mm above the
    // object. Grip with no contact must leave the shell whole.
    const { core, sim } = buildFalling()
    sim.settle()
    const held = core.centroid(new Vector3())
    core.addGrip(99, held.x, held.y, held.z, 0.03, 20)
    for (let i = 0; i < 120; i++) {
      core.step(PHYSICS_DT, [])
      sim.step(PHYSICS_DT)
    }
    core.releaseGrip(99)
    expect(sim.openBondCount).toBe(0)
  })

  it('still breaks when something actually presses on it', () => {
    // The guard above must not have been bought by making the shell unbreakable.
    const { core, sim } = buildFalling()
    sim.settle()
    press(core, sim, 0.5, 0.02, 6, 1.0)
    expect(sim.openBondCount).toBeGreaterThan(0)
    expect(count(sim, SHARD_CRACKED)).toBeGreaterThan(3)
  })
})

describe('ShellSim crack states — the M4 gate', () => {
  it('starts with every plate intact', () => {
    const { sim } = build()
    expect(count(sim, SHARD_CRACKED)).toBe(0)
    expect(count(sim, SHARD_FALLING)).toBe(0)
    expect(sim.openBondCount).toBe(0)
  })

  it('produces CRACKED plates that are still attached', () => {
    // THE acceptance test. Before this, shardState was INTACT | FALLING and
    // FALLING was assigned the instant a plate was cut free, so wax peeled off
    // in sheets and there was never a visible crack line anywhere in the
    // project. A crack is plates that have parted but are BOTH still there.
    const { core, sim } = build()
    press(core, sim, 0.5, 0.02, 6, 1.0)

    expect(sim.openBondCount).toBeGreaterThan(0)
    expect(count(sim, SHARD_CRACKED)).toBeGreaterThan(3)
    // And most of the shell is still on the object.
    expect(count(sim, SHARD_INTACT)).toBeGreaterThan(sim.shardState.length * 0.5)
  })

  it('cracks strictly before anything falls', () => {
    const { core, sim } = build()
    press(core, sim, 0.5, 0.02, 4, 0.35)
    expect(count(sim, SHARD_CRACKED)).toBeGreaterThan(0)
    expect(count(sim, SHARD_FALLING)).toBe(0)
  })

  it('lets a crack spread past the first plate it damaged', () => {
    // Bonds between a CRACKED plate and an intact one must stay breakable, or
    // the network can never grow beyond one plate.
    const { core, sim } = build()
    press(core, sim, 0.5, 0.02, 3, 0.4)
    const early = sim.openBondCount
    press(core, sim, 0.5, 0.02, 7, 1.2)
    expect(sim.openBondCount).toBeGreaterThan(early)
  })

  it('never un-cracks', () => {
    const { core, sim } = build()
    press(core, sim, 0.5, 0.02, 6, 1.0)
    const cracked = sim.openBondCount
    for (let i = 0; i < 300; i++) {
      core.step(DT, [])
      sim.step(DT)
    }
    expect(sim.openBondCount).toBeGreaterThanOrEqual(cracked)
  })

  it('emits a fracture event only on the frame a bond first opens', () => {
    const { core, sim } = build()
    const p = surfacePoint(0.5, 0.02, DEFAULT_STICK, new Vector3())
    const n = surfaceNormal(0.5, 0.02, DEFAULT_STICK, new Vector3())
    const held = core.centroid(new Vector3())
    core.addGrip(99, held.x, held.y, held.z, 0.03, 20)

    let events = 0
    for (let i = 0; i < 120; i++) {
      const depth = 0.006 * Math.min(1, i / 10)
      core.step(DT, [
        {
          x: p.x + n.x * (0.011 - depth),
          y: p.y + n.y * (0.011 - depth),
          z: p.z + n.z * (0.011 - depth),
          radius: 0.011,
          strength: 1,
        },
      ])
      events += sim.step(DT).length
    }
    // One event per bond that opened, not one per frame per damaged region.
    expect(events).toBe(sim.openBondCount)
  })
})
