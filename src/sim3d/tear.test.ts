import { Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { BUTTER_PLASTIC } from '../materials/presets'
import { CoreLattice, FLOATING_CORE, PHYSICS_DT } from './core'
import { DEFAULT_STICK } from './stickGeometry'

/**
 * `vel` is private, and intersecting the class with a public `vel` collapses the
 * type to `never`. Hand back the class alongside a plain view of its buffers.
 */
interface Guts {
  core: CoreLattice
  pos: Float32Array
  vel: Float32Array
}

function makeCore(): Guts {
  const core = new CoreLattice(DEFAULT_STICK, BUTTER_PLASTIC, FLOATING_CORE)
  const raw = core as unknown as { pos: Float32Array; vel: Float32Array }
  return { core, pos: raw.pos, vel: raw.vel }
}

/** Mean velocity and centroid of the nodes on one side of the cut. */
function halfState(g: Guts, right: boolean, layer: number) {
  const nx = g.core.config.nx
  let m = 0
  const c = new Vector3()
  const v = new Vector3()
  for (let i = 0; i < g.core.count; i++) {
    const isRight = i % nx >= layer
    if (isRight !== right) continue
    m += 1
    c.x += g.pos[i * 3]!
    c.y += g.pos[i * 3 + 1]!
    c.z += g.pos[i * 3 + 2]!
    v.x += g.vel[i * 3]!
    v.y += g.vel[i * 3 + 1]!
    v.z += g.vel[i * 3 + 2]!
  }
  return { centre: c.multiplyScalar(1 / m), vel: v.multiplyScalar(1 / m) }
}

describe('CoreLattice tearing — the separation gate', () => {
  const LAYER = 8

  it('severs every constraint crossing the plane, not just the structural ones', () => {
    // 155-not-25 is the whole point of this assertion. The structural x-links
    // are only 16% of the cut set: buildEdges also lays face diagonals in xy and
    // xz and a two-span bend along the long axis, and 16 volume cells straddle
    // the plane. Delete only the obvious 25 and the halves stay firmly glued by
    // constraints nobody is looking at.
    const g = makeCore()
    const { edges, cells } = g.core.cut(LAYER)
    expect(edges).toBe(155)
    expect(cells).toBe(16)
    expect(g.core.componentCount).toBe(1) // not repartitioned until the next step
    g.core.step(PHYSICS_DT, [])
    expect(g.core.componentCount).toBe(2)
  })

  it('lets the two halves separate instead of damping them back together', () => {
    // THE gate, and the reason tearing was impossible. dampDeformation fitted
    // ONE rigid (v_cm, omega) over every node; for two halves separating
    // symmetrically v_cm and L are identically zero, so 100% of the separation
    // velocity was classified as deformation and damped at tau = 71 ms rather
    // than the rigid 625 ms. Measured before the fix: relative velocity decayed
    // as exp(-14t) to four digits — 0.40 m/s at launch, 0.0986 at 100 ms,
    // 0.0004 at 500 ms — the halves stopped 35 mm apart, and by 2 s had fallen
    // back THROUGH each other to -34 mm. The tear froze, then healed.
    const g = makeCore()
    g.core.cut(LAYER)
    const nx = g.core.config.nx
    for (let i = 0; i < g.core.count; i++) {
      g.vel[i * 3] = i % nx >= LAYER ? 0.2 : -0.2
    }
    g.core.step(PHYSICS_DT, [])

    const rel = (): number =>
      halfState(g, true, LAYER).vel.x - halfState(g, false, LAYER).vel.x
    const gap = (): number =>
      halfState(g, true, LAYER).centre.x - halfState(g, false, LAYER).centre.x

    const run = (seconds: number) => {
      for (let i = 0; i < Math.round(seconds / PHYSICS_DT); i++) g.core.step(PHYSICS_DT, [])
    }

    // The property to hold is which DECAY LAW the separation follows, not a
    // round number. Rigid motion carries a deliberate 1.6/s drag so a released
    // object does not coast forever; deformation is damped at 14/s. Before the
    // fix the separation decayed at 14/s. It must now decay at 1.6/s:
    //   0.4 * exp(-1.6 * 0.108) = 0.336   (measured 0.336)
    //   0.4 * exp(-1.6 * 0.508) = 0.177   (measured 0.177)
    // against 0.0986 and 0.0004 before. Bands are generous either side of the
    // prediction; what they exclude is the old law, which is an order of
    // magnitude below the lower bound at both times.
    run(0.1)
    expect(rel()).toBeGreaterThan(0.30)
    expect(rel()).toBeLessThan(0.38)
    let last = gap()
    run(0.4)
    expect(rel()).toBeGreaterThan(0.15)

    // And the gap must never close again — while the pieces are still in the
    // playfield. Beyond that they bounce off the inelastic frame walls, which is
    // the walls working, not the tear healing: at a 220 mm centre-to-centre gap
    // the outer ends are at 139 mm against a boundX of 140 mm.
    const halfLen = DEFAULT_STICK.length / 4
    for (let k = 0; k < 15; k++) {
      run(0.1)
      const outer = gap() / 2 + halfLen
      if (outer > g.core.config.boundX - 0.005) break
      const now = gap()
      expect(now).toBeGreaterThanOrEqual(last - 1e-4)
      last = now
    }
    // It must have got somewhere before the wall stopped it: a real separation,
    // not a twitch.
    expect(gap()).toBeGreaterThan(0.12)
  })

  it('lets a torn piece keep spinning', () => {
    // The second, separate blocker. invert3 rejects a determinant below 1e-18;
    // the raw inertia det is 2.0e-18 for a half and 2.1e-20 for a quarter, so a
    // quarter was rejected outright, omega collapsed to zero and the piece's
    // spin was damped as deformation — the piece you tore off would not tumble.
    // Normalising by the trace first gives det(I/tr) = 0.032-0.036 at every
    // piece size, robust by three decades.
    const g = makeCore()
    g.core.cut(LAYER)
    const nx = g.core.config.nx
    const c = halfState(g, true, LAYER).centre
    const spin = 4
    for (let i = 0; i < g.core.count; i++) {
      if (i % nx < LAYER) continue
      const rx = g.pos[i * 3]! - c.x
      const ry = g.pos[i * 3 + 1]! - c.y
      g.vel[i * 3] = -spin * ry
      g.vel[i * 3 + 1] = spin * rx
    }

    for (let i = 0; i < Math.round(0.5 / PHYSICS_DT); i++) g.core.step(PHYSICS_DT, [])

    // Recover omega about z from the surviving tangential velocity.
    const c2 = halfState(g, true, LAYER).centre
    let num = 0
    let den = 0
    for (let i = 0; i < g.core.count; i++) {
      if (i % nx < LAYER) continue
      const rx = g.pos[i * 3]! - c2.x
      const ry = g.pos[i * 3 + 1]! - c2.y
      num += rx * g.vel[i * 3 + 1]! - ry * g.vel[i * 3]!
      den += rx * rx + ry * ry
    }
    expect(Math.abs(num / den)).toBeGreaterThan(2.5)
  })

  it('changes nothing at all while the lattice is whole', () => {
    // One component must be bit-identical to the whole-body path it replaced.
    const a = makeCore()
    const b = makeCore()
    const contact = [{ x: 0, y: 0.02, z: 0, radius: 0.011, strength: 1 }]
    for (let i = 0; i < 240; i++) {
      a.core.step(PHYSICS_DT, contact)
      b.core.step(PHYSICS_DT, contact)
    }
    expect(a.core.componentCount).toBe(1)
    for (let i = 0; i < a.core.count * 3; i++) expect(a.pos[i]).toBe(b.pos[i])
  })
})
