/*
 * Why the butter is not yellow, gated at the two mechanisms that measured
 * guilty.
 *
 * "Цвет масла до сих пор какой-то серо-жёлтый, а не жёлтый как в оригинале" —
 * the owner's second report of the same thing, months after the first, and the
 * third pass at fixing it. `docs/CAMERA-01.md` sampled what they were actually
 * looking at, off their own screen: **(132,122,79)** and **(139,128,87)**, blue
 * over red 0.598 and 0.626. Dark olive.
 *
 * The rendered pixels behind every bound here were taken with `__butter.colour`,
 * which samples the object's own pixels in a named room and is the sibling of
 * `__butter.look()`. They cannot be re-taken in vitest — three needs a GL
 * context to shade anything — so the measurement lives in the comments and the
 * MECHANISM lives in the assertions. Median RGB over the object in a dim
 * tungsten room:
 *
 * | what                                  | RGB             | b/r   |
 * |---------------------------------------|-----------------|-------|
 * | bare core, shell hidden               | (166, 131,  17) | 0.102 |
 * | the same core under the coat, BEFORE  | (160, 139,  83) | 0.519 |
 * | AFTER both fixes below                | (207, 169,  80) | 0.386 |
 *
 * And the three suspects, ranked by measurement rather than by plausibility:
 *
 * - **The core's base colour: innocent.** Bare, it reads b/r 0.102. It was
 *   already the most saturated thing in the scene and repainting it again — the
 *   move both earlier fixes made — could only have made it more so.
 * - **`sheen`: innocent, and by a wide margin.** Turning the core's 0.25 off
 *   moves b/r by 0.019 with the shell hidden and 0.007 with it on.
 * - **The room's colour cast: a modulation, not a cause.** Across four rooms
 *   b/r moved 0.476 to 0.565, and almost all of that was the room's GAIN rather
 *   than its hue — at a fixed gain the four rooms sit within 0.008 of each other.
 * - **The coat: guilty of the hue.** 65 % opaque, near-neutral off-white, over
 *   the whole object. See `coatColor`.
 * - **The room's gain: guilty of the dullness.** A dim room asked for 1.03 and
 *   got red 161 where the cap gives 218. See `ROOM_LIFT`.
 */
import { describe, expect, it } from 'vitest'
import { Color, SRGBColorSpace } from 'three'
import { CHOCOLATE, COATINGS, HARD_WAX } from '../materials/presets'
import { roomGain } from './scene'
import { coatColor } from './shellRenderer'

/** The core's base, `scene.ts`'s `coreMaterial`. */
const BUTTER = new Color().setHex(0xf7cf3f, SRGBColorSpace)

const bOverR = (c: Color): number => c.b / c.r
const gOverR = (c: Color): number => c.g / c.r

describe('the coat carries the body it was poured over', () => {
  it('takes the wax most of the way to the butter, and says so in blue', () => {
    const asAuthored = coatColor(HARD_WAX, null)
    const overButter = coatColor(HARD_WAX, BUTTER)
    // Linear b/r, so this is about the light and not about the transfer curve.
    // The authored coat is nearly neutral; over butter it is a beeswax cream.
    expect(bOverR(asAuthored)).toBeGreaterThan(0.7)
    expect(bOverR(overButter)).toBeLessThan(0.4)
    // Rendered, that is b/r 0.519 -> 0.386 on the object in the owner's room,
    // against the 0.598 CAMERA-01 measured off their screen.
    expect(overButter.getHexString(SRGBColorSpace)).toBe('f3d898')
  })

  it('is still a COAT — lighter and duller than what is under it', () => {
    // The reason this is not simply "paint the wax yellow". A break has to read,
    // and it reads on the contrast between a glossy coat and a matte core. An
    // earlier attempt at the same complaint dropped `opacity` to 0.45 and was
    // reverted for exactly this: at that point you could see the plate seams and
    // not the plates.
    const overButter = coatColor(HARD_WAX, BUTTER)
    expect(overButter.b).toBeGreaterThan(BUTTER.b * 3)
    expect(gOverR(overButter)).toBeGreaterThan(gOverR(BUTTER))
    // And it never darkens the coat: a filter can only take light away from what
    // was already there, so every channel stays at or under the authored one.
    const asAuthored = coatColor(HARD_WAX, null)
    for (const ch of ['r', 'g', 'b'] as const) {
      expect(overButter[ch]).toBeLessThanOrEqual(asAuthored[ch] + 1e-9)
    }
  })

  it('leaves an opaque coating exactly as authored', () => {
    // Beer-Lambert over a round trip through the coat's own thickness, so the
    // split is the coating's absorption and thickness and there is no constant
    // to tune. Chocolate at 12/mm through 2 mm returns everything from its
    // surface: you cannot see butter through chocolate.
    const plain = coatColor(CHOCOLATE, null)
    const overButter = coatColor(CHOCOLATE, BUTTER)
    expect(overButter.getHexString()).toBe(plain.getHexString())
  })

  it('is monotone in absorption, for every coating that ships', () => {
    // The ordering is the claim: a coat that lets less light through carries
    // less of the body. Anything that ever inverts this has broken the model,
    // not just a number.
    const sorted = [...COATINGS].sort(
      (a, b) => a.appearance.absorption * a.thicknessMm - b.appearance.absorption * b.thicknessMm,
    )
    const carried = sorted.map((c) => {
      const plain = coatColor(c, null)
      const over = coatColor(c, BUTTER)
      // How much of the coat's blue the body took away, 0-1.
      return plain.b > 1e-6 ? 1 - over.b / plain.b : 0
    })
    for (let i = 1; i < carried.length; i++) {
      expect(carried[i]!, sorted[i]!.id).toBeLessThanOrEqual(carried[i - 1]! + 1e-9)
    }
  })
})

describe('the room may tint the butter but not dull it', () => {
  it('lifts a dim room to where the object still reads as butter', () => {
    // Measured, median red on the object against the gain the room asks for:
    // 0.60 -> 125, 0.76 -> 140, 1.03 -> 161, 1.13 -> 169, 1.54 -> 194,
    // 2.00 -> 218. Red above 200 wants a gain of about 1.65.
    //
    // A dim tungsten room measures a frame luma near 0.34 and used to ask for
    // 1.03. It now asks for 1.83, and the object renders (207,169,80).
    expect(roomGain(0.343)).toBeGreaterThan(1.65)
    expect(roomGain(0.343)).toBeCloseTo(1.83, 2)
  })

  it('still lets a dark room be darker than a bright one', () => {
    // Not deleted, narrowed — and the narrowing is the cost, stated. Every
    // ordinarily lit room now lands on the cap, so only a genuinely gloomy one
    // sees the bottom of the range.
    expect(roomGain(0.1)).toBeLessThan(roomGain(0.343))
    expect(roomGain(0.343)).toBeLessThan(roomGain(0.6))
    // The floor is what a room dark enough to swallow the subject gets. At the
    // old 0.6 that was red 125 — a brown stick.
    expect(roomGain(0)).toBeCloseTo(1.25, 6)
    expect(roomGain(10)).toBeCloseTo(2.0, 6)
    expect(roomGain(Number.NaN)).toBeCloseTo(1.25, 6)
  })

  it('holds the hue across every room, which is what went wrong before', () => {
    // The gain is what moved the colour across rooms, not the cast: at a fixed
    // gain, four rooms from very dark tungsten to bright daylight sit within
    // 0.008 of each other in b/r. So compressing the gain range compresses the
    // hue shift with it. Measured on the object, b/r in the four rooms of
    // `__butter.colour`:
    //
    //   before  0.476  0.516  0.552  0.565   spread 0.089
    //   after   0.351  0.386  0.399  0.394   spread 0.048
    //
    // The bound this can be gated on without pixels is the gain spread that
    // drives it: 0.6-2.0 was a 3.33x window, 1.25-2.0 is 1.6x.
    const window = roomGain(10) / roomGain(0)
    expect(window).toBeLessThan(1.7)
    expect(window).toBeCloseTo(1.6, 2)
  })
})
