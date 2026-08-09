import { Vector3 } from 'three'
import { describe, it } from 'vitest'
import { BUTTER_SQUISHY, HARD_WAX } from '../materials/presets'
import { CoreLattice, DEFAULT_CORE } from './core'
import { Shell } from './shell'
import { ShellSim } from './shellSim'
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

// expose strainOf via any
function strain(sim: any, b: number): number {
  return sim.strainOf(b)
}

function press(
  core: CoreLattice,
  sim: ShellSim,
  u: number,
  v: number,
  depthMm: number,
  seconds: number,
  onFrame?: () => void,
) {
  const p = surfacePoint(u, v, DEFAULT_STICK, new Vector3())
  const n = surfaceNormal(u, v, DEFAULT_STICK, new Vector3())
  const held = core.centroid(new Vector3())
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
    onFrame?.()
  }
  core.releaseGrip(99)
  // relax
  for (let i = 0; i < 120; i++) {
    core.step(DT, [])
    sim.step(DT)
  }
}

describe('diag', () => {
  it('repeat press saturation', () => {
    const { shell, core, sim } = build()
    const n = shell.bondA.length
    console.log('bonds', n, 'shards', shell.shards.length)
    const peak = new Float32Array(n)
    const track = () => {
      for (let b = 0; b < n; b++) {
        const s = strain(sim as any, b)
        if (s > peak[b]!) peak[b] = s
      }
    }
    for (let k = 0; k < 6; k++) {
      press(core, sim, 0.5, 0.02, 6, 1.0, track)
      console.log(`press ${k + 1}: open=${sim.openBondCount} cracked=${sim.crackedCount} detached=${sim.detachedCount}`)
    }
    // ratio histogram of peak strain / threshold over all bonds
    const buckets = new Array(12).fill(0)
    for (let b = 0; b < n; b++) {
      const r = peak[b]! / shell.bondThresh[b]!
      const idx = Math.min(11, Math.floor(r * 10))
      buckets[idx]++
    }
    console.log('peak/thresh histogram (bins of 0.1, last=>=1.1):', buckets.join(','))
    let above05 = 0
    let above08 = 0
    let above03 = 0
    let above01 = 0
    let nearZero = 0
    for (let b = 0; b < n; b++) {
      const r = peak[b]! / shell.bondThresh[b]!
      if (r >= 0.5) above05++
      if (r >= 0.8) above08++
      if (r >= 0.3) above03++
      if (r >= 0.1) above01++
      if (r < 0.02) nearZero++
    }
    console.log({ above08, above05, above03, above01, nearZero, n })
  })

  it('deep press', () => {
    const { shell, core, sim } = build()
    press(core, sim, 0.5, 0.02, 12, 1.5)
    console.log(`12mm: open=${sim.openBondCount} cracked=${sim.crackedCount} detached=${sim.detachedCount}`)
    console.log('thresh min/max/mean',
      Math.min(...shell.bondThresh), Math.max(...shell.bondThresh),
      [...shell.bondThresh].reduce((a, b) => a + b, 0) / shell.bondThresh.length)
  })

  it('press many different spots', () => {
    const { shell, core, sim } = build()
    let k = 0
    for (const u of [0.3, 0.5, 0.7]) {
      for (const v of [0.02, 0.27, 0.52, 0.77]) {
        press(core, sim, u, v, 6, 0.8)
        k++
        console.log(`spot ${k} (u=${u},v=${v}): open=${sim.openBondCount} detached=${sim.detachedCount}`)
      }
    }
  })
})
