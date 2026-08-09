import { Vector3 } from 'three'
import { describe, it } from 'vitest'
import { BUTTER_SQUISHY, HARD_WAX } from '../materials/presets'
import { CoreLattice, DEFAULT_CORE, PHYSICS_DT } from './core'
import { Shell } from './shell'
import { ShellSim } from './shellSim'
import { DEFAULT_STICK, surfacePoint } from './stickGeometry'
import { surfaceNormal } from './chart'

function seeded(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

function build() {
  const shell = new Shell({
    shape: DEFAULT_STICK,
    coating: HARD_WAX,
    shardCount: 150,
    random: seeded(4242),
  })
  const core = new CoreLattice(DEFAULT_STICK, BUTTER_SQUISHY, DEFAULT_CORE)
  const sim = new ShellSim(shell, DEFAULT_STICK, HARD_WAX, core)
  sim.settle()
  return { shell, core, sim }
}

function press(
  core: CoreLattice,
  sim: ShellSim,
  u: number,
  v: number,
  depthMm: number,
  seconds: number,
): void {
  const p = surfacePoint(u, v, DEFAULT_STICK, new Vector3())
  const n = surfaceNormal(u, v, DEFAULT_STICK, new Vector3())
  const held = core.centroid(new Vector3())
  p.add(held)
  core.addGrip(99, held.x, held.y, held.z, 0.03, 20)
  const steps = Math.round(seconds / PHYSICS_DT)
  for (let i = 0; i < steps; i++) {
    const depth = (depthMm / 1000) * Math.min(1, i / 20)
    core.step(PHYSICS_DT, [
      {
        x: p.x + n.x * (0.011 - depth),
        y: p.y + n.y * (0.011 - depth),
        z: p.z + n.z * (0.011 - depth),
        radius: 0.011,
        strength: 1,
      },
    ])
    sim.step(PHYSICS_DT)
  }
  core.releaseGrip(99)
  for (let i = 0; i < 40; i++) {
    core.step(PHYSICS_DT, [])
    sim.step(PHYSICS_DT)
  }
}

describe('diag: coverage ceiling', () => {
  it('presses the entire surface on a grid and reports the ceiling', () => {
    const { shell, core, sim } = build()
    const total = shell.bondA.length
    let presses = 0
    // A dense sweep: 9 axial x 12 circumferential, everywhere the player could
    // ever reach if rotation existed and they were infinitely patient.
    for (let iu = 1; iu <= 9; iu++) {
      for (let iv = 0; iv < 12; iv++) {
        press(core, sim, iu / 10, iv / 12, 6, 0.5)
        presses++
      }
    }
    console.log(
      `after ${presses} presses over the whole surface at 6 mm: ` +
        `${sim.openBondCount}/${total} bonds open (${((sim.openBondCount / total) * 100).toFixed(1)}%), ` +
        `${sim.detachedCount} plates fallen of ${shell.shards.length}`,
    )

    // Second full sweep — does a second pass over ground already covered add
    // anything at all? This is the accumulation question, asked globally.
    const afterFirst = sim.openBondCount
    for (let iu = 1; iu <= 9; iu++) {
      for (let iv = 0; iv < 12; iv++) press(core, sim, iu / 10, iv / 12, 6, 0.5)
    }
    console.log(
      `after a SECOND identical sweep: ${sim.openBondCount}/${total} ` +
        `(+${sim.openBondCount - afterFirst}), ${sim.detachedCount} fallen`,
    )

    // And a deeper sweep, to separate "needs more force" from "needs memory".
    const afterSecond = sim.openBondCount
    for (let iu = 1; iu <= 9; iu++) {
      for (let iv = 0; iv < 12; iv++) press(core, sim, iu / 10, iv / 12, 12, 0.5)
    }
    console.log(
      `after a 12 mm sweep: ${sim.openBondCount}/${total} ` +
        `(+${sim.openBondCount - afterSecond}), ${sim.detachedCount} fallen`,
    )
  })
})
