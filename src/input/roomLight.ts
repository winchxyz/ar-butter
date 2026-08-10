/**
 * What the room looks like, from the camera frame.
 *
 * The webcam image is the only measurement of the player's actual lighting that
 * exists, and an object composited into that image with studio lighting reads as
 * a sticker no matter how good its physics are. Two numbers do most of the work:
 * how bright the room is, and roughly where its light is coming from.
 *
 * Kept away from three.js on purpose. The estimate is a pure function of pixels,
 * so it can be measured against a frame painted to order rather than judged by
 * eye against a webcam that is different in every room.
 */

export interface RoomLight {
  /** Mean linear-ish colour of the frame, each 0-1. */
  r: number
  g: number
  b: number
  /** Mean brightness, 0-1. */
  luma: number
  /**
   * Brightness gradient across the frame, each roughly -1..1. Positive `dx` is
   * brighter on the right AS THE PLAYER SEES IT, positive `dy` brighter above.
   */
  dx: number
  dy: number
}

const NEUTRAL: RoomLight = { r: 0.5, g: 0.5, b: 0.5, luma: 0.5, dx: 0, dy: 0 }

/**
 * Rec. 709 luma. Not gamma-correct — the frame is sRGB and this treats it as
 * linear — and that is deliberate: what it feeds is a gain on a light rig, where
 * perceptual brightness is the more useful quantity than radiometric.
 */
const luminance = (r: number, g: number, b: number): number =>
  (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255

/**
 * Reduce a downsampled frame to a lighting estimate.
 *
 * @param data RGBA bytes, row-major, as ImageData gives them
 * @param mirrored true when the player is shown a mirror of this frame, which
 *   is the normal case for a selfie view — the horizontal bearing is flipped so
 *   the light agrees with what they see rather than with the raw sensor
 */
export function estimateRoomLight(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  mirrored = true,
): RoomLight {
  const n = width * height
  if (n <= 0 || data.length < n * 4) return NEUTRAL

  let sr = 0
  let sg = 0
  let sb = 0
  let left = 0
  let right = 0
  let top = 0
  let bottom = 0
  let leftN = 0
  let rightN = 0
  let topN = 0
  let bottomN = 0

  const midX = (width - 1) / 2
  const midY = (height - 1) / 2

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      const r = data[i]!
      const g = data[i + 1]!
      const b = data[i + 2]!
      sr += r
      sg += g
      sb += b
      const l = luminance(r, g, b)
      if (x < midX) {
        left += l
        leftN++
      } else if (x > midX) {
        right += l
        rightN++
      }
      if (y < midY) {
        top += l
        topN++
      } else if (y > midY) {
        bottom += l
        bottomN++
      }
    }
  }

  const r = sr / n / 255
  const g = sg / n / 255
  const b = sb / n / 255
  const lm = luminance(sr / n, sg / n, sb / n)

  // Normalised by the mean, so the gradient says "how lopsided" rather than
  // "how bright" — a dim room lit from one side reads the same as a bright one.
  const scale = 1 / Math.max(lm, 0.02)
  const rawDx = leftN && rightN ? (right / rightN - left / leftN) * scale : 0
  const dy = topN && bottomN ? (top / topN - bottom / bottomN) * scale : 0

  return {
    r,
    g,
    b,
    luma: lm,
    dx: clamp(mirrored ? -rawDx : rawDx),
    dy: clamp(dy),
  }
}

const clamp = (v: number): number => Math.max(-1, Math.min(1, v))
