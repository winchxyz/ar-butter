/**
 * How long the coat LASTS, as opposed to how big a piece comes off it.
 *
 * `releaseProbe.ts` owns the piece-size metric and is the only place it may be
 * measured. This file answers the other question two real sessions asked
 * (`docs/CAMERA-01.md`, 5827 frames decoded): how long is there any coat left
 * to take a piece from. Measured there — 90 plates whole at 0:06, 77 on the
 * floor by 0:32.5, and then every shell counter frozen for the last 44 s of one
 * recording and 23 s of the other. The player spends 80 % of a session
 * squeezing a bare stick.
 *
 * WHY A SECOND RIG, AND THE ONE LINE THAT IS THE WHOLE DIFFERENCE.
 * `releaseProbe` drives the shell the way a test drives it: two opposed spheres,
 * a depth ramp, `core.step` then `sim.step`. `main.ts` drives it the way a
 * player does, and between those two calls it runs one more —
 *
 *     core.step(PHYSICS_DT, contacts)
 *     disturbDebris(contacts, PHYSICS_DT)     <-- main.ts:814, and nothing else
 *     sim.step(PHYSICS_DT)                        in this repo does this
 *
 * — which computes each contact's velocity from where it was one step ago and
 * hands every one above PICK_SPEED to `ShellSim.disturb`. The old bench shed 3
 * plates where the app shed 84. All of that gap is in the drive loop.
 *
 * The rig below replicates main.ts's loop rather than a test's, including
 * `disturbDebris` verbatim — the nearest-neighbour match, the 30 mm plausibility
 * gate and the `radius * 1.6` reach — so that the pick path can be switched off
 * and the contribution read directly.
 *
 * TWO MORE THINGS IT COPIES FROM THE APP AND THE OLD BENCH DID NOT:
 *
 * 1. **90 plates, not 150.** `main.ts:50` gives hard wax `shardCount: 90`;
 *    `releaseProbe.ts` builds 150. The HUD in both recordings reads `90 plates`,
 *    so 84 fallen is 93 % of the coat and not 56 % of it.
 * 2. **A hand that does not hold still.** The tracker runs at 10 Hz against a
 *    120 Hz sim, and `CAMERA-01` Q4 measures fingertip landmarks sitting
 *    piecewise-constant for ~3 video frames and then stepping 25-32 px in a
 *    1918 px frame. In the app's own world that frame is 414 mm wide
 *    (`AR_DISTANCE` 0.5 m, `AR_HORIZONTAL_FOV` 45°), so one tracker step moves a
 *    fingertip 5.4-6.9 mm. `JITTER_MM` below is the middle of that.
 */
import { Vector3 } from 'three'
import { BUTTER_PLASTIC, HARD_WAX } from '../materials/presets'
import { CoreLattice, FLOATING_CORE, PHYSICS_DT, type SphereContact } from './core'
import { Shell } from './shell'
import { PICK_SPEED, ShellSim, type ClingHold, type PickRule } from './shellSim'
import { DEFAULT_STICK } from './stickGeometry'
import { CLOSURE_TAU_MS } from '../input/handContacts'

/** What `main.ts:50` gives hard wax, and what the recordings' HUD counted. */
export const LIVE_SHARD_COUNT = 90
/** `handContacts.ts:32`, and the same 11 mm every other rig in the suite uses. */
const CONTACT_R = 0.011
/** `main.ts:774` — a pick brushes past a plate's edge rather than centring on it. */
const PICK_REACH = 1.6
/** `main.ts:768` — beyond this a contact is a new one, not the same fingertip. */
const SAME_FINGER_M = 0.03

/**
 * Tracker update rate, Hz. `CAMERA-01` Q2 read this straight off the HUD on
 * every sampled frame of both recordings: 15 Hz on a pristine shell, 10 through
 * the middle, 9 with 77 pieces on the floor. Ten is the number to model.
 */
export const TRACKER_HZ = 10
/**
 * How far a fingertip lands from where it was, per tracker update, mm.
 *
 * From `CAMERA-01` Q4: 25-32 px steps in a 1918 px frame that the app believes
 * is 414 mm wide. 28 px -> 6.0 mm. This is the hand not holding still, NOT the
 * hand moving on purpose; deliberate motion is an order of magnitude larger.
 */
export const JITTER_MM = 6.0

/**
 * Steps the contact takes to reach full depth. Twenty, matching
 * `releaseProbe.ts`, so the two rigs' squeeze phases are the same squeeze.
 */
const RAMP_STEPS = 20
/**
 * Deepest a caliper can press, metres. `handContacts.ts:283` —
 * `Math.min(MAX_DEPTH * 2, compression * 0.5)` with `MAX_DEPTH = 0.006`. The old
 * bench's deepest cell is 12 mm, so the live app lives at the top of its range.
 */
export const LIVE_MAX_DEPTH_MM = 12
/**
 * How far apart the two caliper pairs sit along the stick, metres.
 *
 * `CALIPER_PAIRS = [[0,1],[0,2]]` — thumb against index AND thumb against
 * middle, so ONE hand squeezing puts four spheres on the object, not two.
 * `CAMERA-01` Q1 measured exactly this: three orange markers on one hand in one
 * frame, which is only possible because the thumb belongs to both pairs.
 */
const PAIR_OFFSET = 0.012
/** Idle steps between `settle()` and `rebaseline()`. Two seconds, as releaseProbe. */
const SETTLE_IDLE = 240

export type Gesture =
  /** releaseProbe's drive exactly: ramp to depth, then hold. */
  | 'squeeze'
  /** Squeeze, let go, come back. What a player actually does for a minute. */
  | 'cycles'
  /** Fingers resting on the coat at zero depth. Only the tracker moves them. */
  | 'graze'
  /** One fingertip run along the stick on purpose, at a real stroke speed. */
  | 'stroke'
  /** Nothing touching it at all. */
  | 'idle'

export interface Phase {
  gesture: Gesture
  seconds: number
  /** Overrides the session depth for this phase. */
  depthMm?: number
}

export interface PlayOptions {
  seed?: number
  shardCount?: number
  /** Full-close depth of the caliper, mm. */
  depthMm?: number
  /** Opposed caliper pairs on the object. Two is what one live hand produces. */
  pairs?: 1 | 2 | 3 | 4
  /**
   * How far along the stick a squeeze may land from the middle, mm, and whether
   * the squeeze axis is re-chosen with it. 0 = squeeze the same spot forever.
   * `cycles` only; a single held squeeze has no cycle to resample on.
   */
  wanderMm?: number
  /** Seconds the caliper takes to close. A hand closes in 0.2-0.5 s. */
  closeSeconds?: number
  /** SWITCH (a): does the pick path run at all? False = main.ts:814 deleted. */
  pick?: boolean
  /** SWITCH (b): which adhesion rule releases a severed piece. */
  clingHold?: ClingHold
  /** SWITCH (a), in detail: `sweep` restores what shipped. See PickRule. */
  pickRule?: PickRule
  /**
   * Give `disturb` each contact's TRUE velocity instead of the one
   * `disturbDebris` reconstructs by nearest-neighbour matching.
   *
   * A diagnostic, not a mode: the app has no way to do this, because its
   * contacts genuinely carry no identity between frames. It exists to answer
   * whether a leak is in the shell's judgement or in the velocity the shell was
   * handed, and the answer is in `playProbe.test.ts`.
   */
  trueVelocity?: boolean
  /** Per-tracker-update fingertip displacement, mm. 0 = a hand that never moves. */
  jitterMm?: number
  /**
   * Time constant the DEPTH half of that shake is delivered through, ms.
   *
   * `LIVE_HAND` carries the value `handContacts.ts` now ships, so the default
   * rig is the app as it is. 0 restores what shipped before it — the tracker's
   * every step becoming contact depth inside one substep — and the pair is how
   * `platesLostToJitterAlone` shows what the filter is worth.
   */
  depthTauMs?: number
  trackerHz?: number
  stickiness?: number
  dt?: number
}

export interface PhaseResult extends Phase {
  /** Plates that had come off by the END of this phase. */
  fallen: number
  /** Plates this phase alone took off. */
  fallenHere: number
  /** Of `fallenHere`, how many `disturb` took rather than the release rule. */
  pickedHere: number
  openBonds: number
  crackedAttached: number
}

export interface PlayResult {
  total: number
  /** Plates still on the object at the end. */
  attached: number
  fallen: number
  /** Of `fallen`, how many `disturb` took. The rest went by the release rule. */
  picked: number
  openBonds: number
  crackedAttached: number
  seconds: number
  phases: PhaseResult[]
  /** Plates fallen at each whole second of the session. */
  fallenPerSecond: number[]
  /** Share of contact-steps whose velocity cleared PICK_SPEED. */
  pickingShare: number
  /** Fastest contact velocity the pick path ever saw, m/s. */
  fastestContact: number
}

/** The same four layout seeds `releaseProbe` uses. One seed is noise. */
export const PLAY_SEEDS = [4242, 7, 99, 31337] as const

/**
 * THE live hand, and every field of it is a citation rather than a taste.
 *
 * This is the configuration that reproduces `docs/CAMERA-01.md`: 79.0 of 90
 * plates gone in ten seconds against the 84 the recordings measured, and then
 * every counter flat for the next fifty — the recordings' own "frozen for the
 * last 44 s". Anything that claims to describe the live app has to be run
 * through this object or it is describing a test rig.
 *
 *   depthMm 12   `handContacts.ts:283`, min(MAX_DEPTH * 2, compression / 2)
 *   pairs 2      `CALIPER_PAIRS` — thumb-index AND thumb-middle, so one hand
 *                puts four spheres on the object
 *   jitterMm 6   CAMERA-01 Q4: 25-32 px steps in a frame the app treats as
 *                414 mm wide
 *   trackerHz 10 CAMERA-01 Q2: read off the HUD on every sampled frame
 *   wanderMm 40  the player works the whole stick and turns it between
 *                squeezes; CAMERA-01 Q7. Pinned to one spot the same rig
 *                reproduces only 56 of 90, and it is measuring one spot.
 */
export const LIVE_HAND = {
  depthMm: LIVE_MAX_DEPTH_MM,
  pairs: 2,
  jitterMm: JITTER_MM,
  trackerHz: TRACKER_HZ,
  wanderMm: 40,
  pick: true,
} as const satisfies PlayOptions

function seeded(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

/**
 * The shipped configuration, loaded the way main.ts loads it — with main.ts's
 * shard count, which is the one thing releaseProbe deliberately does not copy.
 *
 * `setCoating()` is never called, for the reason releaseProbe gives: it rebuilds
 * core, shell and sim, and a probe holding references from before the call is
 * measuring a ghost.
 */
function build(seed: number, shardCount: number, dt: number) {
  const shell = new Shell({
    shape: DEFAULT_STICK,
    coating: HARD_WAX,
    shardCount,
    random: seeded(seed),
  })
  const core = new CoreLattice(DEFAULT_STICK, BUTTER_PLASTIC, FLOATING_CORE)
  const sim = new ShellSim(shell, DEFAULT_STICK, HARD_WAX, core)
  sim.settle()
  for (let f = 0; f < SETTLE_IDLE; f++) {
    core.step(dt, [])
    sim.step(dt)
  }
  sim.rebaseline()
  return { shell, core, sim }
}

/**
 * `main.ts:751` `disturbDebris`, transplanted.
 *
 * Kept verbatim rather than imported because main.ts is the app's entry point
 * and importing it here would drag in the DOM. If that function changes, this
 * copy is wrong and the numbers below stop describing the app — the reason it
 * is worth saying out loud is that this rig exists precisely to measure what
 * that function does.
 */
class Picker {
  private readonly last: Array<{ x: number; y: number; z: number }> = []
  private readonly p = new Vector3()
  private readonly v = new Vector3()
  /** Plates taken off by picking, cumulative. */
  picked = 0
  /** Contact-steps that cleared PICK_SPEED and so ran a pick. */
  picking = 0
  /** Contact-steps offered to the pick path at all. */
  offered = 0
  /** Fastest contact velocity `disturbDebris` ever computed, m/s. */
  fastest = 0

  constructor(private readonly trueVelocity = false) {}

  run(sim: ShellSim, contacts: readonly SphereContact[], dt: number): void {
    if (dt <= 0) return
    for (let ci = 0; ci < contacts.length; ci++) {
      const c = contacts[ci]!
      if (c.strength <= 0) continue
      let best = -1
      let bestD = Infinity
      if (this.trueVelocity) {
        // By INDEX, which is identity the app does not have. Diagnostic only.
        if (ci < this.last.length) {
          best = ci
          bestD = 0
        }
      } else {
        for (let i = 0; i < this.last.length; i++) {
          const p = this.last[i]!
          const d = (p.x - c.x) ** 2 + (p.y - c.y) ** 2 + (p.z - c.z) ** 2
          if (d < bestD) {
            bestD = d
            best = i
          }
        }
      }
      if (best >= 0 && bestD < SAME_FINGER_M * SAME_FINGER_M) {
        const p = this.last[best]!
        this.v.set(c.x - p.x, c.y - p.y, c.z - p.z).multiplyScalar(1 / dt)
        this.p.set(c.x, c.y, c.z)
        const speed = this.v.length()
        this.offered++
        if (speed >= PICK_SPEED) this.picking++
        if (speed > this.fastest) this.fastest = speed
        this.picked += sim.disturb(this.p, c.radius * PICK_REACH, this.v)
      }
    }
    this.last.length = 0
    for (const c of contacts) this.last.push({ x: c.x, y: c.y, z: c.z })
  }
}

/**
 * A hand that does not hold still.
 *
 * The tracker delivers a new landmark set every 1/TRACKER_HZ seconds and the
 * contact sits where it last put it in between, so the offset is piecewise
 * constant and steps. Deliberately NOT smoothed: `OneEuroFilter` sits between
 * the landmarks and the contacts in the app, and modelling it here would bake a
 * second guess into the rig. The step form is the upper bound of what the
 * tracker can hand `disturbDebris`, and the sweep in `playProbe.test.ts`
 * reports what a smoothed hand does by lowering `jitterMm` instead.
 */
class Jitter {
  /** One per contact: four caliper pairs, two fingertips each. */
  private readonly offset = Array.from({ length: 8 }, () => new Vector3())
  /** The same, with the squeeze-axis component low-passed. See `depthTauMs`. */
  private readonly delivered = Array.from({ length: 8 }, () => new Vector3())
  private readonly along = new Array<number>(8).fill(0)
  private nextAt = 0

  constructor(
    private readonly rand: () => number,
    private readonly amplitude: number,
    private readonly hz: number,
    /**
     * Time constant on the component of the shake that becomes DEPTH, seconds.
     * 0 is the shipping behaviour before `handContacts.ts` filtered closure.
     *
     * This models what the mapper now does and models only that: `settle`
     * smooths the finger GAP, which is the projection of the two fingertips
     * onto the caliper's own axis, and leaves their in-plane position raw
     * because that is the aiming signal. So the axis component is filtered here
     * and the two across it are not.
     */
    private readonly depthTauS = 0,
  ) {}

  at(t: number, index: number, axis?: Vector3, dt = 0): Vector3 {
    if (this.amplitude > 0 && this.hz > 0 && t >= this.nextAt) {
      this.nextAt = t + 1 / this.hz
      for (const o of this.offset) {
        // Isotropic, because a landmark step is a step in the image plane and
        // the caliper's axis has no fixed relation to it. The component along
        // the squeeze axis modulates depth; the components across it drag the
        // fingertip over the coat. Both are what a shaking hand does.
        const z = this.rand() * 2 - 1
        const a = this.rand() * Math.PI * 2
        const r = Math.sqrt(Math.max(0, 1 - z * z))
        o.set(r * Math.cos(a), r * Math.sin(a), z).multiplyScalar(this.amplitude)
      }
    }
    const raw = this.offset[index]!
    if (this.depthTauS <= 0 || !axis) return raw
    // Split the shake into "along the squeeze" and "across it", lag the first
    // and pass the second through untouched.
    const target = raw.dot(axis)
    const k = dt > 0 ? 1 - Math.exp(-dt / this.depthTauS) : 0
    this.along[index] = this.along[index]! + (target - this.along[index]!) * k
    return this.delivered[index]!
      .copy(raw)
      .addScaledVector(axis, this.along[index]! - target)
  }
}

/**
 * Where on the stick this squeeze happens, and along which axis.
 *
 * A bench that squeezes the same spot forever measures one spot. `CAMERA-01` Q7
 * has the player working the object all over it and turning it between
 * episodes, and that is the difference between a coat that stops answering
 * because it is spent and one that stops answering because the load never
 * reaches it. Resampled once per squeeze cycle, never mid-squeeze — a caliper
 * that teleported mid-close would measure a slap.
 */
class Wander {
  private curX = [0, 0, 0, 0]
  private curT = [0, 0, 0, 0]
  private nxtX = [0, 0, 0, 0]
  private nxtT = [0, 0, 0, 0]
  private cycle = -1
  /** Progress along the walk to the next spot, 0 during the squeeze itself. */
  private travel = 0

  constructor(
    private readonly rand: () => number,
    private readonly reachM: number,
  ) {}

  /**
   * The hand WALKS to the next spot during the gap between squeezes rather than
   * teleporting there, and this is not cosmetic. Measured with the teleporting
   * version: `disturbDebris` saw velocities up to 2.09 m/s and picked 8.5 plates
   * per ten seconds out of the jump alone, a quarter of everything the pick path
   * was being credited with. Eighty millimetres over the five-second gap is
   * 16 mm/s, comfortably under PICK_SPEED, so the walk itself picks nothing and
   * the number attributed to picking is the pick path's own.
   */
  update(cycleIndex: number, travel: number): void {
    if (this.reachM <= 0) return
    if (cycleIndex !== this.cycle) {
      if (this.cycle < 0) {
        this.curX = this.curX.map(() => (this.rand() * 2 - 1) * this.reachM)
        this.curT = this.curT.map(() => this.rand() * Math.PI * 2)
      } else {
        this.curX = this.nxtX
        this.curT = this.nxtT
      }
      this.nxtX = this.curX.map(() => (this.rand() * 2 - 1) * this.reachM)
      this.nxtT = this.curT.map(() => this.rand() * Math.PI * 2)
      this.cycle = cycleIndex
    }
    this.travel = travel
  }

  /**
   * Put the hand back in the middle, facing the way it started.
   *
   * Called when a phase that is not `cycles` begins. A `stroke` phase that
   * inherited wherever the last squeeze happened to leave the hand was running
   * its fingertip along a rotated axis 40 mm off the object, and reported that
   * a deliberate stroke picks nothing — which is a rig fault dressed as a
   * finding.
   */
  reset(): void {
    this.curX = [0, 0, 0, 0]
    this.curT = [0, 0, 0, 0]
    this.nxtX = [0, 0, 0, 0]
    this.nxtT = [0, 0, 0, 0]
    this.cycle = -1
    this.travel = 0
  }

  offsetOf(pair: number): number {
    const a = this.curX[pair] ?? 0
    const b = this.nxtX[pair] ?? 0
    return a + (b - a) * this.travel
  }

  /**
   * Squeeze axis in the y-z plane, and the object's half-extent along it.
   *
   * `hy`/`hz` are the object's CURRENT half-extents, not `DEFAULT_STICK`'s.
   * BUTTER_PLASTIC has `recovery90s: Infinity` — it never springs back — so a
   * minute of 12 mm squeezes leaves a permanently smaller stick, and a rig that
   * keeps reaching for the analytic surface presses progressively less and then
   * stops touching it at all. Measured before this: after sixty seconds of play
   * a deliberate stroke picked nothing on one layout, not because there was no
   * coat left but because the fingertip was passing over where the coat used to
   * be. The live app does not have this bug — `handContacts.chordAlong` measures
   * the object's real chord every frame — so the rig had to stop having it too.
   */
  axisOf(pair: number, out: Vector3, hy: number, hz: number): number {
    const a = this.curT[pair] ?? 0
    const b = this.nxtT[pair] ?? 0
    const th = a + (b - a) * this.travel
    const cy = Math.cos(th)
    const cz = Math.sin(th)
    out.set(0, cy, cz)
    // Half-extent of the stick's elliptical cross-section along `out`.
    return 1 / Math.sqrt((cy / hy) ** 2 + (cz / hz) ** 2)
  }
}

/**
 * The play script, in seconds within one cycle.
 *
 * Fitted to `CAMERA-01` Q7 and REFITTED once: the session-average rate is a
 * squeeze every 7 s (twenty-one episodes in video A's 138 s, seven in video B's
 * 56 s), but that average is dominated by the long stretches after the coat is
 * spent. During the collapse itself the player squeezes continuously — A's
 * first caliper closes at 0:23.9, the second at 0:25.6, and it keeps going
 * through 0:28 to 0:32.5. That is a squeeze every ~2 s. A seven-second cycle
 * fits 1.4 squeezes into the ten-second window the collapse actually took, so
 * it was measuring the script rather than the shell.
 */
const CYCLE = { close: 0.4, hold: 1.1, open: 0.5, away: 1.0 }
const CYCLE_LENGTH = CYCLE.close + CYCLE.hold + CYCLE.open + CYCLE.away

/** How fast a fingertip is deliberately run across the coat, m/s. */
export const STROKE_SPEED = 0.15
/** How long a stroke is given to answer. See `platesPickedByDeliberateStroke`. */
const STROKE_SECONDS = 5

/**
 * Depth a `graze` presses in, mm.
 *
 * NOT zero, and this is the one thing about the live contact path that most
 * changes what a gate here means: `handContacts.ts:280` is
 * `if (compression <= 0) return`, so a finger merely resting on the shell emits
 * NO contact at all. There is no such thing in this app as touching without
 * squeezing. A graze is therefore the lightest real hold — a millimetre of
 * compression, the state a player is in while looking at the thing in their
 * hand — and it is the state in which the tracker's shake must take nothing.
 */
const GRAZE_DEPTH_MM = 1
/** Seconds a graze takes to ease off the previous phase's depth. */
const GRAZE_EASE = 0.5

/**
 * Fraction of full depth this gesture asks for at `t`, or -1 for no contact.
 *
 * -1 rather than 0 for the gap between squeezes, because `handContacts` emits
 * nothing at all when the caliper is not compressing. A rig that leaves a
 * zero-depth sphere resting on the object is modelling a contact the app never
 * produces, and `disturbDebris` would then pick with it.
 */
function closure(gesture: Gesture, t: number, rampSeconds: number): number {
  switch (gesture) {
    case 'squeeze':
      return Math.min(1, t / rampSeconds)
    case 'cycles': {
      const u = t % CYCLE_LENGTH
      if (u < CYCLE.close) return u / CYCLE.close
      if (u < CYCLE.close + CYCLE.hold) return 1
      if (u < CYCLE.close + CYCLE.hold + CYCLE.open) {
        return 1 - (u - CYCLE.close - CYCLE.hold) / CYCLE.open
      }
      return -1
    }
    case 'graze':
    case 'stroke':
      return 0
    case 'idle':
      return -1
  }
}

/** How far through the between-squeezes walk we are, 0..1. */
function travelOf(gesture: Gesture, t: number): number {
  if (gesture !== 'cycles') return 1
  const u = t % CYCLE_LENGTH
  const worked = CYCLE.close + CYCLE.hold + CYCLE.open
  return u < worked ? 0 : (u - worked) / CYCLE.away
}

/**
 * Run a scripted session and report what is left of the coat.
 *
 * The loop is main.ts's, in main.ts's order: contacts, `core.step`, the pick
 * pass, `sim.step`. Everything the rig can vary is a named switch, so a
 * contribution can be read off by turning exactly one of them.
 */
export function play(phases: readonly Phase[], opts: PlayOptions = {}): PlayResult {
  const dt = opts.dt ?? PHYSICS_DT
  const seed = opts.seed ?? 4242
  const { shell, core, sim } = build(seed, opts.shardCount ?? LIVE_SHARD_COUNT, dt)
  if (opts.stickiness !== undefined) sim.setStickiness(opts.stickiness)
  sim.setClingHold(opts.clingHold ?? 'majority')
  sim.setPickRule(opts.pickRule ?? 'flake')

  const n = shell.shards.length
  const picker = new Picker(opts.trueVelocity ?? false)
  // A separate stream from the layout RNG, so changing the jitter cannot change
  // which plates the shell was built with.
  const jitter = new Jitter(
    seeded(seed ^ 0x5eed),
    (opts.jitterMm ?? JITTER_MM) / 1000,
    opts.trackerHz ?? TRACKER_HZ,
    (opts.depthTauMs ?? CLOSURE_TAU_MS) / 1000,
  )
  const wander = new Wander(seeded(seed ^ 0x0a11), (opts.wanderMm ?? 0) / 1000)
  const pick = opts.pick ?? true

  const c = new Vector3()
  const boxHalf = new Vector3()
  const axis = new Vector3()
  const contacts: SphereContact[] = []
  const results: PhaseResult[] = []
  const fallenPerSecond: number[] = []

  let elapsed = 0
  let fallenBefore = 0
  let pickedBefore = 0
  let nextSecond = 1

  for (const phase of phases) {
    const depth = (phase.depthMm ?? opts.depthMm ?? 8) / 1000
    const steps = Math.round(phase.seconds / dt)
    if (phase.gesture !== 'cycles') wander.reset()
    for (let f = 0; f < steps; f++) {
      const t = f * dt
      contacts.length = 0
      // Follow the object. It is plastic and it stays where it is put.
      if (!core.componentBox(0, c, boxHalf)) {
        core.centroid(c)
        boxHalf.set(DEFAULT_STICK.length / 2, DEFAULT_STICK.halfHeight, DEFAULT_STICK.halfDepth)
      }
      const half = boxHalf.x
      // A graze EASES to its depth from wherever the previous phase left the
      // hand. Stepping straight from a 12 mm squeeze to a 1 mm hold is an 11 mm
      // jump in one frame, which is 1.3 m/s of perfectly deliberate-looking
      // motion — and it picked a plate, on a rig whose whole job here is to
      // show that holding still picks none.
      const close =
        phase.gesture === 'graze'
          ? (GRAZE_DEPTH_MM / (phase.depthMm ?? opts.depthMm ?? 8)) +
            (1 - GRAZE_DEPTH_MM / (phase.depthMm ?? opts.depthMm ?? 8)) *
              Math.max(0, 1 - t / GRAZE_EASE)
          : closure(phase.gesture, t, opts.closeSeconds ?? RAMP_STEPS * dt)
      // `cycles` only. A phase with no cycles has no moment at which the hand
      // would move on, and advancing the wander through one teleported the
      // caliper mid-graze — which then read as the pick path firing during a
      // hold, on a rig built to measure exactly that.
      if (phase.gesture === 'cycles') {
        wander.update(Math.floor(t / CYCLE_LENGTH), travelOf(phase.gesture, t))
      }

      if (close >= 0) {
        const stroke = phase.gesture === 'stroke'
        // A deliberate stroke slides one fingertip along the stick's axis and
        // reverses at the ends, so the gesture is a scrub rather than a single
        // pass that runs off the end and never touches anything again.
        const travel = stroke
          ? (Math.abs((((STROKE_SPEED * (elapsed + t)) / half + 1) % 4) - 2) - 1) * half
          : 0
        // The caliper: opposed fingertips, exactly as `handContacts.ts:292`
        // places them. One live hand runs TWO of these at once.
        const nPairs = stroke ? 1 : (opts.pairs ?? 1)
        for (let pair = 0; pair < nPairs; pair++) {
          const extent = wander.axisOf(pair, axis, boxHalf.y, boxHalf.z)
          // A caliper cannot press deeper than the object is thick, and the
          // shipped cap says how much thinner than that: `MAX_DEPTH * 2` is
          // 12 mm against a pristine half-extent of 18.4, so 0.65 of it. The
          // object is plastic and keeps the dent, so holding the RATIO is what
          // keeps a late squeeze a squeeze — a fixed 12 mm against a stick that
          // has been worked down to 10 mm half-thickness is two fingertips
          // passing through each other, and it took the coat from 39.0 plates
          // left at sixty seconds to 12.5.
          const d = stroke
            ? 0.001
            : Math.min(depth, (extent * LIVE_MAX_DEPTH_MM) / 1000 / DEFAULT_STICK.halfHeight) *
              close
          const along = (nPairs === 1 ? 0 : (pair - (nPairs - 1) / 2) * PAIR_OFFSET) +
            wander.offsetOf(pair)
          for (let side = 0; side < (stroke ? 1 : 2); side++) {
            const sign = side === 0 ? 1 : -1
            const j = jitter.at(elapsed + t, pair * 2 + side, axis, dt)
            const reach = sign * (extent + CONTACT_R - d)
            contacts.push({
              x: c.x + along + travel + j.x,
              y: c.y + axis.y * reach + j.y,
              z: c.z + axis.z * reach + j.z,
              radius: CONTACT_R,
              strength: 1,
              balanced: true,
            })
          }
        }
      }

      core.step(dt, contacts)
      if (pick) picker.run(sim, contacts, dt)
      sim.step(dt)

      while (elapsed + t >= nextSecond) {
        fallenPerSecond.push(sim.fallenCount)
        nextSecond++
      }
    }
    elapsed += phase.seconds

    const fallen = sim.fallenCount
    results.push({
      ...phase,
      fallen,
      fallenHere: fallen - fallenBefore,
      pickedHere: picker.picked - pickedBefore,
      openBonds: sim.openBondCount,
      crackedAttached: sim.crackedCount,
    })
    fallenBefore = fallen
    pickedBefore = picker.picked
  }

  return {
    total: n,
    attached: n - sim.fallenCount,
    fallen: sim.fallenCount,
    picked: picker.picked,
    openBonds: sim.openBondCount,
    crackedAttached: sim.crackedCount,
    seconds: elapsed,
    phases: results,
    fallenPerSecond,
    pickingShare: picker.offered > 0 ? picker.picking / picker.offered : 0,
    fastestContact: picker.fastest,
  }
}

/**
 * THE lifetime metric: plates still on the object after `seconds` of play.
 *
 * "Play" is the `cycles` script — squeeze, let go, come back — at the working
 * depth, with the tracker shaking the hand throughout. A number from a single
 * seed is noise here for the same reason `releaseProbe` says it is, so this
 * takes the mean over the four probe seeds.
 */
export function platesAttachedAfter(seconds: number, opts: PlayOptions = LIVE_HAND): number {
  let sum = 0
  for (const seed of PLAY_SEEDS) {
    sum += play([{ gesture: 'cycles', seconds }], { ...opts, seed }).attached
  }
  return sum / PLAY_SEEDS.length
}

/** Plates left on the object per seed, for reporting the spread behind the mean. */
export function platesAttachedBySeed(seconds: number, opts: PlayOptions = LIVE_HAND): number[] {
  return PLAY_SEEDS.map((seed) => play([{ gesture: 'cycles', seconds }], { ...opts, seed }).attached)
}

/**
 * Plates the tracker's shake takes off ON ITS OWN, over `seconds`.
 *
 * The shell is crazed first, by a deliberate squeeze, because measuring this on
 * a pristine coat measures nothing: with no cracked plates there is nothing for
 * `disturb` to find and the answer is 0 whatever the pick path does. What the
 * gate is for is the state the recordings actually show — a coat cracked all
 * over, a hand holding the object, and the counters climbing anyway.
 *
 * AND IT IS THE EXCESS OVER A STEADY HAND, not the raw count, because the raw
 * count measures something else. Measured: the same thirty-second hold loses up
 * to 10 plates on one layout with the shake switched OFF — pieces the preceding
 * squeeze had already parted, finally letting go as the object relaxes under a
 * light hold. None of those are the tracker's doing, and a gate that counted
 * them would be asking the pick path to answer for the release rule. Nothing is
 * hidden by this: what the steady hand loses is measured too, by
 * `platesLostWhileHeld`, and both are reported.
 */
export function platesLostToJitterAlone(seconds: number, opts: PlayOptions = LIVE_HAND): number {
  let worst = 0
  for (const seed of PLAY_SEEDS) {
    const shaken = heldLoss(seconds, { ...opts, seed })
    const steady = heldLoss(seconds, { ...opts, seed, jitterMm: 0 })
    worst = Math.max(worst, shaken - steady)
  }
  return worst
}

/** What a light hold costs with a perfectly steady hand. The other half. */
export function platesLostWhileHeld(seconds: number, opts: PlayOptions = LIVE_HAND): number {
  let worst = 0
  for (const seed of PLAY_SEEDS) {
    worst = Math.max(worst, heldLoss(seconds, { ...opts, seed, jitterMm: 0 }))
  }
  return worst
}

/**
 * Plates the PICK PATH takes during a shaky hold. The part of the shake's cost
 * that lives in this file.
 *
 * The rest of it does not, and the number says so: the same hold loses plates
 * to the RELEASE rule as well, because a 6 mm landmark step is 6 mm of contact
 * depth as well as 6 mm across the coat, so a hand the player believes is
 * holding still is poking the object several millimetres deep ten times a
 * second. That is the contact path — `handContacts.ts` turns finger separation
 * into depth, and `main.ts` feeds it — and it cannot be answered from here.
 */
export function platesPickedWhileHeld(seconds: number, opts: PlayOptions = LIVE_HAND): number {
  let worst = 0
  for (const seed of PLAY_SEEDS) {
    worst = Math.max(worst, heldRun(seconds, { ...opts, seed }).phases[1]!.pickedHere)
  }
  return worst
}

function heldLoss(seconds: number, opts: PlayOptions): number {
  return heldRun(seconds, opts).phases[1]!.fallenHere
}

function heldRun(seconds: number, opts: PlayOptions): PlayResult {
  return play(
    [
      { gesture: 'squeeze', seconds: 2 },
      { gesture: 'graze', seconds },
    ],
    opts,
  )
}

/**
 * Plates a deliberate stroke picks off a crazed coat. The main verb of the
 * reference footage, and the thing any fix to the pick path must not remove.
 *
 * FIVE SECONDS, not three, and the difference is the measurement rather than
 * the gesture. `PICK_VELOCITY_TAU` is half a second and the stroke reverses at
 * each end of a 115 mm stick every 0.77 s, so a good part of any short window is
 * spent with the average still climbing. Measured after a full minute of play,
 * plates taken per layout: 3 s reads 4, 2, 3, 0 and 5 s reads 4, 2, 6, 3, while
 * 8 s adds nothing at all over 5. Three seconds was reporting that the toy had
 * stopped answering when what had happened is that it had not been asked for
 * long enough.
 */
export function platesPickedByDeliberateStroke(opts: PlayOptions = LIVE_HAND): number {
  let least = Infinity
  for (const seed of PLAY_SEEDS) {
    const r = play(
      [
        { gesture: 'squeeze', seconds: 2 },
        { gesture: 'stroke', seconds: STROKE_SECONDS },
      ],
      { ...opts, seed, jitterMm: 0 },
    )
    least = Math.min(least, r.phases[1]!.fallenHere)
  }
  return least
}

/**
 * Does the toy still answer after a minute? The complaint, as a number.
 *
 * `CAMERA-01` Q7: video A spends its last 44 seconds and video B its last 23
 * with every shell counter frozen — the player squeezing, and nothing at all
 * happening. Plates left on the object is only half of that; the other half is
 * whether any of them can still be got at. This runs the full minute of play
 * and THEN strokes the coat, and reports the worst seed.
 */
export function platesPickedAfterAMinute(opts: PlayOptions = LIVE_HAND): number {
  let least = Infinity
  for (const seed of PLAY_SEEDS) {
    const r = play(
      [
        { gesture: 'cycles', seconds: 60 },
        { gesture: 'stroke', seconds: STROKE_SECONDS },
      ],
      { ...opts, seed },
    )
    least = Math.min(least, r.phases[1]!.fallenHere)
  }
  return least
}

/**
 * The same, layout by layout, over EIGHT seeds instead of four.
 *
 * `platesPickedAfterAMinute` reports the worst layout, on the argument that a
 * stroke which works on three of four is a stroke that does not work. The
 * intent is right; the statistic is not usable, and the cross below is why.
 * Picks by layout, after sixty seconds of play:
 *
 * | stroke | depthTau | eight layouts        | min of 4 | min of 8 | mean |
 * |--------|----------|----------------------|----------|----------|------|
 * | 3 s    | 0 ms     | 4,2,3,0,1,0,0,3      | 0        | 0        | 1.63 |
 * | 3 s    | 90 ms    | 3,0,0,5,0,3,0,0      | 0        | 0        | 1.38 |
 * | 5 s    | 0 ms     | 4,2,6,3,2,0,0,3      | **2**    | 0        | 2.50 |
 * | 5 s    | 90 ms    | 6,0,0,13,0,3,2,0     | 0        | 0        | 3.00 |
 * | 8 s    | 0 ms     | 4,2,6,3,6,1,0,6      | 2        | 0        | 3.50 |
 * | 8 s    | 90 ms    | 6,0,0,13,0,3,2,0     | 0        | 0        | 3.00 |
 *
 * The minimum is 0 in EVERY cell once the fifth layout is included, including
 * every "before" cell. The four probe seeds simply never contained a dead
 * layout — so a bound on the minimum was passing on luck, and it did that both
 * before and after the closure filter landed.
 *
 * What the same table says about the filter is the opposite of what a minimum
 * said: at the corrected 5 s stroke the mean goes UP, 2.50 to 3.00, and the
 * per-layout scatter is 0 to 13. A quantity with that spread cannot be gated on
 * one tail.
 */
export function platesPickedAfterAMinuteBySeed(opts: PlayOptions = LIVE_HAND): number[] {
  return [...PLAY_SEEDS, 5, 1234, 808, 60613].map(
    (seed) =>
      play(
        [
          { gesture: 'cycles', seconds: 60 },
          { gesture: 'stroke', seconds: STROKE_SECONDS },
        ],
        { ...opts, seed },
      ).phases[1]!.fallenHere,
  )
}

/** The sixteen-cell habit, for the switch matrix. Never quote one seed. */
export function formatPlay(rows: Array<{ label: string; r: PlayResult }>): string {
  const lines = ['case                      total  fallen  picked  by-rule  attached  open  cracked']
  for (const { label, r } of rows) {
    lines.push(
      [
        label.padEnd(24),
        String(r.total).padStart(5),
        String(r.fallen).padStart(7),
        String(r.picked).padStart(7),
        String(r.fallen - r.picked).padStart(8),
        String(r.attached).padStart(9),
        String(r.openBonds).padStart(5),
        String(r.crackedAttached).padStart(8),
      ].join(' '),
    )
  }
  return lines.join('\n')
}
