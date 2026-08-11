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
