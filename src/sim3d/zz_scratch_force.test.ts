import { Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { BUTTER_PLASTIC, HARD_WAX } from '../materials/presets'
import { CoreLattice, FLOATING_CORE, PHYSICS_DT, type SphereContact } from './core'
import { Shell } from './shell'
import { ShellSim } from './shellSim'
import { DEFAULT_STICK } from './stickGeometry'

function seeded(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

/** The SHIPPING combination: plastic butter, floating core, hard wax, 150 plates. */
function build() {
  const shell = new Shell({
    shape: DEFAULT_STICK,
    coating: HARD_WAX,
    shardCount: 150,
    random: seeded(4242),
  })
  const core = new CoreLattice(DEFAULT_STICK, BUTTER_PLASTIC, FLOATING_CORE)
  const sim = new ShellSim(shell, DEFAULT_STICK, HARD_WAX, core)
  return { shell, core, sim }
}

function openCount(shell: Shell): number {
  let n = 0
  for (let b = 0; b < shell.bondOpen.length; b++) if (shell.bondOpen[b]) n++
  return n
}

const R = 0.011
const TOP = DEFAULT_STICK.halfHeight

/** One sphere on the top surface, penetrating by `depth` metres. */
function surfaceSphere(depth: number, strength: number, dx = 0): SphereContact {
  return { x: dx, y: TOP + R - depth, z: 0, radius: R, strength }
}

function run(
  core: CoreLattice,
  sim: ShellSim,
  seconds: number,
  make: (frame: number) => SphereContact[],
): void {
  const n = Math.round(seconds / PHYSICS_DT)
  for (let f = 0; f < n; f++) {
    core.beginFrame?.()
    core.step(PHYSICS_DT, make(f))
    sim.step(PHYSICS_DT)
  }
}

describe('force model measurement', () => {
  it('A: hard full-strength surface contact, depth sweep', () => {
    const rows: string[] = []
    for (const mm of [0.01, 0.1, 0.5, 1, 2, 4, 6, 12]) {
      const g = build()
      run(g.core, g.sim, 3, () => [surfaceSphere(mm / 1000, 1)])
      rows.push(
        `depth ${mm} mm -> open ${openCount(g.shell)}/${g.shell.bondA.length} motion ${(g.core.motion * 1000).toFixed(2)} mm/s`,
      )
    }
    console.log('A HARD STRENGTH=1\n' + rows.join('\n'))
    expect(true).toBe(true)
  })

  it('B: strength sweep at fixed 6 mm depth', () => {
    const rows: string[] = []
    for (const s of [0.02, 0.05, 0.1, 0.2, 0.35, 0.5, 0.75, 1]) {
      const g = build()
      run(g.core, g.sim, 3, () => [surfaceSphere(0.006, s)])
      rows.push(`strength ${s} -> open ${openCount(g.shell)} motion ${(g.core.motion * 1000).toFixed(2)} mm/s`)
    }
    console.log('B STRENGTH SWEEP @6mm\n' + rows.join('\n'))
    expect(true).toBe(true)
  })

  it('C: still contact injects energy?', () => {
    const g = build()
    const trace: string[] = []
    const n = Math.round(5 / PHYSICS_DT)
    for (let f = 0; f < n; f++) {
      core: {
      }
      g.core.step(PHYSICS_DT, [surfaceSphere(0.002, 1)])
      g.sim.step(PHYSICS_DT)
      if (f % 60 === 0)
        trace.push(`t=${(f * PHYSICS_DT).toFixed(2)} motion ${(g.core.motion * 1000).toFixed(3)} mm/s open ${openCount(g.shell)}`)
    }
    console.log('C STILL 2mm CONTACT\n' + trace.join('\n'))
    expect(true).toBe(true)
  })

  it('D: tracking jitter on an engaged contact', () => {
    for (const jitterMm of [0, 0.076, 0.2, 0.5]) {
      const g = build()
      const rnd = seeded(7)
      run(g.core, g.sim, 3, (f) => {
        // Jitter refreshes at ~30 Hz (every 4 physics frames), like the tracker.
        const k = Math.floor(f / 4)
        const r = seeded(k * 2654435761)
        void rnd
        const j = ((r() - 0.5) * 2 * jitterMm) / 1000
        return [surfaceSphere(0.002 + j, 1, j)]
      })
      console.log(
        `D jitter +-${jitterMm} mm -> open ${openCount(g.shell)} motion ${(g.core.motion * 1000).toFixed(2)} mm/s`,
      )
    }
    expect(true).toBe(true)
  })

  it('E: sudden appearance vs ramped appearance at 6 mm', () => {
    const g1 = build()
    run(g1.core, g1.sim, 1, () => [surfaceSphere(0.006, 1)])
    const g2 = build()
    run(g2.core, g2.sim, 1, (f) => [surfaceSphere(0.006 * Math.min(1, f / 24), 1)])
    const g3 = build()
    run(g3.core, g3.sim, 1, (f) => [surfaceSphere(0.006, Math.min(1, f / 24))])
    console.log(
      `E instant ${openCount(g1.shell)} | depth-ramp 200ms ${openCount(g2.shell)} | strength-ramp 200ms ${openCount(g3.shell)}`,
    )
    expect(true).toBe(true)
  })

  it('F: opposed pair (balanced) at the caliper geometry', () => {
    for (const mm of [0.5, 2, 6, 12]) {
      const g = build()
      const d = mm / 1000
      run(g.core, g.sim, 3, () => [
        { x: 0, y: TOP + R - d, z: 0, radius: R, strength: 1, balanced: true },
        { x: 0, y: -TOP - R + d, z: 0, radius: R, strength: 1, balanced: true },
      ])
      console.log(`F caliper ${mm} mm -> open ${openCount(g.shell)} motion ${(g.core.motion * 1000).toFixed(2)} mm/s`)
    }
    expect(true).toBe(true)
  })
})
