/**
 * The body walks toward the camera, and since the size knob landed that axis is
 * how big the butter looks.
 *
 * THIS GATES A DEFECT, NOT A FIX. `pinDepth` ships OFF — its docblock says what
 * it costs — so what is asserted here is that the drift is real, that it is the
 * size of the size knob, and that the flag removes it. Whoever turns the flag
 * on inherits a passing test; whoever makes the drift go away by another route
 * gets a failing one and should read this file before deleting it.
 *
 * Driven by the owner's own recorded landmarks through the real
 * `HandContactMapper` rather than by synthetic contacts: the drift was produced
 * by ordinary squeezes and would not show up in a scripted pair of spheres.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { BUTTER_SQUISHY, HARD_WAX } from '../materials/presets'
import type { CaptureFrame, LandmarkCapture } from '../input/capture'
import { GRAB_LATCH } from '../input/grabLatch'
import { HandContactMapper } from '../input/handContacts'
import { HandInputModel } from '../input/handModel'
import { handOpenness } from '../input/handPose'
import type { HandFrame } from '../input/handWorker'
import { LANDMARK_COUNT, LM } from '../input/landmarks'
import { augmentedRig, LENSES } from '../input/replayHarness'
import { CoreLattice, FLOATING_CORE, PHYSICS_DT, type SphereContact } from './core'
import { Shell } from './shell'
import { ShellSim } from './shellSim'
import { DEFAULT_STICK } from './stickGeometry'

interface Fixture {
  videoWidth: number
  videoHeight: number
  windows: Record<string, { frames: LandmarkCapture['frames'] }>
}
const FIXTURE: Fixture = JSON.parse(
  readFileSync('src/input/fixtures/hands-real.json', 'utf8'),
) as Fixture
const ASPECT = 16 / 9

function realHands(): Array<CaptureFrame['hands'][number]> {
  const out: Array<{ h: CaptureFrame['hands'][number]; openness: number }> = []
  for (const w of Object.values(FIXTURE.windows)) {
    for (const f of w.frames) {
      for (const h of f.hands) out.push({ h, openness: handOpenness(Float32Array.from(h.world)) })
    }
  }
  out.sort((a, b) => a.openness - b.openness)
  return out.map((x) => x.h)
}
const HANDS = realHands()
/** The most open real palm in the recording, and the most closed real fist. */
const OPEN = HANDS[HANDS.length - 1]!
const SHUT = HANDS[0]!

/** The same real hand, moved so its palm lands at (x, y). */
function placed(h: CaptureFrame['hands'][number], x: number, y: number): HandFrame {
  const cx = (h.landmarks[LM.WRIST * 3]! + h.landmarks[LM.MIDDLE_MCP * 3]!) / 2
  const cy = (h.landmarks[LM.WRIST * 3 + 1]! + h.landmarks[LM.MIDDLE_MCP * 3 + 1]!) / 2
  const lm = new Float32Array(LANDMARK_COUNT * 3)
  for (let i = 0; i < LANDMARK_COUNT; i++) {
    lm[i * 3] = x + h.landmarks[i * 3]! - cx
    lm[i * 3 + 1] = y + h.landmarks[i * 3 + 1]! - cy
    lm[i * 3 + 2] = h.landmarks[i * 3 + 2]!
  }
  return { handedness: 'Right', score: h.score, landmarks: lm, world: Float32Array.from(h.world) }
}

/** Open over the object, close on it, hold. Six times, the way a player does. */
function squeezes(n: number): HandFrame[][] {
  const out: HandFrame[][] = []
  for (let k = 0; k < n; k++) {
    for (let i = 0; i < 20; i++) out.push([placed(OPEN, 0.5, 0.5)])
    for (let i = 0; i < 40; i++) out.push([placed(SHUT, 0.5, 0.5)])
  }
  return out
}

function centroidZ(core: CoreLattice): number {
  let z = 0
  for (let i = 0; i < core.count; i++) z += core.pos[i * 3 + 2]!
  return z / core.count
}

/** Six squeezes through the real mapper. Returns the centroid's travel, mm. */
function driftMm(pinDepth: boolean): { final: number; worst: number } {
  const { camera, target } = augmentedRig(ASPECT, LENSES.wide)
  const model = new HandInputModel(GRAB_LATCH)
  model.aspect = ASPECT
  const mapper = new HandContactMapper()

  let s = 4242 >>> 0
  const rng = (): number => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
  const shell = new Shell({ shape: DEFAULT_STICK, coating: HARD_WAX, shardCount: 150, random: rng })
  const core = new CoreLattice(DEFAULT_STICK, BUTTER_SQUISHY, { ...FLOATING_CORE, pinDepth })
  const sim = new ShellSim(shell, DEFAULT_STICK, HARD_WAX, core)
  sim.settle()
  sim.rebaseline()

  let t = 0
  let worst = 0
  for (const hands of squeezes(6)) {
    model.update(hands, t)
    const contacts: SphereContact[] = mapper.map(model.sample(t), camera, target, ASPECT, t).contacts
    // Two 120 Hz substeps per 60 Hz frame, as the app runs it.
    for (let k = 0; k < 2; k++) {
      core.step(PHYSICS_DT, contacts)
      sim.step(PHYSICS_DT)
    }
    t += 1000 / 60
    const z = centroidZ(core)
    if (Math.abs(z) > Math.abs(worst)) worst = z
  }
  return { final: centroidZ(core) * 1000, worst: worst * 1000 }
}

describe('the butter walks toward the camera, and the pin would stop it', () => {
  it('is held on its plane when pinDepth is on', () => {
    // Measured: final +0.05 mm, worst excursion under 2. The body still
    // squashes and bulges in depth — only the centre of mass is held.
    const pinned = driftMm(true)
    expect(Math.abs(pinned.final)).toBeLessThan(1)
    expect(Math.abs(pinned.worst)).toBeLessThan(2)
  })

  it('drifts 80 mm as it ships, which is a 15 % size change nobody asked for', () => {
    // THE measurement, and the one that matters while the flag is off. The
    // "before" is taken live from the same script through the same code with
    // one config flag flipped, rather than quoted from a comment — a caliper
    // number that flattered a change turned out to be a broken harness twice in
    // one session, and this file was written after that.
    //
    // Measured without the pin: +79.98 mm, monotone — 0.66 at one second, then
    // 28.4, 60.6, 77.2, 79.6. Per stage, `core.step` accounts for all of it and
    // `sim.step` for exactly 0.00.
    //
    // Not a leak: `CoreConfig.balanceMomentum` fixes the one real leak in the
    // contact balance and this barely moves, 79.98 to 68.1. It is an
    // INSTABILITY. Bones are flattened onto the object's mid-depth plane, the
    // stick is 30 mm thick, so a ~10 mm finger capsule sits inside the butter —
    // and a body impaled on a wire at its own mid-plane runs away from any
    // offset it acquires along that wire's normals.
    //
    // At the shipped 0.6 m object distance, 80 mm toward the lens is a 15 %
    // silent growth of an object whose size the player set with the summon.
    const loose = driftMm(false)
    expect(loose.final).toBeGreaterThan(50)
    expect(Math.abs(loose.final)).toBeGreaterThan(Math.abs(driftMm(true).final) * 50)
  })
})
