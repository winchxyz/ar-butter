/**
 * The gesture layer, made visible — and countable.
 *
 * Every complaint about the hands so far ("I cannot grab it, I cannot turn it,
 * every time I managed it was by accident") has been argued about rather than
 * measured, because in the mode that ships there is nothing to look at: the
 * augmented room hides the skeleton overlay (`index.html:74`), and the HUD
 * carries `squash` but no gesture state at all. So a player and a session both
 * see the same thing — the butter reacting or not — and neither can tell which
 * of openness, the latch, the caliper or the tracker rate produced it.
 *
 * This is the instrument. It records what the gesture layer decided, frame by
 * frame, and counts the one thing that distinguishes "held" from "flickering":
 * how many times a boolean flipped while the player believed they were holding
 * still. It runs in the app (HUD + `__butter.gestures()`) and in vitest against
 * a recorded landmark capture, so a number taken live can be regressed offline.
 *
 * Nothing here decides anything. It only watches.
 */
import type { CaliperState } from './handContacts'

export interface HandTraceRow {
  index: number
  handedness: 'Left' | 'Right'
  /** `handOpenness` of this hand's metric landmarks. Fist ~1, flat palm ~2+. */
  openness: number
  pinch: number
  press: number
  /** The latched grab the game acts on — `hand.grabbing || fist`. */
  grabbing: boolean
  /** Which half of that was true: the fist test, unlatched. */
  fist: boolean
  /** The strongest caliper state any pair on this hand reached this frame. */
  caliper: CaliperState
  /**
   * How far the raw landmarks moved on the last tracker update, in image
   * pixels — max over all 21. Piecewise-constant between updates by
   * construction, so this reads as the tracker's step size, not as hand speed.
   */
  jumpPx: number
  confidence: number
}

export interface GestureSample {
  /** performance.now() at the render frame this was taken on. */
  t: number
  /** Tracker throughput, Hz, as the tracker itself measures it. */
  trackerHz: number
  /** Plates on the floor, so a rate can be read against the load causing it. */
  fallen: number
  hands: HandTraceRow[]
}

/** A caliper is LATCHED once it has been opened around the object. */
export const isLatched = (s: CaliperState): boolean => s === 'ready' || s === 'squeeze'

/**
 * How many times a boolean sequence changed value.
 *
 * This is the whole measurement. A grab that holds for ten seconds reads 0; a
 * grab that drops and recovers once reads 2. Leading `undefined` (hand not
 * tracked) is skipped rather than counted as a flip, because a hand out of
 * frame is not the same failure as a hand that is tracked and unlatching.
 */
export function countFlips(values: ReadonlyArray<boolean | undefined>): number {
  let flips = 0
  let prev: boolean | undefined
  for (const v of values) {
    if (v === undefined) continue
    if (prev !== undefined && v !== prev) flips++
    prev = v
  }
  return flips
}

/** Longest contiguous stretch where `values[i] === want`. Returns [start, end). */
export function longestRun(
  values: ReadonlyArray<boolean | undefined>,
  want: boolean,
): { start: number; end: number; length: number } {
  let best = { start: 0, end: 0, length: 0 }
  let runStart = -1
  for (let i = 0; i <= values.length; i++) {
    const on = i < values.length && values[i] === want
    if (on && runStart < 0) runStart = i
    if (!on && runStart >= 0) {
      const length = i - runStart
      if (length > best.length) best = { start: runStart, end: i, length }
      runStart = -1
    }
  }
  return best
}

export interface TraceReport {
  seconds: number
  samples: number
  trackerHz: { min: number; median: number; max: number }
  jumpPx: { median: number; p90: number; max: number }
  hands: Array<{
    index: number
    seen: number
    grabFlips: number
    latchFlips: number
    squeezeFlips: number
    openness: { min: number; median: number; max: number }
  }>
}

function stats(v: number[]): { min: number; median: number; max: number } {
  if (v.length === 0) return { min: 0, median: 0, max: 0 }
  const s = [...v].sort((a, b) => a - b)
  return { min: s[0]!, median: s[Math.floor(s.length / 2)]!, max: s[s.length - 1]! }
}

const pick = (sorted: number[], p: number): number =>
  sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]! : 0

/**
 * A rolling window of gesture samples.
 *
 * Sized in samples rather than seconds because the render rate is the one thing
 * measured to be steady (60 fps on every frame of both recordings — see
 * `docs/CAMERA-01.md` Q2), so 3600 is a minute either way.
 */
export class GestureTrace {
  private readonly buf: GestureSample[] = []

  constructor(readonly capacity = 3600) {}

  push(sample: GestureSample): void {
    this.buf.push(sample)
    if (this.buf.length > this.capacity) this.buf.shift()
  }

  clear(): void {
    this.buf.length = 0
  }

  get samples(): readonly GestureSample[] {
    return this.buf
  }

  /** The last `ms` of samples, oldest first. */
  since(ms: number, nowMs?: number): GestureSample[] {
    const end = nowMs ?? this.buf[this.buf.length - 1]?.t ?? 0
    return this.buf.filter((s) => s.t >= end - ms)
  }

  report(windowMs = Infinity, nowMs?: number): TraceReport {
    const w = Number.isFinite(windowMs) ? this.since(windowMs, nowMs) : [...this.buf]
    return summarise(w)
  }
}

/** The same summary, computed over any list of samples — live or replayed. */
export function summarise(w: readonly GestureSample[]): TraceReport {
  const seconds = w.length > 1 ? (w[w.length - 1]!.t - w[0]!.t) / 1000 : 0
  const jumps = w.flatMap((s) => s.hands.map((h) => h.jumpPx)).sort((a, b) => a - b)

  const hands: TraceReport['hands'] = []
  for (const index of [0, 1]) {
    const rows = w.map((s) => s.hands.find((h) => h.index === index))
    const seen = rows.filter(Boolean).length
    if (seen === 0) continue
    hands.push({
      index,
      seen,
      grabFlips: countFlips(rows.map((r) => r?.grabbing)),
      latchFlips: countFlips(rows.map((r) => (r ? isLatched(r.caliper) : undefined))),
      squeezeFlips: countFlips(rows.map((r) => (r ? r.caliper === 'squeeze' : undefined))),
      openness: stats(rows.filter(Boolean).map((r) => r!.openness)),
    })
  }

  return {
    seconds: +seconds.toFixed(2),
    samples: w.length,
    trackerHz: stats(w.map((s) => s.trackerHz)),
    jumpPx: {
      median: +pick(jumps, 0.5).toFixed(1),
      p90: +pick(jumps, 0.9).toFixed(1),
      max: +(jumps[jumps.length - 1] ?? 0).toFixed(1),
    },
    hands,
  }
}
