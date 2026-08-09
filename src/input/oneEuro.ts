/**
 * One Euro Filter (Casiez, Roussel & Vogel, CHI 2012).
 *
 * MediaPipe landmarks are noisy at rest — raw, a still hand jitters by a couple
 * of pixels every frame, which the butter faithfully renders as a buzzing mess.
 * A plain low-pass fixes the jitter but adds lag you feel immediately when you
 * move fast. One Euro adapts: it filters hard when slow, barely at all when fast,
 * which is exactly the trade-off a direct-manipulation toy wants.
 */

const TWO_PI = Math.PI * 2

function alpha(cutoff: number, dt: number): number {
  const tau = 1 / (TWO_PI * cutoff)
  return 1 / (1 + tau / dt)
}

class LowPass {
  private y = 0
  private initialized = false

  filter(x: number, a: number): number {
    this.y = this.initialized ? a * x + (1 - a) * this.y : x
    this.initialized = true
    return this.y
  }

  get value(): number {
    return this.y
  }

  reset(): void {
    this.initialized = false
    this.y = 0
  }
}

export interface OneEuroConfig {
  /**
   * Cutoff frequency (Hz) at zero speed. Lower = smoother when still, but more
   * lag. Tuned against normalized [0,1] landmark coordinates.
   */
  minCutoff: number
  /**
   * How aggressively the cutoff opens up with speed. Higher = less lag when
   * moving fast, at the cost of letting jitter through during motion.
   */
  beta: number
  /** Cutoff for the derivative estimate itself. 1.0 is the paper's default. */
  dCutoff: number
}

export const DEFAULT_ONE_EURO: OneEuroConfig = {
  minCutoff: 1.1,
  beta: 0.45,
  dCutoff: 1.0,
}

export class OneEuroFilter {
  private readonly xf = new LowPass()
  private readonly dxf = new LowPass()
  private prev = 0
  private hasPrev = false

  constructor(private cfg: OneEuroConfig = DEFAULT_ONE_EURO) {}

  filter(x: number, dt: number): number {
    if (dt <= 0) return this.hasPrev ? this.xf.value : x

    const dx = this.hasPrev ? (x - this.prev) / dt : 0
    this.prev = x
    this.hasPrev = true

    const dxHat = this.dxf.filter(dx, alpha(this.cfg.dCutoff, dt))
    const cutoff = this.cfg.minCutoff + this.cfg.beta * Math.abs(dxHat)
    return this.xf.filter(x, alpha(cutoff, dt))
  }

  reset(): void {
    this.xf.reset()
    this.dxf.reset()
    this.hasPrev = false
  }
}

/**
 * A bank of One Euro filters over a flat xyz-interleaved landmark array.
 * One filter per component, reset together when tracking is lost so a hand
 * re-entering frame snaps to its true position instead of easing in from
 * wherever it vanished.
 */
export class LandmarkFilter {
  private readonly filters: OneEuroFilter[]

  constructor(componentCount: number, cfg: OneEuroConfig = DEFAULT_ONE_EURO) {
    this.filters = Array.from({ length: componentCount }, () => new OneEuroFilter(cfg))
  }

  filterInto(src: Float32Array, dst: Float32Array, dt: number): void {
    for (let i = 0; i < this.filters.length; i++) {
      dst[i] = this.filters[i]!.filter(src[i]!, dt)
    }
  }

  reset(): void {
    for (const f of this.filters) f.reset()
  }
}
