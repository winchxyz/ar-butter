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

/**
 * How grainy the camera is, from two consecutive frames.
 *
 * A clean render over a noisy image is the other half of "that is not really
 * there", after the lighting: real webcam footage at indoor light levels is
 * visibly grainy, and a 3D object with none of that grain sits on top of the
 * picture rather than in it.
 *
 * TEMPORAL difference, not spatial. Spatial high-frequency energy cannot tell
 * sensor noise from a patterned shirt or a bookcase, and would have the object
 * get grainier every time the player sat in front of a busy background. What
 * changes between two frames of a still scene is noise and nothing else.
 *
 * A LOW QUANTILE, not the mean and not even the median, because hands move.
 * Pixels that changed a lot are motion, and an average follows them straight
 * away — measured, an average over frames with half the picture moving reads
 * about a hundred times the still value.
 *
 * A TRIMMED MEAN over the smaller half. Two failed attempts are worth recording
 * because each looks obviously right: a plain median shifts 50% high on a hand
 * covering a quarter of the frame, and a low percentile runs straight into the
 * eight-bit quantisation floor — at the tenth percentile a quiet camera reads
 * exactly zero, because more than a tenth of its pixels did not change at all.
 * Averaging the lower half avoids both.
 *
 * It is still not exactly motion-proof, and claiming otherwise would be a lie:
 * this is a statistic of a MIXTURE, so where it lands inside the noise part
 * drifts as the mixture ratio does. What it buys is a BOUND — inside a factor
 * of about two even when half the frame is moving — which the heavy smoothing
 * at the call site absorbs.
 *
 * Returns 0 for the first frame, when there is no previous one to difference
 * against.
 */
export function estimateGrain(
  prev: Uint8ClampedArray | null,
  next: Uint8ClampedArray,
  width: number,
  height: number,
): number {
  const n = width * height
  if (!prev || n <= 0 || prev.length < n * 4 || next.length < n * 4) return 0

  const diffs = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const j = i * 4
    const a = luminance(prev[j]!, prev[j + 1]!, prev[j + 2]!)
    const b = luminance(next[j]!, next[j + 1]!, next[j + 2]!)
    diffs[i] = Math.abs(a - b)
  }
  diffs.sort()
  const half = Math.max(1, n >> 1)
  let sum = 0
  for (let i = 0; i < half; i++) sum += diffs[i]!
  return sum / half
}
