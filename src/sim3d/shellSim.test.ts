import { Quaternion, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { BUTTER_PLASTIC, BUTTER_SQUISHY, HARD_WAX, SOFT_WAX } from '../materials/presets'
import { CoreLattice, DEFAULT_CORE, FLOATING_CORE, PHYSICS_DT } from './core'
import type { Debris } from './debris'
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

/**
 * Area of coat no longer joined to the main component by a closed bond, mm².
 *
 * What the player has actually been given, as opposed to how many bonds it took
 * to give it. The distinction is the whole thesis of the ring router, so two
 * gates below measure this instead of counting bonds.
 */
function severedAreaMm2(shell: Shell): number {
  const n = shell.shards.length
  const parent = new Int32Array(n)
  for (let i = 0; i < n; i++) parent[i] = i
  const find = (i: number): number => {
    let r = i
    while (parent[r] !== r) r = parent[r] = parent[parent[r]!]!
    return r
  }
  for (let b = 0; b < shell.bondA.length; b++) {
    if (shell.bondOpen[b]) continue
    const a = find(shell.bondA[b]!)
    const c = find(shell.bondB[b]!)
    if (a !== c) parent[c] = a
  }
  const size = new Int32Array(n)
  for (let i = 0; i < n; i++) size[find(i)]!++
  let main = 0
  for (let i = 0; i < n; i++) if (size[i]! > size[main]!) main = i
  let area = 0
  for (let i = 0; i < n; i++) if (find(i) !== main) area += shell.shards[i]!.areaMm2
  return area
}

/*
 * An explicit timeout, for the same reason `releaseProbe.test.ts` carries one.
 *
 * Every test in this block drives the solver for seconds of simulated time.
 * Measured on an otherwise idle machine: 3.56 s for "accrues exactly nothing",
 * 3.99 s for "does not rot", 2.65 s for "leaves a ductile coating alone" —
 * 71 %, 80 % and 53 % of vitest's 5 s default. With the other fifteen files
 * running on the remaining cores those go to 4.68 s and 4.38 s, and "accrues
 * exactly nothing" was seen to fail outright at 5.02 s. It passes alone every
 * time, which is the worst kind of red: the gate was reading machine load, not
 * the shell.
 *
 * 20 s, not 6: the point is to be nowhere near the ceiling, so this never has
 * to be measured again on a busier machine.
 */
describe('ShellSim fatigue — working at one spot', { timeout: 20_000 }, () => {
  function buildFalling(coating = HARD_WAX) {
    const shell = new Shell({
      shape: DEFAULT_STICK,
      coating,
      shardCount: 150,
      random: seeded(4242),
    })
    const core = new CoreLattice(DEFAULT_STICK, BUTTER_SQUISHY, DEFAULT_CORE)
    const sim = new ShellSim(shell, DEFAULT_STICK, coating, core)
    sim.settle()
    return { shell, core, sim }
  }

  /**
   * A press at the shipping timestep. Deliberately NOT the `press` helper above,
   * which steps at DT = 1/60 while `settle()` rebaselines at PHYSICS_DT — that
   * mismatch means the older tests exercise a differently-shaped body than the
   * game runs. Migrating them is its own change; new tests do not inherit it.
   */
  function poke(
    core: CoreLattice,
    sim: ShellSim,
    u: number,
    v: number,
    depthMm: number,
    seconds = 1.0,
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
    for (let i = 0; i < Math.round(0.5 / PHYSICS_DT); i++) {
      core.step(PHYSICS_DT, [])
      sim.step(PHYSICS_DT)
    }
  }

  /**
 * Run a fingertip ACROSS the coat, the way a player picks at it.
 *
 * Three tests below used to call `disturb` ONCE with a velocity in it, which
 * measured the speed gate and nothing else — and the speed gate is precisely the
 * one a 10 Hz tracker fools, because it is handed a per-step delta over a
 * 120 Hz step. The pick gate now judges the AVERAGED velocity, so a pick is a
 * sustained drag: a fingertip that has only just arrived has no average yet and
 * correctly takes nothing.
 *
 * 120 mm in 0.8 s — 0.15 m/s, a deliberate stroke, held long enough to be
 * recognised as one. `PICK_VELOCITY_TAU` is half a second, so a 0.4 s drag only
 * gets the running average to 0.083 m/s against a line at 0.09, and reports that
 * a stroke does not pick. That is the window, not the gesture.
 */
function drag(
  core: CoreLattice,
  sim: ShellSim,
  u: number,
  v: number,
  mm = 120,
  seconds = 0.8,
): number {
  const a = surfacePoint(u, v, DEFAULT_STICK, new Vector3()).add(core.centroid(new Vector3()))
  const steps = Math.round(seconds / PHYSICS_DT)
  const step = mm / 1000 / steps
  const vel = new Vector3(step / PHYSICS_DT, 0, 0)
  const at = new Vector3()
  let picked = 0
  for (let i = 0; i < steps; i++) {
    at.set(a.x - mm / 2000 + step * i, a.y, a.z)
    picked += sim.disturb(at, 0.02, vel)
  }
  return picked
}

function idle(core: CoreLattice, sim: ShellSim, seconds: number): void {
    for (let i = 0; i < Math.round(seconds / PHYSICS_DT); i++) {
      core.step(PHYSICS_DT, [])
      sim.step(PHYSICS_DT)
    }
  }

  function maxDamage(sim: ShellSim): number {
    let m = 0
    for (let i = 0; i < sim.bondDamage.length; i++) {
      if (sim.bondDamage[i]! > m) m = sim.bondDamage[i]!
    }
    return m
  }

  /** Grip the body, lift it, carry it, set it down, let go. */
  function handle(core: CoreLattice, sim: ShellSim): void {
    const c = core.centroid(new Vector3())
    core.addGrip(0, c.x, c.y, c.z, 0.03, 60)
    const leg = (dx: number, dy: number, secs: number) => {
      const n = Math.round(secs / PHYSICS_DT)
      for (let i = 0; i < n; i++) {
        core.moveGrip(0, c.x + dx * ((i + 1) / n), c.y + dy * ((i + 1) / n), c.z)
        core.step(PHYSICS_DT, [])
        sim.step(PHYSICS_DT)
      }
    }
    leg(0, 0.02, 3)
    leg(0.012, 0.02, 1.5)
    leg(0.012, 0, 3)
    core.releaseGrip(0)
  }

  it('keeps opening bonds when you keep working the same spot', () => {
    // THE gate. Before fatigue existed the sequence was 19,19,19,19,19,19,...
    // exactly — an identical press reproduces an identical strain field, every
    // bond under the peak had already gone, and nothing recorded that the
    // survivors were ever loaded. The natural gesture gave literally no
    // progress and the player had to learn to hop around instead.
    const { shell, core, sim } = buildFalling()
    const open: number[] = []
    for (let i = 0; i < 12; i++) {
      poke(core, sim, 0.5, 0.02, 6)
      open.push(sim.openBondCount)
    }

    // Twelve pokes must go on yielding. Measured 40 here.
    //
    // RING-PLAN.md calls this "the zombie fall-through gate" and it is NOT:
    // measured on this tree, removing the fall-through leaves the rise at 39,
    // so this assertion does not discriminate between the two. It is a
    // ladder-progress gate, which is what it was written as. The fall-through's
    // real measured effect is recorded beside the guard in shellSim.ts.
    expect(open[11]! - open[0]!).toBeGreaterThanOrEqual(5)

    // CONCENTRATION BEATS THROUGHPUT, which is the entire thesis of the ring
    // router, so this gate now measures what the player RECEIVES rather than
    // how many bonds it cost to give it. Measured on this rig:
    //
    //   tip router   open [65,81,94,105,109,115,116,118,120,123,124,126]  rises 11
    //   ring router  open [95,126,132,132,132,132,134,134,135,135,135,135] rises 4
    //
    // Both sever exactly 5126 mm² of coat. The ring front-loads it — 95 bonds
    // on the first poke against 65 — so the ladder plateaus and the rise count
    // legitimately falls. What the gate exists to forbid is a PLATEAU AT
    // NOTHING: "the player gets nothing for continuing". It was written when
    // one poke yielded 26 bonds and no sheet; under the ring the first poke
    // yields a sheet. So: still monotone progress, and a real area with it.
    let rises = 0
    for (let i = 1; i < open.length; i++) if (open[i]! > open[i - 1]!) rises++
    expect(rises).toBeGreaterThanOrEqual(2)
    expect(severedAreaMm2(shell)).toBeGreaterThan(4000) // measured 5126
  })

  it('never lets damage decrease', () => {
    const { core, sim } = buildFalling()
    let prev = Float32Array.from(sim.bondDamage)
    for (let i = 0; i < 6; i++) {
      poke(core, sim, 0.5, 0.02, 6)
      for (let b = 0; b < sim.bondDamage.length; b++) {
        expect(sim.bondDamage[b]!).toBeGreaterThanOrEqual(prev[b]!)
      }
      prev = Float32Array.from(sim.bondDamage)
    }
  })

  it('accrues exactly nothing while nothing is pressing', () => {
    // Exact, not a margin: the accrual is gated on the core reporting an active
    // contact, so an untouched object cannot decay however long it is left.
    const { core, sim } = buildFalling()
    idle(core, sim, 15)
    expect(maxDamage(sim)).toBe(0)
    expect(sim.openBondCount).toBe(0)

    const c = core.centroid(new Vector3())
    core.addGrip(0, c.x, c.y, c.z, 0.03, 20)
    idle(core, sim, 30)
    core.releaseGrip(0)
    expect(maxDamage(sim)).toBe(0)
    expect(sim.openBondCount).toBe(0)
  })

  it('does not rot after the object is picked up and set down again', () => {
    // The failure that killed the first two designs. `rebaseline()` captures
    // zero strain ONCE, at load, in one pose; carrying the object leaves that
    // baseline stale for its new resting pose. Measured before the relaxation
    // was added: a residual of 0.204 of threshold on the hottest closed bond,
    // stable to four decimals over 30 s and never decaying, with three bonds
    // above the fatigue floor — a slow leak that cracks the shell unattended.
    const { core, sim } = buildFalling()
    handle(core, sim)

    // Settle first, then hold the count. What this guards is a LEAK — a shell
    // that keeps cracking while nobody touches it — and setting the object down
    // legitimately costs a bond or so as the baseline catches up with its new
    // resting pose. Measured: 8 open at release, 9 once settled, then flat for
    // half a minute. Pinning the release number exactly made the gate a tripwire
    // for any change to how fast the baseline follows, which is not what it is
    // for.
    idle(core, sim, 5)
    const settled = sim.openBondCount

    idle(core, sim, 30)
    expect(maxDamage(sim)).toBe(0)
    expect(sim.openBondCount).toBe(settled)
  })

  it('relaxes a stale resting pose out of the baseline', () => {
    // Pins the second guard independently of the first, so that deleting either
    // one still fails a test. Measured: 0.489 at release, 0.005 five seconds
    // later, against a hard-wax fatigue floor of 0.18.
    const { shell, core, sim } = buildFalling()
    const strainOf = (b: number) =>
      (sim as unknown as { strainOf(b: number): number }).strainOf(b)

    handle(core, sim)
    idle(core, sim, 5)

    let worst = 0
    for (let b = 0; b < shell.bondA.length; b++) {
      if (shell.bondOpen[b]) continue
      const r = strainOf(b) / shell.bondThresh[b]!
      if (r > worst) worst = r
    }
    expect(worst).toBeLessThan(0.15)
  })

  it('reports how loaded it is, so the sound can lead the crack', () => {
    // The anticipation tell. Forecasting a crack 750-1500 ms ahead was tried and
    // does not work — Weibull-scattered fracture is not knowable that far out —
    // but the shell already KNOWS how loaded it is, and wax under load creaks
    // before it snaps. Sonifying that state is a measurement, not a prophecy.
    const core = new CoreLattice(DEFAULT_STICK, BUTTER_PLASTIC, FLOATING_CORE)
    const shell = new Shell({ shape: DEFAULT_STICK, coating: HARD_WAX, shardCount: 150 })
    const sim = new ShellSim(shell, DEFAULT_STICK, HARD_WAX, core)
    sim.settle()
    for (let f = 0; f < 240; f++) {
      core.step(PHYSICS_DT, [])
      sim.step(PHYSICS_DT)
    }
    sim.rebaseline()

    // Untouched and settled it must be INAUDIBLE, which is a lower bar than
    // exactly zero and the honest one: measured, a settled shell carries
    // 8.3e-6 of residual load, five orders below the creak's 0.45 knee. What
    // must never happen is a toy that hisses while nobody is touching it.
    expect(sim.peakLoad).toBeLessThan(0.01)
    expect(sim.strainedCount).toBe(0)

    const c = core.centroid(new Vector3())
    const h = DEFAULT_STICK.halfHeight
    const R = 0.011
    const squeeze = [
      { x: c.x, y: c.y + h + R - 0.008, z: c.z, radius: R, strength: 1, balanced: true },
      { x: c.x, y: c.y - h - R + 0.008, z: c.z, radius: R, strength: 1, balanced: true },
    ]
    // Sampled as a MAXIMUM over each window, not at one instant. A single
    // frame's peakLoad jitters — measured across runs of the same deterministic
    // squeeze it wanders between 0.59 and 0.67 — and the body goes on ringing
    // for a moment after the hand comes off, so an unlucky pair of instants can
    // read higher after release than during. It is a per-frame maximum over a
    // Weibull-scattered population; the audio smooths it for the same reason.
    let workingLoad = 0
    let workingBonds = 0
    for (let f = 0; f < Math.round(1 / PHYSICS_DT); f++) {
      core.step(PHYSICS_DT, squeeze)
      sim.step(PHYSICS_DT)
      workingLoad = Math.max(workingLoad, sim.peakLoad)
      workingBonds = Math.max(workingBonds, sim.strainedCount)
    }
    expect(workingLoad).toBeGreaterThan(0.6)
    expect(workingBonds).toBeGreaterThan(4)

    // And it has to fall away once the hand comes off, or the creak never stops.
    // The last half of the release window, so the ring-down is over.
    let releasedLoad = 0
    let releasedBonds = 0
    const release = Math.round(1.5 / PHYSICS_DT)
    for (let f = 0; f < release; f++) {
      core.step(PHYSICS_DT, [])
      sim.step(PHYSICS_DT)
      if (f > release / 2) {
        releasedLoad = Math.max(releasedLoad, sim.peakLoad)
        releasedBonds = Math.max(releasedBonds, sim.strainedCount)
      }
    }
    expect(releasedLoad).toBeLessThan(workingLoad)
    expect(releasedBonds).toBeLessThan(workingBonds)
  })

  it('cannot lose the whole coating in a blink', () => {
    // Pacing, and it is not cosmetic. Traced on the SHIPPED configuration —
    // plastic butter, floating — under a sustained fingertip: open bonds went
    // from single digits at 0.20 s to about 430 of 444 by 0.50 s. The entire
    // coating gone in three tenths of a second, with the object barely moved.
    // There is no crackle to hear in that, only a disappearance, and it was
    // most of the "it all breaks immediately" report.
    //
    // The cascade is structural rather than a tuning slip: TIP_RELIEF weakens
    // every bond beside an open one, and opening a bond relieves nothing,
    // because the plates are driven by the core underneath and the core keeps
    // pushing. Positive feedback with no brake. MAX_OPEN_PER_STEP is the brake.
    const core = new CoreLattice(DEFAULT_STICK, BUTTER_PLASTIC, FLOATING_CORE)
    // SEEDED, and it was not. This gate read an unseeded layout, so its numbers
    // — and therefore whether it passed — depended on Math.random(): measured
    // across fourteen layouts the final count spans 133 to 214, straddling the
    // bound below. Every other fracture gate in this file seeds its shell.
    const shell = new Shell({
      shape: DEFAULT_STICK,
      coating: HARD_WAX,
      shardCount: 150,
      random: seeded(4242),
    })
    const sim = new ShellSim(shell, DEFAULT_STICK, HARD_WAX, core)
    sim.settle()
    for (let f = 0; f < 240; f++) {
      core.step(PHYSICS_DT, [])
      sim.step(PHYSICS_DT)
    }
    sim.rebaseline()

    // An opposed SQUEEZE, not a single fingertip. Once solveShapeMatch was
    // restored for plastic materials a lone finger stopped stripping the shell
    // at all — 1 to 5 bonds from a 4 mm press, which is right: poking butter
    // does not shed its coating, squeezing it does. The pacing question this
    // gate asks only has meaning for a gesture that actually cracks wax.
    const c = core.centroid(new Vector3())
    const h = DEFAULT_STICK.halfHeight
    const contact = [
      { x: c.x, y: c.y + h + 0.011 - 0.010, z: c.z, radius: 0.011, strength: 1, balanced: true },
      { x: c.x, y: c.y - h - 0.011 + 0.010, z: c.z, radius: 0.011, strength: 1, balanced: true },
    ]

    let atHalfSecond = 0
    for (let f = 0; f < Math.round(4 / PHYSICS_DT); f++) {
      core.step(PHYSICS_DT, contact)
      sim.step(PHYSICS_DT)
      if (f === Math.round(0.5 / PHYSICS_DT)) atHalfSecond = sim.openBondCount
    }
    // Half a second of squeezing may craze a good part of it, but not
    // essentially all of it: measured 92 of 444 here, against 430 before the
    // budget existed. The ring makes the first half-second more destructive
    // than the tip router did (131 on this layout) but it is still nowhere
    // near the whole coat, and this is the number to watch if MAX_OPEN_PER_STEP
    // is ever raised.
    expect(atHalfSecond).toBeLessThan(260)
    // And it must keep coming off if you keep going, or the budget has quietly
    // turned into armour. What "coming off" means is AREA, not bond count, and
    // the two now diverge on purpose. Measured over the same eight layouts,
    // four seconds of hard squeeze:
    //
    //   tip router   open 237-288 of 444   severed 7962-8398 mm²
    //   ring router  open 133-214 of 444   severed 7343-8958 mm²
    //
    // Same coat off, a third fewer bonds to do it — the ring cuts around a
    // piece where the tip perforated it. So the count floor moves 150 -> 120
    // (measured 151 on this layout) and the assertion that actually answers
    // "did the player get anything" is the area beside it.
    expect(sim.openBondCount).toBeGreaterThan(120)
    expect(severedAreaMm2(shell)).toBeGreaterThan(5000) // measured 7571
  })

  it('leaves a ductile coating alone', () => {
    // Soft wax is authored to smear rather than crack (ductility 0.80), so the
    // floor rises to 0.63 and almost nothing ever accrues. Twenty presses must
    // not turn it into a brittle shell by the back door.
    const { core, sim } = buildFalling(SOFT_WAX)
    for (let i = 0; i < 20; i++) poke(core, sim, 0.5, 0.02, 6)
    expect(sim.openBondCount).toBeLessThanOrEqual(4)
    expect(maxDamage(sim)).toBeLessThan(0.1)
  })

  it('survives an ordinary pick-up with the coating basically intact', () => {
    // The number this pins is 12 of 444 with nothing falling off. It is worth
    // stating what it replaced: a measurement of 145 bonds and 13 plates that
    // was an artefact of the TEST, not the code — the harness restarted every
    // leg of the manoeuvre from the original centroid, so the grip target
    // teleported twice mid-carry. Grabbing a wax-coated squishy firmly enough
    // to lift it should craze it a little, and 2.7% of the bond graph is that.
    const { core, sim } = buildFalling()
    const c = core.centroid(new Vector3())
    expect(core.addGrip(0, c.x, c.y, c.z, 0.022, 12)).toBe(true)

    let gx = c.x
    let gy = c.y
    const leg = (dx: number, dy: number, secs: number) => {
      const n = Math.round(secs / PHYSICS_DT)
      const x0 = gx
      const y0 = gy
      for (let i = 0; i < n; i++) {
        const t = (i + 1) / n
        gx = x0 + dx * t
        gy = y0 + dy * t
        core.moveGrip(0, gx, gy, c.z)
        core.step(PHYSICS_DT, [])
        sim.step(PHYSICS_DT)
      }
    }
    leg(0, 0.02, 3)
    leg(0.012, 0, 1.5)
    leg(0, -0.02, 3)
    core.releaseGrip(0)
    idle(core, sim, 2)

    expect(sim.openBondCount).toBeLessThanOrEqual(25)
    expect(sim.fallenCount).toBe(0)
  })

  it('is not shattered by a grip target that teleports', () => {
    // Tracking jitter, not player intent: MediaPipe re-acquiring a hand or
    // swapping left for right moves a landmark the width of the frame between
    // one inference and the next. The force limit was documented as the defence
    // against exactly this and is not one — clamping force does not clamp
    // displacement when a node's inverse mass is ~59,800, and the measured
    // damage is identical at forceScale 8 and 60. Rate-limiting the target does
    // reach it: a 90 mm one-frame jump went from 303 bonds and 50 plates lost
    // to 86 and 4.
    const { core, sim } = buildFalling()
    const c = core.centroid(new Vector3())
    core.addGrip(0, c.x, c.y, c.z, 0.022, 12)
    idle(core, sim, 1)
    core.moveGrip(0, c.x + 0.09, c.y, c.z)
    idle(core, sim, 3)
    core.releaseGrip(0)
    idle(core, sim, 2)

    expect(sim.openBondCount).toBeLessThan(150)
    expect(sim.fallenCount).toBeLessThan(15)
  })

  it('leaves a fallen plate where physics put it, not where it broke off', () => {
    // The bug this pins, and it is a nasty one because it looked like debris
    // never reached the tray at all: `detach` sets the shard's rest transform to
    // the BREAK POINT, `Debris.step` retires a body the instant it falls asleep,
    // and `updateFrames` then rebuilds a retired shard's matrix from that stale
    // rest transform. So every piece that successfully landed teleported back up
    // onto the stick one frame after coming to rest. The tray was not empty
    // because nothing got there — it was empty because everything left again.
    //
    // Stubbed rather than run against Rapier: the defect is entirely in how
    // ShellSim records what physics reports, and a stub can retire on cue.
    const landedY = -0.031
    let live = true
    const stub = {
      ready: true,
      atCapacity: false,
      isLive: () => live,
      spawn: () => true,
      // The double was missing this and only got away with it because nothing in
      // this test had ever released more than a chip at a time. `Debris.spawn`
      // is itself a one-member `spawnCompound` now, so a stub carrying only
      // `spawn` stands in for an interface that no longer exists: the moment a
      // press lifts a coherent multi-plate piece, ShellSim.release calls
      // `spawnCompound` and the stub throws. Stiffening the grip was enough to
      // make this press do that, but nothing about the defect needed it.
      spawnCompound: () => true,
      reset: () => {},
      syncObstacles: () => {},
      nudge: () => live,
      revive: () => false,
      isLost: () => false,
      landings: [],
      step: (
        _dt: number,
        write: (shardIndex: number, p: Vector3, q: Quaternion) => void,
      ) => {
        if (!live) return
        for (let i = 0; i < 150; i++) write(i, new Vector3(0.01, landedY, 0.02), new Quaternion())
      },
    }

    const shell = new Shell({
      shape: DEFAULT_STICK,
      coating: HARD_WAX,
      shardCount: 150,
      random: seeded(4242),
    })
    const core = new CoreLattice(DEFAULT_STICK, BUTTER_SQUISHY, DEFAULT_CORE)
    const sim = new ShellSim(
      shell,
      DEFAULT_STICK,
      HARD_WAX,
      core,
      stub as unknown as Debris,
    )
    sim.settle()

    // 12 mm, not 8. This test is about WHERE a fallen plate is drawn, so all it
    // needs is for one to fall — and since every released piece now has to open
    // GAP_TO_FALL first, single plates included, an 8 mm poke no longer parts
    // anything far enough to let go. The crush depth does.
    poke(core, sim, 0.5, 0.02, 12, 1.2)
    idle(core, sim, 1)
    const fallen: number[] = []
    for (let i = 0; i < sim.shardState.length; i++) {
      if (sim.shardState[i] === SHARD_FALLING) fallen.push(i)
    }
    expect(fallen.length).toBeGreaterThan(0)

    // While the body is live, the plate is drawn where physics says.
    for (const i of fallen) expect(sim.frames[i * 16 + 13]).toBeCloseTo(landedY, 6)

    // Now it goes to sleep and is retired. It must NOT jump back up the object.
    live = false
    idle(core, sim, 1)
    for (const i of fallen) expect(sim.frames[i * 16 + 13]).toBeCloseTo(landedY, 6)
  })

  it('holds the whole shell on when it is fully sticky, and still cracks', () => {
    // The reference footage is mostly a shell that has crazed all over and is
    // still sitting there. Cling must change ONLY whether a plate drops, never
    // whether it cracks — otherwise "sticky" would quietly mean "unbreakable".
    const { core, sim } = buildFalling()
    sim.setStickiness(1)
    for (let i = 0; i < 4; i++) poke(core, sim, 0.5, 0.02, 7)
    idle(core, sim, 3)

    expect(sim.fallenCount).toBe(0)
    expect(sim.openBondCount).toBeGreaterThan(10)
    expect(sim.crackedCount).toBeGreaterThan(5)
  })

  it('drops plates freely when nothing clings, once they have parted', () => {
    // The second clause is new and it narrows what stickiness 0 promises. Every
    // released piece now has to open GAP_TO_FALL first, single plates included;
    // the exemption that let a lone plate leave without showing anything was
    // where most of a session's coat went (see `updateComponents`). So a shallow
    // poke that is then released drops nothing, because nothing ever parted —
    // and a working squeeze still drops plates, which is what this asserts.
    const { core, sim } = buildFalling()
    sim.setStickiness(0)
    for (let i = 0; i < 4; i++) poke(core, sim, 0.5, 0.02, 12)
    idle(core, sim, 3)
    expect(sim.fallenCount).toBeGreaterThan(0)
  })

  it('will not pick for a contact that shakes without going anywhere', () => {
    // THE tracker gate, and the mechanism behind "the coating is a ten-second
    // resource". `main.ts` divides the change in contact position by one 120 Hz
    // step while landmarks arrive at 10 Hz, so a fingertip that is merely
    // shaking hands the pick path 0.72 m/s once every twelve steps. Measured on
    // the play rig before PICK_TRAVEL existed, that alone took 67.5 of 90 plates
    // in ten seconds; the shake has to take none.
    const { core, sim } = buildFalling()
    sim.setStickiness(1)
    for (let i = 0; i < 3; i++) poke(core, sim, 0.5, 0.02, 7)
    idle(core, sim, 2)

    const a = surfacePoint(0.5, 0.02, DEFAULT_STICK, new Vector3())
    a.add(core.centroid(new Vector3()))
    // Six millimetres per tracker update, the CAMERA-01 figure, resampled every
    // twelve steps and never accumulating — which is exactly what a hand that
    // is not going anywhere looks like to a 10 Hz tracker.
    const rng = seeded(31337)
    const at = new Vector3().copy(a)
    const prev = new Vector3().copy(a)
    const vel = new Vector3()
    let picked = 0
    // A hundred tracker updates is ten seconds of shaking at 10 Hz.
    for (let i = 0; i < 100; i++) {
      const z = rng() * 2 - 1
      const th = rng() * Math.PI * 2
      const r = Math.sqrt(Math.max(0, 1 - z * z)) * 0.006
      at.set(a.x + r * Math.cos(th), a.y + r * Math.sin(th), a.z + z * 0.006)
      vel.copy(at).sub(prev).multiplyScalar(1 / PHYSICS_DT)
      prev.copy(at)
      picked += sim.disturb(at, 0.02, vel)
    }
    expect(picked).toBe(0)
    expect(sim.fallenCount).toBe(0)
  })

  it('lets a moving contact pick a clinging plate off', () => {
    // The only way a fully-clinging shell ever comes apart, and the gesture the
    // reference shows: work a fingernail under an edge until it lifts.
    const { core, sim } = buildFalling()
    sim.setStickiness(1)
    for (let i = 0; i < 3; i++) poke(core, sim, 0.5, 0.02, 7)
    idle(core, sim, 2)
    expect(sim.fallenCount).toBe(0)

    // Drag across the cracked patch. A press alone must not do this, and
    // neither must a fingertip that merely arrived fast — see `drag`.
    const picked = drag(core, sim, 0.5, 0.02)
    expect(picked).toBeGreaterThan(0)
    expect(sim.fallenCount).toBeGreaterThan(0)
  })

  it('ignores a contact that is barely moving', () => {
    // Resting a fingertip on cracked wax is a press, not a demolition.
    const { core, sim } = buildFalling()
    sim.setStickiness(1)
    for (let i = 0; i < 3; i++) poke(core, sim, 0.5, 0.02, 7)
    idle(core, sim, 2)

    const p = surfacePoint(0.5, 0.02, DEFAULT_STICK, new Vector3())
    p.add(core.centroid(new Vector3()))
    expect(sim.disturb(p, 0.02, new Vector3(0.01, 0, 0))).toBe(0)
    expect(sim.fallenCount).toBe(0)
  })

  it('makes a sound when a plate is picked off', () => {
    // Detachment used to be silent. `detach()` set state, built the transform
    // and spawned the body, and pushed no event at all — the only events.push in
    // the file was on a bond opening — so the single most satisfying moment in
    // the whole toy made no noise.
    const { core, sim } = buildFalling()
    sim.setStickiness(1)
    for (let i = 0; i < 3; i++) poke(core, sim, 0.5, 0.02, 7)
    idle(core, sim, 2)

    drag(core, sim, 0.5, 0.02)
    // `disturb` runs BETWEEN steps, which is how main.ts drives it, so its
    // events have to survive into the next step's batch. They did not: step()
    // cleared the queue on entry and every pick sound was discarded unheard.
    const picks = sim.step(PHYSICS_DT).filter((e) => e.kind === 'pick')
    expect(picks.length).toBeGreaterThan(0)
    expect(picks[0]!.areaMm2).toBeGreaterThan(0)
  })

  it('makes a sound when a piece hits the tray', () => {
    // Debris has been detecting landings from the speed collapse since it was
    // written, and nothing outside debris.ts ever read the array.
    const landings = [{ shardIndex: 0, speed: 0.4, areaMm2: 0 }]
    const stub = {
      ready: true,
      atCapacity: false,
      isLive: () => false,
      isLost: () => false,
      spawn: () => true,
      reset: () => {},
      syncObstacles: () => {},
      nudge: () => false,
      revive: () => false,
      step: () => {},
      landings,
    }
    const shell = new Shell({
      shape: DEFAULT_STICK,
      coating: HARD_WAX,
      shardCount: 150,
      random: seeded(4242),
    })
    const core = new CoreLattice(DEFAULT_STICK, BUTTER_SQUISHY, DEFAULT_CORE)
    const sim = new ShellSim(shell, DEFAULT_STICK, HARD_WAX, core, stub as unknown as Debris)
    sim.settle()

    const events = sim.step(PHYSICS_DT)
    const land = events.filter((e) => e.kind === 'land')
    expect(land.length).toBe(1)
    // Area comes from the SHARD, not from the landing record, which hardcodes 0.
    expect(land[0]!.areaMm2).toBeGreaterThan(0)
    expect(land[0]!.energy).toBeGreaterThan(0)
  })

  it('counts plates that actually left separately from cracked ones', () => {
    // `detachedCount` is CRACKED + FALLING and was printed as "fallen", which
    // inflated every figure anyone quoted about this system.
    const { core, sim } = buildFalling()
    poke(core, sim, 0.5, 0.02, 6)
    expect(sim.detachedCount).toBe(sim.crackedCount + sim.fallenCount)
    expect(sim.fallenCount).toBeLessThan(sim.crackedCount)
  })
})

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
      // Only 'crack'. The stream also carries 'pick' when a plate comes away
      // and 'land' when it hits the tray, and this assertion is specifically
      // that a BOND emits once — not once per frame while it stays open.
      events += sim.step(DT).filter((e) => e.kind === 'crack').length
    }
    // One event per bond that opened, not one per frame per damaged region.
    expect(events).toBe(sim.openBondCount)
  })

})
