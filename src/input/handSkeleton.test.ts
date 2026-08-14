/**
 * The hand as a body, gated on landmarks a camera actually produced.
 *
 * Every number in this file was taken through `HandInputModel` ->
 * `HandContactMapper` -> `CoreLattice` + `ShellSim`, driven by
 * `fixtures/hands-real.json` — the owner's own two sessions. Synthetic hands are
 * useless here twice over: `makeHand()` leaves every PIP and DIP landmark
 * sitting on the hand's centre, so a skeleton built from one is not a hand at
 * all, and its metric pose is a single canonical palm whose openness never
 * moves (`realCapture.test.ts` measures both).
 *
 * WHICH LENS, and it splits this file. The owner played the 414 mm frame; the
 * 817 mm one ships. Contacts are screen-space rays onto the object's plane, so
 * every count here depends on which — and the two say different things:
 *
 *   - at 414 mm a resting hand IS a squeeze, because an adult thumb-to-middle
 *     span is 100-120 mm and the stick was modelled 115 mm wide. That is the
 *     "только я навожу руку — сразу масло ломается" report, and it reproduces.
 *   - at 817 mm the single-hand caliper barely fires at all. `NEXT.md` §4
 *     measured 0 frames of 7953 reaching `squeeze` there. So the shipped build
 *     errs the other way and the hand mostly does nothing.
 *
 * Both are the same defect seen from two sides: a hand that is either inert or
 * a stamp. This file gates the shape of the touch, which is what changed. The
 * caliper's reach at the wide lens is gesture work and is deliberately NOT
 * fixed here.
 */
import { Vector3 } from 'three'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { BUTTER_SQUISHY, HARD_WAX } from '../materials/presets'
import { CoreLattice, FLOATING_CORE, PHYSICS_DT, type SphereContact } from '../sim3d/core'
import { Shell } from '../sim3d/shell'
import { ShellSim } from '../sim3d/shellSim'
import { DEFAULT_STICK } from '../sim3d/stickGeometry'
import type { CaptureFrame, LandmarkCapture } from './capture'
import { GRAB_LATCH } from './grabLatch'
import { HandContactMapper } from './handContacts'
import { HandInputModel } from './handModel'
import { handDrawnPixels, solidHandGeometry } from './handOverlay'
import { handOpenness } from './handPose'
import { FINGER_BONES, HAND_BONES, PALM_BONES } from './handSkeleton'
import type { HandFrame } from './handWorker'
import { LANDMARK_COUNT, LM } from './landmarks'
import { augmentedRig, LENSES } from './replayHarness'
import { makeHand } from './testing'
import { lcg } from '../sim3d/rng'

interface Fixture {
  videoWidth: number
  videoHeight: number
  windows: Record<string, { frames: LandmarkCapture['frames'] }>
}
const FIXTURE: Fixture = JSON.parse(
  readFileSync('src/input/fixtures/hands-real.json', 'utf8'),
) as Fixture

/** The app's viewport, which is what `handModel.aspect` is set to. */
const ASPECT = 16 / 9

/** Every real hand in the fixture, sorted by how open it is. */
function realHands(): Array<{ h: CaptureFrame['hands'][number]; openness: number }> {
  const out: Array<{ h: CaptureFrame['hands'][number]; openness: number }> = []
  for (const w of Object.values(FIXTURE.windows)) {
    for (const f of w.frames) {
      for (const h of f.hands) out.push({ h, openness: handOpenness(Float32Array.from(h.world)) })
    }
  }
  return out.sort((a, b) => a.openness - b.openness)
}
const HANDS = realHands()
/** The most open real palm in the recording, openness 2.08. */
const OPEN = HANDS[HANDS.length - 1]!
/** Upper-quartile openness, 1.55 — a hand that is not doing anything. */
const RELAXED = HANDS[Math.floor(HANDS.length * 0.75)]!

function palmPoint(h: CaptureFrame['hands'][number]): { x: number; y: number } {
  return {
    x: (h.landmarks[LM.WRIST * 3]! + h.landmarks[LM.MIDDLE_MCP * 3]!) / 2,
    y: (h.landmarks[LM.WRIST * 3 + 1]! + h.landmarks[LM.MIDDLE_MCP * 3 + 1]!) / 2,
  }
}

/** The same real hand, moved so its palm lands at (x, y) and turned by `turn`. */
function placed(
  h: CaptureFrame['hands'][number],
  x: number,
  y: number,
  turn = 0,
  handedness: 'Left' | 'Right' = 'Right',
): HandFrame {
  const c = palmPoint(h)
  const cos = Math.cos(turn)
  const sin = Math.sin(turn)
  const lm = new Float32Array(LANDMARK_COUNT * 3)
  for (let i = 0; i < LANDMARK_COUNT; i++) {
    const dx = h.landmarks[i * 3]! - c.x
    const dy = h.landmarks[i * 3 + 1]! - c.y
    lm[i * 3] = x + dx * cos - dy * sin
    lm[i * 3 + 1] = y + dx * sin + dy * cos
    lm[i * 3 + 2] = h.landmarks[i * 3 + 2]!
  }
  return { handedness, score: h.score, landmarks: lm, world: Float32Array.from(h.world) }
}

interface Run {
  contacts: SphereContact[][]
  peak: number
  framesWithAny: number
}

/** Drive the real mapper over a scripted sequence of real hands, at 60 Hz. */
function drive(
  script: HandFrame[][],
  lens: (typeof LENSES)[keyof typeof LENSES],
  plateJaw = true,
): Run {
  const { camera, target } = augmentedRig(ASPECT, lens)
  const model = new HandInputModel(GRAB_LATCH)
  model.aspect = ASPECT
  const mapper = new HandContactMapper()
  mapper.plateJaw = plateJaw
  const contacts: SphereContact[][] = []
  let t = 0
  for (const hands of script) {
    model.update(hands, t)
    contacts.push(mapper.map(model.sample(t), camera, target, ASPECT, t).contacts)
    t += 1000 / 60
  }
  return {
    contacts,
    peak: Math.max(0, ...contacts.map((c) => c.length)),
    framesWithAny: contacts.filter((c) => c.length > 0).length,
  }
}

function buildSim() {
  const rng = lcg(4242)
  const shell = new Shell({ shape: DEFAULT_STICK, coating: HARD_WAX, shardCount: 150, random: rng })
  const core = new CoreLattice(DEFAULT_STICK, BUTTER_SQUISHY, FLOATING_CORE)
  const sim = new ShellSim(shell, DEFAULT_STICK, HARD_WAX, core)
  sim.settle()
  sim.rebaseline()
  return { core, sim }
}

/** Bonds the real shell opens under a recorded contact stream, over `seconds`. */
function bondsOpened(run: Run, from: number, seconds: number): number {
  const { core, sim } = buildSim()
  const before = sim.openBondCount
  const steps = Math.round(seconds / PHYSICS_DT)
  for (let i = 0; i < steps; i++) {
    core.step(PHYSICS_DT, run.contacts[Math.min(run.contacts.length - 1, from + (i >> 1))]!)
    sim.step(PHYSICS_DT)
  }
  return sim.openBondCount - before
}

/** Closest point on a contact's segment to `p`. A sphere returns its centre. */
function nearestOn(c: SphereContact, px: number, py: number, pz: number): [number, number, number] {
  if (c.bx === undefined) return [c.x, c.y, c.z]
  const ex = c.bx - c.x
  const ey = c.by! - c.y
  const ez = c.bz! - c.z
  const ee = ex * ex + ey * ey + ez * ez
  if (ee < 1e-14) return [c.x, c.y, c.z]
  let t = ((px - c.x) * ex + (py - c.y) * ey + (pz - c.z) * ez) / ee
  t = t < 0 ? 0 : t > 1 ? 1 : t
  return [c.x + ex * t, c.y + ey * t, c.z + ez * t]
}

/**
 * How wide, ALONG THE STICK, is the region of the body a contact set touches.
 *
 * Measured on the primitives against the resting lattice, not on displacement.
 * Displacement is the wrong instrument here and it was tried first: a balanced
 * pair squeezing a free-floating body moves every one of the 425 nodes, so
 * "nodes that moved" reads 425 and 115 mm of a 115 mm stick whatever shape did
 * the pressing.
 */
function patchAlongStickMm(contacts: readonly SphereContact[]): number {
  const rest = new CoreLattice(DEFAULT_STICK, BUTTER_SQUISHY, FLOATING_CORE)
  let lo = Infinity
  let hi = -Infinity
  for (let i = 0; i < rest.count; i++) {
    const x = rest.pos[i * 3]!
    const y = rest.pos[i * 3 + 1]!
    const z = rest.pos[i * 3 + 2]!
    for (const c of contacts) {
      const [nx, ny, nz] = nearestOn(c, x, y, z)
      if (Math.hypot(x - nx, y - ny, z - nz) >= c.radius) continue
      lo = Math.min(lo, x)
      hi = Math.max(hi, x)
      break
    }
  }
  return Number.isFinite(lo) ? (hi - lo) * 1000 : 0
}

/** 1 s of an open palm travelling from the edge of frame onto the object. */
const approach = (): HandFrame[][] =>
  Array.from({ length: 60 }, (_, i) => [placed(OPEN.h, 0.95 + (0.5 - 0.95) * (i / 59), 0.5)])

/** Open wide over the object, then let the hand fall back to rest on it. */
const openThenRelax = (): HandFrame[][] => [
  ...Array.from({ length: 30 }, () => [placed(OPEN.h, 0.5, 0.5)]),
  ...Array.from({ length: 60 }, () => [placed(RELAXED.h, 0.5, 0.5)]),
]

/** Two open palms either side of the stick, opened wide and then closed on it. */
const roll = (turn: number): HandFrame[][] => [
  ...Array.from({ length: 30 }, () => [
    placed(OPEN.h, 0.5, 0.34, turn),
    placed(OPEN.h, 0.5, 0.66, turn, 'Left'),
  ]),
  ...Array.from({ length: 60 }, () => [
    placed(OPEN.h, 0.5, 0.475, turn),
    placed(OPEN.h, 0.5, 0.525, turn, 'Left'),
  ]),
]

describe('a hand brought near the butter is not a dozen presses', () => {
  it('makes no contact at all while it is only approaching', () => {
    // The gate as briefed, and it is worth saying plainly that it ALREADY read
    // zero before any of this: an open hand travelling onto the object never
    // closes on it, so the caliper reaches `ready` and stops there. The "twelve
    // presses" of the brief is the DESIGN's ceiling — two hands, two caliper
    // pairs, two spheres each, plus four palm balls for the roll — not what a
    // real hand produced. On the owner's own landmarks the observed peak was 4.
    //
    // Kept as a ratchet, not as evidence of a fix: the hand gained fifteen more
    // colliders in this change and this is what says none of them started
    // touching things on their own. It caught its second job later — the plate
    // jaw runs here too, and a jaw whose face is any of sixteen landmarks is
    // exactly the kind of thing that starts pressing on approach. It does not:
    // both lenses still read 0 frames with any contact at all.
    for (const lens of [LENSES.narrow, LENSES.wide]) {
      const run = drive(approach(), lens)
      expect(run.peak).toBeLessThan(6)
      expect(run.framesWithAny).toBe(0)
    }
  })

  it('does not press harder for having a second jaw', () => {
    // The plate jaw's own guard, on the pose that is not a gesture: open a hand
    // over the butter and let it relax. `NEXT.md` §4 measured that pose at 57
    // bonds in the first second before the hand had bones and 15 after, and
    // this is where a jaw made of the whole hand would show up if it had made
    // a resting hand into a press.
    //
    // Measured over the first second at the 414 mm lens, which is the harsher
    // of the two here because a relaxed hand at that lens IS a caliper closure
    // (§4: a 100-120 mm resting span against a 115 mm stick).
    // 24 bonds either way, to the bond. The plate jaw runs only when no
    // fingertip pair is squeezing, and on this pose one always is, so what
    // this really gates is that the second jaw never takes a turn it should
    // not have — which is the failure mode of a fallback.
    const pairs = bondsOpened(drive(openThenRelax(), LENSES.narrow, false), 30, 1)
    const both = bondsOpened(drive(openThenRelax(), LENSES.narrow, true), 30, 1)
    expect(both).toBe(pairs)
    expect(both).toBeLessThan(30)
  })

  it('opens no bonds in the first second of that approach', () => {
    for (const lens of [LENSES.narrow, LENSES.wide]) {
      expect(bondsOpened(drive(approach(), lens), 0, 1)).toBe(0)
    }
  })

  it('still breaks the shell far less when the hand really does close on it', () => {
    // THE measurement this change is for, and the one that moved.
    //
    // The pose is not a gesture the player chose: `NEXT.md` §4 records that an
    // adult thumb-to-middle span is 100-120 mm against a 115 mm stick, so
    // opening a hand over the butter and letting it relax IS a full-authority
    // caliper squeeze. Same landmarks, same closure, same imposed depth, only
    // the shape delivering it changed — two 11 mm balls became two three-bone
    // fingers.
    //
    // Measured over the first second, 414 mm lens: 57 bonds before, 15 after.
    // The mechanism is in `core.test.ts` — "spreads the same press along its
    // length" — and it is the peak that breaks bonds, not the total.
    const run = drive(openThenRelax(), LENSES.narrow)
    expect(run.framesWithAny).toBeGreaterThan(40)
    expect(bondsOpened(run, 30, 1)).toBeLessThan(30)
  })

  it('has not simply gone inert, which is the cheap way to pass the two above', () => {
    // A hand that touches nothing passes every gate on this page. Both of the
    // gestures that press must still press, and must still be pressing at the
    // END of the gesture rather than having flickered once in the middle.
    for (const [label, run] of [
      ['relax', drive(openThenRelax(), LENSES.narrow)],
      ['roll', drive(roll(0), LENSES.wide)],
    ] as const) {
      expect(run.framesWithAny, label).toBeGreaterThan(30)
      const tail = run.contacts.slice(-20)
      expect(tail.every((c) => c.length > 0), label).toBe(true)
    }
  })

  it('costs the onset what the closure filter was measured to cost, and no more', () => {
    // The other half of the same gate, and it is here because `settle` buys its
    // suppression WITH this. Both scripts are step changes — the hand teleports
    // from open to closed between two frames — so these are the worst onsets
    // the filter can produce, not typical ones.
    //
    // Measured, and the sweep behind the choice is beside `CLOSURE_TAU_MS`:
    //
    //   tau     0 ms   90 ms (ships)   250 ms
    //   relax   83 ms  183 ms          300 ms
    //   roll   283 ms  400 ms          717 ms
    //
    // 283 ms of the roll's onset is not the filter at all — it is the One Euro
    // filter in `handModel.ts` delivering a teleported palm — so the filter's
    // own share is the 100-117 ms difference in both cases.
    // From the frame the hand closes on, not from the start of the script —
    // both scripts spend their first 30 frames open, and counting those in
    // would measure the lead-in.
    const CLOSES_AT = 30
    const onset = (run: Run): number => {
      const i = run.contacts.slice(CLOSES_AT).findIndex((c) => c.length > 0)
      return i < 0 ? Infinity : (i * 1000) / 60
    }
    expect(onset(drive(openThenRelax(), LENSES.narrow))).toBeLessThanOrEqual(200)
    expect(onset(drive(roll(0), LENSES.wide))).toBeLessThanOrEqual(450)
  })
})

describe('the palm is a surface and a finger is a rod', () => {
  it('prints a patch that turns when the hand turns', () => {
    // "Ладонь — поверхность, а не точка." The discriminating property is not
    // the patch's SIZE — a 28 mm ball already prints 43 mm across a 115 mm
    // stick — it is that a ball has no orientation. Measured on the same two
    // palms rolling the same stick at the shipped lens, turning the hands
    // through 90 degrees:
    //
    //   fingers across the stick   before 43.1 mm   after  57.5 mm
    //   fingers along the stick    before 43.1 mm   after 115.0 mm
    //
    // Before, identical to the digit, because the palm was one sphere on the
    // palm centre and a sphere is the same from every side.
    const across = drive(roll(0), LENSES.wide)
    const along = drive(roll(Math.PI / 2), LENSES.wide)
    const last = (r: Run) => r.contacts.filter((c) => c.length > 0).at(-1) ?? []

    const wAcross = patchAlongStickMm(last(across))
    const wAlong = patchAlongStickMm(last(along))
    expect(wAcross).toBeGreaterThan(30)
    expect(wAlong).toBeGreaterThan(30)
    // The whole point: it followed the hand.
    expect(wAlong).toBeGreaterThan(wAcross * 1.5)
  })

  it('is built from bones, not from a bag of points', () => {
    expect(HAND_BONES.length).toBe(20)
    expect(FINGER_BONES.flat().length).toBe(15)
    expect(PALM_BONES.length).toBe(5)
    // Every finger's chain runs tip-ward without gaps, or a "finger" is three
    // disconnected sticks.
    for (const finger of FINGER_BONES) {
      for (let i = 1; i < finger.length; i++) expect(finger[i]!.a).toBe(finger[i - 1]!.b)
    }
    // The palm plate is closed: every spar shares an end with another, so there
    // is no floating bar hanging off the hand.
    const ends = PALM_BONES.flatMap((b) => [b.a, b.b])
    for (const b of PALM_BONES) {
      expect(ends.filter((e) => e === b.a).length + ends.filter((e) => e === b.b).length).toBeGreaterThan(2)
    }
  })

  it('emits capsules, and every one of them has a length', () => {
    const run = drive(roll(0), LENSES.wide)
    const contacts = run.contacts.filter((c) => c.length > 0).at(-1) ?? []
    expect(contacts.length).toBeGreaterThan(0)
    const capsules = contacts.filter((c) => c.bx !== undefined)
    expect(capsules.length).toBeGreaterThan(0)
    for (const c of capsules) {
      expect(Math.hypot(c.bx! - c.x, c.by! - c.y, c.bz! - c.z)).toBeGreaterThan(0.001)
      // A bone thicker than it is long is a ball wearing a costume.
      expect(c.radius).toBeLessThan(Math.hypot(c.bx! - c.x, c.by! - c.y, c.bz! - c.z) * 3)
    }
  })
})

describe('the hand is drawn in the mode that ships', () => {
  const VIEW = { w: 1280, h: 720 }

  /** A real hand, through the same stage mapping `HandInputModel` produces. */
  function stageHand(h: CaptureFrame['hands'][number]): { points: Float32Array } {
    const points = new Float32Array(LANDMARK_COUNT * 2)
    for (let i = 0; i < LANDMARK_COUNT; i++) {
      points[i * 2] = (1 - 2 * h.landmarks[i * 3]!) * ASPECT
      points[i * 2 + 1] = 1 - 2 * h.landmarks[i * 3 + 1]!
    }
    return { points }
  }

  it('covers real pixels, where it used to cover none', () => {
    // It read 0 before, and the zero was one CSS rule:
    // `#camera-panel.ar #camera-overlay { display: none }`. Confirmed frame by
    // frame — `docs/CAMERA-01.md` Q1, "the panel does not appear on a single
    // frame of either recording" — against "целиться нормально невозможно".
    const capsules = solidHandGeometry(stageHand(OPEN.h), VIEW.w, VIEW.h, ASPECT)
    expect(capsules.length).toBe(20)
    const px = handDrawnPixels(capsules, VIEW.w, VIEW.h)
    expect(px).toBeGreaterThan(0)
    // And enough of them to aim with. A hand is roughly a fifth of the frame
    // wide at the shipped lens, so a hand covering under half a per cent of the
    // screen would be a hairline again.
    expect(px / (VIEW.w * VIEW.h)).toBeGreaterThan(0.005)
  })

  it('is not switched off again by a stylesheet', () => {
    // The only reason the room drew no hand for its whole life was one CSS
    // rule, and no test in this repo reads CSS — so the drawing code was
    // correct, green and invisible at the same time. This is a text gate on the
    // one file that can do that again.
    //
    // IT MOVED. The solid hand used to be painted onto the camera panel's own
    // overlay, so the rule to watch was the room's `display: none` on it. Since
    // the genre change it is painted onto `#hand-layer`, a full-viewport canvas
    // that draws in BOTH modes — because with the webcam demoted to a corner
    // inset there is nothing else on screen saying where the player is
    // reaching, and a hand that depends on which room you are in is exactly the
    // conditional this test exists to forbid.
    const html = readFileSync('index.html', 'utf8')
    // Comments stripped first. This file explains at length what the rules are
    // for, and every selector named in that prose would otherwise read as a
    // rule — the check below found itself matching a sentence.
    const css = html.replace(/\/\*[\s\S]*?\*\//g, '')
    const layer = /#hand-layer\s*\{([^}]*)\}/.exec(css)?.[1] ?? ''
    expect(layer).not.toBe('')
    expect(layer).not.toMatch(/display:\s*none/)
    expect(layer).not.toMatch(/visibility:\s*hidden/)
    // And nothing may re-hide it under a class or a mode either. `SceneHands`
    // shows and hides by drawing or clearing; an empty canvas is invisible on
    // its own and the stylesheet is kept out of the decision entirely.
    for (const [, body] of css.matchAll(/#hand-layer[^{}]*\{([^}]*)\}/g)) {
      expect(body).not.toMatch(/display:\s*none|visibility:\s*hidden/)
    }

    // THERE MUST BE NO MIRROR HERE, and the reason is a defect the old
    // convention shipped. The layer used to carry `scaleX(-1)` and
    // `solidHandGeometry` painted at ((1 - ndc.x) / 2) * w to compose with it.
    // The composition put the hand in the right PLACE and drew it as its own
    // MIRROR IMAGE — bend the index finger and the picture bends the other way.
    // Reported as "правая рука зеркальная, я сгибаю палец, а он сгибает её в
    // другую сторону".
    //
    // The mapping is now ((ndc.x + 1) / 2) * w directly: the same screen
    // position, arrived at without flipping the drawing. A `scaleX(-1)` on top
    // of that would mirror it straight back.
    expect(layer).not.toMatch(/transform:\s*scaleX\(-1\)/)

    // And the layering, which is the other way to lose it: the hand belongs
    // over the object's canvas, or the butter hides it at the moment of
    // contact. The panel must still not form a stacking context, so its video
    // can sit under `#scene` while the panel itself is full bleed.
    const z = (selector: string): number => {
      const rule = new RegExp(`${selector}\\s*\\{[^}]*?z-index:\\s*(\\d+)`, 's').exec(html)
      return rule ? Number(rule[1]) : NaN
    }
    expect(z('#camera-panel\\.ar video')).toBeLessThan(z('#scene'))
    expect(z('#hand-layer')).toBeGreaterThan(z('#scene'))
    // Verified in a browser: panel z-index `auto`, video 1, #scene 2, hand
    // layer 3, and nothing else on the panel (opacity, transform, filter,
    // contain, isolation) forcing a context.
    expect(/#camera-panel\.ar\s*\{[^}]*z-index/s.test(html)).toBe(false)
  })

  it('draws the hand exactly where the contact for it is computed', () => {
    // The alignment claim, as arithmetic. `HandContactMapper.onPlane` raycasts
    // through NDC (sx / aspect, sy); the drawing maps the same landmark to
    // ((1 - sx / aspect) / 2) * w and the canvas mirrors it. Those compose to
    // the screen position of that NDC, which is why this needs no calibration
    // in either mode and at any window shape.
    //
    // This gates the CONVENTION, not just the result, and it did its job: the
    // convention CHANGED on 2026-08-14, because composing a mirrored paint with
    // a mirrored canvas drew the hand backwards, and this test is one of the
    // three places the change had to be declared. The other two are the
    // `SceneHands` class header and the stylesheet.
    const hand = stageHand(OPEN.h)
    const capsules = solidHandGeometry(hand, VIEW.w, VIEW.h, ASPECT)
    expect(capsules.length).toBe(HAND_BONES.length)
    for (let b = 0; b < HAND_BONES.length; b++) {
      const bone = HAND_BONES[b]!
      const drawn = capsules[b]!
      for (const [lm, paintedX, paintedY] of [
        [bone.a, drawn.ax, drawn.ay],
        [bone.b, drawn.bx, drawn.by],
      ] as const) {
        const ndcX = hand.points[lm * 2]! / ASPECT
        const ndcY = hand.points[lm * 2 + 1]!
        // No mirror anywhere now, so what is painted IS what lands on screen.
        // It must equal the screen position of the NDC the raycast uses; screen
        // y runs the other way from NDC y and never carried a mirror.
        expect(paintedX).toBeCloseTo(((ndcX + 1) / 2) * VIEW.w, 6)
        expect(paintedY).toBeCloseTo(((1 - ndcY) / 2) * VIEW.h, 6)
      }
    }
  })

  it('draws the same twenty capsules the physics collides with', () => {
    // If these two ever come apart, the player is aiming with a picture of
    // something that is not what touches the butter — which is the failure the
    // overlay exists to prevent.
    const capsules = solidHandGeometry(stageHand(OPEN.h), VIEW.w, VIEW.h, ASPECT)
    expect(capsules.length).toBe(HAND_BONES.length)
    // Bone radii scale with the hand rather than being fixed, so a hand further
    // from the lens draws thinner. Same ratio the contacts use.
    const half = solidHandGeometry(
      {
        points: Float32Array.from(stageHand(OPEN.h).points, (v, i) => (i % 2 === 0 ? v / 2 : v / 2)),
      },
      VIEW.w,
      VIEW.h,
      ASPECT,
    )
    expect(half[0]!.r).toBeLessThan(capsules[0]!.r)
  })

  it('refuses to draw a hand it cannot measure', () => {
    // `makeHand()` puts every PIP and DIP on the hand's centre, so a skeleton
    // built from one is bones of zero length in a heap. It still must not
    // produce a smear at the origin, and a hand with no landmarks at all must
    // draw nothing rather than a blob in the corner.
    expect(solidHandGeometry({ points: new Float32Array(42) }, VIEW.w, VIEW.h, ASPECT)).toHaveLength(0)
    expect(solidHandGeometry({ points: new Float32Array(8) }, VIEW.w, VIEW.h, ASPECT)).toHaveLength(0)
    const synthetic = makeHand({ cx: 0.5, cy: 0.5, scale: 0.15, pinchRatio: 1 })
    const points = new Float32Array(LANDMARK_COUNT * 2)
    for (let i = 0; i < LANDMARK_COUNT; i++) {
      points[i * 2] = (1 - 2 * synthetic.landmarks[i * 3]!) * ASPECT
      points[i * 2 + 1] = 1 - 2 * synthetic.landmarks[i * 3 + 1]!
    }
    // It draws — the wrist and the middle knuckle are real in a synthetic hand
    // — but this is exactly the fixture whose bones are a lie, and the gates
    // above are on real landmarks for that reason.
    expect(solidHandGeometry({ points }, VIEW.w, VIEW.h, ASPECT).length).toBe(20)
  })
})

describe('nothing that fed spheres has changed', () => {
  it('leaves the mouse path a sphere', () => {
    // `main.ts` builds one contact with no `bx`, and `core.test.ts` gates that
    // such a contact is bit-for-bit the old code. This is the other half: a
    // hand with no landmarks behind its fingertips — which is every gesture
    // test written before this change — must still produce contacts.
    const tip = (x: number, y: number, f: number) => ({
      x,
      y,
      vx: 0,
      vy: 0,
      press: 0,
      radius: 0.05,
      handIndex: 0,
      fingerIndex: f,
    })
    const { camera, target } = augmentedRig(ASPECT, LENSES.narrow)
    const mapper = new HandContactMapper()
    const frameAt = (gap: number) => {
      const fingertips = [
        tip(0, gap / 2, 0),
        tip(0, -gap / 2, 1),
        tip(0, -gap / 2, 2),
        tip(0.5, 0.5, 3),
        tip(0.5, 0.6, 4),
      ]
      return {
        hands: [
          {
            index: 0,
            handedness: 'Right' as const,
            points: new Float32Array(42),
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
    }
    mapper.map(frameAt(1.4), camera, target, ASPECT, 16)
    // Held for a quarter of a second, because closure is filtered now and the
    // one-frame close this used to do is 3.8 m/s of fingertip travel. See
    // `CLOSURE_TAU_MS`.
    let closed = mapper.map(frameAt(0.05), camera, target, ASPECT, 33)
    for (let t = 50; t < 300; t += 1000 / 60) {
      closed = mapper.map(frameAt(0.05), camera, target, ASPECT, t)
    }
    expect(closed.contacts.length).toBeGreaterThan(0)
    // Spheres, because there are no bones to build a finger out of.
    expect(closed.contacts.every((c) => c.bx === undefined)).toBe(true)
  })

  it('sizes a bone from the hand it belongs to, not from a constant', () => {
    // The fixed 11 mm fingertip was the same 11 mm for a hand at arm's length
    // and a hand against the lens, because the projection onto the object's
    // plane already shrinks the hand and the radius did not follow. Two runs of
    // the same pose at two lenses: the wide one projects the hand about twice
    // as large, so its bones must be about twice as thick.
    const near = drive(roll(0), LENSES.wide)
    const far = drive(roll(0), LENSES.narrow)
    // CAPSULES only. Reading `Math.max` over every contact answered 28.0 mm at
    // both lenses, because the roll's two view-axis balls were still a
    // constant — which is the defect this measurement then found and fixed,
    // rather than a flaw in the gate. They scale with the hand now too.
    const radiusOf = (r: Run) =>
      Math.max(
        0,
        ...(r.contacts.filter((c) => c.length > 0).at(-1) ?? [])
          .filter((c) => c.bx !== undefined)
          .map((c) => c.radius),
      )
    expect(radiusOf(near)).toBeGreaterThan(radiusOf(far) * 1.5)
  })
})

/** Kept so the import is used even if a gate above is ever narrowed. */
void Vector3
