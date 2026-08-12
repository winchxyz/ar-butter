/**
 * The one linear congruential generator in this repository.
 *
 * These exact three lines were copy-pasted into TEN files before this one
 * existed — `shell.test.ts`, `ring.test.ts`, `grip.test.ts`, `debris.test.ts`,
 * `depthPin.test.ts`, `releaseProbe`, `playProbe` and three more — each with its
 * own seed and its own `>>> 0`. Ten copies of an algorithm is nine chances for
 * one of them to drift and for two measurements that claim the same seed to
 * disagree.
 *
 * Numerical Recipes' constants, and the pair is not arbitrary: `s` is under
 * 2^32 and the multiplier is about 2^20.7, so the product is under 2^53 and
 * stays exact in a double. A larger multiplier would silently lose bits.
 */
export function lcg(seed: number): () => number {
  let s = seed >>> 0
  // Zero is not a fixed point here — the increment is non-zero — but it IS the
  // value a forgotten parameter produces, and a whole session of "the same
  // seed" that was really "no seed" is the failure this remaps away from.
  if (s === 0) s = 0x9e3779b9
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

/**
 * A seed for a session nobody asked to reproduce.
 *
 * `Math.random` exactly once, at the top, rather than throughout: the point of
 * a seed is that one number is enough to replay everything after it.
 */
export function randomSeed(): number {
  return (Math.random() * 0x100000000) >>> 0
}
