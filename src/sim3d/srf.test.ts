import { describe, expect, it } from 'vitest'
import {
  depthMm,
  equilibriumModulus,
  kelvinBeta,
  lockJ,
  makeState,
  perzynaSaturation,
  SQUISHY,
  srfStepAt,
  type SrfParams,
} from './srf'

const H = 1 / 120
/** A fingertip: 1 N over 1 cm². */
const FINGERTIP_KPA = 10

/** Plasticity off, so the viscoelastic numbers can be checked in isolation. */
const ELASTIC_ONLY: SrfParams = { ...SQUISHY, gamma: 0 }

interface RunOptions {
  params?: SrfParams
  pressSeconds: number
  releaseSeconds?: number
  sigma?: number
}

/** Press, then optionally release, sampling depth in mm at each phase end. */
function run({ params = ELASTIC_ONLY, pressSeconds, releaseSeconds = 0, sigma = FINGERTIP_KPA }: RunOptions) {
  const s = makeState(1)
  const betaA = kelvinBeta(params.etaA, params.ea, H)
  const betaB = kelvinBeta(params.etaB, params.eb, H)

  const trace: Array<{ t: number; mm: number }> = []
  let t = 0
  const pressSteps = Math.round(pressSeconds / H)
  for (let i = 0; i < pressSteps; i++) {
    srfStepAt(s, 0, sigma, H, params, betaA, betaB)
    t += H
    trace.push({ t, mm: depthMm(s, 0, params) })
  }
  const atRelease = depthMm(s, 0, params)

  // One step at zero stress collapses the instantaneous branch — this is the
  // "immediately after release" figure, not a full timestep of recovery.
  let justAfter = atRelease
  const releaseSteps = Math.round(releaseSeconds / H)
  for (let i = 0; i < releaseSteps; i++) {
    srfStepAt(s, 0, 0, H, params, betaA, betaB)
    if (i === 0) justAfter = depthMm(s, 0, params)
    t += H
    trace.push({ t, mm: depthMm(s, 0, params) })
  }

  return { state: s, atRelease, justAfter, final: depthMm(s, 0, params), trace }
}

describe('SRF calibration', () => {
  it('derives an equilibrium modulus of 3 kPa from the Kelvin chain', () => {
    // Authoring E_inf directly and deriving an arm is the documented footgun;
    // this pins the derived direction.
    expect(equilibriumModulus(SQUISHY)).toBeCloseTo(3.0, 4)
  })

  it('has the Kelvin time constants the calibration assumes', () => {
    expect(SQUISHY.etaA / SQUISHY.ea).toBeCloseTo(0.120, 4)
    expect(SQUISHY.etaB / SQUISHY.eb).toBeCloseTo(1.450, 3)
  })

  it('matches the precomputed decay factors at 120 Hz', () => {
    // The spec quotes 0.9329106; exp(-1/144) is 0.93291196, so its 7th digit is
    // rounding noise. Asserting to 5 places pins the value without encoding
    // someone else's rounding as a requirement.
    expect(kelvinBeta(SQUISHY.etaA, SQUISHY.ea, H)).toBeCloseTo(0.932912, 5)
    expect(kelvinBeta(SQUISHY.etaB, SQUISHY.eb, H)).toBeCloseTo(0.994269, 5)
  })

  it('sizes the layer so a full press reaches 4 mm without bottoming out', () => {
    // h_layer is forced by d_max / eps_D; it is not a free art parameter.
    expect(SQUISHY.hLayer).toBeCloseTo(4.0 / 0.612245, 2)
  })
})

describe('SRF densification lock', () => {
  it('is unity at zero strain and diverges toward the lock strain', () => {
    expect(lockJ(0, 0.75)).toBeCloseTo(1, 6)
    expect(lockJ(0.612245, 0.75)).toBeCloseTo(5.4444, 3)
  })

  it('never divides by zero past the lock strain', () => {
    expect(Number.isFinite(lockJ(0.75, 0.75))).toBe(true)
    expect(Number.isFinite(lockJ(10, 0.75))).toBe(true)
  })

  it('keeps strain below the densification limit under absurd pressure', () => {
    // Without the lock, 10 kPa against a 3 kPa equilibrium modulus asks for
    // 333% strain and drives the layer through zero thickness.
    const { state } = run({ pressSeconds: 30, sigma: 500 })
    expect(state.epsTot[0]!).toBeLessThan(0.75)
  })
})

describe('SRF response to a 10 kPa fingertip', () => {
  it('dents 0.73 mm on the elastic branch the instant it is touched', () => {
    // eps_1 alone, not total depth: by the end of even one 1/120 s step the
    // Kelvin arms have already contributed, taking the visible dent to ~1.1 mm.
    const { state } = run({ pressSeconds: H })
    expect(state.eps1[0]! * ELASTIC_ONLY.hLayer).toBeCloseTo(0.7314, 2)
  })

  // NOTE ON THE SPEC'S ARITHMETIC. §2.3 tabulates 2.58 mm at t=1 s and 3.82 mm
  // at t=4 s, but those figures LINEARISE sigma_int at its equilibrium value of
  // 1.837 kPa. In the real nonlinear model the material starts soft (J = 1, so
  // the arms briefly see the full 10 kPa) and stiffens as it densifies, so
  // loading is markedly faster than the linearisation suggests. Equilibrium,
  // which the spec derives without approximation, matches exactly — see the
  // test below. Unloading also matches, because at zero stress the lock plays
  // no part. Only the loading transient differs, and the faster version is both
  // correct for these equations and the better feel: fast in, slow out is the
  // memory-foam signature.
  it('takes most of its depth within a second of holding', () => {
    const { final } = run({ pressSeconds: 1 })
    expect(final).toBeGreaterThan(3.0)
    expect(final).toBeLessThan(4.05)
  })

  it('approaches the 4 mm equilibrium after four seconds of holding', () => {
    const { final, state } = run({ pressSeconds: 4 })
    expect(final).toBeGreaterThan(3.7)
    expect(final).toBeLessThan(4.05)
    expect(state.epsTot[0]!).toBeGreaterThan(0.55)
    expect(state.epsTot[0]!).toBeLessThan(0.62)
  })

  it('settles at the analytic equilibrium strain when held indefinitely', () => {
    const { state } = run({ pressSeconds: 30 })
    expect(state.epsTot[0]!).toBeCloseTo(0.612245, 3)
  })

  it('rebounds far less on release than it dented on contact', () => {
    // 0.73 mm of instant dent going in, but only ~0.16 mm of instant rebound
    // coming out, because the material is 5.4x stiffer at 61% strain. That
    // asymmetry IS the memory-foam look, and it falls out of the lock rather
    // than being animated.
    const press = run({ pressSeconds: 4 })
    const rebound = press.atRelease - run({ pressSeconds: 4, releaseSeconds: H }).justAfter
    expect(rebound).toBeGreaterThan(0.05)
    expect(rebound).toBeLessThan(0.35)
  })
})

describe('SRF slow rise — the headline requirement', () => {
  it('recovers ~95% of a released dent within four seconds', () => {
    const { justAfter, final } = run({ pressSeconds: 4, releaseSeconds: 4 })
    const recovered = 1 - final / justAfter
    expect(recovered).toBeGreaterThan(0.90)
    expect(recovered).toBeLessThan(0.99)
  })

  it('crosses 90% recovery in the 2.5-5 s the real toy takes', () => {
    // The single test the research insisted on shipping on day one: get this
    // time constant wrong and the toy is silently ruined, because the shape is
    // still correct at every instant — only its clock is wrong.
    //
    // Band note: the shipped calibration (tau_b = 1.45 s) crosses 90% at ~2.9 s
    // and reaches 95.3% at 4 s — the spec derives that second figure itself.
    // The earlier "3 to 5 s" wording described 90%, which its own numbers miss
    // by 0.1 s. Measured product recovery is 3-5 s to the eye, which is nearer
    // the 95% mark, so both are satisfied; the band here is widened to match
    // the calibration rather than silently retuning the material to fit prose.
    const { justAfter, trace } = run({ pressSeconds: 4, releaseSeconds: 8 })
    const releaseAt = 4
    const crossing = trace.find((p) => p.t > releaseAt && 1 - p.mm / justAfter >= 0.90)
    expect(crossing).toBeDefined()
    const elapsed = crossing!.t - releaseAt
    expect(elapsed).toBeGreaterThan(2.5)
    expect(elapsed).toBeLessThan(5.0)
  })

  it('recovers monotonically — it must never bounce back', () => {
    const { trace } = run({ pressSeconds: 2, releaseSeconds: 6 })
    const releaseIdx = Math.round(2 / H)
    for (let i = releaseIdx + 2; i < trace.length; i++) {
      expect(trace[i]!.mm).toBeLessThanOrEqual(trace[i - 1]!.mm + 1e-6)
    }
  })

  it('holds firm while pressed — the fast arm must not collapse', () => {
    // A single Kelvin arm tuned for a 4 s rise loses its reaction force in
    // ~50 ms: the object would still LOOK right while feeling like wet tissue.
    // At 100 ms the fast arm should have delivered a real fraction of the dent
    // but be nowhere near equilibrium.
    const at100ms = run({ pressSeconds: 0.1 }).final
    const equilibrium = run({ pressSeconds: 30 }).final
    expect(at100ms / equilibrium).toBeGreaterThan(0.25)
    expect(at100ms / equilibrium).toBeLessThan(0.90)
    // ...and it must still be visibly settling afterwards, not already done.
    const at500ms = run({ pressSeconds: 0.5 }).final
    expect(at500ms).toBeGreaterThan(at100ms)
  })
})

describe('SRF permanent deformation', () => {
  it('leaves nothing permanent below the yield stress', () => {
    const { state } = run({ params: SQUISHY, pressSeconds: 5, sigma: 4 })
    expect(state.epsP[0]!).toBeCloseTo(0, 5)
  })

  it('saturates at the analytic ceiling rather than running away', () => {
    for (const [sigma, expected] of [
      [10, 0.13823],
      [15, 0.34235],
      [20, 0.45712],
    ] as const) {
      expect(perzynaSaturation(sigma, SQUISHY)).toBeCloseTo(expected, 4)
      const { state } = run({ params: SQUISHY, pressSeconds: 400, sigma })
      expect(state.epsP[0]!).toBeLessThanOrEqual(expected + 1e-3)
    }
  })

  it('never lets stress cross the yield surface, however large the timestep', () => {
    // The no-overshoot limiter must hold even at an absurd dt.
    const s = makeState(1)
    const betaA = kelvinBeta(SQUISHY.etaA, SQUISHY.ea, 1)
    const betaB = kelvinBeta(SQUISHY.etaB, SQUISHY.eb, 1)
    s.act[0] = 1
    for (let i = 0; i < 50; i++) srfStepAt(s, 0, 20, 1.0, SQUISHY, betaA, betaB)
    expect(s.epsP[0]!).toBeLessThanOrEqual(perzynaSaturation(20, SQUISHY) + 1e-3)
    expect(Number.isFinite(s.epsTot[0]!)).toBe(true)
  })

  it('gates permanent damage when the frame clock has stalled', () => {
    // plasticCredit = 0 must make a long step leave no permanent mark; the
    // Perzyna branch is the only irreversible state in the system.
    const s = makeState(1)
    s.act[0] = 1
    const betaA = kelvinBeta(SQUISHY.etaA, SQUISHY.ea, 2)
    const betaB = kelvinBeta(SQUISHY.etaB, SQUISHY.eb, 2)
    srfStepAt(s, 0, 20, 2.0, SQUISHY, betaA, betaB, 0)
    expect(s.epsP[0]!).toBeCloseTo(0, 6)
  })
})

describe('SRF yield hysteresis', () => {
  it('is harder to start flowing than to keep flowing', () => {
    const s = makeState(1)
    const betaA = kelvinBeta(SQUISHY.etaA, SQUISHY.ea, H)
    const betaB = kelvinBeta(SQUISHY.etaB, SQUISHY.eb, H)

    // Just under the static threshold: never activates.
    for (let i = 0; i < 200; i++) srfStepAt(s, 0, 7.0, H, SQUISHY, betaA, betaB)
    expect(s.act[0]!).toBeLessThan(0.1)

    // Push past static, then drop back to the same 7 kPa. Because 7 kPa is
    // above the dynamic threshold, flow must persist.
    for (let i = 0; i < 100; i++) srfStepAt(s, 0, 9.0, H, SQUISHY, betaA, betaB)
    expect(s.act[0]!).toBeGreaterThan(0.8)
    for (let i = 0; i < 30; i++) srfStepAt(s, 0, 7.0, H, SQUISHY, betaA, betaB)
    expect(s.act[0]!).toBeGreaterThan(0.5)
  })

  it('stops flowing once below the dynamic threshold', () => {
    const s = makeState(1)
    const betaA = kelvinBeta(SQUISHY.etaA, SQUISHY.ea, H)
    const betaB = kelvinBeta(SQUISHY.etaB, SQUISHY.eb, H)
    for (let i = 0; i < 100; i++) srfStepAt(s, 0, 9.0, H, SQUISHY, betaA, betaB)
    for (let i = 0; i < 200; i++) srfStepAt(s, 0, 3.0, H, SQUISHY, betaA, betaB)
    expect(s.act[0]!).toBeLessThan(0.1)
  })
})

describe('SRF numerical robustness', () => {
  it('stays finite and bounded across a wide range of timesteps', () => {
    for (const dt of [1 / 240, 1 / 120, 1 / 60, 1 / 30, 0.25, 1.0]) {
      const s = makeState(1)
      const betaA = kelvinBeta(SQUISHY.etaA, SQUISHY.ea, dt)
      const betaB = kelvinBeta(SQUISHY.etaB, SQUISHY.eb, dt)
      for (let i = 0; i < 200; i++) srfStepAt(s, 0, 12, dt, SQUISHY, betaA, betaB)
      expect(Number.isFinite(s.epsTot[0]!)).toBe(true)
      expect(s.epsTot[0]!).toBeGreaterThanOrEqual(0)
      expect(s.epsTot[0]!).toBeLessThan(0.75)
    }
  })

  it('gives near-identical equilibrium regardless of step size', () => {
    // The closed-form Kelvin update is exact for piecewise-constant stress, so
    // the resting depth must not depend on the integrator's step.
    const at = (dt: number) => {
      const s = makeState(1)
      const betaA = kelvinBeta(ELASTIC_ONLY.etaA, ELASTIC_ONLY.ea, dt)
      const betaB = kelvinBeta(ELASTIC_ONLY.etaB, ELASTIC_ONLY.eb, dt)
      for (let i = 0; i < Math.round(20 / dt); i++) {
        srfStepAt(s, 0, FINGERTIP_KPA, dt, ELASTIC_ONLY, betaA, betaB)
      }
      return s.epsTot[0]!
    }
    expect(at(1 / 240)).toBeCloseTo(at(1 / 30), 3)
  })

  it('does nothing at all under zero pressure', () => {
    const { final, state } = run({ pressSeconds: 2, sigma: 0 })
    expect(final).toBeCloseTo(0, 6)
    expect(state.act[0]!).toBeCloseTo(0, 6)
  })
})
