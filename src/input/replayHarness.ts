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

/** 115 x 37 x 30 mm, the shipped stick, in front of one of those lenses. */
export function augmentedRig(
  aspect = 16 / 9,
  lens: { distance: number; hFov: number } = LENSES.narrow,
): {
  camera: Camera
  target: Object3D
  aspect: number
} {
  const camera = new PerspectiveCamera(30, aspect, 0.05, 5)
  camera.position.set(0, 0, lens.distance)
  camera.lookAt(0, 0, 0)
  const halfW = Math.tan(lens.hFov / 2) * lens.distance
  const halfH = halfW / Math.max(aspect, 0.001)
  camera.fov = 2 * Math.atan(halfH / lens.distance) * (180 / Math.PI)
  camera.updateProjectionMatrix()
  camera.updateMatrixWorld(true)

  const target = new Mesh(new BoxGeometry(0.115, 0.037, 0.03), new MeshBasicMaterial())
  target.updateMatrixWorld(true)
  return { camera, target, aspect }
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
  /** How far the delivered hand is carried past its last detection, ms. */
  tauMs?: number
  /** Which lens to measure through. Every screen-space number depends on it. */
  lens?: { distance: number; hFov: number }
  /** Straddle slack as a world length, metres. */
  straddleTolM?: number
  /**
   * Straddle slack as a FRACTION OF THE FRAME's width, which is the shape it
   * would take if the quantity it defends against is image-space noise. Takes
   * precedence over `straddleTolM`.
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
   */
  followHand?: boolean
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
}

const _ndc = new Vector2()
const _plane = new Plane(new Vector3(0, 0, 1), 0)
const _hit = new Vector3()

/** Stage-space palm point -> the z = 0 plane, exactly as `updateSummon` does. */
function palmOnPlane(
  points: Float32Array,
  camera: Camera,
  aspect: number,
): Vector3 | null {
  const px = (points[LM.WRIST * 2]! + points[LM.MIDDLE_MCP * 2]!) / 2
  const py = (points[LM.WRIST * 2 + 1]! + points[LM.MIDDLE_MCP * 2 + 1]!) / 2
  _ndc.set(px / Math.max(aspect, 0.001), py)
  const ray = new Raycaster()
  ray.setFromCamera(_ndc, camera)
  return ray.ray.intersectPlane(_plane, _hit.clone() as Vector3)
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

export function replayCapture(capture: LandmarkCapture, opts: ReplayOptions = {}): ReplayResult {
  const feedEvery = opts.feedEvery ?? 1
  const sampleHz = opts.sampleHz ?? 60
  const tuning = opts.tuning ?? GRAB_LATCH
  const aspect = opts.aspect ?? capture.videoWidth / Math.max(capture.videoHeight, 1)

  const lens = opts.lens ?? LENSES.narrow
  const frameWidthM = 2 * Math.tan(lens.hFov / 2) * lens.distance
  const { camera, target } = augmentedRig(aspect, lens)
  const model = new HandInputModel(tuning)
  model.aspect = aspect
  if (opts.tauMs !== undefined) model.extrapolationTauMs = opts.tauMs
  const mapper = new HandContactMapper()
  if (opts.caliperGraceMs !== undefined) mapper.graceMs = opts.caliperGraceMs
  if (opts.straddleTolFrame !== undefined) mapper.straddleTolM = opts.straddleTolFrame * frameWidthM
  else if (opts.straddleTolM !== undefined) mapper.straddleTolM = opts.straddleTolM

  const samples: GestureSample[] = []
  const sampleStep = 1000 / sampleHz
  let nextSample = capture.frames[0]?.t ?? 0
  let placed = false
  let openFor = 0
  let lastT = nextSample
  let fed = 0
  let fedWithHands = 0

  for (let i = 0; i < capture.frames.length; i += feedEvery) {
    const frame = capture.frames[i]!
    model.update(toHandFrames(frame), frame.t)
    fed++
    if (frame.hands.length > 0) fedWithHands++

    // Sample forward to this detection's time, the way the render loop reads
    // the model between updates.
    for (; nextSample <= frame.t; nextSample += sampleStep) {
      const dt = nextSample - lastT
      lastT = nextSample
      const input = model.sample(nextSample)

      if (opts.summon && !placed) {
        const open = input.hands.find(
          (h) => h.confidence > 0.5 && handOpenness(h.world) > OPENNESS.SUMMON,
        )
        openFor = open ? openFor + dt : 0
        if (open && openFor >= 550) {
          const p = palmOnPlane(open.points, camera, aspect)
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
        const p = palmOnPlane(input.hands[0].points, camera, aspect)
        if (p) {
          target.position.copy(p)
          target.updateMatrixWorld(true)
          placed = true
        }
      }
      const result = mapper.map(input, camera, target, aspect, nextSample)
      void result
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

  return {
    samples,
    objectAt: { x: target.position.x, y: target.position.y, z: target.position.z },
    fed,
    fedWithHands,
    drops: { ...mapper.drops },
    reEarned: mapper.reEarned,
    gapAtDrop: mapper.gapAtDrop,
    gapsSeen: mapper.gapsSeen,
  }
}
