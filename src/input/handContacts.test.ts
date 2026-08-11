import { BoxGeometry, Mesh, MeshBasicMaterial, PerspectiveCamera } from 'three'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Fingertip, HandState, InputFrame } from '../core/types'
import { HandContactMapper } from './handContacts'
import { LM } from './landmarks'

/**
 * The object stands in for the butter: a box 115 x 37 x 30 mm at the origin,
 * seen by the shipped camera rig.
 */
function makeScene() {
  const target = new Mesh(new BoxGeometry(0.115, 0.037, 0.03), new MeshBasicMaterial())
  target.updateMatrixWorld(true)
  const camera = new PerspectiveCamera(16, 16 / 9, 0.05, 5)
  camera.position.set(0, 0, 0.33)
  camera.lookAt(0, 0, 0)
  camera.updateMatrixWorld(true)
  return { target, camera }
}

function tip(x: number, y: number, f: number): Fingertip {
  return { x, y, vx: 0, vy: 0, press: 0, radius: 0.05, handIndex: 0, fingerIndex: f }
}

/** One hand whose thumb and index sit `gap` apart vertically, centred on the object. */
function handWithGap(gap: number): InputFrame {
  const fingertips = [
    tip(0, gap / 2, 0),
    tip(0, -gap / 2, 1),
    tip(0, -gap / 2, 2),
    tip(0.5, 0.5, 3),
    tip(0.5, 0.6, 4),
  ]
  const hand: HandState = {
    index: 0,
    handedness: 'Right',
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
  }
  return { hands: [hand], fingertips, tracking: true, source: 'camera' }
}

/**
 * A clock, because the caliper latch now survives a bad frame for
 * `CALIPER_GRACE_MS`. One render frame per call, which is what the app does.
 */
let clock = 0
const tick = (): number => (clock += 1000 / 60)
beforeEach(() => {
  clock = 0
})

/**
 * Hold a pose for `ms` of real time, and answer the last result.
 *
 * Every test in this file used to close the hand in ONE 16 ms frame, from a
 * finger gap of 65 mm to 2 mm. That is 3.8 m/s of fingertip travel and no hand
 * does it — it was only ever expressible because contact depth followed the
 * landmarks with no filter at all, which is the defect `settle` exists to fix
 * (see `CLOSURE_TAU_MS`, and the 16 mm-per-substep worst case it was measured
 * at). Held for 250 ms, which is a fast but human close, the same poses assert
 * exactly what they asserted before.
 */
function hold(
  mapper: HandContactMapper,
  frame: InputFrame,
  camera: PerspectiveCamera,
  target: Mesh,
  aspect: number,
  ms = 250,
): ReturnType<HandContactMapper['map']> {
  let r = mapper.map(frame, camera, target, aspect, tick())
  for (let t = 1000 / 60; t < ms; t += 1000 / 60) r = mapper.map(frame, camera, target, aspect, tick())
  return r
}

describe('HandContactMapper — the caliper', () => {
  const ASPECT = 16 / 9

  it('does nothing when the hand is open wider than the object', () => {
    // THE regression. Press used to be the apparent closure of the whole hand,
    // so merely holding an open palm up near the camera dented the butter —
    // "even just open palms already bend it somehow". An open hand must be
    // inert however close to the lens it is.
    const { target, camera } = makeScene()
    const mapper = new HandContactMapper()
    const wide = mapper.map(handWithGap(1.4), camera, target, ASPECT, tick())
    expect(wide.contacts).toHaveLength(0)
  })

  it('squeezes once the fingers close past the object width', () => {
    const { target, camera } = makeScene()
    const mapper = new HandContactMapper()
    // Opened around the object first. A caliper that has never been open around
    // the thing is not squeezing it, it is resting on it — see the straddle
    // latch in handContacts.ts, which exists because without it two fingers laid
    // 25 mm apart along a 115 mm stick read as 90 mm of crush.
    mapper.map(handWithGap(1.4), camera, target, ASPECT, tick())
    const closed = hold(mapper, handWithGap(0.05), camera, target, ASPECT)
    expect(closed.contacts.length).toBeGreaterThan(0)
  })

  it('does not squeeze if the fingers were never opened around it', () => {
    // Two fingers that appear already inside the silhouette — a hand resting on
    // the butter, or tracking picking up mid-pose — must do nothing at all.
    const { target, camera } = makeScene()
    const mapper = new HandContactMapper()
    const r = mapper.map(handWithGap(0.05), camera, target, ASPECT, tick())
    expect(r.contacts).toHaveLength(0)
  })

  it('lets go when the hand leaves the object', () => {
    // Taking the hand away has to release, or the latch is a trap: come back
    // over the butter in any pose and it would resume crushing.
    const { target, camera } = makeScene()
    const mapper = new HandContactMapper()
    mapper.map(handWithGap(1.4), camera, target, ASPECT, tick())
    expect(hold(mapper, handWithGap(0.05), camera, target, ASPECT).contacts.length).toBeGreaterThan(0)

    // Hand moves well off to the side, still pinched, for longer than the
    // grace window — a caliper survives ONE bad inference, not a hand that has
    // actually left. 12 frames at 60 fps is 200 ms against a 100 ms grace.
    const away = handWithGap(0.05)
    for (const t of away.fingertips) t.x += 1.4
    for (let i = 0; i < 12; i++) mapper.map(away, camera, target, ASPECT, tick())

    // Back over the object, still pinched, never re-opened: inert. Held for a
    // quarter of a second, so this cannot pass merely by being early.
    expect(hold(mapper, handWithGap(0.05), camera, target, ASPECT).contacts).toHaveLength(0)
  })

  it('squeezes harder the further the fingers close', () => {
    const { target, camera } = makeScene()
    const mapper = new HandContactMapper()

    const depthAt = (gap: number): number => {
      mapper.map(handWithGap(1.4), camera, target, ASPECT, tick())
      hold(mapper, handWithGap(gap), camera, target, ASPECT, 500)
      let d = 0
      for (const c of mapper.cursors) if (c.squeeze > d) d = c.squeeze
      return d
    }
    // The object is 37 mm tall and the visible half-height at this rig is
    // 46.4 mm, so a stage gap of 0.80 is exactly its width. Just inside that is
    // a light squeeze; well inside is a hard one. Closing much further than this
    // saturates the depth clamp, which is correct — at that point you have
    // crushed it flat.
    const light = depthAt(0.72)
    const hard = depthAt(0.45)
    expect(hard).toBeGreaterThan(light)
    expect(light).toBeGreaterThan(0)
  })

  it('is inert for every hand pose that is not a squeeze', () => {
    // THE regression, and it was worse than the report suggested. `widthAlong`
    // measured the object's GLOBAL extent along the caliper axis, so a caliper
    // laid anywhere near the stick's long axis compared a ~25 mm finger gap
    // against 115 mm and reported 90 mm of closure — and nothing checked that
    // the fingers were near the object at all, because the infinite line through
    // two fingertips passes close to it from almost anywhere in frame.
    //
    // Measured before the fix: a hand far to the left, above, below, or off to
    // the right each produced FOUR contacts at the full 12 mm penetration cap,
    // every frame. Hence "it all breaks immediately". The one pose that was
    // inert — fingers spread vertically across the 37 mm thickness — is exactly
    // the one the other tests here used.
    const poses: Array<[string, Array<[number, number]>]> = [
      ['relaxed pinch along the stick', [[-0.25, 0], [0.25, 0], [0.25, 0], [0.5, 0.5], [0.5, 0.6]]],
      ['relaxed pinch, diagonal', [[-0.2, 0.2], [0.2, -0.2], [0.2, -0.2], [0.5, 0.5], [0.5, 0.6]]],
      ['hand far to the left', [[-1.4, 0.1], [-1.2, -0.1], [-1.2, -0.1], [-1.0, 0.5], [-1.0, 0.6]]],
      ['hand above', [[-0.1, 0.8], [0.1, 0.6], [0.1, 0.6], [0.3, 0.9], [0.3, 0.95]]],
      ['hand below', [[-0.1, -0.8], [0.1, -0.6], [0.1, -0.6], [0.3, -0.9], [0.3, -0.95]]],
      ['open palm off to the right', [[1.0, 0.3], [1.3, 0.1], [1.3, 0.1], [1.4, 0.5], [1.4, 0.6]]],
    ]
    for (const [label, tips] of poses) {
      const { target, camera } = makeScene()
      const mapper = new HandContactMapper()
      const fingertips = tips.map(([x, y], i) => tip(x, y, i))
      const hand: HandState = {
        index: 0,
        handedness: 'Right',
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
      }
      const r = mapper.map(
        { hands: [hand], fingertips, tracking: true, source: 'camera' },
        camera,
        target,
        ASPECT,
        tick(),
      )
      expect(r.contacts, label).toHaveLength(0)
    }
  })

  it('does not spend a vertical latch on a pose along the stick', () => {
    // A caliper is a direction, not a pair of fingers. Straddle the 37 mm
    // thickness, earn the latch, then lay the same two fingers ALONG the stick:
    // the chord there is its 115 mm LENGTH, so a 20 mm finger gap reads as 95 mm
    // of compression and presses at the full cap. Measured end to end before
    // this, that leaked 270 open bonds across a sweep of idle poses.
    const { target, camera } = makeScene()
    const mapper = new HandContactMapper()
    mapper.map(handWithGap(1.4), camera, target, ASPECT, tick())
    expect(hold(mapper, handWithGap(0.5), camera, target, ASPECT).contacts.length).toBeGreaterThan(0)

    // Same fingers, turned 90 degrees: along the stick, 20 mm apart.
    const along = handWithGap(0.05)
    along.fingertips[0]!.x = -0.25
    along.fingertips[0]!.y = 0
    for (const i of [1, 2]) {
      along.fingertips[i]!.x = 0.25
      along.fingertips[i]!.y = 0
    }
    expect(mapper.map(along, camera, target, ASPECT, tick()).contacts).toHaveLength(0)
  })

  it('reports a cursor for every tracked fingertip pair, squeezing or not', () => {
    // The markers are how the player sees where their fingers are ON the
    // object, so they must exist while hovering — not only once contact starts,
    // which would leave them aiming at nothing.
    const { target, camera } = makeScene()
    const mapper = new HandContactMapper()
    mapper.map(handWithGap(1.4), camera, target, ASPECT, tick())
    expect(mapper.cursors.length).toBeGreaterThan(0)
    for (const c of mapper.cursors) expect(c.squeeze).toBe(0)
  })

  it('tells the player when the caliper is open around the object', () => {
    // The latch is an invisible rule without this. A player who cannot see that
    // their fingers are OPEN AROUND the butter closes them, gets nothing, and
    // concludes the tracking is broken.
    const { target, camera } = makeScene()
    const mapper = new HandContactMapper()

    // Off to the side: the finger line misses entirely.
    const away = handWithGap(0.05)
    for (const t of away.fingertips) t.x += 1.4
    mapper.map(away, camera, target, ASPECT, tick())
    expect(mapper.cursors.every((c) => c.state === 'off')).toBe(true)

    // Open around it: ready.
    mapper.map(handWithGap(1.4), camera, target, ASPECT, tick())
    expect(mapper.cursors.some((c) => c.state === 'ready')).toBe(true)

    // Closing on it: squeezing.
    hold(mapper, handWithGap(0.5), camera, target, ASPECT)
    expect(mapper.cursors.some((c) => c.state === 'squeeze')).toBe(true)
  })
})

describe('HandContactMapper — rolling it between two palms', () => {
  const ASPECT = 16 / 9

  /** An open hand whose palm point sits at (cx, cy) in stage space. */
  function palm(index: number, cx: number, cy: number): HandState {
    const points = new Float32Array(42)
    const world = new Float32Array(63)
    // Real finger proportions, so handOpenness clears the roll threshold.
    world[9 * 3 + 1] = 1
    for (const [tip, reach, spread] of [
      [4, 1.1, -0.6],
      [8, 1.8, -0.2],
      [12, 1.9, 0],
      [16, 1.75, 0.2],
      [20, 1.5, 0.45],
    ] as const) {
      world[tip * 3] = spread * reach
      world[tip * 3 + 1] = reach
    }
    // The palm plate needs KNUCKLES, not just a wrist and a middle MCP. Before
    // the palm became a surface this helper set two landmarks and left the
    // other nineteen at the stage origin, which was harmless while the palm was
    // one sphere on a point midway between them — and would have built a plate
    // with two of its four spars running to (0, 0).
    points[LM.WRIST * 2] = cx
    points[LM.WRIST * 2 + 1] = cy - 0.05
    points[LM.MIDDLE_MCP * 2] = cx
    points[LM.MIDDLE_MCP * 2 + 1] = cy + 0.05
    points[LM.INDEX_MCP * 2] = cx - 0.04
    points[LM.INDEX_MCP * 2 + 1] = cy + 0.04
    points[LM.PINKY_MCP * 2] = cx + 0.04
    points[LM.PINKY_MCP * 2 + 1] = cy + 0.04
    const fingertips = [0, 1, 2, 3, 4].map((i) => tip(cx, cy, i))
    return {
      index,
      handedness: index ? 'Left' : 'Right',
      points,
      world,
      fingertips,
      pinch: 0,
      grabbing: false,
      fist: false,
      openness: 1.6,
      press: 0,
      confidence: 1,
      jump: 0,
      sinceUpdateMs: 0,
    }
  }

  const frameOf = (hands: HandState[]): InputFrame => ({
    hands,
    fingertips: hands.flatMap((h) => h.fingertips),
    tracking: true,
    source: 'camera',
  })

  it('presses from four sides, not two', () => {
    // Both palms are necessarily on the camera side, so a screen-plane squeeze
    // presses x and y and leaves depth free — measured, thirty passes of that
    // took the stick to 120 x 125 x 51 mm, a pancake rather than a ball. The
    // gesture also drives the view axis, which is an interpretation of intent
    // rather than a physical claim and the same bargain the caliper makes.
    const { target, camera } = makeScene()
    const mapper = new HandContactMapper()
    const r = mapper.map(frameOf([palm(0, 0, 0.25), palm(1, 0, -0.25)]), camera, target, ASPECT, tick())
    // Five palm capsules per hand plus the two view-axis spheres. It was 4 when
    // each palm was a single ball; the count went up because the palm gained a
    // shape, not because it gained authority — every one of these is still
    // balanced and the closure driving them is the same number.
    expect(r.contacts.length).toBe(12)
    // Every one of them balanced: two palms closing must not throw the object.
    expect(r.contacts.every((c) => c.balanced)).toBe(true)
    // And two distinct axes are represented, or it is not cupping anything.
    //
    // Asked exactly rather than against a threshold. The palms are projected
    // onto the object's plane and then displaced along an axis that lies IN
    // that plane, so every palm capsule has z identically zero; the view-axis
    // pair is the only thing that can have any z at all. The old form of this
    // compared |z| against 0.02, which was really a restatement of the 28 mm
    // the cupping sphere used to be — it started failing the moment that became
    // a fraction of the hand, while the property it names stayed true.
    expect(r.contacts.some((c) => Math.abs(c.z) > 1e-9)).toBe(true)
    expect(r.contacts.some((c) => Math.abs(c.z) <= 1e-9)).toBe(true)
  })

  it('needs both hands open, and both of them', () => {
    const { target, camera } = makeScene()
    const mapper = new HandContactMapper()
    // One hand alone is not a roll.
    expect(mapper.map(frameOf([palm(0, 0, 0.25)]), camera, target, ASPECT, tick()).contacts).toHaveLength(0)
    // Nor is one open palm against a closed hand.
    const closed = palm(1, 0, -0.25)
    for (const t of [4, 8, 12, 16, 20]) {
      closed.world[t * 3 + 1] = 0.6
      closed.world[t * 3] *= 0.3
    }
    expect(
      mapper.map(frameOf([palm(0, 0, 0.25), closed]), camera, target, ASPECT, tick()).contacts,
    ).toHaveLength(0)
  })

  it('does nothing when the object is not between the palms', () => {
    const { target, camera } = makeScene()
    const mapper = new HandContactMapper()
    const r = mapper.map(frameOf([palm(0, 0, 1.4), palm(1, 0, 1.2)]), camera, target, ASPECT, tick())
    expect(r.contacts).toHaveLength(0)
  })
})

