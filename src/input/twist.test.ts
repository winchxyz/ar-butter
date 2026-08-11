/**
 * Two fists, turned — does the object turn?
 *
 * `README.md` has promised "a fist in each hand … turn them to twist it" for as
 * long as fists have existed in this build, and `handContacts.ts` asserted the
 * mechanism in its own docblock: "twisting works now, and it works through the
 * physics rather than through this: a fist in each hand is two grips, and
 * turning them turns the object because the constraints carry it round."
 *
 * Nothing measured it. It does not follow: `core.addGrip` binds nodes at fixed
 * offsets from ONE point and `moveGrip` translates that point, so a grip has no
 * orientation. The gesture the sentence describes — turn your wrists about the
 * stick's own long axis — moves the palm centre by almost nothing, so one grip
 * per hand receives almost nothing. The `before` case here is that claim,
 * measured: it reads under a degree.
 *
 * The lattice is the real one. `sim3d/core.ts` belongs to another task, and
 * nothing here changes it — the fix is entirely in what the input layer hands
 * it, which is two anchors per fist instead of one.
 */
import { Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { BUTTER_PLASTIC } from '../materials/presets'
import { CoreLattice, FLOATING_CORE, PHYSICS_DT, polarRotation } from '../sim3d/core'
import { DEFAULT_STICK } from '../sim3d/stickGeometry'
import { fistArm } from './handPose'
import { makeHand } from './testing'

/** 13 mm, as `main.ts` places them. */
const TWIST_ARM = 0.013

/**
 * Best-fit rotation of the body between two snapshots of its own nodes, in
 * degrees.
 *
 * The same polar decomposition the solver uses on itself, so this is the body's
 * rotation by the simulation's own definition rather than a proxy read off two
 * marker points. Unweighted, because every node in this lattice carries
 * comparable mass and the alternative is reaching into a private array.
 */
function rotationOf(
  before: Float32Array,
  after: Float32Array,
  count: number,
): { deg: number; axis: [number, number, number] } {
  const centroid = (p: Float32Array): [number, number, number] => {
    let x = 0
    let y = 0
    let z = 0
    for (let i = 0; i < count; i++) {
      x += p[i * 3]!
      y += p[i * 3 + 1]!
      z += p[i * 3 + 2]!
    }
    return [x / count, y / count, z / count]
  }
  const c0 = centroid(before)
  const c1 = centroid(after)

  const apq = new Float64Array(9)
  for (let i = 0; i < count; i++) {
    const qx = before[i * 3]! - c0[0]
    const qy = before[i * 3 + 1]! - c0[1]
    const qz = before[i * 3 + 2]! - c0[2]
    const px = after[i * 3]! - c1[0]
    const py = after[i * 3 + 1]! - c1[1]
    const pz = after[i * 3 + 2]! - c1[2]
    apq[0]! += px * qx
    apq[1]! += py * qx
    apq[2]! += pz * qx
    apq[3]! += px * qy
    apq[4]! += py * qy
    apq[5]! += pz * qy
    apq[6]! += px * qz
    apq[7]! += py * qz
    apq[8]! += pz * qz
  }
  const r = polarRotation(apq, new Float64Array(9))
  if (!r) return { deg: 0, axis: [0, 0, 0] }
  // Column-major, so element (row i, col j) is r[j * 3 + i].
  const trace = r[0]! + r[4]! + r[8]!
  const deg = (Math.acos(Math.max(-1, Math.min(1, (trace - 1) / 2))) * 180) / Math.PI
  // The axis is the antisymmetric part. Degenerate at 0 and 180 degrees, which
  // is why the caller checks the angle is a real one before reading it.
  const ax = r[5]! - r[7]!
  const ay = r[6]! - r[2]!
  const az = r[1]! - r[3]!
  const len = Math.hypot(ax, ay, az) || 1
  return { deg, axis: [ax / len, ay / len, az / len] }
}

/**
 * Turn two fists about the stick's long axis and report how far the body came
 * with them.
 *
 * @param arms 2 = the shipped fix, one grip either side of each palm.
 *             1 = what shipped before, a single grip at the palm centre.
 */
function twistBy(turnDeg: number, arms: 1 | 2): { deg: number; axis: [number, number, number] } {
  const core = new CoreLattice(DEFAULT_STICK, BUTTER_PLASTIC, FLOATING_CORE)
  for (let i = 0; i < 120; i++) core.step(PHYSICS_DT, [])

  const c = core.centroid(new Vector3())
  // Three quarters out along the stick, which is where a hand actually lands on
  // a 115 mm object — the same reach `__butter.tearTest` uses.
  const reach = (DEFAULT_STICK.length / 2) * 0.75
  const ends = [-reach, reach]

  const worldFor = (angle: number): Float32Array => {
    // A fist is still a hand: the canonical metric skeleton, turned about the
    // stick's own axis, which is what a wrist does when it rolls something.
    const hand = makeHand({
      cx: 0.5,
      cy: 0.5,
      scale: 0.15,
      pinchRatio: 0.2,
      rotate: { axis: [1, 0, 0], angle },
    })
    return hand.world
  }

  const place = (angle: number, first: boolean): void => {
    const off = fistArm(worldFor(angle), TWIST_ARM)
    for (let h = 0; h < 2; h++) {
      const ex = c.x + ends[h]!
      const points: Array<[number, number, number]> =
        arms === 2 && off
          ? [
              [ex + off[0]!, c.y + off[1]!, c.z + off[2]!],
              [ex - off[0]!, c.y - off[1]!, c.z - off[2]!],
            ]
          : [[ex, c.y, c.z]]
      points.forEach((p, k) => {
        const id = 200 + h * 2 + k
        if (first) core.addGrip(id, p[0], p[1], p[2], 0.022, 20)
        else core.moveGrip(id, p[0], p[1], p[2])
      })
    }
  }

  place(0, true)
  const before = Float32Array.from(core.pos.subarray(0, core.count * 3))

  // 1.2 s to turn, which is an unhurried wrist.
  const steps = Math.round(1.2 / PHYSICS_DT)
  for (let s = 1; s <= steps; s++) {
    place(((turnDeg * s) / steps / 180) * Math.PI, false)
    core.beginFrame()
    core.step(PHYSICS_DT, [])
  }

  const after = Float32Array.from(core.pos.subarray(0, core.count * 3))
  return rotationOf(before, after, core.count)
}

describe('twist — two fists turning the object', () => {
  it('turns the body when both fists roll 90 degrees', () => {
    // The gate the task was set: the object has to come round with the hands.
    expect(twistBy(90, 2).deg).toBeGreaterThan(30)
  })

  it('ROLLS about the stick, rather than tumbling', () => {
    // An angle on its own is not the gesture. Two hands hauling the object
    // end-over-end would satisfy "> 30 degrees" and be a completely different
    // thing to hold, so the axis is gated too: the stick's long axis is x, and
    // the best-fit rotation has to be within 20 degrees of it.
    //
    // Worth pinning because it is exactly what a picture cannot settle. Rendered
    // in the studio, a 90 degree twist LOOKS like a tumble — the body is
    // resting on a tray, so it rolls, binds on the tray and yaws, and the
    // capture shows a stick lying diagonally. That is the tray, not the
    // gesture; here the core floats.
    const { deg, axis } = twistBy(90, 2)
    expect(deg).toBeGreaterThan(30)
    expect(Math.abs(axis[0]), `axis ${axis.map((v) => v.toFixed(2)).join(', ')}`).toBeGreaterThan(
      Math.cos((20 * Math.PI) / 180),
    )
  })

  it('barely moves it with one grip per fist, which is what shipped', () => {
    // The refutation of the old docblock, kept as a test so the claim cannot
    // come back without a number attached. A point grip carries no orientation,
    // so the identical hand motion does essentially nothing.
    const oneArm = twistBy(90, 1).deg
    const twoArm = twistBy(90, 2).deg
    expect(oneArm).toBeLessThan(5)
    expect(twoArm).toBeGreaterThan(oneArm * 5)
  })

  it('turns further for a bigger turn', () => {
    // A twist that saturates is a switch, not a gesture.
    expect(twistBy(90, 2).deg).toBeGreaterThan(twistBy(30, 2).deg + 5)
  })
})
