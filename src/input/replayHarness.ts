/**
 * Replay a recorded landmark capture through the real gesture layer.
 *
 * The whole hand stack minus the browser: `HandInputModel` for filtering, depth
 * and the pinch latch, `GrabLatch` for the fist, `HandContactMapper` for the
 * caliper — driven by landmarks a camera actually produced, at the times the
 * tracker actually produced them. Runs in vitest, because none of those three
 * needs WebGL, MediaPipe or a DOM.
 *
 * What it deliberately does NOT measure is speed. The tracker's rate is a
 * property of the machine and the GPU it is sharing, so it belongs to the live
 * rig (`__butter.replay`), not here. This answers what the layer DECIDES, which
 * is the half that a test can pin down and the half every threshold argument
 * has been about.
 */
import {
  BoxGeometry,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  Plane,
  Raycaster,
  Vector2,
  Vector3,
  type Camera,
  type Object3D,
} from 'three'
import { toHandFrames, type LandmarkCapture } from './capture'
import type { GestureSample } from './gestureTrace'
import { GRAB_LATCH, type GrabLatchTuning } from './grabLatch'
import { HandContactMapper } from './handContacts'
import { HandInputModel } from './handModel'
import { handOpenness, OPENNESS } from './handPose'
import { LM } from './landmarks'

/**
 * The augmented rig, as `render3d/scene.ts:849-871` builds it.
 *
 * WHICH LENS, and it matters to every number this file produces. Contacts are
 * screen-space rays cast onto the object's plane, so the lens sets how many
 * world millimetres a screen pixel is worth — change it and the caliper's
 * geometry, the pixel figures and the delivered-error figures all move, without
 * anything about the gesture layer having changed.
 *
 * These are the SHIPPED values, 45 deg at 0.5 m, giving a 414 mm frame — the
 * same lens `docs/CAMERA-01.md` was measured through. `claude/youthful-curran-b92d31`
 * replaces them with 68.5 deg at 0.6 m for an 817 mm frame, measured against the
 * owner's recordings, and when that merges every caliper and pixel number taken
 * here should be re-taken before it is compared with one from before. The
 * lens-independent columns are the tracker's rate and the grab-latch transition
 * counts: openness is a ratio inside one hand and never reaches a camera matrix.
 *
 * Duplicated rather than imported because `scene.ts` needs a WebGL context to
 * construct. Once the branch above lands it exports `arFrameWidthMm()`, and this
 * should be re-pointed at it so a third lens cannot silently disagree.
 */
const AR_DISTANCE = 0.5
const AR_HORIZONTAL_FOV = (45 * Math.PI) / 180

/** The two lenses this project has shipped, so a measurement can name its own. */
export const LENSES = {
  /** What shipped until `youthful-curran`: a 414 mm frame. */
  narrow: { distance: AR_DISTANCE, hFov: AR_HORIZONTAL_FOV },
  /** Measured against the owner's recordings: an 817 mm frame. */
  wide: { distance: 0.6, hFov: (68.5 * Math.PI) / 180 },
} as const

/**
 * 115 x 37 x 30 mm, the shipped stick, in front of one of those lenses.
 *
 * `objectDistanceM` is how far the stick stands from the LENS, and it is the
 * size knob: the lens still frames whatever it frames at `lens.distance`, and
 * an object standing closer than that simply covers more of it. Defaults to
 * `lens.distance`, which is the plane every earlier measurement in this repo
 * was taken on.
 */
export function augmentedRig(
  aspect = 16 / 9,
  lens: { distance: number; hFov: number } = LENSES.narrow,
  objectDistanceM = lens.distance,
): {
  camera: Camera
  target: Object3D
  aspect: number
  /** World z of the object's plane. The camera sits at `lens.distance`. */
  objectZ: number
} {
  const camera = new PerspectiveCamera(30, aspect, 0.02, 5)
  camera.position.set(0, 0, lens.distance)
  camera.lookAt(0, 0, 0)
  const halfW = Math.tan(lens.hFov / 2) * lens.distance
  const halfH = halfW / Math.max(aspect, 0.001)
  camera.fov = 2 * Math.atan(halfH / lens.distance) * (180 / Math.PI)
  camera.updateProjectionMatrix()
  camera.updateMatrixWorld(true)

  const objectZ = lens.distance - objectDistanceM
  const target = new Mesh(new BoxGeometry(0.115, 0.037, 0.03), new MeshBasicMaterial())
  target.position.set(0, 0, objectZ)
  target.updateMatrixWorld(true)
  return { camera, target, aspect, objectZ }
}

export interface ReplayOptions {
  /**
   * Feed the model every Nth captured detection.
   *
   * A scan runs at the recording's frame rate; the live tracker in these same
   * sessions ran at 10 Hz against 30 fps video (`docs/CAMERA-01.md` Q2). 3
   * reproduces the rate the player actually had.
   */
  feedEvery?: number
  /** How often the game reads the model. It samples once per rendered frame. */
  sampleHz?: number
  tuning?: GrabLatchTuning
  aspect?: number
  /** Caliper grace window, ms. 0 reproduces the per-frame latch that shipped. */
  caliperGraceMs?: number
  /**
   * Closure smoothing, ms. See `CLOSURE_TAU_MS`. 0 reproduces the raw
   * `chord - gap` the app shipped with while `docs/CAMERA-01.md` was recorded,
   * which is what any question about that recording has to be asked against.
   */
  closureTauMs?: number
  /** How far the delivered hand is carried past its last detection, ms. */
  tauMs?: number
  /** How long a hand survives without a detection, ms. See `lostFadeMs`. */
  lostFadeMs?: number
  /** Which lens to measure through. Every screen-space number depends on it. */
  lens?: { distance: number; hFov: number }
  /**
   * How far the object stands from the lens, metres. Defaults to the lens's own
   * distance, which is where every measurement taken before the size knob
   * existed was taken.
   *
   * This is the SIZE knob, and it is not the lens: the camera stays where it is
   * and keeps the field of view it has, and the object standing closer covers
   * more of the frame. The hand is projected onto the object's plane, so a
   * nearer object also means a hand that lands SMALLER in world units — which
   * is the whole of why this moves the caliper's difficulty and a lens change
   * that carried the hand with it would not.
   */
  objectDistanceM?: number
  /** Straddle slack as a world length, metres. */
  straddleTolM?: number
  /**
   * The thumb-against-fingers-and-palm jaw. Defaults to on, as it ships; false
   * measures the fingertip pairs alone, which is every caliper number this
   * repo published before it existed.
   */
  plateJaw?: boolean
  /**
   * Straddle slack as a FRACTION OF THE FRAME's width — the shape that ships.
   * See `STRADDLE_TOL_FRAME`. `straddleTolM` overrides it with a world length.
   */
  straddleTolFrame?: number
  /**
   * Keep the object under the palm on EVERY frame, not just at the summon.
   *
   * A control, not a mode. This harness normally parks the object where an open
   * palm summoned it, while the player in the recording carried theirs around —
   * so any "the fingers are not on the object" result is partly the harness's
   * fault. With this on, the object is wherever the hand is, which removes that
   * excuse entirely: whatever still fails, fails for a reason of its own.
   *
   * It is the WEAKER of the two controls, and measuring it is what said so. The
   * palm centre is not where a hand holds something: thumb and index sit on the
   * same side of it, so neither ever gets outside the far end of the object and
   * the straddle latch cannot be earned. Swept over object distance at the
   * 817 mm lens it reads 0-23 squeeze samples of 1320 at EVERY size, including
   * sizes where the parked object reads 261 — flat because the control is
   * broken, not because size does nothing. Prefer `followGrip`.
   */
  followHand?: boolean
  /**
   * Keep the object between the thumb and index tips, where a hand that is
   * holding something actually holds it.
   *
   * The control that isolates SIZE. With the object parked, whether the caliper
   * ever fires is largely a lottery about where the player's hand wandered, and
   * moving the object re-rolls that lottery — the parked sweep is non-monotone
   * by 200 samples because of it. Placing the object in the grip leaves one
   * thing varying: whether the fingers, at the gap they are really at, can get
   * outside an object of this apparent size and then close on it.
   */
  followGrip?: boolean
  /**
   * Put the object where an open palm would have summoned it, as `updateSummon`
   * does — placement only, so the caliper is measured against an object in the
   * player's hand rather than one parked at the origin they never reached.
   */
  summon?: boolean
}

export interface ReplayResult {
  samples: GestureSample[]
  /** Where the object was placed, world metres. */
  objectAt: { x: number; y: number; z: number }
  /** Detections fed to the model, and how many carried at least one hand. */
  fed: number
  fedWithHands: number
  /** Why the caliper let go, by cause. See `HandContactMapper.drops`. */
  drops: Record<string, number>
  /** How many times a caliper had to be opened around the object again. */
  reEarned: number
  /** Finger gap in mm at each failure, by cause. See `gapAtDrop`. */
  gapAtDrop: Record<string, number[]>
  /** Every finger gap evaluated, mm. */
  gapsSeen: number[]
  /**
   * Stick length over hand length, both as the camera sees them — the quantity
   * `docs/CAMERA-01.md` Q5 measured at 1.21 against a physical 115/190 = 0.605.
   *
   * Taken here on the hand the recording actually shows rather than on the
   * 190 mm the anthropometry assumes: wrist to middle fingertip, projected onto
   * the object's own plane, over the frames where the hand is open enough for
   * that distance to BE the hand's length. A screen ratio is a ratio of two
   * world lengths on one plane, so measuring both there is exact.
   *
   * The P90 rather than the median, and that is not a flattering choice — it is
   * the only unbiased one. Projection can only ever SHORTEN a hand: tilt it,
   * curl it, or lose a landmark and wrist-to-fingertip comes out less than the
   * hand is. Nothing makes it longer. So the upper tail is the estimate of the
   * hand and the rest of the distribution is pose. Measured at the 817 mm lens
   * the median reads 131 mm against a p90 of 176 and a true 190.
   *
   * 0 when no open hand was ever seen.
   */
  sizeRatio: number
  /** Projected wrist-to-middle-fingertip length behind `sizeRatio`, mm. */
  handLengthMm: number
  /** Samples in which any hand reached the `squeeze` state, and the total. */
  squeezeFrames: number
  frames: number
}

const _ndc = new Vector2()
const _plane = new Plane(new Vector3(0, 0, 1), 0)
const _hit = new Vector3()

/** Stage-space point -> the object's plane, exactly as `updateSummon` does. */
function onPlane(
  x: number,
  y: number,
  camera: Camera,
  aspect: number,
  planeZ: number,
): Vector3 | null {
  _ndc.set(x / Math.max(aspect, 0.001), y)
  const ray = new Raycaster()
  ray.setFromCamera(_ndc, camera)
  _plane.set(_plane.normal.set(0, 0, 1), -planeZ)
  return ray.ray.intersectPlane(_plane, _hit.clone() as Vector3)
}

function palmOnPlane(
  points: Float32Array,
  camera: Camera,
  aspect: number,
  planeZ: number,
): Vector3 | null {
  const px = (points[LM.WRIST * 2]! + points[LM.MIDDLE_MCP * 2]!) / 2
  const py = (points[LM.WRIST * 2 + 1]! + points[LM.MIDDLE_MCP * 2 + 1]!) / 2
  return onPlane(px, py, camera, aspect, planeZ)
}

/**
 * How far the hand the game DRAWS is from the hand the camera saw.
 *
 * The one number behind "the hand feels a hundred milliseconds behind". A 30 Hz
 * capture is the ground truth; the model is fed a decimated version of it, at
 * the rate the tracker really achieves, and asked where the hand is at each
 * ground-truth instant. The answer is compared against the landmark that was
 * actually there, in image pixels.
 *
 * It measures the whole delivered path at once — the One Euro filter's lag, the
 * extrapolation, and the freeze between detections — which is the right unit,
 * because the player feels their sum and not any one of them.
 *
 * Only the wrist and the five fingertips: those are what the caliper, the grab
 * and the markers are all built from.
 */
export function deliveredError(
  capture: LandmarkCapture,
  opts: {
    feedEvery?: number
    tuning?: GrabLatchTuning
    tauMs?: number
    ease?: boolean
  } = {},
): { median: number; p90: number; max: number; n: number } {
  const feedEvery = opts.feedEvery ?? 3
  const aspect = capture.videoWidth / Math.max(capture.videoHeight, 1)
  const model = new HandInputModel(opts.tuning ?? GRAB_LATCH)
  model.aspect = aspect
  if (opts.tauMs !== undefined) model.extrapolationTauMs = opts.tauMs
  if (opts.ease !== undefined) model.extrapolationEase = opts.ease
  const points = [LM.WRIST, LM.THUMB_TIP, LM.INDEX_TIP, LM.MIDDLE_TIP, LM.RING_TIP, LM.PINKY_TIP]
  const errors: number[] = []

  let fedUpTo = -1
  for (let i = 0; i < capture.frames.length; i++) {
    const frame = capture.frames[i]!
    if (i % feedEvery === 0) {
      model.update(toHandFrames(frame), frame.t)
      fedUpTo = i
    }
    // Nothing to score before the first detection, and nothing to score on the
    // very frames that were fed — those are exact by construction and would
    // flatter every configuration equally.
    if (fedUpTo < 0 || i === fedUpTo) continue

    const truth = frame.hands[0]
    if (!truth) continue
    const got = model.sample(frame.t).hands.find((h) => h.handedness === truth.handedness)
    if (!got) continue

    for (const lm of points) {
      // Ground truth into stage space, the same mapping `Slot.ingest` uses.
      const tx = (1 - 2 * truth.landmarks[lm * 3]!) * aspect
      const ty = 1 - 2 * truth.landmarks[lm * 3 + 1]!
      const dx = got.points[lm * 2]! - tx
      const dy = got.points[lm * 2 + 1]! - ty
      // Stage y spans 2 units across the frame height, so a stage unit is
      // videoHeight/2 pixels; x carries the aspect factor and cancels.
      errors.push(Math.hypot(dx, dy) * (capture.videoHeight / 2))
    }
  }

  errors.sort((a, b) => a - b)
  const p = (q: number): number =>
    errors.length ? +errors[Math.min(errors.length - 1, Math.floor(errors.length * q))]!.toFixed(2) : 0
  return { median: p(0.5), p90: p(0.9), max: p(1), n: errors.length }
}

/**
 * Is there a hand on screen at all, when there is one in front of the camera?
 *
 * `deliveredError`'s sibling, and the half it does not measure: that one asks
 * how far the drawn fingertip is from the tracked one, which presupposes a hand
 * to draw. This asks whether one is delivered — every marker, every collider
 * and the whole drawn hand ride on it, so a frame with no hand is a frame in
 * which the toy visibly stops responding.
 *
 * Fed at a fixed INTERVAL rather than every Nth frame, because the quantity
 * that decides this is how long the model waits between detections against how
 * long it keeps a hand alive without one, and the live tracker's interval is
 * the number `docs/CAMERA-01.md` measured: median 46-77 ms, p90 259-486.
 *
 * `blank` is the count that matters — a real hand and nothing drawn. `ghost` is
 * its price, a drawn hand with none in front of the camera.
 *
 * **What "in front of the camera" means here, and it is the honest limit of this
 * fixture.** Ground truth is whatever MediaPipe returned when the capture was
 * taken, so by construction this cannot see the tracker MISSING a hand — a
 * frame the tracker lost scores as `empty`, and drawing a hand through it
 * scores as a `ghost` rather than as the save it is. `bridgeMs` is what makes
 * those frames legible: see {@link bridgeDropouts}.
 */
export function handPresence(
  capture: LandmarkCapture,
  opts: { intervalMs: number; lostFadeMs?: number; tuning?: GrabLatchTuning; bridgeMs?: number },
): { truth: number; blank: number; empty: number; ghost: number } {
  const model = new HandInputModel(opts.tuning ?? GRAB_LATCH)
  model.aspect = capture.videoWidth / Math.max(capture.videoHeight, 1)
  if (opts.lostFadeMs !== undefined) model.lostFadeMs = opts.lostFadeMs
  const present = bridgeDropouts(capture, opts.bridgeMs ?? 0)
  let nextFeed = capture.frames[0]?.t ?? 0
  let truth = 0
  let blank = 0
  let empty = 0
  let ghost = 0
  let fed = false
  for (let i = 0; i < capture.frames.length; i++) {
    const frame = capture.frames[i]!
    if (frame.t >= nextFeed) {
      // The MODEL is still fed exactly what the tracker gave it. Bridging is a
      // claim about the world, not a detection anybody may invent.
      model.update(toHandFrames(frame), frame.t)
      nextFeed = frame.t + opts.intervalMs
      fed = true
    }
    if (!fed) continue
    const drawn = model.sample(frame.t).hands.length > 0
    if (present[i]) {
      truth++
      if (!drawn) blank++
    } else {
      empty++
      if (drawn) ghost++
    }
  }
  return { truth, blank, empty, ghost }
}

/**
 * Which frames really had a hand in front of the camera, tracker misses
 * included.
 *
 * A capture's own `hands` is the tracker's OUTPUT, so it says nothing about the
 * frames the tracker lost — and those are precisely the frames a player sees
 * the drawn hand blink on. This bridges them with the one inference a capture
 * can support without a human labelling it: **a frame inside a short gap
 * bounded on BOTH sides by tracked hands had a hand in it.** Nobody removes a
 * hand and puts it back inside a fifth of a second while gesturing.
 *
 * `bridgeMs` is a property of the LABELLING and reaches no shipped code. Every
 * interior gap in `fixtures/hands-real.json` is at most 200 ms — 133, 67 in the
 * hold window, 133, 200, 133 in the flicker one, none at all in the squeeze —
 * so 250 sits clear of all of them rather than on a boundary, and the count it
 * produces is stable against the choice.
 *
 * Two things it deliberately cannot do, so nobody reads a zero as proof: a
 * dropout longer than `bridgeMs` stays invisible, and so does one at the start
 * or end of a window, where there is no hand on the far side to bound it. This
 * is a LOWER bound on missed hands.
 */
export function bridgeDropouts(capture: LandmarkCapture, bridgeMs: number): boolean[] {
  const frames = capture.frames
  const present = frames.map((f) => f.hands.length > 0)
  if (bridgeMs <= 0) return present
  let i = 0
  while (i < frames.length) {
    if (present[i]) {
      i++
      continue
    }
    const start = i
    while (i < frames.length && !present[i]) i++
    // Bounded on both sides, and short enough to be a miss rather than a pause.
    if (start > 0 && i < frames.length && frames[i]!.t - frames[start - 1]!.t <= bridgeMs) {
      for (let k = start; k < i; k++) present[k] = true
    }
  }
  return present
}

export function replayCapture(capture: LandmarkCapture, opts: ReplayOptions = {}): ReplayResult {
  const feedEvery = opts.feedEvery ?? 1
  const sampleHz = opts.sampleHz ?? 60
  const tuning = opts.tuning ?? GRAB_LATCH
  const aspect = opts.aspect ?? capture.videoWidth / Math.max(capture.videoHeight, 1)

  const lens = opts.lens ?? LENSES.narrow
  const { camera, target, objectZ } = augmentedRig(aspect, lens, opts.objectDistanceM)
  const model = new HandInputModel(tuning)
  model.aspect = aspect
  if (opts.tauMs !== undefined) model.extrapolationTauMs = opts.tauMs
  if (opts.lostFadeMs !== undefined) model.lostFadeMs = opts.lostFadeMs
  const mapper = new HandContactMapper()
  if (opts.caliperGraceMs !== undefined) mapper.graceMs = opts.caliperGraceMs
  if (opts.plateJaw !== undefined) mapper.plateJaw = opts.plateJaw
  if (opts.closureTauMs !== undefined) mapper.closureTauMs = opts.closureTauMs
  // Straight through, both of them: the mapper measures the frame's width on
  // the object's own plane, which is the quantity the fraction is OF, and it
  // is not the same as the lens's frame width once the size knob has moved the
  // object. Converting here would have silently answered a different question.
  if (opts.straddleTolFrame !== undefined) mapper.straddleTolFrame = opts.straddleTolFrame
  if (opts.straddleTolM !== undefined) mapper.straddleTolM = opts.straddleTolM

  const samples: GestureSample[] = []
  const sampleStep = 1000 / sampleHz
  let nextSample = capture.frames[0]?.t ?? 0
  let placed = false
  let openFor = 0
  let lastT = nextSample
  let fed = 0
  let fedWithHands = 0
  /** Projected wrist-to-middle-fingertip, metres, on open hands only. */
  const handLengths: number[] = []
  let squeezeFrames = 0

  for (let i = 0; i < capture.frames.length; i += feedEvery) {
    const frame = capture.frames[i]!
    model.update(toHandFrames(frame), frame.t)
    fed++
    if (frame.hands.length > 0) fedWithHands++

    /*
     * Sample forward from this detection to just before the NEXT one — which is
     * where the render loop reads, and IT USED TO READ THE OTHER WAY.
     *
     * This loop ran `nextSample <= frame.t` AFTER updating with `frame`, so
     * every sample was taken at a time at or before the model's own last
     * update. `sample()` clamps `age = max(0, nowMs - lastSeenMs)` to zero, so
     * the delivered hand was never extrapolated and `confidenceAt` never fell
     * below 1: the harness read the future and handed back a hand with no
     * delivery lag at all. Measured on the owner's own fixture at a 400 ms
     * feed against a 220 ms fade — a rate at which the live model drops the
     * hand for nearly half of every gap — all 1775 hand samples came out at
     * confidence exactly 1.
     *
     * So every caliper number this function has ever produced was taken on a
     * hand that had just been updated. `deliveredError` in this same file does
     * it correctly, and always did, which is what makes this a bug rather than
     * a convention: it feeds, then scores the frames AFTER the fed one and
     * skips the fed one explicitly.
     *
     * The horizon is the next detection's time, exclusive, so the sample that
     * lands exactly on a detection belongs to that detection.
     */
    const nextIdx = i + feedEvery
    const horizon =
      nextIdx < capture.frames.length
        ? capture.frames[nextIdx]!.t
        : capture.frames[capture.frames.length - 1]!.t + sampleStep
    for (; nextSample < horizon; nextSample += sampleStep) {
      const dt = nextSample - lastT
      lastT = nextSample
      const input = model.sample(nextSample)

      if (opts.summon && !placed) {
        const open = input.hands.find(
          (h) => h.confidence > 0.5 && handOpenness(h.world) > OPENNESS.SUMMON,
        )
        openFor = open ? openFor + dt : 0
        if (open && openFor >= 550) {
          const p = palmOnPlane(open.points, camera, aspect, objectZ)
          if (p) {
            target.position.copy(p)
            target.updateMatrixWorld(true)
            placed = true
            // The summon leaves the hand in a pose that is already a cocked
            // caliper, and the app throws that latch away for the same reason.
            mapper.reset()
          }
        }
      }

      if (opts.followHand && input.hands[0]) {
        const p = palmOnPlane(input.hands[0].points, camera, aspect, objectZ)
        if (p) {
          target.position.copy(p)
          target.updateMatrixWorld(true)
          placed = true
        }
      }
      if (opts.followGrip && input.hands[0]) {
        const thumb = input.hands[0].fingertips[0]
        const index = input.hands[0].fingertips[1]
        if (thumb && index) {
          const p = onPlane(
            (thumb.x + index.x) / 2,
            (thumb.y + index.y) / 2,
            camera,
            aspect,
            objectZ,
          )
          if (p) {
            target.position.copy(p)
            target.updateMatrixWorld(true)
            placed = true
          }
        }
      }
      const result = mapper.map(input, camera, target, aspect, nextSample)
      void result

      // The size ratio, on the hand the camera actually saw. Open hands only:
      // wrist-to-fingertip on a fist is a knuckle, not a hand length.
      for (const h of input.hands) {
        if (h.confidence <= 0.5 || handOpenness(h.world) < OPENNESS.SUMMON) continue
        const w = onPlane(h.points[LM.WRIST * 2]!, h.points[LM.WRIST * 2 + 1]!, camera, aspect, objectZ)
        const t = onPlane(
          h.points[LM.MIDDLE_TIP * 2]!,
          h.points[LM.MIDDLE_TIP * 2 + 1]!,
          camera,
          aspect,
          objectZ,
        )
        if (w && t) handLengths.push(w.distanceTo(t))
      }
      if (input.hands.some((h) => (mapper.caliper.get(h.index) ?? 'off') === 'squeeze')) {
        squeezeFrames++
      }

      samples.push({
        t: nextSample,
        trackerHz: 0,
        fallen: 0,
        hands: input.hands.map((h) => {
          return {
            index: h.index,
            handedness: h.handedness,
            openness: +h.openness.toFixed(4),
            pinch: +h.pinch.toFixed(4),
            press: +h.press.toFixed(4),
            grabbing: h.grabbing,
            fist: h.fist,
            caliper: mapper.caliper.get(h.index) ?? 'off',
            jumpPx: +(h.jump * capture.videoWidth).toFixed(1),
            confidence: +h.confidence.toFixed(3),
          }
        }),
      })
    }
  }

  handLengths.sort((a, b) => a - b)
  const handLenM = handLengths.length
    ? handLengths[Math.min(handLengths.length - 1, Math.floor(handLengths.length * 0.9))]!
    : 0

  return {
    samples,
    objectAt: { x: target.position.x, y: target.position.y, z: target.position.z },
    fed,
    fedWithHands,
    drops: { ...mapper.drops },
    reEarned: mapper.reEarned,
    gapAtDrop: mapper.gapAtDrop,
    gapsSeen: mapper.gapsSeen,
    sizeRatio: handLenM > 0 ? +(0.115 / handLenM).toFixed(3) : 0,
    handLengthMm: +(handLenM * 1000).toFixed(1),
    squeezeFrames,
    frames: samples.length,
  }
}
