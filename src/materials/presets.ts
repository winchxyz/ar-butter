/**
 * Material presets.
 *
 * Every number here traces to docs/RESEARCH-02-3d-architecture.md, which in turn
 * traces to measured literature where it exists. Values marked UNVERIFIED are
 * order-of-magnitude engineering estimates — the simulation deliberately consumes
 * mostly DIMENSIONLESS quantities (failure strain, Weibull modulus, adhesion) so
 * that uncertainty in absolute GPa figures is not load-bearing.
 */

export interface CoreMaterial {
  id: string
  label: string

  /**
   * Time for the surface to recover 90% of a released indentation, seconds.
   *
   * Exposed as the OBSERVED recovery time, not as a solver time constant. The
   * research flags this as the project's most dangerous footgun: for a standard
   * viscoelastic solid the internal relaxation constant is ~25x SHORTER than the
   * visible recovery, so typing the number you want straight into an exponential
   * gives a body that takes a minute and a half to rise. Converting here, once,
   * means callers can never get it wrong. Infinity = never recovers.
   */
  recovery90s: number
  /**
   * Stiffness of the shape-matching attractor, as a divisor of `e0`.
   *
   * The lattice's only GLOBAL restoring force. Without it the remaining
   * constraint set is linearly unstable: measured on the shipping preset with
   * nothing touching it, displacing one node by 0.2 mm at zero velocity grew to
   * 1266 mm/s and 5.6 mm of RMS deformation within 0.7 s. Larger divisor =
   * weaker attractor = deeper dents, but there is a floor below which it stops
   * stabilising anything.
   */
  equilibriumRatio?: number

  /** Instantaneous stiffness, Pa. Sets how much springs back the moment you let go. */
  e0: number
  /** Static yield, Pa. Below this the surface is elastic and forgets nothing. */
  yieldStatic: number
  /** Yield for PERMANENT deformation, Pa. Very high = the dent always recovers. */
  yieldPermanent: number
  /**
   * Dynamic/static yield ratio. Cohesive granular media are measurably harder to
   * start moving than to keep moving (PNAS 2020) — that hysteresis is what makes
   * sand feel like it "gives way" rather than sinking smoothly.
   */
  dynamicYieldRatio: number
  /** Viscosity, Pa·s. Governs how fast the surface flows once past yield. */
  viscosity: number

  /**
   * Rate crossover speed, m/s. THE kinetic-sand parameter: below it the material
   * creeps like a liquid, above it the capillary bridges go viscous and it
   * stiffens and fractures. Measured to sit around 1 mm/s — squarely inside the
   * range of a human hand, which is exactly why the stuff feels alive.
   */
  rateCrossover: number
  /** Stiffness multiplier reached well above the crossover speed. */
  rateStiffening: number

  /**
   * Volume conservation, 0..1. Only butter actually preserves volume. Foam
   * expels air (~0), kinetic sand compacts to 59% of its loose volume (~0.4).
   * Drives how much displaced material piles into a rim around the dent.
   */
  volumeConservation: number

  /** Packing fraction range; worked areas densify, darken and stiffen. */
  packMin: number
  packMax: number
}

/**
 * The shipped object. A moulded slow-rise PU foam stick — 87-92% air, open
 * cells, and a full recovery measured in seconds rather than milliseconds.
 */
export const BUTTER_SQUISHY: CoreMaterial = {
  id: 'squishy',
  label: 'Butter squishy',
  recovery90s: 4.0,
  e0: 76_180, // Prony fit, 65 kg/m3 viscoelastic PU foam
  yieldStatic: 700,
  yieldPermanent: 40_000, // effectively never, so dents always come back
  dynamicYieldRatio: 0.87,
  viscosity: 5_500,
  rateCrossover: 0.004,
  rateStiffening: 3,
  volumeConservation: 0.05, // air is expelled; almost no rim
  packMin: 0.05,
  packMax: 0.20,
}

/**
 * THE SHIPPED CORE. Plastic, not springy.
 *
 * `BUTTER_SQUISHY` above is a faithful slow-rise PU foam and it is the wrong
 * object. Played, it reads as rubber: every dent springs back within seconds, so
 * squeezing achieves nothing you can look at and there is no such thing as
 * working the material. The brief has been "closer to kinetic sand" from the
 * start, and the reference is something you deform and it STAYS deformed.
 *
 * `recovery90s: Infinity` is the load-bearing change and it is a switch, not a
 * dial: `solveShapeMatch` returns immediately for a material that never
 * recovers, so the whole global rest-shape restorer — the thing that was pulling
 * every squeeze back out — is gone, and `relax()` stops restoring rest lengths.
 * What is left is plastic flow, which is what a squish actually is.
 *
 * Softer than the foam too (e0 76 kPa -> 34 kPa) with a low yield, so a
 * fingertip moves it rather than merely denting it.
 */
export const BUTTER_PLASTIC: CoreMaterial = {
  id: 'plastic',
  label: 'Butter squish',
  recovery90s: Infinity,
  // A weaker attractor than the elastic presets use, so a fingertip leaves a
  // real dent rather than a dimple. Below about e0/400 it stops stabilising the
  // lattice at all, so this is not a free knob.
  equilibriumRatio: 800,
  e0: 34_000,
  yieldStatic: 260,
  yieldPermanent: 300,
  dynamicYieldRatio: 0.9,
  viscosity: 3_200,
  rateCrossover: 0.003,
  rateStiffening: 4,
  // Some rim, well short of incompressible: it should pile up a little where a
  // finger pushes without behaving like a fluid.
  volumeConservation: 0.35,
  packMin: 0.2,
  packMax: 0.5,
}

/** Debug preset. Validates the model's range; not player-facing in v1. */
export const KINETIC_SAND: CoreMaterial = {
  id: 'sand',
  label: 'Kinetic sand',
  recovery90s: Infinity,
  e0: 400_000,
  yieldStatic: 900, // unconfined; the literature's 4.7 kPa is a shear-box intercept
  yieldPermanent: 900,
  dynamicYieldRatio: 0.87,
  viscosity: 2_400,
  rateCrossover: 0.001, // the measured crossover
  rateStiffening: 10,
  volumeConservation: 0.40, // genuinely compacts
  packMin: 0.37,
  packMax: 0.63,
}

/** Debug preset: plastic fat. The only one of the three that preserves volume. */
export const REAL_BUTTER: CoreMaterial = {
  id: 'butter',
  label: 'Butter (20°C)',
  recovery90s: Infinity,
  e0: 200_000,
  yieldStatic: 600,
  yieldPermanent: 800,
  dynamicYieldRatio: 0.95,
  viscosity: 9_000,
  rateCrossover: 0.002,
  rateStiffening: 1.5,
  volumeConservation: 1.0, // smears, piles up a rim
  packMin: 0.5,
  packMax: 0.5,
}

export const CORE_MATERIALS = [BUTTER_SQUISHY, KINETIC_SAND, REAL_BUTTER] as const

// ---------------------------------------------------------------------------

export interface CoatingMaterial {
  id: string
  label: string

  /** Surface strain at which crazing starts. */
  epsFail: number
  /**
   * Weibull modulus of local failure strain. Low = ragged, cracks wander and
   * arrive at different times. High = the whole shell crazes at once.
   */
  weibullM: number
  /** Branching probability per propagation step. Sets craze density. */
  branchP: number
  /** Direction jitter per step. 0 = a clean straight snap, 1 = meandering craze. */
  tortuosity: number
  /**
   * Target area of a detached flake, mm².
   *
   * Read by `ShellSim` as the size a crack ring grows to before it closes its
   * own cut, and calibrated: measured at 8 mm/3 s over three layout seeds, the
   * area actually released tracks this within ~15% from 200 to 700 mm², and
   * past ~1200 it leaks past the girth cap. 0 means a ring never grows, which
   * is the negative control.
   */
  flakeAreaMm2: number
  /** Bond strength to the core, 0..1. Decides when a cracked plate lets go. */
  adhesion: number
  /** Plastic strain absorbed before fracture. 0 = glass, 1 = smears and never cracks. */
  ductility: number
  thicknessMm: number

  appearance: {
    /**
     * Base colour, sRGB components 0-1.
     *
     * The comment here read "linear-space" and was wrong about its own only
     * consumer: `shellRenderer.ts` passes it to `Color.setRGB(..., SRGB)`, so
     * 0.97 has always meant 247/255 and not a linear 0.97. Corrected rather
     * than the code changed — every authored value in this file was chosen by
     * eye against the render, so they are sRGB whatever the comment said.
     */
    color: [number, number, number]
    roughness: number
    ior: number
    /** Absorption coefficient, 1/mm. High = opaque, low = light travels through. */
    absorption: number
    sssRadiusMm: number
    sheen: number
  }

  audio: {
    /** Fundamental of the fracture modal ring, Hz. */
    f0: number
    /** Resonance sharpness. High = a tonal SNAP, low = a dull thud. */
    q: number
    nModes: number
    /** 0 = pure tone, 1 = pure noise. */
    noiseRatio: number
    /** Craze events per second per unit strain rate. */
    crackleLambda: number
  }
}

/** Dry plates snapping off. The default coating. */
export const HARD_WAX: CoatingMaterial = {
  id: 'hardwax',
  label: 'Hard wax',
  // 1.7%, not the 0.8% first assumed. Bulk paraffin's tensile modulus is
  // 0.11-0.21 GPa; the 1.9-3.5 GPa figures in the literature are nanoindentation
  // on composites and do not describe a poured coating. The higher failure
  // strain is why real wax sheds a patch of plates per press rather than half
  // its shell.
  epsFail: 0.017,
  weibullM: 6,
  branchP: 0.25,
  tortuosity: 0.35,
  // 400, not the 90 authored while nothing read this field. 400 mm² is 5-6
  // plates at the 81 mm² median, which is RESEARCH-04's "5-12 large first-break
  // plates". At 90 the measured release was 0-2 plates — still chips.
  flakeAreaMm2: 400,
  // 0.45, not the 0.35 that shipped. `ShellSim` reads this as the fraction of
  // plates that cling, and at 0.35 two thirds of the coat is stuck to nothing:
  // any plate the ring router cuts free simply drops. Measured on the play rig
  // (`playProbe.ts`, the live 90-plate layout, a 12 mm caliper, four layout
  // seeds), plates still on the object after sixty seconds of squeezing:
  //
  //   0.35   39.0   (44, 38, 43, 31 by seed — one layout under the 36 gate)
  //   0.45   45.8   (51, 42, 52, 38 — every layout clear)
  //   0.55   53.5   but largestRelease collapses to 5,9,4,1
  //
  // 0.55 is where it stops being free: `releaseProbe` at 8 mm/2 s holds
  // 5,9,20,6 at both 0.35 and 0.45 and falls apart above, because the majority
  // rule releases a k-plate piece with P(Binom(k, adhesion) < k/2), which is
  // flat in k below 0.5 and collapses with k above it. 0.45 is the last value
  // on the safe side of that, and it is still a coat that is mostly not stuck —
  // nowhere near the 100 % the README's `S` key hints at.
  adhesion: 0.45,
  ductility: 0.05,
  thicknessMm: 1.2,
  appearance: {
    // Reference photos settle this: a dipped wax coat is TRANSLUCENT, not white.
    // The butter's yellow and the blue printed "BUTTER" read straight through it,
    // only slightly diffused, and the coat merely frosts them as layers build up.
    // An opaque white coat was the single biggest reason this read as soap.
    color: [0.97, 0.945, 0.86],
    roughness: 0.14,
    ior: 1.44,
    // Low absorption = light gets through. This drives `transmission`.
    absorption: 0.22,
    sssRadiusMm: 3.0,
    sheen: 0.35,
  },
  audio: { f0: 1200, q: 30, nModes: 12, noiseRatio: 0.45, crackleLambda: 900 },
}

/** One loud SNAP and big slabs — chosen as the maximal contrast to hard wax. */
export const CHOCOLATE: CoatingMaterial = {
  id: 'chocolate',
  label: 'Chocolate',
  epsFail: 0.005,
  weibullM: 9,
  branchP: 0.10,
  tortuosity: 0.15,
  flakeAreaMm2: 500,
  adhesion: 0.25,
  ductility: 0.02,
  thicknessMm: 2.0,
  appearance: {
    color: [0.13, 0.07, 0.04],
    roughness: 0.18,
    ior: 1.50,
    absorption: 12,
    sssRadiusMm: 0.4,
    sheen: 0.35,
  },
  audio: { f0: 800, q: 45, nModes: 16, noiseRatio: 0.25, crackleLambda: 250 },
}

/** Shatters into a glitter shower. Data-only until the fracture system grows up. */
export const SUGAR_GLASS: CoatingMaterial = {
  id: 'sugarglass',
  label: 'Sugar glass',
  epsFail: 0.002,
  weibullM: 20,
  branchP: 0.75,
  tortuosity: 0.10,
  flakeAreaMm2: 12,
  adhesion: 0.15,
  ductility: 0.0,
  thicknessMm: 1.5,
  appearance: {
    color: [0.92, 0.94, 0.97],
    roughness: 0.06,
    ior: 1.52,
    absorption: 0.15,
    sssRadiusMm: 6.0,
    sheen: 0.6,
  },
  audio: { f0: 5000, q: 60, nModes: 24, noiseRatio: 0.35, crackleLambda: 5000 },
}

/** Brittle lacquer with a glassy tick; peels in sheets rather than flaking. */
export const NAIL_POLISH: CoatingMaterial = {
  id: 'nailpolish',
  label: 'Nail polish',
  epsFail: 0.015,
  weibullM: 12,
  branchP: 0.55,
  tortuosity: 0.20,
  flakeAreaMm2: 14,
  adhesion: 0.70,
  ductility: 0.15,
  thicknessMm: 0.04,
  appearance: {
    color: [0.72, 0.10, 0.28],
    roughness: 0.04,
    ior: 1.52,
    absorption: 50,
    sssRadiusMm: 0,
    sheen: 0.5,
  },
  audio: { f0: 3500, q: 20, nModes: 8, noiseRatio: 0.60, crackleLambda: 2400 },
}

/** Reluctant peel, no snap. The negative control for "does the shell crack?". */
export const SOFT_WAX: CoatingMaterial = {
  id: 'softwax',
  label: 'Soft wax',
  epsFail: 0.20,
  weibullM: 3,
  branchP: 0.05,
  tortuosity: 0.60,
  flakeAreaMm2: 0,
  adhesion: 0.85,
  ductility: 0.80,
  thicknessMm: 2.0,
  appearance: {
    color: [0.86, 0.83, 0.74],
    roughness: 0.55,
    ior: 1.44,
    absorption: 1.0,
    sssRadiusMm: 3.0,
    sheen: 0.15,
  },
  audio: { f0: 400, q: 6, nModes: 5, noiseRatio: 0.85, crackleLambda: 60 },
}

export const COATINGS = [HARD_WAX, CHOCOLATE, SUGAR_GLASS, NAIL_POLISH, SOFT_WAX] as const

export function coatingById(id: string): CoatingMaterial {
  return COATINGS.find((c) => c.id === id) ?? HARD_WAX
}
