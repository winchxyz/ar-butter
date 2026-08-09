/**
 * The surface rheology element — one texel's worth of butter squishy.
 *
 * A generalised KELVIN chain (common stress, additive strains) with a
 * multiplicative densification lock and a Perzyna slider for permanent damage:
 *
 *   ε_tot = ε₁ + ε_a + ε_b + ε_p
 *   σ     = J(ε_tot) · σ_int,   J(ε) = 1/(1 − ε/ε_D)
 *
 *   ε₁     elastic       σ_int = E₁ε₁                 recovers instantly
 *   ε_a    Kelvin, fast  η_a ε̇_a + E_a ε_a = σ_int    recovers, τ ≈ 0.12 s
 *   ε_b    Kelvin, slow  η_b ε̇_b + E_b ε_b = σ_int    recovers, τ ≈ 1.45 s
 *   ε_p    Perzyna       hardening slider              never recovers
 *
 * Four decisions here are load-bearing and each was arrived at by getting it
 * wrong first:
 *
 * 1. TWO Kelvin arms, not one. τ_recovery/τ_relaxation = E₀/E_∞ is an identity,
 *    not a free knob — a single arm tuned for a 4 s rise has its reaction force
 *    collapse in ~50 ms, so the object would feel like wet tissue while still
 *    *looking* right. The fast arm carries the resistance you feel; the slow arm
 *    carries the rise you watch.
 *
 * 2. KELVIN, not Maxwell/Prony. The state layout is additive STRAINS under a
 *    common stress, which is exactly a Kelvin chain. A Prony series is the dual
 *    (additive stresses, common strain) and would be the wrong topology.
 *
 * 3. The densification lock is MULTIPLICATIVE ON THE WHOLE ELEMENT. Without it,
 *    10 kPa against a 3 kPa equilibrium modulus asks for 333% strain and drives
 *    the layer through zero thickness. Applying it to the equilibrium branch
 *    alone inverts the model — the tangent modulus overtakes E₁ and the foam
 *    recovers faster than it dents.
 *
 * 4. The Kelvin arms integrate in CLOSED FORM (ε ← βε + (1−β)σ/E). Exact for
 *    piecewise-constant stress, monotone for any dt including dt → ∞, and it
 *    cannot oscillate. Forward Euler on the fast arm needs dt < 0.24 s, which a
 *    dropped frame would breach.
 *
 * Units are kPa, mm, s throughout, so pressure[kPa] = stiffness[kPa/mm] ×
 * depth[mm] and no unit-conversion constants ever appear.
 */

export interface SrfParams {
  /** Thickness of the deforming layer, mm. Sets how deep a full press goes. */
  hLayer: number

  /** Instantaneous modulus, kPa. */
  e1: number
  /** Fast Kelvin arm. */
  ea: number
  etaA: number
  /** Slow Kelvin arm — this is the one you watch rise. */
  eb: number
  etaB: number

  /**
   * Densification strain limit. The layer cannot compress past this; approaching
   * it stiffens the material without bound, like foam cells bottoming out.
   */
  epsD: number

  /** Perzyna slider: yield, reference stress, rate, exponent, hardening. */
  sigY0: number
  sigRef: number
  gamma: number
  n: number
  k: number

  /**
   * Static and dynamic yield, kPa. Cohesive media are measurably harder to start
   * moving than to keep moving, and that gap is what makes a press feel like it
   * "gives" rather than sinking smoothly. τ_dyn must stay below τ_stat.
   */
  tauStat: number
  tauDyn: number
  /** Activation rise/fall times, s. Asymmetric, which is what creates hysteresis. */
  tauRise: number
  tauFall: number
}

/** The shipped butter-squishy calibration. Every value is derived in §2.3. */
export const SQUISHY: SrfParams = {
  hLayer: 6.5333,
  e1: 76.0,
  ea: 12.0,
  etaA: 1.44, // τ_a = 0.120 s
  eb: 4.22222,
  etaB: 6.12222, // τ_b = 1.450 s
  epsD: 0.75,
  sigY0: 8.0,
  sigRef: 8.0,
  gamma: 0.08,
  n: 1,
  k: 1.5,
  tauStat: 8.0,
  tauDyn: 5.6,
  tauRise: 0.030,
  tauFall: 0.120,
}

/** Equilibrium modulus, derived — never author this directly (see note 1). */
export function equilibriumModulus(p: SrfParams): number {
  return 1 / (1 / p.e1 + 1 / p.ea + 1 / p.eb)
}

/** Densification factor. Clamped so a runaway strain cannot divide by zero. */
export function lockJ(eps: number, epsD: number): number {
  return 1 / Math.max(1 - eps / epsD, 0.05)
}

/**
 * Strain the slider saturates at for a given stress. Flow shuts itself off at a
 * pressure-dependent ceiling and can never run away — provided the hardening
 * tracks ε_p only and never ε_tot.
 */
export function perzynaSaturation(sigma: number, p: SrfParams): number {
  if (sigma <= p.sigY0) return 0
  return 1 - Math.pow(sigma / p.sigY0, -1 / p.k)
}

/** Per-arm decay factor for the closed-form Kelvin update. */
export function kelvinBeta(eta: number, e: number, dt: number): number {
  return Math.exp((-dt * e) / eta)
}

/** Mutable state of one element. Arrays so the grid can share the same code. */
export interface SrfState {
  epsA: Float32Array
  epsB: Float32Array
  epsP: Float32Array
  /** Flow activation, 0..1. Gates the irreversible branch with hysteresis. */
  act: Float32Array
  /** Outputs. */
  eps1: Float32Array
  epsTot: Float32Array
}

export function makeState(count: number): SrfState {
  return {
    epsA: new Float32Array(count),
    epsB: new Float32Array(count),
    epsP: new Float32Array(count),
    act: new Float32Array(count),
    eps1: new Float32Array(count),
    epsTot: new Float32Array(count),
  }
}

/**
 * Advance one element by dt under applied pressure `sigma` (kPa).
 *
 * `betaA`/`betaB` are precomputed per-frame from dt — they are the only
 * transcendental functions in the update and hoisting them out of a 32k-texel
 * loop is most of the reason this fits the budget.
 *
 * `plasticCredit` gates permanent damage after a frame-time spike. The Perzyna
 * branch is the ONLY irreversible state in the system, so a single 2-second
 * stall integrated at face value would permanently crush the object.
 */
export function srfStepAt(
  s: SrfState,
  i: number,
  sigma: number,
  dt: number,
  p: SrfParams,
  betaA: number,
  betaB: number,
  plasticCredit = 1,
): void {
  const epsA = s.epsA[i]!
  const epsB = s.epsB[i]!
  const epsP = s.epsP[i]!

  // --- instantaneous branch, closed form -----------------------------------
  // σ = J(ε₁ + ε_old)·E₁ε₁ is linear in ε₁, so no Newton iteration is needed.
  const epsOld = epsA + epsB + epsP
  const eps1 = (sigma * (1 - epsOld / p.epsD)) / (p.e1 + sigma / p.epsD)

  const epsTot = eps1 + epsOld
  const j = lockJ(epsTot, p.epsD)
  // Internal stress is what the Kelvin arms actually feel, after the lock has
  // taken its share. Feeding them the applied stress instead would let a
  // densified element keep flowing as if it were fresh.
  const sigInt = sigma / j

  // --- Kelvin arms, exact exponential --------------------------------------
  let nextA = betaA * epsA + (1 - betaA) * (sigInt / p.ea)
  let nextB = betaB * epsB + (1 - betaB) * (sigInt / p.eb)

  // --- Perzyna slider ------------------------------------------------------
  let nextP = epsP
  const sigY = p.sigY0 * Math.pow(Math.max(1 - epsP, 1e-4), -p.k)
  const f = sigma - sigY
  if (f > 0) {
    // Activation gates flow with rise/fall hysteresis, so the surface does not
    // chatter between flowing and stuck at the threshold.
    const flowRate = p.gamma * Math.pow(f / p.sigRef, p.n) * s.act[i]!
    // The limiter is exactly the plastic strain that returns stress to the
    // yield surface: stress can never cross it whatever gamma or dt are.
    const maxStep = f / (p.e1 * j)
    nextP = epsP + Math.min(flowRate * dt, maxStep) * plasticCredit
  }

  // --- activation ----------------------------------------------------------
  const target = sigma > p.tauStat ? 1 : sigma < p.tauDyn ? 0 : s.act[i]!
  const tau = target > s.act[i]! ? p.tauRise : p.tauFall
  s.act[i] = s.act[i]! + (target - s.act[i]!) * (1 - Math.exp(-dt / tau))

  // --- densification barrier ----------------------------------------------
  // The constitutive law is only defined below ε_D; past it, J saturates and
  // the model has no meaning. At sane timesteps this never fires, but a huge dt
  // makes the arms jump to a target computed from the PREVIOUS (small) strain,
  // which can momentarily ask for several hundred percent. Shed the excess from
  // the recoverable arms only — ε_p is bounded by its own hardening and must not
  // be rewritten, since it is the one irreversible quantity in the system.
  const maxTotal = 0.985 * p.epsD
  let total = eps1 + nextA + nextB + nextP
  if (total > maxTotal) {
    const arms = nextA + nextB
    if (arms > 1e-9) {
      const keep = Math.max(0, (arms - (total - maxTotal)) / arms)
      nextA *= keep
      nextB *= keep
    }
    total = Math.min(eps1 + nextA + nextB + nextP, maxTotal)
  }

  s.epsA[i] = nextA
  s.epsB[i] = nextB
  s.epsP[i] = nextP
  s.eps1[i] = eps1
  s.epsTot[i] = total
}

/** Indentation depth in mm. */
export function depthMm(s: SrfState, i: number, p: SrfParams): number {
  return s.epsTot[i]! * p.hLayer
}
