import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  arFrameWidthMm,
  clampObjectDistance,
  distanceForPalm,
  distanceForSizeRatio,
  palmForDistance,
  PALM_FRACTION_REF,
  SIZE_FAR_M,
  SIZE_NEAR_M,
  sizeRatioAt,
  stickShareOfFrame,
  studioElevationDeg,
  studioFrameWidthMm,
  studioSizeRatio,
} from './scene'
import { DEFAULT_STICK } from '../sim3d/stickGeometry'

/*
 * The lens is the size knob, and it was wrong by a factor of two.
 *
 * Two hour-long recordings of a real session measured the rendered stick at
 * 1.21x the length of the owner's hand (1.12-1.29 over three frames) where the
 * physical truth is 115/190 = 0.605. A second measurement that never touches
 * the hand agrees: the render covered 28.2 % of the viewport against the
 * 27.8 % the shipped constants ask for, so the renderer was correct and the
 * constants were not. Inverting the hand measurement puts the real frame at
 * 766-867 mm where the app assumed 414.
 *
 * These gates are on the frame the app CLAIMS the player's room is, because
 * that is the whole of the bug. Nothing here renders — a scale error this size
 * was invisible in every screenshot ever taken of this project.
 */
describe('the augmented lens', () => {
  it('frames the room the camera actually sees at hand distance', () => {
    // Measured 766-867 mm by inverting a 190 mm hand at 376-438 px of viewport.
    expect(arFrameWidthMm()).toBeGreaterThan(700)
    expect(arFrameWidthMm()).toBeLessThan(900)
  })

  it('leaves the stick the share of the frame a player sees it as', () => {
    // 115 mm of a 816 mm frame = 14.1 %. The shipped lens made it 27.8 %.
    expect(stickShareOfFrame()).toBeCloseTo(115 / 816, 2)
  })

  it('measures the shipped stick rather than a remembered 115 mm', () => {
    // Both numbers above are quoted in millimetres of butter. If the stick is
    // ever re-authored, the share moves and these gates must be re-taken rather
    // than silently keep passing against a literal.
    expect(DEFAULT_STICK.length * 1000).toBeCloseTo(115, 6)
    expect(stickShareOfFrame() * arFrameWidthMm()).toBeCloseTo(115, 6)
  })

  it('is about half the size the 45-degree lens drew', () => {
    // The recordings say 1.85-2.09x oversized; this pair takes out 1.97x.
    const oldFrameMm = 2 * Math.tan((45 * Math.PI) / 180 / 2) * 0.5 * 1000
    expect(oldFrameMm).toBeCloseTo(414.2, 1)
    expect(arFrameWidthMm() / oldFrameMm).toBeGreaterThan(1.85)
    expect(arFrameWidthMm() / oldFrameMm).toBeLessThan(2.13)
  })
})

/*
 * How big the butter is, and that it is a QUANTITY rather than a constant.
 *
 * The lens above is right and stays right. What was missing is that the object
 * had no distance of its own: it sat on the plane the lens is quoted at, always,
 * so "у камеры нет понимания, как поставить масло дальше или ближе" was
 * literally true of the code. These gates are on the range that knob covers and
 * on the hand that drives it.
 *
 * Nothing here renders, for the same reason nothing above does — but the
 * arithmetic WAS checked against the render, by segmenting the object's own
 * opaque pixels out of a transparent frame at 640x360 in room mode:
 *
 * | ratio | share predicted | share measured |
 * |-------|-----------------|----------------|
 * | 0.404 | 0.0939          | 0.0938         |
 * | 0.605 | 0.1407          | 0.1406         |
 * | 1.500 | 0.3488          | 0.3656         |
 * | 3.000 | 0.6976          | 0.7813         |
 *
 * The two agree exactly at the far end and the render runs up to 12 % LARGER at
 * the near end, which is not an error in either: `stickShareOfFrame` divides by
 * the frame at the object's centre plane, and at 121 mm the stick's own 30 mm of
 * depth puts its front face 12 % closer than that. The prediction is the
 * conservative one.
 */
describe('the size knob', () => {
  it('reaches almost the whole screen, and back past honest', () => {
    // "чуть ли не на весь экран" — 115 mm across 70 % of the frame's width.
    expect(sizeRatioAt(SIZE_NEAR_M)).toBeGreaterThan(1.5)
    expect(sizeRatioAt(SIZE_NEAR_M)).toBeCloseTo(3.0, 1)
    expect(stickShareOfFrame(SIZE_NEAR_M)).toBeGreaterThan(0.69)
    // And back to smaller than physically honest, so "и обратно" has somewhere
    // to land rather than stopping exactly on 0.605.
    expect(sizeRatioAt(SIZE_FAR_M)).toBeLessThan(0.7)
    expect(sizeRatioAt(SIZE_FAR_M)).toBeCloseTo(0.404, 2)
  })

  it('ships at exactly the size it shipped at before', () => {
    // The knob is new; the default must not be. 0.605 is 115/190, the physical
    // truth `docs/CAMERA-01.md` Q5 measured the app against.
    expect(sizeRatioAt(0.6)).toBeCloseTo(0.605, 3)
    expect(stickShareOfFrame(0.6)).toBeCloseTo(stickShareOfFrame(), 6)
    expect(clampObjectDistance(0.6)).toBeCloseTo(0.6, 6)
  })

  it('is inverse in distance, which is what a lens change cannot be', () => {
    // Halving the distance doubles the ratio. A lens carries the hand with it,
    // so it moves both terms and cannot move their ratio at all — which is why
    // `AR_HORIZONTAL_FOV` is not the knob.
    expect(sizeRatioAt(0.3) / sizeRatioAt(0.6)).toBeCloseTo(2, 6)
    expect(distanceForSizeRatio(1.5)).toBeCloseTo(0.2421, 3)
    expect(sizeRatioAt(distanceForSizeRatio(1.5))).toBeCloseTo(1.5, 6)
  })

  it('refuses to be put anywhere else', () => {
    expect(clampObjectDistance(0.001)).toBeCloseTo(SIZE_NEAR_M, 6)
    expect(clampObjectDistance(50)).toBeCloseTo(SIZE_FAR_M, 6)
    // A half-tracked hand must not fling it: NaN is the default, not the near
    // clamp, because the near clamp is a butter across the whole screen.
    expect(clampObjectDistance(Number.NaN)).toBeCloseTo(0.6, 6)
  })
})

/*
 * And that it is the HAND that drives it.
 *
 * The gesture is the summon: the object arrives at the palm that called it,
 * including how far away that palm is. So the whole knob is one measurement of
 * the hand — the projected wrist-to-knuckle length — and these gates are on the
 * curve that turns it into a distance.
 */
describe('the hand that sets it', () => {
  it('leaves a hand held where the owner holds theirs exactly where it was', () => {
    // 13.4 % of frame height is the median of 1931 confident detections in
    // `fixtures/hands-real.json`. A player whose hand sits there gets the 0.6 m
    // the app already shipped, so the absolute anthropometry never enters.
    expect(distanceForPalm(PALM_FRACTION_REF)).toBeCloseTo(0.6, 6)
    expect(sizeRatioAt(distanceForPalm(PALM_FRACTION_REF))).toBeCloseTo(0.605, 3)
  })

  it('reaches 1.5 and past 2 from a palm a hand can actually make', () => {
    // A palm covering a third of the frame's height is a hand held up close to
    // the lens — deliberate, and nothing a hand does while playing: the owner's
    // own recordings never exceed 18.6 % without being asked to.
    expect(sizeRatioAt(distanceForPalm(1 / 3))).toBeGreaterThan(1.5)
    expect(sizeRatioAt(distanceForPalm(0.45))).toBeGreaterThan(2.0)
    // And the far end is reachable by holding it away, not by giving up.
    expect(sizeRatioAt(distanceForPalm(0.09))).toBeLessThan(0.7)
  })

  it('is a ratio of two readings of one hand, so it needs no calibration', () => {
    // Twice as big on screen is half as far away is half as far for the object.
    expect(distanceForPalm(2 * PALM_FRACTION_REF)).toBeCloseTo(0.3, 6)
    expect(palmForDistance(distanceForPalm(0.2))).toBeCloseTo(0.2, 6)
    // A palm that could not be measured leaves the object where it was.
    expect(distanceForPalm(0)).toBeCloseTo(0.6, 6)
    expect(distanceForPalm(Number.NaN)).toBeCloseTo(0.6, 6)
  })
})

/*
 * The studio, which is now the shot that ships.
 *
 * It used to be a private rig — 16 degrees at 0.33 m, a 165 mm frame, the eye
 * 12.8 degrees above the tray — chosen when the studio was the debug mode and
 * the product was a composite over the player's room. The genre changed on
 * 2026-08-12 and inverted that: the table IS the product, the webcam is a
 * corner inset, and the player's hands are drawn into the scene.
 *
 * Three of these gates are on numbers a sweep chose. The first is on a number
 * nobody chose — that the two shots read ONE lens — and it is the one that
 * matters most: a studio with its own private field of view is how the drawn
 * hand came to be a third of the butter's size with nothing failing.
 */
describe('the studio shot', () => {
  it('reads the same measured lens as the room, not a second one', () => {
    // Asserted as the field of view rather than as "the same function was
    // called", so it survives either being rewritten: frame width over
    // distance is 2·tan(hfov/2), and it has to be one number for both shots.
    // If somebody gives the table its own lens, the hand and the butter come
    // apart in that mode only, silently, exactly as they did before.
    const studioD = distanceForSizeRatio(1.5)
    const roomD = distanceForPalm(PALM_FRACTION_REF)
    expect(studioFrameWidthMm() / studioD).toBeCloseTo(arFrameWidthMm() / roomD, 6)
  })

  it('sets the frame where the caliper measurably works best', () => {
    // 1.5 is not a taste. Replaying the owner's own landmarks with the object
    // held between thumb and index, samples in which the caliper reached
    // `squeeze` run 293 at the shipped 0.605, 594 at 1.5 and 0 by 2.0 — the
    // table above `SIZE_NEAR_M`. A hand cannot straddle something wider than
    // itself, so the band has a top and this sits at its peak.
    expect(studioSizeRatio()).toBeCloseTo(1.5, 6)
    expect(studioFrameWidthMm()).toBeCloseTo(330, 0)
    // 115 mm of a 330 mm frame. Big enough to be the subject, and it is the
    // one number the genre sentence and the physics disagree about — "filling
    // most of the screen" wants more and the caliper stops working past 1.8.
    expect(stickShareOfFrame(distanceForSizeRatio(1.5))).toBeCloseTo(0.349, 3)
  })

  it('draws the player a hand the size of a hand', () => {
    // The reason the frame width is a hand measurement and not a taste. A real
    // hand spans 22-25 % of the frame in both recordings (`docs/CAMERA-01.md`
    // Q5: 420-438 px of 1918, 376-381 px of 1516), and the drawn hand is that
    // fraction of whatever the frame is worth in millimetres.
    const drawnHandMm = (frameMm: number) => 0.236 * frameMm
    expect(drawnHandMm(studioFrameWidthMm())).toBeGreaterThan(70)

    // The old 165 mm studio frame drew a 190 mm hand at 39 mm, so the butter
    // read 2.95 hand-lengths — 4.9x life, by nobody's decision, in the mode
    // that is now the product. That is the "spheres on fingertips" failure
    // with more polygons, and it is what this shot is for.
    expect(drawnHandMm(165)).toBeLessThan(40)
    expect(115 / drawnHandMm(165)).toBeGreaterThan(2.9)

    // What ships is still oversized — 1.5 hand-lengths against a physical
    // 0.605 — and deliberately so, at the caliper's peak. Gated in BOTH
    // directions, because the number that must not drift is the one somebody
    // will be tempted to push toward "almost the whole screen": the caliper is
    // gone by 2.0 and there is no warning in the picture when it goes.
    const handLengths = 115 / drawnHandMm(studioFrameWidthMm())
    expect(handLengths).toBeGreaterThan(1.2)
    expect(handLengths).toBeLessThan(1.8)
    // And half what the old shot drew, which is the improvement stated as one
    // number rather than as an intention.
    expect(handLengths).toBeLessThan(0.55 * (115 / drawnHandMm(165)))
  })

  it('looks down at the table without looking straight down', () => {
    // Swept live against `__butter.look()`, both gates, at a fixed distance:
    //
    //   elevation | p5-p95 (>=90) | contact (>=40)
    //   12 shipped|      93.7     |    10.0
    //   30        |      99.1     |    65.3
    //   45        |      98.0     |    65.0
    //   60        |      96.8     |    63.7
    //   75        |      71.6     |    63.0
    //   88        |      33.0     |    62.1
    //
    // The floor is the contact shadow, which the old shot could not see at all
    // because the object stood between the camera and its own shadow. The
    // ceiling is form: past 60 the overhead softbox lights the top face flat
    // and the butter becomes a slab of one colour.
    expect(studioElevationDeg()).toBeGreaterThan(30)
    expect(studioElevationDeg()).toBeLessThan(60)
  })
})

/*
 * Which room the product opens in.
 *
 * A text gate, for the reason `cameraPrivacy.test.ts` gives at length: `main.ts`
 * builds a WebGL scene at module load, so vitest cannot import it and no test
 * here can call `startCamera`. What this asserts is that choosing hands does not
 * silently go back to filling the frame with the webcam.
 */
describe('choosing hands opens the studio', () => {
  const MAIN = readFileSync('src/main.ts', 'utf8')

  it('does not put the player in the room when the camera starts', () => {
    const start = MAIN.slice(MAIN.indexOf('mode = \'camera\''))
    const call = /setAugmented\((true|false)\)/.exec(start)
    expect(call?.[1]).toBe('false')
  })

  it('keeps the room reachable, and keeps the replay harness in it', () => {
    // `A` is the way back, and the room is not deprecated — it is where every
    // number in `docs/CAMERA-01.md` was taken.
    expect(MAIN).toMatch(/key === 'a'[\s\S]{0,120}setAugmented\(!augmented\)/)
    // And the clip replay must stay in the room, or it compares two products.
    const replay = MAIN.slice(MAIN.indexOf('replay: async'))
    expect(replay.slice(0, replay.indexOf('trace.clear()'))).toMatch(/setAugmented\(true\)/)
  })
})
