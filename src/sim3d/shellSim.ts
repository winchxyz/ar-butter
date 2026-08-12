/**
 * Fracture over the shard graph, driven by the deforming core.
 *
 * The causal chain, which is the entire point of the rewrite:
 *
 *   contact -> CORE LATTICE deforms -> rigid plates riding it move apart and
 *   tilt -> bond strain crosses a Weibull threshold -> a RING grows to the size
 *   the coating asks for and cuts its own boundary -> union-find finds the
 *   component cut free -> it becomes a rigid body and falls
 *
 * Nothing here is a texture. A "crack" is two plates that are no longer bonded
 * and have physically moved apart; what shows between them is the core.
 *
 * Two behaviours come straight from frame-stepping real footage:
 *
 * 1. **A crack appears at full length in ONE frame.** Paraffin's terminal crack
 *    speed is ~93-139 m/s, so 100 mm takes 0.7-1.1 ms — a twentieth of a frame,
 *    and no 30 fps footage ever catches one half-way. The flood completes within
 *    a single step; only the gap opening is animated, by the core deforming.
 * 2. **Cracks terminate on existing cracks at ~90°.** A crack stops dead when it
 *    meets an earlier one rather than crossing it, which is why the network is
 *    full of T-junctions and has almost no Y-branches.
 *
 * Two strain subtleties, each of which shattered the whole shell on contact
 * before being fixed: bending is measured as deviation from the REST angle (the
 * stick is curved, so adjacent plates already sit ~46° apart untouched), and
 * sample points are taken at plate MID-THICKNESS to match how rest lengths were
 * measured (sampling the base surface instead leaves ~4% membrane strain at
 * rest, already double the fracture threshold).
 */
import { Matrix4, Quaternion, Vector3 } from 'three'
import type { CoatingMaterial } from '../materials/presets'
import { surfaceNormal } from './chart'
import { PHYSICS_DT, type CoreLattice, type LatticeBinding } from './core'
import type { Debris } from './debris'
import type { Shell } from './shell'
import { surfacePoint, type StickShape } from './stickGeometry'

/** Load above which a bond counts as audibly working. */
const STRAINED_AT = 0.5
/**
 * Bonds that may open in ONE physics step, across every ring.
 *
 * Traced under a sustained fingertip before this existed, the count went from
 * single digits at 0.20 s to about 430 by 0.50 s — the entire coating gone in
 * three tenths of a second, with the object barely moved. That is not a crack,
 * it is a disappearance, and it is most of "оно сразу ломается все".
 *
 * The cascade was structural rather than a tuning slip, and a budget is the
 * brake. It buys the thing the toy is actually for: at 3 per step the same 430
 * bonds take about 1.2 s, long enough to hear each one. Re-verified unchanged
 * under the ring router — it is what paces a sheet's boundary being cut.
 */
const MAX_OPEN_PER_STEP = 3
/**
 * Steps a ring may sit unable to cut before a new one may start elsewhere.
 * Twelve is a tenth of a second — long enough for a stalled cut to resume as a
 * squeeze tightens, short enough that working a fresh spot still answers.
 * Re-verified unchanged under the ring router.
 */
const FRONT_PATIENCE = 12
/**
 * Rings cutting at once: one per contact of a two-fingered squeeze.
 *
 * A running ring keeps right of way — a second only starts once every live one
 * has arrested — so this is headroom rather than a parallelism budget.
 */
const MAX_RINGS = 2
/**
 * Hard ceiling on a ring's plate count, and NOT the runaway brake. Measured at
 * 12 mm/5 s, seeds 4242/7, with growth otherwise uncapped:
 *
 *   girthCap 1.0,  maxPlates 64  ->  62 / 44 plates   <- the whole coat
 *   girthCap 1.0,  maxPlates 16  ->  30 / 29          <- maxPlates alone does NOT brake it
 *   girthCap 0.25, maxPlates 16  ->   6 /  2
 *   girthCap 0.25, maxPlates 64  ->   6 /  2
 *
 * GIRTH_CAP is the brake. This is only a bound on the work per step.
 */
const MAX_RING_PLATES = 16
/**
 * How far around the stick one ring may reach, in turns.
 *
 * The stick is a tube, and on a tube a CIRCUMFERENTIAL cut separates while a
 * longitudinal one does not: a ring that wraps the girth slices the coat into a
 * band and frees an entire end. That is the runaway, and it is a topological
 * fact rather than a tuning accident, so the cap is on girth specifically and
 * not on size (see the sweep on MAX_RING_PLATES above).
 *
 * 0.20 tightens 12 mm to 6,8,4,7 at the cost of 6 mm falling to 6,2,2,5 — that
 * is the lever if 20 plates ever proves too much in the hand.
 */
const GIRTH_CAP = 0.30

/**
 * Fatigue: how a bond remembers having been loaded.
 *
 * Without this the shell is perfectly brittle elasticity with NO memory, and the
 * consequence is a feel bug rather than a reachability one. The shell is fully
 * destructible — a dense 9x12 sweep at 6 mm opens all 444 bonds — but a single
 * spot yields everything it will ever yield on the first press. Measured, five
 * presses at the same place and depth open 19 bonds, then 19, 19, 19, 19,
 * because an identical press reproduces an identical strain field and nothing
 * records that the survivors were ever loaded. The natural human gesture, work
 * the patch you started, produces literally zero progress.
 *
 * The law is Miner-linear in the load ratio above a floor:
 *
 *   D += dt * brittle * (load - floor) / (1 - floor) / FATIGUE_TIME
 *
 * with `load` the NOMINAL strain/threshold, never fed back through D. Kachanov's
 * accelerating form (s/(1-D)) was measured and rejected: it collapses the whole
 * population into a single batch, taking 19 bonds to 21 over sixteen presses,
 * all of them in one press.
 *
 * FLOOR, not exponent, is what makes this safe. The measured strain histogram at
 * the peak of a 6 mm press puts 385 of 444 bonds below 0.1x their own threshold,
 * with nothing at all between 0.6x and 1.0x. A textbook subcritical-growth
 * exponent (Charles law, n = 15-40 for glassy solids) evaluated on the survivors
 * at 0.1-0.6 yields 1e-3 to 1e-9 and would bite on nothing whatsoever. Dropping
 * the exponent to make it bite would instead make the 385 far-field bonds rot
 * during ordinary play. A hard floor decouples the two: below it the rate is
 * EXACTLY zero, not merely small, so the far field is protected by construction
 * and the exponent is then free to be low enough to matter. This is also the one
 * genuinely defensible piece of materials physics here — K_th is real, roughly
 * 0.2-0.5 K_IC for glassy solids. The n = 1 is calibration, not physics.
 */
const FATIGUE_TIME = 1.0
/** Brittle end of the floor. Ductile coatings raise it and so never fatigue. */
const FATIGUE_FLOOR = 0.15
const FATIGUE_FLOOR_DUCTILE = 0.6
/**
 * Cap on accumulated damage. Provably non-binding rather than load-bearing:
 * reaching it without opening needs load < 0.1, which is under the floor and
 * accrues nothing. It exists to keep `threshOf` away from zero.
 */
const MAX_DAMAGE = 0.9
/**
 * Time constant for the rest baseline to follow the object's actual resting
 * shape, seconds, while nothing is touching it.
 *
 * `rebaseline()` captures zero strain ONCE, at load, in one pose. Pick the
 * object up and put it down again and that baseline is stale for the new pose:
 * measured, a 20 mm lift and 12 mm translate leaves a residual of 0.204 of
 * threshold on the hottest closed bond, stable to four decimals over 30 s and
 * never decaying. Three bonds sit above the fatigue floor. Left alone, that is a
 * slow leak that cracks the shell while the player is doing nothing.
 *
 * Physically this is stress relaxation — wax at room temperature is strongly
 * viscoelastic and does not hold a static sub-critical strain indefinitely.
 * Numerically it is the correction for a once-captured baseline. Both readings
 * are true. Two seconds is a compressed stand-in for a much longer real
 * relaxation time; gating it on "nothing is touching" is the coarse way of
 * saying relaxation is slow against a press and fast against how long a toy is
 * left alone. This is the least principled constant in the file.
 */
const TAU_RELAX = 2.0
/**
 * How much faster the baseline follows while the object is held but untouched.
 * Turning something over in your hands is a slow global shape change, which wax
 * meets by creeping rather than cracking.
 */
const HELD_RELAX_SPEEDUP = 20

/**
 * How much of a severed piece has to still be stuck for the piece to stay on.
 *
 * `majority` — a piece goes once fewer than half its plates cling. `any` — one
 * clinging plate anchors the whole piece, which is what shipped before the ring
 * router. The two are OPPOSITE FUNCTIONS OF SIZE at a fixed cling probability
 * p: `any` holds a k-plate piece with probability 1-(1-p)^k, which rises to 1
 * with size, while `majority` holds it with P(Binomial(k,p) >= k/2), which for
 * p < 0.5 falls to 0 with size. At the shipped p = 0.35 they part company
 * exactly where the ring router put the pieces.
 *
 * This is a switch and not a knob because the two were measured against each
 * other; see `playProbe.ts` and the numbers in NEXT.md §4.
 */
export type ClingHold = 'majority' | 'any'

/**
 * What a moving contact takes off the coat.
 *
 * `flake` — one piece per pick, the nearest, and only for a fingertip whose
 * AVERAGED velocity clears PICK_SPEED. `sweep` — every cracked plate inside the
 * reach, on any contact above PICK_SPEED, which is what shipped and what turned
 * a 10 Hz tracker's shake into a harvester. Kept switchable for the same reason
 * `ClingHold` is: the two were measured against each other, and the number that
 * says so has to stay reproducible.
 */
export type PickRule = 'flake' | 'sweep'

/**
 * What `ShellSim` remembers about one fingertip between calls to `disturb`.
 *
 * It has to remember anything at all because contacts carry no identity —
 * `main.ts` rebuilds the array every substep and matches by nearest neighbour
 * to get a velocity out of them — and because the single most useful fact about
 * a fingertip, whether it is going anywhere, cannot be read from one frame of
 * a signal that arrives at a twelfth of the frame rate.
 */
interface PickAnchor {
  /** Where it was last seen. Used only to match it to itself next call. */
  x: number
  y: number
  z: number
  /** Velocity averaged over PICK_VELOCITY_TAU. THE hand speed. */
  vx: number
  vy: number
  vz: number
  /** Where it last took a flake, and whether it has taken one at all. */
  lx: number
  ly: number
  lz: number
  lifted: boolean
}

export const SHARD_INTACT = 0
/**
 * Unbonded from at least one neighbour, but still riding the core.
 *
 * This state is the whole of M4, and its absence is why every capture in this
 * project so far shows wax PEELING OFF IN SHEETS with not one visible crack
 * line. The old code had two states and assigned FALLING the instant a group of
 * plates was cut free, so a plate went from perfect to gone between frames and
 * the fracture network — the best-engineered thing in the build — was never
 * once on screen.
 *
 * A cracked plate stays trilinearly bound to the core and keeps riding it, so a
 * REAL geometric gap opens between it and its neighbours as the core deforms
 * underneath. That is a crack you can see, with wax still attached either side.
 */
export const SHARD_CRACKED = 1
export const SHARD_FALLING = 2

/**
 * Gap at which a cracked plate finally lets go, metres.
 *
 * Left at 1.5. Raising it is the obvious lever on how long the coat lasts and it
 * measures well on that alone — 3.5 mm takes sixty seconds of play from 38.3
 * plates left to 51.0 — but it is bought from the wrong account: the same sweep
 * takes `releaseProbe`'s largest unaided release at 8 mm/2 s from 5,9,20,6 to
 * 11,0,0,6, i.e. two of four layouts stop releasing a sheet at all. A static
 * squeeze does not open 3.5 mm of boundary gap, so the piece the ring router
 * cut is left sitting there. Lifetime has to come from somewhere that is not the
 * sheet.
 */
const GAP_TO_FALL = 0.002

/**
 * How hard a fingertip has to be moving to knock a plate loose, m/s.
 *
 * Below this a contact resting on the shell is just a press; above it, it is a
 * pick. Set so that deliberately dragging a finger across the surface picks,
 * and holding still while the object settles under it does not.
 *
 * IT DOES NOT DO THAT ON ITS OWN, and the reason is that the speed it is handed
 * is not a hand speed. `main.ts:770` divides the change in contact position by
 * PHYSICS_DT — one 120 Hz step — while the tracker delivers new landmarks at
 * 10 Hz (`CAMERA-01` Q2, read off the HUD on every sampled frame of both
 * recordings). So a fingertip that is merely shaking sits still for eleven steps
 * and then jumps a whole tracker interval's worth in one, and 6 mm in 1/120 s
 * reads as 0.72 m/s. Measured on the play rig: with the shake turned off, the
 * pick path fires on ZERO of 1200 contact-steps of an ordinary squeeze — the
 * caliper closes 12 mm in 0.4 s, which is 0.030 m/s and under this line — and
 * with the shake turned on it fires on 7.9 % of them and takes 78.5 of 90
 * plates in ten seconds, which is CAMERA-01's 84 to within the layout spread.
 * Every pick in the live app is aliasing.
 *
 * SO BOTH THE QUANTITY AND THE LINE MOVED. The quantity is now the velocity
 * averaged over PICK_VELOCITY_TAU, which is a hand speed rather than a sampling
 * artefact; and the line is 0.09 rather than 0.05, because measured on that
 * quantity an ordinary squeeze is not far below the old one:
 *
 *   the tracker's shake, averaged      ~0.023 m/s
 *   the caliper closing                 0.030      12 mm in 0.4 s
 *   both at once                       ~0.053      <- clears 0.05. It leaked.
 *   a deliberate stroke                 0.150
 *
 * 0.05 was chosen against instantaneous speed and there was never a version of
 * this that worked, because closing two fingers on something IS motion — the
 * separation is between 0.053 and 0.150 and nothing else. Measured at 0.05 with
 * the averaging in place, sixty seconds of play still picked 49 of 90 plates.
 * At 0.09 the same minute picks 9.5, a thirty-second shaky hold picks 0, and a
 * deliberate stroke still lifts flakes — see `playProbe.test.ts`.
 */
export const PICK_SPEED = 0.09
/**
 * Averaging time for a contact's velocity before PICK_SPEED is applied to it,
 * seconds.
 *
 * THE fix, and it is one line of arithmetic. A shake and a stroke are not
 * separable by instantaneous speed at all — the tracker hands both to
 * `disturb` as the same 0.72 m/s spike once every twelve steps — but they are
 * trivially separable by MEAN velocity, because a shake is zero-mean and a
 * stroke is not. Averaging the VECTOR rather than the magnitude is what does
 * it:
 *
 *   the tracker's shake     6 mm steps in random directions   -> ~0.02 m/s
 *   the caliper closing     12 mm in 0.4 s                    ->  0.030 m/s
 *   a deliberate stroke     15 mm per tracker update          ->  0.150 m/s
 *
 * HOW LONG IS SET BY THE CONTACT COUNT, and that is the one place this file
 * had to be made to outlive the hand model. The shake's average is a random
 * walk, so its magnitude falls as the window lengthens — roughly the per-update
 * 0.06 m/s over the square root of the updates in the window — and the chance of
 * a spurious pick is a TAIL of that, once per contact. More fingertips, more
 * rolls of the same dice. Measured, plates picked during a twenty-second shaky
 * hold, against caliper pairs (two spheres each):
 *
 *          1 pair   2 pairs   3 pairs   4 pairs    a deliberate stroke
 *   0.35     0         0         2         9         8, 2, 3, 12
 *   0.50     0         0         0         0         1, 2, 3,  3
 *   0.70     0         0         0         0         0, 0, 1,  0   <- gesture dead
 *
 * 0.35 was tuned against today's four contacts and would have broken the moment
 * the hand grew or shrank; 0.70 averages the gesture away with the noise. Half a
 * second holds from two spheres to eight, which brackets both the twelve
 * `handContacts` can produce today and the fewer-than-six the capsule rig is
 * expected to.
 *
 * TWO EARLIER ATTEMPTS ARE RECORDED HERE because they are the obvious ones and
 * both died on measurement. Raising PICK_SPEED cannot work at all: the spike is
 * 0.72 m/s and no threshold under that survives a stroke. Requiring net
 * DISPLACEMENT from a low-passed anchor is the next idea and it is unstable —
 * the line has to clear a squeeze-plus-shake at ~16 mm and stay under a stroke
 * at ~30 mm, and every value between either leaked (20 mm still picked 29 of 90
 * plates in a minute) or killed the gesture outright (24 mm picked 0). It also
 * has to sit under whatever radius says "same fingertip", which a fast hand then
 * exceeds, orphaning its own anchor and starting over. Mean velocity has none of
 * those couplings.
 */
const PICK_VELOCITY_TAU = 0.5
/**
 * How far the fingertip must move between one flake and the next, metres.
 *
 * A pace, not a discriminator — PICK_VELOCITY_TAU is the discriminator. Without
 * it a stroke satisfies the speed test on every one of the 120 steps per second
 * it is moving, and takes 120 flakes a second. One plate at the shipped
 * 90-plate layout is about 12 mm across, and that is the honest unit: to lift
 * the next flake you have to be over it.
 */
const PICK_SPACING = 0.012
/**
 * How far apart two contacts have to be to be different fingertips, metres.
 * The same 30 mm `main.ts:768` uses to decide the same question.
 *
 * Sharing one is no longer harmful, which is why this can simply be the app's
 * own number: an anchor now carries a VELOCITY, and the two fingertips of one
 * caliper are moving together, so a shared anchor holds the right answer for
 * both. The displacement version could not say that — there, sharing was the
 * whole bug.
 */
const PICK_ANCHOR_MATCH = 0.03
/**
 * Fingertips tracked at once.
 *
 * THE ONE NUMBER HERE THAT THE HAND MODEL CAN INVALIDATE, so it is set above
 * both models rather than to either. Today `handContacts` can put up to twelve
 * independent `SphereContact`s on the object — five fingertips per hand through
 * two caliper pairs, plus palms — and the hand-body work replacing them with a
 * capsule rig expects fewer than six. Eight would have been right for the
 * second and would thrash on the first: an over-full list evicts the oldest
 * anchor, and a fingertip whose anchor was evicted comes back with no history,
 * which is the one state in which this file cannot tell a shake from a stroke.
 *
 * Sixteen is above both. It is a ceiling and not a tuning: nothing about the
 * behaviour changes while the list is not full, so raising it cannot cost
 * anything and lowering it can.
 */
const MAX_PICK_ANCHORS = 16

/** How hard a pick throws what it dislodges. */
const PICK_IMPULSE = 0.35

/**
 * What made the noise.
 *
 * `crack` is a bond opening — the dry tk-tk-krrk of wax crazing, and until now
 * the only thing that made any sound at all. `pick` is a plate being levered off
 * the butter, which is a different event physically (adhesion tearing, not
 * brittle fracture) and should be duller and wetter. `land` is a chip hitting
 * the tray, which the research calls one of the two signature sounds of the
 * whole trend, and which was already being detected and thrown away.
 */
export type FractureKind = 'crack' | 'pick' | 'land'

export interface FractureEvent {
  position: Vector3
  energy: number
  areaMm2: number
  kind: FractureKind
}

interface ShardBinding {
  centre: LatticeBinding
  alongU: LatticeBinding
  alongV: LatticeBinding
}

/**
 * A crack that carries the piece it is cutting.
 *
 * The whole of the sheet fix is in this shape. A crack used to be a TIP with a
 * heading, and a tip traces a path: it can arrest anywhere, and a curve that
 * arrests can never close on itself, so what the router painted was a mesh —
 * measured, 84 open bonds forming 117 junctions and 40 independent cycles, not
 * one of which enclosed a region. It perforated plates individually instead of
 * drawing a line around a group of them.
 *
 * Track the REGION instead and the closure comes for free: the front is the
 * entire boundary of a connected plate set, which is a closed curve by
 * construction. There is no chirality to supply and no tail to find. The plate
 * graph was never the constraint — hand-opening exactly the 14 boundary bonds
 * of a real 6-plate blob detaches all six, and the boundary-to-internal ratio
 * improves as the piece grows.
 */
interface Ring {
  /** Plates the ring is cutting free. */
  inside: number[]
  /** Membership test for `inside`, which is scanned per bond per step. */
  mark: Set<number>
  areaMm2: number
  /** Bonds with EXACTLY ONE endpoint inside — the closed curve itself. */
  boundary: number[]
  /** Steps since this ring last opened anything. */
  idle: number
  /** v of the plate the ring nucleated on; the girth extent is measured from it. */
  anchorV: number
  /** Extent in v reached either side of the anchor, in turns. */
  vMin: number
  vMax: number
}

/**
 * The share of a part-cut ring's boundary load still carried by its survivors.
 *
 * This is the invention, and it is a statics identity rather than a knob: cut
 * `open` of a ring's `total` boundary bonds and the ones still closed carry the
 * load the whole ring used to carry, so each of them is effectively `1/share`
 * times as loaded as the nominal field says. Testing against `thresh * share`
 * is that, rearranged.
 *
 * It is what carries a cut across the quarter-of-threshold ground the old tip
 * died on, and it needs no gain and no floor — hence the pure unit test that
 * pins it at 1, 0.5 and 0.05.
 */
export function share(open: number, total: number): number {
  return total > 0 ? 1 - open / total : 0
}

/** Signed circumferential offset in turns, folded to [-0.5, 0.5). */
function wrapTurns(dv: number): number {
  return dv - Math.round(dv)
}

export class ShellSim {
  readonly frames: Float32Array
  readonly shardState: Uint8Array
  /**
   * Area a ring grows toward before it starts closing its own cut, mm².
   *
   * `flakeAreaMm2` has been authored in every coating since the material system
   * landed and was read by NOTHING until this. It is a real, calibrated,
   * monotone knob — measured at 8 mm/3 s over seeds 4242/7/99, plates released
   * and area released:
   *
   *   target 100  ->  0 /  4 /  2      0 /  266 /  206 mm²
   *   target 200  ->  3 /  7 /  3    271 /  427 /  226
   *   target 400  ->  6 /  8 /  6    444 /  472 /  461   <- tracks within ~15%
   *   target 700  -> 10 / 13 / 10    715 /  791 /  827   <- still tracks
   *   target 1200 -> 17 / 38 / 15   1279 / 3171 / 1220   <- leaks past the girth cap
   *
   * The other presets differentiate for free: CHOCOLATE 500 throws slabs,
   * SUGAR_GLASS 12 and NAIL_POLISH 14 give sub-plate chips, SOFT_WAX 0 never
   * grows a ring at all, which is what that negative control is for.
   */
  private readonly flakeTargetMm2: number
  private readonly parent: Int32Array
  private readonly bindings: ShardBinding[] = []

  /** Deformed mid-thickness sample and normal per shard. */
  private readonly defPos: Float32Array
  private readonly defNrm: Float32Array

  /**
   * Irreversible fatigue damage per bond, 0..MAX_DAMAGE. Public because the
   * renderer should eventually show it — a bond at 0.74 currently looks exactly
   * like a pristine one, so without a visual the whole mechanic reads only as
   * "somewhat more bonds open".
   */
  readonly bondDamage: Float32Array
  /** Highest nominal load ratio each bond has ever seen. */
  readonly bondPeak: Float32Array

  /**
   * Per-plate: does this one cling to the butter instead of dropping off?
   *
   * A clinging plate still cracks and still parts from its neighbours — the
   * crack network is identical — it simply never lets go on its own. It comes
   * away only when the player picks at it. This is what the reference footage
   * actually shows most of the time: a shell that crazes all over and sits
   * there, held on by whatever the wax stuck to, until someone works a piece
   * off with a fingernail.
   */
  private readonly cling: Uint8Array
  /** 0 = every plate drops freely, 1 = none drop unless picked at. */
  private stickiness: number
  /** Which adhesion rule decides whether a severed piece leaves. See ClingHold. */
  private clingHold: ClingHold = 'majority'
  /** What a moving contact takes. See PickRule. */
  private pickRule: PickRule = 'flake'

  /** 1 - ductility. Soft wax at 0.80 fatigues five times slower than hard wax. */
  private readonly brittle: number
  /** Load ratio below which fatigue is exactly zero, not merely slow. */
  private readonly fatigueFloor: number

  /**
   * Plates that are FALLING, or cut free of the main coat but still clinging.
   *
   * Recomputed at the top of every step, before seed selection, and it is what
   * stops a severed-but-clinging piece owning the sim forever: its interior
   * bonds stay closed and hot and would otherwise win seed selection on every
   * step for the rest of the session.
   */
  private readonly freed: Uint8Array
  /** Component sizes, reused by markFreed so a step allocates nothing. */
  private readonly compSize: Int32Array
  /** Live cuts. Each carries the piece it is freeing. */
  private rings: Ring[] = []
  /** One per fingertip in play. See `trackContact`. */
  private pickAnchors: PickAnchor[] = []

  readonly events: FractureEvent[] = []
  /** Reused every frame; one entry per live piece of the core. */
  private readonly boxPool: Array<{ centre: Vector3; half: Vector3; quat: Quaternion }> = []
  private readonly obstacleBoxes: Array<{ centre: Vector3; half: Vector3; quat: Quaternion }> = []

  /**
   * @param random the debris RNG, and ONLY the debris RNG.
   *
   * Everything about WHICH plates break is already deterministic — the bond
   * strengths are drawn once by `Shell` from its own injectable generator, and
   * `shellSim.ts:1520` picks its jitter off the shard index on purpose. What was
   * not was the velocity a released piece leaves with, six `Math.random()`
   * calls that made a replay diverge the moment anything fell off. Defaults to
   * `Math.random` so every existing caller is unchanged; `main.ts` passes one.
   */
  constructor(
    private readonly shell: Shell,
    private readonly shape: StickShape,
    private readonly coating: CoatingMaterial,
    private readonly core: CoreLattice,
    private readonly debris: Debris | null = null,
    private readonly random: () => number = Math.random,
  ) {
    const n = shell.shards.length
    this.frames = new Float32Array(n * 16)
    this.shardState = new Uint8Array(n)
    this.parent = new Int32Array(n)
    this.defPos = new Float32Array(n * 3)
    this.defNrm = new Float32Array(n * 3)
    this.bondDamage = new Float32Array(shell.bondA.length)
    this.bondPeak = new Float32Array(shell.bondA.length)
    this.freed = new Uint8Array(n)
    this.compSize = new Int32Array(n)

    const ductility = Math.max(0, Math.min(1, coating.ductility))
    this.flakeTargetMm2 = Math.max(0, coating.flakeAreaMm2)
    this.brittle = 1 - ductility
    this.fatigueFloor = FATIGUE_FLOOR + FATIGUE_FLOOR_DUCTILE * ductility

    // `adhesion` is documented in every preset as "bond strength to the core,
    // decides when a cracked plate lets go" and until now was read by nothing at
    // all. It is the natural default for stickiness, and it differentiates the
    // coatings for free: sugar glass at 0.15 showers off, soft wax at 0.85
    // stays on almost entirely.
    this.cling = new Uint8Array(n)
    this.stickiness = Math.max(0, Math.min(1, coating.adhesion))

    // Bind three points per shard once, at load. Two offsets are enough to
    // recover a full orientation from the deformed lattice.
    const d = 0.004
    for (const s of shell.shards) {
      const p = surfacePoint(s.u, s.v, shape, new Vector3())
      const nrm = surfaceNormal(s.u, s.v, shape, new Vector3())
      const tu = surfacePoint(Math.min(1, s.u + 0.01), s.v, shape, new Vector3()).sub(p).normalize()
      const tv = new Vector3().crossVectors(nrm, tu).normalize()
      this.bindings.push({
        centre: core.bind(p.x, p.y, p.z),
        alongU: core.bind(p.x + tu.x * d, p.y + tu.y * d, p.z + tu.z * d),
        alongV: core.bind(p.x + tv.x * d, p.y + tv.y * d, p.z + tv.z * d),
      })
    }

    this.reset()
  }

  reset(): void {
    this.shardState.fill(SHARD_INTACT)
    this.shell.bondOpen.fill(0)
    // rebaseline() calls reset(), so clearing here is what guarantees the
    // load-time settle cannot bake fatigue into a shell the player has not
    // touched. settle() only steps the core and never calls sim.step(), so
    // nothing accrues during it in any case; this is the belt.
    this.bondDamage.fill(0)
    this.bondPeak.fill(0)
    this.rollCling()
    this.rings = []
    this.pickAnchors = []
    this.freed.fill(0)
    for (let i = 0; i < this.shell.shards.length; i++) this.parent[i] = i
    this.events.length = 0
    this.debris?.reset()
    this.sampleAll()
    this.updateFrames()
  }

  /**
   * Let the core sag into its gravity-loaded shape, then call THAT zero strain.
   *
   * Without this the object destroys itself before the player touches it. The
   * lattice is built at its analytic rest shape and placed exactly touching the
   * tray, so switching gravity on lands the whole weight on the contact nodes in
   * a single step: measured, the body sagged 1.86 mm over two frames before
   * rebounding to its 1.23 mm equilibrium, and that overshoot alone opened 48
   * bonds and dropped 39 plates on frame two. By frame ten it had stabilised at
   * 105 cracks and 78 fallen plates, all of it from a transient nobody saw.
   *
   * Settling first fixes the spike. Re-baselining fixes the other half of it:
   * `bondRest`/`bondRestTheta` come from the pristine analytic surface, so the
   * settled shape would otherwise read as ~0.57 mm of permanent strain forever,
   * quietly eating most of the crack budget and leaving the shell far more
   * fragile than the material authored. A real dipped squishy is coated while it
   * sits, so its zero-strain state IS the loaded one.
   *
   * Note this steps the core. Call it once at load, before the first sim step.
   */
  settle(seconds = 0.5): void {
    // PHYSICS_DT, not an arbitrary one: the resting shape depends on the
    // timestep, so a baseline captured at a different dt from the one the game
    // runs at is a baseline for a body of a different shape. Settling at 1/120
    // and then running at 1/60 left 0.42 mm of unaccounted sag, which opened 80
    // bonds in the first quarter-second.
    const steps = Math.round(seconds / PHYSICS_DT)
    for (let i = 0; i < steps; i++) this.core.step(PHYSICS_DT, [])
    this.rebaseline()
  }

  /** Adopt the core's current deformed shape as the shell's zero-strain state. */
  rebaseline(): void {
    this.sampleAll()
    const shell = this.shell
    for (let b = 0; b < shell.bondA.length; b++) {
      const a = shell.bondA[b]!
      const c = shell.bondB[b]!
      const dx = this.defPos[a * 3]! - this.defPos[c * 3]!
      const dy = this.defPos[a * 3 + 1]! - this.defPos[c * 3 + 1]!
      const dz = this.defPos[a * 3 + 2]! - this.defPos[c * 3 + 2]!
      const len = Math.sqrt(dx * dx + dy * dy + dz * dz)
      if (len > 1e-9) shell.bondRest[b] = len

      const dot =
        this.defNrm[a * 3]! * this.defNrm[c * 3]! +
        this.defNrm[a * 3 + 1]! * this.defNrm[c * 3 + 1]! +
        this.defNrm[a * 3 + 2]! * this.defNrm[c * 3 + 2]!
      shell.bondRestTheta[b] = Math.acos(Math.max(-1, Math.min(1, dot)))
    }
    this.reset()
  }

  /** Read every attached shard's frame off the deformed lattice. */
  private sampleAll(): void {
    const half = this.coating.thicknessMm / 2000
    for (let i = 0; i < this.shell.shards.length; i++) {
      // CRACKED plates still ride the core; only FALLING ones have left it.
      if (this.shardState[i] === SHARD_FALLING) continue
      const b = this.bindings[i]!
      this.core.sample(b.centre, _p)
      this.core.sample(b.alongU, _t)
      this.core.sample(b.alongV, _t2)

      _t.sub(_p)
      _t2.sub(_p)
      _n.crossVectors(_t, _t2).normalize()
      if (!Number.isFinite(_n.x) || _n.lengthSq() < 0.5) {
        surfaceNormal(this.shell.shards[i]!.u, this.shell.shards[i]!.v, this.shape, _n)
      }
      // Plates sit ON the core, so the sample must be at mid-thickness.
      _p.addScaledVector(_n, half)

      const i3 = i * 3
      this.defPos[i3] = _p.x
      this.defPos[i3 + 1] = _p.y
      this.defPos[i3 + 2] = _p.z
      this.defNrm[i3] = _n.x
      this.defNrm[i3 + 1] = _n.y
      this.defNrm[i3 + 2] = _n.z
    }
  }

  /** Advance one frame. The core must already have been stepped THIS frame. */
  step(dt: number): FractureEvent[] {
    // NOT cleared here. `disturb()` runs between steps — main.ts calls it after
    // core.step and before sim.step — so clearing on entry silently discarded
    // every pick sound before anyone could hear it. The contract is "everything
    // that has happened since the last step", and the drain is at the end.
    this.openBudget = MAX_OPEN_PER_STEP
    this.sampleAll()
    // Fatigue accrues only while something is actually pressing. This is the
    // primary guard and it is exact rather than a margin: with no contact the
    // damage increment is not small, it is zero, so an idle or merely
    // hand-held object cannot decay no matter how long it is left.
    const pressed = this.core.activeContactCount > 0
    // Held but not pressed is the third case, and leaving it out is why merely
    // turning the butter over cracked it. Measured: one hand carrying it about
    // for four seconds opened 8 bonds, which is a firm grab crazing the coat and
    // fair enough — but two hands ROTATING it, with no squeeze at all, went 8 ->
    // 19 -> 39 -> 75 and shed two plates. "Я же хочу его покрутить, посмотреть."
    //
    // Wax is strongly viscoelastic: it cracks under fast strain and creeps under
    // slow. Turning something over in your hands is slow, so the coat follows
    // instead of failing. The baseline chases six times faster while the object
    // is held and untouched, which is that creep — and it does nothing at all
    // when a finger is actually pressing, so squeezing still breaks it.
    if (!pressed) this.relaxBaseline(dt, this.core.gripCount > 0 ? HELD_RELAX_SPEEDUP : 1)
    this.evaluateBonds(dt, pressed)
    this.updateComponents()
    if (this.debris?.ready) {
      // Keep a stand-in collider under each PIECE of the object so debris can
      // rest against it rather than sinking through — or, once the butter has
      // been torn, resting on a box stretched across the gap between halves.
      //
      // ORIENTED, because the object is routinely turned now: a world-aligned
      // box around a rolled stick measures up to 1.65x its volume and stands
      // 5.4 mm proud of a 30 mm thickness, so wax settles on air above it.
      this.obstacleBoxes.length = 0
      for (let comp = 0; comp < this.core.componentCount; comp++) {
        const slot =
          this.boxPool[this.obstacleBoxes.length] ??
          (this.boxPool[this.obstacleBoxes.length] = {
            centre: new Vector3(),
            half: new Vector3(),
            quat: new Quaternion(),
          })
        if (this.core.componentBox(comp, slot.centre, slot.half, slot.quat)) {
          this.obstacleBoxes.push(slot)
        }
      }
      this.debris.syncObstacles(this.obstacleBoxes, this.core.componentGeneration)
      this.debris.step(dt, (shardIndex, p, q) => {
        _m.compose(p, q, _one).toArray(this.frames, shardIndex * 16)
        // Remember where physics last had it. THE fix for pieces that landed on
        // the tray and then vanished back onto the object: `detach` sets the
        // rest transform to the BREAK POINT, `Debris.step` retires a body the
        // moment it falls asleep, and `updateFrames` then rebuilds a retired
        // shard's matrix from that stale rest transform. So every piece that
        // successfully settled teleported back up to the stick and froze there,
        // one frame after coming to rest. The tray was never empty because
        // nothing reached it — it was empty because everything left again.
        const s = this.shell.shards[shardIndex]!
        s.restPosition.copy(p)
        s.restQuaternion.copy(q)
      })

      // The click of a chip hitting the tray. `Debris` has been detecting these
      // from the speed collapse since it was written and nothing ever read the
      // array — the detection was done and the sound was simply never made.
      //
      // The landing's own `areaMm2` is the whole PIECE, which for a released
      // sheet is six plates' worth; falling back to the shard is what makes a
      // stubbed or single-plate landing still sound like something. A big slab
      // has to land like a big slab or the sheets are inaudible.
      for (const l of this.debris.landings) {
        const s = this.shell.shards[l.shardIndex]
        if (!s) continue
        this.events.push({
          position: s.restPosition.clone(),
          energy: Math.max(0.05, Math.min(1, l.speed / 0.6)),
          areaMm2: l.areaMm2 > 0 ? l.areaMm2 : s.areaMm2,
          kind: 'land',
        })
      }
    }
    this.updateFrames()

    if (!this.events.length) return EMPTY_EVENTS
    const out = this.events.slice()
    this.events.length = 0
    return out
  }

  private strainOf(b: number): number {
    const shell = this.shell
    const a = shell.bondA[b]!
    const c = shell.bondB[b]!
    const dx = this.defPos[a * 3]! - this.defPos[c * 3]!
    const dy = this.defPos[a * 3 + 1]! - this.defPos[c * 3 + 1]!
    const dz = this.defPos[a * 3 + 2]! - this.defPos[c * 3 + 2]!
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz)
    const rest = shell.bondRest[b]!
    const membrane = Math.abs((len - rest) / rest)

    const dot =
      this.defNrm[a * 3]! * this.defNrm[c * 3]! +
      this.defNrm[a * 3 + 1]! * this.defNrm[c * 3 + 1]! +
      this.defNrm[a * 3 + 2]! * this.defNrm[c * 3 + 2]!
    const theta = Math.acos(Math.max(-1, Math.min(1, dot)))
    const h = this.coating.thicknessMm / 1000
    // Deviation from rest — the stick's own curvature is not strain.
    const bend = ((h / 2) * Math.abs(theta - this.shell.bondRestTheta[b]!)) / rest
    return membrane + bend
  }

  /** A bond's working threshold: its Weibull draw, eroded by fatigue. */
  private threshOf(b: number): number {
    return this.shell.bondThresh[b]! * (1 - this.bondDamage[b]!)
  }

  private evaluateBonds(dt: number, pressed: boolean): void {
    const shell = this.shell
    const rate = (dt * this.brittle) / (1 - this.fatigueFloor) / FATIGUE_TIME
    // BEFORE seed selection: which plates are already cut free. See `freed`.
    this.markFreed()
    let seed = -1
    let worst = 0
    let peak = 0
    let strained = 0
    for (let b = 0; b < shell.bondA.length; b++) {
      if (shell.bondOpen[b]) continue
      const a = shell.bondA[b]!
      const c = shell.bondB[b]!
      // Only FALLING plates are excluded. A bond between a CRACKED plate and an
      // intact one MUST still be breakable, or a crack could never spread past
      // the first plate it damaged.
      if (this.shardState[a] === SHARD_FALLING || this.shardState[c] === SHARD_FALLING) continue

      const strain = this.strainOf(b)
      // NOMINAL ratio — deliberately not fed back through the accumulated
      // damage. The Kachanov form strain/(thresh*(1-D)) accelerates, and
      // measured it drags the whole population over the line together: sixteen
      // presses took 19 bonds to 21, every one of them in a single press. Linear
      // in the undamaged threshold keeps the survivors on a ladder.
      const load = strain / shell.bondThresh[b]!
      if (pressed && load > this.fatigueFloor) {
        this.bondDamage[b] = Math.min(
          MAX_DAMAGE,
          this.bondDamage[b]! + rate * (load - this.fatigueFloor),
        )
      }
      if (load > this.bondPeak[b]!) this.bondPeak[b] = load
      if (load > peak) peak = load
      if (load > STRAINED_AT) strained++

      // ZOMBIE FALL-THROUGH.
      //
      // The seed is the SINGLE HOTTEST closed bond. Once a piece has been
      // severed but has not fallen — the common case, since release needs a
      // 1.5 mm gap and a fingertip poke rarely opens one — its interior bonds
      // stay closed and stay hot and can win seed selection indefinitely.
      // Refusing to nucleate on them wastes the step; skipping them HERE lets
      // selection fall through to the next best bond.
      //
      // MEASURED ON THIS TREE, refuse-and-abort against fall-through, twelve
      // 6 mm pokes at one spot, final open bonds and the 12-poke rise:
      //
      //   seed 4242   abort 135 / rise 39     fall-through 135 / rise 40
      //   seed 7      abort 136 / rise 66     fall-through 147 / rise 62
      //
      // Worth having and no more than that. RING-PLAN.md measured this as the
      // difference between a ladder that climbs and one flat at 99 forever, and
      // THAT DOES NOT REPRODUCE HERE — rings persist across steps and keep
      // cutting whether or not nucleation is blocked, so a blocked seed costs a
      // nucleation rather than the whole sim. The plan was written against the
      // pre-widening tree; do not quote its figure.
      //
      // Note the placement: after fatigue, before selection. A zombie's bonds
      // are still carrying load and must still remember it.
      if (this.freed[a] && this.freed[c]) continue
      // Same fall-through, for the same reason, on a bond that is already some
      // live ring's business. Returning early from `nucleate` instead starves
      // the sim: the hottest bond is usually right beside the running cut, so
      // measured, seed 4242 at 8 mm fell from 147 open bonds to 47 — the seed
      // was consumed every step by a plate no new ring was allowed to claim.
      if (this.ringOwns(a) && this.ringOwns(c)) continue

      const excess = strain - this.threshOf(b)
      if (excess > worst) {
        worst = excess
        seed = b
      }
    }
    this._peakLoad = peak
    this._strainedCount = strained

    // GROW, then CUT, then decide whether anywhere else may start.
    //
    // The order is the design. Growing first dilutes `share` — annexing a plate
    // adds boundary bonds faster than the cut opens them — so a young ring
    // holds its bar near the full threshold and only collapses it once the
    // piece has reached the size the coating asks for. Cutting first would
    // sever the seed plate on its own, and a ring cannot annex across a bond it
    // has already opened, so it would sterilise its own ground.
    for (const r of this.rings) {
      const grew = this.growRing(r)
      r.idle = this.runRing(r) > 0 || grew ? 0 : r.idle + 1
    }

    // A ring is DONE when nothing on its boundary can still be cut, and
    // ARRESTED when it has opened nothing for FRONT_PATIENCE steps. A running
    // ring keeps right of way; an arrested one steps aside for a fresh spot.
    this.rings = this.rings.filter((r) => this.canCut(r))
    const arrested = this.rings.every((r) => r.idle >= FRONT_PATIENCE)
    if (arrested && this.rings.length >= MAX_RINGS) {
      // Nothing is running and there is no room. Retire the stalest, or working
      // a fresh spot would never answer again.
      let stalest = 0
      for (let i = 1; i < this.rings.length; i++) {
        if (this.rings[i]!.idle > this.rings[stalest]!.idle) stalest = i
      }
      this.rings.splice(stalest, 1)
    }
    if (seed >= 0 && !shell.bondOpen[seed] && arrested && this.rings.length < MAX_RINGS) {
      this.nucleate(seed)
    }
  }

  /**
   * Mark every plate that is no longer part of the main coat.
   *
   * Union-find over the CLOSED bonds; the largest component is what is still on
   * the butter and everything else has been cut free, whether or not it has
   * physically let go yet.
   */
  private markFreed(): void {
    const shell = this.shell
    const n = shell.shards.length
    for (let i = 0; i < n; i++) this.parent[i] = i
    for (let b = 0; b < shell.bondA.length; b++) {
      if (shell.bondOpen[b]) continue
      const a = shell.bondA[b]!
      const c = shell.bondB[b]!
      if (this.shardState[a] === SHARD_FALLING || this.shardState[c] === SHARD_FALLING) continue
      this.union(a, c)
    }
    const size = this.compSize
    size.fill(0)
    for (let i = 0; i < n; i++) {
      if (this.shardState[i] === SHARD_FALLING) continue
      size[this.findRoot(i)]!++
    }
    let mainRoot = -1
    let mainSize = -1
    for (let i = 0; i < n; i++) {
      if (size[i]! > mainSize) {
        mainSize = size[i]!
        mainRoot = i
      }
    }
    for (let i = 0; i < n; i++) {
      this.freed[i] =
        this.shardState[i] === SHARD_FALLING || this.findRoot(i) !== mainRoot ? 1 : 0
    }
  }

  /**
   * Is this plate already part of a different live cut?
   *
   * RINGS ARE DISJOINT, and that is what makes "no open bond inside a ring"
   * true by construction rather than usually. Without it, ring A's interior
   * bond can sit on ring B's boundary — exactly one endpoint in B — and B cuts
   * straight through the middle of the piece A is carrying. Measured before the
   * check, that happened on every seed; after it, zero.
   */
  private ownedElsewhere(plate: number, self: Ring | null): boolean {
    for (const r of this.rings) {
      if (r !== self && r.mark.has(plate)) return true
    }
    return false
  }

  /** Is this plate inside any live cut at all? */
  private ringOwns(plate: number): boolean {
    return this.ownedElsewhere(plate, null)
  }

  /** Mean load over a plate's closed bonds — how hot the ground under it is. */
  private plateLoad(i: number): number {
    const shell = this.shell
    let sum = 0
    let n = 0
    for (const b of shell.bondsOf(i)) {
      if (shell.bondOpen[b]) continue
      sum += this.strainOf(b) / shell.bondThresh[b]!
      n++
    }
    return n > 0 ? sum / n : 0
  }

  /**
   * Start a one-plate ring at the hotter end of the hottest bond.
   *
   * One plate is a legitimate closed curve — every bond of a single plate has
   * exactly one endpoint inside it — so the invariant holds from the first
   * step and `growRing` only ever has to preserve it.
   */
  private nucleate(seed: number): void {
    const shell = this.shell
    const a = shell.bondA[seed]!
    const c = shell.bondB[seed]!
    // Both guards prefer the usable endpoint rather than refusing the bond:
    // a seed is scarce, and a bond with one good end is a fine place to start.
    const okA = !this.freed[a] && !this.ringOwns(a) && this.shardState[a] !== SHARD_FALLING
    const okC = !this.freed[c] && !this.ringOwns(c) && this.shardState[c] !== SHARD_FALLING
    if (!okA && !okC) return
    let pick: number
    if (!okA) pick = c
    else if (!okC) pick = a
    else pick = this.plateLoad(a) >= this.plateLoad(c) ? a : c

    const shard = shell.shards[pick]!
    const ring: Ring = {
      inside: [pick],
      mark: new Set([pick]),
      areaMm2: shard.areaMm2,
      boundary: Array.from(shell.bondsOf(pick)),
      idle: 0,
      anchorV: shard.v,
      vMin: 0,
      vMax: 0,
    }
    this.rings.push(ring)
  }

  /**
   * Annex at most one plate, toward the area the coating asks for.
   *
   * One per step is deliberate: at 120 Hz a five-plate piece assembles in 42 ms,
   * which is well inside one frame of what the player sees, while leaving the
   * cut a step-by-step pace to answer the load with.
   */
  private growRing(r: Ring): boolean {
    if (r.areaMm2 >= this.flakeTargetMm2 || r.inside.length >= MAX_RING_PLATES) return false
    const shell = this.shell
    let best = -1
    let bestScore = -Infinity
    let bestDv = 0
    const considered = new Set<number>()

    for (const b of r.boundary) {
      const q = r.mark.has(shell.bondA[b]!) ? shell.bondB[b]! : shell.bondA[b]!
      if (r.mark.has(q) || considered.has(q)) continue
      considered.add(q)
      if (this.freed[q] || this.shardState[q] === SHARD_FALLING) continue
      if (this.ownedElsewhere(q, r)) continue

      // THE CUT IS A CURVE, NOT A MESH — and this line is what makes that true
      // by construction rather than by hoping. Annexing a plate that is already
      // cut off from the piece would leave an open bond INSIDE the ring, which
      // is exactly the perforation the old router produced: on HEAD, 43 of its
      // 84 open bonds sat inside the damage rather than around it.
      let cutFromPiece = false
      let inLoad = 0
      let outLoad = 0
      let degree = 0
      for (const nb of shell.bondsOf(q)) {
        degree++
        const other = shell.bondA[nb] === q ? shell.bondB[nb]! : shell.bondA[nb]!
        if (r.mark.has(other)) {
          if (shell.bondOpen[nb]) {
            cutFromPiece = true
            break
          }
          inLoad += this.strainOf(nb) / shell.bondThresh[nb]!
        } else {
          outLoad += this.strainOf(nb) / shell.bondThresh[nb]!
        }
      }
      if (cutFromPiece || degree === 0) continue

      // Girth cap. See GIRTH_CAP: on a tube this is the difference between a
      // flake and losing an entire end of the coat.
      const dv = wrapTurns(shell.shards[q]!.v - r.anchorV)
      if (Math.max(r.vMax, dv) - Math.min(r.vMin, dv) > GIRTH_CAP) continue

      // Load pulling the plate AWAY from the piece, minus load holding it in.
      // A plate whose outward bonds are the loaded ones is one the material is
      // already trying to part from its surroundings.
      const score = (outLoad - inLoad) / degree
      if (score > bestScore) {
        bestScore = score
        best = q
        bestDv = dv
      }
    }
    if (best < 0) return false

    r.inside.push(best)
    r.mark.add(best)
    r.areaMm2 += shell.shards[best]!.areaMm2
    r.vMin = Math.min(r.vMin, bestDv)
    r.vMax = Math.max(r.vMax, bestDv)

    // Rebuild the curve. A bond of the annexed plate that led outside cannot
    // already be on the boundary — it had neither endpoint inside — so this
    // cannot double-count.
    const next: number[] = []
    for (const b of r.boundary) {
      if (r.mark.has(shell.bondA[b]!) && r.mark.has(shell.bondB[b]!)) continue
      next.push(b)
    }
    for (const b of shell.bondsOf(best)) {
      if (r.mark.has(shell.bondA[b]!) && r.mark.has(shell.bondB[b]!)) continue
      next.push(b)
    }
    r.boundary = next
    return true
  }

  /**
   * Cut the ring's own boundary, against the ligament share.
   *
   * Every closed boundary bond over `thresh * share` opens, biggest excess
   * first, until the step's budget runs out. This is the mechanism that
   * replaces TIP_RELIEF (0.55 on any bond beside an open one, undirected and
   * therefore just as happy to eat a sheet from the inside): the relief is now
   * local to a ring's own boundary and is derived, not chosen.
   */
  private runRing(r: Ring): number {
    const shell = this.shell
    let open = 0
    for (const b of r.boundary) if (shell.bondOpen[b]) open++
    const bar = share(open, r.boundary.length)

    const ready: Array<{ b: number; excess: number }> = []
    for (const b of r.boundary) {
      if (shell.bondOpen[b]) continue
      const a = shell.bondA[b]!
      const c = shell.bondB[b]!
      if (this.shardState[a] === SHARD_FALLING || this.shardState[c] === SHARD_FALLING) continue
      const excess = this.strainOf(b) - this.threshOf(b) * bar
      if (excess > 0) ready.push({ b, excess })
    }
    if (!ready.length) return 0
    ready.sort((p, q) => q.excess - p.excess)

    let opened = 0
    for (const cand of ready) {
      if (this.openBudget <= 0) break
      this.openBond(cand.b)
      opened++
    }
    return opened
  }

  /** Is there anything left on this ring's boundary that could still be cut? */
  private canCut(r: Ring): boolean {
    const shell = this.shell
    for (const b of r.boundary) {
      if (shell.bondOpen[b]) continue
      if (this.shardState[shell.bondA[b]!] === SHARD_FALLING) continue
      if (this.shardState[shell.bondB[b]!] === SHARD_FALLING) continue
      return true
    }
    return false
  }

  /** Open one bond and make the noise for it. */
  private openBond(b: number): void {
    const shell = this.shell
    const a = shell.bondA[b]!
    shell.bondOpen[b] = 1
    this.openBudget--

    const strain = this.strainOf(b)
    const thresh = this.threshOf(b)
    this.events.push({
      position: new Vector3(
        this.defPos[a * 3]!,
        this.defPos[a * 3 + 1]!,
        this.defPos[a * 3 + 2]!,
      ),
      // Clamped BELOW as well as above. The ligament share lets a bond open at
      // well under its nominal threshold, and the old expression went negative
      // — measured minima of 0.161 against a comment claiming a 0.3 floor. The
      // clamp also buys the audio split for free: a bond that goes because its
      // neighbours went lands near the floor as a quiet tick, while one that is
      // genuinely overloaded keeps its energy and snaps.
      energy: Math.max(0.05, Math.min(1, (strain / thresh - 1) * 0.8 + 0.3)),
      areaMm2: shell.shards[a]!.areaMm2,
      kind: 'crack',
    })
  }

  /** DEV: the live cuts, for the ring-invariant gates. */
  get liveRings(): ReadonlyArray<{
    inside: readonly number[]
    boundary: readonly number[]
    areaMm2: number
    girthTurns: number
  }> {
    return this.rings.map((r) => ({
      inside: r.inside,
      boundary: r.boundary,
      areaMm2: r.areaMm2,
      girthTurns: r.vMax - r.vMin,
    }))
  }

  private _peakLoad = 0
  private _strainedCount = 0

  /**
   * How close the most-loaded intact bond is to going, as a fraction of its
   * threshold. 1 means it is about to break.
   *
   * This is the anticipation tell, and it is a measurement rather than a
   * prediction — which is why it works where prediction did not. An earlier
   * attempt tried to forecast a crack 750-1500 ms ahead and could not: the
   * events are Weibull-scattered and genuinely not knowable that far out. But
   * the SHELL ALREADY KNOWS how loaded it is, every step, and wax under load
   * really does creak before it snaps. Sonifying the state costs nothing and
   * lands the cracks on top of a rising tension instead of out of silence.
   */
  get peakLoad(): number {
    return this._peakLoad
  }

  /** How many intact bonds are carrying real load. Sets how broad the creak is. */
  get strainedCount(): number {
    return this._strainedCount
  }

  /** Bonds still allowed to open this step. Refilled by step(). */
  private openBudget = MAX_OPEN_PER_STEP

  /**
   * Let the rest baseline follow the object's actual resting shape.
   *
   * Only while untouched, and never for a bond that has already opened:
   * `updateComponents` measures a crack's width as |delta| - bondRest against
   * GAP_TO_FALL, so relaxing an open bond's rest length would chase the gap
   * closed and no plate would ever fall.
   */
  private relaxBaseline(dt: number, speedup = 1): void {
    const shell = this.shell
    const k = Math.min(1, (dt * speedup) / TAU_RELAX)
    for (let b = 0; b < shell.bondA.length; b++) {
      if (shell.bondOpen[b]) continue
      const a = shell.bondA[b]!
      const c = shell.bondB[b]!
      if (this.shardState[a] === SHARD_FALLING || this.shardState[c] === SHARD_FALLING) continue

      const dx = this.defPos[a * 3]! - this.defPos[c * 3]!
      const dy = this.defPos[a * 3 + 1]! - this.defPos[c * 3 + 1]!
      const dz = this.defPos[a * 3 + 2]! - this.defPos[c * 3 + 2]!
      const len = Math.sqrt(dx * dx + dy * dy + dz * dz)
      if (len > 1e-9) shell.bondRest[b] = shell.bondRest[b]! + (len - shell.bondRest[b]!) * k

      const dot =
        this.defNrm[a * 3]! * this.defNrm[c * 3]! +
        this.defNrm[a * 3 + 1]! * this.defNrm[c * 3 + 1]! +
        this.defNrm[a * 3 + 2]! * this.defNrm[c * 3 + 2]!
      const theta = Math.acos(Math.max(-1, Math.min(1, dot)))
      shell.bondRestTheta[b] = shell.bondRestTheta[b]! + (theta - shell.bondRestTheta[b]!) * k
    }
  }

  /**
   * Promote plates through INTACT -> CRACKED -> FALLING.
   *
   * "Largest component wins" is gone. Losing a bond makes a plate CRACKED, not
   * airborne: it keeps riding the core and the seam between it and its
   * neighbours opens as real parallax. Only once that gap is wide enough does
   * the piece actually come away — which is what the reference footage shows,
   * where cracked plates sit in place rocking and clicking until something
   * picks at them.
   */
  private updateComponents(): void {
    const shell = this.shell
    const n = shell.shards.length

    for (let b = 0; b < shell.bondA.length; b++) {
      if (!shell.bondOpen[b]) continue
      const a = shell.bondA[b]!
      const c = shell.bondB[b]!
      if (this.shardState[a] === SHARD_INTACT) this.shardState[a] = SHARD_CRACKED
      if (this.shardState[c] === SHARD_INTACT) this.shardState[c] = SHARD_CRACKED
    }

    // COMPONENTS over the bonds that are still closed.
    //
    // Detachment used to be per plate, and that put a hard ceiling on what the
    // toy could ever produce: a plate left alone when all of its own bonds
    // opened, so nothing bigger than one ~11 mm chip could come off, ever. The
    // reference footage is mostly large first-break plates and coherent sheets
    // that peel. RESEARCH-04 section 4 rules out cell isolation for exactly this
    // reason, and the union-find that fixes it has been allocated in this file
    // and never read since it was written.
    //
    // Plates joined by a closed bond are one piece by definition. The largest
    // such piece is the coat still on the butter; anything else has genuinely
    // come away, however many plates it holds.
    for (let i = 0; i < n; i++) this.parent[i] = i
    for (let b = 0; b < shell.bondA.length; b++) {
      if (shell.bondOpen[b]) continue
      const a = shell.bondA[b]!
      const c = shell.bondB[b]!
      if (this.shardState[a] === SHARD_FALLING || this.shardState[c] === SHARD_FALLING) continue
      this.union(a, c)
    }

    const size = new Int32Array(n)
    for (let i = 0; i < n; i++) {
      if (this.shardState[i] === SHARD_FALLING) continue
      size[this.findRoot(i)]!++
    }
    let mainRoot = -1
    let mainSize = -1
    for (let i = 0; i < n; i++) {
      if (size[i]! > mainSize) {
        mainSize = size[i]!
        mainRoot = i
      }
    }

    // Widest gap anywhere on a piece's boundary, and whether any of its plates
    // clings. One clinging plate anchors the whole sheet, which is what makes
    // the sticky modes read as wax that has cracked all over and stayed put.
    const widest = new Float64Array(n)
    const clings = new Int32Array(n)
    const cracked = new Uint8Array(n)
    for (let i = 0; i < n; i++) {
      if (this.shardState[i] === SHARD_FALLING) continue
      const root = this.findRoot(i)
      if (this.cling[i]) clings[root]!++
      if (this.shardState[i] === SHARD_CRACKED) cracked[root] = 1
      for (const b of shell.bondsOf(i)) {
        if (!shell.bondOpen[b]) continue
        const a = shell.bondA[b]!
        const c = shell.bondB[b]!
        const other = a === i ? c : a
        if (this.shardState[other] === SHARD_FALLING) continue
        const dx = this.defPos[i * 3]! - this.defPos[other * 3]!
        const dy = this.defPos[i * 3 + 1]! - this.defPos[other * 3 + 1]!
        const dz = this.defPos[i * 3 + 2]! - this.defPos[other * 3 + 2]!
        const gap = Math.sqrt(dx * dx + dy * dy + dz * dz) - shell.bondRest[b]!
        if (gap > widest[root]!) widest[root] = gap
      }
    }

    // GROUPED BY COMPONENT, because a released sheet is ONE body.
    //
    // This loop used to call detach() per plate, and that alone was enough to
    // ship chips however well the cut enclosed a region: detach gives each
    // plate its own 0.04-0.09 m/s pop along its own normal and its own random
    // spin on three axes, so a six-plate sheet separated into six chips on the
    // frame it left the object. Every size gate would still have passed and
    // nobody could have seen it.
    const byRoot = new Map<number, number[]>()
    for (let i = 0; i < n; i++) {
      if (this.shardState[i] !== SHARD_CRACKED) continue
      const root = this.findRoot(i)
      if (root === mainRoot) continue
      // Adhesion holds a piece in PROPORTION, not absolutely.
      //
      // One clinging plate used to anchor a whole component, and that is why
      // sheets never came off however well the crack enclosed them. It is
      // arithmetic: hard wax clung at 0.35 when this was written, so the chance
      // a 24-plate component contains no clinging plate at all is 0.65^24, about
      // two in ten thousand — and at today's 0.45 it is 0.55^24, one in a
      // hundred thousand. The argument gets stronger, not weaker.
      // Measured on the shipping build, the largest component of a squeeze was
      // 24 plates with a widest boundary gap of 4.25 mm against a GAP_TO_FALL of
      // 1.5 — long past ready to leave — and held by six of its own plates.
      //
      // Real adhesion fails progressively, and a big sheet has leverage a single
      // plate does not: the parted majority peels the stuck minority off. A
      // component goes when fewer than half of it is still stuck. At full
      // stickiness every plate clings, the fraction is 1, and nothing leaves
      // unaided — which is what that mode is for.
      if (this.clingHold === 'any' ? clings[root]! > 0 : clings[root]! * 2 >= size[root]!) continue
      if (!cracked[root]) continue
      // EVERY piece has to have visibly parted first, one plate included.
      //
      // The exemption that used to sit here — "a piece of one plate with no
      // closed bonds left is held by adhesion alone and goes as soon as the core
      // stops supporting it" — is true about adhesion and wrong about what the
      // player sees, because it is the single-plate case that carries the coat
      // away. Measured on the play rig (`playProbe.ts`, 90 plates, a 12 mm
      // caliper, four layout seeds, sixty seconds of squeezing), A/B with the
      // pick path already fixed — plates still on the object, and in brackets
      // what the release rule dropped:
      //
      //   adhesion   singles exempt    gap for all
      //     0.35      28.5 (54.8)      39.0 (44.3)
      //     0.45      38.5 (45.3)      45.8 (38.0)
      //     0.55      48.8 (36.5)      53.5 (31.8)
      //
      // Nothing about the exemption was load-bearing for a SHEET, and the same
      // sweep says so: `releaseProbe`'s largest unaided release at 8 mm/2 s
      // reads 5,9,20,6 either way at both 0.35 and 0.45, because a multi-plate
      // piece already had to open the gap. The exemption's entire effect was to
      // let the one case that produces most of the loss leave without showing
      // the player anything, and removing it costs the sheet nothing.
      //
      // It does narrow what `setStickiness(0)` promises: plates still drop
      // freely, but only once they have parted. See the gate that says so.
      if (widest[root]! <= GAP_TO_FALL) continue
      let group = byRoot.get(root)
      if (!group) byRoot.set(root, (group = []))
      group.push(i)
    }
    for (const group of byRoot.values()) {
      if (group.length === 1) this.detach(group[0]!)
      else this.release(group)
    }
  }

  /**
   * Take a whole component off the object as one rigid body.
   *
   * One pop and one spin for the piece, not one per plate — a sheet that came
   * away in one go has one momentum. The pop is along the AREA-WEIGHTED mean
   * normal, which for a sheet wrapping part of the stick points sensibly out of
   * the surface it left rather than along whichever plate happened to be first.
   */
  private release(members: number[], thrown?: Vector3): boolean {
    const debris = this.debris
    _n2.set(0, 0, 0)
    for (const i of members) {
      _n2.x += this.defNrm[i * 3]!
      _n2.y += this.defNrm[i * 3 + 1]!
      _n2.z += this.defNrm[i * 3 + 2]!
    }
    if (_n2.lengthSq() < 1e-12) _n2.set(0, 1, 0)
    _n2.normalize()

    let areaMm2 = 0
    for (const i of members) areaMm2 += this.shell.shards[i]!.areaMm2

    const pop = 0.04 + this.random() * 0.05
    const spawned =
      debris?.ready &&
      debris.spawnCompound({
        members: members.map((i) => {
          const shard = this.shell.shards[i]!
          this.shardTransform(i, _p2, _q2)
          return {
            shardIndex: i,
            hull: shard.geometry.getAttribute('position').array as Float32Array,
            position: _p2.clone(),
            quaternion: _q2.clone(),
          }
        }),
        velocity: thrown
          ? _n2.clone().multiplyScalar(pop).addScaledVector(thrown, PICK_IMPULSE)
          : _n2.clone().multiplyScalar(pop),
        // Gentler than a single plate's (random() - 0.5) * 8. A sheet has
        // far more rotational inertia than a chip and a big slab that spins
        // like a chip reads as weightless.
        angular: new Vector3(
          (this.random() - 0.5) * 3,
          (this.random() - 0.5) * 3,
          (this.random() - 0.5) * 3,
        ),
        areaMm2,
      })

    // Physics exists but would not take it: leave every plate CRACKED and still
    // riding the core, and it gets another chance next frame. Promoting anyway
    // is what hung 86 of 150 plates in mid-air once the awake cap was reached.
    if (debris && !spawned) return false

    for (const i of members) {
      this.shardTransform(i, _p2, _q2)
      this.shardState[i] = SHARD_FALLING
      const shard = this.shell.shards[i]!
      shard.restPosition.copy(_p2)
      shard.restQuaternion.copy(_q2)
      if (!spawned) _m.compose(_p2, _q2, _one).toArray(this.frames, i * 16)
    }

    // ONE sound for the piece. Six plates leaving together is one event, and
    // its loudness is the whole sheet's area rather than one plate's.
    _p2.set(0, 0, 0)
    for (const i of members) {
      _p2.x += this.defPos[i * 3]!
      _p2.y += this.defPos[i * 3 + 1]!
      _p2.z += this.defPos[i * 3 + 2]!
    }
    this.events.push({
      position: _p2.multiplyScalar(1 / members.length).clone(),
      energy: thrown ? 0.85 : 0.5,
      areaMm2,
      kind: 'pick',
    })
    return true
  }

  /** Where a plate is, and how it is turned, on the deformed core right now. */
  private shardTransform(i: number, outP: Vector3, outQ: Quaternion): void {
    const shard = this.shell.shards[i]!
    const i3 = i * 3
    outP.set(this.defPos[i3]!, this.defPos[i3 + 1]!, this.defPos[i3 + 2]!)
    _n.set(this.defNrm[i3]!, this.defNrm[i3 + 1]!, this.defNrm[i3 + 2]!)
    _t.copy(surfacePoint(Math.min(1, shard.u + 1e-4), shard.v, this.shape, _t))
      .sub(surfacePoint(Math.max(0, shard.u - 1e-4), shard.v, this.shape, _t2))
      .normalize()
    _t.addScaledVector(_n, -_t.dot(_n)).normalize()
    _t2.crossVectors(_n, _t)
    outQ.setFromRotationMatrix(_m.makeBasis(_t, _t2, _n))
  }

  /** Union-find over plates joined by closed bonds. Path-halving. */
  private findRoot(i: number): number {
    let r = i
    while (this.parent[r] !== r) {
      this.parent[r] = this.parent[this.parent[r]!]!
      r = this.parent[r]!
    }
    return r
  }

  private union(a: number, b: number): void {
    const ra = this.findRoot(a)
    const rb = this.findRoot(b)
    if (ra !== rb) this.parent[rb] = ra
  }

  /** Re-roll which plates cling. Called from reset(), so a fresh stick differs. */
  private rollCling(): void {
    const s = this.stickiness
    for (let i = 0; i < this.cling.length; i++) {
      // Deterministic in the shard index rather than Math.random(), so a given
      // stick breaks the same way twice and a bug report can be reproduced.
      // (`Shell` already accepts an injectable RNG for its layout; this keeps
      // the same property for the cling pattern without another seed to thread.)
      const h = Math.sin(i * 12.9898 + 78.233) * 43758.5453
      this.cling[i] = h - Math.floor(h) < s ? 1 : 0
    }
  }

  /**
   * How strongly plates cling: 0 drops everything, 1 drops nothing unaided.
   *
   * Re-rolls immediately, and can promote a plate that has already cracked, so
   * switching modes mid-play takes effect on the shell you are looking at rather
   * than only on the next one.
   */
  setStickiness(value: number): void {
    this.stickiness = Math.max(0, Math.min(1, value))
    this.rollCling()
  }

  get stickinessValue(): number {
    return this.stickiness
  }

  /** Swap the adhesion rule. Exists so the two can be measured against each other. */
  setClingHold(rule: ClingHold): void {
    this.clingHold = rule
  }

  /** Swap the pick rule, for the same reason. See PickRule. */
  setPickRule(rule: PickRule): void {
    this.pickRule = rule
  }

  /**
   * Pick at the shell and knock the loose pieces about.
   *
   * Two jobs, because to a player they are one gesture — running a finger over
   * the wreckage. A CRACKED plate under a moving contact is flicked off, which
   * is the "pick at it with a fingernail" the reference is full of and the only
   * way a clinging plate ever comes away. A plate already lying on the tray is
   * woken and shoved, so debris stops being scenery.
   *
   * `velocity` is the contact's own, in m/s. Whether it counts as a pick is
   * decided from its AVERAGE over PICK_VELOCITY_TAU rather than from the value
   * of this one call, which at a 10 Hz tracker against a 120 Hz sim is a spike
   * and not a hand speed. Shoving fallen debris about still goes on the
   * instantaneous value: that is scenery, and a shake may fairly rattle it.
   */
  disturb(point: Vector3, radius: number, velocity: Vector3): number {
    const speed = velocity.length()
    const sweep = this.pickRule === 'sweep'
    // BEFORE the early-out, always: the average is only right if it sees every
    // step, and the steps a shaking fingertip spends holding still are most of
    // what makes its average zero.
    const anchor = sweep ? null : this.pickingAnchor(point, velocity)
    const picking = sweep ? speed >= PICK_SPEED : anchor !== null
    if (!picking && speed < PICK_SPEED) return 0
    let touched = 0
    const r2 = radius * radius
    let nearest = -1
    let nearestD2 = Infinity

    for (let i = 0; i < this.shell.shards.length; i++) {
      const state = this.shardState[i]
      if (state === SHARD_INTACT) continue

      // A cracked plate is sampled against the core; a fallen one against wherever
      // physics last left it.
      const i3 = i * 3
      const px = state === SHARD_FALLING ? this.shell.shards[i]!.restPosition.x : this.defPos[i3]!
      const py = state === SHARD_FALLING ? this.shell.shards[i]!.restPosition.y : this.defPos[i3 + 1]!
      const pz = state === SHARD_FALLING ? this.shell.shards[i]!.restPosition.z : this.defPos[i3 + 2]!
      const dx = px - point.x
      const dy = py - point.y
      const dz = pz - point.z
      const d2 = dx * dx + dy * dy + dz * dz
      if (d2 > r2) continue

      if (state === SHARD_CRACKED) {
        // ONE FLAKE PER PICK, and it is the nearest one.
        //
        // This loop used to take EVERY cracked plate inside the reach, and the
        // reach is `c.radius * 1.6` = 17.6 mm against a 90-plate layout whose
        // plates are about 12 mm across — three plates deep in every direction.
        // So a single brush harvested a patch rather than lifting a flake, and
        // at the tracker's 10 Hz that happened ten times a second. Measured on
        // the play rig, ten seconds of ordinary squeezing took 78.5 of 90
        // plates, every one of them through this branch.
        //
        // Levering one flake off at a time is also what the reference footage
        // shows, and it is what the sound was built for: `release` already
        // emits ONE event for a whole piece.
        if (sweep) {
          if (picking) touched += this.lift(i, velocity)
        } else if (picking && d2 < nearestD2) {
          nearestD2 = d2
          nearest = i
        }
      } else if (speed >= PICK_SPEED && this.debris?.ready) {
        if (this.debris.nudge(i, velocity, PICK_IMPULSE)) touched++
        else if (
          !this.debris.isLive(i) &&
          this.debris.revive(
            i,
            this.shell.shards[i]!.geometry.getAttribute('position').array as Float32Array,
            this.shell.shards[i]!.restPosition,
            this.shell.shards[i]!.restQuaternion,
            _v.copy(velocity).multiplyScalar(PICK_IMPULSE),
          )
        ) {
          touched++
        }
      }
    }

    if (nearest >= 0) {
      // The spacing is spent on a flake, not on empty air: a finger that
      // crosses bare butter arrives at the coat still able to lift something.
      if (anchor) {
        anchor.lx = point.x
        anchor.ly = point.y
        anchor.lz = point.z
        anchor.lifted = true
      }
      touched += this.lift(nearest, velocity)
    }
    return touched
  }

  /**
   * Take one flake: the plate under the finger, or the whole piece it belongs
   * to. Returns how many plates left.
   */
  private lift(nearest: number, velocity: Vector3): number {
    // BRUSHING A SEVERED SHEET LIFTS THE SHEET.
    //
    // This is the answer to the one thing the ring router does not fix. A
    // squeeze routinely cuts far more coat free than it drops — measured on
    // the fatigue rig, 5126 mm², 38% of the coat, severed with three plates
    // fallen — because release needs a 1.5 mm gap AND fewer than half the
    // piece's plates clinging, and a fingertip poke opens neither. Measured
    // at 6 mm over four layout seeds, the biggest piece cut free but still
    // sitting there was 6, 47, 6 and 8 plates, and on seed 31337 that
    // 8-plate piece never fell at all, even after four seconds.
    //
    // So the player brushes it, which is what the reference footage is full
    // of. Picking at a plate that is part of an already-severed piece must
    // take the whole piece, not pick it apart one plate at a time — that is
    // precisely what the compound body in `release` exists for. The piece is
    // one flake however many plates it holds, so this is still one pick.
    if (this.freed[nearest]) {
      const root = this.findRoot(nearest)
      const group: number[] = []
      for (let k = 0; k < this.shell.shards.length; k++) {
        if (this.shardState[k] !== SHARD_CRACKED) continue
        if (this.findRoot(k) === root) group.push(k)
      }
      if (group.length > 1) {
        for (const k of group) this.cling[k] = 0
        if (this.release(group, velocity)) return group.length
      }
    }
    // Picked off. Clear cling first or detach() would be undone next frame.
    this.cling[nearest] = 0
    this.detach(nearest, velocity)
    return 1
  }

  /**
   * Follow one fingertip, and say whether it is picking.
   *
   * Two conditions, and they answer different questions. PICK_SPEED against the
   * AVERAGED velocity asks "is this hand going anywhere" — a shake is zero-mean
   * and fails it however fast the tracker makes it look. PICK_SPACING asks "has
   * it reached the next flake" — without it a stroke would satisfy the first
   * condition on all 120 steps per second that it is moving.
   *
   * A fingertip seen for the first time takes nothing, whatever it is doing:
   * its average is zero because it has no history, which is the right answer
   * for something that has only just arrived.
   */
  private pickingAnchor(point: Vector3, velocity: Vector3): PickAnchor | null {
    let best: PickAnchor | null = null
    let bestD2 = PICK_ANCHOR_MATCH * PICK_ANCHOR_MATCH
    for (const a of this.pickAnchors) {
      const d2 = (a.x - point.x) ** 2 + (a.y - point.y) ** 2 + (a.z - point.z) ** 2
      if (d2 < bestD2) {
        bestD2 = d2
        best = a
      }
    }
    if (!best) {
      // Oldest out first, so a hand working right across the object cannot fill
      // the list with anchors it has left behind and then stop picking.
      if (this.pickAnchors.length >= MAX_PICK_ANCHORS) this.pickAnchors.shift()
      this.pickAnchors.push({
        x: point.x,
        y: point.y,
        z: point.z,
        vx: 0,
        vy: 0,
        vz: 0,
        lx: point.x,
        ly: point.y,
        lz: point.z,
        lifted: false,
      })
      return null
    }

    const follow = PHYSICS_DT / PICK_VELOCITY_TAU
    best.vx += (velocity.x - best.vx) * follow
    best.vy += (velocity.y - best.vy) * follow
    best.vz += (velocity.z - best.vz) * follow
    best.x = point.x
    best.y = point.y
    best.z = point.z

    const mean2 = best.vx * best.vx + best.vy * best.vy + best.vz * best.vz
    if (mean2 < PICK_SPEED * PICK_SPEED) return null
    if (best.lifted) {
      const moved =
        (best.lx - point.x) ** 2 + (best.ly - point.y) ** 2 + (best.lz - point.z) ** 2
      if (moved < PICK_SPACING * PICK_SPACING) return null
    }
    return best
  }

  /** Plates that are cracked but still attached — the visible crack network. */
  get crackedCount(): number {
    let n = 0
    for (let i = 0; i < this.shardState.length; i++) {
      if (this.shardState[i] === SHARD_CRACKED) n++
    }
    return n
  }

  /**
   * Take a plate off the object. Returns false if it could not go yet.
   *
   * A plate is only promoted to FALLING if it can actually become a rigid body,
   * because a FALLING plate with no body is drawn from its break point — i.e.
   * it hangs in mid-air next to the object. That is what the debris cap used to
   * produce past 32 pieces. The one exception is when there is no debris system
   * at all (`debris === null`, as in unit tests and if Rapier fails to load),
   * where freezing in place is the documented best-effort fallback.
   */
  private detach(i: number, thrown?: Vector3): boolean {
    const shard = this.shell.shards[i]!
    const i3 = i * 3
    _p.set(this.defPos[i3]!, this.defPos[i3 + 1]!, this.defPos[i3 + 2]!)
    _n.set(this.defNrm[i3]!, this.defNrm[i3 + 1]!, this.defNrm[i3 + 2]!)

    // Reconstruct the plate's current orientation so the body starts exactly
    // where the plate was drawn — a jump here reads as a popping glitch.
    _t.copy(surfacePoint(Math.min(1, shard.u + 1e-4), shard.v, this.shape, _t))
      .sub(surfacePoint(Math.max(0, shard.u - 1e-4), shard.v, this.shape, _t2))
      .normalize()
    _t.addScaledVector(_n, -_t.dot(_n)).normalize()
    _t2.crossVectors(_n, _t)
    _q.setFromRotationMatrix(_m.makeBasis(_t, _t2, _n))

    const pop = 0.04 + this.random() * 0.05
    const spawned =
      this.debris?.ready &&
      this.debris.spawn({
        shardIndex: i,
        hull: shard.geometry.getAttribute('position').array as Float32Array,
        position: _p.clone(),
        quaternion: _q.clone(),
        // A plate that let go on its own just pops off along its normal; one
        // that was picked off carries the finger's motion, so flicking at the
        // shell sends the piece where you flicked it.
        velocity: thrown
          ? _n.clone().multiplyScalar(pop).addScaledVector(thrown, PICK_IMPULSE)
          : _n.clone().multiplyScalar(pop),
        angular: new Vector3(
          (this.random() - 0.5) * 8,
          (this.random() - 0.5) * 8,
          (this.random() - 0.5) * 8,
        ),
        areaMm2: shard.areaMm2,
      })

    // Physics exists but would not take it: leave the plate CRACKED and still
    // riding the core. It gets another chance next frame. Promoting it anyway is
    // what hung 86 of 150 plates in mid-air once the awake-body cap was reached.
    if (this.debris && !spawned) return false

    this.shardState[i] = SHARD_FALLING

    // The sound of a plate coming away. Distinct from the crack that preceded
    // it: a bond opening is brittle fracture, this is the last of the adhesion
    // letting go, and a piece being levered off deliberately should be louder
    // than one that finally gave up on its own.
    this.events.push({
      position: _p.clone(),
      energy: thrown ? 0.85 : 0.5,
      areaMm2: shard.areaMm2,
      kind: 'pick',
    })

    // With no physics AT ALL, freeze the plate where it broke rather than
    // teleporting it: a piece that vanishes is worse than one that lingers.
    shard.restPosition.copy(_p)
    shard.restQuaternion.copy(_q)
    if (!spawned) _m.compose(_p, _q, _one).toArray(this.frames, i * 16)
    return true
  }

  /** Write every attached shard's world matrix. Detached ones come from Rapier. */
  private updateFrames(): void {
    for (let i = 0; i < this.shell.shards.length; i++) {
      if (this.shardState[i] === SHARD_FALLING) {
        if (this.debris?.isLost(i)) {
          // Swept off the tray. A zero matrix collapses the instance to a point
          // rather than leaving it to be drawn wherever it fell to.
          this.frames.fill(0, i * 16, i * 16 + 16)
          continue
        }
        if (!this.debris?.isLive(i)) {
          const s = this.shell.shards[i]!
          _m.compose(s.restPosition, s.restQuaternion, _one).toArray(this.frames, i * 16)
        }
        continue
      }
      const s = this.shell.shards[i]!
      const i3 = i * 3
      _p.set(this.defPos[i3]!, this.defPos[i3 + 1]!, this.defPos[i3 + 2]!)
      _n.set(this.defNrm[i3]!, this.defNrm[i3 + 1]!, this.defNrm[i3 + 2]!)

      _t.copy(surfacePoint(Math.min(1, s.u + 1e-4), s.v, this.shape, _t))
        .sub(surfacePoint(Math.max(0, s.u - 1e-4), s.v, this.shape, _t2))
        .normalize()
      _t.addScaledVector(_n, -_t.dot(_n)).normalize()
      _t2.crossVectors(_n, _t)
      _q.setFromRotationMatrix(_m.makeBasis(_t, _t2, _n))
      _m.compose(_p, _q, _one).toArray(this.frames, i * 16)
    }
  }

  get openBondCount(): number {
    return this.shell.openCount
  }

  /**
   * Plates that are no longer pristine — CRACKED *plus* FALLING.
   *
   * Read the name carefully: this is not "how many fell off". The HUD and the
   * debug helpers printed it under the label `fallen` for a long time, which
   * inflated every number anyone quoted about this system: one 6 mm press gives
   * 19 open bonds, 15 plates CRACKED-but-still-attached and 1 actually FALLING,
   * and reported 16. Use `fallenCount` if you mean the pieces that left.
   */
  get detachedCount(): number {
    let n = 0
    for (let i = 0; i < this.shardState.length; i++) {
      if (this.shardState[i] !== SHARD_INTACT) n++
    }
    return n
  }

  /** Plates that have actually come away from the core. */
  get fallenCount(): number {
    let n = 0
    for (let i = 0; i < this.shardState.length; i++) {
      if (this.shardState[i] === SHARD_FALLING) n++
    }
    return n
  }
}

const _p = new Vector3()
const _p2 = new Vector3()
const _n = new Vector3()
const _n2 = new Vector3()
const _q2 = new Quaternion()
const _t = new Vector3()
const _t2 = new Vector3()
const _q = new Quaternion()
const _m = new Matrix4()
const _one = new Vector3(1, 1, 1)
const _v = new Vector3()
/** Shared, so a quiet frame allocates nothing. Never mutated. */
const EMPTY_EVENTS: FractureEvent[] = []
