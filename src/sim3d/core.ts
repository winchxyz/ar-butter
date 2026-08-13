/**
 * The core: a volumetric XPBD lattice inside the stick.
 *
 * This replaces the displacement-map approach, which could never change the
 * silhouette — pressing the camera-facing face moved the outline by exactly
 * 0.000 mm, because a normal-offset heightfield only moves the surface it is
 * sampled on. A real lattice means pressing one face moves the *other* face,
 * the object bulges at the sides, and a squeeze visibly flattens it.
 *
 * Volume behaviour is the interesting part, and it is where the coating's
 * `volumeConservation` finally gets consumed:
 *
 *   foam   0.05 -> nearly free to lose volume (air is expelled, almost no rim)
 *   butter 1.00 -> nearly incompressible (smears, piles a real rim)
 *
 * **The rim is not authored.** It falls out of the volume constraint, as does
 * the bulge and the fact that a press on one side shows on the other.
 *
 * Skinning is trilinear against a regular lattice rather than barycentric
 * against a tet mesh. That is a deliberate simplification: a regular grid makes
 * the cell lookup arithmetic instead of a search, which matters because both the
 * core mesh and every shell shard have to be resampled every frame.
 */
import { Matrix4, Quaternion, Vector3 } from 'three'
import type { CoreMaterial } from '../materials/presets'
import { TRAY_Y, type StickShape } from './stickGeometry'

export interface CoreConfig {
  /** Lattice resolution. 17x5x5 = 425 nodes is the shipping size. */
  nx: number
  ny: number
  nz: number
  substeps: number
  /** m/sÂ². Zero disables gravity, which is what M1 ran with. */
  gravity: number
  /** Ground plane height in lattice space, metres. */
  trayY: number
  /** Static and kinetic friction against the tray. */
  frictionStatic: number
  frictionKinetic: number
  /**
   * Hard inelastic walls, measured to the node — a safety net so the object can
   * never leave the frame entirely, NOT a playpen. Keep them well clear of the
   * object's own half-extents: a wall only `halfLength` away from the centre
   * leaves no room to move at all, and every drag ends up fighting it.
   */
  boundX: number
  boundYTop: number
  /**
   * Hold each piece on its own mid-depth plane along the VIEW axis.
   *
   * NOT a wall — a removed degree of freedom, and the argument is that the
   * player never had it. With one RGB camera there is no depth input anywhere
   * in this app: `handSkeleton.ts` flattens every bone onto the object's
   * mid-depth plane and ignores MediaPipe's z on purpose, the caliper reads
   * closure in SCREEN space, and the mouse path pins a constant grab plane. No
   * gesture means "move it toward me". So every millimetre the body travels
   * along that axis is solver residue, and residue with nothing to remove it:
   * `solveBounds` handles ±x and +y, `solveGround` handles −y, and z had
   * nothing at all.
   *
   * Measured, six ordinary squeezes of the owner's own recorded hands through
   * the real mapper: the centroid walks **+79.98 mm** and stays there, monotone,
   * 0.66 -> 28.4 -> 60.6 -> 77.2 -> 79.6 mm. Per stage, `core.step` accounts
   * for all 79.98 and `sim.step` for exactly 0.00.
   *
   * TWO CAUSES, and only one of them is a bug. The first was the balanced pair
   * in `solveContacts` counting the push and not the friction or the lift; that
   * is fixed there, and it was mostly an X problem — the same script drifts
   * 55.5 mm sideways before the fix and -11.1 after, while z only moves 79.98
   * to 68.1. What is left is not a leak at all.
   *
   * The rest is GEOMETRY, and it follows from the bargain `handSkeleton.ts`
   * struck. Every bone is flattened onto the object's mid-depth plane, and the
   * stick is 30 mm thick, so a finger capsule of ~10 mm radius sits ENTIRELY
   * INSIDE the butter. A body impaled on a wire at its own mid-plane is in
   * unstable equilibrium along the wire's normal directions: push the nodes out
   * of that cylinder and any z offset, however small, makes the next push
   * asymmetric and larger in the same direction. That is what the monotone
   * runaway is, and no amount of balancing removes it, because it is not a net
   * force — it is an instability about an equilibrium the modelling put the
   * finger inside of.
   *
   * So this pin is the counterpart of that bargain rather than a plaster on it:
   * the same choice that makes depth unmeasurable is the one that makes depth
   * unstable, and the answer to both is that the axis is not a degree of
   * freedom anybody has.
   *
   * Since §4c of `NEXT.md` that axis is the SIZE KNOB — `scene.setObjectDistance`
   * moves the turntable along it and the apparent size follows — so an
   * uncontained 80 mm is a silent 15 % growth of an object whose size the player
   * set deliberately with the summon. That is what makes this worth removing
   * rather than merely bounding: a wall would let the drift run to the wall and
   * park there, at the wrong size.
   *
   * The turntable never spins (`main.ts` sets `rotation.x = spin` once, and
   * `spin` is 0 forever, deliberately), so lattice z IS the view axis. Should a
   * turntable rotation ever return, this stays correct in the weaker sense —
   * the body does not translate along its own depth — and the stronger claim
   * would need re-checking.
   *
   * Deformation along the axis is untouched: only the centre of mass is pinned,
   * so the stick still squashes and bulges in depth exactly as before.
   *
   * WHAT TURNING IT ON COSTS, measured, so the next reader does not have to
   * find it: three gates fail, and all three push along depth — which the app's
   * input path cannot do, since contacts are capsules flattened to mid-depth
   * and a grip rides a plane captured once at grab time.
   *
   * - `core.test.ts`'s `pressFace` puts a sphere on the +z face, and the
   *   volume-conservation comparison inverts by 0.1 % once the body cannot
   *   recede: butter 0.0016171 against foam's 0.0016153.
   * - `shellSim.test.ts`'s `poke` drives along a surface normal of
   *   (0.000, 0.028, 1.000), and ductile damage reads 0.326 against a 0.1 bound.
   * - `grip.test.ts`'s `pullApart` follows the PIECE's own principal axis,
   *   which after a tear has tumbled to (0.740, 0.592, 0.319) — 18.6 degrees of
   *   depth — so a half can no longer be halved.
   *
   * Whether those three should opt out or the pin should stay off is a product
   * question about whether a butter that cannot be pushed in depth is the toy
   * this is meant to be. `depthPin.test.ts` holds the measurement either way.
   */
  pinDepth: boolean
  /**
   * Make `balanced` mean "imposes no net MOMENTUM" rather than "no net push".
   *
   * OFF, and the off is a decision rather than an oversight — see the block in
   * `solveContacts` for what it does and the measurement below for why it is
   * not on yet.
   *
   * The bug is real and the fix is small: the balanced pair's sum counted the
   * push alone, while the friction block writes `pos` without `prev` and the
   * lift block writes `prev` without `pos`, so a squeeze that must not move the
   * object was imposing net momentum every substep. Counting all three and
   * giving `pos` and `prev` their own means takes six ordinary squeezes of the
   * owner's own landmarks from **55.5 mm of sideways travel to -11.1**, a
   * fivefold cut on an axis with nothing to catch it.
   *
   * What stops it shipping is what it does to the COAT. `playProbe.test.ts` —
   * §0's ten-second-coat gates — has three "has not gone inert" guards, and all
   * three fire: the rig picks 0 plates where it must pick some, and the
   * sixty-second survivor count reads 1.125 against a bound of 1.5. That is
   * consistent rather than surprising, because picking needs relative motion
   * between hand and coat and this removes the shove that was supplying it. It
   * may well be the right direction for the product — §0 exists because the
   * coat died in ten seconds — but deciding that means re-taking `PICK_SPEED`
   * against the corrected physics, and a coat economy retuned as a side effect
   * of a solver fix is exactly the kind of change this project has had to undo
   * before. Take it as its own task, with these numbers as the baseline.
   */
  balanceMomentum: boolean
}

/**
 * The ONE timestep the physics may ever be advanced by.
 *
 * This is not a suggestion or a target — feeding `step()` a raw frame delta is a
 * bug. With one Gauss-Seidel sweep per substep the solver leaves a residual
 * deformation of roughly 3.4Â·gÂ·hÂ², so the object's resting SHAPE is a function
 * of the timestep: measured at 4 substeps, the stick squashed 0.03 mm at 144 Hz,
 * 0.57 mm at 60 Hz and 2.50 mm at 30 Hz, each perfectly stable at its own value
 * for 30 s. Driving that from the frame delta meant the butter visibly changed
 * shape when the frame rate moved, and a dip to 30 fps deformed it enough to
 * shatter its own wax shell untouched.
 *
 * Note the residual depends only on h = dt/substeps, not on how you arrive at
 * it: dt 1/60 with 8 substeps and dt 1/120 with 4 both give 0.151 mm. So halving
 * this constant and doubling `substeps` are interchangeable for accuracy, and
 * only the cost differs.
 */
export const PHYSICS_DT = 1 / 120

/**
 * How many times shape matching gave up on a piece because `polarRotation`
 * refused to produce a fit.
 *
 * The give-up is invisible by construction: `matchComponent` simply returns,
 * the piece stops being pulled toward its rest shape, and the body stays dented
 * forever with nothing in the log, on screen or in any gate to say so. A dented
 * body and a settled one look identical from outside. So the abort is counted,
 * and the counter is asserted at zero on states that are physically fine.
 *
 * `_polarWorstDet` carries the smallest normalised determinant seen, which is
 * the number that says HOW close the guard came to firing rather than merely
 * whether it did.
 */
let _shapeMatchAborts = 0
let _polarWorstDet = Infinity

export function shapeMatchAbortCount(): number {
  return _shapeMatchAborts
}

/** Smallest normalised det(Apq) any shape match has seen. Rest value ~0.045. */
export function polarWorstDet(): number {
  return _polarWorstDet
}

export function resetSolverDiagnostics(): void {
  _shapeMatchAborts = 0
  _polarWorstDet = Infinity
}


export const DEFAULT_CORE: CoreConfig = {
  nx: 17,
  ny: 5,
  nz: 5,
  substeps: 4,
  gravity: 9.81,
  // Read from stickGeometry, never written here. This was a literal -0.0734
  // ("55 mm below the resting stick, so a drop reads as ~6 frames") while the
  // renderer and the debris floor independently computed -0.0314 — and since
  // reset() places the body ON the tray rather than dropping it, the drop
  // rationale had lapsed anyway. See trayYFor().
  trayY: TRAY_Y,
  // Foam on a hard tray. Static must exceed kinetic or a resting object creeps.
  frictionStatic: 0.9,
  frictionKinetic: 0.8,
  // The stick is 115 mm long, so its ends sit 57.5 mm from the centre. Walls at
  // 90 mm left only Â±32.5 mm of travel before an end touched one, and a 40 mm
  // drag therefore spent its whole hold phase pressed against a wall. At 140 mm
  // the centroid can reach the edge of frame (~Â±82 mm at this camera) before
  // anything touches, and the wall is only there to stop the object being lost.
  // Both OFF, and both have a docblock saying what they measured and what
  // stopped them shipping. `pinDepth` costs a re-tear along an axis that leaves
  // the view plane; `balanceMomentum` retunes the coat economy.
  pinDepth: false,
  balanceMomentum: false,
  boundX: 0.14,
  boundYTop: 0.05,
}

/**
 * What the GAME runs. The object floats; it is not sitting on anything.
 *
 * `DEFAULT_CORE` keeps gravity because the ground, friction and drop-to-tray
 * code paths are real and tested, and deleting the tests would be the wrong way
 * to change a design decision. But a stick lying on a tray cannot be picked up
 * in any satisfying way: it is pinned by its own weight and by friction, so
 * every lift fights the floor and the object never simply comes to your hand.
 *
 * Floating also removes the whole class of "it drifted off the tray" problems
 * and puts the object where the locked-off camera is already looking. Debris
 * keeps its own gravity inside the Rapier world, so shed wax still falls to the
 * tray below — which is the only thing the tray is now for.
 */
export const FLOATING_CORE: CoreConfig = {
  ...DEFAULT_CORE,
  gravity: 0,
}

/**
 * One thing pressing on the lattice: a CAPSULE, of which a sphere is the case
 * where both ends coincide.
 *
 * The name is historical and the shape is not. Until hands had bones this was a
 * sphere and nothing else, so a hand arrived as a scatter of independent points
 * — up to twelve of them, each a full-authority press — and the owner's report
 * was exactly that: "only the fingertips are tracked, and crookedly". A finger
 * is a rod and a palm is a plate, and neither is a point.
 *
 * A capsule costs one extra step in `solveContacts`: find the closest point on
 * the segment A-B and then run the identical sphere arithmetic about it. With
 * `bx` absent the segment has zero length, the closest point IS A, and the code
 * below reduces term for term to what it was — which is what
 * `capsuleContact(A, A, r)` equals `sphereContact(A, r)` asserts in
 * `core.test.ts`.
 */
export interface SphereContact {
  x: number
  y: number
  z: number
  /**
   * Far end of the segment, lattice space. Omit for a sphere.
   *
   * Deliberately optional rather than defaulted to A: the mouse path and every
   * test that predates hands feed spheres, and a missing field is a cheaper
   * check than three redundant subtractions per node per substep.
   */
  bx?: number
  by?: number
  bz?: number
  radius: number
  /** 0..1. Scales how far the contact is allowed to push. */
  strength: number
  /**
   * Part of an opposed pair, so the group must not translate the body.
   *
   * A pinch pushes inward from both sides; the forces cancel and what is left
   * is a squeeze. The solver cannot discover that on its own — contacts are
   * resolved one after another, each acting on material the previous one has
   * already moved, and the residual is a net shove. Measured on a two-finger
   * caliper closing on the stick: 16 mm of centre-of-mass drift, most of it
   * sideways, so squeezing the butter mostly threw it across the scene.
   */
  balanced?: boolean
}

/**
 * A held grip. The object is never teleported to the hand: the offset between
 * the grip target and each bound node is frozen at commit, and a force-limited
 * spring closes the gap.
 *
 * That force limit sets how heavy the butter feels and when your fingers slip.
 * It is also the fix for latency you cannot otherwise fix: a webcam pipeline is
 * 50-100 ms end to end, and a rigid attachment shows that lag as a visible gap
 * between fingers and object, while a force-limited spring turns exactly the
 * same lag into a heavy, laggy mass.
 *
 * It is NOT, however, the whole design, and this comment claimed twice over that
 * it was. It does not bound the energy a teleporting landmark can inject —
 * GRIP_MAX_SPEED does, and the measurement that says so is beside it. And on its
 * own it cannot carry the object either: a spring soft enough to feel heavy sags
 * g/w^2 under the body's weight, which cost a 20 mm lift 11 mm of its travel
 * until `carryPieces` took the weight off it.
 */
interface Grip {
  /** Bound node indices. */
  nodes: Int32Array
  /** Offset from the grip target to each node, frozen at commit. */
  offsets: Float32Array
  /** Where the hand has ASKED the grip to be. Set instantly by moveGrip. */
  rx: number
  ry: number
  rz: number
  /** Where the grip actually is. Chases the request at a bounded speed. */
  tx: number
  ty: number
  tz: number
  /** Maximum force, expressed as a multiple of the body's weight. */
  forceScale: number
  /**
   * How far the grip target may travel before the material it holds would be
   * pushed through a playfield wall, per axis. Frozen at commit alongside the
   * offsets, and measured over the PIECE in the hand — measuring it over the
   * whole lattice left a torn half with a 0.4 mm window, set by where the other
   * half happened to be.
   */
  reachXMin: number
  reachXMax: number
  reachYMax: number
  /**
   * The tray. Was missing entirely while the ceiling and both walls were
   * clamped, and `solveGrips` runs after `solveGround`, so a fist asking for a
   * position below the table got one and kept it.
   */
  reachYMin: number
}

/**
 * Elastic strain at which an edge tears, before Weibull scatter.
 *
 * 0.55, tuned against the clock rather than picked. The design's starting 0.35
 * was measured as the strain first reached outside a grip halo, but in the built
 * system it nucleated 0.39 s into a pull — fast enough to read as the object
 * being flimsy rather than as effort. RESEARCH-05 puts the floor at "anything
 * under ~8 frames of visible resistance reads as a bug"; this is aimed at
 * 1-2 seconds of deliberate pulling.
 *
 * Measured against the FLOWED rest length, never against restLen0. After 7.5 s
 * of pulling, 2500 of 3279 edges have plastically flowed past 2% and 1669 are
 * pinned at the +-50% clamp, so a restLen0 criterion fires on plasticity and
 * reads as a timer rather than as effort.
 */
const EPS_BREAK = 0.18
/** Weibull modulus. Low, so the tear line wanders instead of being a plane. */
const TEAR_WEIBULL_M = 5

/**
 * Threshold multiplier near anything holding the lattice in place.
 *
 * MANDATORY, and the measurement says why: under a two-handed pull the peak
 * elastic strain at the grip is 1.92 against 0.59 mid-span, a ratio of 3.4. An
 * unguarded criterion nucleates inside your own hand every single time. 4x
 * buys a margin over that ratio.
 *
 * Graded rather than infinite, so two hands 25 mm apart does not make the object
 * untearable, and expressed in METRES rather than by graph incidence so it
 * survives a resolution change — addGrip binds a fixed NODE COUNT, so a grip's
 * physical extent shrinks as the lattice refines.
 *
 * 8, not the 4 first tried. 4 was sized against the 3.4 ratio of PEAK strains,
 * but the quantity that matters is peak strain against the THRESHOLD: 1.92
 * against 0.35 is 5.5, so a 4x halo still nucleated 13.6 mm from the grip
 * target — inside the hand — and 0.36 s into the pull.
 */
const HALO_SCALE = 8
/**
 * PLATEAU then a sharp falloff, not a linear ramp from the grip.
 *
 * A linear ramp cannot separate the two cases. The grip concentrates strain by
 * about 3.4x, so protecting it needs a large multiplier; but a ramp wide enough
 * to reach that far also raises the threshold in the middle of the span, which
 * is precisely where the tear is supposed to start. Measured with a 45 mm linear
 * ramp at 8x: nucleation still landed 18.9 mm from the grip target, and widening
 * it to 60 mm made the object untearable instead.
 *
 * Full protection out to 25 mm, then down to nothing by 40 mm. The grips sit at
 * +/-43 mm on a 115 mm stick, so mid-span is 43 mm from each and gets a
 * multiplier of exactly 1 — its measured 0.59-0.84 strain clears the 0.35
 * threshold — while 19 mm from a grip gets the full 8x, i.e. 2.8, above the
 * 1.92 peak that grip actually produces.
 */
const HALO_PLATEAU = 0.025
const HALO_RADIUS = 0.04

/**
 * Crack-tip relief: an edge beside dead ones fails earlier.
 *
 * Floored and RECOMPUTED every frame from the live dead-edge count, never
 * compounded. Compounding is not a subtle risk — measured, multiplying each
 * 1-ring neighbour by 0.6 on every death broke 8927 of 10235 edges, 474 of them
 * in a single frame, leaving 437 components. Each node carries ~14 edges, so
 * five neighbouring deaths take a threshold to 0.6^5.
 *
 * Note the units differ from shellSim's TIP_RELIEF: 0.55 there is a coefficient,
 * 0.40 here is the FLOOR of the multiplier. They are not the same quantity and
 * should not be "aligned". Wax must flood in one frame because paraffin's crack
 * runs at ~100 m/s; a plastic tear is load-limited and must not.
 */
const haloAt = (d: number): number => {
  if (d <= HALO_PLATEAU) return HALO_SCALE
  if (d >= HALO_RADIUS) return 1
  const t = (d - HALO_PLATEAU) / (HALO_RADIUS - HALO_PLATEAU)
  return HALO_SCALE + (1 - HALO_SCALE) * (t * t * (3 - 2 * t))
}

const PROCESS_ZONE = 3

/**
 * Seconds an edge must sit at twice its threshold before it parts.
 *
 * Without this the criterion is instantaneous: one frame over the line and the
 * edge is gone, so the tear has no resistance to lean into and a fingertip that
 * grazes the threshold breaks the lattice as surely as a hard pull. Damage
 * accrues at (load - 1) / TEAR_HOLD and heals when the load drops, which is
 * Miner-linear accumulation — the same rule the shell's fatigue already uses.
 */
const TEAR_HOLD = 0.22
const TEAR_HEAL = 0.35

/**
 * How much faster material AT a crack tip gives way than intact material.
 *
 * Nucleating and propagating are not the same event and must not share a clock.
 * With one hold time for both, the stick nucleated at 0.5 s and did not part
 * until 2.25 s, and hands pulling at 60 mm/s through that gap stretched it to
 * 2.43x its rest length before it came apart — 280 mm of rubber, most of it
 * outside a 92 mm macro frame. Real fracture is the other way round: getting a
 * crack started is the hard part, and once started the tip concentrates stress
 * and runs.
 */
const TIP_SPEEDUP = 8

/**
 * Seconds for the shape-matching GOAL to travel 90% of the way to the current
 * shape, for a material that never recovers.
 *
 * Fast enough that a held dent is permanent within a press; slow enough that the
 * attractor still resists on the timescale of a squeeze.
 */
const GOAL_FLOW_90S = 0.25

/**
 * Coulomb friction under a fingertip.
 *
 * High on purpose: skin on butter does not slide. The ground's numbers are for
 * wax plates on a tray, which is a different pair of materials entirely.
 */
const CONTACT_FRICTION_STATIC = 1.2
const CONTACT_FRICTION_KINETIC = 0.9

/** Nodes a piece needs before the skin is allowed to follow it. */
const MIN_SURFACE_NODES = 4


/**
 * Threshold multiplier AT a crack tip, rising back to 1 at the zone edge.
 *
 * The stand-in for a stress-intensity field: material right at the tip gives
 * way at a fifth of its intact threshold. Do not expect much from this knob.
 * Swept 0.40 down to 0.08, it moved stretch-at-separation 2.43 -> 2.35 and
 * stretch-at-nucleation not at all, so it is a shaping term, not a rate one.
 *
 * On which: the stick stretches to 1.53x its length before it nucleates, and
 * that figure barely moves for anything. EPS_BREAK from 0.45 down to 0.20 took
 * it 1.59 -> 1.49. TIP_SPEEDUP did nothing measurable. Binding more material
 * per hand made it WORSE — 1.68x at 40 nodes against 1.53x at 12 — because a
 * bigger hand carries more of the body rigidly and the extent grows without
 * anything straining. That insensitivity is the model being self-consistent
 * rather than a knob being broken: edges part at EPS_BREAK, the body carries
 * that strain unevenly, and getting there costs about half its length again.
 * The 2.19x at SEPARATION is mostly the halves snapping apart in the 0.27 s
 * afterwards, far faster than hands at 60 mm/s could have pulled them.
 */
const TIP_RELIEF_FLOOR = 0.2

/**
 * Ceiling on how fast a grip target may travel, m/s.
 *
 * The force limit was documented as "the ceiling on how much energy a
 * teleporting tracked landmark can inject". It is not, and measuring it says so
 * plainly: a one-frame jump of the grip target opened 3 bonds at 5 mm, 20 at
 * 20 mm, 46 at 50 mm and **310 of 444 with 56 plates off at 150 mm** — and the
 * numbers do not move when forceScale goes from 8 to 60.
 *
 * The reason is that clamping FORCE does not clamp DISPLACEMENT. A lattice node
 * masses 1.67e-5 kg, so its inverse mass is ~59,800; even with lambda pinned at
 * the clamp the resulting correction is w*dLambda ~ 18 mm in a single substep,
 * applied to the bound nodes while the rest of the body stays put. That shear is
 * what tears the shell, and no force ceiling reaches it.
 *
 * Bounding the target's SPEED does reach it. Measured against a one-frame jump
 * with the shipping grip, bonds opened of 444 and plates lost:
 *
 *   jump     unlimited      1.5 m/s      0.6 m/s
 *    5 mm     3              4            4
 *   20 mm    20             16           19
 *   50 mm    46             35           36
 *   90 mm   303, 50 off    225, 43      86, 4
 *
 * That sweep chose 0.6 m/s and cost nothing in normal play, because deliberate
 * hand motion inside a 280 mm playfield never approaches the limit; only the
 * tracking-glitch case changes. The shipped value is lower again for a reason
 * that is about feel rather than safety — see `advanceGrips`.
 *
 * The last line of this comment used to read "the object already lags the hand
 * heavily by design — 9 mm of a requested 20 mm lift — so a rate-limited target
 * reads as the same heavy mass". That was true and is no longer: the 9 mm was
 * not design, it was the grip spring's static sag, and `carryPieces` removes it.
 * A 20 mm lift now delivers 19.0 mm. The slowness the genre wants lives in this
 * ceiling, which is a bound on how fast the TARGET travels, and no longer in a
 * permanent droop between the hand and the butter.
 */
const GRIP_MAX_SPEED = 0.18

/**
 * Angular frequency of the whole-piece carry spring. See `carryPieces`.
 *
 * The per-node grip runs at 5 Hz and cannot go stiffer without shearing the
 * boundary between held and unheld material. This one translates the piece
 * rigidly, adds no internal strain at all, and so is free to be stiff. What sets
 * it is the residual sag, g/w^2 — the 9.9 mm the 5 Hz spring alone was losing.
 *
 * Swept against a 20 mm lift and the ordinary pick-up, on this tree:
 *
 *   carry     delivered of 20 mm    open bonds of 444
 *   off        9.0                    0
 *    5 Hz     14.7                    0
 *   10 Hz     17.9                    3
 *   15 Hz     19.0                    6
 *   20 Hz     19.4                   18
 *   30 Hz     19.7                   42
 *   40 Hz     19.8                   44
 *
 * 15 Hz. Past it the trade turns over hard: 15 -> 20 Hz costs twelve bonds for
 * four tenths of a millimetre, and 30 Hz costs forty-two for seven. The residual
 * is the prediction, not a fitted number — the carry and node springs act in
 * parallel, so the sag is g/(w_carry^2 + w_node^2) = 9.81/(8883 + 987) = 0.99 mm
 * against a measured 20.0 - 19.0 = 1.0 mm.
 */
const CARRY_OMEGA = 2 * Math.PI * 15

/** Trilinear binding of an arbitrary point to the lattice. */
export interface LatticeBinding {
  /** Base node index of the containing cell. */
  base: number
  /** Local coordinates within the cell, 0..1. */
  fx: number
  fy: number
  fz: number
}

export class CoreLattice {
  readonly nx: number
  readonly ny: number
  readonly nz: number
  readonly count: number

  /** Current and previous node positions, xyz interleaved. */
  readonly pos: Float32Array
  private readonly prev: Float32Array
  private readonly vel: Float32Array
  private readonly rest: Float32Array
  private readonly invMass: Float32Array
  private readonly mass: Float32Array
  /** Rest positions relative to the rest centroid — the shape-match reference. */
  private readonly restLocal: Float32Array
  private readonly grips = new Map<number, Grip>()

  /** Total body mass, kg. Grip forces are expressed as multiples of its weight. */
  readonly totalMass: number

  /** Distance constraints. */
  private readonly ea: Int32Array
  private readonly eb: Int32Array
  private readonly restLen: Float32Array
  private readonly restLen0: Float32Array
  private readonly compliance: Float32Array

  /**
   * Tearing state.
   *
   * Topology change here is CONSTRAINT REMOVAL, never node splitting. On a
   * regular lattice a cut surface lies BETWEEN node layers, so deleting every
   * constraint that crosses it leaves two already-disjoint node sets — nothing
   * is shared, so nothing needs duplicating. Node splitting exists in the
   * literature to let a crack pass through the interior of a tetrahedron, which
   * is the arbitrary-plane case; we give up arbitrary planes and separation
   * becomes free. `count` never changes, so every LatticeBinding stays valid and
   * no array reallocates.
   *
   * The trap, measured: at 17x5x5, **155** edges cross a single interior
   * cross-section plane — 25 structural, 80 face-diagonal, 50 two-span bend —
   * plus 16 straddling volume cells. Deleting only the 25 structural links
   * leaves the halves firmly glued by the diagonals and bends, and a volume cell
   * whose corners straddle the cut goes on enforcing V/V0 through a constraint
   * nobody is looking at.
   */
  private readonly edgeAlive: Uint8Array
  private readonly cellAlive: Uint8Array
  /** The three edge indices of each cell's p0->p1, p0->p2, p0->p3 spans. */
  private readonly cellEdge: Int32Array

  /**
   * Which connected piece each node belongs to. Public: the renderer and the
   * shell both need it to stop drawing a skin across a gap.
   */
  readonly nodeComponent: Int32Array
  /** Bumped only when the partition actually changes, so consumers can cache. */
  componentGeneration = 0
  private compCount = 1
  private readonly compMass: Float64Array
  private readonly compNodes: Int32Array
  private readonly ufParent: Int32Array
  private partitionDirty = false

  /** Per-edge break threshold, Weibull-scattered. Built once, never mutated. */
  private readonly edgeThresh: Float32Array
  /** Dead edges touching each node, and how many it started with. */
  private readonly deadIncident: Int32Array
  private readonly degree: Int32Array
  private readonly nodeEdgeStart: Int32Array
  private readonly nodeEdgeList: Int32Array
  private readonly frontHop: Int32Array
  /** Nodes on the ACTIVE crack front. Cleared for a piece when it separates. */
  private readonly frontSeed: Uint8Array
  private readonly edgeDamage: Float32Array
  private readonly bfsQueue: Int32Array
  /** Nodes held by a grip, contact, the ground or a wall. Cleared each step. */
  private readonly nodeConstrained: Uint8Array
  /** Threshold multiplier per node, >= 1. Recomputed once per step. */
  private readonly nodeHalo: Float32Array
  private readonly candIdx: Int32Array
  private readonly candExcess: Float32Array
  /**
   * Per PIECE: has this one already cracked, so it may only propagate?
   *
   * This was a single boolean for the whole object — "nucleation only ever
   * happens once" — and once is what it meant. A half could not be halved: the
   * middle of a half is far outside any existing front's process zone, so the
   * only branch that could break it was the nucleation branch, and that branch
   * was closed for the rest of the object's life the moment the first tear
   * started. Measured on the shipped tree: pull a stick apart, let the halves
   * settle, pull one half apart again for six seconds — 2 pieces, and the
   * second crack never nucleated at all. The owner's "масло рвётся только на 2
   * куска" was the flag, not a threshold.
   *
   * What the flag genuinely protects is the ONE-CRACK-PER-PIECE rule, and that
   * survives: a field-wide test with no such rule broke 6166 of 10235 edges
   * into 25 pieces with a flat break histogram — diffuse mush, not a tear. So
   * eligibility is cleared per piece and only when a piece actually SPLITS,
   * which `repartition` detects as a component that came out smaller than the
   * one it came from. A crack that is still running has not split anything yet,
   * so it cannot license a second crack alongside itself.
   */
  private readonly compHasFront: Uint8Array
  /** Scratch for carrying compHasFront across a relabel. See repartition(). */
  private readonly prevComp: Int32Array
  private readonly prevCompNodes: Int32Array
  private readonly prevHasFront: Uint8Array
  private readonly compOrigin: Int32Array
  /** Best nucleation candidate per piece, chosen in tearStep. */
  private readonly nucBest: Int32Array
  private readonly nucExcess: Float32Array
  /** Net grip demand per piece, and how many hands are asking. See solveGrips. */
  private readonly gripDemand: Float64Array
  private readonly gripCountPer: Int32Array
  private readonly gripForcePer: Float64Array

  /**
   * Edges the tear may break this RENDERED frame. Reset by the app outside its
   * catch-up loop, not by step(), or a hitch that runs eight steps back to back
   * would get eight budgets and sever the object in one frame.
   *
   * The law, not the number: ceil(0.08 * edges crossing one interior plane),
   * which is 12 at 17x5x5 and 25 at 25x7x7, so frames-to-sever stays roughly
   * constant across resolutions. It has to be a small ABSOLUTE integer — a cap
   * expressed as a fraction of LIVE edges was measured to be completely inert,
   * because 5% of 3279 is 164 and the criterion never produces that many.
   */
  readonly breakBudgetPerFrame: number
  private breakBudget = 0

  /** Volume constraints, one per cell: p0, p1(+x), p2(+y), p4(+z). */
  private readonly va: Int32Array
  private readonly vb: Int32Array
  private readonly vc: Int32Array
  private readonly vd: Int32Array
  private readonly restVol: Float32Array

  private readonly origin = new Vector3()
  private readonly cell = new Vector3()

  /**
   * Mean node speed, for audio.
   *
   * The name promises more than it delivers twice over: there is no
   * rate-dependent stiffening anywhere in the solver, and the value is the mean
   * absolute velocity COMPONENT rather than the mean speed.
   */
  motion = 0

  private _activeContacts = 0
  /**
   * How fast free motion bleeds off, per second. Raised in a room with nothing
   * to rest on, so a piece stops where the hand left it.
   */
  rigidDrag = 1.6
  /** Which substep of the current step solveContacts is on. */
  private contactPass = 0

  /** How many contact spheres were pressing on the last `step()`. */
  get activeContactCount(): number {
    return this._activeContacts
  }

  constructor(
    private readonly shape: StickShape,
    private readonly material: CoreMaterial,
    readonly config: CoreConfig = DEFAULT_CORE,
  ) {
    this.nx = config.nx
    this.ny = config.ny
    this.nz = config.nz
    this.count = this.nx * this.ny * this.nz

    this.pos = new Float32Array(this.count * 3)
    this.prev = new Float32Array(this.count * 3)
    this.vel = new Float32Array(this.count * 3)
    this.rest = new Float32Array(this.count * 3)
    this.invMass = new Float32Array(this.count)
    this.mass = new Float32Array(this.count)
    this.restLocal = new Float32Array(this.count * 3)

    // The lattice spans the stick's bounding box. Slight inset in y/z so the
    // outermost nodes sit inside the surface rather than exactly on it.
    const halfL = shape.length / 2
    this.origin.set(-halfL, -shape.halfHeight, -shape.halfDepth)
    this.cell.set(
      shape.length / (this.nx - 1),
      (2 * shape.halfHeight) / (this.ny - 1),
      (2 * shape.halfDepth) / (this.nz - 1),
    )

    for (let iz = 0; iz < this.nz; iz++) {
      for (let iy = 0; iy < this.ny; iy++) {
        for (let ix = 0; ix < this.nx; ix++) {
          const i = this.index(ix, iy, iz)
          const x = this.origin.x + ix * this.cell.x
          const y = this.origin.y + iy * this.cell.y
          const z = this.origin.z + iz * this.cell.z
          this.rest[i * 3] = x
          this.rest[i * 3 + 1] = y
          this.rest[i * 3 + 2] = z
          // Nodes on a face own half a cell, on an edge a quarter, at a corner
          // an eighth. Leaving every node at unit mass gives the lattice no
          // notion of the object's weight at all, which makes "grip force as a
          // multiple of weight" meaningless.
          const edge = (k: number, n: number) => (k === 0 || k === n - 1 ? 0.5 : 1)
          this.mass[i] = edge(ix, this.nx) * edge(iy, this.ny) * edge(iz, this.nz)
        }
      }
    }

    // Scale the raw weights to the real mass: 65 kg/m3 foam through a
    // superellipse filling ~85% of its bounding box gives about 7 grams.
    const volume = config.nx > 0
      ? shape.length * 2 * shape.halfHeight * 2 * shape.halfDepth * 0.85
      : 0
    const target = volume * 65
    let rawSum = 0
    for (let i = 0; i < this.count; i++) rawSum += this.mass[i]!
    const scale = rawSum > 0 ? target / rawSum : 1
    this.totalMass = target
    for (let i = 0; i < this.count; i++) {
      this.mass[i] = this.mass[i]! * scale
      this.invMass[i] = this.mass[i]! > 0 ? 1 / this.mass[i]! : 0
    }

    // Rest shape relative to its own centroid. Shape matching compares against
    // THIS, not against absolute lattice coordinates — which is precisely what
    // made the old equilibrium branch double as a world-space anchor.
    let cx = 0
    let cy = 0
    let cz = 0
    for (let i = 0; i < this.count; i++) {
      cx += this.rest[i * 3]! * this.mass[i]!
      cy += this.rest[i * 3 + 1]! * this.mass[i]!
      cz += this.rest[i * 3 + 2]! * this.mass[i]!
    }
    cx /= target || 1
    cy /= target || 1
    cz /= target || 1
    for (let i = 0; i < this.count; i++) {
      this.restLocal[i * 3] = this.rest[i * 3]! - cx
      this.restLocal[i * 3 + 1] = this.rest[i * 3 + 1]! - cy
      this.restLocal[i * 3 + 2] = this.rest[i * 3 + 2]! - cz
    }

    const edges = this.buildEdges()
    this.ea = edges.a
    this.eb = edges.b
    this.restLen = edges.len
    this.restLen0 = Float32Array.from(edges.len)
    this.compliance = edges.compliance

    const cells = this.buildCells()
    this.va = cells.a
    this.vb = cells.b
    this.vc = cells.c
    this.vd = cells.d
    this.restVol = cells.vol

    this.edgeAlive = new Uint8Array(this.ea.length)
    this.cellAlive = new Uint8Array(this.va.length)
    this.cellEdge = new Int32Array(this.va.length * 3)
    // Map each cell's three axis spans back to the edge that carries them, so a
    // dying edge can take its cells with it without a search.
    const edgeOf = new Map<number, number>()
    for (let e = 0; e < this.ea.length; e++) {
      const i = this.ea[e]!
      const j = this.eb[e]!
      edgeOf.set(Math.min(i, j) * this.count + Math.max(i, j), e)
    }
    const lookup = (i: number, j: number): number =>
      edgeOf.get(Math.min(i, j) * this.count + Math.max(i, j)) ?? -1
    for (let c = 0; c < this.va.length; c++) {
      this.cellEdge[c * 3] = lookup(this.va[c]!, this.vb[c]!)
      this.cellEdge[c * 3 + 1] = lookup(this.va[c]!, this.vc[c]!)
      this.cellEdge[c * 3 + 2] = lookup(this.va[c]!, this.vd[c]!)
    }

    this.nodeComponent = new Int32Array(this.count)
    this.compMass = new Float64Array(this.count)
    this.compNodes = new Int32Array(this.count)
    this.ufParent = new Int32Array(this.count)
    // One whole piece, and it has never cracked. compNodes has to be right from
    // the start: repartition decides "is this the same piece I saw last step?"
    // by comparing node counts, and a leading zero here reads as a split.
    this.compNodes[0] = this.count
    this.compHasFront = new Uint8Array(this.count)
    this.prevComp = new Int32Array(this.count)
    this.prevCompNodes = new Int32Array(this.count)
    this.prevHasFront = new Uint8Array(this.count)
    this.compOrigin = new Int32Array(this.count)
    this.nucBest = new Int32Array(this.count)
    this.nucExcess = new Float32Array(this.count)
    this.gripDemand = new Float64Array(this.count * 3)
    this.gripCountPer = new Int32Array(this.count)
    this.gripForcePer = new Float64Array(this.count)

    // Weibull thresholds, median-normalised, deterministic in the edge index —
    // the same idiom as the shell's bondThresh, and hashed rather than
    // Math.random() so a stick tears the same way twice and a bug report can be
    // reproduced.
    this.edgeThresh = new Float32Array(this.ea.length)
    const norm = Math.pow(Math.LN2, 1 / TEAR_WEIBULL_M)
    for (let e = 0; e < this.ea.length; e++) {
      const h = Math.sin(e * 12.9898 + 78.233) * 43758.5453
      const u = Math.min(0.999999, Math.max(1e-6, h - Math.floor(h)))
      // Clamped below. A Weibull tail at m = 5 hands the unluckiest edges about
      // a quarter of the nominal threshold, and that defeats the grip halo
      // outright: measured, nucleation jumped back to 13 mm from the grip target
      // because one scattered edge inside the protected zone was weak enough to
      // go first. Scatter is there to make the tear line WANDER, not to seed
      // failures wherever the lattice happens to be held.
      const w = Math.pow(-Math.log(1 - u), 1 / TEAR_WEIBULL_M) / norm
      this.edgeThresh[e] = EPS_BREAK * Math.max(0.65, w)
    }

    this.degree = new Int32Array(this.count)
    for (let e = 0; e < this.ea.length; e++) {
      this.degree[this.ea[e]!]++
      this.degree[this.eb[e]!]++
    }

    // CSR of incident edges per node, built once. Topology only ever loses
    // edges, never gains them, so the index stays valid for the object's life
    // and the crack-front walk can skip dead entries instead of rebuilding.
    this.nodeEdgeStart = new Int32Array(this.count + 1)
    for (let i = 0; i < this.count; i++) {
      this.nodeEdgeStart[i + 1] = this.nodeEdgeStart[i]! + this.degree[i]!
    }
    this.nodeEdgeList = new Int32Array(this.ea.length * 2)
    const fill = this.nodeEdgeStart.slice(0, this.count)
    for (let e = 0; e < this.ea.length; e++) {
      this.nodeEdgeList[fill[this.ea[e]!]!++] = e
      this.nodeEdgeList[fill[this.eb[e]!]!++] = e
    }
    this.frontHop = new Int32Array(this.count)
    this.frontSeed = new Uint8Array(this.count)
    this.edgeDamage = new Float32Array(this.ea.length)
    this.bfsQueue = new Int32Array(this.count)

    this.deadIncident = new Int32Array(this.count)
    this.nodeConstrained = new Uint8Array(this.count)
    this.nodeHalo = new Float32Array(this.count)
    this.candIdx = new Int32Array(this.ea.length)
    this.candExcess = new Float32Array(this.ea.length)

    // Count what a single interior plane actually severs, and take the budget
    // from that, so the pacing holds if the lattice is ever refined.
    const mid = this.nx >> 1
    let crossing = 0
    for (let e = 0; e < this.ea.length; e++) {
      if ((this.ea[e]! % this.nx < mid) !== (this.eb[e]! % this.nx < mid)) crossing++
    }
    this.breakBudgetPerFrame = Math.max(1, Math.ceil(0.08 * crossing))

    this.reset()
  }

  private index(ix: number, iy: number, iz: number): number {
    return ix + iy * this.nx + iz * this.nx * this.ny
  }

  /**
   * Structural, shear and bend distance constraints.
   *
   * Shear is what stops the lattice collapsing into a parallelogram under a
   * sideways press; bend (two-step) keeps the long axis from folding like a
   * hinge, which a stick this slender otherwise does readily.
   */
  private buildEdges() {
    const a: number[] = []
    const b: number[] = []
    const len: number[] = []
    const compliance: number[] = []

    const restDist = (i: number, j: number) =>
      Math.hypot(
        this.rest[i * 3]! - this.rest[j * 3]!,
        this.rest[i * 3 + 1]! - this.rest[j * 3 + 1]!,
        this.rest[i * 3 + 2]! - this.rest[j * 3 + 2]!,
      )

    // Compliance from the instantaneous modulus: alpha = 1 / (E0 * L0).
    const e0 = this.material.e0
    const add = (i: number, j: number, scale: number) => {
      const l = restDist(i, j)
      a.push(i)
      b.push(j)
      len.push(l)
      compliance.push(scale / (e0 * l))
    }

    for (let iz = 0; iz < this.nz; iz++) {
      for (let iy = 0; iy < this.ny; iy++) {
        for (let ix = 0; ix < this.nx; ix++) {
          const i = this.index(ix, iy, iz)
          if (ix + 1 < this.nx) add(i, this.index(ix + 1, iy, iz), 1)
          if (iy + 1 < this.ny) add(i, this.index(ix, iy + 1, iz), 1)
          if (iz + 1 < this.nz) add(i, this.index(ix, iy, iz + 1), 1)

          // Face diagonals.
          if (ix + 1 < this.nx && iy + 1 < this.ny) {
            add(i, this.index(ix + 1, iy + 1, iz), 2)
            add(this.index(ix + 1, iy, iz), this.index(ix, iy + 1, iz), 2)
          }
          if (iy + 1 < this.ny && iz + 1 < this.nz) {
            add(i, this.index(ix, iy + 1, iz + 1), 2)
            add(this.index(ix, iy + 1, iz), this.index(ix, iy, iz + 1), 2)
          }
          if (ix + 1 < this.nx && iz + 1 < this.nz) {
            add(i, this.index(ix + 1, iy, iz + 1), 2)
            add(this.index(ix + 1, iy, iz), this.index(ix, iy, iz + 1), 2)
          }

          // Bend along the long axis only — that is the direction that folds.
          if (ix + 2 < this.nx) add(i, this.index(ix + 2, iy, iz), 6)
        }
      }
    }

    return {
      a: Int32Array.from(a),
      b: Int32Array.from(b),
      len: Float32Array.from(len),
      compliance: Float32Array.from(compliance),
    }
  }

  private buildCells() {
    const a: number[] = []
    const b: number[] = []
    const c: number[] = []
    const d: number[] = []
    const vol: number[] = []
    const v0 = this.cell.x * this.cell.y * this.cell.z
    for (let iz = 0; iz + 1 < this.nz; iz++) {
      for (let iy = 0; iy + 1 < this.ny; iy++) {
        for (let ix = 0; ix + 1 < this.nx; ix++) {
          a.push(this.index(ix, iy, iz))
          b.push(this.index(ix + 1, iy, iz))
          c.push(this.index(ix, iy + 1, iz))
          d.push(this.index(ix, iy, iz + 1))
          vol.push(v0)
        }
      }
    }
    return {
      a: Int32Array.from(a),
      b: Int32Array.from(b),
      c: Int32Array.from(c),
      d: Int32Array.from(d),
      vol: Float32Array.from(vol),
    }
  }

  /**
   * Sever every constraint crossing an x-plane between lattice layers.
   *
   * The harness the whole tear is built and judged against: it produces the
   * exact topology a real tear produces, without needing a criterion to fire
   * first, so per-component motion can be verified before anything can break on
   * its own.
   */
  cut(layer: number): { edges: number; cells: number } {
    let edges = 0
    let cells = 0
    const side = (i: number): number => (i % this.nx < layer ? 0 : 1)
    for (let e = 0; e < this.ea.length; e++) {
      if (!this.edgeAlive[e]) continue
      if (side(this.ea[e]!) !== side(this.eb[e]!)) {
        this.edgeAlive[e] = 0
        edges++
      }
    }
    for (let c = 0; c < this.va.length; c++) {
      if (!this.cellAlive[c]) continue
      const s = side(this.va[c]!)
      if (s !== side(this.vb[c]!) || s !== side(this.vc[c]!) || s !== side(this.vd[c]!)) {
        this.cellAlive[c] = 0
        cells++
      }
    }
    if (edges) this.partitionDirty = true
    return { edges, cells }
  }

  /**
   * Hand the tear a fresh budget. Call once per RENDERED frame, outside any
   * catch-up loop.
   */
  beginFrame(): void {
    this.breakBudget = this.breakBudgetPerFrame
  }

  /**
   * Break edges. Nucleate ONCE, then propagate only from the existing front.
   *
   * The front rule is the whole design, and three more obvious schemes were
   * measured and rejected before it:
   *
   * - A field-wide threshold test gives DIFFUSE MUSH, not a tear. Even with a
   *   cap, clamped tip relief, grip exclusion and a ductile window, it broke
   *   6166 of 10235 edges into 25 pieces with a break histogram essentially FLAT
   *   across every layer. That is the failure the fracture literature avoids by
   *   treating fracture as a crack-FRONT event rather than a field test.
   * - A per-frame cap expressed as a fraction of live edges is INERT: 5% is 164
   *   edges against an unguarded peak of 199, and capped and uncapped runs came
   *   out identical to the digit.
   * - Unconditional tip relief CASCADES — see TIP_RELIEF_FLOOR.
   *
   * Called once per step, after the substeps and BEFORE relax(), so relax does
   * not move the divisor in the middle of the measurement.
   */
  private tearStep(dt: number, catchUp: boolean): void {
    // A hitch runs up to eight steps back to back with the grip target walking
    // the whole way. Tearing is irreversible, so it must not happen on time the
    // player did not experience.
    if (catchUp || this.breakBudget <= 0) return

    this.updateHalo()
    this.updateFront()

    let nCand = 0
    for (let c = 0; c < this.compCount; c++) {
      this.nucBest[c] = -1
      this.nucExcess[c] = 0
    }

    for (let e = 0; e < this.ea.length; e++) {
      if (!this.edgeAlive[e]) continue
      const a = this.ea[e]!
      const b = this.eb[e]!
      const i = a * 3
      const j = b * 3
      const len = Math.hypot(
        this.pos[i]! - this.pos[j]!,
        this.pos[i + 1]! - this.pos[j + 1]!,
        this.pos[i + 2]! - this.pos[j + 2]!,
      )
      const strain = len / this.restLen[e]! - 1
      if (strain <= 0) continue

      const hops = Math.min(this.frontHop[a]!, this.frontHop[b]!)
      // Relief by hop, not by how chewed-up the endpoints are. Stress
      // concentrates just AHEAD of a crack tip, so that is where the material
      // is weakened.
      const relief =
        hops <= PROCESS_ZONE
          ? TIP_RELIEF_FLOOR + (1 - TIP_RELIEF_FLOOR) * (hops / (PROCESS_ZONE + 1))
          : 1
      const thresh = this.edgeThresh[e]! * this.nodeHalo[a]! * this.nodeHalo[b]! * relief
      const load = strain / thresh
      if (load <= 1) {
        if (this.edgeDamage[e]! > 0) this.edgeDamage[e]! *= Math.exp(-dt / TEAR_HEAL)
        continue
      }
      const hold = hops <= PROCESS_ZONE ? TEAR_HOLD / TIP_SPEEDUP : TEAR_HOLD
      const dmg = (this.edgeDamage[e]! += ((load - 1) * dt) / hold)
      if (dmg < 1) continue

      if (hops <= PROCESS_ZONE) {
        // Inside the process zone: a candidate.
        this.candIdx[nCand] = e
        this.candExcess[nCand] = load - 1
        nCand++
      } else {
        // Outside it: a nucleation site, but only for a piece that has not
        // cracked yet. Asked per piece, so a half that has just been torn off
        // can start a crack of its own while the piece next to it cannot start
        // a second one alongside the crack it already has.
        const c = this.nodeComponent[a]!
        if (!this.compHasFront[c] && load - 1 > this.nucExcess[c]!) {
          this.nucBest[c] = e
          this.nucExcess[c] = load - 1
        }
      }
    }

    // Nucleate at most one crack per piece, and never in the same step as
    // propagation — the front has to exist before there is anything to run from.
    let nucleated = false
    for (let c = 0; c < this.compCount; c++) {
      const e = this.nucBest[c]!
      if (e < 0) continue
      this.kill(e)
      this.compHasFront[c] = 1
      nucleated = true
    }
    if (nucleated) return
    if (!nCand) return

    // Break the most overloaded first, up to the budget. Partial selection
    // rather than a full sort: nCand is small and the budget is smaller.
    const take = Math.min(this.breakBudget, nCand)
    for (let k = 0; k < take; k++) {
      let pick = k
      for (let s = k + 1; s < nCand; s++) {
        if (this.candExcess[s]! > this.candExcess[pick]!) pick = s
      }
      const e = this.candIdx[pick]!
      this.candIdx[pick] = this.candIdx[k]!
      this.candExcess[pick] = this.candExcess[k]!
      this.candIdx[k] = e
      this.kill(e)
    }
  }

  /** Sever one edge and take any volume cell that depended on it with it. */
  private kill(e: number): void {
    if (!this.edgeAlive[e]) return
    this.edgeAlive[e] = 0
    this.deadIncident[this.ea[e]!]++
    this.deadIncident[this.eb[e]!]++
    this.frontSeed[this.ea[e]!] = 1
    this.frontSeed[this.eb[e]!] = 1
    this.breakBudget--
    this.partitionDirty = true
    for (let c = 0; c < this.va.length; c++) {
      if (!this.cellAlive[c]) continue
      if (this.cellEdge[c * 3] === e || this.cellEdge[c * 3 + 1] === e || this.cellEdge[c * 3 + 2] === e) {
        this.cellAlive[c] = 0
      }
    }
  }

  /**
   * Hop distance from the crack front, walked over LIVE edges only.
   *
   * The obvious propagation rule — "a candidate must share a node with an edge
   * that already broke" — is self-extinguishing, and measurably so. Severing an
   * edge frees its two endpoints to drift apart, which RELIEVES every remaining
   * edge incident to them. Traced during a two-handed pull: 57 edges stood over
   * threshold and exactly 0 of them touched the front, so the tear nucleated and
   * then sat there for the rest of the pull. Bucketed by hop, the overloaded
   * material sat at 1-4 hops out, peaking at 2-3 — the process zone ahead of the
   * tip, exactly where continuum fracture puts it.
   *
   * Walking live edges rather than distance in space matters: a crack must not
   * jump the gap it has already opened.
   */
  private updateFront(): void {
    this.frontHop.fill(PROCESS_ZONE + 1)
    let head = 0
    let tail = 0
    for (let i = 0; i < this.count; i++) {
      // Seeded on the ACTIVE front, not on every edge that ever died. The two
      // are the same thing right up until a piece comes off, and then they are
      // not: the face a tear leaves behind is a free surface, and a free surface
      // is not a loaded crack tip. Seeding from it made every later crack in
      // that piece compete with its own history — measured on a half being
      // pulled apart a second time, the half stretched to 1.97x its length and
      // shed 43 edges in six seconds, against the 417 the first tear took 0.5 s
      // to shed, because the candidate set was dominated by the old torn face
      // and the fresh crack never got the budget to run. `repartition` clears
      // these for a piece at the moment it separates.
      if (this.frontSeed[i]!) {
        this.frontHop[i] = 0
        this.bfsQueue[tail++] = i
      }
    }
    while (head < tail) {
      const u = this.bfsQueue[head++]!
      const d = this.frontHop[u]!
      if (d >= PROCESS_ZONE) continue
      for (let k = this.nodeEdgeStart[u]!; k < this.nodeEdgeStart[u + 1]!; k++) {
        const e = this.nodeEdgeList[k]!
        if (!this.edgeAlive[e]) continue
        const v = this.ea[e]! === u ? this.eb[e]! : this.ea[e]!
        if (this.frontHop[v]! <= d + 1) continue
        this.frontHop[v] = d + 1
        this.bfsQueue[tail++] = v
      }
    }
  }

  /** Threshold multiplier near anything holding the lattice. See HALO_SCALE. */
  private updateHalo(): void {
    this.nodeHalo.fill(1)
    // Anchored on the nodes the hand is actually HOLDING, not on the grip
    // target. The target is where the hand is heading, and in a two-handed pull
    // it walks away from the body continuously — so a target-centred halo slides
    // off the material it exists to protect and leaves the gripped region bare.
    // Measured: the tear then nucleated 6.8 mm from the hand, inside it.
    for (const g of this.grips.values()) {
      for (const n of g.nodes) {
        const px = this.pos[n * 3]!
        const py = this.pos[n * 3 + 1]!
        const pz = this.pos[n * 3 + 2]!
        for (let i = 0; i < this.count; i++) {
          const d = Math.hypot(
            this.pos[i * 3]! - px,
            this.pos[i * 3 + 1]! - py,
            this.pos[i * 3 + 2]! - pz,
          )
          if (d > HALO_RADIUS) continue
          const v = haloAt(d)
          if (v > this.nodeHalo[i]!) this.nodeHalo[i] = v
        }
        this.nodeHalo[n] = HALO_SCALE
      }
    }
    // Contacts, the ground and the walls get the same METRIC treatment. Marking
    // only the node a fingertip actually pushed leaves its immediate neighbours
    // unprotected, and they are exactly where a press concentrates strain:
    // measured, a 6 mm press held for 30 s broke 45 edges around an unprotected
    // contact.
    for (let i = 0; i < this.count; i++) {
      if (!this.nodeConstrained[i]) continue
      const px = this.pos[i * 3]!
      const py = this.pos[i * 3 + 1]!
      const pz = this.pos[i * 3 + 2]!
      for (let j = 0; j < this.count; j++) {
        const d = Math.hypot(
          this.pos[j * 3]! - px,
          this.pos[j * 3 + 1]! - py,
          this.pos[j * 3 + 2]! - pz,
        )
        if (d > HALO_RADIUS) continue
        const v = haloAt(d)
        if (v > this.nodeHalo[j]!) this.nodeHalo[j] = v
      }
    }
  }

  /**
   * Re-label connected components over the LIVE edges.
   *
   * Runs once per step, before the first integrate, and only on frames where an
   * edge died. Repartitioning mid-step would leave `dampDeformation` grouping
   * material that is no longer connected for the rest of the substeps.
   */
  private repartition(): void {
    const uf = this.ufParent
    for (let i = 0; i < this.count; i++) uf[i] = i
    const find = (x: number): number => {
      let r = x
      while (uf[r] !== r) r = uf[r]!
      while (uf[x] !== r) {
        const n = uf[x]!
        uf[x] = r
        x = n
      }
      return r
    }
    for (let e = 0; e < this.ea.length; e++) {
      if (!this.edgeAlive[e]) continue
      const ra = find(this.ea[e]!)
      const rb = find(this.eb[e]!)
      if (ra !== rb) uf[ra] = rb
    }

    // Ids are handed out in node order, so they are not stable across a split:
    // the piece that was 0 last step may be 1 this step. Anything carried
    // per-component has to be carried through explicitly.
    this.prevComp.set(this.nodeComponent)
    this.prevCompNodes.set(this.compNodes)
    this.prevHasFront.set(this.compHasFront)

    const label = new Map<number, number>()
    this.compMass.fill(0)
    this.compNodes.fill(0)
    for (let i = 0; i < this.count; i++) {
      const r = find(i)
      let id = label.get(r)
      if (id === undefined) {
        id = label.size
        label.set(r, id)
        // Edges only ever die here, so a component can split but never merge.
        // That makes every node of a new component a member of the same old
        // one, and the first node found is enough to name it.
        this.compOrigin[id] = this.prevComp[i]!
      }
      this.nodeComponent[i] = id
      this.compMass[id] += this.mass[i]!
      this.compNodes[id]++
    }
    this.compCount = label.size

    // Who is allowed to start a NEW crack. A piece that came out of this relabel
    // the same size as the one it came from is the same piece still cracking,
    // and it keeps its front: that is what stops a running tear licensing a
    // second crack beside itself and turning the stick to mush. A piece that
    // came out SMALLER has just been separated, and its torn face is a free
    // surface rather than a loaded crack tip, so it starts clean and can be torn
    // again. This is the whole of "рвётся только на 2 куска".
    for (let c = 0; c < this.compCount; c++) {
      const from = this.compOrigin[c]!
      const unchanged = this.compNodes[c] === this.prevCompNodes[from]!
      this.compHasFront[c] = unchanged && this.prevHasFront[from]! ? 1 : 0
    }
    // A piece that just separated keeps no crack front either. Its torn face is
    // finished material: it has already relieved everything it was ever going to
    // relieve, and leaving it seeded makes the next tear in that piece fight it.
    // Cleared here rather than in kill() because a crack that is still running
    // has not separated anything yet and must keep the front it is running on.
    for (let i = 0; i < this.count; i++) {
      if (!this.compHasFront[this.nodeComponent[i]!]) this.frontSeed[i] = 0
    }
    this.componentGeneration++
  }

  /** How many disconnected pieces the body is currently in. */
  get componentCount(): number {
    return this.compCount
  }

  get liveEdgeCount(): number {
    let n = 0
    for (let e = 0; e < this.edgeAlive.length; e++) n += this.edgeAlive[e]!
    return n
  }

  /** x of every severed edge's midpoint. For asserting WHERE a tear happened. */
  deadEdgeMidpoints(): number[] {
    const out: number[] = []
    for (let e = 0; e < this.edgeAlive.length; e++) {
      if (this.edgeAlive[e]) continue
      out.push((this.pos[this.ea[e]! * 3]! + this.pos[this.eb[e]! * 3]!) * 0.5)
    }
    return out
  }

  /**
   * Does any severed edge touch a node a hand is holding?
   *
   * The material-space form of "never tears inside your own hand". Asking the
   * same question in world space does not work and quietly measures the wrong
   * thing: once the halves part they are dragged along by the hands, so a
   * midpoint that broke 24 mm clear of the grip reads as 7 mm from it two
   * seconds later purely because the material moved. Cracks do not un-tear —
   * that reading was motion, not fracture. Node indices cannot drift.
   */
  deadEdgeTouchesGrip(): boolean {
    for (const g of this.grips.values()) {
      for (const n of g.nodes) {
        if (this.deadIncident[n]! > 0) return true
      }
    }
    return false
  }

  /** Severed edges per lattice x-layer. A tear peaks; mush is flat. */
  deadEdgeHistogram(): number[] {
    const hist = new Array<number>(this.nx).fill(0)
    for (let e = 0; e < this.edgeAlive.length; e++) {
      if (this.edgeAlive[e]) continue
      const layer = Math.round(((this.ea[e]! % this.nx) + (this.eb[e]! % this.nx)) / 2)
      hist[Math.min(this.nx - 1, Math.max(0, layer))]!++
    }
    return hist
  }

  reset(): void {
    this.pos.set(this.rest)
    this.prev.set(this.rest)
    this.edgeAlive.fill(1)
    this.cellAlive.fill(1)
    this.nodeComponent.fill(0)
    this.compCount = 1
    this.compMass.fill(0)
    this.compMass[0] = this.totalMass
    // Same reason as in the constructor: repartition compares against these, so
    // a stale count would read as a split and hand the fresh stick a free crack.
    this.compNodes.fill(0)
    this.compNodes[0] = this.count
    this.compHasFront.fill(0)
    this.partitionDirty = false
    this.componentGeneration++
    this.deadIncident.fill(0)
    this.nodeConstrained.fill(0)
    this.nodeHalo.fill(1)
    // Damage is history, and reset is meant to erase history. Carrying it over
    // leaves every edge that was nearly gone still nearly gone, so the fresh
    // stick tears the instant it is touched.
    this.edgeDamage.fill(0)
    this.frontHop.fill(PROCESS_ZONE + 1)
    this.frontSeed.fill(0)
    this.breakBudget = 0

    // Start RESTING on the tray, not hovering 55 mm above it. The rest lattice
    // is built centred on the origin so that shape matching and the shell's
    // bindings have a clean reference frame, but leaving the live positions
    // there means the object free-falls the moment gravity is switched on and
    // shatters its own shell on landing before the player has touched it.
    // Shape matching is translation-invariant, so moving only the live
    // positions costs nothing.
    if (this.config.gravity !== 0) {
      const drop = this.config.trayY + this.shape.halfHeight
      for (let i = 0; i < this.count; i++) {
        this.pos[i * 3 + 1] = this.pos[i * 3 + 1]! + drop
        this.prev[i * 3 + 1] = this.prev[i * 3 + 1]! + drop
      }
    }
    this.vel.fill(0)
    this.restLen.set(this.restLen0)
    this.motion = 0
  }

  /**
   * Swap the playfield the body lives in.
   *
   * The studio has a tray to rest on and walls a few centimetres out, both
   * sized for a 165 mm macro frame. A player's own room has neither: an
   * invisible floor halfway up the picture is a bug you can see — measured, a
   * body summoned 30 mm below centre was shoved back up to -1 mm by a tray that
   * was no longer being drawn — and walls at 140 mm would stop the butter dead
   * a third of the way across the view.
   *
   * That last argument is the one to check against the CURRENT lens, because it
   * has already gone stale once. It used to read "a 577 mm view", a frame that
   * never shipped — the constants framed 414 mm, and they now frame 817. The
   * caller's 0.32 was chosen against 414, where it sat at 154.5 % of the
   * half-frame and so was safely outside the shot; against 817 it is 78.3 %,
   * which is an invisible wall INSIDE the picture. A wall is only harmless
   * while it is wider than the half-frame `AR_HORIZONTAL_FOV` and `AR_DISTANCE`
   * imply, so it is not independent of them.
   *
   * `trayY` of -Infinity is how the ground is switched off: solveGround's own
   * `depth <= 0` test then skips every node, with no branch added to the loop.
   * Call before any grip is taken, since a grip freezes its reach against these
   * numbers at commit.
   */
  setBounds(trayY: number, boundX: number, boundYTop: number): void {
    const c = this.config as { trayY: number; boundX: number; boundYTop: number }
    c.trayY = trayY
    c.boundX = boundX
    c.boundYTop = boundYTop
  }

  /** Bring the body to a dead stop where it is. */
  stop(): void {
    this.vel.fill(0)
    this.prev.set(this.pos)
  }

  /**
   * Put the whole body somewhere else, instantly and without deforming it.
   *
   * `prev` travels with `pos`, so this is a teleport rather than a shove: no
   * velocity is created and nothing is strained. Shape matching is built around
   * the current centroid, and the shell samples the lattice, so both follow for
   * free. The rest shape is deliberately NOT moved — it is stored as offsets
   * about the body's own centre and has no opinion about where that centre is.
   */
  moveTo(x: number, y: number, z: number): void {
    const c = this.centroid(_moveTmp)
    const dx = x - c.x
    const dy = y - c.y
    const dz = z - c.z
    for (let i = 0; i < this.count; i++) {
      const i3 = i * 3
      this.pos[i3] = this.pos[i3]! + dx
      this.pos[i3 + 1] = this.pos[i3 + 1]! + dy
      this.pos[i3 + 2] = this.pos[i3 + 2]! + dz
      this.prev[i3] = this.prev[i3]! + dx
      this.prev[i3 + 1] = this.prev[i3 + 1]! + dy
      this.prev[i3 + 2] = this.prev[i3 + 2]! + dz
    }
  }

  /** Bind an arbitrary rest-space point to the lattice, once, at load. */
  bind(x: number, y: number, z: number): LatticeBinding {
    const gx = (x - this.origin.x) / this.cell.x
    const gy = (y - this.origin.y) / this.cell.y
    const gz = (z - this.origin.z) / this.cell.z
    const ix = Math.min(this.nx - 2, Math.max(0, Math.floor(gx)))
    const iy = Math.min(this.ny - 2, Math.max(0, Math.floor(gy)))
    const iz = Math.min(this.nz - 2, Math.max(0, Math.floor(gz)))
    return {
      base: this.index(ix, iy, iz),
      // Clamped rather than wrapped: points on the surface can sit slightly
      // outside the lattice, and they should ride the nearest cell, not fold in.
      fx: Math.min(1.4, Math.max(-0.4, gx - ix)),
      fy: Math.min(1.4, Math.max(-0.4, gy - iy)),
      fz: Math.min(1.4, Math.max(-0.4, gz - iz)),
    }
  }

  /**
   * Trilinear blend of the deformed lattice at a bound point.
   *
   * Once the lattice is in pieces the plain blend is wrong, and wrong in the
   * most visible way there is: a cell straddling the tear has corners on both
   * sides, so a surface vertex bound to it averages the two and the skin spans
   * the gap like a rubber sheet, hiding the very thing the player just did. The
   * masked path restricts the blend to the corners of whichever component owns
   * most of the weight, so the surface commits to one side of the tear.
   *
   * The whole lattice is one component almost all of the time, so that case
   * keeps its own untouched loop rather than paying for the mask.
   */
  sample(binding: LatticeBinding, out: Vector3): Vector3 {
    const { base, fx, fy, fz } = binding
    const sx = 1
    const sy = this.nx
    const sz = this.nx * this.ny

    if (this.compCount === 1) {
      let x = 0
      let y = 0
      let z = 0
      for (let k = 0; k < 8; k++) {
        const bx = k & 1
        const by = (k >> 1) & 1
        const bz = (k >> 2) & 1
        const w = (bx ? fx : 1 - fx) * (by ? fy : 1 - fy) * (bz ? fz : 1 - fz)
        if (w === 0) continue
        const n = base + bx * sx + by * sy + bz * sz
        x += this.pos[n * 3]! * w
        y += this.pos[n * 3 + 1]! * w
        z += this.pos[n * 3 + 2]! * w
      }
      return out.set(x, y, z)
    }

    let owner = -1
    let ownerWeight = 0
    for (let k = 0; k < 8; k++) {
      const w =
        ((k & 1) ? fx : 1 - fx) * (((k >> 1) & 1) ? fy : 1 - fy) * (((k >> 2) & 1) ? fz : 1 - fz)
      if (w <= 0) continue
      const comp = this.nodeComponent[base + (k & 1) * sx + ((k >> 1) & 1) * sy + ((k >> 2) & 1) * sz]!
      // A crumb of one or two nodes has no volume, but it will happily win the
      // ownership vote for a cell it touches and then drag that cell's surface
      // vertices onto itself — seen on screen as a long ribbon of butter
      // trailing off a torn piece toward a speck. Surface belongs to pieces big
      // enough to have an inside.
      if (this.compNodes[comp]! < MIN_SURFACE_NODES) continue
      let total = 0
      for (let m = 0; m < 8; m++) {
        const wm =
          ((m & 1) ? fx : 1 - fx) * (((m >> 1) & 1) ? fy : 1 - fy) * (((m >> 2) & 1) ? fz : 1 - fz)
        if (wm <= 0) continue
        const n = base + (m & 1) * sx + ((m >> 1) & 1) * sy + ((m >> 2) & 1) * sz
        if (this.nodeComponent[n]! === comp) total += wm
      }
      if (total > ownerWeight) {
        ownerWeight = total
        owner = comp
      }
    }

    let x = 0
    let y = 0
    let z = 0
    // Every corner belongs to a crumb: no piece is big enough to own this cell,
    // so blend them all rather than renormalising by a zero weight, which would
    // fling the vertex to the world origin.
    const unowned = owner < 0
    for (let k = 0; k < 8; k++) {
      const w =
        ((k & 1) ? fx : 1 - fx) * (((k >> 1) & 1) ? fy : 1 - fy) * (((k >> 2) & 1) ? fz : 1 - fz)
      if (w <= 0) continue
      const n = base + (k & 1) * sx + ((k >> 1) & 1) * sy + ((k >> 2) & 1) * sz
      if (!unowned && this.nodeComponent[n]! !== owner) continue
      x += this.pos[n * 3]! * w
      y += this.pos[n * 3 + 1]! * w
      z += this.pos[n * 3 + 2]! * w
      if (unowned) ownerWeight += w
    }
    const inv = ownerWeight > 0 ? 1 / ownerWeight : 0
    return out.set(x * inv, y * inv, z * inv)
  }

  /**
   * Which piece a bound point belongs to — the same dominant component
   * `sample` commits to. The renderer needs it to spot surface triangles that
   * straddle the tear.
   */
  componentAt(binding: LatticeBinding): number {
    const { base, fx, fy, fz } = binding
    const sx = 1
    const sy = this.nx
    const sz = this.nx * this.ny
    let owner = -1
    let ownerWeight = 0
    let fallback = 0
    let fallbackWeight = 0
    for (let k = 0; k < 8; k++) {
      const w =
        ((k & 1) ? fx : 1 - fx) * (((k >> 1) & 1) ? fy : 1 - fy) * (((k >> 2) & 1) ? fz : 1 - fz)
      if (w <= 0) continue
      const comp = this.nodeComponent[base + (k & 1) * sx + ((k >> 1) & 1) * sy + ((k >> 2) & 1) * sz]!
      if (w > fallbackWeight) {
        fallbackWeight = w
        fallback = comp
      }
      // See sample(): a crumb must not own surface.
      if (this.compNodes[comp]! < MIN_SURFACE_NODES) continue
      let total = 0
      for (let m = 0; m < 8; m++) {
        const wm =
          ((m & 1) ? fx : 1 - fx) * (((m >> 1) & 1) ? fy : 1 - fy) * (((m >> 2) & 1) ? fz : 1 - fz)
        if (wm <= 0) continue
        const n = base + (m & 1) * sx + ((m >> 1) & 1) * sy + ((m >> 2) & 1) * sz
        if (this.nodeComponent[n]! === comp) total += wm
      }
      if (total > ownerWeight) {
        ownerWeight = total
        owner = comp
      }
    }
    return owner < 0 ? fallback : owner
  }

  step(dt: number, contacts: readonly SphereContact[], catchUp = false): void {
    // Recorded for ShellSim, which needs to know whether anything is actually
    // touching the object. It cannot be given a defaulted `contacts` parameter
    // of its own: a default of `[]` would silently mean "nothing is ever
    // pressing", which is the wrong answer in the direction that disables shell
    // fatigue entirely. The core already has the truth, so it publishes it.
    //
    // This makes step ordering load-bearing: core.step() must run before
    // sim.step() in the same frame. That holds at every call site today.
    // Counted from what actually TOUCHED, not from what was submitted. Counting
    // submitted spheres meant a fingertip a metre away read as pressing, and
    // ShellSim gates on this: `pressed` suppresses relaxBaseline, so a stale
    // zero-strain reference never caught up with the object's real resting shape
    // and the accumulated difference opened bonds all over it. Measured with the
    // old count: one far-away sphere gave activeContactCount = 1.
    this._activeContacts = 0
    this.contactPass = 0
    this.nodeConstrained.fill(0)

    // Repartition ONCE, here, before the first integrate — never mid-step.
    // Doing it between substeps would leave dampDeformation grouping material
    // that is no longer connected for the rest of the step.
    if (this.partitionDirty) {
      this.repartition()
      this.partitionDirty = false
    }

    const h = Math.min(dt, 1 / 30) / this.config.substeps
    for (let s = 0; s < this.config.substeps; s++) {
      this.integrate(h)
      // Internal constraints must not move the body as a whole. XPBD's
      // Gauss-Seidel sweep is not momentum-conserving — each projection is
      // weighted by inverse mass, so the corrections do not sum to zero — and
      // recentre() was silently absorbing that bias. With it gone the bias
      // showed up immediately: a 45 mm drag recoiled 100 mm backwards on
      // release. Capturing the centroid before the internal solves and
      // restoring it after removes only the drift THEY caused, measured against
      // the body's own centre. That is not a pin: the grip and contacts run
      // afterwards and are free to move the object anywhere.
      this.centroid(_c0)
      this.solveDistance(h)
      this.solveVolume(h)
      this.solveShapeMatch(h)
      this.restoreCentroid(_c0)

      // Ground BEFORE grips and contacts. Position-level friction cancels a
      // node's whole tangential slide when it falls inside the static cone, and
      // it cannot see how much force is driving that slide — so whichever
      // constraint runs last wins outright. Solved last, friction pinned the
      // object to the tray against a grip pulling with sixty times its weight.
      // Solved first, the hand gets the final say and friction still holds a
      // resting object still, which is all it is there for.
      this.solveGround()
      this.advanceGrips(h)
      this.solveGrips(h)
      this.solveContacts(contacts)
      this.solveBounds()
      this.pinDepthPlane()
      this.finish(h)
    }
    this.tearStep(dt, catchUp)
    // Plastic flow is irreversible too, so it is suppressed on catch-up steps
    // for the same reason tearing is.
    if (!catchUp) this.relax(Math.min(dt, 1 / 30))
    this.measureMotion()
  }

  /**
   * Damp DEFORMATION only, never rigid motion.
   *
   * The old version damped absolute velocity, which quietly gave the whole body
   * a terminal velocity of about 0.79 m/s — a fourth pin nobody had named. A
   * thrown or dropped object was damped exactly as hard as a wobbling one, so
   * nothing could ever look thrown. Extracting the rigid linear and angular
   * velocity and damping only what is left over makes the body free to move
   * while still killing the ringing that makes foam look like jelly.
   */
  private dampDeformation(h: number): void {
    const damp = Math.exp(-14 * h)
    // A little drag on rigid motion too — far weaker than the deformation
    // damping, so a throw still carries, but without it a released object coasts
    // forever in a milestone that has no gravity and no ground friction to stop
    // it. Measured: a 45 mm drag ended 289 mm away five seconds later.
    // Rigid drag. In a studio the object sits on a tray and friction stops it;
    // in the player's own room there is no tray and no gravity, so whatever
    // velocity a pull leaves behind is carried until this alone kills it. At
    // 1.6/s a released piece coasts for the better part of a second, which
    // reads as the butter falling away rather than hanging where you left it —
    // reported from a real session as "масло не зависает в воздухе а падает
    // после того, как я его растянул".
    const rigidDamp = Math.exp(-this.rigidDrag * h)
    for (let p = 0; p < this.compCount; p++) this.dampComponent(p, damp, rigidDamp)
  }

  /**
   * PER COMPONENT, and this is the single thing tearing could not work without.
   *
   * The old version fitted ONE rigid (v_cm, omega) over the whole node set. For
   * two halves separating symmetrically along x, v_cm and L are identically
   * zero — so a hundred per cent of the separation velocity was classified as
   * "deformation" and damped at tau = 71 ms instead of the rigid 625 ms.
   * Measured on a severed lattice launched at +/-0.20 m/s: relative velocity
   * decayed as exp(-14t) to four digits, the halves stopped 35 mm apart, and
   * two seconds later they had fallen back THROUGH each other to -34 mm.
   * The tear froze and then healed. Nothing else in the design mattered until
   * this was fixed.
   *
   * The inertia tensor is normalised by its trace before inversion, which is a
   * second, separate blocker: `invert3` rejects a determinant below 1e-18, and
   * the raw det for a half is 2.0e-18 and for a quarter 2.1e-20. A quarter was
   * rejected outright, omega fell to zero and the piece's spin was damped as
   * deformation — the piece you tore off would not tumble. det(I/tr) is
   * 0.032-0.036 across every piece size, robust by three decades. Same argument
   * as the mandatory pre-normalisation in `polarRotation`.
   */
  private dampComponent(comp: number, damp: number, rigidDamp: number): void {
    const single = this.compCount === 1
    const mass = single ? this.totalMass : this.compMass[comp]!
    if (mass <= 0) return
    const invM = 1 / mass

    let cx = 0, cy = 0, cz = 0
    let vx = 0, vy = 0, vz = 0
    for (let i = 0; i < this.count; i++) {
      if (!single && this.nodeComponent[i] !== comp) continue
      const m = this.mass[i]!
      cx += this.pos[i * 3]! * m
      cy += this.pos[i * 3 + 1]! * m
      cz += this.pos[i * 3 + 2]! * m
      vx += this.vel[i * 3]! * m
      vy += this.vel[i * 3 + 1]! * m
      vz += this.vel[i * 3 + 2]! * m
    }
    cx *= invM; cy *= invM; cz *= invM
    vx *= invM; vy *= invM; vz *= invM

    // Angular momentum and inertia about the centroid.
    let lx = 0, ly = 0, lz = 0
    const inertia = _inertia
    inertia.fill(0)
    for (let i = 0; i < this.count; i++) {
      if (!single && this.nodeComponent[i] !== comp) continue
      const m = this.mass[i]!
      const rx = this.pos[i * 3]! - cx
      const ry = this.pos[i * 3 + 1]! - cy
      const rz = this.pos[i * 3 + 2]! - cz
      const wx = this.vel[i * 3]!
      const wy = this.vel[i * 3 + 1]!
      const wz = this.vel[i * 3 + 2]!
      lx += m * (ry * wz - rz * wy)
      ly += m * (rz * wx - rx * wz)
      lz += m * (rx * wy - ry * wx)
      const r2 = rx * rx + ry * ry + rz * rz
      inertia[0] += m * (r2 - rx * rx); inertia[1] += m * -rx * ry; inertia[2] += m * -rx * rz
      inertia[3] += m * -ry * rx; inertia[4] += m * (r2 - ry * ry); inertia[5] += m * -ry * rz
      inertia[6] += m * -rz * rx; inertia[7] += m * -rz * ry; inertia[8] += m * (r2 - rz * rz)
    }

    // Scale-free inversion: divide by the trace, invert, scale the result back.
    const tr = inertia[0]! + inertia[4]! + inertia[8]!
    let ox = 0
    let oy = 0
    let oz = 0
    if (tr > 0) {
      const s = 1 / tr
      for (let k = 0; k < 9; k++) inertia[k] = inertia[k]! * s
      const inv = invert3(inertia, _inertiaInv)
      if (inv) {
        ox = s * (inv[0]! * lx + inv[1]! * ly + inv[2]! * lz)
        oy = s * (inv[3]! * lx + inv[4]! * ly + inv[5]! * lz)
        oz = s * (inv[6]! * lx + inv[7]! * ly + inv[8]! * lz)
      }
    }

    for (let i = 0; i < this.count; i++) {
      if (!single && this.nodeComponent[i] !== comp) continue
      const i3 = i * 3
      const rx = this.pos[i3]! - cx
      const ry = this.pos[i3 + 1]! - cy
      const rz = this.pos[i3 + 2]! - cz

      // Split against the UNDAMPED rigid velocity, then damp the two parts
      // separately. Subtracting an already-damped rigid velocity puts the
      // removed rigid motion into the "deformation" residual, which the weaker
      // deformation factor then hands straight back: measured, that turned a
      // 0.9934 per-substep decay into 0.9996, and a released object coasted
      // 100 mm across the scene instead of stopping.
      const rvx = vx + (oy * rz - oz * ry)
      const rvy = vy + (oz * rx - ox * rz)
      const rvz = vz + (ox * ry - oy * rx)

      this.vel[i3] = rvx * rigidDamp + (this.vel[i3]! - rvx) * damp
      this.vel[i3 + 1] = rvy * rigidDamp + (this.vel[i3 + 1]! - rvy) * damp
      this.vel[i3 + 2] = rvz * rigidDamp + (this.vel[i3 + 2]! - rvz) * damp
    }
  }

  private integrate(h: number): void {
    this.dampDeformation(h)
    const g = this.config.gravity * h
    for (let i = 0; i < this.count; i++) {
      const i3 = i * 3
      if (g !== 0 && this.invMass[i]! > 0) this.vel[i3 + 1] = this.vel[i3 + 1]! - g
      this.prev[i3] = this.pos[i3]!
      this.prev[i3 + 1] = this.pos[i3 + 1]!
      this.prev[i3 + 2] = this.pos[i3 + 2]!
      this.pos[i3] = this.pos[i3]! + this.vel[i3]! * h
      this.pos[i3 + 1] = this.pos[i3 + 1]! + this.vel[i3 + 1]! * h
      this.pos[i3 + 2] = this.pos[i3 + 2]! + this.vel[i3 + 2]! * h
    }
  }

  private finish(h: number): void {
    const inv = 1 / h
    for (let i = 0; i < this.count * 3; i++) {
      this.vel[i] = (this.pos[i]! - this.prev[i]!) * inv
    }
  }

  private solveDistance(h: number): void {
    const h2 = h * h
    for (let e = 0; e < this.ea.length; e++) {
      if (!this.edgeAlive[e]) continue
      const i = this.ea[e]!
      const j = this.eb[e]!
      const i3 = i * 3
      const j3 = j * 3
      const dx = this.pos[i3]! - this.pos[j3]!
      const dy = this.pos[i3 + 1]! - this.pos[j3 + 1]!
      const dz = this.pos[i3 + 2]! - this.pos[j3 + 2]!
      const len = Math.sqrt(dx * dx + dy * dy + dz * dz)
      if (len < 1e-9) continue

      const alpha = this.compliance[e]! / h2
      const wi = this.invMass[i]!
      const wj = this.invMass[j]!
      const wsum = wi + wj
      if (wsum <= 0) continue

      const dLambda = -(len - this.restLen[e]!) / (wsum + alpha)
      const nx = dx / len
      const ny = dy / len
      const nz = dz / len
      this.pos[i3] = this.pos[i3]! + wi * dLambda * nx
      this.pos[i3 + 1] = this.pos[i3 + 1]! + wi * dLambda * ny
      this.pos[i3 + 2] = this.pos[i3 + 2]! + wi * dLambda * nz
      this.pos[j3] = this.pos[j3]! - wj * dLambda * nx
      this.pos[j3 + 1] = this.pos[j3 + 1]! - wj * dLambda * ny
      this.pos[j3 + 2] = this.pos[j3 + 2]! - wj * dLambda * nz
    }
  }

  /**
   * Per-cell volume, as the scalar triple product of the three edges leaving one
   * corner. `volumeConservation` sets the compliance, which is what separates a
   * foam that expels air from butter that has to go somewhere.
   */
  private solveVolume(h: number): void {
    // The constraint is VOLUMETRIC STRAIN, C = V/V0 - 1, not raw volume: raw
    // volume makes C ~1e-7 m³ and the compliance term swamps the gradients.
    //
    // Compliance is now derived from a real bulk modulus, α = 1/(K·V₀), rather
    // than from hand-picked constants. Those constants were tuned when every
    // node had unit mass; assigning real masses made `invMass` ~60,000, and
    // since the gradient term scales with it, the whole calibration was out by
    // four orders of magnitude. The constraint became inert for EVERY material
    // and the lattice collapsed to zero volume under a press.
    //
    // Deriving α from K makes it immune to that: both sides now scale with mass
    // and cell size, so the material parameter keeps its meaning if the lattice
    // resolution or the object's mass ever changes.
    const conservation = Math.min(1, Math.max(0, this.material.volumeConservation))
    const bulkModulus = 2e3 * Math.pow(1e6, conservation)

    for (let c = 0; c < this.va.length; c++) {
      if (!this.cellAlive[c]) continue
      const p0 = this.va[c]! * 3
      const p1 = this.vb[c]! * 3
      const p2 = this.vc[c]! * 3
      const p3 = this.vd[c]! * 3

      const e1x = this.pos[p1]! - this.pos[p0]!
      const e1y = this.pos[p1 + 1]! - this.pos[p0 + 1]!
      const e1z = this.pos[p1 + 2]! - this.pos[p0 + 2]!
      const e2x = this.pos[p2]! - this.pos[p0]!
      const e2y = this.pos[p2 + 1]! - this.pos[p0 + 1]!
      const e2z = this.pos[p2 + 2]! - this.pos[p0 + 2]!
      const e3x = this.pos[p3]! - this.pos[p0]!
      const e3y = this.pos[p3 + 1]! - this.pos[p0 + 1]!
      const e3z = this.pos[p3 + 2]! - this.pos[p0 + 2]!

      // Gradients are the cross products of the other two edges.
      let g1x = e2y * e3z - e2z * e3y
      let g1y = e2z * e3x - e2x * e3z
      let g1z = e2x * e3y - e2y * e3x
      let g2x = e3y * e1z - e3z * e1y
      let g2y = e3z * e1x - e3x * e1z
      let g2z = e3x * e1y - e3y * e1x
      let g3x = e1y * e2z - e1z * e2y
      let g3y = e1z * e2x - e1x * e2z
      let g3z = e1x * e2y - e1y * e2x

      const vol = e1x * g1x + e1y * g1y + e1z * g1z
      const invV0 = 1 / this.restVol[c]!
      // Scale the gradients into strain space along with C.
      g1x *= invV0; g1y *= invV0; g1z *= invV0
      g2x *= invV0; g2y *= invV0; g2z *= invV0
      g3x *= invV0; g3y *= invV0; g3z *= invV0
      const g0x = -(g1x + g2x + g3x)
      const g0y = -(g1y + g2y + g3y)
      const g0z = -(g1z + g2z + g3z)

      const denom =
        this.invMass[this.va[c]!]! * (g0x * g0x + g0y * g0y + g0z * g0z) +
        this.invMass[this.vb[c]!]! * (g1x * g1x + g1y * g1y + g1z * g1z) +
        this.invMass[this.vc[c]!]! * (g2x * g2x + g2y * g2y + g2z * g2z) +
        this.invMass[this.vd[c]!]! * (g3x * g3x + g3y * g3y + g3z * g3z)
      if (denom < 1e-18) continue

      const alpha = 1 / (bulkModulus * this.restVol[c]!) / (h * h)
      const dLambda = -(vol * invV0 - 1) / (denom + alpha)

      const w0 = this.invMass[this.va[c]!]! * dLambda
      const w1 = this.invMass[this.vb[c]!]! * dLambda
      const w2 = this.invMass[this.vc[c]!]! * dLambda
      const w3 = this.invMass[this.vd[c]!]! * dLambda
      this.pos[p0] = this.pos[p0]! + w0 * g0x
      this.pos[p0 + 1] = this.pos[p0 + 1]! + w0 * g0y
      this.pos[p0 + 2] = this.pos[p0 + 2]! + w0 * g0z
      this.pos[p1] = this.pos[p1]! + w1 * g1x
      this.pos[p1 + 1] = this.pos[p1 + 1]! + w1 * g1y
      this.pos[p1 + 2] = this.pos[p1 + 2]! + w1 * g1z
      this.pos[p2] = this.pos[p2]! + w2 * g2x
      this.pos[p2 + 1] = this.pos[p2 + 1]! + w2 * g2y
      this.pos[p2 + 2] = this.pos[p2 + 2]! + w2 * g2z
      this.pos[p3] = this.pos[p3]! + w3 * g3x
      this.pos[p3 + 1] = this.pos[p3 + 1]! + w3 * g3y
      this.pos[p3 + 2] = this.pos[p3 + 2]! + w3 * g3z
    }
  }

  /**
   * The equilibrium branch: a weak pull toward the undeformed SHAPE.
   *
   * Restoring rest lengths alone does not restore shape. A fingertip dent lives
   * mostly in the shear and bend modes, which are deliberately several times
   * more compliant than the structural edges, so a dented configuration
   * satisfies the recovered edge lengths almost as well as the original one —
   * measured, that capped shape recovery at 47% no matter how long you waited.
   *
   * Physically this is the equilibrium spring of a standard linear solid, and it
   * is not optional: viscoelastic PU foam has a genuine restoring force toward
   * its moulded shape, roughly E0/25 (a 76 kPa instantaneous modulus against a
   * 3 kPa relaxed one, from the Prony fit). Materials that never recover —
   * kinetic sand, butter — simply have no equilibrium branch, and disabling it
   * for them is what makes their dents permanent.
   */
  /** Shift every node so the centre of mass returns to `target`. */
  private restoreCentroid(target: Vector3): void {
    this.centroid(_c1)
    const dx = target.x - _c1.x
    const dy = target.y - _c1.y
    const dz = target.z - _c1.z
    if (Math.abs(dx) + Math.abs(dy) + Math.abs(dz) < 1e-14) return
    for (let i = 0; i < this.count; i++) {
      const i3 = i * 3
      this.pos[i3] = this.pos[i3]! + dx
      this.pos[i3 + 1] = this.pos[i3 + 1]! + dy
      this.pos[i3 + 2] = this.pos[i3 + 2]! + dz
      // `prev` moves with it, so this bookkeeping shift is not read as velocity.
      //
      // THIS STAGE DOES NOT CONSERVE MOMENTUM, and the comment that used to sit
      // here claimed the opposite: "a flat 0.0000 mm — every remaining internal
      // constraint is momentum-conserving on its own." The POSITION trace is
      // indeed flat, because this stage is what flattens it. Nobody traced the
      // velocity. Measured on an isolated body — 6 mm press, then velocity
      // zeroed, gravity off, tray and walls moved out of reach, so the only
      // forces remaining are internal and the centre of mass must not move:
      //
      //   mass-weighted mean speed   0 -> 3.0e-5 m/s over 5 s
      //   centroid drift             0.13 mm over 5 s   (idle, undeformed: 1e-8)
      //
      // Per-stage, summing |dp| injected over 2 s of free relaxation:
      //   solveDistance 47%, dampDeformation 17%, solveVolume 16%,
      //   solveShapeMatch 12%, this stage 8%; ground/grips/contacts/bounds 0%.
      // So it is the Gauss-Seidel bias named at the call site, spread across
      // every internal solve, and not one broken stage.
      //
      // This stage cannot fix it, for a reason worth writing down: the drift it
      // has to cancel is ~3e-10 m per substep, and `pos` is a Float32Array
      // whose ulp at a 0.05 m coordinate is ~6e-9 m. The correction is twenty
      // times smaller than the grid it has to be stored on, so it rounds to
      // nothing. Not carrying `prev` here — which is the correct sign, since
      // the shift cancels invented motion rather than adding real motion — was
      // measured at 0.1325 -> 0.1181 mm, i.e. inside that rounding noise. It
      // was tried and reverted for being indistinguishable from chance.
      //
      // The real fix is double-precision `pos`/`prev`, which is a hot-path and
      // renderer-interface change and does not belong to a solver bug fix.
      // `momentum-conserving` in core.test.ts gates the drift where it is.
      this.prev[i3] = this.prev[i3]! + dx
      this.prev[i3 + 1] = this.prev[i3 + 1]! + dy
      this.prev[i3 + 2] = this.prev[i3 + 2]! + dz
    }
  }

  /**
   * Müller shape matching, with a goal that FLOWS.
   *
   * This used to bail out entirely for any material with infinite recovery —
   * which is every plastic preset, including the one the game ships. The intent
   * was "butter must not spring back to its original shape", and it worked, but
   * it also deleted the lattice's only global restoring force and left the rest
   * of the constraint set linearly unstable. Measured on the shipping preset,
   * with nothing touching it: displace ONE node by 0.2 mm at zero velocity and
   * the peak node speed runs 3.5 -> 40.5 -> 1266 mm/s inside 0.7 s, ending at
   * 5.6 mm of RMS deformation from a 0.2 mm nudge. The same material under
   * gravity holds at 2.7 mm/s, because the tray was quietly the only damper the
   * design had, and FLOATING_CORE took it away.
   *
   * That instability, not the input path, is what made touching the butter
   * catastrophic: a press did not have to be deep to destroy the coating, only
   * to exist, and 0.5 mm and 6 mm measured as the same event.
   *
   * Keeping the attractor and making dents permanent are not in conflict. The
   * goal shape itself creeps toward the current shape, in the rotated frame —
   * Müller 2005 §4.5. The body is always pulled toward a rest shape, so it is
   * stable; the rest shape is whatever you last squashed it into, so nothing
   * springs back.
   */
  private solveShapeMatch(h: number): void {
    for (let p = 0; p < this.compCount; p++) this.matchComponent(p, h)
  }

  /**
   * Shape matching for ONE piece.
   *
   * Per component, and for the same reason the damping is: a single rigid
   * template fitted across every node treats two separated halves as one
   * deformed body and pulls them back together. That bug was always here — it
   * was simply unreachable, because the shipping material took the early return
   * above and had no shape matching at all. Turning the attractor back on to
   * cure the instability made it reachable, and the tearing gates caught it
   * immediately: separation velocity collapsed from 0.34 m/s to 0.000009.
   */
  private matchComponent(comp: number, h: number): void {
    const single = this.compCount === 1
    const mass = single ? this.totalMass : this.compMass[comp]!
    if (mass <= 0) return

    const eInf = this.material.e0 / (this.material.equilibriumRatio ?? 25)
    const alpha = 1 / (eInf * this.cell.x) / (h * h)

    let cx = 0
    let cy = 0
    let cz = 0
    let n = 0
    for (let i = 0; i < this.count; i++) {
      if (!single && this.nodeComponent[i] !== comp) continue
      const m = this.mass[i]!
      cx += this.pos[i * 3]! * m
      cy += this.pos[i * 3 + 1]! * m
      cz += this.pos[i * 3 + 2]! * m
      n++
    }
    // Fewer than three nodes has no shape to match, and saying so here is what
    // keeps `shapeMatchAbortCount` meaning something. A single node has no Apq
    // at all; a pair is a line segment, so its Apq is rank 1 and its rotation
    // about its own axis is undefined — there is nothing for a rigid template
    // to add that the distance constraint has not already done. Measured on a
    // two-fist pull: the runs that shed a 1- or 2-node crumb logged 3252 and
    // 3044 "aborts" over 8 s, every one of them a no-op being counted as a
    // failure, while every run that shed no crumb logged zero.
    if (n < 3) return
    const invM = 1 / mass
    cx *= invM
    cy *= invM
    cz *= invM

    // The goal offsets are stored about the WHOLE body's rest centroid, so a
    // piece's own rest centroid has to come out too, or every torn piece is
    // dragged toward where the intact stick used to be.
    let qcx = 0
    let qcy = 0
    let qcz = 0
    for (let i = 0; i < this.count; i++) {
      if (!single && this.nodeComponent[i] !== comp) continue
      const m = this.mass[i]!
      qcx += this.restLocal[i * 3]! * m
      qcy += this.restLocal[i * 3 + 1]! * m
      qcz += this.restLocal[i * 3 + 2]! * m
    }
    qcx *= invM
    qcy *= invM
    qcz *= invM

    // Apq = sum m_i (p_i - c) (q_i - qc)^T.
    const a = _apq
    a.fill(0)
    for (let i = 0; i < this.count; i++) {
      if (!single && this.nodeComponent[i] !== comp) continue
      const m = this.mass[i]!
      const px = this.pos[i * 3]! - cx
      const py = this.pos[i * 3 + 1]! - cy
      const pz = this.pos[i * 3 + 2]! - cz
      const qx = this.restLocal[i * 3]! - qcx
      const qy = this.restLocal[i * 3 + 1]! - qcy
      const qz = this.restLocal[i * 3 + 2]! - qcz
      a[0] += m * px * qx; a[1] += m * px * qy; a[2] += m * px * qz
      a[3] += m * py * qx; a[4] += m * py * qy; a[5] += m * py * qz
      a[6] += m * pz * qx; a[7] += m * pz * qy; a[8] += m * pz * qz
    }

    const r = polarRotation(a, _rot)
    if (!r) {
      _shapeMatchAborts++
      return
    }

    // UNIFORM blend, not per-node inverse-mass weighting — Müller's original
    // formulation, and the only version that provably cannot translate the
    // piece. Shape matching is a GLOBAL node-to-target constraint, not a
    // pairwise one: there is no partner to cancel against, so weighting each
    // node by its own inverse mass leaves sum(m_i * dp_i) != 0 and injects a
    // little net momentum every substep. Boundary nodes carry a quarter or an
    // eighth of an interior node's mass, so that imbalance is systematic rather
    // than noise. With one shared coefficient the sum is exactly zero by
    // construction, because the targets are built around the piece's own centre
    // of mass. A per-stage centroid trace confirms it: 0.0000 mm over 180
    // frames.
    //
    // Worth stating plainly, because the comments here used to claim otherwise:
    // this was NOT the cause of the spring-to-origin bug. That was solveBounds
    // returning stored energy from a wall the drag had pushed into.
    const meanMass = mass / n
    const sBlend = 1 / (1 + alpha * meanMass)

    for (let i = 0; i < this.count; i++) {
      if (!single && this.nodeComponent[i] !== comp) continue
      if (this.invMass[i]! <= 0) continue
      const i3 = i * 3
      const qx = this.restLocal[i3]! - qcx
      const qy = this.restLocal[i3 + 1]! - qcy
      const qz = this.restLocal[i3 + 2]! - qcz
      const tx = cx + r[0]! * qx + r[1]! * qy + r[2]! * qz
      const ty = cy + r[3]! * qx + r[4]! * qy + r[5]! * qz
      const tz = cz + r[6]! * qx + r[7]! * qy + r[8]! * qz

      const ddx = (tx - this.pos[i3]!) * sBlend
      const ddy = (ty - this.pos[i3 + 1]!) * sBlend
      const ddz = (tz - this.pos[i3 + 2]!) * sBlend
      this.pos[i3] = this.pos[i3]! + ddx
      this.pos[i3 + 1] = this.pos[i3 + 1]! + ddy
      this.pos[i3 + 2] = this.pos[i3 + 2]! + ddz
      // `prev` is deliberately NOT carried. This stage has to be dissipative:
      // carrying it makes the correction velocity-free, and measured, a settled
      // object then drifts 0.28 mm/s of its own accord against an M2 gate of
      // 0.02 — the shape match is part of what holds a resting stick still.
    }

    // Let the GOAL follow the shape, for a material that does not recover.
    // R^T (p - c) is the current shape in the goal's own frame, so blending the
    // rest offsets toward it makes a held dent permanent without ever removing
    // the attractor that keeps the lattice stable.
    if (Number.isFinite(this.material.recovery90s)) return
    const flow = 1 - Math.pow(0.1, h / GOAL_FLOW_90S)
    for (let i = 0; i < this.count; i++) {
      if (!single && this.nodeComponent[i] !== comp) continue
      const i3 = i * 3
      const px = this.pos[i3]! - cx
      const py = this.pos[i3 + 1]! - cy
      const pz = this.pos[i3 + 2]! - cz
      // R is a rotation, so its inverse is its transpose.
      const lx = r[0]! * px + r[3]! * py + r[6]! * pz + qcx
      const ly = r[1]! * px + r[4]! * py + r[7]! * pz + qcy
      const lz = r[2]! * px + r[5]! * py + r[8]! * pz + qcz
      this.restLocal[i3] = this.restLocal[i3]! + (lx - this.restLocal[i3]!) * flow
      this.restLocal[i3 + 1] = this.restLocal[i3 + 1]! + (ly - this.restLocal[i3 + 1]!) * flow
      this.restLocal[i3 + 2] = this.restLocal[i3 + 2]! + (lz - this.restLocal[i3 + 2]!) * flow
    }
  }

  // --- grips ---------------------------------------------------------------

  /**
   * Bind a grip at a world point. Returns false if nothing is close enough.
   *
   * The offsets are frozen at commit and the object is never snapped to the
   * hand: a grab that teleports the body is the classic way to make physics
   * grabbing feel broken.
   */
  addGrip(id: number, x: number, y: number, z: number, radius = 0.02, forceScale = 12): boolean {
    const found: Array<{ i: number; d: number }> = []
    for (let i = 0; i < this.count; i++) {
      const dx = this.pos[i * 3]! - x
      const dy = this.pos[i * 3 + 1]! - y
      const dz = this.pos[i * 3 + 2]! - z
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz)
      if (d < radius) found.push({ i, d })
    }
    if (!found.length) return false

    found.sort((p, q) => p.d - q.d)
    // A SMALL, tight grip, and deliberately so. Three weightings were measured
    // against a grab-lift-carry-set-down: uniform authority over the 12 nearest
    // nodes opened 12 of 444 bonds, a peaked Poly6 kernel over 48 opened 15, and
    // a flat-topped kernel over 48 opened 25. Binding more material makes a
    // longer boundary between what the hand moves and what it does not, and the
    // shell tears along that boundary — so the cap is doing real work and is not
    // an arbitrary cost guard.
    //
    // There were also per-node weights here, computed as 1/(d+eps), normalised,
    // stored, and then never read by the solver. Uniform is what actually ran
    // and it measured best, so the dead field is gone rather than wired up.
    // ONE PIECE ONLY, and this is what made a torn object unusable: the grip
    // took the twelve nearest nodes without asking which piece they were in, so
    // a hand closing anywhere near the tear bound material on BOTH sides. The
    // two halves then fought over one target and the object behaved as if the
    // controls were inverted — reported as "брал левый кусок, а двигался
    // правый". A hand holds one thing.
    const piece = this.nodeComponent[found[0]!.i]!
    const samePiece = found.filter((f) => this.nodeComponent[f.i] === piece)
    const picked = samePiece.slice(0, 12)
    const nodes = new Int32Array(picked.length)
    const offsets = new Float32Array(picked.length * 3)
    for (let k = 0; k < picked.length; k++) {
      const { i } = picked[k]!
      nodes[k] = i
      offsets[k * 3] = this.pos[i * 3]! - x
      offsets[k * 3 + 1] = this.pos[i * 3 + 1]! - y
      offsets[k * 3 + 2] = this.pos[i * 3 + 2]! - z
    }

    // Where this grip may take the material without driving it into a wall.
    // The walls are a hard inelastic backstop, so a target that asks for the
    // impossible does not simply stall: the grip keeps pulling, the held nodes
    // are crushed against the boundary, and the coating cracks off from being
    // ground against something invisible. Measured on a 50 mm lift — the object
    // tracked the hand perfectly to 30 mm with ZERO bonds open, then hit
    // boundYTop (50 mm, against an 18.5 mm half-height, so 31.5 mm of travel)
    // and opened 108 bonds in the remaining 20 mm the hand asked for and could
    // never get.
    // Measured over the whole PIECE, not just the nodes in the hand. What meets
    // the ceiling is the top face of the stick, which sits about 8 mm above the
    // highest node any grip actually holds; limiting by the grip's own offsets
    // leaves exactly that much room to crush.
    //
    // The piece, though, and not the whole lattice — this loop ran over every
    // node there was, and after a tear that includes material the hand is not
    // holding and cannot move. Measured on a stick torn in two and then picked
    // up by one half: the halves end up ~150 mm apart, so the far end of the
    // OTHER half set offMaxX, and the surviving window came out
    // 77.0..77.4 mm — 0.4 mm of travel, against 165 mm for the intact stick.
    // The clamp is applied to the REQUEST in advanceGrips, so the target simply
    // stopped moving: a half could be grabbed and then not carried, not lifted
    // (reachYMax 10.5 mm against 31.6) and not pulled apart, because it could
    // not be stretched. That is the "in frame it is permanently attached to
    // something" report, and the something was the other half.
    let offMaxY = -Infinity
    let offMinY = Infinity
    let offMaxX = -Infinity
    let offMinX = Infinity
    for (let i = 0; i < this.count; i++) {
      if (this.nodeComponent[i] !== piece) continue
      const ox = this.pos[i * 3]! - x
      const oy = this.pos[i * 3 + 1]! - y
      if (oy > offMaxY) offMaxY = oy
      if (oy < offMinY) offMinY = oy
      if (ox > offMaxX) offMaxX = ox
      if (ox < offMinX) offMinX = ox
    }
    this.grips.set(id, {
      nodes,
      offsets,
      rx: x,
      ry: y,
      rz: z,
      tx: x,
      ty: y,
      tz: z,
      forceScale,
      reachYMax: this.config.boundYTop - offMaxY,
      // The tray, mirrored from the ceiling. -Infinity switches the floor off
      // (see `trayY`), and -Infinity - offMinY is still -Infinity, so the room
      // keeps having no floor without a special case.
      reachYMin: this.config.trayY - offMinY,
      reachXMax: this.config.boundX - offMaxX,
      reachXMin: -this.config.boundX - offMinX,
    })
    return true
  }

  moveGrip(id: number, x: number, y: number, z: number): void {
    const g = this.grips.get(id)
    if (!g) return
    // Records where the hand ASKED for; `advanceGrips` decides how fast the grip
    // is allowed to get there. Writing tx/ty/tz straight through is what let a
    // single jumped landmark shear the shell apart.
    g.rx = x
    g.ry = y
    g.rz = z
  }

  /**
   * Move each grip target toward its request at no more than GRIP_MAX_SPEED.
   *
   * 0.18 m/s, down from 0.6, and the slowness is the product rather than a
   * safety margin. At 0.6 the object went wherever the hand went within a frame
   * or two, which is responsive and completely wrong for this: "почему так всё
   * резко? Надо медленно, медленно рвать, двигать тоже. Чтобы был АСМР кайф."
   * The genre lives at 1-10 cm/s — the same band the audio's touchQuality
   * rewards — and a rate limit an order of magnitude above that means the
   * physics can never be in it however gently the player moves.
   *
   * It is a CEILING, not a speed: move slower than this and nothing is
   * throttled at all. What it removes is the snap, and with it the tracker's
   * jitter, which used to arrive as motion because the limit was too loose to
   * absorb it.
   */
  private advanceGrips(h: number): void {
    const maxStep = GRIP_MAX_SPEED * h
    for (const g of this.grips.values()) {
      // A hand cannot ask the object to be somewhere it is not allowed to be.
      // Clamping the REQUEST rather than the target means the grip simply stops
      // pulling at the wall instead of grinding the material into it, and it
      // resumes the moment the hand comes back inside.
      if (g.ry > g.reachYMax) g.ry = g.reachYMax
      // AND THE FLOOR. There was no `reachYMin` at all: the ceiling and both
      // walls were clamped and the tray was not, so a fist could ask for a
      // position below it and get one. `solveGrips` runs AFTER `solveGround` in
      // the substep, so the ground correction is overwritten by the grip on the
      // very frame it is made and the object goes through the table — reported
      // as "масло падает сквозь стол", at the grab and only at the grab.
      // Symmetric with the ceiling in every respect, including being measured
      // over the PIECE rather than the whole lattice.
      else if (g.ry < g.reachYMin) g.ry = g.reachYMin
      if (g.rx > g.reachXMax) g.rx = g.reachXMax
      else if (g.rx < g.reachXMin) g.rx = g.reachXMin

      const dx = g.rx - g.tx
      const dy = g.ry - g.ty
      const dz = g.rz - g.tz
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz)
      if (d <= maxStep || d < 1e-12) {
        g.tx = g.rx
        g.ty = g.ry
        g.tz = g.rz
        continue
      }
      const s = maxStep / d
      g.tx += dx * s
      g.ty += dy * s
      g.tz += dz * s
    }
  }

  releaseGrip(id: number): void {
    this.grips.delete(id)
  }

  get gripCount(): number {
    return this.grips.size
  }

  /**
   * Force-limited attachment. The clamp on lambda is the entire design: it caps
   * how hard the grip can pull, which is what makes the object feel like it has
   * weight and stops a jumped tracking landmark from launching it.
   */
  private solveGrips(h: number): void {
    if (!this.grips.size) return
    // 5 Hz spring, Box2D's mouse-joint default.
    const omega = 2 * Math.PI * 5
    const weight = this.totalMass * 9.81

    this.carryPieces(h, weight)

    for (const g of this.grips.values()) {
      const fMax = (g.forceScale * weight) / g.nodes.length
      const maxLambda = fMax * h * h

      // Size the spring against the mass it actually has to MOVE, which is each
      // bound node's share of the WHOLE BODY, not the node's own mass.
      //
      // A grip binds ~12 of 425 nodes, so tuning the spring to a single node's
      // 1.65e-5 kg left twelve featherweight nodes trying to carry something 35x
      // heavier through the internal constraints. The authority that reaches the
      // centre of mass came out ~35x too weak: the arithmetic gives an
      // equilibrium sag of 0.35 m, which is not a sag at all — the object simply
      // fell out of the hand, and every symptom downstream followed from that.
      const shareOfBody = this.totalMass / g.nodes.length

      for (let k = 0; k < g.nodes.length; k++) {
        const i = g.nodes[k]!
        const w = this.invMass[i]!
        if (w <= 0) continue
        const i3 = i * 3
        const tx = g.tx + g.offsets[k * 3]!
        const ty = g.ty + g.offsets[k * 3 + 1]!
        const tz = g.tz + g.offsets[k * 3 + 2]!

        const dx = tx - this.pos[i3]!
        const dy = ty - this.pos[i3 + 1]!
        const dz = tz - this.pos[i3 + 2]!
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz)
        if (d < 1e-9) continue

        const alpha = 1 / (shareOfBody * omega * omega) / (h * h)
        let dLambda = d / (w + alpha)
        if (dLambda > maxLambda) dLambda = maxLambda
        const s = (w * dLambda) / d
        this.nodeConstrained[i] = 1
        this.pos[i3] = this.pos[i3]! + dx * s
        this.pos[i3 + 1] = this.pos[i3 + 1]! + dy * s
        this.pos[i3 + 2] = this.pos[i3 + 2]! + dz * s
      }
    }
  }

  /**
   * Carry each gripped piece bodily, instead of dragging it by its middle.
   *
   * THE measurement that asked for this: a requested 20 mm lift delivered 9.0 mm
   * — and 40 mm delivered 29.0, and 60 mm delivered 49.0. A constant 11.0 mm
   * short at every size, and holding the target still for two more seconds did
   * not recover a millimetre of it. That is not lag, which would scale and then
   * catch up. It is a static SAG, and its size is not a coincidence: a spring of
   * angular frequency w hangs g/w^2 below its target under gravity, and
   * 9.81 / (2*pi*5)^2 = 9.9 mm. The remaining ~1 mm is the body's own droop
   * between the twelve held nodes and the other 413.
   *
   * So the per-node spring could never deliver a small gesture. Half of a 20 mm
   * lift was being spent standing the object back up, every time, for ever.
   *
   * The fix is the one `NEXT.md` §1b names and nobody had built: accelerate the
   * WHOLE body rather than pulling it by its middle. Binding more nodes was
   * measured and is the wrong lever — 12 bonds open for authority over 12 nodes,
   * 15 for a peaked kernel over 48, 25 for a flat one over 48, because a bigger
   * bound region only means a longer boundary for the shell to craze along. A
   * rigid translation has no boundary at all: it adds exactly zero internal
   * strain, so it costs the coating nothing by construction.
   *
   * What it must not do is defeat the tear, and it does not, for the reason
   * Newton gives. The term applied is the MEAN demand across the hands holding a
   * piece, so two fists pulling apart ask for equal and opposite motion, sum to
   * zero, and translate nothing — all of that pull goes into stretch, which is
   * what tearing is. One hand asks for a net displacement and gets it. Net force
   * moves the centre of mass; the difference deforms.
   *
   * The force limit survives as a cap on the piece's ACCELERATION: the hands'
   * mean forceScale is a multiple of the whole body's weight, so the ceiling on
   * a piece of mass m is forceScale*Mg/m, and a substep of it is that times h^2.
   * At forceScale 12 that is 0.51 mm per substep, or 0.245 m/s sustained —
   * comfortably above GRIP_MAX_SPEED, so deliberate play is never throttled by
   * it and only a jump or a wall is.
   */
  private carryPieces(h: number, weight: number): void {
    for (let c = 0; c < this.compCount; c++) {
      this.gripDemand[c * 3] = 0
      this.gripDemand[c * 3 + 1] = 0
      this.gripDemand[c * 3 + 2] = 0
      this.gripCountPer[c] = 0
      this.gripForcePer[c] = 0
    }

    for (const g of this.grips.values()) {
      if (!g.nodes.length) continue
      // addGrip binds one piece only, so the first node names the whole grip.
      const c = this.nodeComponent[g.nodes[0]!]!
      let ex = 0
      let ey = 0
      let ez = 0
      for (let k = 0; k < g.nodes.length; k++) {
        const i3 = g.nodes[k]! * 3
        ex += g.tx + g.offsets[k * 3]! - this.pos[i3]!
        ey += g.ty + g.offsets[k * 3 + 1]! - this.pos[i3 + 1]!
        ez += g.tz + g.offsets[k * 3 + 2]! - this.pos[i3 + 2]!
      }
      const inv = 1 / g.nodes.length
      this.gripDemand[c * 3] += ex * inv
      this.gripDemand[c * 3 + 1] += ey * inv
      this.gripDemand[c * 3 + 2] += ez * inv
      this.gripCountPer[c]++
      this.gripForcePer[c] += g.forceScale
    }

    for (let c = 0; c < this.compCount; c++) {
      const n = this.gripCountPer[c]!
      if (!n) continue
      const inv = 1 / n
      let dx = this.gripDemand[c * 3]! * inv
      let dy = this.gripDemand[c * 3 + 1]! * inv
      let dz = this.gripDemand[c * 3 + 2]! * inv
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz)
      if (d < 1e-12) continue
      const mass = this.compMass[c]!
      if (mass <= 0) continue

      // A SPRING, not a drive to the target. Correcting the whole demand every
      // substep and capping it at the force limit is bang-bang: full force all
      // the way in, nothing slowing it down, so the piece arrives at the hand
      // carrying every millimetre-per-second it accumulated getting there and
      // rings about it. Measured that way, the lift was perfect — 20.0 mm of a
      // requested 20 — and an ordinary pick-up went from 0 open bonds to 52,
      // which is the coating paying for the ringing.
      //
      // The same XPBD compliance the per-node grip uses, sized against the
      // PIECE's mass. It can be much stiffer than the per-node spring's 5 Hz
      // precisely because it is a rigid translation: what forbade stiffening the
      // node spring was the boundary it shears between held and unheld material,
      // and a translation has no such boundary. At 20 Hz the residual sag is
      // g/w^2 = 0.6 mm against the 9.9 mm the 5 Hz spring alone hangs at.
      const alpha = 1 / (mass * CARRY_OMEGA * CARRY_OMEGA) / (h * h)
      const w = 1 / mass
      let dLambda = d / (w + alpha)
      const maxLambda = this.gripForcePer[c]! * inv * weight * h * h
      if (dLambda > maxLambda) dLambda = maxLambda
      const s = (w * dLambda) / d
      dx *= s
      dy *= s
      dz *= s
      for (let i = 0; i < this.count; i++) {
        if (this.nodeComponent[i] !== c) continue
        const i3 = i * 3
        this.pos[i3] = this.pos[i3]! + dx
        this.pos[i3 + 1] = this.pos[i3 + 1]! + dy
        this.pos[i3 + 2] = this.pos[i3 + 2]! + dz
      }
      // Deliberately NOT marked nodeConstrained. That flag feeds the tear halo,
      // and flagging a whole piece would wrap every node in it in 8x threshold
      // protection — the object would become untearable the moment a hand
      // touched it. Only the nodes a hand actually holds are protected, which is
      // what the halo was measured against.
    }
  }

  /**
   * Hands are one-sided capsules: nodes get pushed out, never pulled in.
   *
   * The only thing a capsule adds is WHERE the sphere is. For each node, the
   * closest point on the segment A-B is found first and every line after that
   * is unchanged — push, `prev` absorption, Coulomb friction, the balanced-pair
   * bookkeeping. A sphere is the zero-length segment, so it takes the same path
   * and lands on A.
   *
   * The bounding test is done about the segment's MIDPOINT with the half-length
   * added to the radius, so a node nowhere near the capsule costs exactly what
   * it cost when this only knew about spheres: three subtractions and a
   * comparison. For a sphere the midpoint IS A and the half-length is zero, so
   * that test is bit-for-bit the old one.
   *
   * That is what keeps the price honest. Measured on the shipping lattice, one
   * 120 Hz step: 0.395 ms with no contacts, 0.439 with the twelve spheres a
   * two-handed gesture used to produce, 0.466 with the twenty capsules a hand
   * is now, 0.556 with forty for two hands rolling. The contact stage roughly
   * doubles in the worst case; the step it lives in gets 6 % dearer for one
   * hand.
   */
  private solveContacts(contacts: readonly SphereContact[]): void {
    // Mass-weighted sum of every correction an opposed contact applied. Divided
    // by the body's mass at the end it is exactly the centre-of-mass shift those
    // contacts caused, and subtracting it from every node removes the shove
    // while leaving the dent untouched. Same trick restoreCentroid uses on the
    // shape-matching stage.
    let bx = 0
    let by = 0
    let bz = 0
    /** The same sum for `prev`, which the push alone never touched. */
    let rx = 0
    let ry = 0
    let rz = 0
    let anyBalanced = false

    for (const c of contacts) {
      if (c.strength <= 0) continue
      let touching = false
      const r2 = c.radius * c.radius
      // The segment, and the sphere that bounds it. `ee` is zero for a sphere,
      // which is what makes every branch below collapse to the old code.
      const ex = c.bx === undefined ? 0 : c.bx - c.x
      const ey = c.by === undefined ? 0 : c.by - c.y
      const ez = c.bz === undefined ? 0 : c.bz - c.z
      const ee = ex * ex + ey * ey + ez * ez
      const mx = c.x + ex * 0.5
      const my = c.y + ey * 0.5
      const mz = c.z + ez * 0.5
      const bound = c.radius + Math.sqrt(ee) * 0.5
      const bound2 = bound * bound
      for (let i = 0; i < this.count; i++) {
        const i3 = i * 3
        const gx = this.pos[i3]! - mx
        const gy = this.pos[i3 + 1]! - my
        const gz = this.pos[i3 + 2]! - mz
        if (gx * gx + gy * gy + gz * gz >= bound2) continue
        // Closest point on the segment. t is clamped, so the caps are the two
        // end spheres and nothing has to special-case them.
        let t = 0
        if (ee > 1e-14) {
          t = ((this.pos[i3]! - c.x) * ex + (this.pos[i3 + 1]! - c.y) * ey + (this.pos[i3 + 2]! - c.z) * ez) / ee
          t = t < 0 ? 0 : t > 1 ? 1 : t
        }
        const cx = c.x + ex * t
        const cy = c.y + ey * t
        const cz = c.z + ez * t
        const dx = this.pos[i3]! - cx
        const dy = this.pos[i3 + 1]! - cy
        const dz = this.pos[i3 + 2]! - cz
        const d2 = dx * dx + dy * dy + dz * dz
        if (d2 >= r2 || d2 < 1e-14) continue
        const d = Math.sqrt(d2)
        // What this node was before this contact touched it, so the balanced
        // sums below can read back everything the contact did — push, friction
        // and lift — rather than only the term that happens to be in hand.
        const was0 = this.pos[i3]!
        const was1 = this.pos[i3 + 1]!
        const was2 = this.pos[i3 + 2]!
        const wasP0 = this.prev[i3]!
        const wasP1 = this.prev[i3 + 1]!
        const wasP2 = this.prev[i3 + 2]!
        const push = (c.radius - d) * c.strength
        const px = (dx / d) * push
        const py = (dy / d) * push
        const pz = (dz / d) * push
        this.nodeConstrained[i] = 1
        touching = true
        this.pos[i3] = this.pos[i3]! + px
        this.pos[i3 + 1] = this.pos[i3 + 1]! + py
        this.pos[i3 + 2] = this.pos[i3 + 2]! + pz

        // ABSORB the approach, like the ground does — do not simply carry the
        // whole correction into `prev`.
        //
        // Carrying it makes the push velocity-free, which is right for not
        // punching the object, but it never removes the momentum the material
        // is arriving with. The elastic constraints pull the node back into the
        // finger, the finger teleports it out again without cancelling anything,
        // and the cycle pumps. Measured on a symmetric two-finger pinch of a
        // free-floating stick: 170 mm/s of centre-of-mass velocity within half a
        // second and 125 mm of travel in two, from a pinch that by symmetry
        // should not have moved it at all. Per-stage tracing put 12.6 of the
        // 13.8 mm net drift in `integrate` — the body was not being pushed, it
        // had been given real velocity and was coasting.
        //
        // Setting the previous position onto the sphere surface zeroes the
        // INWARD normal velocity and leaves tangential and separating motion
        // untouched, so the finger still cannot punch.
        // Against the SAME closest point, not against A. Measuring `prev`
        // against the segment's start instead would leave the absorption
        // reading a distance to somewhere the node was never pushed away from,
        // and the finger would pump energy into the body along the bone.
        const qx = this.prev[i3]! - cx
        const qy = this.prev[i3 + 1]! - cy
        const qz = this.prev[i3 + 2]! - cz
        const nx = dx / d
        const ny = dy / d
        const nz = dz / d
        const along = qx * nx + qy * ny + qz * nz
        if (along < c.radius) {
          const lift = (c.radius - along) * c.strength
          this.prev[i3] = this.prev[i3]! + nx * lift
          this.prev[i3 + 1] = this.prev[i3 + 1]! + ny * lift
          this.prev[i3 + 2] = this.prev[i3 + 2]! + nz * lift
        }

        // FRICTION, the same position-level Coulomb law the ground uses.
        //
        // Without it a fingertip is a frictionless plane, and a soft body
        // pinched between two frictionless planes has no lateral restoring
        // force at all: any asymmetry grows and the object squirts out of the
        // pinch like wet soap. Measured on a perfectly symmetric pinch along y,
        // held for two seconds — 35 mm of travel in x and z, almost none along
        // the pinch axis itself. And while it squirted it deformed continuously,
        // which is what stripped wax uniformly off a stick squeezed only in the
        // middle: 57/68/58/50/73/77/52/41 per cent lost by eighth of its length.
        //
        // The finger is stationary within a step, so the node's own tangential
        // displacement IS the slip.
        let tx = this.pos[i3]! - this.prev[i3]!
        let ty = this.pos[i3 + 1]! - this.prev[i3 + 1]!
        let tz = this.pos[i3 + 2]! - this.prev[i3 + 2]!
        const tAlong = tx * nx + ty * ny + tz * nz
        tx -= tAlong * nx
        ty -= tAlong * ny
        tz -= tAlong * nz
        const slide = Math.sqrt(tx * tx + ty * ty + tz * tz)
        if (slide > 1e-12) {
          const depth = c.radius - d
          const keep =
            slide < CONTACT_FRICTION_STATIC * depth
              ? 0
              : Math.max(0, 1 - (CONTACT_FRICTION_KINETIC * depth) / slide)
          this.pos[i3] = this.pos[i3]! - tx * (1 - keep)
          this.pos[i3 + 1] = this.pos[i3 + 1]! - ty * (1 - keep)
          this.pos[i3 + 2] = this.pos[i3 + 2]! - tz * (1 - keep)
        }

        if (c.balanced) {
          const m = this.mass[i]!
          if (this.config.balanceMomentum) {
            // The PUSH, the FRICTION and the LIFT, each into the sum it belongs
            // to. The friction block above has already moved `pos` and the lift
            // block has already moved `prev`, so both are read back as deltas
            // against what this contact found rather than recomputed.
            bx += (this.pos[i3]! - was0) * m
            by += (this.pos[i3 + 1]! - was1) * m
            bz += (this.pos[i3 + 2]! - was2) * m
            rx += (this.prev[i3]! - wasP0) * m
            ry += (this.prev[i3 + 1]! - wasP1) * m
            rz += (this.prev[i3 + 2]! - wasP2) * m
          } else {
            bx += px * m
            by += py * m
            bz += pz * m
            rx += px * m
            ry += py * m
            rz += pz * m
          }
          anyBalanced = true
        }
      }
      // Once per step, not once per substep: the count is a per-frame answer.
      if (touching && this.contactPass === 0) this._activeContacts++
    }
    this.contactPass++

    if (!anyBalanced) return
    const inv = 1 / this.totalMass
    const dx = bx * inv
    const dy = by * inv
    const dz = bz * inv
    // `prev` gets its OWN mean when `balanceMomentum` is on, and the same one
    // as `pos` when it is off — which is what shipped, and which is a pure
    // translation: it cancels the net PUSH and is blind to anything that moves
    // `pos` and `prev` by different amounts. Friction writes `pos` alone, the
    // lift absorption writes `prev` alone, and each is a net VELOCITY a
    // balanced pair imposed on a body it must not move. Measured over six
    // ordinary squeezes of the owner's own landmarks: 55.5 mm of travel in x
    // and 80.0 in z, more than half of it on substeps with no contacts at all —
    // a body coasting on momentum a balanced squeeze had given it. Ablation
    // says neither term is the culprit alone: friction off drifts -82.8 mm in
    // x, the lift off +111.2. Two large opposing terms whose imbalance is the
    // residue. See `CoreConfig.balanceMomentum` for what fixing it costs.
    const ex = rx * inv
    const ey = ry * inv
    const ez = rz * inv
    for (let i = 0; i < this.count; i++) {
      const i3 = i * 3
      this.pos[i3] = this.pos[i3]! - dx
      this.pos[i3 + 1] = this.pos[i3 + 1]! - dy
      this.pos[i3 + 2] = this.pos[i3 + 2]! - dz
      this.prev[i3] = this.prev[i3]! - ex
      this.prev[i3 + 1] = this.prev[i3 + 1]! - ey
      this.prev[i3 + 2] = this.prev[i3 + 2]! - ez
    }
  }

  /**
   * Ground half-space with POSITION-LEVEL friction (Macklin 2014).
   *
   * Velocity-level damping cannot hold a resting object still — a stick left on
   * the tray creeps sideways forever, slowly, which is the kind of bug that
   * looks like a rendering problem. Resolving friction as a position correction
   * gives true static friction with zero drift: if the tangential motion this
   * substep is smaller than the static cone allows, it is cancelled outright.
   */
  private solveGround(): void {
    const y = this.config.trayY
    const us = this.config.frictionStatic
    const uk = this.config.frictionKinetic

    for (let i = 0; i < this.count; i++) {
      const i3 = i * 3
      const depth = y - this.pos[i3 + 1]!
      if (depth <= 0) continue

      this.pos[i3 + 1] = y
      this.nodeConstrained[i] = 1
      // ABSORB the downward velocity — do not carry it, the way the fingertip
      // contact does. A kinematic pusher must not inject momentum, so there
      // `prev` moves with the correction; a floor must REMOVE the momentum
      // arriving into it. Carrying it here preserves the fall velocity, gravity
      // re-accelerates the same node next substep, and the body sinks through
      // its own support: measured, a resting stick flattened 18.4 mm onto the
      // tray, exactly its half-height. Only downward motion is cancelled, so a
      // node travelling upward is left alone.
      if (this.prev[i3 + 1]! > y) this.prev[i3 + 1] = y

      // Tangential motion accumulated this substep, in the ground plane.
      const dx = this.pos[i3]! - this.prev[i3]!
      const dz = this.pos[i3 + 2]! - this.prev[i3 + 2]!
      const slide = Math.sqrt(dx * dx + dz * dz)
      if (slide < 1e-12) continue

      if (slide < us * depth) {
        // Inside the static cone: cancel the slide completely.
        this.pos[i3] = this.prev[i3]!
        this.pos[i3 + 2] = this.prev[i3 + 2]!
      } else {
        const keep = Math.max(0, 1 - (uk * depth) / slide)
        this.pos[i3] = this.prev[i3]! + dx * keep
        this.pos[i3 + 2] = this.prev[i3 + 2]! + dz * keep
      }
    }
  }

  /**
   * Soft viscous walls, so a flung object cannot leave the shot.
   *
   * Deliberately not a hard wall: a hard one reads as an invisible box, and the
   * player notices the box long before they notice the physics.
   */
  /**
   * Inelastic walls that keep the object from leaving the frame.
   *
   * These used to relax 5% of the penetration per substep and leave `prev`
   * alone. Both halves of that were wrong. Leaving `prev` alone means `finish`
   * reads the push-out as velocity, so the wall behaves as a compressed spring:
   * it stores every substep's correction and hands it back. And relaxing only a
   * twentieth of the overlap means a node sits inside the wall for hundreds of
   * substeps, charging that spring the whole time.
   *
   * The symptom was a body that sprang back to its starting point after a drag,
   * which cost a long hunt through the shape matcher before a per-stage centroid
   * trace put the entire âˆ’39 mm on `integrate` (i.e. on velocity) with a âˆ’0.27 mm
   * positional residue here. The object was simply being dragged into the wall.
   *
   * Now the node is placed exactly on the boundary and `prev` is carried to kill
   * the inward component of its velocity — the same treatment `solveGround`
   * already uses. A wall that absorbs momentum instead of returning it lets the
   * object stop at the edge and stay there, which is what "put it down and it
   * stays put" requires.
   */
  private solveBounds(): void {
    const bx = this.config.boundX
    const by = this.config.boundYTop
    for (let i = 0; i < this.count; i++) {
      const i3 = i * 3
      const x = this.pos[i3]!
      if (x > bx) {
        this.pos[i3] = bx
        this.nodeConstrained[i] = 1
        if (this.prev[i3]! < bx) this.prev[i3] = bx
      } else if (x < -bx) {
        this.pos[i3] = -bx
        this.nodeConstrained[i] = 1
        if (this.prev[i3]! > -bx) this.prev[i3] = -bx
      }
      const yy = this.pos[i3 + 1]!
      if (yy > by) {
        this.pos[i3 + 1] = by
        this.nodeConstrained[i] = 1
        if (this.prev[i3 + 1]! < by) this.prev[i3 + 1] = by
      }
    }
  }

  /**
   * Put each piece back on its own mid-depth plane, and stop it drifting off.
   *
   * See `pinDepth` for why this exists and what it measured at. Per COMPONENT,
   * because after a tear each half is a piece the player is holding on the same
   * plane, and each accumulates its own residue.
   *
   * `pos` and `prev` are shifted by their OWN centroids rather than by a common
   * one, which is the whole mechanism: it lands both on the plane, so the rigid
   * velocity along the axis comes out exactly zero instead of being carried and
   * cancelled again next substep. Everything relative to the centroid is left
   * alone, so this removes translation and no deformation.
   *
   * Nodes with no inverse mass are skipped in both the sum and the shift: they
   * are held by something else, and moving them would be this fighting it.
   */
  private pinDepthPlane(): void {
    if (!this.config.pinDepth) return
    const single = this.compCount === 1
    for (let p = 0; p < this.compCount; p++) {
      let mass = 0
      let zPos = 0
      let zPrev = 0
      for (let i = 0; i < this.count; i++) {
        if (!single && this.nodeComponent[i] !== p) continue
        if (this.invMass[i]! <= 0) continue
        const m = this.mass[i]!
        mass += m
        zPos += this.pos[i * 3 + 2]! * m
        zPrev += this.prev[i * 3 + 2]! * m
      }
      if (mass <= 0) continue
      const dPos = zPos / mass
      const dPrev = zPrev / mass
      if (dPos === 0 && dPrev === 0) continue
      for (let i = 0; i < this.count; i++) {
        if (!single && this.nodeComponent[i] !== p) continue
        if (this.invMass[i]! <= 0) continue
        this.pos[i * 3 + 2] = this.pos[i * 3 + 2]! - dPos
        this.prev[i * 3 + 2] = this.prev[i * 3 + 2]! - dPrev
      }
    }
  }

  /**
   * Plastic flow and slow recovery on rest lengths.
   *
   * The 90%-recovery time is authored directly and converted here. Feeding a
   * 4-second target straight into an exponential as its time constant gives a
   * body that takes over nine seconds to reach 90% — the conversion is
   * ln(10) ~= 2.303, and getting it wrong is invisible frame to frame because
   * the shape is correct at every instant; only its clock is wrong.
   */
  private relax(dt: number): void {
    const m = this.material
    const yieldStrain = m.yieldStatic / m.e0
    const permanentStrain = m.yieldPermanent / m.e0
    const flowRate = Math.min(1, (dt * m.e0) / m.viscosity)

    const tau = Number.isFinite(m.recovery90s) ? m.recovery90s / Math.LN10 : Infinity
    const recover = Number.isFinite(tau) ? 1 - Math.exp(-dt / tau) : 0

    for (let e = 0; e < this.ea.length; e++) {
      // A severed edge must not go on flowing its rest length: it would chase
      // the growing gap between two separated pieces all the way out.
      if (!this.edgeAlive[e]) continue
      const i = this.ea[e]! * 3
      const j = this.eb[e]! * 3
      const len = Math.hypot(
        this.pos[i]! - this.pos[j]!,
        this.pos[i + 1]! - this.pos[j + 1]!,
        this.pos[i + 2]! - this.pos[j + 2]!,
      )
      const rest = this.restLen[e]!
      const strain = (len - rest) / rest
      const mag = Math.abs(strain)

      if (mag > yieldStrain) {
        // Above the permanent yield the flow is not recoverable at all; below
        // it, the rest length moves but creeps back.
        const excess = mag - yieldStrain
        this.restLen[e] = rest + Math.sign(strain) * excess * rest * flowRate
        const r0 = this.restLen0[e]!
        this.restLen[e] = Math.max(r0 * 0.5, Math.min(r0 * 1.5, this.restLen[e]!))
      }

      if (recover > 0 && mag < permanentStrain) {
        this.restLen[e] = this.restLen[e]! + (this.restLen0[e]! - this.restLen[e]!) * recover
      }
    }
  }

  private measureMotion(): void {
    let sum = 0
    for (let i = 0; i < this.count * 3; i++) sum += Math.abs(this.vel[i]!)
    this.motion = sum / (this.count * 3)
  }

  /**
   * RMS deviation from the best-fit rigid placement of the rest shape, metres.
   *
   * This is the honest deformation measure now that the body is free:
   * `maxDisplacement` compares against absolute rest coordinates, so once the
   * object can be picked up and moved it reports mostly translation. This
   * subtracts the rigid motion first and reports only actual squash.
   */
  get deformationRms(): number {
    let cx = 0
    let cy = 0
    let cz = 0
    for (let i = 0; i < this.count; i++) {
      const m = this.mass[i]!
      cx += this.pos[i * 3]! * m
      cy += this.pos[i * 3 + 1]! * m
      cz += this.pos[i * 3 + 2]! * m
    }
    const invM = 1 / (this.totalMass || 1)
    cx *= invM
    cy *= invM
    cz *= invM

    const a = _apq
    a.fill(0)
    for (let i = 0; i < this.count; i++) {
      const m = this.mass[i]!
      const px = this.pos[i * 3]! - cx
      const py = this.pos[i * 3 + 1]! - cy
      const pz = this.pos[i * 3 + 2]! - cz
      const qx = this.restLocal[i * 3]!
      const qy = this.restLocal[i * 3 + 1]!
      const qz = this.restLocal[i * 3 + 2]!
      a[0] += m * px * qx; a[1] += m * px * qy; a[2] += m * px * qz
      a[3] += m * py * qx; a[4] += m * py * qy; a[5] += m * py * qz
      a[6] += m * pz * qx; a[7] += m * pz * qy; a[8] += m * pz * qz
    }
    const r = polarRotation(a, _rot)
    if (!r) return Infinity

    let sum = 0
    for (let i = 0; i < this.count; i++) {
      const qx = this.restLocal[i * 3]!
      const qy = this.restLocal[i * 3 + 1]!
      const qz = this.restLocal[i * 3 + 2]!
      const dx = this.pos[i * 3]! - (cx + r[0]! * qx + r[1]! * qy + r[2]! * qz)
      const dy = this.pos[i * 3 + 1]! - (cy + r[3]! * qx + r[4]! * qy + r[5]! * qz)
      const dz = this.pos[i * 3 + 2]! - (cz + r[6]! * qx + r[7]! * qy + r[8]! * qz)
      sum += dx * dx + dy * dy + dz * dz
    }
    // `polarRotation` returning an object is not the same as it returning a
    // usable one: a degenerate Apq yields a matrix full of NaNs, which is
    // truthy, and the NaN then propagates into whatever gate reads this. Same
    // class of trap as invert3's determinant floor. Infinity is the sentinel
    // this getter already uses for "hopelessly deformed".
    const rms = Math.sqrt(sum / this.count)
    return Number.isFinite(rms) ? rms : Infinity
  }

  /** Peak displacement of any node from rest, metres. For the HUD and tests. */
  get maxDisplacement(): number {
    let m = 0
    for (let i = 0; i < this.count; i++) {
      const i3 = i * 3
      const d = Math.hypot(
        this.pos[i3]! - this.rest[i3]!,
        this.pos[i3 + 1]! - this.rest[i3 + 1]!,
        this.pos[i3 + 2]! - this.rest[i3 + 2]!,
      )
      if (d > m) m = d
    }
    return m
  }

  /**
   * Total lattice volume, m³. Pose-invariant, so it stays meaningful once the
   * body can be picked up and turned — which the axis-aligned extent measures
   * do not.
   */
  get volume(): number {
    let total = 0
    for (let c = 0; c < this.va.length; c++) {
      const p0 = this.va[c]! * 3
      const p1 = this.vb[c]! * 3
      const p2 = this.vc[c]! * 3
      const p3 = this.vd[c]! * 3
      const e1x = this.pos[p1]! - this.pos[p0]!
      const e1y = this.pos[p1 + 1]! - this.pos[p0 + 1]!
      const e1z = this.pos[p1 + 2]! - this.pos[p0 + 2]!
      const e2x = this.pos[p2]! - this.pos[p0]!
      const e2y = this.pos[p2 + 1]! - this.pos[p0 + 1]!
      const e2z = this.pos[p2 + 2]! - this.pos[p0 + 2]!
      const e3x = this.pos[p3]! - this.pos[p0]!
      const e3y = this.pos[p3 + 1]! - this.pos[p0 + 1]!
      const e3z = this.pos[p3 + 2]! - this.pos[p0 + 2]!
      total += Math.abs(
        e1x * (e2y * e3z - e2z * e3y) +
          e1y * (e2z * e3x - e2x * e3z) +
          e1z * (e2x * e3y - e2y * e3x),
      )
    }
    return total
  }

  /** Half-extent of the lattice along an axis, metres. Silhouette check. */
  halfExtent(axis: 0 | 1 | 2): number {
    let lo = Infinity
    let hi = -Infinity
    for (let i = 0; i < this.count; i++) {
      const v = this.pos[i * 3 + axis]!
      if (v < lo) lo = v
      if (v > hi) hi = v
    }
    return (hi - lo) / 2
  }

  /**
   * Best-fit rotation of one piece from its rest pose, as a 3x3.
   *
   * The same polar decomposition `solveShapeMatch` performs on every piece every
   * substep and then throws away, so this is the body's orientation by the
   * simulation's own definition rather than a proxy read off two marker nodes.
   * Null when Apq is rank-deficient — a coplanar crumb has no frame.
   */
  private componentRotation(comp: number, out: Float64Array): Float64Array | null {
    const single = this.compCount <= 1
    let cx = 0, cy = 0, cz = 0, qcx = 0, qcy = 0, qcz = 0, mass = 0
    for (let i = 0; i < this.count; i++) {
      if (!single && this.nodeComponent[i] !== comp) continue
      const m = this.mass[i]!
      mass += m
      cx += this.pos[i * 3]! * m
      cy += this.pos[i * 3 + 1]! * m
      cz += this.pos[i * 3 + 2]! * m
      qcx += this.restLocal[i * 3]! * m
      qcy += this.restLocal[i * 3 + 1]! * m
      qcz += this.restLocal[i * 3 + 2]! * m
    }
    if (mass <= 0) return null
    const invM = 1 / mass
    cx *= invM; cy *= invM; cz *= invM
    qcx *= invM; qcy *= invM; qcz *= invM

    const a = _apq
    a.fill(0)
    for (let i = 0; i < this.count; i++) {
      if (!single && this.nodeComponent[i] !== comp) continue
      const m = this.mass[i]!
      const px = this.pos[i * 3]! - cx
      const py = this.pos[i * 3 + 1]! - cy
      const pz = this.pos[i * 3 + 2]! - cz
      const qx = this.restLocal[i * 3]! - qcx
      const qy = this.restLocal[i * 3 + 1]! - qcy
      const qz = this.restLocal[i * 3 + 2]! - qcz
      a[0] += m * px * qx; a[1] += m * px * qy; a[2] += m * px * qz
      a[3] += m * py * qx; a[4] += m * py * qy; a[5] += m * py * qz
      a[6] += m * pz * qx; a[7] += m * pz * qy; a[8] += m * pz * qz
    }
    return polarRotation(a, out)
  }

  /**
   * Box around one piece, world-axis-aligned or oriented with the piece.
   *
   * One box fitted to the whole node set is a lie the moment the body is in
   * pieces: after a tear the halves sit 270 mm apart and a single box becomes a
   * phantom slab bridging the gap, which debris then rests on. Measured, 22 wax
   * plates lay in a neat row across empty air between the two halves — all of
   * them live bodies resting on a collider that had nothing inside it.
   *
   * **Pass `quat` and the box turns with the piece, which matters now that the
   * object is routinely turned.** A world-aligned box around a stick rolled
   * about its own axis is much bigger than the stick. Measured on the real
   * lattice through the shipped twist gesture, box volume against the oriented
   * fit: 1.000 at rest, **1.575 at 30° of hand turn, 1.652 at 60°**, 1.280 at
   * 90°. At the worst of it the collider's cross-section stands 5.4 mm proud of
   * a stick that is only 30 mm thick, so wax resting on the top face rests on
   * air. It falls back toward 1.0 past 90° only because the body has come round
   * far enough to re-align with the world, which is luck rather than a bound.
   *
   * `centre` comes back in WORLD space and `half` in the piece's own frame, so
   * a caller that ignores `quat` and uses `half` as world extents is wrong.
   * Omitting it keeps the axis-aligned fit, which is what a rig measuring reach
   * along the world axes wants.
   *
   * Returns false for a crumb too small to be worth a collider.
   */
  componentBox(comp: number, centre: Vector3, half: Vector3, quat?: Quaternion): boolean {
    if (this.compNodes[comp]! < MIN_SURFACE_NODES) return false

    // A piece with no recoverable frame gets the axis-aligned box rather than no
    // box: a collider slightly too big beats debris falling through the object.
    const r = quat ? this.componentRotation(comp, _boxRot) : null
    if (quat) {
      if (r) {
        // `Matrix4.set` takes its arguments in ROW-major order, which is the
        // order `polarRotation` writes them in.
        _boxBasis.set(
          r[0]!, r[1]!, r[2]!, 0,
          r[3]!, r[4]!, r[5]!, 0,
          r[6]!, r[7]!, r[8]!, 0,
          0, 0, 0, 1,
        )
        quat.setFromRotationMatrix(_boxBasis)
      } else {
        quat.identity()
      }
    }
    // Columns of R are the piece's own axes in world space, so projecting onto
    // them is the inverse rotation without building one.
    const ax0 = r ? r[0]! : 1, ax1 = r ? r[3]! : 0, ax2 = r ? r[6]! : 0
    const ay0 = r ? r[1]! : 0, ay1 = r ? r[4]! : 1, ay2 = r ? r[7]! : 0
    const az0 = r ? r[2]! : 0, az1 = r ? r[5]! : 0, az2 = r ? r[8]! : 1

    let lox = Infinity, loy = Infinity, loz = Infinity
    let hix = -Infinity, hiy = -Infinity, hiz = -Infinity
    for (let i = 0; i < this.count; i++) {
      if (this.compCount > 1 && this.nodeComponent[i] !== comp) continue
      const px = this.pos[i * 3]!
      const py = this.pos[i * 3 + 1]!
      const pz = this.pos[i * 3 + 2]!
      const x = px * ax0 + py * ax1 + pz * ax2
      const y = px * ay0 + py * ay1 + pz * ay2
      const z = px * az0 + py * az1 + pz * az2
      if (x < lox) lox = x
      if (x > hix) hix = x
      if (y < loy) loy = y
      if (y > hiy) hiy = y
      if (z < loz) loz = z
      if (z > hiz) hiz = z
    }
    if (hix < lox) return false

    half.set((hix - lox) / 2, (hiy - loy) / 2, (hiz - loz) / 2)
    // The centre is found in the piece's frame and rotated back out, because
    // the mid-point of the rotated extents is not the mid-point of the
    // world-aligned ones unless the piece is square.
    const mx = (lox + hix) / 2
    const my = (loy + hiy) / 2
    const mz = (loz + hiz) / 2
    centre.set(
      mx * ax0 + my * ay0 + mz * az0,
      mx * ax1 + my * ay1 + mz * az1,
      mx * ax2 + my * ay2 + mz * az2,
    )
    return true
  }

  get shapeRef(): StickShape {
    return this.shape
  }

  /** Mass-weighted mean velocity, m/s. Diagnostic. */
  meanVelocity(out: Vector3): Vector3 {
    let vx = 0
    let vy = 0
    let vz = 0
    for (let i = 0; i < this.count; i++) {
      const m = this.mass[i]!
      vx += this.vel[i * 3]! * m
      vy += this.vel[i * 3 + 1]! * m
      vz += this.vel[i * 3 + 2]! * m
    }
    const invM = 1 / (this.totalMass || 1)
    return out.set(vx * invM, vy * invM, vz * invM)
  }

  /** Centre of mass. The renderer and the grab UI both need it. */
  centroid(out: Vector3): Vector3 {
    let cx = 0
    let cy = 0
    let cz = 0
    for (let i = 0; i < this.count; i++) {
      const m = this.mass[i]!
      cx += this.pos[i * 3]! * m
      cy += this.pos[i * 3 + 1]! * m
      cz += this.pos[i * 3 + 2]! * m
    }
    const invM = 1 / (this.totalMass || 1)
    return out.set(cx * invM, cy * invM, cz * invM)
  }
}

// --- small 3x3 helpers -------------------------------------------------------

/** Inverse of a row-major 3x3. Returns null if singular. */
function invert3(m: Float64Array, out: Float64Array): Float64Array | null {
  const a = m[0]!, b = m[1]!, c = m[2]!
  const d = m[3]!, e = m[4]!, f = m[5]!
  const g = m[6]!, h = m[7]!, i = m[8]!
  const A = e * i - f * h
  const B = -(d * i - f * g)
  const C = d * h - e * g
  const det = a * A + b * B + c * C
  if (Math.abs(det) < 1e-18) return null
  const inv = 1 / det
  out[0] = A * inv
  out[1] = (c * h - b * i) * inv
  out[2] = (b * f - c * e) * inv
  out[3] = B * inv
  out[4] = (a * i - c * g) * inv
  out[5] = (c * d - a * f) * inv
  out[6] = C * inv
  out[7] = (b * g - a * h) * inv
  out[8] = (a * e - b * d) * inv
  return out
}

/**
 * How near zero a normalised det(Apq) has to be to count as FLAT rather than
 * inverted. See the call site in polarRotation for the measured gap this sits
 * in: full-rank pieces score 0.055 and up, coplanar ones score exactly 0.
 */
const FLAT_BAND = 1e-3

/**
 * Restore the rank of a normalised, rank-deficient 3x3, in place.
 *
 * A piece whose nodes are COPLANAR has a rank-2 Apq: every node shares one rest
 * coordinate, so that column of the correlation is identically zero and the
 * determinant is not small but exactly 0. This is the shape a cut makes — a
 * one-layer slice off the end of the lattice is a 5x5 plane of 25 nodes — and
 * it is not a degraded state. The plane has a perfectly good orientation; it is
 * the MATRIX that is rank-deficient, not the material.
 *
 * For A = U S V^T with s3 = 0, the best-fit rotation U V^T is fully determined
 * on the plane and free only along its normal, and the free part is fixed by
 * requiring a rotation rather than a reflection. So instead of giving up, put
 * the missing direction back: v3 spans null(A) and is orthogonal to both rows,
 * u3 spans null(A^T) and is orthogonal to both columns, and A + u3 v3^T has
 * singular values (s1, s2, 1) with the same U and V. Higham's iteration then
 * returns exactly the rotation the plane deserves.
 *
 * Returns false when more than one direction is missing — a two-node crumb is
 * rank 1 and a single node has no Apq at all. Neither has a shape to match.
 */
function restoreRank(m: Float64Array): boolean {
  // Rows and columns of the largest cross product: the pair that spans best.
  let bestRow = -1
  let bestCol = -1
  let rowN = 0
  let colN = 0
  const rx = [0, 0, 0]
  const cx = [0, 0, 0]
  for (let i = 0; i < 3; i++) {
    const j = (i + 1) % 3
    const k = (i + 2) % 3
    // Row j x row k.
    const a1 = m[j * 3 + 1]! * m[k * 3 + 2]! - m[j * 3 + 2]! * m[k * 3 + 1]!
    const a2 = m[j * 3 + 2]! * m[k * 3]! - m[j * 3]! * m[k * 3 + 2]!
    const a3 = m[j * 3]! * m[k * 3 + 1]! - m[j * 3 + 1]! * m[k * 3]!
    const an = Math.hypot(a1, a2, a3)
    if (an > rowN) {
      rowN = an
      bestRow = i
      rx[0] = a1; rx[1] = a2; rx[2] = a3
    }
    // Column j x column k.
    const b1 = m[3 + j]! * m[6 + k]! - m[6 + j]! * m[3 + k]!
    const b2 = m[6 + j]! * m[k]! - m[j]! * m[6 + k]!
    const b3 = m[j]! * m[3 + k]! - m[3 + j]! * m[k]!
    const bn = Math.hypot(b1, b2, b3)
    if (bn > colN) {
      colN = bn
      bestCol = i
      cx[0] = b1; cx[1] = b2; cx[2] = b3
    }
  }
  // Rank 1 or 0: every pair of rows (or columns) is parallel, so no plane
  // survives to complete. Measured cutoff — a genuine rank-2 plane scores
  // rowN/colN of order 1 here, a 2-node crumb scores below 1e-12.
  if (bestRow < 0 || bestCol < 0 || rowN < 1e-9 || colN < 1e-9) return false

  const ri = 1 / rowN
  const ci = 1 / colN
  // v3 is orthogonal to the row space, u3 to the column space.
  const v0 = rx[0]! * ri, v1 = rx[1]! * ri, v2 = rx[2]! * ri
  const u0 = cx[0]! * ci, u1 = cx[1]! * ci, u2 = cx[2]! * ci

  // Sign so that the completion is a rotation, not a reflection: adding
  // u3 v3^T must leave a positive determinant.
  const before =
    m[0]! * (m[4]! * m[8]! - m[5]! * m[7]!) -
    m[1]! * (m[3]! * m[8]! - m[5]! * m[6]!) +
    m[2]! * (m[3]! * m[7]! - m[4]! * m[6]!)
  let s = 1
  for (let pass = 0; pass < 2; pass++) {
    m[0] = m[0]! + s * u0 * v0; m[1] = m[1]! + s * u0 * v1; m[2] = m[2]! + s * u0 * v2
    m[3] = m[3]! + s * u1 * v0; m[4] = m[4]! + s * u1 * v1; m[5] = m[5]! + s * u1 * v2
    m[6] = m[6]! + s * u2 * v0; m[7] = m[7]! + s * u2 * v1; m[8] = m[8]! + s * u2 * v2
    const after =
      m[0]! * (m[4]! * m[8]! - m[5]! * m[7]!) -
      m[1]! * (m[3]! * m[8]! - m[5]! * m[6]!) +
      m[2]! * (m[3]! * m[7]! - m[4]! * m[6]!)
    if (after > 0) return true
    // Undo and try the other sign. `before` is the pre-completion determinant,
    // which is ~0 by construction; this only ever runs once.
    m[0] = m[0]! - s * u0 * v0; m[1] = m[1]! - s * u0 * v1; m[2] = m[2]! - s * u0 * v2
    m[3] = m[3]! - s * u1 * v0; m[4] = m[4]! - s * u1 * v1; m[5] = m[5]! - s * u1 * v2
    m[6] = m[6]! - s * u2 * v0; m[7] = m[7]! - s * u2 * v1; m[8] = m[8]! - s * u2 * v2
    s = -s
  }
  void before
  return false
}

/**
 * Orthogonal factor of a 3x3, by Higham's iteration R <- (R + R^-T) / 2.
 *
 * This is the rotation that best matches the deformed shape to its rest shape.
 * Converges in a handful of steps for anything not badly degenerate.
 *
 * "Degenerate" turned out to mean one specific thing, and the comment that used
 * to sit here — "a fully collapsed or inverted lattice" — named the wrong one.
 * Measured across the whole suite and a two-fist pull, the normalised
 * determinant never goes below 4.8e-3; squashing does not approach the floor.
 * What does is RANK: a coplanar piece sits at exactly 0, and a slab-thickness
 * sweep steps 0, 0.2011, 0.5037, 0.7965, 0.9296 as it thickens from one layer
 * to five. There is no slope down to the floor, only a cliff, so the 1e-9 test
 * is a rank test in all but name and any threshold in (0, 0.06) behaves
 * identically. Full-rank pieces measured 0.064 / 0.087 / 0.42 for 50 / 75 / 200
 * nodes; the smallest naturally torn piece was 199 nodes at 0.055.
 */
export function polarRotation(a: Float64Array, out: Float64Array): Float64Array | null {
  // NORMALISE FIRST. Apq is a mass-weighted covariance, so at this object's
  // scale its entries are ~1e-5 and its determinant ~1e-16. Starting Higham's
  // iteration from that is catastrophically ill-conditioned — it diverges, and
  // the resulting garbage rotation flings every node hundreds of metres. Polar
  // decomposition is scale-invariant (polar(cA) = polar(A) for c > 0), so
  // rescaling to unit norm is free and exact.
  let norm = 0
  for (let k = 0; k < 9; k++) norm += a[k]! * a[k]!
  norm = Math.sqrt(norm / 3)
  if (!(norm > 1e-30)) return null

  const inv = 1 / norm
  for (let k = 0; k < 9; k++) out[k] = a[k]! * inv

  // A negative determinant means the lattice has turned itself inside out;
  // the "rotation" would be a reflection and would keep it inverted.
  const det =
    out[0]! * (out[4]! * out[8]! - out[5]! * out[7]!) -
    out[1]! * (out[3]! * out[8]! - out[5]! * out[6]!) +
    out[2]! * (out[3]! * out[7]! - out[4]! * out[6]!)
  if (det < _polarWorstDet) _polarWorstDet = det
  if (!(det > 1e-9)) {
    // Rank deficiency, not collapse. Put the missing direction back rather than
    // abandoning the piece — see restoreRank.
    //
    // A CLEARLY negative determinant is a different thing and is still refused:
    // the lattice has turned itself inside out, the best fit really is a
    // reflection, and completing one would only hold it inverted. Only the flat
    // case is recoverable.
    //
    // "Flat" has to be a BAND, not `det > -1e-9`, and a seeded fuzz is what
    // showed it. Over 120 random action scripts two seeds froze a piece, both
    // on a negative determinant, and they are not the same animal: one measured
    // -2.04e-2, a genuine fold, and the other -2.53e-5, which is a coplanar
    // piece that has numerically tipped a hair past zero. Refusing the second
    // freezes a piece that is flat, not inverted.
    //
    // 1e-3 is the band. It sits in the empty gap either side of zero: measured,
    // every full-rank piece scores at least 0.055 (the smallest naturally torn
    // one) and coplanar pieces score exactly 0, so there is nothing real
    // between 1e-3 and 0.055 to misclassify. 55x clear of the nearest true
    // value on one side, and wide enough to swallow the numerical tipping on
    // the other.
    //
    // Note that a mirrored PLANE is accepted, and that is correct rather than a
    // leak in the test: a reflection of a coplanar set is indistinguishable
    // from a 180-degree rotation about the plane's normal, so an exact rotation
    // does fit it. Its determinant is ~0, so it takes this path.
    if (!(det > -FLAT_BAND) || !restoreRank(out)) return null
  }

  for (let iter = 0; iter < 12; iter++) {
    const inv = invert3(out, _polarTmp)
    if (!inv) return null
    // out <- (out + inv^T) / 2
    out[0] = 0.5 * (out[0]! + inv[0]!)
    const o1 = 0.5 * (out[1]! + inv[3]!)
    const o2 = 0.5 * (out[2]! + inv[6]!)
    const o3 = 0.5 * (out[3]! + inv[1]!)
    out[4] = 0.5 * (out[4]! + inv[4]!)
    const o5 = 0.5 * (out[5]! + inv[7]!)
    const o6 = 0.5 * (out[6]! + inv[2]!)
    const o7 = 0.5 * (out[7]! + inv[5]!)
    out[8] = 0.5 * (out[8]! + inv[8]!)
    out[1] = o1; out[2] = o2; out[3] = o3; out[5] = o5; out[6] = o6; out[7] = o7
  }
  return Number.isFinite(out[0]!) ? out : null
}

const _moveTmp = new Vector3()
const _apq = new Float64Array(9)
const _rot = new Float64Array(9)
/**
 * `componentBox`'s own rotation scratch, NOT `_rot`.
 *
 * `_rot` is the solver's, and `componentBox` is called from `shellSim.step`
 * between `core.step` and `debris.step` — inside the same frame the solver is
 * using it. Sharing one buffer here would corrupt a shape match with a box fit.
 */
const _boxRot = new Float64Array(9)
const _boxBasis = new Matrix4()
const _polarTmp = new Float64Array(9)
const _inertia = new Float64Array(9)
const _inertiaInv = new Float64Array(9)
const _c0 = new Vector3()
const _c1 = new Vector3()
