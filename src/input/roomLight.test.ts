import { describe, expect, it } from 'vitest'
import { estimateGrain, estimateRoomLight } from './roomLight'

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

describe('estimateGrain', () => {
  const W = 32
  const H = 18

  /** A flat frame with pseudo-random noise of amplitude `amp` (0-255). */
  function noisy(base: number, amp: number, seed: number): Uint8ClampedArray {
    const d = new Uint8ClampedArray(W * H * 4)
    let s = seed
    for (let i = 0; i < W * H; i++) {
      // Deterministic: Math.random would make this test flap. Deliberately NOT
      // `sim3d/rng`'s `lcg` — this one divides by 0xffffffff rather than 2^32
      // and never masks its seed, so it is a different stream. Left as it is
      // because the numbers in this file were taken through it, and swapping a
      // generator to save three lines would re-roll every one of them.
      s = (s * 1664525 + 1013904223) >>> 0
      const v = base + ((s / 0xffffffff) * 2 - 1) * amp
      d[i * 4] = v
      d[i * 4 + 1] = v
      d[i * 4 + 2] = v
      d[i * 4 + 3] = 255
    }
    return d
  }

  it('is zero for a perfectly still camera', () => {
    const f = noisy(120, 0, 1)
    expect(estimateGrain(f, f, W, H)).toBe(0)
  })

  it('rises with the noise', () => {
    const quiet = estimateGrain(noisy(120, 2, 1), noisy(120, 2, 2), W, H)
    const loud = estimateGrain(noisy(120, 20, 1), noisy(120, 20, 2), W, H)
    expect(quiet).toBeGreaterThan(0)
    expect(loud).toBeGreaterThan(quiet * 3)
  })

  it('ignores a moving hand', () => {
    // Sensor noise everywhere, plus HALF the frame changed completely. Motion
    // must not be read as grain, or the object gets grainier whenever the
    // player waves. A median shifted 50% on a quarter of the frame; the lower
    // quartile does not move until three quarters of the picture is in motion,
    // which is no longer a hand.
    const a = noisy(120, 3, 1)
    const b = noisy(120, 3, 2)
    const moved = new Uint8ClampedArray(b)
    for (let i = 0; i < (W * H) / 2; i++) {
      moved[i * 4] = 250
      moved[i * 4 + 1] = 250
      moved[i * 4 + 2] = 250
    }
    const still = estimateGrain(a, b, W, H)
    const waving = estimateGrain(a, moved, W, H)
    // No fixed quantile of a mixture is exactly motion-proof, so the gate is a
    // BOUND rather than a claim of invariance: within a factor of two while half
    // the picture moves, which the smoothing at the call site absorbs. A mean
    // over the same two frames is about a hundred times the still value, and
    // that is what "the object boils whenever you wave" looks like.
    expect(waving).toBeLessThan(still * 2.5)
    let mean = 0
    for (let i = 0; i < W * H; i++) {
      mean += Math.abs(a[i * 4]! - moved[i * 4]!) / 255
    }
    mean /= W * H
    expect(mean).toBeGreaterThan(still * 20)
  })

  it('has nothing to say about the first frame', () => {
    expect(estimateGrain(null, noisy(120, 10, 1), W, H)).toBe(0)
  })
})
