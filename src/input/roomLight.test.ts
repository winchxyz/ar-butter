import { describe, expect, it } from 'vitest'
import { estimateRoomLight } from './roomLight'

/** Paint a frame from a function of its normalised coordinates. */
function frame(
  w: number,
  h: number,
  paint: (u: number, v: number) => [number, number, number],
): Uint8ClampedArray {
  const d = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b] = paint(x / (w - 1), y / (h - 1))
      const i = (y * w + x) * 4
      d[i] = r
      d[i + 1] = g
      d[i + 2] = b
      d[i + 3] = 255
    }
  }
  return d
}

describe('estimateRoomLight', () => {
  const W = 32
  const H = 18

  it('reads brightness', () => {
    const dark = estimateRoomLight(frame(W, H, () => [20, 20, 20]), W, H)
    const mid = estimateRoomLight(frame(W, H, () => [128, 128, 128]), W, H)
    const bright = estimateRoomLight(frame(W, H, () => [235, 235, 235]), W, H)
    expect(dark.luma).toBeLessThan(0.12)
    expect(mid.luma).toBeGreaterThan(0.45)
    expect(mid.luma).toBeLessThan(0.55)
    expect(bright.luma).toBeGreaterThan(0.88)
  })

  it('reads a colour cast', () => {
    // Tungsten: warm. Overcast daylight: cool. The butter has to sit in one or
    // the other rather than in neither.
    const warm = estimateRoomLight(frame(W, H, () => [200, 150, 90]), W, H)
    const cool = estimateRoomLight(frame(W, H, () => [140, 165, 210]), W, H)
    expect(warm.r).toBeGreaterThan(warm.b)
    expect(cool.b).toBeGreaterThan(cool.r)
  })

  it('points at a window on the left, as the player sees it', () => {
    // The frame is painted bright on its LEFT. The player is shown a mirror, so
    // what they see is a bright RIGHT, and the light must agree with them and
    // not with the sensor — get this backwards and every highlight lands on the
    // wrong side of the butter, which is worse than not estimating at all.
    const brightOnSensorLeft = frame(W, H, (u) => {
      const v = u < 0.5 ? 220 : 60
      return [v, v, v]
    })
    expect(estimateRoomLight(brightOnSensorLeft, W, H, true).dx).toBeGreaterThan(0.4)
    expect(estimateRoomLight(brightOnSensorLeft, W, H, false).dx).toBeLessThan(-0.4)
  })

  it('points at a ceiling light', () => {
    const brightAbove = frame(W, H, (_u, v) => {
      const l = v < 0.5 ? 220 : 60
      return [l, l, l]
    })
    expect(estimateRoomLight(brightAbove, W, H).dy).toBeGreaterThan(0.4)
  })

  it('reports no bearing for evenly lit rooms', () => {
    const flat = estimateRoomLight(frame(W, H, () => [128, 128, 128]), W, H)
    expect(Math.abs(flat.dx)).toBeLessThan(0.02)
    expect(Math.abs(flat.dy)).toBeLessThan(0.02)
  })

  it('separates lopsidedness from brightness', () => {
    // A dim room lit from one side must read as the same BEARING as a bright
    // one lit the same way, or the light swings around as somebody turns a lamp
    // up. The gradient is normalised by the mean for exactly this.
    const lopsided = (peak: number) =>
      estimateRoomLight(
        frame(W, H, (u) => {
          const l = u < 0.5 ? peak : peak * 0.25
          return [l, l, l]
        }),
        W,
        H,
      )
    expect(lopsided(220).dx).toBeCloseTo(lopsided(80).dx, 2)
  })

  it('survives a frame that is not there yet', () => {
    expect(estimateRoomLight(new Uint8ClampedArray(0), 0, 0).luma).toBe(0.5)
    expect(estimateRoomLight(new Uint8ClampedArray(4), 32, 18).dx).toBe(0)
  })
})
