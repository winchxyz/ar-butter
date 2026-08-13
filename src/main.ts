/**
 * ar-butter — real fracture.
 *
 * The coating is ~150 discrete plates of real geometry. Pressing deforms the
 * core; the rigid plates riding it move apart and tilt; bond strain crosses a
 * Weibull threshold; the crack floods across the bond graph in one frame; and
 * any group of plates cut free of the main body falls off.
 *
 * Nothing in the crack path is painted.
 */
import { Box3, Plane, Raycaster, Vector2, Vector3 } from 'three'
import { AsmrAudio } from './audio/engine'
import { BUTTER_PLASTIC, COATINGS, HARD_WAX, type CoatingMaterial } from './materials/presets'
import {
  ButterScene,
  distanceForPalm,
  distanceForSizeRatio,
  palmForDistance,
  sizeRatioAt,
  stickShareOfFrame,
} from './render3d/scene'
import { CoreLattice, FLOATING_CORE, PHYSICS_DT, type SphereContact } from './sim3d/core'
import { halfFrameAt, roomBoundM } from './core/roomBounds'
import { Debris } from './sim3d/debris'
import { lcg, randomSeed } from './sim3d/rng'
import { Shell } from './sim3d/shell'
import { ShellSim, type FractureEvent } from './sim3d/shellSim'
import { Recorder } from './capture/recorder'
import { Camera, CameraError } from './input/camera'
import { HandContactMapper, type CaliperState } from './input/handContacts'
import { CaptureRecorder, type LandmarkCapture } from './input/capture'
import { GestureTrace, summarise, type GestureSample } from './input/gestureTrace'
import { fistArm, handOpenness, OPENNESS } from './input/handPose'
import { estimateGrain, estimateRoomLight } from './input/roomLight'
import { LANDMARK_COUNT, LM } from './input/landmarks'
import { HandInputModel } from './input/handModel'
import { HandOverlay, SceneHands } from './input/handOverlay'
import { HandTracker, landmarkerPaths } from './input/handTracker'
import { benchInference, benchInterleaved, scanVideo } from './input/videoScan'
import type { InputFrame } from './core/types'
import { surfaceNormal } from './sim3d/chart'
import { DEFAULT_STICK, surfacePoint, trayYFor } from './sim3d/stickGeometry'

/** Shards per coating, from the reference plate size for each material. */
/*
 * Plate counts, and hard wax's is set by what comes OFF rather than by what the
 * network looks like standing still.
 *
 * Swept against the area of the largest piece a squeeze frees, at 150 / 90 / 60
 * / 40 plates: 224 -> 404 -> 381 -> 518 mm2. 90 nearly doubles a first break
 * against 150, to 404 mm2 with a median plate of 135, without going so coarse
 * that the crack network stops being a network.
 *
 * A companion claim from that same sweep — that the piece size in PLATES was
 * stubbornly 2 at every count — was WRONG, and the correction matters more than
 * the number did. The probe held a reference to the shell taken BEFORE
 * `setCoating` rebuilt it, so it was reading a stale simulation. Measured
 * properly, components of up to 29 plates form during a squeeze. Whatever keeps
 * them from coming off as one piece is in the detach conditions — cling, or the
 * gap test — not in the crack machinery's ability to enclose a region.
 */
const SHARD_COUNT: Record<string, number> = {
  hardwax: 90,
  chocolate: 90,
  sugarglass: 320,
  nailpolish: 260,
  softwax: 110,
}

const canvas = document.getElementById('scene') as HTMLCanvasElement
const curtain = document.getElementById('curtain') as HTMLDivElement
const messageEl = document.getElementById('message') as HTMLParagraphElement
const startMouseBtn = document.getElementById('start-mouse') as HTMLButtonElement
const startCameraBtn = document.getElementById('start-camera') as HTMLButtonElement
const hudEl = document.getElementById('hud') as HTMLDivElement
const cameraStatus = document.getElementById('camera-status') as HTMLDivElement
const cameraStatusText = document.getElementById('camera-status-text') as HTMLSpanElement
const stopCameraBtn = document.getElementById('stop-camera') as HTMLButtonElement

const shape = DEFAULT_STICK
let coating: CoatingMaterial = HARD_WAX

/**
 * The seed for this stick's crack pattern, and the whole of what makes one
 * shareable.
 *
 * `Shell` has always accepted an injectable generator and this file has always
 * passed nothing, so every stick was drawn from `Math.random` and no two
 * sessions could be compared. A player reporting "this one broke wrong" had
 * nothing to send; a bug could not be re-run.
 *
 * `?seed=12345` reproduces a stick exactly — plate layout AND the per-bond
 * Weibull draw that decides which of them let go first, since `Shell` takes
 * both from this one generator. `__butter.seed` reads it back, so a report can
 * be made from a session that did not start with a URL.
 *
 * Rebuilding (`R`, or `1`-`5`) advances to `seed + 1` rather than re-drawing at
 * random: the same key sequence from the same URL walks the same sticks. That
 * is what makes a report of "the third one" mean anything.
 */
const SEED_PARAM = new URLSearchParams(location.search).get('seed')
const baseSeed = SEED_PARAM !== null && /^\d+$/.test(SEED_PARAM) ? Number(SEED_PARAM) >>> 0 : randomSeed()
let seed = baseSeed
let shell = new Shell({
  shape,
  coating,
  shardCount: SHARD_COUNT[coating.id] ?? 150,
  random: lcg(seed),
})
let core = new CoreLattice(shape, BUTTER_PLASTIC, FLOATING_CORE)
const debris = new Debris()
void debris.init(trayYFor(shape)).catch((err) => {
  // Debris is an enhancement: without it, broken plates simply freeze where they
  // detached rather than tumbling. Everything else still works.
  console.warn('[debris] physics unavailable, pieces will not fall:', err)
})
// A SECOND generator off the same seed, not a shared one. The shell draws its
// layout once at construction; the debris draws a velocity every time something
// falls off. Sharing a stream would make the plate layout depend on how much
// wax the player had already knocked off, which is the opposite of a seed.
let sim = new ShellSim(shell, shape, coating, core, debris, lcg(seed ^ 0x5bf03635))
// Before the first frame, not after: the object must reach its gravity-loaded
// shape while the shell is still being baselined, or the startup sag shatters it.
sim.settle()

const audio = new AsmrAudio()
audio.setCoating(coating.audio)
let scene: ButterScene
try {
  scene = new ButterScene(canvas, shell, coating, shape)
} catch (err) {
  messageEl.textContent = `WebGL2 unavailable: ${String(err)}`
  startMouseBtn.disabled = true
  startCameraBtn.disabled = true
  throw err
}

function rebuild(next: CoatingMaterial): void {
  coating = next
  // Without this every coating sounds identical, which removes most of the
  // reason to have five of them.
  audio.setCoating(coating.audio)
  seed = (seed + 1) >>> 0
  shell = new Shell({
    shape,
    coating,
    shardCount: SHARD_COUNT[coating.id] ?? 150,
    random: lcg(seed),
  })
  core = new CoreLattice(shape, BUTTER_PLASTIC, FLOATING_CORE)
  debris.reset()
  sim = new ShellSim(shell, shape, coating, core, debris, lcg(seed ^ 0x5bf03635))
  sim.settle()
  // How big the player put it is a property of the SESSION, not of the object.
  // A new `ButterScene` starts at the default distance, so changing coating
  // with `1`-`5` would silently undo a size the player had chosen — the same
  // class of bug as the grips below, and found by looking for it once the grips
  // had shown that a rebuild forgets things the player cares about.
  const distance = scene.objectDistanceM
  scene.dispose()
  scene = new ButterScene(canvas, shell, coating, shape)
  scene.setAugmented(augmented)
  scene.setObjectDistance(distance)
  scene.turntable.rotation.x = spin
  // The mapper outlives the object it was measuring. A caliper still latched
  // onto the old stick would resume squeezing the new one without ever being
  // opened around it.
  handMapper.reset()
  // And so do the GRIPS, which is worse, because the record of them is here
  // rather than in the object. `core` is brand new and holds nothing, but
  // `handGrips` still said the hand was holding — so `updateHandGrab` took its
  // "already held" branch and called `moveGrip` on ids that no longer exist,
  // forever. Measured through `__butter.grabProbe`: after a rebuild a real fist
  // over the object produced 0 grips where the same frame produced 2 before it.
  // Pressing `R`, or changing coating with `1`-`5`, left the butter ungrabbable
  // until the player opened their hand and closed it again.
  handGrips.clear()
  handPlaneZ.clear()
}

// --- input -----------------------------------------------------------------

const handModel = new HandInputModel()
const handMapper = new HandContactMapper()
let camera: Camera | null = null
const cameraPanel = document.getElementById('camera-panel') as HTMLElement
const cameraHint = document.getElementById('camera-hint') as HTMLElement
const overlay = new HandOverlay(
  cameraPanel,
  document.getElementById('camera-video') as HTMLVideoElement,
  document.getElementById('camera-overlay') as HTMLCanvasElement,
  document.getElementById('camera-hint') as HTMLElement,
)
/**
 * The hands, drawn into the scene rather than into the corner.
 *
 * Separate from `overlay` because they answer different questions at different
 * sizes — "am I tracked" at 240 px against "where am I reaching" at full
 * viewport. See the class header.
 */
const sceneHands = new SceneHands(document.getElementById('hand-layer') as HTMLCanvasElement)
/** Last sampled input, kept so the overlay can draw it after the physics loop. */
let lastFrame: InputFrame | null = null
let tracker: HandTracker | null = null
/**
 * Whatever the tracker is currently looking at — the webcam, or a recording
 * under `__butter.replay`. Kept so the trace can turn normalized landmark steps
 * into the pixel figure `docs/CAMERA-01.md` quotes.
 */
let trackedVideo: HTMLVideoElement | null = null
/**
 * The gesture layer, made legible in the mode that actually ships.
 *
 * In the augmented room the skeleton overlay is `display:none` and the HUD
 * carried only `squash`, so nothing on screen said what openness the hand was
 * reading, whether the grab had latched, or what state the caliper was in — the
 * three things every hand complaint has been about. A player squeezing and
 * seeing nothing happen, and a session trying to work out why, were looking at
 * exactly the same picture.
 */
const trace = new GestureTrace()
const captureRecorder = new CaptureRecorder()
let captureUntilMs = 0
let scanProgress = { t: 0, end: 0, hands: 0 }
let mode: 'mouse' | 'camera' = 'mouse'
let tracking = false

const raycaster = new Raycaster()
const pointer = new Vector2()
let pointerInside = false
let pointerDown = false
let press = 0
let spin = 0
let grabbing = false
let muted = false
let handRotating = false
/**
 * Augmented: the butter lives in the player's own room, over the camera image.
 *
 * OFF by default since the genre changed, and it used to be the opposite. The
 * argument for on-by-default was that squishing something which appears to be
 * in front of you is a different act from steering an object in a box; the
 * owner's decision is that the product is the box — a studio table seen from
 * above, with the webcam a service inset in the corner and the player's hands
 * drawn into the scene. The camera filling the frame was a testing
 * arrangement.
 *
 * `A` still toggles into the room, and nothing about the room was removed: it
 * measures worse on the one gate that reads the shot (contact darkening 10
 * against the table's 62, because a room has no surface to receive a shadow)
 * and it is the mode every number in `docs/CAMERA-01.md` was taken in.
 */
let augmented = false
/** Has the butter been called into the room yet? */
let spawned = false
/** How long the summoning gesture has been held, ms. */
let openFor = 0
/** False while a hand is still holding the pose that summoned the butter. */
let armed = true

canvas.addEventListener('pointermove', (e) => {
  const rect = canvas.getBoundingClientRect()
  pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1
  pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1
  pointerInside = true
})
canvas.addEventListener('pointerleave', () => {
  pointerInside = false
  pointerDown = false
})
canvas.addEventListener('pointerdown', (e) => {
  // Left = grab and move. Right (or shift) = press into it.
  if (e.button === 0 && !e.shiftKey) grabbing = true
  else pointerDown = true
})
window.addEventListener('pointerup', () => {
  pointerDown = false
  grabbing = false
})
canvas.addEventListener('contextmenu', (e) => e.preventDefault())

window.addEventListener('keydown', (e) => {
  if (e.repeat) return
  const key = e.key.toLowerCase()
  if (key === 'r') {
    rebuild(coating)
  } else if (key === 'm') {
    muted = !muted
    audio.setMuted(muted)
  } else if (key === 'f' && tracker) {
    mode = mode === 'camera' ? 'mouse' : 'camera'
    // The drawn hand follows what is DRIVING the object, not whether the camera
    // is on: `F` leaves the stream running deliberately, and a hand painted
    // over the scene while the mouse has the object would be pointing at
    // nothing.
    sceneHands.setVisible(mode === 'camera')
  } else if (key === 'a' && mode === 'camera') {
    setAugmented(!augmented)
  } else if (key === 'v') {
    void toggleRecording()
  } else if (key === 's') {
    // Cycle how much of the shell clings instead of dropping. The coating's own
    // `adhesion` is the default; this overrides it so the same stick can be
    // played either way without a rebuild.
    stickIndex = (stickIndex + 1) % STICKINESS.length
    const s = STICKINESS[stickIndex]!
    sim.setStickiness(s < 0 ? coating.adhesion : s)
  } else if (key >= '1' && key <= '5') {
    const next = COATINGS[Number(key) - 1]
    if (next) rebuild(next)
  }
})

// --- loop ------------------------------------------------------------------

/**
 * Cling presets cycled by `S`: everything drops, most drops, half stays, the
 * shell only comes off when you pick at it. -1 means "whatever the coating's
 * own adhesion says", which is the default and differs per material.
 */
const STICKINESS = [-1, 0, 0.5, 0.85, 1] as const
let stickIndex = 0

let last = performance.now()
/** Unspent real time owed to the fixed-step physics. */
let accumulator = 0
/** ~4 frames of catch-up at 60 fps before we give up and let sim time slip. */
const MAX_CATCHUP_STEPS = 8
let fps = 0
let fpsAccum = 0
let fpsFrames = 0
let simMs = 0
let started = false

/** Fingertip radius, metres. Roughly a real fingertip against a 27 mm stick. */
const FINGER_RADIUS = 0.011
/** Maximum indentation at full press. */
const MAX_DEPTH = 0.006
/** How quickly a mouse press ramps in, seconds to 1/e. */
const PRESS_TAU = 0.037

/**
 * Turn the pointer into a sphere contact in LATTICE space.
 *
 * The ray hits the core mesh in world space, but the lattice lives in the
 * turntable's local frame, so the hit has to be brought back through the
 * turntable's rotation — otherwise pressing works only at spin = 0 and the
 * contact drifts off the object as it turns.
 */
/**
 * Left-drag GRABS the butter and moves it. Right-drag (or shift) presses into
 * it. Until now the only interaction in the whole build was a pointer-down
 * pushing a sphere in — there was no way to move the object at all.
 */
/**
 * Pinch to grab, with the hands.
 *
 * `HandInputModel` has computed `pinch` and a latched `grabbing` per hand since
 * it was written, with hysteresis so the grab does not flicker at the threshold,
 * and NOTHING consumed either — `updateMouseGrab` returned immediately in camera
 * mode, so `core.addGrip` was only ever reached from the mouse. The player could
 * poke the butter and nothing else: no lifting, no pulling, no carrying.
 *
 * Depth is the hard part and the answer is not to guess it. MediaPipe's z is
 * supervised on synthetic data and Google calls the output 2.5D, so a grab that
 * used it would lunge at the camera. Instead the grab commits on the plane the
 * object is already on and then tracks the hand ACROSS that plane, exactly as
 * the mouse grab does. You can move it around and lift it; you cannot pull it
 * toward you, which is the honest limit of one camera.
 */
const HAND_GRIP_BASE = 20
const handGrips = new Map<number, boolean>()
/** Two ids per hand, because a fist is a pair of grips. See `twistArms`. */
const gripIds = (handIndex: number): [number, number] => [
  HAND_GRIP_BASE + handIndex * 2,
  HAND_GRIP_BASE + handIndex * 2 + 1,
]

/**
 * A FIST IS NOT A POINT, and that is why the object could not be turned.
 *
 * `README.md` promises "a fist in each hand … turn them to twist it" and
 * `handContacts.ts` said twisting "works now … through the physics rather than
 * through this: a fist in each hand is two grips, and turning them turns the
 * object because the constraints carry it round". The first half is right and
 * the second half never followed from it. A grip is a POINT — `core.addGrip`
 * binds nodes at fixed offsets from one position and `moveGrip` translates
 * that position, so a grip carries no orientation whatsoever. Turn your wrist
 * about the stick's own long axis, which is what "turn them to twist it"
 * means, and the palm centre barely moves: the tracker sees it, the grip does
 * not, and nothing rotates. Two hands do not help, because two points that
 * both stay put are still two points that stay put.
 *
 * So a fist takes TWO grips, offset either side of the palm along the palm
 * normal. Rotating the wrist swings that pair around the palm centre — a
 * couple rather than a translation — and the shape matcher carries the body
 * round exactly as the old docblock claimed it would. The twist is still done
 * BY the physics; what was missing was something for the physics to hold.
 *
 * 13 mm each way, so both anchors sit inside a body 37 mm tall and 30 mm deep
 * whatever direction the palm faces, with a 22 mm bind radius so the two
 * twelve-node sets stay mostly distinct instead of fighting over one clump.
 *
 * The palm normal comes from the METRIC landmarks and is used as a raw
 * direction. Image space reaches world space through diag(-1,-1,-1) — x
 * mirrored for the preview, y flipped because image space counts down, z
 * flipped because MediaPipe counts depth away from the viewer and three.js
 * counts it toward. That is -I, which is central, so it preserves rotations
 * exactly and maps the pair {+n, -n} to itself. Nothing needs converting.
 */
const TWIST_ARM = 0.013
const TWIST_BIND_RADIUS = 0.022

/** Where a hand's two grip anchors sit, in world space. */
function twistArms(hand: InputFrame['hands'][number], centre: Vector3): [Vector3, Vector3] {
  const off = hand.fist ? fistArm(hand.world, TWIST_ARM) : null
  if (!off) return [centre.clone(), centre.clone()]
  _arm.set(off[0], off[1], off[2])
  return [centre.clone().add(_arm), centre.clone().sub(_arm)]
}

/** The point on screen this hand is holding by: the palm, or the pinch. */
function holdPoint(hand: InputFrame['hands'][number], out: Vector2): Vector2 | null {
  const thumb = hand.fingertips[0]
  const index = hand.fingertips[1]
  if (!thumb || !index) return null
  // Follow whichever point took hold, or the object jumps between the palm and
  // the pinch point the moment a fist relaxes into a pinch.
  const x = hand.fist
    ? (hand.points[LM.WRIST * 2]! + hand.points[LM.MIDDLE_MCP * 2]!) / 2
    : (thumb.x + index.x) / 2
  const y = hand.fist
    ? (hand.points[LM.WRIST * 2 + 1]! + hand.points[LM.MIDDLE_MCP * 2 + 1]!) / 2
    : (thumb.y + index.y) / 2
  return out.set(x / Math.max(scene.aspect, 0.001), y)
}

function updateHandGrab(frame: InputFrame): void {
  for (const hand of frame.hands) {
    const [idA, idB] = gripIds(hand.index)
    const held = handGrips.get(idA) === true
    // Both halves of this are latched inside HandInputModel now. It used to be
    // `hand.grabbing || handOpenness(hand.world) < FIST_OPENNESS` — a latched
    // pinch OR'd with a bare threshold on an unfiltered signal, so the fist,
    // which is the half the owner uses, set the flicker rate of the pair.
    const wants = hand.grabbing

    if (wants && !held) {
      if (!holdPoint(hand, _pinchNdc)) continue
      raycaster.setFromCamera(_pinchNdc, scene.camera)
      const hit = raycaster.intersectObject(scene.pickProxy, false)[0]
      if (!hit) continue
      // RELATIVE to the object's own plane, not an absolute world z. The size
      // knob moves the whole turntable along the view axis, and a grip tracking
      // an absolute plane would be left behind the moment the object was put
      // nearer — still projecting the hand onto where the butter used to be.
      handPlaneZ.set(idA, hit.point.z - scene.turntable.position.z)
      // Bigger radius and more authority than a fingertip press: this is a whole
      // hand closing on it, not one finger. A fist takes more still, because it
      // is more of the hand and the player means it.
      const [a, b] = twistArms(hand, hit.point)
      const la = scene.turntable.worldToLocal(a)
      const lb = scene.turntable.worldToLocal(b)
      const radius = hand.fist ? TWIST_BIND_RADIUS : 0.03
      const force = hand.fist ? 20 : 14
      const gotA = core.addGrip(idA, la.x, la.y, la.z, radius, force)
      // The second arm is a bonus, not a requirement: a hand at the very end of
      // the stick can have one anchor in thin air, and one grip that holds is
      // strictly better than none.
      if (hand.fist && gotA) core.addGrip(idB, lb.x, lb.y, lb.z, radius, force)
      if (gotA) handGrips.set(idA, true)
      continue
    }

    if (held) {
      if (!wants || hand.confidence <= 0) {
        core.releaseGrip(idA)
        core.releaseGrip(idB)
        handGrips.set(idA, false)
        continue
      }
      if (!holdPoint(hand, _pinchNdc)) continue
      raycaster.setFromCamera(_pinchNdc, scene.camera)
      _plane.set(_planeNormal, -((handPlaneZ.get(idA) ?? 0) + scene.turntable.position.z))
      if (raycaster.ray.intersectPlane(_plane, _hitPoint)) {
        const [a, b] = twistArms(hand, _hitPoint)
        const la = scene.turntable.worldToLocal(a)
        const lb = scene.turntable.worldToLocal(b)
        core.moveGrip(idA, la.x, la.y, la.z)
        core.moveGrip(idB, lb.x, lb.y, lb.z)
      }
    }
  }

  // A hand that vanished entirely never reaches the loop above, so its grip
  // would be held forever. Tracking loss must drop the object, not freeze it.
  for (const [id, active] of handGrips) {
    if (!active) continue
    if (!frame.hands.some((h) => gripIds(h.index)[0] === id)) {
      core.releaseGrip(id)
      core.releaseGrip(id + 1)
      handGrips.set(id, false)
    }
  }
}

const _arm = new Vector3()

const _pinchNdc = new Vector2()
const _plane = new Plane()
const _planeNormal = new Vector3(0, 0, 1)
const _hitPoint = new Vector3()
const handPlaneZ = new Map<number, number>()

function updateMouseGrab(): void {
  if (mode === 'camera') return

  if (grabbing && !mouseGripActive) {
    raycaster.setFromCamera(pointer, scene.camera)
    const hit = raycaster.intersectObject(scene.pickProxy, false)[0]
    if (hit) {
      const local = scene.turntable.worldToLocal(hit.point.clone())
      // Relative to the object's plane, as the hand grab's is. See `handPlaneZ`.
      grabPlaneZ = hit.point.z - scene.turntable.position.z
      if (core.addGrip(MOUSE_GRIP, local.x, local.y, local.z, 0.022, 12)) {
        mouseGripActive = true
      }
    }
  }

  if (mouseGripActive) {
    if (!grabbing) {
      core.releaseGrip(MOUSE_GRIP)
      mouseGripActive = false
      return
    }
    // Track the pointer on the plane the grab started on. Depth from a mouse is
    // unknowable, and guessing it makes the object lunge at the camera.
    raycaster.setFromCamera(pointer, scene.camera)
    const dir = raycaster.ray.direction
    const origin = raycaster.ray.origin
    const t = (grabPlaneZ + scene.turntable.position.z - origin.z) / (dir.z || 1e-6)
    _hit.copy(origin).addScaledVector(dir, t)
    const local = scene.turntable.worldToLocal(_hit)
    core.moveGrip(MOUSE_GRIP, local.x, local.y, local.z)
  }
}

const MOUSE_GRIP = 1
const _hit = new Vector3()
let mouseGripActive = false
let grabPlaneZ = 0

/**
 * Call the butter into the room with an open palm.
 *
 * The gesture has to be one the hand does not make by accident while doing
 * everything else the toy asks of it — pressing, pinching, pulling apart — and a
 * flat open palm is the only pose in that set that is unambiguously NOT any of
 * them. It is also the natural thing to do when you are about to be handed
 * something.
 *
 * `handOpenness` is a ratio of two distances within the same hand, so it does
 * not care how far away the hand is or how big it is: measured on the shipped
 * tracker, a flat palm sits near 2.4, a relaxed hand near 1.9, a fist near 1.2.
 * The 0.55 s dwell is what stops a hand PASSING THROUGH open on its way from a
 * pinch to a fist from summoning anything.
 */
const SUMMON_OPENNESS = OPENNESS.SUMMON
const SUMMON_DWELL_MS = 550

/**
 * The summoning palm's own size, as a fraction of the frame's height.
 *
 * Wrist to middle knuckle, the same pair `handOpenness` divides by and the
 * steadiest two landmarks on a hand — a rigid bone span, so closing the fingers
 * does not change it. Stage coordinates carry the aspect on x and not on y, so
 * halving the stage length gives a fraction of frame HEIGHT directly and the
 * number is free of the window's shape.
 */
function palmFractionOf(hand: InputFrame['hands'][number]): number {
  const dx = hand.points[LM.WRIST * 2]! - hand.points[LM.MIDDLE_MCP * 2]!
  const dy = hand.points[LM.WRIST * 2 + 1]! - hand.points[LM.MIDDLE_MCP * 2 + 1]!
  return Math.hypot(dx, dy) / 2
}

/** Mean palm size over the dwell, so the size is not read off one inference. */
let summonPalmSum = 0
let summonPalmN = 0

/**
 * Is this palm reaching into empty air, rather than working the butter?
 *
 * The guard that lets the summon be repeated. Before the size knob the gesture
 * only ever ran with nothing on screen, so it needed no guard at all; now it is
 * also how the player says how big they want it, and it has to be available
 * while the butter is out without firing during play.
 *
 * Three conditions, each excluding a named verb rather than being a general
 * tightening, and the tally that says which one earns its place. Replaying the
 * owner's own landmarks with the object held in the hand — the only fair
 * placement for this question, since a parked object cannot be "on" anything —
 * and counting the stretches that would have fired the gesture:
 *
 * | guard                        | hold | squeeze | flicker |
 * |------------------------------|------|---------|---------|
 * | the pose and the dwell alone | 1    | 12      | 1       |
 * | + exactly one hand           | 0    | 8       | 1       |
 * | + not working the object     | 0    | **0**   | **0**   |
 *
 * ONE HAND excludes the roll and the tear outright, both of which need two, and
 * the roll is the dangerous one: it holds two open palms either side of the
 * object for as long as it takes, which is exactly the summon pose held for
 * exactly the summon dwell.
 *
 * NOT WORKING THE OBJECT excludes the caliper, and it is the one that does the
 * work — 8 to 0 on its own. The caliper's whole `ready` state is an open hand
 * straddling the butter emitting no contacts at all, so a squeeze in progress
 * looks identical to a summon unless you ask the caliper. Its own state is the
 * exact answer, and it is read one substep late because `map` has not run yet
 * this frame; a gesture with a 550 ms dwell does not care about 8 ms.
 *
 * NOT UNDER THE PALM catches what the caliper cannot: a hand resting flat on
 * the butter never opens a caliper, and it is not asking for anything either.
 * Zero cost on the tally above — it is the belt to the caliper's braces.
 */
function palmAsksForIt(frame: InputFrame, hand: InputFrame['hands'][number]): boolean {
  if (frame.hands.filter((h) => h.confidence > 0.5).length !== 1) return false
  if (frame.hands.some((h) => (handMapper.caliper.get(h.index) ?? 'off') !== 'off')) return false
  for (const active of handGrips.values()) if (active) return false
  const px = (hand.points[LM.WRIST * 2]! + hand.points[LM.MIDDLE_MCP * 2]!) / 2
  const py = (hand.points[LM.WRIST * 2 + 1]! + hand.points[LM.MIDDLE_MCP * 2 + 1]!) / 2
  _summonNdc.set(px / Math.max(scene.aspect, 0.001), py)
  raycaster.setFromCamera(_summonNdc, scene.camera)
  return raycaster.intersectObject(scene.pickProxy, false).length === 0
}

/**
 * Call the butter in, AND set how big it is.
 *
 * "Регулировать рукой", answered with the gesture that already exists rather
 * than a new one. The object arrives at the palm that called it — including how
 * far away that palm is, which it never did before: it used to land on the plane
 * the lens is quoted at whatever the hand was doing, so a player summoning with
 * their hand held up close got a butter aligned with their palm on screen and
 * sitting at 0.6 m behind it. Now the two agree.
 *
 * The size follows from that and needs no second mechanic. At the instant of
 * arrival the ratio is 0.605 by construction — the butter is exactly hand-sized,
 * because it is IN the hand. What makes it big is withdrawing the hand
 * afterwards: the object keeps its distance and the hand goes back to a
 * comfortable one, so summon with your palm close to the lens and the butter
 * stays close and large. That withdrawal is the latch, and it is why this works
 * where following the hand continuously cannot — see the refutation recorded
 * below.
 *
 * WHY NOT FOLLOW THE HAND THAT IS HOLDING IT, which is the obvious answer and
 * was built first. Carrying the object with a fist and letting its distance
 * track the fist's apparent size is physically the most honest version of
 * "поставить масло дальше или ближе", it needs no new pose, and it is REFUTED
 * on the owner's own landmarks. Over the five fist episodes in
 * `fixtures/hands-real.json` the size does not wander, it RATCHETS: every
 * episode ends further away than it started (0.6 m -> 0.65, 0.69, 0.69, 0.87,
 * 0.90 with a 300 ms filter, hitting the far clamp twice), because a fist is
 * taken while the hand is reaching in and released after it has withdrawn, so
 * the palm is systematically larger at the start of a hold than at the end. A
 * deadband cannot fix a systematic bias, only slow it. An instant, chosen by the
 * player, has no bias to fix.
 */
function updateSummon(frame: InputFrame): boolean {
  const hand = frame.hands.find((h) => h.confidence > 0.5 && handOpenness(h.world) > SUMMON_OPENNESS)
  if (!hand || (spawned && !palmAsksForIt(frame, hand))) {
    openFor = 0
    summonPalmSum = 0
    summonPalmN = 0
    return false
  }
  openFor += PHYSICS_DT * 1000
  summonPalmSum += palmFractionOf(hand)
  summonPalmN++
  if (openFor < SUMMON_DWELL_MS) return false

  // HOW FAR, before where: the palm point is raycast onto the object's own
  // plane, so the plane has to be moved first or the object lands where the old
  // distance put it and then jumps.
  scene.setObjectDistance(distanceForPalm(summonPalmSum / Math.max(summonPalmN, 1)))
  applyRoomBounds()

  // In the palm, not at a fingertip: the middle knuckle is the steadiest point
  // on an open hand and it is where you would expect something to be put.
  const px = (hand.points[LM.WRIST * 2]! + hand.points[LM.MIDDLE_MCP * 2]!) / 2
  const py = (hand.points[LM.WRIST * 2 + 1]! + hand.points[LM.MIDDLE_MCP * 2 + 1]!) / 2
  _summonNdc.set(px / Math.max(scene.aspect, 0.001), py)
  raycaster.setFromCamera(_summonNdc, scene.camera)
  _plane.set(_planeNormal, -scene.turntable.position.z)
  if (!raycaster.ray.intersectPlane(_plane, _hitPoint)) return false

  const local = scene.turntable.worldToLocal(_hitPoint.clone())
  core.moveTo(local.x, local.y, local.z)
  core.stop()
  // The shell rides the lattice, so it arrives too — but its zero-strain
  // reference was captured somewhere else and a teleport is not a strain.
  sim.rebaseline()
  spawned = true
  openFor = 0
  summonPalmSum = 0
  summonPalmN = 0
  // The gesture leaves the hand in a pose that is already a cocked caliper: an
  // open palm straddles the stick by definition, which is exactly what arms a
  // squeeze. Let it stand and the butter is crushed the instant it arrives, by
  // a hand doing nothing more deliberate than relaxing. So the caliper has to
  // be earned again, and it cannot be earned until the hand stops being open —
  // which is a thing hands do on their own within a moment of being asked to
  // hold still.
  handMapper.reset()
  armed = false
  setSceneVisible(true)
  return true
}

/**
 * Put the room's walls beyond the picture, from the lens the camera is actually
 * wearing.
 *
 * This was `setBounds(-Infinity, 0.32, 0.32)`, and 320 mm was chosen against a
 * 414 mm frame, where it sat at 155 % of the half-width — comfortably outside,
 * which is why an earlier look at a wider lens was rejected on the grounds that
 * the wall was off-screen. At the 817 mm frame measured from the owner's own
 * recordings the same 320 mm is 78 % of the half-width: a wall standing INSIDE
 * the shot, which is the report "в кадре оно постоянно к чему-то привязано"
 * waiting to become true.
 *
 * Read off `scene.camera` rather than off a copy of the lens constants, so it
 * follows any change to them without a second source of truth. `lastBoundAspect`
 * is only there to keep this off the per-frame path — the arithmetic is cheap
 * but `setBounds` is not the sort of thing to call sixty times a second.
 */
let lastBoundAspect = 0

function applyRoomBounds(): void {
  const cam = scene.camera
  // ROOM ONLY, and the line below is why rather than a preference. The camera
  // sits on the z axis looking down it, so the gap between its own z and the
  // turntable's IS the distance to the object's plane. That stopped being true
  // in the studio when the eye went up to 45 degrees: there `position.z` is
  // 0.171 where the distance is 0.242, and a wall derived from it would stand
  // 29 % too close. The studio has its own fixed walls in `setAugmented`.
  //
  // It used to be
  // `cam.position.z` alone, which was the same number while the object could
  // only ever be at z = 0; with a size knob that moves it, a wall derived from
  // the lens's own distance would stand at the wrong width the moment the player
  // brought the butter closer — 409 mm of half-frame around an object whose
  // picture is only 165 mm wide.
  const frame = halfFrameAt(cam.fov, cam.aspect, cam.position.z - scene.turntable.position.z)
  const bound = roomBoundM(frame, shape.length)
  core.setBounds(-Infinity, bound, bound)
  lastBoundAspect = cam.aspect
}

function setAugmented(on: boolean): void {
  augmented = on
  scene.setAugmented(on)
  cameraPanel.classList.toggle('ar', on)
  // Nothing to say about the hand here any more, and that is the point: the
  // solid hand is drawn by `sceneHands` over the whole viewport in BOTH modes,
  // so switching rooms cannot take the aiming aid away. It used to be a
  // property of the room.
  // No floor and much wider walls: the room is the player's, and the visible
  // frame is 817 mm across rather than the table's 330 mm. Both of those used
  // to be different numbers here — 577 and 165 — and both were stale; the room
  // was re-measured off the recordings and the table now reads the same lens
  // at a nearer plane.
  if (!on) {
    scene.setGrain(0)
    prevRoomPixels = null
    roomGrain = 0
  }
  if (on) applyRoomBounds()
  else core.setBounds(trayYFor(shape), 0.14, 0.05)
  // Hanging in the air, not coasting through it. Nothing in the player's room
  // stops a released piece except this.
  core.rigidDrag = on ? 6 : 1.6
  // Cracked wax has nowhere to land in a room that is not a studio: it falls
  // away out of the bottom of the picture, which is what it would really do.
  debris.setGrounded(!on, on ? 0.4 : undefined, on ? 0.35 : undefined)
  if (on) {
    // Called in by gesture, not present from the start. A stick of butter
    // already hanging in the room before the player has done anything reads as
    // a bug in the compositing rather than as an invitation.
    spawned = false
    openFor = 0
    armed = true
    setSceneVisible(false)
  } else {
    spawned = true
    setSceneVisible(true)
    core.moveTo(0, 0, 0)
    sim.rebaseline()
  }
}

/**
 * Sample the room's light off the camera frame.
 *
 * A 32x18 downsample is plenty — this is estimating one gain and one bearing,
 * not reading the picture — and it runs a few times a second rather than every
 * frame, because a lighting rig that chases per-frame sensor noise flickers.
 * Smoothed on top of that, hard: rooms change slowly and hands crossing the
 * lens must not swing the key light.
 */
const ROOM_SAMPLE_MS = 180
const ROOM_BLEND = 0.12
let roomCanvas: HTMLCanvasElement | null = null
let roomCtx: CanvasRenderingContext2D | null = null
let roomSampledAt = 0
let prevRoomPixels: Uint8ClampedArray | null = null
let roomGrain = 0
/**
 * Measured sensor noise to rendered grain. The 32x18 downsample averages about
 * 20x20 source pixels per sample, which suppresses the noise by roughly the
 * square root of that — so the figure coming back is a small fraction of what a
 * viewer sees at full resolution, and this puts it back.
 */
const GRAIN_GAIN = 14
const roomLight = { r: 0.5, g: 0.5, b: 0.5, luma: 0.45, dx: 0, dy: 0 }

/**
 * Named rooms to measure the object's colour in. DEV, for `__butter.colour`.
 *
 * The fields are exactly what `estimateRoomLight` returns off a frame: mean
 * channels and mean luma, both 0-1, plus the brightness gradient. `luma` is Rec.
 * 709 of the means, so each row is internally consistent rather than three
 * numbers and a fourth guess.
 *
 * `dark-warm` is the owner's kitchen as the recordings show it — dim and
 * tungsten — and it is the room every colour figure in this task is quoted in.
 * The other three exist so "and it does not go somewhere else in a different
 * room" is a measurement rather than a hope.
 */
const ROOMS = {
  'dark-warm': { r: 0.42, g: 0.33, b: 0.24, luma: 0.343, dx: 0.2, dy: 0.1 },
  'very-dark': { r: 0.16, g: 0.12, b: 0.09, luma: 0.126, dx: 0, dy: 0.1 },
  neutral: { r: 0.5, g: 0.5, b: 0.5, luma: 0.5, dx: 0, dy: 0 },
  'bright-cool': { r: 0.62, g: 0.66, b: 0.74, luma: 0.657, dx: -0.3, dy: 0.2 },
} as const

function sampleRoomLight(now: number): void {
  if (!augmented || !camera) return
  const video = camera.video
  if (video.readyState < 2 || !video.videoWidth) return
  if (now - roomSampledAt < ROOM_SAMPLE_MS) return
  roomSampledAt = now

  if (!roomCanvas) {
    roomCanvas = document.createElement('canvas')
    roomCanvas.width = 32
    roomCanvas.height = 18
    roomCtx = roomCanvas.getContext('2d', { willReadFrequently: true })
  }
  if (!roomCtx) return
  roomCtx.drawImage(video, 0, 0, roomCanvas.width, roomCanvas.height)
  const px = roomCtx.getImageData(0, 0, roomCanvas.width, roomCanvas.height)
  const next = estimateRoomLight(px.data, roomCanvas.width, roomCanvas.height, true)

  // Grain, from how much the picture changes between samples with nothing
  // moving. GRAIN_GAIN turns "how noisy the sensor is" into "how much to mix
  // into the object": the downsample averages 20x20 source pixels per sample, so
  // the measured figure is far below the per-pixel noise the eye actually sees.
  const grain = estimateGrain(prevRoomPixels, px.data, roomCanvas.width, roomCanvas.height)
  prevRoomPixels = new Uint8ClampedArray(px.data)
  roomGrain += (Math.min(0.25, grain * GRAIN_GAIN) - roomGrain) * ROOM_BLEND
  scene.setGrain(roomGrain)

  roomLight.r += (next.r - roomLight.r) * ROOM_BLEND
  roomLight.g += (next.g - roomLight.g) * ROOM_BLEND
  roomLight.b += (next.b - roomLight.b) * ROOM_BLEND
  roomLight.luma += (next.luma - roomLight.luma) * ROOM_BLEND
  roomLight.dx += (next.dx - roomLight.dx) * ROOM_BLEND
  roomLight.dy += (next.dy - roomLight.dy) * ROOM_BLEND
  scene.matchRoomLight(
    roomLight.r,
    roomLight.g,
    roomLight.b,
    roomLight.luma,
    roomLight.dx,
    roomLight.dy,
  )
}

/**
 * How far the object may drift before an open palm summons it back, metres.
 *
 * Derived from the lens for the same reason the walls are, and found while
 * fixing them. It was 0.16 beside a comment reading "comfortably outside the
 * frame's 414 mm width" — but 414 mm is the frame's FULL width, and the test is
 * against the centroid's distance from the middle, so the number to beat was
 * the HALF-width of 207 mm. At 160 mm the recall was already firing on an object
 * sitting at 77 % of the way to the edge and plainly still in shot.
 *
 * At the 817 mm frame it is 39 %, which means an open palm anywhere near a
 * butter the player had deliberately moved aside would teleport it back to the
 * middle — the leash reading of "в кадре оно постоянно к чему-то привязано"
 * rather than the wall reading.
 *
 * So: recall when the centroid has reached the frame edge, i.e. when the object
 * is half out of the picture. That is the weakest claim that still means "gone",
 * and it is the direction that errs safely — a rescue that fires too rarely
 * leaves an object you can still see and still reach, while one that fires too
 * often takes the object out of your hands.
 */
function recallDistanceM(): number {
  const cam = scene.camera
  // The object's own plane, not the lens's — same reason as `applyRoomBounds`.
  const frame = halfFrameAt(cam.fov, cam.aspect, cam.position.z - scene.turntable.position.z)
  return Math.max(frame.halfW, frame.halfH)
}

function recallCheck(now: number): boolean {
  if (!augmented || !spawned || !lastFrame) return false
  const c = core.centroid(_recallCentre)
  const away = Math.hypot(c.x, c.y, c.z) > recallDistanceM()
  if (!away) {
    recallFor = 0
    return false
  }
  const open = lastFrame.hands.some(
    (h) => h.confidence > 0.5 && handOpenness(h.world) > SUMMON_OPENNESS,
  )
  if (!open) {
    recallFor = 0
    return false
  }
  recallFor += PHYSICS_DT * 1000
  cameraHint.textContent = `bringing it back… ${'▮'.repeat(
    Math.round((recallFor / SUMMON_DWELL_MS) * 8),
  )}`
  if (recallFor < SUMMON_DWELL_MS) return true
  recallFor = 0
  core.moveTo(0, 0, 0)
  core.stop()
  sim.rebaseline()
  handMapper.reset()
  void now
  return true
}

const _recallCentre = new Vector3()
let recallFor = 0

/**
 * Record the thing, with its sound, as one file.
 *
 * The premise is a clip somebody sends to somebody else and there was no capture
 * in any shipping path at all — the only one that existed POSTed to a Vite dev
 * middleware that does not exist in a build. A screen recorder is not a
 * substitute, because the audio is synthesised and it captures none of it unless
 * the user knows to turn on tab audio.
 */
const recorder = new Recorder()

async function toggleRecording(): Promise<void> {
  if (recorder.recording) {
    const blob = await recorder.stop()
    if (!blob) {
      recordHint.textContent = 'nothing recorded'
      return
    }
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `ar-butter.${blob.type.includes('mp4') ? 'mp4' : 'webm'}`
    a.click()
    // Revoked on the next tick rather than immediately: Safari has not started
    // reading the blob when click() returns.
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
    recordHint.textContent = ''
    return
  }
  const track = audio.captureStream()
  const ok = recorder.start({
    canvas,
    video: mode === 'camera' && camera ? camera.video : null,
    mirrored: mode === 'camera',
    audio: track,
  })
  // A silent clip is worth saying out loud. The audio context only runs after a
  // user gesture, so starting a recording before anything has been touched
  // records the picture and none of the sound — which is most of the point.
  recordHint.textContent = !ok
    ? 'recording unavailable in this browser'
    : track
      ? '● REC'
      : '● REC (no sound — press M or touch it first)'
}

const recordHint = document.getElementById('record-hint') as HTMLElement

/**
 * Every detection goes to the input model, and to the capture recorder while one
 * is armed. Recording HERE rather than in the render loop keeps the tracker's
 * own update times — the gaps are the measurement.
 */
function onDetection(hands: Parameters<NonNullable<HandTracker['onResult']>>[0]): void {
  const now = performance.now()
  handModel.update(hands, now)
  if (captureUntilMs > 0) {
    captureRecorder.note(hands, now)
    if (now >= captureUntilMs) captureUntilMs = 0
  }
}

function setSceneVisible(on: boolean): void {
  // One call, because the object is more than two meshes now — the break lid
  // was left behind by the two-line version and hung in the room on its own.
  scene.setObjectVisible(on)
}

const _summonNdc = new Vector2()

function currentContacts(): SphereContact[] {
  if (mode === 'camera') {
    // Nothing to touch until it has been called in. Contacts are skipped rather
    // than merely hidden: an invisible object that still dents is worse than no
    // object, and the pick proxy would happily answer raycasts.
    if (augmented && !spawned) {
      handModel.aspect = scene.aspect
      const frame = handModel.sample(performance.now())
      tracking = frame.tracking
      lastFrame = frame
      updateSummon(frame)
      return []
    }
    if (!armed) {
      handModel.aspect = scene.aspect
      const frame = handModel.sample(performance.now())
      tracking = frame.tracking
      lastFrame = frame
      if (!frame.hands.some((h) => handOpenness(h.world) > SUMMON_OPENNESS)) {
        armed = true
        handMapper.reset()
      }
      return []
    }
    // RECALL. The same open palm brings it back, because a floating object that
    // has been shoved out of reach is otherwise gone for good: there is no
    // gravity to return it and nothing to catch it. Reported from a real
    // session — "если масло улетает слишком близко, то нельзя его вернуть".
    // Only when it is actually away, so an open hand near the butter does not
    // yank it about while the player is working.
    if (recallCheck(performance.now())) return []
    // MUST be kept in sync with the viewport. The input model multiplies
    // landmark x by this to reach stage space, and the mapper divides by it
    // again to get back to NDC; if it is left at its default of 1 while the
    // viewport is 16:9, every contact is squeezed 1.78x toward the centre of
    // the screen and the dent lands nowhere near the finger.
    handModel.aspect = scene.aspect
    const nowMs = performance.now()
    const frame = handModel.sample(nowMs)
    tracking = frame.tracking
    lastFrame = frame
    // THE SAME GESTURE, WITH THE BUTTER ALREADY OUT — which is how the size is
    // adjusted rather than only chosen once. It sits after the recall so the two
    // do not race for the same open palm: an object that has left the picture is
    // the recall's, and one still in it is this. `palmAsksForIt` is what keeps
    // it off the roll and the caliper; see there for what each half excludes.
    // The frame is spent when it fires, exactly as the first summon spends one:
    // the object has just teleported and nothing should be touching it yet.
    if (updateSummon(frame)) return []
    updateHandGrab(frame)
    const result = handMapper.map(frame, scene.camera, scene.pickProxy, scene.aspect, nowMs)
    // Two-handed twist is retired along with the turntable: orientation now
    // comes from the body's own shape-matched rotation, so turning it means
    // gripping it with two hands and turning, which M6 wires up properly.
    handRotating = result.rotating
    return result.contacts
  }

  const target = pointerDown && pointerInside ? 1 : 0
  // Rate, not per-call fraction. This function runs once per SUBSTEP, not once
  // per frame, so a flat 0.2 made a tap ramp two to four times faster on a slow
  // machine than a fast one — in a build whose entire fixed-timestep design
  // exists so behaviour stops being a function of frame rate. PRESS_TAU is the
  // time constant it was always meant to be: 0.2 per step at 120 Hz is about
  // 37 ms, so that is what it stays.
  press += (target - press) * (1 - Math.exp(-PHYSICS_DT / PRESS_TAU))
  if (press < 0.02 || !pointerInside) return []

  raycaster.setFromCamera(pointer, scene.camera)
  const hit = raycaster.intersectObject(scene.core, false)[0]
  if (!hit) return []

  const local = scene.turntable.worldToLocal(hit.point.clone())
  // Outward direction on the stick: its axis is x, so the surface normal is the
  // radial component. Using the mesh normal would also work but goes stale as
  // soon as the core deforms.
  _dir.set(0, local.y, local.z)
  if (_dir.lengthSq() < 1e-12) _dir.set(0, 1, 0)
  _dir.normalize()

  // Place the sphere so it penetrates by `depth`.
  const depth = MAX_DEPTH * press
  return [
    {
      x: local.x + _dir.x * (FINGER_RADIUS - depth),
      y: local.y + _dir.y * (FINGER_RADIUS - depth),
      z: local.z + _dir.z * (FINGER_RADIUS - depth),
      radius: FINGER_RADIUS,
      strength: 1,
    },
  ]
}

const _dir = new Vector3()

/**
 * Run every contact past the loose wax, so the same gesture that presses the
 * shell also picks at cracked plates and shoves fallen ones about.
 *
 * The contact's own velocity is what distinguishes a press from a pick, so it is
 * tracked here rather than inside the sim: `currentContacts` rebuilds the array
 * every substep and the spheres carry no identity between frames, so nearest-
 * neighbour matching against last frame's positions is the honest way to get a
 * velocity out of them. Good enough — a fingertip does not teleport between two
 * spheres 8 ms apart.
 */
const _lastContacts: Array<{ x: number; y: number; z: number }> = []
const _cp = new Vector3()
const _cv = new Vector3()

function disturbDebris(contacts: readonly SphereContact[], dt: number): void {
  if (dt <= 0) return
  for (const c of contacts) {
    if (c.strength <= 0) continue
    let best = -1
    let bestD = Infinity
    for (let i = 0; i < _lastContacts.length; i++) {
      const p = _lastContacts[i]!
      const d = (p.x - c.x) ** 2 + (p.y - c.y) ** 2 + (p.z - c.z) ** 2
      if (d < bestD) {
        bestD = d
        best = i
      }
    }
    // Only if it plausibly IS the same fingertip: 30 mm between frames is
    // already an implausible hand speed, and beyond that this is a new contact
    // whose velocity we do not know.
    if (best >= 0 && bestD < 0.03 * 0.03) {
      const p = _lastContacts[best]!
      _cv.set(c.x - p.x, c.y - p.y, c.z - p.z).multiplyScalar(1 / dt)
      _cp.set(c.x, c.y, c.z)
      // A little wider than the sphere: picking at a plate means brushing past
      // its edge, not centring on it.
      sim.disturb(_cp, c.radius * 1.6, _cv)
    }
  }
  _lastContacts.length = 0
  for (const c of contacts) _lastContacts.push({ x: c.x, y: c.y, z: c.z })
}

/**
 * One row per tracked hand, per rendered frame, of what the gesture layer just
 * decided. Reads nothing back into the game.
 *
 * `grabbing` here is the disjunction `updateHandGrab` actually acts on, not the
 * model's pinch latch alone — otherwise the trace would exonerate the fist path
 * by never looking at it.
 */
function traceFrame(now: number): void {
  if (mode !== 'camera' || !lastFrame) return
  const px = trackedVideo?.videoWidth || 0
  const hands = lastFrame.hands.map((h) => {
    // The model's own smoothed openness and latched fist, not a second opinion
    // computed here — a trace that disagrees with the decision it is watching
    // is worse than no trace.
    const openness = h.openness
    const fist = h.fist
    return {
      index: h.index,
      handedness: h.handedness,
      openness: +openness.toFixed(3),
      pinch: +h.pinch.toFixed(3),
      press: +h.press.toFixed(3),
      grabbing: h.grabbing || fist,
      fist,
      caliper: (handMapper.caliper.get(h.index) ?? 'off') as CaliperState,
      jumpPx: +(h.jump * px).toFixed(1),
      confidence: +h.confidence.toFixed(2),
    }
  })
  const sample: GestureSample = {
    t: now,
    trackerHz: tracker?.stats.fps ?? 0,
    fallen: sim.fallenCount,
    hands,
  }
  trace.push(sample)
}

/** The trace as two HUD lines, one per hand. Empty when nothing is tracked. */
function gestureHud(): string {
  const last = trace.samples[trace.samples.length - 1]
  if (!last) return ''
  const lines = last.hands.map((h) => {
    const side = h.handedness === 'Left' ? 'L' : 'R'
    const grab = h.grabbing ? (h.fist ? 'FIST' : 'GRAB') : '····'
    return (
      `${side} open ${h.openness.toFixed(2)} ${grab} ${h.caliper.padEnd(7)} ` +
      `press ${h.press.toFixed(2)} · jump ${h.jumpPx.toFixed(0)}px · conf ${h.confidence.toFixed(2)}`
    )
  })
  const w = trace.since(3000)
  const r = summarise(w)
  const flips = r.hands.map((h) => `h${h.index} grab×${h.grabFlips} latch×${h.latchFlips}`)
  lines.push(`3 s: ${flips.join(' · ') || 'no hand'} · trk ${last.trackerHz.toFixed(0)} Hz`)
  return `\n${lines.join('\n')}`
}

function frame(now: number): void {
  const dtMs = now - last
  last = now
  const dt = Math.min(dtMs / 1000, 1 / 30)

  fpsAccum += dtMs / 1000
  fpsFrames++
  if (fpsAccum >= 0.5) {
    fps = fpsFrames / fpsAccum
    fpsAccum = 0
    fpsFrames = 0
  }

  updateMouseGrab()
  const t0 = performance.now()

  // Fixed timestep. The physics must NEVER see a raw frame delta: the solver's
  // residual leaves a resting deformation proportional to h², so a variable dt
  // makes the object's shape a function of the frame rate. Measured, a drop to
  // 30 fps sagged the stick 2.5 mm and cracked its own wax shell with nobody
  // touching it. See PHYSICS_DT.
  accumulator += dt
  // One tear budget per RENDERED frame, handed out here rather than inside the
  // loop: a hitch runs up to MAX_CATCHUP_STEPS steps back to back, and eight
  // budgets in one frame would sever the object in a single stutter.
  core.beginFrame()
  const events: FractureEvent[] = []
  let steps = 0
  while (accumulator >= PHYSICS_DT && steps < MAX_CATCHUP_STEPS) {
    const contacts = currentContacts()
    // Everything after the first step of a frame is catch-up: time the player
    // did not experience, on which nothing irreversible may happen.
    core.step(PHYSICS_DT, contacts, steps > 0)
    disturbDebris(contacts, PHYSICS_DT)
    for (const e of sim.step(PHYSICS_DT)) events.push(e)
    accumulator -= PHYSICS_DT
    steps++
  }
  // Too far behind to catch up: drop the backlog rather than spiral, which on a
  // slow machine would otherwise make every frame progressively more expensive.
  if (steps === MAX_CATCHUP_STEPS) accumulator = 0

  simMs = performance.now() - t0

  // EVERY frame, not only frames that produced a fracture. The old gate meant
  // `updateBeds` stopped being called the moment cracking stopped, and
  // `setTargetAtTime` holds its target forever, so the crackle bed parked at its
  // last gain and hissed indefinitely. It also swallowed the new landing sounds
  // outright, since a chip hits the tray long after the crack that freed it.
  audio.update(
    events.map((e) => ({
      // Lattice x is metres across a ~115 mm object; the panner wants roughly
      // -1..1, and `aspect` below completes the mapping.
      x: e.position.x,
      y: e.position.y,
      energy: e.energy,
      areaMm2: e.areaMm2,
      kind: e.kind === 'crack' ? ('shell' as const) : e.kind,
    })),
    // core.motion, not a fracture count. The squelch bed is the continuous
    // "soft material moving" layer and the engine's own docblock says it wants
    // mean speed; feeding it `events.length / 8` meant a slow silent squeeze of
    // intact shell — the core ASMR gesture — made no sound at all.
    core.motion,
    // Half-width of the play area, so an event at the far end pans fully.
    0.09,
    // The anticipation tell: how close the worst intact bond is to going, and
    // how many are working. Cracks then land on top of a rising tension rather
    // than out of silence.
    sim.peakLoad,
    sim.strainedCount,
  )

  // No turntable spin. The idle drift was the most obviously scripted thing in
  // the build, and gravity in lattice space under a rotating parent would give
  // a gravity direction that rotates with the object. Orientation now comes
  // from the body's own shape-matched rotation: you turn it by picking it up.
  void handRotating

  scene.syncCore(core)
  scene.shell.sync(sim.frames, sim.shardState)
  sampleRoomLight(now)
  scene.resize(canvas.clientWidth, canvas.clientHeight)
  // A window that changes shape changes the frame's half-height, and with it
  // where the walls have to stand. Only on an actual change.
  if (augmented && scene.camera.aspect !== lastBoundAspect) applyRoomBounds()
  scene.render()

  if (mode === 'camera' && lastFrame) {
    overlay.draw(lastFrame.hands, tracking, scene.aspect)
    // The same landmarks again, at scene scale and over the object. Drawn from
    // `lastFrame.hands` rather than from the mapper's contacts on purpose: this
    // is the whole hand, twenty capsules of it, and the contacts are the subset
    // of it that happens to be touching.
    sceneHands.draw(lastFrame.hands, scene.aspect)
    // The gesture is only discoverable if it is written down. Progress rather
    // than a static line, so a hand that is open but not open ENOUGH — or that
    // keeps drifting closed — tells the player which of the two it is.
    if (augmented && !spawned) {
      const open = lastFrame.hands.reduce(
        (m, h) => Math.max(m, handOpenness(h.world)),
        0,
      )
      cameraHint.textContent = tracking
        ? openFor > 0
          ? `hold it… ${'▮'.repeat(Math.round((openFor / SUMMON_DWELL_MS) * 8))}`
          : `open your palm to the camera  ${open.toFixed(2)} / ${SUMMON_OPENNESS}`
        : 'looking for a hand…'
    } else if (augmented && openFor > 0) {
      // The same progress bar with the butter already out, because the summon
      // is now also the size knob and an invisible dwell is an undiscoverable
      // gesture. It says what the size will BE rather than only that something
      // is coming: the whole point of holding your palm nearer the lens is that
      // the butter arrives bigger, and there is no other way to find that out.
      const wanted = distanceForPalm(summonPalmSum / Math.max(summonPalmN, 1))
      cameraHint.textContent = `${sizeRatioAt(wanted).toFixed(1)}x — ${Math.round(
        stickShareOfFrame(wanted) * 100,
      )}% of the frame  ${'▮'.repeat(Math.round((openFor / SUMMON_DWELL_MS) * 8))}`
    } else if (augmented && recallFor === 0) {
      // And clear it again, or the last size the player half-asked for stays on
      // screen for the rest of the session. Not while the recall is counting —
      // that writes its own line from inside the physics loop and this runs
      // after it.
      cameraHint.textContent = ''
    }
    // Markers ON the object. The preview proves the fingers are tracked; only
    // these say what that means for the butter, which is the difference between
    // aiming and guessing.
    const pts: Vector3[] = []
    const cols: number[] = []
    const scales: number[] = []
    for (const c of handMapper.cursors) {
      pts.push(c.point)
      // The four states have to be told apart at a glance, because the caliper
      // gesture is otherwise invisible: dim grey off the object, pale over it,
      // GREEN once the fingers are open around it and a squeeze will register,
      // hot orange while squeezing.
      cols.push(
        c.state === 'squeeze'
          ? 0xff8a3d
          : c.state === 'ready'
            ? 0x7bf5a0
            : c.state === 'over'
              ? 0xffd88a
              : 0x6a6157,
      )
      scales.push((c.state === 'off' ? 0.6 : 1) + Math.min(0.7, c.squeeze * 60))
    }
    scene.setCursors(pts, cols, scales)
  } else {
    scene.setCursors([], [], [])
    sceneHands.clear()
  }

  if (recorder.recording && recordHint.textContent?.startsWith('● REC')) {
    const silent = recordHint.textContent.includes('no sound')
    recordHint.textContent = `● REC ${recorder.elapsed.toFixed(0)}s${silent ? ' (no sound)' : ''}`
  }

  const inputLabel =
    mode === 'camera'
      ? tracking
        ? `hands (${tracker?.stats.delegate ?? '?'}, ${tracker?.stats.fps.toFixed(0) ?? 0} Hz)`
        : 'hands — none detected'
      : 'mouse'

  traceFrame(now)

  hudEl.textContent =
    `${fps.toFixed(0)} fps · sim ${simMs.toFixed(2)} ms · ${inputLabel}\n` +
    `${shell.shards.length} plates · ${sim.openBondCount} cracks · ` +
    `${sim.crackedCount} cracked-attached · ${sim.fallenCount} fallen · ` +
    `cling ${(sim.stickinessValue * 100).toFixed(0)}% · ` +
    `squash ${(core.deformationRms * 1000).toFixed(2)} mm · ` +
    `${coating.label}${muted ? ' · muted' : ''}` +
    gestureHud()

  requestAnimationFrame(frame)
}

function begin(): void {
  if (started) return
  started = true
  curtain.classList.add('fading')
  window.setTimeout(() => curtain.setAttribute('hidden', ''), 450)
  last = performance.now()
  requestAnimationFrame(frame)
}

startMouseBtn.addEventListener('click', () => {
  void audio.start().catch(() => {})
  begin()
})
async function startCamera(): Promise<void> {
  startCameraBtn.disabled = true
  messageEl.textContent = 'Starting camera…'

  camera = new Camera()
  try {
    await camera.start()
  } catch (err) {
    cameraFailed(
      err instanceof CameraError && err.kind === 'denied'
        ? 'Camera permission denied. You can still play with the mouse.'
        : `${String(err instanceof Error ? err.message : err)} You can still play with the mouse.`,
    )
    camera = null
    return
  }

  trackedVideo = camera.video
  tracker = new HandTracker(camera.video, 2)
  tracker.onResult = onDetection
  tracker.onError = (msg) => console.warn('[tracker]', msg)

  try {
    await tracker.start()
  } catch (err) {
    cameraFailed(`Hand tracking failed to load: ${String(err)} Falling back to the mouse.`)
    camera.stop()
    camera = null
    tracker = null
    return
  }

  mode = 'camera'
  // Show the player what the camera sees. Without this, "no hand detected",
  // "hand out of frame" and "tracking fine but aimed elsewhere" are the same
  // experience: nothing happens and there is no way to tell why. A corner
  // inset now, not the whole frame — see `augmented`.
  overlay.attach(camera.video)
  sceneHands.setVisible(true)
  setAugmented(false)
  showCameraStatus(true)
  begin()
}

/**
 * The camera did not start. Say so WHERE THE PLAYER IS LOOKING.
 *
 * `messageEl` lives on the curtain, which is hidden the moment play begins — so
 * every one of these messages was invisible to anyone who had already started,
 * and that stopped being a theoretical case the moment the chip could turn the
 * camera back on. The chip carries the short version and the whole sentence
 * goes in its tooltip.
 */
function cameraFailed(message: string): void {
  messageEl.textContent = message
  startCameraBtn.disabled = false
  if (!cameraStatus.hidden) {
    showCameraStatus(false)
    cameraStatusText.textContent = 'Camera unavailable'
    cameraStatus.title = message
  }
}

/**
 * Turn the webcam OFF, and mean it.
 *
 * `index.html` makes an explicit, load-bearing promise about the camera, and
 * until this existed the code honoured it with no runtime backing at all: no
 * camera-on indicator, no stop control, and no documented way back to the mouse
 * — `F` toggles which input DRIVES the object and leaves the stream running.
 * Once started, the webcam ran until the tab was closed.
 *
 * The order matters and each line is a separate way to leave it half-off:
 * the tracker first, so no inference is queued against a dying stream; then the
 * MediaStream's own tracks, which is what actually extinguishes the hardware
 * light; then the input state, because a hand that vanishes mid-grip otherwise
 * leaves the object held forever — the same bookkeeping that `rebuild` had to
 * learn (see `handGrips` there, and `__butter.grabProbe`).
 */
function stopCamera(): void {
  tracker?.stop()
  tracker = null
  camera?.stop()
  camera = null
  trackedVideo = null
  mode = 'mouse'
  tracking = false
  lastFrame = null
  handMapper.reset()
  for (const [id, active] of handGrips) {
    if (!active) continue
    core.releaseGrip(id)
    core.releaseGrip(id + 1)
  }
  handGrips.clear()
  handPlaneZ.clear()
  // Back to the studio: the room is a composite over a camera image that no
  // longer exists, so leaving it on would put the butter over a frozen frame.
  setAugmented(false)
  overlay.detach()
  // A hand left painted over the scene after the camera is off is the same
  // class of lie the camera chip exists to prevent.
  sceneHands.setVisible(false)
  cameraPanel.hidden = true
  showCameraStatus(false)
  startCameraBtn.disabled = false
}

/**
 * The camera tell: a red dot while the stream is live, and the way back.
 *
 * It stays on screen AFTER the camera is stopped, greyed, offering to start it
 * again — because the curtain that carries the "Use my hands" button is gone by
 * then, so without this the off switch is a one-way door and the only way back
 * to hands is to reload the page. Never shown before the camera has ever been
 * started: a chip saying "camera off" over a mouse session nobody asked to be
 * private about is noise, and an indicator that is always there is not one.
 */
function showCameraStatus(on: boolean): void {
  cameraStatus.hidden = false
  cameraStatus.classList.toggle('off', !on)
  cameraStatusText.textContent = on
    ? 'Camera on — nothing leaves this device'
    : 'Camera off'
  stopCameraBtn.textContent = on ? 'Turn camera off' : 'Turn it back on'
}

stopCameraBtn.addEventListener('click', () => {
  if (camera) {
    stopCamera()
    return
  }
  // Starting again needs the same gesture-gated audio unlock the curtain's
  // button does, or a session that turned the camera off and on comes back
  // silent.
  void audio.start().catch(() => {})
  void startCamera()
})

startCameraBtn.addEventListener('click', () => {
  void audio.start().catch(() => {})
  void startCamera()
})

if (import.meta.env.DEV) {
  Object.assign(window, {
    __butter: {
      /**
       * This stick's seed, and the previous one is `seed - 1`.
       *
       * The whole point of the number: paste `?seed=<this>` on the URL and the
       * same stick comes back, plate for plate and bond for bond. DEV-only like
       * the rest of this surface, but the URL parameter is not — a player on a
       * production build can still be asked to reproduce with one.
       */
      get seed() {
        return seed
      },
      get shell() {
        return shell
      },
      get sim() {
        return sim
      },
      get scene() {
        return scene
      },
      get debris() {
        return debris
      },
      /**
       * Run the real `updateHandGrab` on a supplied frame, and report what the
       * solver ended up holding.
       *
       * The sibling of `mapHands`, and it exists because the last link of the
       * twist could not be observed any other way. `twist.test.ts` gates the
       * geometry and the lattice's response, but the WIRING — a fist arriving
       * from the tracker turning into two grips rather than one — lives in
       * `updateHandGrab`, and `main.ts` cannot be imported by vitest because it
       * builds a WebGL scene at module load. Replaying a recording does not
       * settle it either: tried, and the grips never formed, because a summoned
       * object and a closed hand were never in the same place in that session.
       */
      grabProbe: (frame: InputFrame) => {
        const before = core.gripCount
        updateHandGrab(frame)
        // The anchors the same code would place, recomputed here so the pair can
        // be checked for actually straddling the palm rather than merely being
        // two of something.
        const anchors = frame.hands.map((h) => {
          const [a, b] = twistArms(h, new Vector3())
          return {
            hand: h.index,
            fist: h.fist,
            armMm: +(a.distanceTo(b) * 500).toFixed(2),
          }
        })
        return {
          gripsBefore: before,
          gripsAfter: core.gripCount,
          holding: [...handGrips.entries()].filter(([, on]) => on).map(([id]) => id),
          anchors,
        }
      },
      /** Run the real mapper on a hand frame built by hand, for two-hand gates. */
      mapHands: (frame: InputFrame) =>
        handMapper.map(frame, scene.camera, scene.pickProxy, scene.aspect, performance.now()),
      /**
       * Paint a frame's hands onto the scene layer and report where they landed.
       *
       * The hand layer is a 2D canvas over the WebGL one, so `capture()` and
       * `angles()` cannot see it — they read the renderer's framebuffer and the
       * hand is not in it. Without this, the one drawing whose whole job is to
       * agree with the physics is the one drawing no measurement can reach, in
       * a project whose most expensive bug was a picture that had quietly
       * stopped being drawn at all.
       *
       * Returns the painted extent and each fingertip's position in SCREEN
       * pixels — the mirror already applied, so these are directly comparable
       * with a contact point projected through `scene.camera`.
       */
      drawHands: (frame: InputFrame) => {
        sceneHands.setVisible(true)
        sceneHands.draw(frame.hands, scene.aspect)
        const layer = document.getElementById('hand-layer') as HTMLCanvasElement
        const w = layer.width
        const h = layer.height
        const ctx = layer.getContext('2d')
        let painted = 0
        if (ctx && w > 0 && h > 0) {
          const px = ctx.getImageData(0, 0, w, h).data
          for (let i = 3; i < px.length; i += 4) if (px[i]! > 8) painted++
        }
        const TIP_LM = [4, 8, 12, 16, 20] as const
        return {
          canvas: [w, h],
          paintedPx: painted,
          paintedFraction: w && h ? +(painted / (w * h)).toFixed(5) : 0,
          tips: frame.hands.map((hand) =>
            TIP_LM.map((lm) => {
              const sx = hand.points[lm * 2]! / Math.max(scene.aspect, 0.001)
              return [+(((sx + 1) / 2) * w).toFixed(2), +(((1 - hand.points[lm * 2 + 1]!) / 2) * h).toFixed(2)]
            }),
          ),
        }
      },
      /**
       * What the gesture layer has been deciding, as numbers.
       *
       * The counterpart of `look()` for the hands: vitest here has no DOM, no
       * WebGL and no MediaPipe, so the only way to regress "does the grab hold"
       * is to take the number out of a running page and then replay the
       * landmarks that produced it (`__butter.record`).
       */
      gestures: (seconds = 10) => trace.report(seconds * 1000),
      /**
       * Why the caliper's orange marker went out, by cause, live.
       *
       * The offline replay produces this too, but it holds the object where the
       * summon put it while a real player carries theirs — which inflates every
       * "the fingers left the object" cause and flatters `compressionLost`.
       * Here the object is summoned, grabbed and carried exactly as it would be.
       */
      caliperDrops: () => ({ ...handMapper.drops, reEarned: handMapper.reEarned }),
      /** The raw rows, for picking a window out of a longer session. */
      traceDump: () => trace.samples.map((s) => ({ ...s, hands: s.hands.map((h) => ({ ...h })) })),
      clearTrace: () => trace.clear(),
      /**
       * Record the tracker's raw landmark stream to a fixture.
       *
       * `src/input/testing.ts` builds hands parametrically and says so in its
       * own header; what it cannot build is where a REAL hand sits on the
       * openness scale the thresholds are compared against. Every hand test in
       * this repo was fed synthetic poses, which is how four green tests came to
       * sit on top of a grab the owner could not make work.
       */
      record: (seconds = 20, note = 'unlabelled') => {
        captureRecorder.start()
        captureUntilMs = performance.now() + seconds * 1000
        return new Promise<LandmarkCapture>((resolve) => {
          window.setTimeout(() => {
            captureUntilMs = 0
            resolve(
              captureRecorder.stop({
                source: trackedVideo?.currentSrc || 'webcam',
                note,
                videoWidth: trackedVideo?.videoWidth ?? 0,
                videoHeight: trackedVideo?.videoHeight ?? 0,
              }),
            )
          }, seconds * 1000 + 250)
        })
      },
      /**
       * Point the real tracker at a recording instead of a webcam.
       *
       * `HANDOFF.md` says nobody has used this on a real camera except the
       * owner, and that every such session found something no test could. The
       * gap that leaves is not a missing test — it is that a session cannot
       * reproduce ANY of it. This closes that: the file goes through
       * HandTracker, the worker, MediaPipe, HandInputModel and
       * HandContactMapper exactly as a webcam frame would, against the same 60
       * fps render and the same GPU, which is the load the tracker rate is
       * suspected of losing to.
       */
      replay: async (url = '/clips/a.mp4', from = 0) => {
        const video = document.getElementById('camera-video') as HTMLVideoElement
        tracker?.stop()
        video.srcObject = null
        video.src = url
        video.loop = false
        // Silent, but NOT `muted`. Chrome pauses "video-only background media"
        // to save power the moment the tab stops compositing, and a muted
        // element with no audio track is exactly that — `play()` rejects with
        // AbortError and the replay never starts. volume 0 is inaudible and
        // keeps the element out of that heuristic, which is what lets a session
        // measure the tracker from a headless pane.
        video.muted = false
        video.volume = 0
        await new Promise<void>((resolve, reject) => {
          video.onloadeddata = () => resolve()
          video.onerror = () => reject(new Error(`cannot load ${url}`))
        })
        video.currentTime = from
        await video.play()

        trackedVideo = video
        cameraPanel.hidden = false
        tracker = new HandTracker(video, 2)
        tracker.onResult = onDetection
        tracker.onError = (msg) => console.warn('[tracker]', msg)
        await tracker.start()
        mode = 'camera'
        sceneHands.setVisible(true)
        // The ROOM, deliberately, while the product now opens in the studio.
        // This harness exists to reproduce `docs/CAMERA-01.md`, and every
        // number in that file was taken with the webcam full-bleed. Replaying
        // those clips into the table shot would compare two different products
        // and quietly retire the baseline.
        setAugmented(true)
        trace.clear()
        begin()
        return { url, duration: video.duration, size: [video.videoWidth, video.videoHeight] }
      },
      /** Where the replay is, so a caller can wait for a segment to pass. */
      replayTime: () => trackedVideo?.currentTime ?? 0,
      /**
       * The tracker's own rate counters, for a session measuring the input lag.
       *
       * `detectMs` is the quantity the GPU-contention question turns on:
       * `fps` also falls when the CAMERA is slow, and only inference time
       * separates "the tracker is starved" from "the tracker is fed slowly".
       */
      trackerStats: () => (tracker ? { ...tracker.stats, width: tracker.inferenceWidth } : null),
      /**
       * Push `n` frames through the tracker off a promise instead of off
       * `requestVideoFrameCallback`, and report what the schedule did with them.
       *
       * This is the instrument the `numHands` work was blocked on. `pump` rides
       * rVFC, which in a pane that does not composite fires once and stops, so
       * the real path could not be run at all from a headless session — 45 s of
       * replay with `detectMs` frozen at its first value. `HandTracker.step`
       * drives the identical path off nothing but a promise.
       *
       * `caps` is the histogram of which instance published, `probes` the
       * frames the cap-2 probe also ran on, and `capSwitches` the times the
       * published instance changed — the quantity `handSchedule.ts` is careful
       * about, since every switch is 7-10 mm of disagreement in the aiming
       * signal. `meanMs` is inference cost, NOT a rate: this waits for each
       * frame where `pump` would drop it, so nothing here overruns. A delivered
       * rate still needs a 30 fps source and a window somebody can see.
       */
      trackerStep: async (n = 30) => {
        if (!tracker) return null
        const before = { ...tracker.stats }
        const caps: Record<number, number> = { 1: 0, 2: 0 }
        const costs: number[] = []
        let ran = 0
        for (let i = 0; i < n; i++) {
          if (!(await tracker.step())) break
          ran++
          caps[tracker.stats.cap] = (caps[tracker.stats.cap] ?? 0) + 1
          costs.push(tracker.stats.detectMs)
        }
        costs.sort((a, b) => a - b)
        return {
          ran,
          interleaved: tracker.stats.interleaved,
          caps,
          probes: tracker.stats.probes - before.probes,
          capSwitches: tracker.stats.capSwitches - before.capSwitches,
          meanMs: +(costs.reduce((a, b) => a + b, 0) / Math.max(1, costs.length)).toFixed(2),
          medianMs: +(costs[costs.length >> 1] ?? 0).toFixed(2),
        }
      },
      /** Set the inference bitmap width live, so one page can sweep it. */
      trackerWidth: (px: number) => {
        if (tracker) tracker.inferenceWidth = px
        return tracker?.inferenceWidth ?? null
      },
      /**
       * Every frame of a recording, through the real tracker, off the clock.
       *
       * Produces the fixture the hand tests were missing. Slow on purpose —
       * one seek and one inference per video frame — but deterministic, and it
       * does not care what the render loop is doing.
       */
      scanVideo: (url: string, from?: number, to?: number, note?: string, inferenceWidth?: number) =>
        scanVideo({
          url,
          paths: landmarkerPaths(2),
          from,
          to,
          note,
          inferenceWidth,
          onProgress: (t, end, hands) => {
            scanProgress = { t: +t.toFixed(2), end: +end.toFixed(2), hands }
          },
        }),
      scanProgress: () => scanProgress,
      /** Does a landmarker stay cheap on gaps? See `benchInterleaved`. */
      benchInterleaved: (period: number, from = 6, reps = 60, url = '/clips/b.mp4') =>
        benchInterleaved({ url, paths: landmarkerPaths(2), period, from, reps }),
      /** What one inference costs, per configuration. See `benchInference`. */
      benchInference: (
        configs: Array<{ width: number; numHands?: number }>,
        from = 0,
        reps = 20,
        url = '/clips/b.mp4',
      ) => benchInference({ url, paths: landmarkerPaths(2), configs, from, reps }),
      /** Park a measurement on disk under `.captures/`, where it can be read. */
      writeJson: async (name: string, value: unknown) => {
        const res = await fetch('/__json', {
          method: 'POST',
          headers: { 'x-json-name': name, 'content-type': 'application/json' },
          body: JSON.stringify(value),
        })
        return res.json()
      },
      /** Switch rooms from the console, the way pressing `A` would. */
      setRoom: (roomed: boolean) => setAugmented(roomed),
      /**
       * How big the butter is, and how to change it. DEV, and the handle the
       * settings menu will hang a slider on.
       *
       * `metres` is how far the object stands from the lens; `ratio` asks for a
       * size ratio instead and converts. Neither moves the camera.
       */
      size: (opts?: { metres?: number; ratio?: number }) => {
        if (opts?.ratio !== undefined) scene.setObjectDistance(distanceForSizeRatio(opts.ratio))
        else if (opts?.metres !== undefined) scene.setObjectDistance(opts.metres)
        if (opts) applyRoomBounds()
        const d = scene.objectDistanceM
        return {
          distanceM: +d.toFixed(4),
          sizeRatio: +sizeRatioAt(d).toFixed(3),
          stickShareOfFrame: +stickShareOfFrame(d).toFixed(4),
          // What the summoning palm has to cover, as a fraction of frame height.
          palmFractionToAskForIt: +palmForDistance(d).toFixed(4),
        }
      },
      get core() {
        return core
      },
      get audio() {
        return audio
      },
      /**
       * The two audio numbers the research puts a figure on, measured rather
       * than trusted: the delivered magnitude response in dB, and interaural
       * cross-correlation of a bed (1 = mono, 0 = fully decorrelated).
       */
      audioResponse: async () => {
        const ctx = new OfflineAudioContext(1, 128, 48000)
        const freqs = [200, 1000, 2000, 3500, 5000, 6000, 8000, 10000, 14000]
        const db = AsmrAudio.measureEq(ctx, freqs)
        return {
          responseDb: Object.fromEntries(
            freqs.map((f, i) => [`${f}Hz`, +db[i]!.toFixed(2)]),
          ),
          interauralCorrelation: +(await audio.measureDecorrelation()).toFixed(4),
        }
      },
      /** M1 acceptance, runnable from the console: grab, drag, release, wait. */
      dragTest: (dx = 0.04, holdSeconds = 1.5, waitSeconds = 5) => {
        const start = core.centroid(new Vector3())
        if (!core.addGrip(7, start.x, start.y, start.z, 0.03, 12)) return { error: 'no grip' }
        // PHYSICS_DT throughout, or the console harness measures a body of a
        // different shape than the one the game actually runs.
        const steps = Math.round(holdSeconds / PHYSICS_DT)
        for (let i = 1; i <= steps; i++) {
          core.moveGrip(7, start.x + dx * (i / steps), start.y, start.z)
          core.step(PHYSICS_DT, [])
          sim.step(PHYSICS_DT)
        }
        const dragged = core.centroid(new Vector3())
        core.releaseGrip(7)
        for (let i = 0; i < Math.round(waitSeconds / PHYSICS_DT); i++) {
          core.step(PHYSICS_DT, [])
          sim.step(PHYSICS_DT)
        }
        const settled = core.centroid(new Vector3())
        return {
          draggedMm: +((dragged.x - start.x) * 1000).toFixed(2),
          settledMm: +((settled.x - start.x) * 1000).toFixed(2),
          deformationMm: +(core.deformationRms * 1000).toFixed(3),
          massG: +(core.totalMass * 1000).toFixed(2),
        }
      },
      /**
       * Grab both ends and pull, from the console — the tearing counterpart of
       * dragTest. Hands cannot be relied on to reproduce a tear on demand, and
       * judging whether a tear LOOKS right needs one on screen to look at.
       */
      tearTest: (seconds = 6, speed = 0.06, stopAtSplit = true) => {
        const c = core.centroid(new Vector3())
        const gx = (DEFAULT_STICK.length / 2) * 0.75
        core.addGrip(101, c.x - gx, c.y, c.z, 0.03, 14)
        core.addGrip(102, c.x + gx, c.y, c.z, 0.03, 14)
        let gl = c.x - gx
        let gr = c.x + gx
        const trace: Array<{ t: number; pieces: number; live: number }> = []
        const frames = Math.round(seconds / PHYSICS_DT)
        for (let f = 0; f < frames; f++) {
          // Stopping AT the split leaves the pieces where the tear put them.
          // Keep pulling and the hands carry them clean out of a 165 mm frame
          // within a second, which is why the first look at this showed an
          // empty shot and a lot of loose wax.
          if (stopAtSplit && core.componentCount > 1) {
            core.releaseGrip(101)
            core.releaseGrip(102)
            break
          }
          gl -= speed * PHYSICS_DT
          gr += speed * PHYSICS_DT
          core.moveGrip(101, gl, c.y, c.z)
          core.moveGrip(102, gr, c.y, c.z)
          core.beginFrame()
          core.step(PHYSICS_DT, [])
          sim.step(PHYSICS_DT)
          if (f % 60 === 0) {
            trace.push({
              t: +(f * PHYSICS_DT).toFixed(2),
              pieces: core.componentCount,
              live: core.liveEdgeCount,
            })
          }
        }
        return { trace, pieces: core.componentCount, live: core.liveEdgeCount }
      },
      /** Let go of whatever tearTest grabbed, so the pieces are free. */
      release: () => {
        core.releaseGrip(101)
        core.releaseGrip(102)
      },
      /**
       * Two fists, turned — from the console, so it can be LOOKED at.
       *
       * `twist.test.ts` gates the angle, but an angle is not an appearance: a
       * body that rotates while its shell shears off, or that corkscrews rather
       * than rolls, would pass the number and fail the eye. Leaves the object
       * turned so `__butter.angles('twist')` can go round it.
       */
      twistTest: (turnDeg = 90, seconds = 1.2) => {
        const c = core.centroid(new Vector3())
        const reach = (DEFAULT_STICK.length / 2) * 0.75
        const before = { cracks: sim.openBondCount, fallen: sim.fallenCount }
        const place = (angle: number, first: boolean): void => {
          // The palm normal of a fist rolled about the stick's long axis.
          const off: [number, number, number] = [0, Math.cos(angle), Math.sin(angle)]
          for (let h = 0; h < 2; h++) {
            const ex = c.x + (h ? reach : -reach)
            for (let k = 0; k < 2; k++) {
              const s = k ? -1 : 1
              const p = [
                ex + off[0] * s * TWIST_ARM,
                c.y + off[1] * s * TWIST_ARM,
                c.z + off[2] * s * TWIST_ARM,
              ] as const
              const id = 300 + h * 2 + k
              if (first) core.addGrip(id, p[0], p[1], p[2], TWIST_BIND_RADIUS, 20)
              else core.moveGrip(id, p[0], p[1], p[2])
            }
          }
        }
        place(0, true)
        const steps = Math.round(seconds / PHYSICS_DT)
        for (let s = 1; s <= steps; s++) {
          place((((turnDeg * s) / steps) * Math.PI) / 180, false)
          core.beginFrame()
          core.step(PHYSICS_DT, [])
          sim.step(PHYSICS_DT)
        }
        return {
          turnedDeg: turnDeg,
          crackedBy: sim.openBondCount - before.cracks,
          fellBy: sim.fallenCount - before.fallen,
          squashMm: +(core.deformationRms * 1000).toFixed(3),
        }
      },
      /** Drop the twist grips, so the turned object is free to be looked at. */
      releaseTwist: () => {
        for (let id = 300; id < 304; id++) core.releaseGrip(id)
      },
      /**
       * Drive the REAL input path with a synthetic hand, from the console.
       *
       * The only honest way to check what a hand does to the butter without a
       * camera: it goes through HandContactMapper, the core solver and the shell
       * exactly as a tracked hand would. `tips` are stage-space [x, y] pairs for
       * thumb, index, middle, ring, pinky.
       *
       * `lm` is the twenty-one NORMALIZED IMAGE landmarks, and without it this
       * probe cannot see the hand's body at all. It used to pass an all-zeros
       * `points` array, which was harmless when a contact was a fingertip
       * sphere and is now the case `handContacts.ts` explicitly refuses — every
       * landmark on one ray is not a hand, and sizing bones off it built twenty
       * zero-length capsules inside the butter. So without `lm` this measures
       * the FALLBACK path, which is correct and is what the mouse still uses,
       * but it is not a hand with bones. Pass a row out of
       * `src/input/fixtures/hands-real.json` to measure one.
       */
      handProbe: (tips: Array<[number, number]>, seconds = 3, lm?: number[]) => {
        const points = new Float32Array(LANDMARK_COUNT * 2)
        if (lm) {
          // The same mapping `Slot.ingest` applies: normalized image -> stage,
          // mirrored, x carrying the aspect.
          const stride = lm.length >= LANDMARK_COUNT * 3 ? 3 : 2
          for (let i = 0; i < LANDMARK_COUNT; i++) {
            points[i * 2] = (1 - 2 * lm[i * stride]!) * scene.aspect
            points[i * 2 + 1] = 1 - 2 * lm[i * stride + 1]!
          }
        }
        const fingertips = tips.map(([x, y], i) => ({
          x,
          y,
          vx: 0,
          vy: 0,
          press: 0,
          radius: 0.05,
          handIndex: 0,
          fingerIndex: i,
        }))
        const frame = {
          hands: [
            {
              index: 0,
              handedness: 'Right' as const,
              points,
              world: new Float32Array(63),
              fingertips,
              pinch: 0,
              grabbing: false,
              fist: false,
              openness: 1.6,
              press: 0,
              confidence: 1,
              jump: 0,
              sinceUpdateMs: 0,
            },
          ],
          fingertips,
          tracking: true,
          source: 'camera' as const,
        }
        const before = { open: sim.openBondCount, fallen: sim.fallenCount }
        let contacts = 0
        let capsules = 0
        let widestMm = 0
        for (let f = 0; f < Math.round(seconds / PHYSICS_DT); f++) {
          const r = handMapper.map(frame, scene.camera, scene.pickProxy, scene.aspect, f * PHYSICS_DT * 1000)
          contacts = r.contacts.length
          capsules = r.contacts.filter((c) => c.bx !== undefined).length
          for (const c of r.contacts) {
            if (c.bx === undefined) continue
            widestMm = Math.max(widestMm, Math.hypot(c.bx - c.x, c.by! - c.y, c.bz! - c.z) * 1000)
          }
          core.beginFrame()
          core.step(PHYSICS_DT, r.contacts)
          sim.step(PHYSICS_DT)
        }
        return {
          contacts,
          // How many of them are bones. Zero means the fallback ran — see `lm`.
          capsules,
          longestBoneMm: +widestMm.toFixed(1),
          openedBonds: sim.openBondCount - before.open,
          plateseFallen: sim.fallenCount - before.fallen,
          deformationMm: +(core.deformationRms * 1000).toFixed(3),
        }
      },
      setCoating: (id: string) => rebuild(COATINGS.find((c) => c.id === id) ?? HARD_WAX),
      /**
       * Drop the authored butter model into the scene in place of the
       * procedural core, purely to look at it. Scales it to the same length as
       * the parametric stick so the framing is comparable.
       */
      loadModel: async (url = '/models/butter.glb', showShell = false) => {
        const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js')
        const gltf = await new GLTFLoader().loadAsync(url)
        const root = gltf.scene

        const box = new Box3().setFromObject(root)
        const size = new Vector3()
        box.getSize(size)
        const centre = new Vector3()
        box.getCenter(centre)

        const scaleTo = shape.length / size.x
        root.scale.setScalar(scaleTo)
        root.position.copy(centre).multiplyScalar(-scaleTo)

        // The authored model stands in for the core, so the break lid goes with
        // the core rather than being left floating inside someone else's mesh.
        scene.setObjectVisible(false)
        scene.shell.batch.visible = showShell
        scene.turntable.add(root)
        Object.assign(window, { __model: root })

        const mats: unknown[] = []
        root.traverse((o) => {
          const m = (o as unknown as { material?: unknown }).material
          if (m) mats.push(m)
        })
        return {
          rawSizeM: size.toArray().map((v) => +v.toFixed(3)),
          scaledLengthMm: +(size.x * scaleTo * 1000).toFixed(1),
          scaledHeightMm: +(size.y * scaleTo * 1000).toFixed(1),
          scaledDepthMm: +(size.z * scaleTo * 1000).toFixed(1),
          materials: mats.length,
        }
      },
      /**
       * Boot the tracking worker against a blank video, with no camera.
       * Verifies the worker loads and MediaPipe initialises its WASM without
       * needing a permission grant — which is exactly the part that broke.
       */
      testWorker: async () => {
        const probe = new HandTracker(document.createElement('video'), 2)
        try {
          await probe.start()
          const stats = { ...probe.stats }
          probe.stop()
          return { ok: true, ...stats }
        } catch (err) {
          probe.stop()
          return { ok: false, error: String(err) }
        }
      },
      /** Press at a surface (u, v), stepping deterministically. */
      pokeAt: (u: number, v: number, seconds = 1, depthMm = 5, radius = FINGER_RADIUS) => {
        const p = surfacePoint(u, v, shape, new Vector3())
        const n = surfaceNormal(u, v, shape, new Vector3())
        // surfacePoint() answers in the analytic frame; under gravity the body
        // has been dropped onto the tray 55 mm below it, so an un-offset poke
        // pushes a sphere through empty air and reports "0 cracks" forever.
        // The real input path raycasts the rendered mesh and never had this.
        p.add(core.centroid(new Vector3()))
        const steps = Math.round(seconds / PHYSICS_DT)
        for (let i = 0; i < steps; i++) {
          const depth = (depthMm / 1000) * Math.min(1, i / 12)
          core.step(PHYSICS_DT, [
            {
              x: p.x + n.x * (radius - depth),
              y: p.y + n.y * (radius - depth),
              z: p.z + n.z * (radius - depth),
              radius,
              strength: 1,
            },
          ])
          sim.step(PHYSICS_DT)
        }
        return {
          cracks: sim.openBondCount,
          fallen: sim.fallenCount,
          cracked: sim.crackedCount,
          // deformationRms, not maxDisplacement: the latter measures against
          // absolute rest coordinates, so with gravity on it reads a constant
          // ~55 mm of drop-to-tray translation and tells you nothing about squash.
          squashMm: +(core.deformationRms * 1000).toFixed(3),
        }
      },
      settle: (seconds = 1) => {
        const steps = Math.round(seconds / PHYSICS_DT)
        for (let i = 0; i < steps; i++) {
          core.step(PHYSICS_DT, [])
          sim.step(PHYSICS_DT)
        }
        return {
          cracks: sim.openBondCount,
          fallen: sim.fallenCount,
          cracked: sim.crackedCount,
          // deformationRms, not maxDisplacement: the latter measures against
          // absolute rest coordinates, so with gravity on it reads a constant
          // ~55 mm of drop-to-tray translation and tells you nothing about squash.
          squashMm: +(core.deformationRms * 1000).toFixed(3),
        }
      },
      /**
       * The look acceptance gate from RESEARCH-05, measured rather than eyed.
       *
       * `range` is p5-p95 luminance across the object's own pixels, in levels of
       * 255 — how much of the available tonal range the shading actually uses.
       * Baseline was 10.1, i.e. 4%; the gate is >= 90. `contact` is how many
       * levels darker the tray is just under the object than far from it, which
       * is what stops the thing floating. Baseline 1, gate >= 40.
       */
      look: () => {
        scene.syncCore(core)
        scene.shell.sync(sim.frames, sim.shardState)
        scene.resize(canvas.clientWidth || 1280, canvas.clientHeight || 720)
        scene.render()
        const w = 640
        const h = 360
        const off = document.createElement('canvas')
        off.width = w
        off.height = h
        const ctx = off.getContext('2d')!
        ctx.drawImage(canvas, 0, 0, w, h)
        const px = ctx.getImageData(0, 0, w, h).data
        const lum = (i: number) =>
          0.2126 * px[i]! + 0.7152 * px[i + 1]! + 0.0722 * px[i + 2]!

        // Object pixels: project the lattice to screen and take its bounding box,
        // shrunk a little so the silhouette's own antialiasing is excluded.
        const v = new Vector3()
        let minX = Infinity
        let maxX = -Infinity
        let minY = Infinity
        let maxY = -Infinity
        for (let i = 0; i < core.count; i++) {
          v.set(core.pos[i * 3]!, core.pos[i * 3 + 1]!, core.pos[i * 3 + 2]!)
          v.project(scene.camera)
          const sx = ((v.x + 1) / 2) * w
          const sy = ((1 - v.y) / 2) * h
          if (sx < minX) minX = sx
          if (sx > maxX) maxX = sx
          if (sy < minY) minY = sy
          if (sy > maxY) maxY = sy
        }
        const inset = 0.12
        const x0 = Math.max(0, Math.round(minX + (maxX - minX) * inset))
        const x1 = Math.min(w - 1, Math.round(maxX - (maxX - minX) * inset))
        const y0 = Math.max(0, Math.round(minY + (maxY - minY) * inset))
        const y1 = Math.min(h - 1, Math.round(maxY - (maxY - minY) * inset))

        const vals: number[] = []
        for (let y = y0; y <= y1; y++) {
          for (let x = x0; x <= x1; x++) vals.push(lum((y * w + x) * 4))
        }
        vals.sort((a, b) => a - b)
        const pick = (p: number) => vals[Math.min(vals.length - 1, Math.floor(vals.length * p))]!
        const range = vals.length ? pick(0.95) - pick(0.05) : 0

        // Contact darkening: a band of tray just below the object versus the
        // same band far to the side.
        const bandY = Math.min(h - 2, Math.round(maxY) + 3)
        const sample = (xa: number, xb: number) => {
          let s = 0
          let n = 0
          for (let x = Math.max(0, xa); x <= Math.min(w - 1, xb); x++) {
            for (let y = bandY; y < Math.min(h, bandY + 4); y++) {
              s += lum((y * w + x) * 4)
              n++
            }
          }
          return n ? s / n : 0
        }
        const under = sample(Math.round(minX), Math.round(maxX))
        // Both sides: the key is camera-left, so the cast shadow falls to the
        // RIGHT, and sampling only the left returned -1 on a frame where the
        // shadow was plainly visible.
        const awayL = sample(4, Math.max(6, Math.round(minX) - 40))
        const awayR = sample(Math.round(maxX) + 40, w - 4)
        const away = Math.max(awayL, awayR)
        return {
          rangeLevels: +range.toFixed(1),
          rangeGate: 90,
          contactLevels: +(away - under).toFixed(1),
          contactGate: 40,
          medianLevel: vals.length ? +pick(0.5).toFixed(1) : 0,
        }
      },
      /**
       * What colour the butter actually comes out, in a named room.
       *
       * `look()`'s sibling, and it exists because the complaint it answers has
       * outlived three fixes: "цвет масла до сих пор какой-то серо-жёлтый, а не
       * жёлтый как в оригинале", said twice, months apart. Every previous pass
       * argued about a base colour. `docs/CAMERA-01.md` measured the thing the
       * owner is actually looking at — (132,122,79) and (139,128,87) off their
       * own screen — so the fix has to be judged in those units and in a room
       * like theirs, not by eye on a white desktop.
       *
       * `room` drives `matchRoomLight` directly with a frame's worth of
       * statistics, so a room can be named rather than found: `dark-warm` is a
       * dim tungsten kitchen, which is what the owner has.
       *
       * Reports the MEDIAN of the object's own pixels, sampled from the same
       * inset bounding box `look()` uses, per channel. `bare` hides the shell
       * so the core can be measured on its own, which is the split that says
       * whether the colour on screen is the butter's or the wax's.
       */
      colour: (opts: { room?: keyof typeof ROOMS; bare?: boolean; lift?: number } = {}) => {
        const room = ROOMS[opts.room ?? 'dark-warm']
        const hadShell = scene.shell.batch.visible
        if (opts.bare) scene.shell.batch.visible = false
        // `lift` scales the room's luma on the way in, which is exactly what
        // scaling `ROOM_LIFT` does — the gain is `luma / REFERENCE * LIFT` and
        // nothing else reads luma. So a sweep of this IS a sweep of that
        // constant, without a rebuild between points.
        scene.matchRoomLight(
          room.r,
          room.g,
          room.b,
          room.luma * (opts.lift ?? 1),
          room.dx,
          room.dy,
        )
        scene.syncCore(core)
        scene.shell.sync(sim.frames, sim.shardState)
        scene.resize(canvas.clientWidth || 1280, canvas.clientHeight || 720)
        scene.render()

        const w = 640
        const h = 360
        const off = document.createElement('canvas')
        off.width = w
        off.height = h
        const ctx = off.getContext('2d')!
        ctx.drawImage(canvas, 0, 0, w, h)
        const px = ctx.getImageData(0, 0, w, h).data

        const v = new Vector3()
        let minX = Infinity
        let maxX = -Infinity
        let minY = Infinity
        let maxY = -Infinity
        for (let i = 0; i < core.count; i++) {
          v.set(core.pos[i * 3]!, core.pos[i * 3 + 1]!, core.pos[i * 3 + 2]!)
          scene.turntable.localToWorld(v)
          v.project(scene.camera)
          minX = Math.min(minX, ((v.x + 1) / 2) * w)
          maxX = Math.max(maxX, ((v.x + 1) / 2) * w)
          minY = Math.min(minY, ((1 - v.y) / 2) * h)
          maxY = Math.max(maxY, ((1 - v.y) / 2) * h)
        }
        const inset = 0.12
        const x0 = Math.max(0, Math.round(minX + (maxX - minX) * inset))
        const x1 = Math.min(w - 1, Math.round(maxX - (maxX - minX) * inset))
        const y0 = Math.max(0, Math.round(minY + (maxY - minY) * inset))
        const y1 = Math.min(h - 1, Math.round(maxY - (maxY - minY) * inset))
        const chans: number[][] = [[], [], []]
        for (let y = y0; y <= y1; y++) {
          for (let x = x0; x <= x1; x++) {
            const i = (y * w + x) * 4
            // Fully transparent pixels are the room showing through, not the
            // object — in augmented mode the clear alpha is 0.
            if (px[i + 3]! < 250) continue
            for (let c = 0; c < 3; c++) chans[c]!.push(px[i + c]!)
          }
        }
        scene.shell.batch.visible = hadShell
        const at = (a: number[], p: number): number => {
          if (!a.length) return 0
          a.sort((x, y) => x - y)
          return a[Math.min(a.length - 1, Math.floor(a.length * p))]!
        }
        const r = at(chans[0]!, 0.5)
        const g = at(chans[1]!, 0.5)
        const b = at(chans[2]!, 0.5)
        // The LIT FACE as well as the median. `docs/CAMERA-01.md`'s (132,122,79)
        // is a patch under a marker on the side facing the light, so a median
        // over the whole silhouette — which includes the shaded flank — is the
        // stricter of the two readings and not the same quantity. Both are
        // reported so a comparison can name which it is using.
        const lit = [at(chans[0]!, 0.9), at(chans[1]!, 0.9), at(chans[2]!, 0.9)]
        return {
          room: opts.room ?? 'dark-warm',
          // `matchRoomLight` is a no-op outside the room, so a reading taken in
          // the studio is the studio's and says so rather than looking like a
          // result.
          augmented,
          bare: opts.bare === true,
          r,
          g,
          b,
          gOverR: +(g / Math.max(r, 1)).toFixed(3),
          bOverR: +(b / Math.max(r, 1)).toFixed(3),
          litR: lit[0]!,
          litG: lit[1]!,
          litB: lit[2]!,
          litBOverR: +(lit[2]! / Math.max(lit[0]!, 1)).toFixed(3),
          samples: chans[0]!.length,
        }
      },
      capture: (w = 900, h = 506) => {
        scene.syncCore(core)
        scene.shell.sync(sim.frames, sim.shardState)
        scene.resize(canvas.clientWidth || 1280, canvas.clientHeight || 720)
        scene.render()
        const small = document.createElement('canvas')
        small.width = w
        small.height = h
        small.getContext('2d')!.drawImage(canvas, 0, 0, w, h)
        return small.toDataURL('image/jpeg', 0.8)
      },
      save: async (name = 'capture', w = 900, h = 506) => {
        const hook = (window as unknown as { __butter: { capture: (a: number, b: number) => string } }).__butter
        const res = await fetch('/__capture', {
          method: 'POST',
          headers: { 'x-capture-name': name },
          body: hook.capture(w, h),
        })
        return res.json()
      },
      /**
       * Orbit the camera and save one capture per viewpoint.
       *
       * The shipped camera is a single locked-off macro shot, and judging the
       * scene through it alone has hidden real defects more than once — the
       * tray plane sat 42 mm above the butter and occluded it entirely, and the
       * pick proxy stood where the body used to be. Neither was visible from
       * the front. Anything visual gets checked from every side.
       *
       * Restores the camera before returning, so the game is never left
       * looking somewhere else.
       */
      angles: async (name = 'view', w = 720, h = 405) => {
        const pos = scene.camera.position.clone()

        // Radius from the body, not from the origin: the object sits on a tray
        // well below the world centre. In WORLD space, because the size knob
        // moves the turntable along the view axis and `centroid` answers in the
        // lattice's frame — orbiting a lattice point would swing the camera
        // around a spot the object is not at.
        const target = scene.turntable.localToWorld(core.centroid(new Vector3()))
        const r = pos.distanceTo(target)
        const eye = new Vector3()
        const views: Array<[string, number, number, number]> = [
          // label, azimuth deg, elevation deg, fov
          ['front', 0, 12, 16],
          ['front-wide', 0, 12, 34],
          ['right', 90, 12, 16],
          ['back', 180, 12, 16],
          ['left', 270, 12, 16],
          ['top', 0, 85, 24],
          ['bottom', 0, -70, 24],
          ['three-quarter', 40, 28, 20],
        ]

        const saved: string[] = []
        const seen = new Set<number>()
        for (const [label, az, el, f] of views) {
          const a = (az * Math.PI) / 180
          const e = (el * Math.PI) / 180
          // Through overrideView, NOT by setting the camera directly. `save`
          // calls `capture`, which calls `resize`, which calls `applyLens`,
          // which puts the camera back on the locked-off shot — so the direct
          // version wrote eight byte-identical copies of the front view, and
          // the tool for finding what one viewpoint hides could not see past
          // one viewpoint.
          eye.set(
            target.x + r * Math.cos(e) * Math.sin(a),
            target.y + r * Math.sin(e),
            target.z + r * Math.cos(e) * Math.cos(a),
          )
          scene.overrideView(eye, target, f)
          const hook = (window as unknown as {
            __butter: { capture: (w: number, h: number) => string }
          }).__butter
          // Captured here rather than through `save` so the pixels can be
          // fingerprinted on the way past — see the check below.
          const url = hook.capture(w, h)
          let hash = 0
          for (let i = 0; i < url.length; i += 7) {
            hash = (hash * 31 + url.charCodeAt(i)) | 0
          }
          seen.add(hash)
          await fetch('/__capture', {
            method: 'POST',
            headers: { 'x-capture-name': `${name}-${label}` },
            body: url,
          })
          saved.push(`${name}-${label}`)
        }

        scene.clearView()

        // THE SELF-CHECK, and it is the durable half of the fix.
        //
        // This helper failing silently is worse than it not existing: a session
        // that believes it has looked from eight sides and has actually seen
        // one, eight times, will sign off on defects that are invisible from
        // the front, which is exactly the class of bug this exists to catch.
        // Eight viewpoints of a lit, asymmetric object cannot hash alike.
        if (seen.size <= 1) {
          throw new Error(
            `angles(): all ${views.length} captures are identical — the camera is not ` +
              `moving. Something is re-asserting the lens between the move and the ` +
              `render (scene.overrideView is meant to prevent exactly that).`,
          )
        }
        return saved
      },
    },
  })
}
