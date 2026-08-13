import { Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { BUTTER_PLASTIC, BUTTER_SQUISHY, HARD_WAX } from '../materials/presets'
import { CoreLattice, DEFAULT_CORE, FLOATING_CORE, PHYSICS_DT } from './core'
import { Shell } from './shell'
import { ShellSim } from './shellSim'
import { DEFAULT_STICK } from './stickGeometry'
import { lcg } from './rng'

/**
 * Two complaints from an hour on a real camera, turned into numbers.
 *
 *   "масло рвётся только на 2 куска"   — it only ever tears into two
 *   "не могу нормально двигать"        — I cannot move it properly
 *
 * Both were mechanisms, not impressions. `hasFront` was a single boolean for the
 * whole object, so nucleation happened once in its lifetime and a half could
 * never be halved; and the grip bound 12 of 425 nodes and dragged the body by
 * its middle, so a requested lift arrived at less than half size.
 */

const TRACE = !!process.env.BUTTER_TRACE

/**
 * The shipping pick-up rig, on the bounds the player actually plays in.
 *
 * `main.ts:463` opens the walls to 320 mm and removes the floor in room mode.
 * The studio ceiling is 50 mm against an 18.5 mm half-height, so a 60 mm request
 * spends most of its travel clamped by `reachYMax` — that measures the wall, not
 * the grip. The floor stays, because the object needs a defined rest pose to be
 * lifted FROM; only the ceiling is confounding.
 */
function liftRig(ceiling = 0.32) {
  const core = new CoreLattice(DEFAULT_STICK, BUTTER_SQUISHY, DEFAULT_CORE)
  core.setBounds(DEFAULT_CORE.trayY, 0.32, ceiling)
  for (let i = 0; i < Math.round(2 / PHYSICS_DT); i++) core.step(PHYSICS_DT, [])
  return core
}

/**
 * Millimetres of centroid rise for a requested lift of `mm`, ramped over 3 s.
 *
 * Measured at the END OF THE RAMP, which is what the hand is doing while it
 * moves. `held` is the same body 2 s later with the target stationary, which
 * separates lag that catches up from sag that never does.
 */
function deliveredLift(mm: number, up = true, ceiling = 0.32): { moving: number; held: number } {
  const core = liftRig(ceiling)
  const c = core.centroid(new Vector3())
  const axis = up ? 1 : 0
  const start = up ? c.y : c.x
  // The ordinary pick-up's own numbers: 22 mm reach, 12x body weight.
  if (!core.addGrip(0, c.x, c.y, c.z, 0.022, 12)) throw new Error('grip found nothing')
  const n = Math.round(3 / PHYSICS_DT)
  const read = () => (core.centroid(new Vector3()).getComponent(axis) - start) * 1000
  for (let i = 0; i < n; i++) {
    const t = (mm / 1000) * ((i + 1) / n)
    core.moveGrip(0, up ? c.x : c.x + t, up ? c.y + t : c.y, c.z)
    core.step(PHYSICS_DT, [])
  }
  const moving = read()
  for (let i = 0; i < Math.round(2 / PHYSICS_DT); i++) core.step(PHYSICS_DT, [])
  return { moving, held: read() }
}

/**
 * Centre, long axis and half-length of one piece.
 *
 * Along the piece's OWN axis, not world x. A torn half tumbles — there is a gate
 * in `tear.test.ts` that insists it does — so by the time a hand reaches for one
 * it is not lying along x any more, and grips placed at centre.x ± arm land in
 * its middle or miss it entirely. Two sweeps for the diameter: furthest node
 * from the centroid, then furthest node from that one.
 */
function pieceAxis(core: CoreLattice, comp: number) {
  const raw = core as unknown as { pos: Float32Array }
  const at = (i: number) =>
    new Vector3(raw.pos[i * 3]!, raw.pos[i * 3 + 1]!, raw.pos[i * 3 + 2]!)
  const centre = new Vector3()
  const members: number[] = []
  for (let i = 0; i < core.count; i++) {
    if (core.nodeComponent[i] !== comp) continue
    members.push(i)
    centre.add(at(i))
  }
  centre.multiplyScalar(1 / members.length)

  // Principal axis by power iteration on the covariance matrix. The obvious
  // cheap alternative — furthest node from the centroid, then furthest from
  // that — returns the DIAGONAL of a box, because the two most distant nodes of
  // a 115x37x30 stick are opposite corners 124 mm apart. Grips placed along the
  // diagonal pull the stick cornerwise and it stops tearing: measured, the first
  // tear went from splitting at 1.7 s to not splitting inside six seconds.
  const cov = [0, 0, 0, 0, 0, 0, 0, 0, 0]
  for (const i of members) {
    const p = at(i).sub(centre)
    const v = [p.x, p.y, p.z]
    for (let r = 0; r < 3; r++) for (let s = 0; s < 3; s++) cov[r * 3 + s]! += v[r]! * v[s]!
  }
  const axis = new Vector3(1, 0.001, 0.001).normalize()
  for (let it = 0; it < 64; it++) {
    const nx = cov[0]! * axis.x + cov[1]! * axis.y + cov[2]! * axis.z
    const ny = cov[3]! * axis.x + cov[4]! * axis.y + cov[5]! * axis.z
    const nz = cov[6]! * axis.x + cov[7]! * axis.y + cov[8]! * axis.z
    axis.set(nx, ny, nz).normalize()
  }
  // Extent along that axis, which is the span a hand would grab across.
  let lo = Infinity
  let hi = -Infinity
  for (const i of members) {
    const t = at(i).sub(centre).dot(axis)
    if (t < lo) lo = t
    if (t > hi) hi = t
  }
  return { centre, axis, length: hi - lo, nodes: members.length }
}

/** The biggest piece, which is the one a player would reach for next. */
function largestComponent(core: CoreLattice): number {
  const size = new Map<number, number>()
  for (let i = 0; i < core.count; i++) {
    const k = core.nodeComponent[i]!
    size.set(k, (size.get(k) ?? 0) + 1)
  }
  let best = 0
  let bestN = -1
  for (const [k, n] of size) {
    if (n > bestN) {
      bestN = n
      best = k
    }
  }
  return best
}

/**
 * Grab a piece by its two ends and pull, exactly as `pull()` in `tear.test.ts`
 * does — grips at 0.75 of the half-span, 60 mm/s per hand — and stop when it
 * comes apart. Returns the seconds it took, or Infinity.
 */
function pullApart(core: CoreLattice, comp: number, seconds: number, speed = 0.06): number {
  const { centre, axis, length } = pieceAxis(core, comp)
  const arm = (length / 2) * 0.75
  const before = core.componentCount
  const left = centre.clone().addScaledVector(axis, -arm)
  const right = centre.clone().addScaledVector(axis, arm)
  if (!core.addGrip(1, left.x, left.y, left.z, 0.03, 14)) return Infinity
  if (!core.addGrip(2, right.x, right.y, right.z, 0.03, 14)) {
    core.releaseGrip(1)
    return Infinity
  }
  let split = Infinity
  const frames = Math.round(seconds / PHYSICS_DT)
  for (let f = 0; f < frames; f++) {
    // Let go the moment it parts, which is what `__butter.tearTest` does and
    // what a hand does. Keeping hold drags the new pieces around for whatever
    // is left of the six seconds, and since a freshly separated piece is
    // eligible to crack again, that measures the drag rather than the tear.
    if (core.componentCount > before) {
      split = f * PHYSICS_DT
      break
    }
    left.addScaledVector(axis, -speed * PHYSICS_DT)
    right.addScaledVector(axis, speed * PHYSICS_DT)
    core.moveGrip(1, left.x, left.y, left.z)
    core.moveGrip(2, right.x, right.y, right.z)
    core.beginFrame()
    core.step(PHYSICS_DT, [])
    if (TRACE && f % 120 === 0) {
      const now = pieceAxis(core, comp)
      console.log(
        `  t=${(f * PHYSICS_DT).toFixed(1)} pieces=${core.componentCount}` +
          ` live=${core.liveEdgeCount} span=${(now.length * 1000).toFixed(0)}mm` +
          ` hands=${(right.distanceTo(left) * 1000).toFixed(0)}mm`,
      )
    }
  }
  core.releaseGrip(1)
  core.releaseGrip(2)
  return split
}

/** Tear the stick, then tear one of the halves. Returns the piece count after each. */
function tearThenTearAHalf(): { afterFirst: number; afterSecond: number; secondSplitS: number } {
  // BUTTER_PLASTIC and FLOATING_CORE, the same pair the twelve tear gates use.
  // Squishy does not part inside six seconds and gravity drags the halves out of
  // reach, so either substitution would measure the rig instead of the flag.
  const core = new CoreLattice(DEFAULT_STICK, BUTTER_PLASTIC, FLOATING_CORE)
  pullApart(core, largestComponent(core), 6)
  const afterFirst = core.componentCount
  // Let the halves stop coasting before reaching for one. Rigid drag is 1.6/s,
  // so this is the piece settling, not the tear healing — a tear cannot heal.
  for (let i = 0; i < Math.round(1.5 / PHYSICS_DT); i++) core.step(PHYSICS_DT, [])
  const secondSplitS = pullApart(core, largestComponent(core), 6)
  return { afterFirst, afterSecond: core.componentCount, secondSplitS }
}

/**
 * The ordinary pick-up from `shellSim.test.ts`, reported as bonds and plates.
 *
 * This is the price the shell pays for being carried, and the number that must
 * not rise: a correctly-pathed pick-up opens 9-12 of 444 and drops nothing.
 */
function ordinaryCarry(): { open: number; fallen: number; lift: number } {
  const shell = new Shell({
    shape: DEFAULT_STICK,
    coating: HARD_WAX,
    shardCount: 150,
    random: lcg(4242),
  })
  const core = new CoreLattice(DEFAULT_STICK, BUTTER_SQUISHY, DEFAULT_CORE)
  const sim = new ShellSim(shell, DEFAULT_STICK, HARD_WAX, core)
  sim.settle()

  const c = core.centroid(new Vector3())
  const y0 = c.y
  core.addGrip(0, c.x, c.y, c.z, 0.022, 12)
  let gx = c.x
  let gy = c.y
  let lift = 0
  const leg = (dx: number, dy: number, secs: number) => {
    const n = Math.round(secs / PHYSICS_DT)
    const x0 = gx
    const yStart = gy
    for (let i = 0; i < n; i++) {
      const t = (i + 1) / n
      gx = x0 + dx * t
      gy = yStart + dy * t
      core.moveGrip(0, gx, gy, c.z)
      core.step(PHYSICS_DT, [])
      sim.step(PHYSICS_DT)
    }
    lift = (core.centroid(new Vector3()).y - y0) * 1000
  }
  leg(0, 0.02, 3)
  const atTop = lift
  leg(0.012, 0, 1.5)
  leg(0, -0.02, 3)
  core.releaseGrip(0)
  for (let i = 0; i < Math.round(2 / PHYSICS_DT); i++) {
    core.step(PHYSICS_DT, [])
    sim.step(PHYSICS_DT)
  }
  return { open: sim.openBondCount, fallen: sim.fallenCount, lift: atTop }
}

describe('the hand moves the body', () => {
  it('delivers most of the lift the hand asks for', () => {
    const a = deliveredLift(20)
    const mid = deliveredLift(40)
    const b = deliveredLift(60)
    const side = deliveredLift(20, false)
    // Three points, because two cannot tell a lag from a sag and the difference
    // decides the fix. A proportional shortfall is the body arriving late; a
    // CONSTANT one is the body hanging a fixed distance below the hand forever,
    // and `held` staying equal to `moving` says it never catches up.
    for (const [mm, r] of [
      [20, a],
      [40, mid],
      [60, b],
    ] as const) {
      console.log(
        `lift ${mm}mm -> ${r.moving.toFixed(1)}mm moving, ${r.held.toFixed(1)}mm held,` +
          ` deficit ${(mm - r.moving).toFixed(1)}mm`,
      )
    }
    console.log(`carry 20mm sideways -> ${side.moving.toFixed(1)}mm`)

    // Same 20 mm lift under the STUDIO ceiling of 50 mm rather than the room's
    // 320 mm, to show what this measurement is and is not a function of. It is
    // taken in the lattice's own metres — this file imports nothing from
    // render3d — so no lens, distance or field of view enters it, and the frame
    // could double without moving a digit. The one thing that could reach it is
    // reachYMax = boundYTop - offMaxY, and the stick's top face sits ~18.5 mm
    // above the grip, so a 20 mm request needs a ceiling above ~38.5 mm and both
    // configurations clear it. 60 mm does not, which is why the rig raises it.
    const studio = deliveredLift(20, true, 0.05)
    console.log(`lift 20mm under the 50mm studio ceiling -> ${studio.moving.toFixed(1)}mm`)
    expect(studio.moving).toBeCloseTo(a.moving, 1)
    // A grip that binds 12 of 425 nodes drags the body by its middle: the held
    // material goes where the hand asks and the other 413 nodes follow through
    // the internal constraints, arriving late and short. Measured before the
    // whole-body grip: 20 mm delivered 9 mm.
    expect(a.moving).toBeGreaterThan(14)
    // The shortfall must not be a fixed toll either. 60 mm delivering the same
    // 9 mm would mean the hand's reach, not its speed, was the thing lost.
    expect(b.moving).toBeGreaterThan(42)

    // Sideways, which is the verb the owner actually used — "не могу нормально
    // двигать" is dragging it about, not lifting it. Measured with the carry
    // disabled: 10.7 mm of a requested 20, against 9.0 mm upward.
    //
    // This is NOT the gravity-free control it looks like, and it is worth saying
    // so: a sideways move drags the stick along the tray against a static
    // friction of 0.9, so it is short for its own reason rather than for the
    // spring's. What says the vertical 11 mm is a sag is the arithmetic — a
    // constant deficit at 20, 40 and 60 mm, no recovery after two seconds of
    // holding, and g/w^2 = 9.9 mm for the 5 Hz spring. What this line adds is
    // that the same fix carries a piece across a surface as well as off one.
    expect(side.moving).toBeGreaterThan(18)
  })

  it('can still carry a piece once the stick has been torn', () => {
    // The other half of "в кадре оно постоянно к чему-то привязано". addGrip
    // froze each grip's wall-reach against the extent of every node in the
    // LATTICE, and the clamp is applied to the request in advanceGrips, so once
    // the stick was in two the far end of the piece NOT in the hand decided how
    // far the piece in the hand could go. Measured before the fix, on a half
    // whose partner had drifted ~150 mm away: a 0.4 mm window. The hand moved
    // and the butter did not.
    const core = new CoreLattice(DEFAULT_STICK, BUTTER_PLASTIC, FLOATING_CORE)
    pullApart(core, largestComponent(core), 6)
    expect(core.componentCount).toBeGreaterThanOrEqual(2)
    for (let i = 0; i < Math.round(1.5 / PHYSICS_DT); i++) core.step(PHYSICS_DT, [])

    const comp = largestComponent(core)
    const { centre } = pieceAxis(core, comp)
    expect(core.addGrip(7, centre.x, centre.y, centre.z, 0.03, 12)).toBe(true)
    const g = (core as unknown as { grips: Map<number, Record<string, number>> }).grips.get(7)!
    const windowMm = (Number(g.reachXMax) - Number(g.reachXMin)) * 1000

    // Asserted as the IDENTITY it is, not as a millimetre threshold, because a
    // millimetre threshold here would be pinned to today's playfield and the
    // playfield is about to move. Substituting the definitions,
    //   reachXMax - reachXMin = (boundX - offMaxX) - (-boundX - offMinX)
    //                         = 2*boundX - (offMaxX - offMinX)
    // and offMaxX - offMinX is just the x-extent of whatever the loop ran over.
    // So the window is 2*boundX minus the extent of the material it measured,
    // and the whole bug was that it measured the wrong material: over the whole
    // lattice, with the other half ~150 mm away, the subtracted extent was both
    // halves at once and the window collapsed to 0.4 mm. Over the piece in the
    // hand it is the piece. This holds at any boundX and any camera.
    const raw = core as unknown as { pos: Float32Array }
    let lo = Infinity
    let hi = -Infinity
    for (let i = 0; i < core.count; i++) {
      if (core.nodeComponent[i] !== comp) continue
      const x = raw.pos[i * 3]!
      if (x < lo) lo = x
      if (x > hi) hi = x
    }
    const predicted = (2 * core.config.boundX - (hi - lo)) * 1000
    console.log(
      `reach window on a torn half: ${windowMm.toFixed(1)}mm,` +
        ` 2*boundX - pieceExtent = ${predicted.toFixed(1)}mm`,
    )
    expect(windowMm).toBeCloseTo(predicted, 6)
    // And it must be a usable window rather than a sliver, stated as a fraction
    // of the playfield so it survives the frame widening: the piece is a stick
    // fragment, so most of the playfield should remain.
    expect(windowMm / (2 * core.config.boundX * 1000)).toBeGreaterThan(0.5)
  })

  it('costs the coating no more than an ordinary pick-up already cost', () => {
    const { open, fallen, lift } = ordinaryCarry()
    console.log(`ordinary carry: ${open} bonds open, ${fallen} plates fallen, lift ${lift.toFixed(1)}mm`)
    // 9-12 of 444 is what a correctly-pathed pick-up costs, and this gate exists
    // to stop the lift being bought with the shell. A LARGER bound region was
    // measured to be the wrong way to buy it: uniform authority over 12 nodes
    // opened 12 bonds, a peaked kernel over 48 opened 15, a flat one 25.
    expect(open).toBeLessThan(15)
    expect(fallen).toBe(0)
  })
})

describe('a piece can be torn again', () => {
  it('halves a half instead of stopping at two', () => {
    const { afterFirst, afterSecond, secondSplitS } = tearThenTearAHalf()
    console.log(
      `pieces after first tear ${afterFirst}, after tearing a half ${afterSecond}` +
        ` (second split at ${secondSplitS === Infinity ? 'never' : secondSplitS.toFixed(2) + 's'})`,
    )
    expect(afterFirst).toBeGreaterThanOrEqual(2)
    // `hasFront` was one boolean for the whole object — "so nucleation only ever
    // happens once". Not once per piece, not once per crack: once, ever. The
    // second pull had no path to a candidate edge and the half stretched
    // indefinitely without breaking.
    expect(afterSecond).toBeGreaterThanOrEqual(3)
  })
})

describe('a grip cannot drag the object through the tray', () => {
  /**
   * The report was "масло падает сквозь стол", at the grab and only at the
   * grab, and the mechanism is an asymmetry rather than a threshold:
   * `addGrip` clamped the ceiling (`reachYMax`) and both walls
   * (`reachXMax/Min`) and had no floor limit at all, while `solveGrips` runs
   * AFTER `solveGround` in the substep. So the ground correction was made and
   * then overwritten by the grip on the same frame, every frame, for as long
   * as the hand asked for somewhere below the table.
   */
  it('stops at the tray however far below it the hand asks', () => {
    const core = new CoreLattice(DEFAULT_STICK, BUTTER_SQUISHY, {
      ...DEFAULT_CORE,
      gravity: 0,
    })
    for (let i = 0; i < 120; i++) core.step(PHYSICS_DT, [])

    const c = core.centroid(new Vector3())
    core.addGrip(1, c.x, c.y, c.z, 0.02, 12)

    // A metre below the table, which no hand can reach and every jumped
    // landmark can ask for.
    core.moveGrip(1, c.x, c.y - 1.0, c.z)
    for (let i = 0; i < 600; i++) core.step(PHYSICS_DT, [])

    let lowest = Infinity
    for (let i = 0; i < core.count; i++) {
      lowest = Math.min(lowest, core.pos[i * 3 + 1]!)
    }
    // Slack for the solver's own residual, not for sinking: half a millimetre
    // against the metre that was asked for.
    expect(lowest).toBeGreaterThan(DEFAULT_CORE.trayY - 0.0005)
  })
})
