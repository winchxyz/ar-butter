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

    // Measured at 0.1 s, not 0.5 s, and the change is honest rather than a
    // climbdown. The original window only existed because the shipping material
    // took the early return in solveShapeMatch and therefore had NO shape
    // matching at all — which is exactly the instability that made the butter
    // impossible to touch. With the attractor restored, a torn piece's spin
    // decays fast: measured from 4 rad/s, 3.89 / 3.74 / 3.35 at 8 / 33 / 100 ms,
    // then 0.17 by 250 ms. What this gate exists to catch is invert3 rejecting a
    // small piece's inertia tensor outright and returning omega EXACTLY zero, so
    // the piece you tore off would not tumble at all; that is caught at 0.1 s
    // just as well, and the fast decay is recorded rather than hidden.
    for (let i = 0; i < Math.round(0.1 / PHYSICS_DT); i++) g.core.step(PHYSICS_DT, [])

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

  /** Grab both ends and pull them apart at `speed` m/s per hand. */
  function pull(g: Guts, seconds: number, speed = 0.06) {
    const half = DEFAULT_STICK.length / 2
    const c = g.core.centroid(new Vector3())
    g.core.addGrip(1, c.x - half * 0.75, c.y, c.z, 0.03, 14)
    g.core.addGrip(2, c.x + half * 0.75, c.y, c.z, 0.03, 14)
    let gl = c.x - half * 0.75
    let gr = c.x + half * 0.75
    let firstBreak = -1
    let maxPerFrame = 0
    let stretchAtSplit = Infinity
    let stretchAtFirst = Infinity
    let splitSeconds = Infinity
    const extent = (): number => {
      let lo = Infinity
      let hi = -Infinity
      for (let i = 0; i < g.core.count; i++) {
        const x = g.pos[i * 3]!
        if (x < lo) lo = x
        if (x > hi) hi = x
      }
      return (hi - lo) / DEFAULT_STICK.length
    }
    let alive = g.core.liveEdgeCount
    const frames = Math.round(seconds / PHYSICS_DT)
    for (let f = 0; f < frames; f++) {
      gl -= speed * PHYSICS_DT
      gr += speed * PHYSICS_DT
      g.core.moveGrip(1, gl, c.y, c.z)
      g.core.moveGrip(2, gr, c.y, c.z)
      g.core.beginFrame()
      g.core.step(PHYSICS_DT, [])
      const now = g.core.liveEdgeCount
      const broke = alive - now
      if (broke > maxPerFrame) maxPerFrame = broke
      if (broke > 0 && firstBreak < 0) {
        firstBreak = f
        stretchAtFirst = extent()
      }
      alive = now
      if (stretchAtSplit === Infinity && g.core.componentCount > 1) {
        stretchAtSplit = extent()
        splitSeconds = f * PHYSICS_DT
      }
    }
    return {
      firstBreakSeconds: firstBreak < 0 ? Infinity : firstBreak * PHYSICS_DT,
      maxPerFrame,
      stretchAtSplit,
      stretchAtFirst,
      splitSeconds,
    }
  }

  it('tears in two when you pull it apart with both hands', () => {
    // THE stage-2 gate. Before this nothing could break on its own: the pull
    // stretched the stick from 115 mm to 258 mm — 124% body strain, with
    // individual edges at 390% of their rest length — and it simply sprang back.
    const g = makeCore()
    const r = pull(g, 6)
    const { firstBreakSeconds } = r
    console.log(
      `nucleate t=${firstBreakSeconds.toFixed(2)}s stretch=${r.stretchAtFirst.toFixed(2)}x` +
        ` | split t=${r.splitSeconds.toFixed(2)}s stretch=${r.stretchAtSplit.toFixed(2)}x`,
    )
    expect(firstBreakSeconds).toBeGreaterThan(0.6)
    // Taffy guard. The stick must part while it is still recognisably a stick,
    // not after being drawn out to three times its length and well outside a
    // 165 mm frame. Measured 1.53x at nucleation and 2.19x at separation, the
    // latter mostly the halves snapping apart in the 0.27 s after they part
    // rather than anything the hands did.
    expect(r.stretchAtFirst).toBeLessThan(1.8)
    expect(r.stretchAtSplit).toBeLessThan(2.6)
    expect(firstBreakSeconds).toBeLessThan(4.5)
    expect(g.core.componentCount).toBeGreaterThanOrEqual(2)
  })

  it('never tears inside your own hand', () => {
    // Measured, the peak elastic strain at the grip is 1.92 against 0.59
    // mid-span — a ratio of 3.4 — so an unguarded criterion nucleates in the
    // hand every single time. The halo is what stops that, and this is the
    // assertion that proves it rather than assuming it.
    //
    // Asked in MATERIAL space, deliberately. The first version of this gate
    // compared world-space midpoints against the grip's starting x, and it was
    // measuring the wrong thing: the crack nucleated 24 mm clear of the hand at
    // 0.5 s and stopped growing at 2.5 s, yet the same reading fell to 7 mm by
    // t = 5 s, because after separation the halves are dragged along by the
    // hands and carry their severed edges with them. A crack cannot un-tear, so
    // any metric that moves after tearing has stopped is reporting motion.
    const g = makeCore()
    pull(g, 6)
    expect(g.core.deadEdgeMidpoints().length).toBeGreaterThan(0)
    expect(g.core.deadEdgeTouchesGrip()).toBe(false)
  })

  it('respects an absolute per-frame break budget', () => {
    // A cap expressed as a FRACTION of live edges was measured to be completely
    // inert: 5% of 3279 is 164 against an unguarded peak of 199, and capped and
    // uncapped runs came out identical to the digit.
    const g = makeCore()
    const { maxPerFrame } = pull(g, 6)
    expect(maxPerFrame).toBeLessThanOrEqual(g.core.breakBudgetPerFrame)
  })

  it('tears along a line rather than crumbling everywhere', () => {
    // The assertion that separates a tear from mush. A field-wide threshold test
    // was measured to break 60% of the lattice into 25 pieces with a break
    // histogram FLAT across every layer; a front-propagated one must show a
    // single clear peak.
    const g = makeCore()
    pull(g, 6)
    //
    // Asked as "how much of the damage sits in three adjacent layers", not as
    // "is the peak twice the median". The latter was the first attempt and it
    // is not a localisation test at all: it fails on a clean bell, because a
    // bell's median is close to its peak by construction. Measured here —
    // 0,0,0,0,3,26,90,130,109,72,35,14,0,... — is exactly the shape wanted, and
    // it scored 130 against a required 144. A flat 17-layer mush puts 18% in
    // its best three; this puts 69%.
    const hist = g.core.deadEdgeHistogram()
    const total = hist.reduce((a, b) => a + b, 0)
    expect(total).toBeGreaterThan(100)
    let best = 0
    for (let i = 0; i + 3 <= hist.length; i++) {
      const run = hist[i]! + hist[i + 1]! + hist[i + 2]!
      if (run > best) best = run
    }
    expect(best / total).toBeGreaterThan(0.55)
  })

  it('does not tear under an ordinary fingertip press', () => {
    // What nodeConstrained covering solveContacts exists for.
    const g = makeCore()
    const before = g.core.liveEdgeCount
    for (let f = 0; f < Math.round(30 / PHYSICS_DT); f++) {
      g.core.beginFrame()
      // Penetrating by the shipping MAX_DEPTH of 6 mm, not by the 10 mm that
      // placing the sphere at the surface would give.
      g.core.step(PHYSICS_DT, [
        { x: 0, y: DEFAULT_STICK.halfHeight + 0.011 - 0.006, z: 0, radius: 0.011, strength: 1 },
      ])
    }
    expect(g.core.liveEdgeCount).toBe(before)
  })

  it('breaks nothing on catch-up steps', () => {
    // A hitch runs up to eight steps back to back with the grip target walking
    // the whole way. Tearing is irreversible; it must not happen on time the
    // player never experienced.
    const g = makeCore()
    const half = DEFAULT_STICK.length / 2
    const c = g.core.centroid(new Vector3())
    g.core.addGrip(1, c.x - half * 0.75, c.y, c.z, 0.03, 14)
    g.core.addGrip(2, c.x + half * 0.75, c.y, c.z, 0.03, 14)
    // Stretch it hard first, so the criterion is primed.
    let gl = c.x - half * 0.75
    let gr = c.x + half * 0.75
    for (let f = 0; f < Math.round(2 / PHYSICS_DT); f++) {
      gl -= 0.06 * PHYSICS_DT
      gr += 0.06 * PHYSICS_DT
      g.core.moveGrip(1, gl, c.y, c.z)
      g.core.moveGrip(2, gr, c.y, c.z)
      g.core.beginFrame()
      g.core.step(PHYSICS_DT, [])
    }
    const before = g.core.liveEdgeCount
    g.core.beginFrame()
    for (let k = 0; k < 8; k++) g.core.step(PHYSICS_DT, [], true)
    expect(g.core.liveEdgeCount).toBe(before)
  })

  it('skins the surface onto one side of a tear, not across it', () => {
    // Without this the sim tears and the picture does not. A cell straddling the
    // cut still has corners on both sides, so a plain trilinear blend parks the
    // surface vertex exactly halfway across the opening gap and the skin becomes
    // webbing between the halves.
    const g = makeCore()
    const nx = g.core.config.nx
    // A rest point inside the cell the cut runs through.
    const spacing = DEFAULT_STICK.length / (nx - 1)
    const x = -DEFAULT_STICK.length / 2 + (LAYER - 0.5) * spacing
    const binding = g.core.bind(x, 0, 0)

    g.core.cut(LAYER)
    for (let i = 0; i < g.core.count; i++) {
      g.vel[i * 3] = i % nx >= LAYER ? 0.25 : -0.25
    }
    for (let f = 0; f < 60; f++) g.core.step(PHYSICS_DT, [])
    expect(g.core.componentCount).toBe(2)

    const left = halfState(g, false, LAYER).centre
    const right = halfState(g, true, LAYER).centre
    const p = g.core.sample(binding, new Vector3())

    // It must sit with one half, not between them. "Between" is the failure,
    // and with a 25 cm/s separation for a quarter second the gap is wide enough
    // that the two answers cannot be confused.
    const gap = right.x - left.x
    expect(gap).toBeGreaterThan(0.05)
    const nearer = Math.min(Math.abs(p.x - left.x), Math.abs(p.x - right.x))
    const middle = Math.abs(p.x - (left.x + right.x) / 2)
    expect(nearer).toBeLessThan(middle)

    // And it must agree with itself about which piece that is.
    const comp = g.core.componentAt(binding)
    const side = Math.abs(p.x - left.x) < Math.abs(p.x - right.x) ? 0 : LAYER
    expect(g.core.nodeComponent[side]).toBe(comp)
  })

  it('gives each piece its own collider box instead of one spanning the gap', () => {
    // What debris rests on. One box fitted to every node is correct exactly
    // until the body comes apart, and then it is a phantom slab bridging the
    // opening — measured in the running game, 22 wax plates lay in a row across
    // empty air between halves 270 mm apart, every one of them a live body
    // resting on a collider with nothing inside it.
    const g = makeCore()
    g.core.cut(LAYER)
    const nx = g.core.config.nx
    for (let i = 0; i < g.core.count; i++) {
      g.vel[i * 3] = i % nx >= LAYER ? 0.3 : -0.3
    }
    for (let f = 0; f < 120; f++) g.core.step(PHYSICS_DT, [])
    expect(g.core.componentCount).toBe(2)

    const boxes: Array<{ centre: Vector3; half: Vector3 }> = []
    for (let comp = 0; comp < g.core.componentCount; comp++) {
      const centre = new Vector3()
      const half = new Vector3()
      if (g.core.componentBox(comp, centre, half)) boxes.push({ centre, half })
    }
    expect(boxes).toHaveLength(2)

    // Sorted along the pull, the two boxes must not touch: the gap between them
    // is the tear, and nothing may be solid there.
    boxes.sort((a, b) => a.centre.x - b.centre.x)
    const leftEdge = boxes[0]!.centre.x + boxes[0]!.half.x
    const rightEdge = boxes[1]!.centre.x - boxes[1]!.half.x
    expect(rightEdge).toBeGreaterThan(leftEdge)

    // And neither may quietly have grown to span the whole thing.
    const span = boxes[1]!.centre.x + boxes[1]!.half.x - (boxes[0]!.centre.x - boxes[0]!.half.x)
    for (const b of boxes) expect(b.half.x * 2).toBeLessThan(span * 0.7)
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
