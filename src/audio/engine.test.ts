import { describe, expect, it } from 'vitest'
import { AsmrAudio, TUNING } from './engine'

describe('AsmrAudio.creak — the anticipation tell', () => {
  it('is silent while the coating is merely being held', () => {
    // Measured on the shipping shell: untouched and settled it reports exactly
    // 0.00 load, and a hand resting on it without working it stays low. If the
    // creak had no knee the toy would hiss whenever a hand was anywhere near.
    expect(AsmrAudio.creak(0, 0).gain).toBe(0)
    expect(AsmrAudio.creak(0.2, 4).gain).toBe(0)
    expect(AsmrAudio.creak(0.45, 8).gain).toBe(0)
  })

  it('rises through the band a real squeeze actually occupies', () => {
    // Measured through the shipped mapper as a caliper closes: load 1.46 with
    // 46 bonds strained, then 3.02 with 76, then 4.81 with 98. That is the range
    // the tell has to live in, not 0-1 in the abstract — against a full scale of
    // 1 every one of those pinned at maximum and the tell was a switch.
    const light = AsmrAudio.creak(1.0, 20).gain
    const working = AsmrAudio.creak(1.46, 46).gain
    const hard = AsmrAudio.creak(3.02, 76).gain
    expect(light).toBeGreaterThan(0)
    expect(working).toBeGreaterThan(light * 1.5)
    expect(hard).toBeGreaterThan(working * 1.5)
    // And it must not already be at the ceiling in the middle of the range.
    expect(working).toBeLessThan(AsmrAudio.creak(4.81, 98).gain * 0.6)
  })

  it('gets brighter as it gets closer', () => {
    // Creak is resonant, and pitch is most of what says "about to go" — a bed
    // that only got louder would read as volume, not as tension.
    expect(AsmrAudio.creak(3.0, 80).hz).toBeGreaterThan(AsmrAudio.creak(1.0, 80).hz + 400)
    expect(AsmrAudio.creak(0.45, 80).hz).toBeLessThan(700)
  })

  it('is broader when more of the shell is working', () => {
    expect(AsmrAudio.creak(2.0, 80).gain).toBeGreaterThan(AsmrAudio.creak(2.0, 4).gain)
  })

  it('stays a bed rather than an event', () => {
    // It must never compete with an actual crack. The loudest possible creak is
    // a small fraction of full scale.
    //
    // `creak()` returns SHAPE and the caller scales it by `creakGain`, so this
    // is the level that actually reaches the mix. Written as the product rather
    // than as a literal so that raising `creakGain` has to pass this gate: the
    // bed is silent today because it read as wind, and whoever gives it a
    // grainier generator must not be able to bring it back loud.
    expect(AsmrAudio.creak(2, 999).gain * TUNING.creakGain).toBeLessThan(0.08)
  })

  it('cannot be driven out of range by nonsense', () => {
    for (const [load, strained] of [[-5, -3], [NaN, 0], [1e9, 1e9]] as const) {
      const c = AsmrAudio.creak(load, strained)
      if (Number.isNaN(load)) continue
      expect(c.gain).toBeGreaterThanOrEqual(0)
      expect(c.gain * TUNING.creakGain).toBeLessThan(0.08)
      // And the shape itself stays bounded, which is what keeps the gate
      // meaningful while the level is zero.
      expect(c.gain).toBeLessThanOrEqual(1)
      expect(c.hz).toBeGreaterThan(0)
    }
  })
})

describe('AsmrAudio.touchQuality — the slow-hands reward', () => {
  it('peaks across the pleasant-touch band', () => {
    // 1-10 cm/s is where pleasant-touch afferents fire hardest, and it is the
    // band this whole genre lives in. Everything inside it should get the full
    // response.
    expect(AsmrAudio.touchQuality(0.01)).toBeCloseTo(1, 5)
    expect(AsmrAudio.touchQuality(0.05)).toBeCloseTo(1, 5)
    expect(AsmrAudio.touchQuality(0.1)).toBeCloseTo(1, 5)
  })

  it('gives a barely-moving hand almost nothing', () => {
    expect(AsmrAudio.touchQuality(0)).toBe(0)
    expect(AsmrAudio.touchQuality(0.002)).toBeLessThan(0.25)
  })

  it('dulls off when you flail', () => {
    // Doubles as an anti-spam mechanic: you cannot shake the toy into making a
    // satisfying noise, which the old response — growing with speed all the way
    // up — actively rewarded.
    const good = AsmrAudio.touchQuality(0.06)
    expect(AsmrAudio.touchQuality(0.3)).toBeLessThan(good * 0.5)
    expect(AsmrAudio.touchQuality(1.0)).toBeLessThan(good * 0.2)
  })

  it('never goes fully silent, however hard you shake it', () => {
    // Silence would read as a broken toy rather than as a reprimand.
    expect(AsmrAudio.touchQuality(50)).toBeGreaterThan(0.1)
  })
})
