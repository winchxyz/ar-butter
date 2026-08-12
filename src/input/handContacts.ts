/**
 * Turns tracked hands into 3D contacts and object rotation.
 *
 * The governing constraint: a single RGB camera has no trustworthy depth, so
 * nothing here uses MediaPipe's z as a position. Instead:
 *
 * - WHERE you touch is a screen-space ray from the fingertip through the camera
 *   onto the object. That is measured entirely in the image plane, which is the
 *   one thing monocular tracking is actually good at.
 * - HOW HARD you press is the apparent-hand-closure scalar the input model
 *   already derives (the hand grows on screen as it comes toward the camera),
 *   never a z coordinate.
 * - ROTATION comes from the vector BETWEEN two hands. That baseline is ~0.4 m
 *   against a palm's ~0.08 m, so it carries roughly an order of magnitude better
 *   angular signal-to-noise, and it is measured in the image plane too.
 */
import {
  Matrix4,
  Plane,
  Raycaster,
  Vector2,
  Vector3,
  type Camera,
  type Object3D,
} from 'three'
import type { InputFrame } from '../core/types'
import type { SphereContact } from '../sim3d/core'
import {
  BONE_RADIUS,
  buildCapsules,
  capsuleContact,
  FINGER_BONES,
  PALM_BONES,
  type Capsule,
} from './handSkeleton'
import { handOpenness, OPENNESS } from './handPose'
import { LANDMARK_COUNT, LM } from './landmarks'

/**
 * Fingertip collider radius, metres. Kept only as the fallback for a hand whose
 * palm cannot be measured — every real hand sizes its own bones from its own
 * palm length instead. See `BONE_RADIUS`.
 */
const FINGER_RADIUS = 0.011
/** Indentation at full press. */
const MAX_DEPTH = 0.006
/** How far outside the object the chord rays start, metres. */
const CAST_BACKOFF = 0.5
/**
 * Slack on the straddle test, AS A FRACTION OF THE FRAME'S WIDTH.
 *
 * THE UNITS WERE THE OPEN QUESTION AND THIS IS THE ANSWER. It was 0.004 m of
 * world length, justified by "tracking noise on a fingertip is a few
 * millimetres" — but that noise lives in the IMAGE, in pixels, and a
 * fingertip's world position is its image position raycast onto the object's
 * plane. So the lens sets the exchange rate: one pixel was 0.32 mm at the
 * 414 mm frame and is 0.64 mm at the 817 mm one, and the same 4 mm silently
 * went from 12.4 px of slack to 6.3 px the moment the lens was corrected.
 *
 * 0.0097 is 12.4 px of a 1280-wide frame, which is what 4 mm bought at the
 * frame the owner actually played. Taken through the object's own plane rather
 * than the lens's, so it follows the size knob as well as the lens.
 *
 * THE VALUE IS THE UNITS ARGUMENT AND NOTHING ELSE, and the sweep is here to
 * say why nothing else was available. Held-object squeezes over the owner's
 * 1323 samples, against the pose that is NOT a gesture — a hand opened over the
 * butter and allowed to relax — as frames of contact and bonds opened in the
 * first second, both at the shipped lens:
 *
 *   tol        squeeze    resting contact   bonds
 *   4 mm         265         6 frames        69     <- was
 *   5-7 mm       267         —               —
 *   7.9 mm       296         6 frames        69     <- ships, = 0.0097
 *   8.0 mm       394         6 frames        69
 *   9 mm         405         —               —
 *   10 mm        389         —               —
 *   16 mm        609        43 frames       166
 *
 * **THE STEP BETWEEN 7.9 AND 8.0 MM IS ONE LATCH, NOT A KNEE.** A hundred
 * samples arrive at a tenth of a millimetre and then 10 mm reads LOWER than
 * 9 mm: an earned caliper is sticky, so a single latch that tips over the line
 * carries a long run of squeeze with it. This metric is discontinuous in this
 * constant, and no value should be picked off it — which is exactly why the
 * value is picked off the units instead. 8 mm was chosen from that step first,
 * and the step is the reason it is not.
 *
 * The guard is what says the units change is FREE: identical from 4 to 8 mm, to
 * the bond, and 2.4x worse by 16. 16 mm is where this constant would start
 * buying reach with the "только я навожу руку — сразу масло ломается" complaint.
 *
 * What it costs, published because it is not nothing: the tolerance now shrinks
 * as the object comes NEARER, since a nearer object sees a narrower frame at
 * its own plane and one pixel is worth fewer millimetres there. That is the
 * correct behaviour for image-space noise and it makes the BIG end of the size
 * knob harder — held squeezes at ratio 1.82 go 211 to 69, and at 1.65 562 to
 * 423, while the small end gains (164 to 404 at 0.40). §4 said to correct the
 * units because they are incorrect rather than because it would help, and this
 * is what that turned out to mean.
 *
 * §4 of `NEXT.md` swept this before and concluded the frame-fraction shape was
 * wrong — "the ratio never approaches 1" between the two lenses at a fixed
 * fraction, 0.04 / 0.12 / 0.18. That sweep came through the harness bug in §4d.
 * Re-taken, the ratio reads 0.56 / 0.63 / 0.89 / 0.71 / 0.64 and peaks at 0.89
 * near 25 px, so a fraction of the frame DOES carry across lenses roughly as
 * the noise argument says it should.
 *
 * `straddleTolM` on the mapper overrides it with an absolute length, so a sweep
 * can still ask the question in either shape.
 */
const STRADDLE_TOL_FRAME = 0.0097
/** cos(30 deg): how far a caliper may turn and still be the same caliper. */
const AXIS_HOLD_COS = 0.87
/**
 * How long an earned caliper survives a geometry test failing, ms. ZERO, and
 * the zero is a measurement rather than an oversight.
 *
 * The pinch and fist latches both needed a temporal debounce, so this one
 * looked like it must too — the flicker in `docs/CAMERA-01.md` Q4 is markers
 * appearing and vanishing in 1-3 frame bursts, which is the exact shape a
 * single bad inference makes. Built it, swept it at 0 / 50 / 100 / 200 ms
 * against 3318 real detections, and every value produced BYTE-IDENTICAL
 * results: 14 / 3 / 0 re-earnings and 22 / 6 / 2 state flips on the three
 * captures, unchanged.
 *
 * So calipers here are not lost to one bad frame. They are lost to the hand
 * genuinely leaving, for far longer than any grace would cover — straddleLost
 * 9, noChord 6, axisTurned 3 across the same run, all of them lasting. The
 * mechanism is kept, wired and free, because it costs one comparison and the
 * next person to have this idea can now see it has already been tried.
 */
const CALIPER_GRACE_MS = 0
/** How open both hands must be to count as palms rather than fingers. */
const ROLL_OPENNESS = OPENNESS.ROLL
/**
 * A palm is a wide contact, not a point. Metres.
 *
 * Only the fallback now, for a hand whose palm cannot be measured — see
 * `PALM_FACE_RADIUS`, which is the same idea expressed as a fraction of the
 * hand so it follows the lens instead of contradicting it.
 */
const PALM_RADIUS = 0.028
/**
 * Half a palm's WIDTH, as a fraction of its length. An adult palm is about
 * 85 mm across and 95-100 mm from wrist to middle knuckle.
 *
 * Distinct from `BONE_RADIUS.palm`, which is half its THICKNESS: a spar laid
 * through the palm is as thick as the palm, a palm laid flat on something is as
 * wide as it.
 */
const PALM_FACE_RADIUS = 0.4
/**
 * Time constant on the closure signal, ms. See `HandContactMapper.settle` for
 * the measurement that says why it exists; this is why it is this number.
 *
 * SWEPT, not chosen. Over the owner's own `hold` window at the lens that ships
 * — the player's hand as still as they could hold it — against the two
 * quantities that trade against each other. Depth step per 120 Hz substep, in
 * mm, and the onset of a gesture from a step change:
 *
 * | tau    | p99 step | worst step | relax onset | roll onset |
 * |--------|----------|------------|-------------|------------|
 * | 0      | 3.56     | **16.05**  | 83 ms       | 283 ms     |
 * | 30     | 1.27     | 3.76       | 117         | 317        |
 * | 60     | 1.08     | 1.71       | 150         | 350        |
 * | **90** | **0.92** | **1.01**   | **183**     | **400**    |
 * | 150    | 0.67     | 0.81       | 233         | 517        |
 * | 250    | 0.49     | 0.59       | 300         | 717        |
 *
 * The player's own rate is 0.125 mm per substep — 12 mm of finger travel over
 * 0.4 s. Unfiltered, the tracker's worst single step is 16 mm, which is more
 * than the entire depth cap arriving inside one 8.3 ms substep, and 128x the
 * player.
 *
 * 90 ms is the knee. Almost all of the suppression is bought by it — worst step
 * 16.05 to 1.01 — and past it the curve flattens while the onset keeps
 * growing, so 250 ms buys another 0.4 mm for another 300 ms of lag on top of a
 * webcam pipeline that is already 50-100 ms. It also lands where the mechanism
 * says it should: the noise arrives at the tracker's own rate, about 10 Hz, and
 * a filter has to be at least that slow to see it as noise rather than as
 * motion.
 *
 * IT ALSO KILLS THE ORANGE FLICKER, and that was found afterwards rather than
 * designed for. `docs/CAMERA-01.md` Q4 — orange at f717, gone f718-723, back
 * f724-726 — was blamed on `compression = chord - gap` being tested against
 * zero bare, and the named cure was a band on compression. It reproduces at
 * last, with the object following the grip rather than parked (which is why
 * two earlier attempts could not raise it), and this constant is what removes
 * it. Gaps between runs of `squeeze`, in 60 Hz samples, on the owner's own
 * `squeeze` window at the 414 mm lens he played:
 *
 *     0 ms    [25, 41, 6, 6, 11]   two 3-frame bursts, and an 11
 *     90 ms   [25, 41, 35]         none
 *
 * So there is no band on compression and there should not be one: the symptom
 * it was for is gone, and a second mechanism aimed at it would fire on nothing.
 * `maxExtrapolationMs` is NOT the lever here either — at 45 and at 110 the
 * bursts are identical with this at zero.
 */
export const CLOSURE_TAU_MS = 90
/**
 * Older than this and the smoothed closure is not continuous with now, ms.
 *
 * Three tracker periods. Anything longer is the hand having left the object and
 * come back, and blending across it drags a stale squeeze into a new one.
 */
const STALE_MS = 300
/**
 * Smoothing key for the roll. Out of the caliper's range, which is
 * `handIndex * 100 + ia * 10 + ib` and so never negative.
 */
const ROLL_KEY = -1
/**
 * Opposed fingertip pairs, by index into `fingertips` (thumb, index, middle,
 * ring, pinky). Thumb against index is the pinch everyone reaches for first;
 * thumb against middle is the wider one people use for a bigger object.
 *
 * Deliberately not every pair: ten colliders turn any gesture into a whole-palm
 * mash, and two opposed pairs already cover both natural squeezes.
 */
const CALIPER_PAIRS: ReadonlyArray<readonly [number, number]> = [
  [0, 1],
  [0, 2],
]
/**
 * The other jaw a thumb has: the four fingers and the palm, as ONE body.
 *
 * Every landmark of the four fingers, `INDEX_MCP` through `PINKY_TIP`. The
 * wrist is deliberately absent — it is part of the palm plate that DELIVERS
 * contact, but nothing is ever held against a wrist, and letting the support
 * point run off the back of the hand would open a jaw no hand can close.
 *
 * Why a whole hand rather than a second fingertip: `NEXT.md` §4 ranks the ways
 * the caliper stops reporting, and two thirds of them — `noChord` 44 %,
 * `straddleLost` 38 % — are the LINE through two points no longer crossing a
 * 37 mm object, at a median finger gap of 37.3 mm. The fingers are at the right
 * distance and the line is in the wrong place. A jaw that is sixteen landmarks
 * wide has a support point wherever the hand is, so the line it makes with the
 * thumb is the hand's own opposition axis rather than one chosen by whichever
 * two tips were nominated.
 */
const PLATE_FACE: readonly number[] = Array.from({ length: 16 }, (_, i) => LM.INDEX_MCP + i)
/**
 * Latch key for the plate jaw, past every fingertip pair's.
 *
 * Pairs key on `handIndex * 100 + ia * 10 + ib` with both indices under five,
 * so they never reach 50; the roll is at -1.
 */
const PLATE_JAW = 90

/**
 * - `off`     the finger line does not cross the object at all
 * - `over`    on the object, but this caliper has not been opened around it
 * - `ready`   open around it — close now and it will squeeze
 * - `squeeze` closing on it
 */
export type CaliperState = 'off' | 'over' | 'ready' | 'squeeze'

/** Ordered, so "the strongest state this hand reached" is a max. */
const CALIPER_RANK: Record<CaliperState, number> = { off: 0, over: 1, ready: 2, squeeze: 3 }

export interface HandContactResult {
  contacts: SphereContact[]
  /** Rotation delta about the stick's long axis this frame, radians. */
  spinDelta: number
  /** True while both hands are tracked and driving rotation. */
  rotating: boolean
}

export class HandContactMapper {
  private readonly raycaster = new Raycaster()
  private readonly ndc = new Vector2()
  private readonly inverse = new Matrix4()
  /**
   * Calipers currently around the object, and the AXIS each was opened on.
   *
   * The axis is half the identity of a caliper. Keyed on the finger pair alone,
   * a latch earned by straddling the 37 mm thickness is spent on any later pose
   * those same two fingers take — measured live: straddle vertically, close to a
   * legitimate squeeze, then lay both fingers ALONG the stick 20 mm apart and it
   * reads 20 mm of compression against the 115 mm chord and presses at the full
   * cap. In an end-to-end sweep of idle poses that leaked 270 open bonds.
   */
  private readonly engaged = new Map<number, { axis: Vector3; failingSince: number }>()
  private nowMs = 0
  /** Overridable so a sweep can measure the grace window against 0. */
  graceMs = CALIPER_GRACE_MS
  /** Straddle slack as a fraction of the frame's width. See the constant. */
  straddleTolFrame: number = STRADDLE_TOL_FRAME
  /** Override it with an absolute world length, metres. Null uses the fraction. */
  straddleTolM: number | null = null
  /**
   * The frame's width in world units ON THE OBJECT'S OWN PLANE, metres.
   *
   * Measured, not derived from the lens constants, by projecting the two edges
   * of the image onto that plane through the same raycast every landmark takes.
   * That is what makes the straddle slack follow the SIZE knob as well as the
   * lens: `scene.setObjectDistance` moves the object without touching the
   * camera, and a nearer object sees a narrower frame at its own depth.
   */
  private frameWidthM = 0

  /** The straddle slack this frame, metres. */
  private get straddleTol(): number {
    return this.straddleTolM ?? this.straddleTolFrame * this.frameWidthM
  }
  /** Closure smoothing, ms. Settable so a sweep can choose it. See `settle`. */
  closureTauMs: number = CLOSURE_TAU_MS
  /** The thumb-against-fingers-and-palm jaw. Off, a sweep sees only pinches. */
  plateJaw = true
  /** How many times a latch had to be earned again after being lost. */
  reEarned = 0

  /**
   * @param aspect stage aspect, so world-space hand x can be mapped back to NDC
   * @param nowMs a clock, so an earned latch can outlive one bad frame
   */
  map(
    frame: InputFrame,
    camera: Camera,
    target: Object3D,
    aspect: number,
    nowMs: number,
  ): HandContactResult {
    this.nowMs = nowMs
    const contacts: SphereContact[] = []

    // The turntable rotates, so every hit has to come back through its
    // transform. Without this, pressing only works at rotation zero and the
    // contact slides off the object as it turns.
    this.inverse.copy(target.matrixWorld).invert()

    // The frame's width on the object's own plane, for the straddle slack.
    // Two ray/plane intersections a frame, through the same projection every
    // landmark takes, so it cannot disagree with them.
    const left = this.onPlane(-aspect, 0, camera, target, aspect, _pa)
    const right = left ? this.onPlane(aspect, 0, camera, target, aspect, _pb) : null
    this.frameWidthM = left && right ? left.distanceTo(right) : this.frameWidthM

    this.cursors.length = 0
    this.caliper.clear()
    this.skeletons.clear()

    for (const hand of frame.hands) {
      this.caliper.set(hand.index, 'off')
      // A marker for EVERY fingertip, before the caliper runs. Only the three
      // fingers a caliper uses used to get one, and the report that came back
      // was "only the thumb, middle and index are tracked" — all twenty-one
      // landmarks were tracked all along, but a player can only believe what is
      // drawn. The caliper then upgrades its own two from `over` to `ready` or
      // `squeeze`, so the pair that matters still stands out.
      for (let f = 0; f < hand.fingertips.length; f++) {
        if (f === 0 || f === 1 || f === 2) continue
        const tip = hand.fingertips[f]
        if (!tip) continue
        const p = this.onPlane(tip.x, tip.y, camera, target, aspect, _pa)
        if (!p) continue
        // OVER the object or not, asked properly. These were hardcoded to
        // 'off', so three of every five markers were grey whatever the player
        // did — and against that, the two that did change state read as noise.
        // "Индикаторы пальцев постоянно серые."
        this.cursors.push({
          point: p.clone(),
          state: this.overObject(target, p, camera) ? 'over' : 'off',
          squeeze: 0,
        })
      }
      for (const [a, b] of CALIPER_PAIRS) {
        this.squeeze(hand, a, b, camera, target, aspect, contacts)
      }
      // The plate jaw is what a hand reaches for when a pinch cannot reach, so
      // it runs only when no fingertip pair got there. Not a preference: the
      // index finger belongs to BOTH jaws, and running them together would
      // deliver that one finger's three capsules twice, at two different
      // depths, into the same lattice on the same step.
      if (this.plateJaw && (this.caliper.get(hand.index) ?? 'off') !== 'squeeze') {
        this.plate(hand, camera, target, aspect, contacts)
      }
    }

    this.roll(frame, camera, target, aspect, contacts)

    return { contacts, ...this.rotation(frame) }
  }

  private readonly everLatched = new Set<number>()

  /**
   * This frame's hands, flattened onto the object's plane, by hand index.
   *
   * Built once per hand per frame because three separate consumers want it —
   * both caliper pairs and the roll — and each landmark costs a ray/plane
   * intersection. Cleared at the top of `map`, so nothing can read a stale
   * pose from the frame before.
   */
  private readonly skeletons = new Map<number, HandSkeleton | null>()

  /**
   * All twenty-one landmarks on the object's plane, plus the hand's own scale.
   *
   * `palmLength` is the projected wrist-to-middle-knuckle distance and it is
   * what every bone radius is a fraction of — so a hand held further from the
   * lens, which lands smaller on the plane, gets thinner bones rather than the
   * same fixed 11 mm it used to get at every distance.
   *
   * Returns null when the hand cannot be projected at all: at the very edge of
   * frame the ray runs parallel to the plane and misses. A bone with a missing
   * end is dropped rather than guessed at.
   */
  private skeleton(
    hand: InputFrame['hands'][number],
    camera: Camera,
    target: Object3D,
    aspect: number,
  ): HandSkeleton | null {
    const cached = this.skeletons.get(hand.index)
    if (cached !== undefined) return cached

    let built: HandSkeleton | null = null
    if (hand.points.length >= LANDMARK_COUNT * 2) {
      const points: Array<Vector3 | null> = []
      for (let i = 0; i < LANDMARK_COUNT; i++) {
        const p = this.onPlane(hand.points[i * 2]!, hand.points[i * 2 + 1]!, camera, target, aspect, _scan)
        points.push(p ? p.clone() : null)
      }
      const wrist = points[LM.WRIST]
      const knuckle = points[LM.MIDDLE_MCP]
      const palmLength = wrist && knuckle ? wrist.distanceTo(knuckle) : 0
      // NO PALM, NO HAND. An all-zeros `points` array — which is what every
      // gesture test written before this change carries, and what a half-lost
      // detection can produce — puts all twenty-one landmarks on the same ray
      // and therefore on the same point of the object's plane. Sized off a
      // default radius that built twenty zero-length capsules stacked at the
      // centre of the butter and pushed it apart from the inside. There is no
      // safe guess here, so the caller falls back to the fingertip sphere.
      built = palmLength > 0.002 ? { points, palmLength } : null
    }
    this.skeletons.set(hand.index, built)
    return built
  }

  /** The capsules of one finger, in world space. Empty if it is not tracked. */
  private fingerCapsules(skeleton: HandSkeleton, finger: number): Capsule[] {
    const bones = FINGER_BONES[finger]
    if (!bones) return []
    return buildCapsules(bones, (i) => skeleton.points[i] ?? null, skeleton.palmLength)
  }

  /** Forget every latched caliper. Call when the object is replaced. */
  reset(): void {
    this.engaged.clear()
    this.everLatched.clear()
    this.wasSqueezing.clear()
    this.settled.clear()
  }

  /** Smoothed finger gap per caliper, and when it was last advanced. */
  private readonly settled = new Map<number, { value: number; at: number }>()

  /**
   * The finger gap, moving at the speed a HAND moves rather than the speed an
   * inference arrives at.
   *
   * THE MEASUREMENT. `compression = chord - gap` is a DIFFERENCE of two tracked
   * fingertips, so it carries about root-two of each one's noise while the
   * signal in it — how far the fingers have closed — is small. Then it is
   * halved into a penetration depth and handed to a solver running at 120 Hz,
   * while MediaPipe delivers at about 10. Replaying the owner's own landmarks
   * through the shipped model at the rate the live tracker achieved, and
   * sampling at the physics rate, the step in depth from one substep to the
   * next at the 817 mm lens:
   *
   * | window  | median | p99  | max   |
   * |---------|--------|------|-------|
   * | hold    | 0.06   | 3.56 | 16.05 |
   * | squeeze | 0.03   | 1.91 | 34.82 |
   * | flicker | 0.06   | 6.49 | 13.13 |
   *
   * all in mm, against a DELIBERATE squeeze — 12 mm of finger travel over
   * 0.4 s — which is 0.125 mm per substep. So the tracker's own p99 step is
   * 28-52x the player's, and its worst is more than the entire 12 mm depth cap
   * arriving inside one 8.3 ms step. A hand the player believes is holding
   * still hammers the object ten times a second. `wax-economy` found the other
   * half of this on the picking path and cured it by judging speed averaged
   * over 0.35 s; this is the same disease and gets the same kind of cure.
   *
   * SMOOTH THE DERIVED QUANTITY, NOT THE LANDMARKS. The One Euro filter in
   * `handModel.ts` already smooths positions and has to stay light, because
   * position lag is aiming lag and aiming is the complaint. Depth is where the
   * noise is amplified and where lag is cheap — a squeeze that arrives 60 ms
   * late still feels like a squeeze.
   *
   * TIME-BASED, never per-call. `map` runs once per SUBSTEP, so a flat fraction
   * would smooth two to eight times harder per frame depending on how far
   * behind the physics is — the exact bug `PRESS_TAU` exists to have fixed on
   * the mouse path.
   *
   * Smoothed BEFORE the `<= 0` test, which matters and is not cosmetic: that
   * clamp rectifies, so symmetric noise on the gap only ever pushes closure UP
   * once the negative half is thrown away. Filtering first removes the bias as
   * well as the wobble.
   *
   * Only the DEPTH driver. The contacts are still placed at the raw fingertip
   * positions, because where the finger is on screen is the aiming signal and
   * lagging it is the complaint itself.
   */
  private settle(key: number, raw: number): number {
    const held = this.settled.get(key)
    const dt = held ? this.nowMs - held.at : 0
    // A gap longer than a few inference periods is the hand having left and
    // come back. Blending across it would drag a stale squeeze into a new one.
    if (!held || dt < 0 || dt > STALE_MS) {
      this.settled.set(key, { value: raw, at: this.nowMs })
      return raw
    }
    const value = held.value + (raw - held.value) * (1 - Math.exp(-dt / this.closureTauMs))
    held.value = value
    held.at = this.nowMs
    return value
  }

  /**
   * Where each tracked fingertip lands on the object, for the on-object markers.
   *
   * `state` is the whole point of these now. A caliper that must be opened
   * around the object before it will close is an invisible rule unless the
   * player can see when it is ready: without the READY state they close their
   * fingers, nothing happens, and they conclude the tracking is broken.
   *
   * See `CaliperState` for what each value means.
   */
  readonly cursors: Array<{
    point: Vector3
    state: CaliperState
    squeeze: number
  }> = []

  /**
   * The strongest state each hand reached this frame, by hand index.
   *
   * The cursors carry the same information but one marker at a time, and in the
   * augmented room they are the ONLY thing drawn — which is how a caliper that
   * latches and unlatches in 1-3 frame bursts (`docs/CAMERA-01.md` Q4) reads to
   * the player as "the tracking is broken" rather than as a specific mechanism.
   * This is the same signal as a number, so it can be counted.
   */
  readonly caliper = new Map<number, CaliperState>()

  private raise(handIndex: number, state: CaliperState): void {
    const held = this.caliper.get(handIndex) ?? 'off'
    if (CALIPER_RANK[state] > CALIPER_RANK[held]) this.caliper.set(handIndex, state)
  }

  /**
   * Why latched calipers were dropped, by cause. Diagnostic only.
   *
   * The latch has five separate ways out and they all read the same on screen —
   * the markers simply stop being orange, in 1-3 frame bursts
   * (`docs/CAMERA-01.md` Q4). Without knowing WHICH one fires, the only
   * available fix is to loosen all five, which is how a gesture layer becomes
   * impossible to reason about. Counted rather than logged, so a replay can
   * rank them.
   */
  readonly drops: Record<string, number> = {
    noFinger: 0,
    offPlane: 0,
    degenerate: 0,
    noChord: 0,
    /** Both fingers ended up the same side of the object. */
    straddleLost: 0,
    /** The caliper turned more than 30 deg from the axis it was opened on. */
    axisTurned: 0,
    /**
     * The one that is NOT a latch loss: the caliper is still engaged, still
     * `ready`, and simply stopped compressing. `compression = chord - gap`
     * tested against zero with no band, and at the moment of closing that is
     * exactly where the signal sits.
     *
     * Separated from the five above because the marker going out looks
     * identical to a player either way, and the two have completely different
     * cures — a band on compression fixes this one and nothing else.
     */
    compressionLost: 0,
  }

  /** Last frame's state per caliper, so a stop can be told from a never-was. */
  private readonly wasSqueezing = new Set<number>()

  /**
   * The finger GAP, in mm, at the instant each cause fired. Diagnostic.
   *
   * The caliper's axis is the unit vector between two fingertips, so its
   * direction is `(pb - pa) / gap` — and as the fingers close, gap goes to zero
   * and the direction of that vector becomes arbitrarily sensitive to a
   * millimetre of jitter on either tip. If the marker goes out mostly at SMALL
   * gaps, the axis is swinging at exactly the moment the player is squeezing
   * hardest, and no threshold on compression can help. This records the gap so
   * that is a measurement rather than a story.
   */
  readonly gapAtDrop: Record<string, number[]> = {}
  /** Every finger gap the caliper evaluated, mm. Diagnostic. */
  readonly gapsSeen: number[] = []
  private lastGapMm = 0

  /**
   * A geometric test failed this frame. Stop squeezing, but do not necessarily
   * let go.
   *
   * Every one of the five exits used to delete the latch outright, so the whole
   * gesture was a per-frame test with no memory: any single inference that put a
   * fingertip a millimetre the wrong side of the silhouette ended a squeeze the
   * player was still making. That is the mechanism behind the flicker in
   * `docs/CAMERA-01.md` Q4 — markers present at f717, gone f718-723, back
   * f724-726 — and counting the exits over the owner's own recording ranks them:
   * straddleLost 9, noChord 4-5, axisTurned 1, the other two never.
   *
   * The rest of this codebase answers exactly this with a temporal debounce: the
   * pinch latch has one, and the fist latch now has one. So does this. The frame
   * still produces no contacts and no `ready` — a caliper whose geometry says
   * the fingers are not around the object must not squeeze it, which is what
   * stopped "a hand held ABOVE the stick sheds 99 plates". What survives is only
   * the EARNED right to resume, and only for `CALIPER_GRACE_MS`.
   */
  private drop(key: string, latchKey: number): void {
    const held = this.engaged.get(latchKey)
    if (!held) return
    this.wasSqueezing.delete(latchKey)
    ;(this.gapAtDrop[key] ??= []).push(+this.lastGapMm.toFixed(1))
    if (held.failingSince === 0) held.failingSince = this.nowMs
    if (this.nowMs - held.failingSince < this.graceMs) return
    this.engaged.delete(latchKey)
    this.drops[key] = (this.drops[key] ?? 0) + 1
  }

  /**
   * A CALIPER: two fingertips closing ACROSS the object's silhouette.
   *
   * The old model made press the apparent closure of the whole hand — how big
   * it looks, i.e. how close it is to the camera — and any fingertip over the
   * object with press above a floor pushed in. So simply holding an open palm
   * up near the camera dented the butter, which is exactly the report, and
   * there was no gesture that read as SQUEEZING at all. Deforming something by
   * moving your whole hand toward the lens is not what a squish is.
   *
   * With one camera both fingers are necessarily on the camera side, so the
   * caliper cannot straddle the object in depth. It straddles it in SCREEN
   * SPACE instead: put a finger either side of the silhouette and bring them
   * together. Compression is how far the gap has closed past the object's own
   * width along that axis, so an open hand — gap wider than the object —
   * produces exactly zero, and closing produces exactly as much as you closed.
   *
   * Entirely depth-free. Nothing here reads MediaPipe z.
   */
  private squeeze(
    hand: InputFrame['hands'][number],
    ia: number,
    ib: number,
    camera: Camera,
    target: Object3D,
    aspect: number,
    out: SphereContact[],
  ): void {
    const a = hand.fingertips[ia]
    const b = hand.fingertips[ib]
    const latchKey = hand.index * 100 + ia * 10 + ib
    if (!a || !b) {
      this.drop('noFinger', latchKey)
      return
    }

    // Both fingertips on the object's own depth plane, which is where the
    // markers are drawn too — so what the player sees IS what is measured.
    const pa = this.onPlane(a.x, a.y, camera, target, aspect, _pa)
    const pb = this.onPlane(b.x, b.y, camera, target, aspect, _pb)
    if (!pa || !pb) {
      this.drop('offPlane', latchKey)
      return
    }

    this.jaws(hand, latchKey, pa, pb, target, out, (axis, depth, sink) => {
      // THE FINGERS, not their tips.
      //
      // This used to push one sphere per fingertip, and that is the whole of
      // what the owner meant by "только кончики пальца трекаются": a caliper
      // closing on the butter touched it at two points the size of a pea, at
      // the exact moment a real hand would be laying two whole fingers along
      // it. Each jaw is now the finger's three phalanges, displaced RIGIDLY by
      // the same amount the sphere used to be, so the closure the gesture
      // measured is unchanged and only the shape that delivers it has moved.
      //
      // The displacement is computed from the TIP capsule's radius, which is
      // what makes the skin of the fingertip land exactly where the single
      // sphere's did: at `depth` past the tracked landmark.
      const skeleton = this.skeleton(hand, camera, target, aspect)
      for (const [index, sign] of [
        [ia, 1],
        [ib, -1],
      ] as const) {
        const capsules = skeleton ? this.fingerCapsules(skeleton, index) : []
        if (capsules.length === 0) {
          // No bones for this finger — a half-tracked hand, or a test feeding
          // fingertips with no landmarks behind them. Fall back to the sphere
          // this replaced, so nothing that used to work stops working.
          const p = sign > 0 ? pa : pb
          _hit.copy(p).addScaledVector(axis, sign * (FINGER_RADIUS - depth))
          const local = _hit.applyMatrix4(this.inverse)
          sink.push({
            x: local.x,
            y: local.y,
            z: local.z,
            radius: FINGER_RADIUS,
            strength: hand.confidence,
            balanced: true,
          })
          continue
        }
        const tipRadius = capsules[capsules.length - 1]!.radius
        const shift = sign * (tipRadius - depth)
        for (const capsule of capsules) {
          // The two halves of a caliper push toward each other; between them
          // they must not move the butter anywhere.
          sink.push(
            capsuleContact(capsule, axis, shift, this.inverse, hand.confidence, true, _scratch),
          )
        }
      }
    })
  }

  /**
   * The jaw a hand uses when it HOLDS something: the thumb against the fingers
   * and the palm together.
   *
   * The gesture the fingertip pairs cannot make, and `NEXT.md` §4c named it
   * before it existed: "the obvious jaw pair is thumb against fingers-and-palm
   * rather than thumb against one fingertip — which is what a hand actually
   * does". A pinch nominates two tips and asks the object to be between them.
   * A hold asks only that the thumb be one side of it and ANY of the other
   * sixteen landmarks the other, which is a far larger target and a far wider
   * aperture — thumb to pinky rather than thumb to index.
   *
   * Everything else is the fingertip caliper's, unchanged: the same straddle
   * latch, the same chord, the same closure filter, the same grace. Only the
   * two points handed to it are different, and what they deliver on contact.
   */
  private plate(
    hand: InputFrame['hands'][number],
    camera: Camera,
    target: Object3D,
    aspect: number,
    out: SphereContact[],
  ): void {
    const latchKey = hand.index * 100 + PLATE_JAW
    // A jaw made of bones needs the bones. A half-tracked hand — and every
    // synthetic hand in the test suite, which carries no landmarks at all —
    // simply does not have this gesture, and the fingertip pairs still do.
    const skeleton = this.skeleton(hand, camera, target, aspect)
    if (!skeleton) return
    const thumb = skeleton.points[LM.THUMB_TIP]
    if (!thumb) {
      this.drop('noFinger', latchKey)
      return
    }

    // WHICH WAY THE THUMB OPPOSES, taken on the centroid of the whole jaw
    // rather than on any one landmark. The axis is what `AXIS_HOLD_COS` holds
    // the latch against and what the chord is measured along, and a fingertip
    // is the noisiest point on a tracked hand; sixteen of them averaged is the
    // steadiest direction this hand can offer.
    _plate.set(0, 0, 0)
    let n = 0
    for (const i of PLATE_FACE) {
      const p = skeleton.points[i]
      if (!p) continue
      _plate.add(p)
      n++
    }
    if (n === 0) {
      this.drop('noFinger', latchKey)
      return
    }
    _plate.multiplyScalar(1 / n).sub(thumb)
    if (_plate.lengthSq() < 1e-10) {
      this.drop('degenerate', latchKey)
      return
    }
    _plate.normalize()

    // The jaw's FACE: whichever part of the fingers and palm reaches furthest
    // from the thumb along that direction. That is the aperture — the widest
    // opening this hand has — and it is what decides how big an object the
    // hand can still get around. Taking the NEAREST point instead would make
    // the jaw the thumb web, which is 20 mm from the thumb on an open hand and
    // would report a squeeze on every pose a hand takes.
    let face: Vector3 | null = null
    let reach = -Infinity
    for (const i of PLATE_FACE) {
      const p = skeleton.points[i]
      if (!p) continue
      const t = p.dot(_plate)
      if (t > reach) {
        reach = t
        face = p
      }
    }
    if (!face) return

    this.jaws(hand, latchKey, thumb, face, target, out, (axis, depth, sink) => {
      // The thumb on one side; the four fingers AND the palm plate on the
      // other, displaced rigidly as one body. Seventeen capsules against
      // three, which is the asymmetry of a real hold — and `balanced` is what
      // keeps an asymmetric pair from throwing the object, since the solver
      // sums the momentum it imposed and takes it back out.
      const at = (i: number): Vector3 | null => skeleton.points[i] ?? null
      // Anchored on the FINGER radius because the face is always on a finger:
      // every candidate in `PLATE_FACE` is an end of a finger bone. So the
      // skin of whatever part of the hand reaches furthest lands exactly
      // `depth` past its own tracked landmark, as a fingertip's does.
      const shift = -(BONE_RADIUS.finger * skeleton.palmLength - depth)
      const plate: Capsule[] = []
      for (let f = 1; f < FINGER_BONES.length; f++) {
        buildCapsules(FINGER_BONES[f]!, at, skeleton.palmLength, plate)
      }
      buildCapsules(PALM_BONES, at, skeleton.palmLength, plate)
      for (const capsule of plate) {
        sink.push(
          capsuleContact(capsule, axis, shift, this.inverse, hand.confidence, true, _scratch),
        )
      }
      const thumbBones = this.fingerCapsules(skeleton, 0)
      const tipRadius = thumbBones[thumbBones.length - 1]?.radius ?? FINGER_RADIUS
      for (const capsule of thumbBones) {
        sink.push(
          capsuleContact(
            capsule,
            axis,
            tipRadius - depth,
            this.inverse,
            hand.confidence,
            true,
            _scratch,
          ),
        )
      }
    })
  }

  /**
   * Two opposed jaws closing across the object's silhouette.
   *
   * Everything a caliper is, with nothing about WHICH two jaws in it: the
   * straddle latch, the local chord, the closure filter, the grace window and
   * the drop bookkeeping. `pa` and `pb` are the two jaw points, `deliver` is
   * what those jaws are made of once they are pressing.
   *
   * Split out when the plate jaw arrived, and the split is the point — a
   * second gesture that re-derived any of this would be a second set of
   * thresholds to keep in step with the first.
   */
  private jaws(
    hand: InputFrame['hands'][number],
    latchKey: number,
    pa: Vector3,
    pb: Vector3,
    target: Object3D,
    out: SphereContact[],
    deliver: (axis: Vector3, depth: number, sink: SphereContact[]) => void,
  ): void {
    const ca = { point: pa.clone(), state: 'off' as CaliperState, squeeze: 0 }
    const cb = { point: pb.clone(), state: 'off' as CaliperState, squeeze: 0 }
    this.cursors.push(ca, cb)
    const mark = (state: CaliperState): void => {
      ca.state = state
      cb.state = state
      this.raise(hand.index, state)
    }

    _axis.copy(pb).sub(pa)
    const gap = _axis.length()
    if (gap < 1e-5) {
      this.drop('degenerate', latchKey)
      return
    }
    this.lastGapMm = gap * 1000
    // Diagnostic: every gap seen while the fingers are anywhere near the object,
    // so "how far does the player actually close" can be compared against the
    // 37 mm the caliper needs.
    this.gapsSeen.push(+(gap * 1000).toFixed(1))
    _axis.multiplyScalar(1 / gap)

    // The object's width along the axis WHERE THE FINGERS ARE, not its global
    // extent. Measuring the global extent is what made every hand pose a crush:
    // a caliper laid along the stick compared a 25 mm finger gap against the
    // stick's 115 mm LENGTH and reported 90 mm of squeeze, and so did a hand
    // sitting off at the edge of frame, because the infinite line through two
    // fingertips passes near the object from almost anywhere. Measured before
    // this fix: a hand far to the left, above, below, or off to the right all
    // produced four contacts at the full 12 mm penetration cap, every frame.
    const span = this.chordAlong(target, _axis, pa)
    if (!span) {
      this.drop('noChord', latchKey)
      return
    }
    const chord = span.hi - span.lo
    if (chord <= 0) {
      this.drop('noChord', latchKey)
      return
    }

    const ta = pa.dot(_axis)
    const tb = pb.dot(_axis)

    // A caliper has to be OPENED AROUND the thing before it can close on it.
    // Without that latch there is no way to tell "two fingers squeezing a 37 mm
    // stick" from "two fingers resting 25 mm apart on top of it", and the second
    // one is most of what a hand does while the player is just looking at the
    // object. Engagement needs the fingers strictly outside both ends; release
    // is the same test, so opening your hand lets go.
    // Validity, checked every frame and not only at latch time: the SEGMENT
    // between the two fingers has to overlap the object's span along the axis.
    // Without it the latch is sticky in the wrong way — open your hand around
    // the butter to engage, then raise it clear, and both fingers end up on the
    // same side of the object while the infinite line still crosses it, so the
    // caliper keeps squeezing something it is no longer holding. Measured: a
    // hand held ABOVE the stick pressed 2 contacts in and shed 99 plates.
    // Zero slack, unlike the test that EARNS the latch, which allows
    // `STRADDLE_TOL_FRAME`. The asymmetry looks wrong and measures inert:
    // giving the release the same 4 mm changed the drop tally by one, moving a
    // single straddleLost into a noChord. Left as it is rather than loosened on
    // an argument.
    if (ta >= span.hi || tb <= span.lo) {
      this.drop('straddleLost', latchKey)
      return
    }
    mark('over')

    const tol = this.straddleTol
    if (ta <= span.lo + tol && tb >= span.hi - tol) {
      const held = this.engaged.get(latchKey)
      if (held) {
        held.axis.copy(_axis)
        held.failingSince = 0
      } else {
        this.engaged.set(latchKey, { axis: _axis.clone(), failingSince: 0 })
        if (this.everLatched.has(latchKey)) this.reEarned++
        this.everLatched.add(latchKey)
      }
    }
    const engaged = this.engaged.get(latchKey)
    if (!engaged) return
    const openedOn = engaged.axis
    // Turn the caliper away from the direction it was opened on and it is no
    // longer that caliper. 30 degrees is loose enough for a hand rolling as it
    // squeezes and tight enough to exclude the perpendicular.
    if (openedOn.dot(_axis) < AXIS_HOLD_COS) {
      this.drop('axisTurned', latchKey)
      return
    }
    // Geometry is good again, so the grace window is spent rather than carried.
    engaged.failingSince = 0
    mark('ready')

    // The GAP is what gets smoothed, not the closure computed from it. Two
    // fingers cannot separate faster than fingers move, which is a statement
    // about a distance; `chord - gap` is that distance minus an object width
    // and spends most of its range far below zero, where a filter would burn
    // its whole response climbing through ground the clamp throws away.
    // Measured: filtering the closure took an ordinary open-then-relax from
    // contact on 55 of 60 frames to 0, because it had to travel -60 mm to
    // +15 mm before anything happened.
    const compression = chord - this.settle(latchKey, gap)
    if (compression <= 0) {
      if (this.wasSqueezing.delete(latchKey)) {
        this.drops.compressionLost!++
        ;(this.gapAtDrop.compressionLost ??= []).push(+this.lastGapMm.toFixed(1))
      }
      return
    }
    this.wasSqueezing.add(latchKey)
    mark('squeeze')

    const depth = Math.min(MAX_DEPTH * 2, compression * 0.5)
    ca.squeeze = depth
    cb.squeeze = depth

    deliver(_axis, depth, out)
  }

  /**
   * Two open palms closing on it from either side, and moving as they close.
   *
   * The one gesture the toy was missing, asked for directly: "не смог скатать
   * его в шарик". The mechanic was already there — 24 caliper squeezes from
   * rotating directions measured the body from 115x37x30 mm to 77x123x61 and
   * its roundness from 0.26 to 0.50 — but a caliper closes on ONE axis at a
   * time, and rounding something needs palms cupping it from several at once
   * while they turn it.
   *
   * A palm is a wide, high-friction contact rather than a point. The friction
   * is what does the work: solveContacts already carries a position-level
   * Coulomb law at 1.2/0.9, so a palm sliding across the surface drags it round
   * rather than skidding over it, and the plastic flow takes care of the rest.
   * Balanced, like the caliper, so two palms closing cannot throw the object.
   */
  private roll(
    frame: InputFrame,
    camera: Camera,
    target: Object3D,
    aspect: number,
    out: SphereContact[],
  ): void {
    if (frame.hands.length < 2) return
    const [h1, h2] = frame.hands
    if (!h1 || !h2) return
    if (handOpenness(h1.world) < ROLL_OPENNESS || handOpenness(h2.world) < ROLL_OPENNESS) return
    if (h1.confidence < 0.5 || h2.confidence < 0.5) return

    const p1 = this.palmPoint(h1, camera, target, aspect, _pa)
    const p2 = this.palmPoint(h2, camera, target, aspect, _pb)
    if (!p1 || !p2) return

    _axis.copy(p2).sub(p1)
    const gap = _axis.length()
    if (gap < 1e-5) return
    _axis.multiplyScalar(1 / gap)

    const span = this.chordAlong(target, _axis, p1)
    if (!span) return
    const chord = span.hi - span.lo
    const t1 = p1.dot(_axis)
    const t2 = p2.dot(_axis)
    // The object has to be BETWEEN the palms, or this is two hands waving.
    if (t1 >= span.hi || t2 <= span.lo) return

    // Same filter as the caliper's, on its own key. The palm point is the
    // steadiest pair of landmarks on a hand — wrist to middle knuckle — so it
    // carries less of this than two fingertips do, but it is the same
    // difference-of-two-noisy-points and it becomes the same penetration depth.
    const compression = chord - this.settle(ROLL_KEY, gap)
    if (compression <= 0) return

    const depth = Math.min(MAX_DEPTH * 2, compression * 0.5)
    const strength = Math.min(h1.confidence, h2.confidence)
    const mid = _mid.copy(p1).add(p2).multiplyScalar(0.5)
    // The palm seen FACE ON, for the view-axis pair below.
    //
    // Not the same quantity as a palm capsule's radius, and the difference
    // matters: a spar across the palm is as thick as the palm (0.17 of its
    // length), while a palm pressed flat against something is as wide as the
    // palm (about 0.85 of its length, so 0.4 as a radius). Scaled off the hand
    // rather than fixed, because a fixed 28 mm beside a plate that scales meant
    // that at the narrow lens — where a hand projects half size — two constant
    // balls swamped a 5.5 mm plate and the invention outvoted the palms. At the
    // lens that ships this lands on 28.8 mm against the 28 mm it replaces, so
    // the roll's feel does not move.
    let palmR = 0
    for (const h of [h1, h2]) {
      const s = this.skeleton(h, camera, target, aspect)
      if (s) palmR = Math.max(palmR, PALM_FACE_RADIUS * s.palmLength)
    }
    if (palmR <= 0) palmR = PALM_RADIUS

    // THE PALM AS A PLATE, not as one 28 mm ball.
    //
    // "Ладонь становится поверхностью." A single sphere on the palm centre
    // pressed a stick into one round dimple 50 mm across whatever the hand was
    // doing; four capsules spanning wrist to knuckles press along the whole
    // length of the palm that is actually touching. Measured on a real open
    // palm laid across the stick — the before and after are in `handContacts.
    // test.ts`, and the point of the number is the SHAPE of the footprint, not
    // its area.
    for (const [hand, p, sign] of [
      [h1, p1, 1],
      [h2, p2, -1],
    ] as const) {
      const skeleton = this.skeleton(hand, camera, target, aspect)
      const capsules = skeleton
        ? buildCapsules(PALM_BONES, (i) => skeleton.points[i] ?? null, skeleton.palmLength)
        : []
      if (capsules.length === 0) {
        _hit.copy(p).addScaledVector(_axis, sign * (PALM_RADIUS - depth))
        const local = _hit.applyMatrix4(this.inverse)
        out.push({ x: local.x, y: local.y, z: local.z, radius: PALM_RADIUS, strength, balanced: true })
      } else {
        const shift = sign * (capsules[0]!.radius - depth)
        for (const capsule of capsules) {
          out.push(capsuleContact(capsule, _axis, shift, this.inverse, strength, true, _scratch))
        }
      }
      this.cursors.push({ point: p.clone(), state: 'squeeze', squeeze: depth })
    }

    // And a matching pair along the VIEW axis, which is the only way this
    // gesture can ever make a ball.
    //
    // Both palms are necessarily on the camera side, so a screen-plane squeeze
    // presses x and y and leaves depth free — measured, thirty passes of rolling
    // took the stick from 115x37x30 mm to 120x125x51, a pancake in the screen
    // plane rather than a ball, roundness 0.41. One camera cannot see a hand
    // behind the object and never will.
    //
    // The intent is unambiguous though: two open palms working something round
    // are cupping it, not pressing it flat. So the same closure is applied
    // through the depth axis as well. That is an interpretation of a gesture
    // rather than a physical claim, and it is the same bargain the caliper
    // already makes when it reads screen-space closure as a squeeze.
    camera.getWorldDirection(_n)
    const halfDepth = this.chordAlong(target, _n, mid)
    if (!halfDepth) return
    const through = halfDepth.hi - halfDepth.lo
    const wanted = Math.max(0, through - (chord - compression))
    if (wanted <= 0) return
    const dz = Math.min(MAX_DEPTH * 2, wanted * 0.5)
    for (const sign of [1, -1] as const) {
      _hit.copy(mid).addScaledVector(_n, sign * ((through / 2) + palmR - dz))
      const local = _hit.applyMatrix4(this.inverse)
      out.push({
        x: local.x,
        y: local.y,
        z: local.z,
        radius: palmR,
        strength,
        balanced: true,
      })
    }
  }

  /**
   * Is this point on the object, as the player sees it?
   *
   * A ray straight down the view axis through the point: if it hits, the finger
   * is over the butter on screen, which is the only sense of "over" a single
   * camera can offer and the same one the caliper's chord test uses.
   */
  private overObject(target: Object3D, point: Vector3, camera: Camera): boolean {
    camera.getWorldDirection(_n)
    this.raycaster.set(_rayFrom.copy(point).addScaledVector(_n, -CAST_BACKOFF), _n)
    return this.raycaster.intersectObject(target, false).length > 0
  }

  /** The steadiest point on an open hand: midway wrist to middle knuckle. */
  private palmPoint(
    hand: InputFrame['hands'][number],
    camera: Camera,
    target: Object3D,
    aspect: number,
    out: Vector3,
  ): Vector3 | null {
    const x = (hand.points[LM.WRIST * 2]! + hand.points[LM.MIDDLE_MCP * 2]!) / 2
    const y = (hand.points[LM.WRIST * 2 + 1]! + hand.points[LM.MIDDLE_MCP * 2 + 1]!) / 2
    return this.onPlane(x, y, camera, target, aspect, out)
  }

  /**
   * Project a stage-space fingertip onto the plane the object sits on.
   *
   * The plane, not the surface: a finger beside the object still has a defined
   * position, which is what lets the caliper measure a gap wider than the body.
   * Raycasting the mesh would return nothing there and the gesture would only
   * exist once you were already touching.
   */
  private onPlane(
    x: number,
    y: number,
    camera: Camera,
    target: Object3D,
    aspect: number,
    out: Vector3,
  ): Vector3 | null {
    this.ndc.set(x / aspect, y)
    this.raycaster.setFromCamera(this.ndc, camera)
    target.getWorldPosition(_centre)
    _plane.setFromNormalAndCoplanarPoint(camera.getWorldDirection(_n).negate(), _centre)
    return this.raycaster.ray.intersectPlane(_plane, out)
  }

  /**
   * Where the object's silhouette starts and ends along the caliper line.
   *
   * Two rays fired inward from well outside, one from each side. That is exact
   * for any mesh and, crucially, LOCAL: it answers "how wide is the object right
   * here, on this line" rather than "how wide is the object overall".
   *
   * The global extent is what made every hand pose a crush. A caliper laid along
   * the stick compared a 25 mm finger gap against the stick's 115 mm LENGTH and
   * reported 90 mm of squeeze; so did a hand sitting at the edge of frame, since
   * the infinite line through two fingertips passes near the object from almost
   * anywhere. Measured before this fix: a hand far to the left, above, below or
   * off to the right each produced four contacts at the full 12 mm penetration
   * cap, every single frame.
   *
   * Sampling vertices inside a slab was the first attempt and it is quietly
   * fragile — a coarse mesh may have no vertex near the line at all (a box has
   * only its eight corners), and the chord silently vanishes.
   */
  private chordAlong(
    target: Object3D,
    axis: Vector3,
    through: Vector3,
  ): { lo: number; hi: number } | null {
    const back = _rayFrom.copy(through).addScaledVector(axis, -CAST_BACKOFF)
    this.raycaster.set(back, axis)
    const near = this.raycaster.intersectObject(target, false)[0]
    if (!near) return null

    const front = _rayFrom.copy(through).addScaledVector(axis, CAST_BACKOFF)
    _reverse.copy(axis).negate()
    this.raycaster.set(front, _reverse)
    const far = this.raycaster.intersectObject(target, false)[0]
    if (!far) return null

    const lo = near.point.dot(axis)
    const hi = far.point.dot(axis)
    return hi > lo ? { lo, hi } : null
  }

  /**
   * Are two hands on it?
   *
   * All this used to do the twist as well: it built a frame from both hands,
   * turned it into a quaternion, differenced that against last frame and kept
   * the component about the stick's long axis. Every frame, and nothing ever
   * read the number — the turntable it was written for was deliberately removed
   * and the value has been dropped on the floor ever since.
   *
   * Twisting works through the physics rather than through this, and the
   * sentence that used to sit here — "a fist in each hand is two grips, and
   * turning them turns the object because the constraints carry it round" — was
   * true of the constraints and false of the grips. `core.addGrip` binds nodes
   * at fixed offsets from ONE point and `moveGrip` translates it, so a grip
   * carries no orientation; rolling your wrists about the stick's own axis, the
   * gesture `README.md` promises, barely moves a palm centre. Measured end to
   * end in `twist.test.ts`: hands turning 90 degrees produced 0.00 degrees of
   * body rotation.
   *
   * The fix is in `main.ts`, where a fist now takes TWO grips either side of
   * the palm, so the pair rotates and the shape matcher carries the body round
   * exactly as this docblock always claimed. Same 90 degrees now reads 72.
   *
   * Which leaves this returning zero on purpose: computing a second, unused
   * answer beside the real one is worse than not computing it, because the next
   * reader has to work out which one is live.
   */
  private rotation(frame: InputFrame): { spinDelta: number; rotating: boolean } {
    return { spinDelta: 0, rotating: frame.hands.length >= 2 }
  }
}

/** All twenty-one landmarks on the object's plane, plus the hand's own scale. */
interface HandSkeleton {
  points: Array<Vector3 | null>
  /** Projected wrist-to-middle-knuckle distance, metres. Sizes every bone. */
  palmLength: number
}

const _pa = new Vector3()
const _pb = new Vector3()
const _scan = new Vector3()
const _scratch: [Vector3, Vector3] = [new Vector3(), new Vector3()]
const _axis = new Vector3()
const _hit = new Vector3()
const _centre = new Vector3()
const _n = new Vector3()
const _mid = new Vector3()
/** The plate jaw's opposition direction, then reused for nothing else. */
const _plate = new Vector3()
const _rayFrom = new Vector3()
const _reverse = new Vector3()
const _plane = new Plane()
