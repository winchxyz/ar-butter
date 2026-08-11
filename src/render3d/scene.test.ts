import { describe, expect, it } from 'vitest'
import { arFrameWidthMm, stickShareOfFrame } from './scene'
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
