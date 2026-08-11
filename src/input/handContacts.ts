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
import { handOpenness, OPENNESS } from './handPose'
import { LM } from './landmarks'

/** Fingertip collider radius, metres. */
const FINGER_RADIUS = 0.011
/** Indentation at full press. */
const MAX_DEPTH = 0.006
/** How far outside the object the chord rays start, metres. */
const CAST_BACKOFF = 0.5
/**
 * Slack on the straddle test, metres.
 *
 * THE UNITS ARE THE OPEN QUESTION, not the value. The justification for 4 mm is
 * "tracking noise on a fingertip is a few millimetres" — but that noise lives in
 * the IMAGE, in pixels, and this is a world length. The two are related by the
 * lens: a fingertip's world position is its image position raycast onto the
 * object's plane, so one pixel was worth 0.32 mm at the 414 mm frame and is
 * worth 0.64 mm at the 817 mm one. The same 4 mm went from 12.3 px of slack to
 * 6.3 px. The constant became twice as strict at the moment the lens was
 * corrected, and nothing said so.
 *
 * Settable per mapper so a sweep can ask which SHAPE is right — a length, a
 * fraction of the frame, or an angle — rather than which number.
 */
const STRADDLE_TOL = 0.004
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
/** A palm is a wide contact, not a point. Metres. */
const PALM_RADIUS = 0.028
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
  /** Straddle slack, metres. See `STRADDLE_TOL` — the units are the question. */
  straddleTolM: number = STRADDLE_TOL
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

    this.cursors.length = 0
    this.caliper.clear()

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
    }

    this.roll(frame, camera, target, aspect, contacts)

    return { contacts, ...this.rotation(frame) }
  }

  private readonly everLatched = new Set<number>()

  /** Forget every latched caliper. Call when the object is replaced. */
  reset(): void {
    this.engaged.clear()
    this.everLatched.clear()
    this.wasSqueezing.clear()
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
    // STRADDLE_TOL. The asymmetry looks wrong and measures inert: giving the
    // release the same 4 mm changed the drop tally by one, moving a single
    // straddleLost into a noChord. Left as it is rather than loosened on an
    // argument.
    if (ta >= span.hi || tb <= span.lo) {
      this.drop('straddleLost', latchKey)
      return
    }
    mark('over')

    if (ta <= span.lo + this.straddleTolM && tb >= span.hi - this.straddleTolM) {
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

    const compression = chord - gap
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

    // One sphere per finger, each pushed in along the axis by half the closure.
    for (const [p, sign] of [
      [pa, 1],
      [pb, -1],
    ] as const) {
      _hit.copy(p).addScaledVector(_axis, sign * (FINGER_RADIUS - depth))
      const local = _hit.applyMatrix4(this.inverse)
      out.push({
        x: local.x,
        y: local.y,
        z: local.z,
        radius: FINGER_RADIUS,
        strength: hand.confidence,
        // The two halves of a caliper push toward each other; between them they
        // must not move the butter anywhere.
        balanced: true,
      })
    }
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

    const compression = chord - gap
    if (compression <= 0) return

    const depth = Math.min(MAX_DEPTH * 2, compression * 0.5)
    const strength = Math.min(h1.confidence, h2.confidence)
    const mid = _mid.copy(p1).add(p2).multiplyScalar(0.5)

    for (const [p, sign] of [
      [p1, 1],
      [p2, -1],
    ] as const) {
      _hit.copy(p).addScaledVector(_axis, sign * (PALM_RADIUS - depth))
      const local = _hit.applyMatrix4(this.inverse)
      out.push({
        x: local.x,
        y: local.y,
        z: local.z,
        radius: PALM_RADIUS,
        strength,
        balanced: true,
      })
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
      _hit
        .copy(mid)
        .addScaledVector(_n, sign * ((through / 2) + PALM_RADIUS - dz))
      const local = _hit.applyMatrix4(this.inverse)
      out.push({
        x: local.x,
        y: local.y,
        z: local.z,
        radius: PALM_RADIUS,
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

const _pa = new Vector3()
const _pb = new Vector3()
const _axis = new Vector3()
const _hit = new Vector3()
const _centre = new Vector3()
const _n = new Vector3()
const _mid = new Vector3()
const _rayFrom = new Vector3()
const _reverse = new Vector3()
const _plane = new Plane()
