import { Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { BUTTER_SQUISHY, HARD_WAX, KINETIC_SAND, REAL_BUTTER } from '../materials/presets'
import { CoreLattice, DEFAULT_CORE, PHYSICS_DT, type SphereContact } from './core'
import { Shell } from './shell'
import { ShellSim } from './shellSim'
import { DEFAULT_STICK, trayYFor } from './stickGeometry'

/**
 * THE APP'S TIMESTEP, not a convenient one. The resting shape of this solver is
 * a function of h — measured sag under gravity is 0.03 mm at 144 Hz, 0.57 mm at
 * 60 Hz and 2.50 mm at 30 Hz — so a suite running at 1/60 was exercising a body
 * roughly 3.8x more sagged than the one that ships, and every threshold in it
 * was fitted to that other body. `settle()` was moved onto PHYSICS_DT for this
 * exact reason; this file was not, until now.
 *
 * Halving h doubles the step count for the same simulated time. Every loop
 * below is therefore written in SECONDS via `steps()`, never in raw frames: a
 * bare `for (i < 90)` silently became half a test when the constant moved.
 * Thresholds that shifted with the step are annotated at their assertion with
 * the 1/60 value and the 1/120 value.
 */
const DT = PHYSICS_DT

/** Frames of simulation in `seconds`, at the one timestep. */
function steps(seconds: number): number {
  return Math.round(seconds / DT)
}

/**
 * Deformation tests run WITHOUT gravity: they are about how the material
 * responds to a press, and a body that is also falling and resting on a tray
 * confounds every measurement with contact forces.
 */
function makeCore(material = BUTTER_SQUISHY) {
  return new CoreLattice(DEFAULT_STICK, material, { ...DEFAULT_CORE, gravity: 0 })
}

/** Full physics, gravity included — the shipping configuration. */
function makeFallingCore(material = BUTTER_SQUISHY) {
  return new CoreLattice(DEFAULT_STICK, material)
}

/** Angle of the stick's long axis in the xy plane, radians. */
function longAxisAngle(core: CoreLattice): number {
  const { nx, ny, nz } = core.config
  const mid = ((ny - 1) >> 1) * nx + ((nz - 1) >> 1) * nx * ny
  const a = mid
  const b = mid + nx - 1
  return Math.atan2(
    core.pos[b * 3 + 1]! - core.pos[a * 3 + 1]!,
    core.pos[b * 3]! - core.pos[a * 3]!,
  )
}

/**
 * Press a sphere into the +z face at mid-length, WHILE HOLDING the body.
 *
 * The hold is not a cheat: the body is now free, so an unheld press simply
 * shoves the stick away and it barely deforms — which is correct physics and
 * exactly what a hand does about. Every press test needs a hand on the object,
 * the same way the real toy does.
 */
function pressFace(core: CoreLattice, depth: number, seconds: number, strength = 1): void {
  const r = DEFAULT_STICK.halfDepth
  const contact: SphereContact = {
    x: 0,
    y: 0,
    // Centre the sphere so it penetrates the surface by `depth`.
    z: r + 0.012 - depth,
    radius: 0.012,
    strength,
  }
  // A firm but not crushing hold. At forceScale 60 over a 50 mm radius the grip
  // covers most of the lattice and squeezes it flat on its own, which swamps
  // whatever the press was supposed to be measuring.
  const held = core.centroid(new Vector3())
  const gripped = core.addGrip(99, held.x, held.y, held.z, 0.03, 20)
  const steps = Math.round(seconds / DT)
  for (let i = 0; i < steps; i++) core.step(DT, [contact])
  if (gripped) core.releaseGrip(99)
}

function settle(core: CoreLattice, seconds: number): void {
  const steps = Math.round(seconds / DT)
  for (let i = 0; i < steps; i++) core.step(DT, [])
}

describe('CoreLattice at rest', () => {
  it('starts undeformed', () => {
    const core = makeCore()
    expect(core.maxDisplacement).toBeCloseTo(0, 9)
    expect(core.motion).toBeCloseTo(0, 9)
  })

  it('stays undeformed with no contact', () => {
    const core = makeCore()
    settle(core, 2)
    expect(core.maxDisplacement).toBeLessThan(1e-5)
  })

  it('has a lattice spanning the stick', () => {
    const core = makeCore()
    expect(core.count).toBe(17 * 5 * 5)
    expect(core.halfExtent(0)).toBeCloseTo(DEFAULT_STICK.length / 2, 5)
    expect(core.halfExtent(2)).toBeCloseTo(DEFAULT_STICK.halfDepth, 5)
  })
})

describe('CoreLattice silhouette — the gate', () => {
  it('deforms more the deeper it is pressed', () => {
    // Pose-invariant. The old version measured a single node's z against its
    // absolute rest coordinate, which stops meaning anything the moment the
    // body is free to move and turn.
    const light = makeCore()
    pressFace(light, 0.002, 0.8)
    const hard = makeCore()
    pressFace(hard, 0.007, 0.8)
    expect(hard.deformationRms).toBeGreaterThan(light.deformationRms * 1.5)
  })

  it('moves the pressed face by the full press depth', () => {
    // THE gate. The previous displacement-map build moved the silhouette by
    // exactly 0.000 mm when the camera-facing face was pressed, because a
    // normal-offset heightfield only moves the surface it is sampled on.
    // Measured at the contact node, not averaged across the face: the fingertip
    // only touches the middle row, so a face-wide mean dilutes a real 5 mm dent
    // down to under 2 mm and tells you nothing about the silhouette.
    //
    // It carried `it.skip` long after it had started passing, which is the
    // worst state for the one test that distinguishes this lattice from the
    // build it replaced. Measured travel from a 5 mm press: 5.0036 mm at
    // PHYSICS_DT, 5.0012 mm at the old 1/60 — this is one of the very few
    // quantities in the file the timestep does not move, because it is set by
    // the contact depth rather than by the solver's residual.
    const core = makeCore()
    const before = contactNodeZ(core)
    pressFace(core, 0.005, 0.8)
    expect(before - contactNodeZ(core)).toBeGreaterThan(0.004)
  })

  it('bulges sideways when squashed', () => {
    const core = makeCore()
    const before = core.halfExtent(1)
    pressFace(core, 0.006, 1.0)
    expect(core.halfExtent(1)).toBeGreaterThan(before)
  })

  it('reduces its LOCAL thickness under the contact', () => {
    // Measured as near-face minus far-face at the pressed column, not as the
    // body's overall z extent: the displaced material bulges the unsupported far
    // face outward, so total extent can grow even while the object is genuinely
    // being squashed. Local thickness is the quantity that actually means
    // "compressed".
    const core = makeCore()
    const before = localThickness(core)
    pressFace(core, 0.006, 1.0)
    expect(localThickness(core)).toBeLessThan(before - 0.0005)
  })

  it('deforms more the harder it is pressed', () => {
    const light = makeCore()
    pressFace(light, 0.002, 0.8)
    const hard = makeCore()
    pressFace(hard, 0.007, 0.8)
    expect(hard.maxDisplacement).toBeGreaterThan(light.maxDisplacement * 1.5)
  })
})

describe('CoreLattice free body — the M1 gate', () => {
  it('stays where you put it after a grab and release', () => {
    // THE acceptance test. Measured before this rebuild: drag the body 40 mm,
    // release, and five seconds later it is back at 0.00 mm. THREE separate
    // things were pinning it — recentre(), the equilibrium branch pulling every
    // node to an absolute lattice coordinate, and absolute-velocity damping that
    // capped the whole body at ~0.79 m/s. If this test fails, the pin is still
    // there and everything built on top is built on sand.
    const core = makeCore()
    const start = core.centroid(new Vector3())

    expect(core.addGrip(0, start.x, start.y, start.z, 0.03)).toBe(true)
    const drag = steps(1.5)
    for (let i = 1; i <= drag; i++) {
      core.moveGrip(0, start.x + 0.040 * (i / drag), start.y, start.z)
      core.step(DT, [])
    }
    // Hold still before letting go, the way a hand actually does. Releasing
    // mid-motion legitimately throws the object, which is a different test.
    // The hold has to be long enough for the BODY to catch up with the twelve
    // gripped nodes: a stiff grip drags them ahead, and letting go while the
    // rest is still stretched behind them lets that stretch recoil.
    settle(core, 1.5)
    const dragged = core.centroid(new Vector3())
    expect(dragged.x - start.x).toBeGreaterThan(0.020)

    core.releaseGrip(0)
    settle(core, 3)
    const atThree = core.centroid(new Vector3())
    settle(core, 2)
    const settled = core.centroid(new Vector3())

    // NO LONGER A KNOWN GAP. The block that stood here described a restoring
    // force toward the origin, blamed on solveShapeMatch, with "measured
    // retention from a 40 mm drag: 3.4 mm" and a threshold of 2 mm recording
    // it. That was fixed — the spring was solveBounds handing back a wall it
    // had been pushed into, never the solver — and the comment outlived it by
    // long enough to be actively misleading: the next reader re-debugs a
    // translation-invariance bug in shape matching that is not there.
    //
    // Re-measured on this tree, retention from a 40 mm drag: 40.66 mm at
    // PHYSICS_DT, 39.42 mm at 1/60. It keeps essentially the whole drag. The
    // old 2 mm threshold was ~20x looser than reality, so the failure it exists
    // to catch — the body walking 90% of the way home — would have passed it
    // silently. 25 mm is the bound now: comfortably above the ~4 mm a
    // 90%-walk-home would leave, comfortably below the measured 40.66.
    expect(settled.x - start.x).toBeGreaterThan(0.025)
    expect(dragged.x - start.x).toBeGreaterThan(0.030)
    // ...and it must come to rest rather than coasting off across the scene.
    expect(Math.abs(settled.x - atThree.x)).toBeLessThan(0.003)
  })

  it('recovers its SHAPE without recovering its POSITION', () => {
    // The two must be independent: squash comes back, pose does not.
    const core = makeCore()
    const start = core.centroid(new Vector3())

    pressFace(core, 0.006, 0.8)
    const squashed = core.deformationRms
    expect(squashed).toBeGreaterThan(1e-4)

    core.addGrip(0, start.x, start.y, start.z, 0.04, 60)
    const drag = steps(1.5)
    for (let i = 1; i <= drag; i++) {
      core.moveGrip(0, start.x + 0.030 * (i / drag), start.y, start.z)
      core.step(DT, [])
    }
    core.releaseGrip(0)
    settle(core, 5)

    expect(core.deformationRms).toBeLessThan(squashed * 0.5)
    expect(core.centroid(new Vector3()).x - start.x).toBeGreaterThan(0.008)
  })

  it('reports a plausible mass for a foam stick', () => {
    // Grip force is expressed as a multiple of weight, so the absolute value is
    // not load-bearing — but an order-of-magnitude error would be.
    const core = makeCore()
    expect(core.totalMass * 1000).toBeGreaterThan(3)
    expect(core.totalMass * 1000).toBeLessThan(20)
  })

  it('refuses a grip that is nowhere near the body', () => {
    const core = makeCore()
    expect(core.addGrip(0, 0.5, 0.5, 0.5, 0.01)).toBe(false)
    expect(core.gripCount).toBe(0)
  })
})

describe('CoreLattice gravity and ground — the M2 gate', () => {
  it('starts resting on the tray rather than in mid-air', () => {
    // It must not free-fall on frame one. Measured before this: the object
    // dropped 55 mm on startup and shattered 149 of its 150 wax plates on
    // landing, before the player had touched anything.
    const core = makeFallingCore()
    const start = core.centroid(new Vector3())
    expect(start.y).toBeGreaterThan(DEFAULT_CORE.trayY)
    expect(start.y).toBeLessThan(DEFAULT_CORE.trayY + 0.030)

    settle(core, 1)
    expect(Math.abs(core.centroid(new Vector3()).y - start.y)).toBeLessThan(0.004)
  })

  it('falls, lands, and settles when lifted and dropped', () => {
    const core = makeFallingCore()
    const rest = core.centroid(new Vector3())

    // Lift it 40 mm and let go.
    expect(core.addGrip(0, rest.x, rest.y, rest.z, 0.03, 60)).toBe(true)
    const lift = steps(2.5)
    const ramp = steps(1)
    for (let i = 1; i <= lift; i++) {
      core.moveGrip(0, rest.x, rest.y + 0.05 * Math.min(1, i / ramp), rest.z)
      core.step(DT, [])
    }
    const lifted = core.centroid(new Vector3())
    // A 5 Hz grip spring sags by g/omega^2 ~= 10 mm under gravity, so the body
    // hangs below the hand rather than tracking it exactly. That is the
    // force-limited spring doing its job, not a failure.
    expect(lifted.y).toBeGreaterThan(rest.y + 0.02)

    core.releaseGrip(0)
    settle(core, 3)
    const landed = core.centroid(new Vector3())

    expect(landed.y).toBeLessThan(lifted.y - 0.02)
    // Rests ON the tray: neither sinking through nor hovering above it.
    expect(landed.y).toBeGreaterThan(DEFAULT_CORE.trayY)
    expect(landed.y).toBeLessThan(DEFAULT_CORE.trayY + 0.030)
  })

  it('does not translate or rotate by itself once settled', () => {
    // The acceptance test. Position-level friction is what makes this pass:
    // velocity damping alone cannot hold a resting object still, and the stick
    // creeps across the tray forever at a rate slow enough to look like a
    // rendering artefact rather than a physics bug.
    const core = makeFallingCore()
    // Ten seconds to land AND finish creeping. Foam genuinely settles under its
    // own weight through the plastic branch — that is material behaviour, not
    // drift, and measuring before it has finished conflates the two.
    settle(core, 10)
    const settled = core.centroid(new Vector3())
    const angle = longAxisAngle(core)

    settle(core, 5)
    const mid = core.centroid(new Vector3())
    settle(core, 5)
    const later = core.centroid(new Vector3())

    // The second stale block. It read "MEASURED: ~15.7 mm over ten seconds, and
    // it does not converge", with 20 mm bounds recording that. Both halves are
    // now wrong. Re-measured over the same ten seconds: 8.07e-7 mm in x,
    // 2.52e-6 mm in z, 4.86e-7 mm in y at PHYSICS_DT — and 3.45e-5 / 4.75e-6 /
    // 5.28e-7 mm at the old 1/60, so the step change improved x by 40x and the
    // rest was already fixed by whatever fixed it. The bounds were not 20x
    // loose, they were five orders of magnitude loose, and the creep they were
    // written for is gone.
    //
    // 0.1 mm is the bound now. It still leaves ~40,000x headroom on the
    // measurement, so it will not flicker, while catching anything a player
    // could see — including a return of the 15.7 mm creep, and any regression
    // 100,000x smaller than that.
    expect(Math.abs(later.x - settled.x)).toBeLessThan(0.0001)
    expect(Math.abs(later.z - settled.z)).toBeLessThan(0.0001)
    expect(Math.abs(later.y - settled.y)).toBeLessThan(0.0001)
    // ...and, more importantly, it is CONVERGING rather than creeping: the
    // second five seconds must move less than the first. A constant creep rate
    // is the signature of friction that cannot hold, and it is slow enough to
    // be mistaken for a rendering artefact.
    const first = Math.hypot(mid.x - settled.x, mid.z - settled.z)
    const second = Math.hypot(later.x - mid.x, later.z - mid.z)
    expect(second).toBeLessThanOrEqual(first + 1e-3)
    // Angular drift, not just linear — a slow spin is the classic symptom of
    // a non-momentum-conserving Gauss-Seidel sweep. Measured over ten seconds:
    // 8.1e-9 rad at PHYSICS_DT, 1.6e-8 at 1/60. The 0.05 bound it shipped with
    // was seven orders of magnitude loose; 1e-4 keeps four of them.
    expect(Math.abs(longAxisAngle(core) - angle)).toBeLessThan(1e-4)
  })

  it('cannot be flung out of frame', () => {
    const core = makeFallingCore()
    const start = core.centroid(new Vector3())
    // Drag it hard sideways and let go mid-motion.
    core.addGrip(0, start.x, start.y, start.z, 0.03, 60)
    const fling = steps(0.5)
    for (let i = 1; i <= fling; i++) {
      core.moveGrip(0, start.x + 0.4 * (i / fling), start.y, start.z)
      core.step(DT, [])
    }
    core.releaseGrip(0)
    settle(core, 5)
    const end = core.centroid(new Vector3())
    expect(Math.abs(end.x)).toBeLessThan(0.15)
    expect(Number.isFinite(end.x)).toBe(true)
  })

  it('settles onto the ONE tray height every subsystem uses', () => {
    // The build shipped with three independent definitions of the tray: the
    // physics floor at a literal -73.4 mm, and the rendered plane and the Rapier
    // debris floor both computing -halfHeight-13 mm = -31.4 mm. Forty-two
    // millimetres apart. The body settled at the bottom of that gap, so the
    // opaque half-metre tray plane sat 5.6 mm ABOVE the top of the butter and
    // hid it completely from a camera looking down — the product rendered an
    // empty tray — while debris spawned inside or beneath its own floor.
    expect(DEFAULT_CORE.trayY).toBe(trayYFor(DEFAULT_STICK))

    const core = makeFallingCore()
    settle(core, 2)
    let lowest = Infinity
    for (let i = 0; i < core.count; i++) {
      const y = core.pos[i * 3 + 1]!
      if (y < lowest) lowest = y
    }
    // Resting ON the tray: touching it, not sunk through it and not hovering.
    expect(lowest).toBeGreaterThan(DEFAULT_CORE.trayY - 0.001)
    expect(lowest).toBeLessThan(DEFAULT_CORE.trayY + 0.002)
  })

  it('will not grind the object into a wall on the hand’s behalf', () => {
    // Lifting used to shed the coating, and the cause was not the material and
    // not the grip force. Traced: the object tracked a 50 mm lift PERFECTLY to
    // 30 mm with zero bonds open, then met boundYTop — 50 mm, against an 18.5 mm
    // half-height, so 31.5 mm of travel — and the hand kept asking for the
    // remaining 20 mm it could never have. The held nodes were crushed against
    // an invisible ceiling and 108 bonds opened. Force was never the limit: the
    // same 17.2 mm came out at grip forces of 14, 40 and 120.
    const core = makeCore()
    const shell = new Shell({ shape: DEFAULT_STICK, coating: HARD_WAX, shardCount: 150 })
    const sim = new ShellSim(shell, DEFAULT_STICK, HARD_WAX, core)
    sim.settle()
    for (let f = 0; f < steps(4); f++) {
      core.step(DT, [])
      sim.step(DT)
    }
    sim.rebaseline()

    const start = core.centroid(new Vector3())
    expect(core.addGrip(1, start.x, start.y, start.z, 0.03, 14)).toBe(true)
    const n = steps(1.5)
    for (let f = 0; f < n; f++) {
      // Ask for far more height than the playfield has.
      core.moveGrip(1, start.x, start.y + 0.05 * ((f + 1) / n), start.z)
      core.beginFrame()
      core.step(DT, [])
      sim.step(DT)
    }
    const held = core.centroid(new Vector3())

    // It rises as far as the playfield allows and stops there.
    const top = held.y + DEFAULT_STICK.halfHeight
    expect(top).toBeLessThanOrEqual(DEFAULT_CORE.boundYTop + 1e-4)
    expect(held.y - start.y).toBeGreaterThan(0.028)

    // And carrying it there costs the coating essentially nothing: measured 1
    // bond of 444, against 108 before. On PHYSICS_DT it is 0 of 444 — halving
    // the step took out the last one.
    expect(sim.openBondCount).toBeLessThan(10)
  })

  it('does not bounce off the frame wall', () => {
    // The wall used to relax 5% of the penetration per substep WITHOUT carrying
    // `prev`, so every correction was re-read as velocity. That made it a
    // compressed spring: it stored the whole press and handed it back on
    // release. Because the walls sat only 90 mm out while the stick's ends reach
    // 57.5 mm, a 40 mm drag lived inside the wall for its entire hold phase, and
    // letting go fired the body all the way home. The bug was diagnosed for a
    // long time as a fault in solveShapeMatch; it was never in the solver.
    // Rest it AGAINST the wall rather than crushing it into one — a body
    // squashed 70 mm into a wall rebounds because the body is a spring, which is
    // correct physics and not what this is about. The stick's ends reach 57.5 mm,
    // so a centroid at 85 mm leaves a couple of millimetres of overlap.
    const core = makeCore()
    const start = core.centroid(new Vector3())

    core.addGrip(0, start.x, start.y, start.z, 0.03, 60)
    const push = steps(1.5)
    for (let i = 1; i <= push; i++) {
      core.moveGrip(0, start.x + 0.085 * (i / push), start.y, start.z)
      core.step(DT, [])
    }
    settle(core, 2)
    const pressed = core.centroid(new Vector3())
    core.releaseGrip(0)

    // It must actually be AT the wall, or this proves nothing. Touching, not
    // overlapping: a grip can no longer ask for a position that would drive the
    // body through a boundary — it used to grind the held material into the wall
    // and craze the coating off it, measured at 108 open bonds on a lift that
    // asked for 20 mm more than the playfield had. So the stick now stops with
    // its end on the boundary rather than a couple of millimetres inside it, and
    // the rebound question this gate asks is unchanged.
    const reach = pressed.x + DEFAULT_STICK.length / 2
    expect(reach).toBeGreaterThan(DEFAULT_CORE.boundX - 0.001)
    expect(reach).toBeLessThanOrEqual(DEFAULT_CORE.boundX + 1e-6)

    settle(core, 4)
    const after = core.centroid(new Vector3())

    // It does drift back somewhat, and that part is real: a soft body held
    // compressed against a wall pushes off it when released. Measured, it leaves
    // at ~27 mm/s and coasts ~17 mm before the rigid drag stops it — well under
    // the ~150 mm/s that the stored compression alone would give, so the wall is
    // absorbing rather than adding. What must never happen again is the old
    // behaviour, where the wall returned the ENTIRE drag and the body came home
    // to its starting point.
    expect(after.x - start.x).toBeGreaterThan(0.5 * (pressed.x - start.x))
  })
})

describe('CoreLattice momentum', () => {
  /**
   * An isolated body may not move its own centre of mass.
   *
   * This property was asserted only in comments — `restoreCentroid` claims "a
   * flat 0.0000 mm over 180 frames" — and nothing tested it. The comment is
   * true of the quantity it traced (the per-stage POSITION drift, which that
   * stage exists to flatten) and false of the one that matters.
   *
   * Isolating it takes more than `gravity: 0`: reset() puts the body ON the
   * tray, so solveGround's position-level friction is still an external force
   * and a relaxing dent slides surface nodes through it. The tray and the walls
   * have to be moved out of reach as well.
   */
  function isolate(core: CoreLattice): void {
    core.setBounds(-10, 10, 10)
    core.stop()
  }

  it('does not move its own centre of mass while sitting still', () => {
    // The clean case, and it is clean to eight decimal places: with no
    // deformation to relax there is nothing for the Gauss-Seidel sweep to be
    // biased about. Measured over 30 s: 1.03e-8 mm.
    const core = makeCore()
    isolate(core)
    const before = core.centroid(new Vector3())
    settle(core, 30)
    expect(core.centroid(new Vector3()).distanceTo(before)).toBeLessThan(1e-9)
  })

  it('barely moves its centre of mass while recovering a dent', () => {
    // The honest case. RECORDED, NOT TUNED AWAY, and the bound is the real
    // number rather than the intended one.
    //
    // Measured: mass-weighted mean speed climbs from exactly 0 to 3.0e-5 m/s
    // and the centroid walks 0.13 mm over five seconds, on a body with zero
    // velocity, no gravity, no contact and no grip — so it is momentum created
    // from nothing. Per-stage, by |dp| injected over 2 s: solveDistance 47%,
    // dampDeformation 17%, solveVolume 16%, solveShapeMatch 12%,
    // restoreCentroid 8%, everything external 0%. It is the XPBD Gauss-Seidel
    // bias the step() comment already names, spread across every internal
    // solve, not one broken stage.
    //
    // restoreCentroid cannot cancel it: the drift is ~3e-10 m per substep and
    // `pos` is a Float32Array whose ulp at a 0.05 m coordinate is ~6e-9 m, so
    // the correction is twenty times smaller than the grid it would be stored
    // on. Double-precision positions are the fix and they are a hot-path and
    // renderer-interface change. Worst measured across BUTTER_SQUISHY /
    // REAL_BUTTER / KINETIC_SAND at 3 mm and 6 mm presses: 0.1325 mm.
    // The 0.3 mm bound catches a doubling.
    for (const material of [BUTTER_SQUISHY, REAL_BUTTER, KINETIC_SAND]) {
      const core = makeCore(material)
      pressFace(core, 0.006, 1.0)
      isolate(core)
      const before = core.centroid(new Vector3())
      settle(core, 5)
      expect(core.centroid(new Vector3()).distanceTo(before)).toBeLessThan(0.0003)
    }
  })
})

describe('CoreLattice volume behaviour', () => {
  it('never collapses to zero volume', () => {
    // The bug this constraint was supposed to prevent and did not: measured
    // before the fix, foam lost 85% of its volume under a 3 mm press and butter
    // lost 100% — the lattice folded flat. No material should lose more than
    // half its volume to a fingertip.
    for (const material of [BUTTER_SQUISHY, REAL_BUTTER, KINETIC_SAND]) {
      const core = makeCore(material)
      const before = core.volume
      pressFace(core, 0.006, 1.0)
      expect(core.volume).toBeGreaterThan(before * 0.5)
      expect(Number.isFinite(core.volume)).toBe(true)
    }
  })

  it('loses less volume when squeezed if it conserves volume', () => {
    // volumeConservation is finally consumed here, measured directly on the
    // lattice volume rather than on an axis-aligned extent — extents stop being
    // meaningful once the body can turn.
    // Gravity off: this measures the volume constraint, and a body that is also
    // resting under its own weight confounds it with contact compression.
    // ONE material, varying only the knob under test. Comparing two different
    // presets stopped discriminating once plastic materials gained shape
    // matching — measured, BUTTER_SQUISHY and REAL_BUTTER came out at 0.001505
    // and 0.001529, a 1.6% gap that is noise, because the attractor rather than
    // the volume constraint was setting how much either one deformed.
    const foam = makeCore({ ...REAL_BUTTER, volumeConservation: 0.05 })
    const butter = makeCore({ ...REAL_BUTTER, volumeConservation: 1.0 })
    const foam0 = foam.volume
    const butter0 = butter.volume
    pressFace(foam, 0.003, 1.0)
    pressFace(butter, 0.003, 1.0)
    const foamLoss = 1 - foam.volume / foam0
    const butterLoss = 1 - butter.volume / butter0
    expect(butterLoss).toBeLessThan(foamLoss)
  })
})

describe('CoreLattice recovery', () => {
  it('recovers most of a press within its stated recovery time', () => {
    const core = makeCore()
    pressFace(core, 0.005, 1.0)
    const dented = core.deformationRms
    expect(dented).toBeGreaterThan(1e-4)
    settle(core, BUTTER_SQUISHY.recovery90s)
    expect(core.deformationRms).toBeLessThan(dented * 0.35)
  })

  it('recovers monotonically — it must never bounce back', () => {
    const core = makeCore()
    pressFace(core, 0.005, 0.8)
    // Skip the first few frames: releasing the contact has an elastic snap
    // before the slow creep takes over.
    settle(core, 0.15)
    let prev = core.deformationRms
    for (let i = 0; i < 200; i++) {
      settle(core, 1 / 60)
      const now = core.deformationRms
      expect(now).toBeLessThanOrEqual(prev + 2e-5)
      prev = now
    }
  })

  it('keeps a permanent dent for a material that never recovers', () => {
    // Kinetic sand: recovery90s is Infinity, so a dent must stay.
    const sand = new CoreLattice(DEFAULT_STICK, KINETIC_SAND)
    pressFace(sand, 0.006, 1.0)
    const dented = sand.maxDisplacement
    settle(sand, 6)
    expect(sand.maxDisplacement).toBeGreaterThan(dented * 0.25)
  })
})

describe('CoreLattice numerical robustness', () => {
  it('stays finite across a wide range of timesteps', () => {
    for (const dt of [1 / 240, 1 / 120, 1 / 60, 1 / 30, 1 / 10]) {
      const core = makeCore()
      const r = DEFAULT_STICK.halfDepth
      for (let i = 0; i < 200; i++) {
        core.step(dt, [{ x: 0, y: 0, z: r + 0.006, radius: 0.012, strength: 1 }])
      }
      expect(Number.isFinite(core.deformationRms)).toBe(true)
      // Deformation, not displacement: a free body is allowed to move away.
      expect(core.deformationRms).toBeLessThan(0.02)
    }
  })

  it('survives an absurdly deep contact without exploding', () => {
    const core = makeCore()
    for (let i = 0; i < steps(4); i++) {
      core.step(DT, [{ x: 0, y: 0, z: 0, radius: 0.03, strength: 1 }])
    }
    expect(Number.isFinite(core.maxDisplacement)).toBe(true)
    expect(core.deformationRms).toBeLessThan(0.03)
  })
})

describe('CoreLattice binding', () => {
  it('samples a bound point back to itself at rest', () => {
    const core = makeCore()
    const out = new Vector3()
    for (const p of [
      [0, 0, 0],
      [0.03, 0.005, -0.008],
      [-0.05, -0.01, 0.012],
    ] as const) {
      const b = core.bind(p[0], p[1], p[2])
      core.sample(b, out)
      expect(out.x).toBeCloseTo(p[0], 5)
      expect(out.y).toBeCloseTo(p[1], 5)
      expect(out.z).toBeCloseTo(p[2], 5)
    }
  })

  it('carries a bound surface point along when the body deforms', () => {
    const core = makeCore()
    const out = new Vector3()
    const b = core.bind(0, 0, DEFAULT_STICK.halfDepth)
    const z0 = core.sample(b, out).z
    pressFace(core, 0.006, 1.0)
    expect(core.sample(b, out).z).toBeLessThan(z0 - 0.0005)
  })
})

/** Near-face minus far-face z at mid-length: the thickness under the contact. */
function localThickness(core: CoreLattice): number {
  const { nx, ny, nz } = core.config
  const midX = (nx - 1) >> 1
  let near = 0
  let far = 0
  for (let iy = 0; iy < ny; iy++) {
    near += core.pos[(midX + iy * nx + (nz - 1) * nx * ny) * 3 + 2]!
    far += core.pos[(midX + iy * nx) * 3 + 2]!
  }
  return (near - far) / ny
}

/** z of the single node directly under the contact. */
function contactNodeZ(core: CoreLattice): number {
  const { nx, ny, nz } = core.config
  const i = ((nx - 1) >> 1) + ((ny - 1) >> 1) * nx + (nz - 1) * nx * ny
  return core.pos[i * 3 + 2]!
}

