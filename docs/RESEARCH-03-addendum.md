# ADDENDUM v1.1 — Butter Squishy Architecture Spec

**Status:** supersedes the numbered clauses named below. Everything not named here stands.
**Verified against:** `node_modules/three@0.185.1/src/**` (read directly this session), plus the cited primary literature.
**Date:** 2026‑08‑09.

---

## 1. Corrections

Lead item first. Items C1–C4 are architectural and change file layout; the rest are local.

### C1 — The UV axis assignment is contradictory across subsystems. Fix it now: **u = axial (length), v = circumferential, the seam wraps in *v***

The SRF sizing (256×128, dx = 0.449 mm) only works if u runs along the 115 mm length. The shell/crack work and the render work both assumed the opposite (u around the circumference, `wrapS = RepeatWrapping`, "u‑winding" in the union‑find). Both cannot be true.

**Ruling.** Fix the stick at **L = 115 mm, D = 27.5 mm** (circumference 86.39 mm, a capsule with 13.75 mm hemispherical caps mapped into their own charts — see C2b).

| | axis | texels (SRF) | metric pitch | texels (crack lattice) | metric pitch |
|---|---|---|---|---|---|
| **u** | axial, 115 mm | 256 | **0.4492 mm** | 512 | **0.2246 mm** |
| **v** | circumferential, 86.39 mm | 128 | **0.6749 mm** | 256 | **0.3375 mm** |

Anisotropy is **1.503** on both grids (not 1.27). Consequences that must be propagated:

- `srfTex.wrapS = ClampToEdgeWrapping; srfTex.wrapT = RepeatWrapping;` — the render note had these swapped. Getting this wrong produces a hairline seam that runs *the length of the stick* down the visible side, which is the worst possible place for it.
- The union‑find winding offset is a **v‑winding**, not a u‑winding. A cycle with non‑zero v‑winding is a **ring cut → stick severed**. A cycle with non‑zero *u* displacement is impossible (u does not wrap) — if you see one, your seam indexing is broken.
- `ANISO` in `advanceTip` is `0.2246/0.3375 = 0.6655`, applied to `dy`, not `0.368/0.469`.
- Choosing u = axial also buys the transport CFL: 1/dx²+1/dy² = 7.151 mm⁻² instead of 12.4 mm⁻² had the axes been swapped. dt_max goes from 7.8 ms to 13.45 ms. This is the difference between 2 transport substeps and 1.

### C2 — The crack lattice is **not** the SRF domain. It is 512×256, i.e. 2× in each axis

"Same UV domain" ≠ "same resolution." At the SRF's 0.449 mm pitch, nail‑polish craquelure (ℓ = 2 mm) is 4.5 texels — the tip stepper cannot represent a direction to better than ±13°, and the SDF groove is one texel wide. At 512×256 the same ℓ is 8.9 texels and everything works.

Cost of the change: bitsets go 4 KB→16 KB each (32 KB total, L2 not L1 — still fine, the working set during one tip advance is 3 cache lines); union‑find over a 513×256 node grid (v wraps, so 256 distinct v‑nodes, **not** 257) = 131,328 nodes × 3 × Int32 = **1.575 MB**, L2. Label map `Uint16Array(512*256)` = 256 KB. Crack SDF render target R8 at 512×256 = 128 KB.

**C2b — cap charts.** Decide now, as the risk register said. Ruling: the two hemispherical caps get **their own square UV islands** (128×128 each, in a separate 256×128 atlas page) with a polar‑capped parameterisation so `|S_u|` never degenerates. Cross‑chart tip handoff: when a tip reaches u ∈ {0, 511}, look up a baked `capHandoff[v] → (chartId, x, y, dirRotation)` table (256 entries per end, built at load) and continue. Cracks that reach the caps are *rare and late* (axial strain is lowest there), so a 16‑entry handoff queue with a one‑frame latency is acceptable. Do **not** ship the "damp cracking near the caps" mask — it produces a visibly bald ring at both ends of every stick.

### C3 — τ_ε = τ_σ(1 + E₀/E_∞) is wrong

Correct identity (Polymers 2022 14:2124; Front. Mater. 2020): τ_R = η/E₂, τ_C = η(E₁+E₂)/(E₁E₂), so **τ_C/τ_R = E_instantaneous/E_relaxed exactly**. The denominator is the *Kelvin‑arm spring* E₂, not the relaxed modulus E_∞. With E₀ = 76, E_∞ = 3 the true ratio is 25.333; the spec's form gives 26.333 — 4 % high.

**Fix in code, not prose:** author `(E1, E_a, η_a, E_b, η_b)` in Kelvin (series) form and *derive* E_∞ and τ_ret. Never author E_∞ plus a ratio.

### C4 — One Kelvin arm cannot hold firm under load *and* recover in 4 s. Ship two arms

τ_recovery = τ_relaxation · E₀/E_∞ is an identity, not a knob. A 25× contrast forces τ_relaxation = 53 ms, so under the position‑controlled input we actually have (hand tracking sets penetration, not force) the reaction force — and therefore the audio envelope and the visible resistance of the finger proxy — collapses in 1/20 s. Final constitutive set is in §2.

Note the topology: the spec carries **additive depths**, which mandates a **generalised Kelvin chain** (common stress, additive strains). The Prony/Wiechert 2‑arm form suggested in research is a *Maxwell* network (common strain, additive stress) and is the wrong topology for this state layout. Two **Kelvin** arms, not two Maxwell arms.

### C5 — The linear parameter set drives the layer through zero thickness

At 10 kPa with E_∞ = 3 kPa, ε_eq = 3.33 (333 %). Densification locking is **mandatory** and must be **multiplicative on the whole element**, J(ε) = 1/(1 − ε/ε_D). Applying it only to the equilibrium branch makes the tangent equilibrium modulus 3/(1−0.816)² = 88.5 kPa at ε = 0.612, which **exceeds E₀ = 76 kPa** and inverts the model — retardation becomes faster than relaxation and the foam recovers faster than it dents.

### C6 — Consequential geometry constraint the spec never states

`h_layer ≥ d_max / ε_D`. A 4 mm dent requires h_layer ≥ 5.33 mm regardless of moduli. Calibrated value is **h_layer = 6.533 mm** — that is **47 % of the stick radius**. The SRF is not a thin skin; it is nearly half the body. Therefore:

- The coarse lattice must be authored to carry the *remaining* 53 %, i.e. E_lattice = 40 kPa is the modulus of the **core**, not of the stick.
- `h_local = h₀ · λ_n` (normal stretch from the lattice deformation gradient) is **not optional**; at 47 % of the radius a 30 % gross squeeze changes the available layer depth by 30 % and the dent depths are wrong by that much.

### C7 — Unit test T2 as written is wrong under locking

T2 asserts d(0⁺)/d(∞) = E_∞/E₀ = 0.0395. With ε_D = 0.75 locking active the correct ratio at 10 kPa is **0.11194/0.61224 = 0.1828**. Run T2 with `uEpsD = 1e9` (locking disabled) or it fails a correct implementation. See §8, T2.

### C8 — Never add an incompressibility constraint to the lattice

Axial‑only cubic springs give ν = 0 and k = E·L exactly. K = E/3 = 13 kPa. Foam **is** compressible. Volume constraints are a one‑sided barrier only, projected when V < 0.25·V₀ (matching ε_D). Softening an incompressibility constraint to imitate foam is a tuning trap that also breaks the staggered‑coupling margin in §4.

### C9 — Wide central‑difference flux has the checkerboard in its null space

`(p[i+2]−2p[i]+p[i−2])/(4dx²)` decouples odd and even indices. Measured: 200 steps leave the checkerboard at amplitude **exactly 1.000000** while conserving mass to 0.00e+00 — so mass and stability tests both pass and the bug is invisible. Use compact face flux `(p[i+1]−p[i])/dx`. Same 200 steps → 4.27e‑45.

### C10 — h_mech and T0_render are different parameters. Do not back‑solve the visible thickness

Research recommends "expose ℓ and back‑solve thickness." True for the *mechanical* thickness, but the numbers are brutal: ℓ = 5 mm on wax over 76 kPa foam gives Z = 155.6 and h_mech = **34 µm**. A 34 µm groove is invisible. Chocolate at ℓ = 10 mm gives h_mech = 15 µm, while a real chocolate shell is 1.5 mm.

**Ruling:** h_mech is a fiction that exists only to feed ℓ and ε_c. **T0_render** (groove depth, POM `maxOff`, flake extrusion thickness, core‑reveal threshold) is an independent art parameter, 0.15–1.5 mm. Never wire one to the other. Both appear in the §6 table.

### C11 — Assorted, verified this session against installed source

| # | Correction | Evidence |
|---|---|---|
| C11a | `displacementMap` cannot work. `meshphysical.glsl.js` finalises the normal at `<normal_vertex>` and displaces at `<displacementmap_vertex>` five lines later; `displacementmap_vertex.glsl.js` never touches the normal. Result: bumpy silhouette, flat shading. Inject into `<beginnormal_vertex>` + `<begin_vertex>`. | read `ShaderLib/meshphysical.glsl.js` |
| C11b | TSL/NodeMaterial on WebGLRenderer is **disqualified**, not merely immature. `examples/jsm/tsl/WebGLNodesHandler.js:31–32` reads `// - MRT not supported` / `// - Transmission not supported`. We need transmission (wax, sugar glass) and MRT (hex bokeh pass 1). This is documented only in that comment, not in the docs — record the pointer. | grepped file |
| C11c | r185 replaced analytic `DFGApprox` with a LUT: `uniform sampler2D dfgLUT` at `lights_physical_pars_fragment.glsl.js:3`, sampled at 380/396/434/435. Any pre‑r185 hand‑rolled IBL is now energy‑inconsistent with the surrounding chunks. | grepped |
| C11d | `material.diffuseContribution` and `material.specularColorBlended` exist (`lights_physical_fragment.glsl.js:4,46,51`). Use `material.diffuseContribution` in the translucency term, **not** `diffuseColor.rgb`. | grepped |
| C11e | `inverseTransformDirection` is a deprecated `#define` alias as of r185 (`common.glsl.js:67`); the live function is `transformNormalByInverseViewMatrix( normal, viewMatrix )` (`common.glsl.js:69`). | grepped |
| C11f | `onBeforeCompile` fires **only on a program‑cache miss** (`WebGLRenderer.js:2216`, inside the else branch). Default `customProgramCacheKey()` returns `onBeforeCompile.toString()` — identical for six materials sharing one closure. Symptom: "my chocolate looks like wax," no error. **Always** override. | `WebGLRenderer.js` |
| C11g | `parameters.defines` is a live reference to `material.defines` (`WebGLPrograms.js:196`). Mutating `shader.defines` permanently mutates the material and leaks across clones. | — |
| C11h | `renderer.transmissionResolutionScale` exists, default 1.0, applied at `WebGLRenderer.js:2013`. Setting 0.5 is a ~4× saving on the most expensive pass and is the single biggest perf lever in the renderer. | `WebGLRenderer.js:289, 2013` |
| C11i | `worldPosition` is only computed under `USE_ENVMAP \|\| DISTANCE \|\| USE_SHADOWMAP \|\| USE_TRANSMISSION \|\| NUM_SPOT_LIGHT_COORDS>0`, and `<worldpos_vertex>` runs *after* `<project_vertex>`. Declare and write your own `vWorldPos` in the `<begin_vertex>` replacement. | `worldpos_vertex.glsl.js` |
| C11j | `uv` **is** always declared in the vertex prefix (`WebGLProgram.js:625`) so the vertex taps are safe. `vUv` in the **fragment** is only declared under `USE_UV \|\| USE_ANISOTROPY` — declare your own `vSrfUv`. | `uv_pars_vertex.glsl.js` |
| C11k | Fingerprint ridges (0.4–0.5 mm) cannot live in the SRF: they are 0.89 texels in u and 0.74 in v. Store a low‑frequency contact stamp; synthesise ridges procedurally. | Nyquist |
| C11l | fp16 SRF state leaks mass. Transport conserves by near‑cancellation of adjacent face fluxes; a 10‑bit mantissa destroys exactly that arithmetic. **RGBA32F for surface state; RGBA16F for the lattice 3D texture** (linear filtering of 16F is core WebGL2; `OES_texture_float_linear` is not guaranteed and the 8‑tap cubic trick depends on hardware filtering). | — |
| C11m | Terminology: this is **craquelure / channel cracking**. "Crazing" is a fibrillated‑microvoid mode where the craze *bridges* load; our cracks are traction‑free. Use `craquelure` in identifiers. | — |
| C11n | Kendall's R is a rate‑dependent fracture energy, not a surface energy. A constant Γ_adh makes peeling feel weightless. | Kendall 1975 Fig. 2 |
| C11o | The Perzyna branch is the only irreversible state in the system. A dt spike writes permanent damage. Clamp the *accumulator*, not the per‑frame delta. | §2 |

---

## 2. The surface rheology element

### 2.1 Final constitutive equations

Per texel, generalised **Kelvin chain** (common stress σ_int, additive strains) with a multiplicative densification lock.

$$\varepsilon_{tot} = \varepsilon_1 + \varepsilon_a + \varepsilon_b + \varepsilon_p$$

$$\sigma = J(\varepsilon_{tot})\,\sigma_{int}, \qquad J(\varepsilon)=\frac{1}{1-\varepsilon/\varepsilon_D}$$

| branch | law | recovers? |
|---|---|---|
| elastic | σ_int = E₁ ε₁ | instantly |
| Kelvin A (fast squish) | η_a ε̇_a + E_a ε_a = σ_int, τ_a = η_a/E_a | fully |
| Kelvin B (slow rise) | η_b ε̇_b + E_b ε_b = σ_int, τ_b = η_b/E_b | fully |
| Perzyna slider | ε̇_p = γ ⟨(σ − σ_Y(ε_p))/σ_ref⟩^N · a, σ_Y = σ_Y0 (1−ε_p)^{−k} | never |

$$\frac{1}{E_\infty}=\frac{1}{E_1}+\frac{1}{E_a}+\frac{1}{E_b}$$

**Shipping parameter set** (units kPa, mm, s throughout — so p[kPa] = k[kPa/mm]·d[mm] and no 1e4 scale factors ever appear in a shader):

| symbol | value | note |
|---|---|---|
| h_layer | 6.5333 mm | forced by d_max/ε_D; see C6 |
| E₁ | 76.0000 kPa | instantaneous |
| E_a | 12.0000 kPa | fast arm |
| η_a | 1.4400 kPa·s | τ_a = **0.120 s** |
| E_b | 4.22222 kPa | slow arm |
| η_b | 6.12222 kPa·s | τ_b = **1.450 s** |
| E_∞ | 3.00000 kPa | *derived*, = (1/76+1/12+1/4.22222)⁻¹ |
| ε_D | 0.75 | densification lock |
| σ_Y0, σ_ref | 8.0, 8.0 kPa | |
| γ, N, k | 0.08 s⁻¹, 1, 1.5 | γ ≤ 2σ_ref/(dt·E₀) = **25.3 s⁻¹** at 120 Hz — clamp in the editor |
| τ_stat, τ_dyn | 8.0, 5.6 kPa | τ_dyn ≤ 0.85 τ_stat |
| τ_rise, τ_fall (activation) | 0.030 s, 0.120 s | asymmetric ⇒ hysteresis |
| ξ (nonlocal) | 2.5 texels | a += ξ²∇²a |

Precomputed CPU uniforms at dt = 1/120: **β_a = 0.9329106**, **β_b = 0.9942694**.

### 2.2 The stable update (why each piece is what it is)

1. **Instantaneous branch, closed form — no Newton.** σ = J(ε₁+ε_old)·E₁ε₁ is *linear* in ε₁:

$$\varepsilon_1=\frac{\sigma\,(1-\varepsilon_{old}/\varepsilon_D)}{E_1+\sigma/\varepsilon_D},\qquad \varepsilon_{old}=\varepsilon_a+\varepsilon_b+\varepsilon_p$$

   Check: ε_old = 0, σ = 10 → 10/(76+13.3333) = 0.111940. ✔

2. **Kelvin arms, exact exponential.** ε ← βε + (1−β)(σ_int/E). Exact for piecewise‑constant stress, monotone for any dt including dt→∞, cannot oscillate. This is what makes the fast arm (τ = 0.12 s) safe at dt = 1/30 during a hitch — forward Euler needs dt < 2τ = 0.24 s and would be marginal.

3. **Perzyna with a no‑overshoot limiter** — one `min()`, the cheapest robustness win in the system:

$$\Delta\varepsilon_p=\min\!\Big(\gamma\big\langle f/\sigma_{ref}\big\rangle^{N} a\,\Delta t,\;\; \frac{f}{E_1 J(\varepsilon_{tot})}\Big)$$

   The second term is exactly the plastic strain that returns σ to the yield surface, so stress can never cross it regardless of γ or dt.

4. **Fixed 1/120 physics with a clamped accumulator.** `acc += Math.min(rafDelta, 0.0333); while (acc >= H) { step(H); acc -= H; }` with `H = 1/120` and a **hard cap of 4 substeps per rAF, discarding the excess**. Clamping the accumulated time (not just the delta) is what stops a 2 s alt‑tab from integrating a 2 s press into the irreversible branch.

5. **Additional Perzyna gate.** Even with the clamp, hold a rolling `plasticCredit` in seconds: `plasticCredit = min(plasticCredit + H, 0.25)` incremented only on frames where the previous rAF delta was < 25 ms, and multiply Δε_p by `min(1, plasticCredit/H)`. After a stall, permanent damage is disabled for ~30 frames while the frame clock re‑establishes. Costs one float; removes the last irreversible failure mode.

### 2.3 The 10 kPa → 4 mm → 4 s mapping, sanity‑checked

Contact: 1 N over 1 cm² = 1e4 Pa = **10 kPa**.

| quantity | value | derivation |
|---|---|---|
| ε at equilibrium | **0.612245** | 3ε/(1−ε/0.75) = 10 → 16.3333ε = 10 |
| ε instantaneous | **0.111940** | 76ε/(1−ε/0.75) = 10 → 89.3333ε = 10 |
| h_layer | **6.5333 mm** | 4.0 / 0.612245 |
| dent at t = 0⁺ | **0.7314 mm** | 0.111940 × 6.5333 |
| J at equilibrium | **5.4444** | 1/(1 − 0.612245/0.75) |
| σ_int at equilibrium | **1.83673 kPa** | 10 / 5.4444 |
| ε₁ / ε_a / ε_b | 0.024168 / 0.153061 / 0.434989 | σ_int/E_i; Σ = 0.612218 ✔ |
| dent at t = 1 s (holding) | **2.58 mm** | 0.024168 + 0.153061(1−e^{−8.33}) + 0.434989(1−e^{−0.690}) |
| dent at t = 4 s (holding) | **3.82 mm** = 95.5 % | |
| dent immediately after release | **3.8419 mm** | ε₁ collapses only; (0.153061+0.434989)·6.5333 |
| dent at t = 4 s after release | **0.1801 mm** | ε_a≈0; 0.434989·e^{−4/1.45}·6.5333 |
| **recovery in 4 s** | **95.31 %** | ✔ brief satisfied |

The asymmetry — 0.731 mm of instant dent on press but only 0.158 mm of instant rebound on release — is correct: the material is 5.44× stiffer at 61 % strain. That asymmetry *is* the memory‑foam look, and it falls out of the locking function rather than being animated.

**Perzyna saturation** (analytic, ε_p^sat = 1 − (σ/σ_Y0)^{−1/k}): 10 kPa → 0.13823 → **0.903 mm** permanent; 15 kPa → 0.34235 → **2.237 mm**; 20 kPa → 0.45712 → **2.987 mm**. Flow shuts itself off at a pressure‑dependent ceiling and can never run away — provided hardening tracks ε_p **only**, never ε_tot.

### 2.4 Shipping shader

Two MRT attachments, both RGBA32F at 256×128.
`S0 = (ε_a, ε_b, ε_p, a)` — integrator state.
`S1 = (ε₁, ε_tot, σ_int, φ)` — read by the vertex shader and by transport.

```glsl
#version 300 es
precision highp float;
uniform sampler2D uS0, uS1, uPress;
uniform vec2  uTexel;
uniform float uE1, uEa, uEb, uEpsD;
uniform float uBetaA, uBetaB;                 // exp(-dt/tau), CPU-side
uniform float uDt, uPlasticCredit;
uniform float uSigY0, uSigRef, uGamma, uN, uK;
uniform float uTauStat, uTauDyn, uRateUp, uRateDn;
layout(location = 0) out vec4 oS0;
layout(location = 1) out vec4 oS1;

float lockJ(float e){ return 1.0 / max(1.0 - e/uEpsD, 0.05); }

void main(){
  vec2 uv = gl_FragCoord.xy * uTexel;
  vec4 S = texture(uS0, uv);
  float ea = S.x, eb = S.y, ep = S.z, a = S.w;
  float sig = texture(uPress, uv).r;                    // kPa

  // --- flow activation: asymmetric relaxation == chatter-free hysteresis ---
  float tgt = smoothstep(uTauDyn, uTauStat, sig);
  a += (tgt - a) * ((tgt > a) ? uRateUp : uRateDn);

  // --- instantaneous branch: CLOSED FORM, locking is linear in e1 ---
  float eOld = ea + eb + ep;
  float e1 = sig * (1.0 - eOld/uEpsD) / (uE1 + sig/uEpsD);
  e1 = clamp(e1, 0.0, uEpsD * 0.95);
  float sigInt = uE1 * e1;

  // --- Kelvin arms: EXACT exponential, unconditionally stable for any dt ---
  ea = uBetaA*ea + (1.0 - uBetaA)*(sigInt/uEa);
  eb = uBetaB*eb + (1.0 - uBetaB)*(sigInt/uEb);

  // --- Perzyna + densification hardening + no-overshoot limiter + dt-spike gate ---
  float sigY = uSigY0 * pow(1.0/max(1.0 - ep, 0.05), uK);
  float f = sig - sigY;
  if (f > 0.0) {
    float eTot = e1 + ea + eb + ep;
    float rate = uGamma * pow(f/uSigRef, uN) * a * uPlasticCredit;
    float cap  = f / (uE1 * lockJ(eTot));               // cannot cross the yield surface
    ep += min(rate * uDt, cap);
  }

  float eTot = e1 + ea + eb + ep;
  oS0 = vec4(ea, eb, ep, a);
  oS1 = vec4(e1, eTot, sigInt, 1.0/max(1.0 - ep, 0.05));
}
```

The nonlocal pass `a += ξ²∇²a` runs as a separate 5‑tap pass on S0.w after this, once per physics step. ξ = 2.5 texels ≈ 1.1 mm. It is what makes a press feel like the surrounding surface *gives way together* rather than each texel deciding alone, and it further suppresses boundary chatter.

---

## 3. Lateral transport

### 3.1 The rule

Flux form, compact face differences, degenerate (activation‑gated) mobility, Bingham yield gradient.

$$F_{i+\frac12,j} = M_{i+\frac12,j}\;\mathrm{sgn}(g)\,\max\!\big(|g| - \tau_y,\,0\big),\qquad g=\frac{p_{i+1,j}-p_{i,j}}{\Delta x}$$

$$M_{i+\frac12,j} = \tfrac12\big(M_{i,j}+M_{i+1,j}\big),\qquad M_{i,j}=M_0\,a_{i,j}$$

$$d_{i,j} \mathrel{+}= \Delta t\left[\frac{F_{i-\frac12,j}-F_{i+\frac12,j}}{\Delta x} + \frac{F_{i,j-\frac12}-F_{i,j+\frac12}}{\Delta y}\right]$$

**Sign check.** At a pressure maximum, F₋ − F₊ > 0, so the indentation *deepens* under the finger and material emerges as a rim outside. Correct, since d is indentation depth and ż = ∇·(M∇p) with z = −d.

**Mass conservation is exact by telescoping** — each interior face flux is computed identically by both neighbours because `0.5*(a+b) == 0.5*(b+a)` and `fl(a−b) == −fl(b−a)` under round‑to‑nearest. **But**: GPU fragment shaders may fuse or reassociate. T4a is what detects it if a driver does.

**Transport is applied to ε_b** (the slow Kelvin arm), not to ε_tot. Rationale: elastic ε₁ has no material to move, plastic ε_p is set by the local flow rule, and moving ε_tot double‑counts against the constitutive solve. Moving the slow viscoelastic depth is exactly the "material creeping sideways under a pressure gradient" the lubrication model describes.

### 3.2 Numbers and the stability condition

Target rim behaviour: displaced material travels 2.5 mm in 0.3 s ⇒ √(4Dt) = 2.5 ⇒ **D = 5.208 mm²/s**.
Tangent stiffness E_tan/h at equilibrium = 88.8/6.5333 = 13.6 kPa/mm ⇒ **M₀ = D/(dp/dd) = 0.3830 mm³/(kPa·s)**.
Yield gradient **τ_y = 0.15 kPa/mm** (contact gradients are ~2 kPa/mm, so the rim is well above yield while pressed and freezes hard on release).

$$\Delta t \le \frac{1}{2D\left(\Delta x^{-2}+\Delta y^{-2}\right)} = \frac{1}{2(5.208)(4.9559+2.1948)} = \mathbf{13.45\ ms}$$

At the fixed 1/120 s physics step, dt/dt_max = **0.620** ⇒ **n_sub = 1**, 38 % margin. (At 60 Hz it would be 1.24 — already unstable, which is why C‑item "fix physics at 1/120" is load‑bearing rather than stylistic.)

General: `n_sub = Math.ceil(dt * 2*D*(1/dx/dx + 1/dy/dy) / 0.9)`.

```glsl
#version 300 es
precision highp float;
uniform sampler2D uS0, uS1;
uniform vec2  uTexel;
uniform float uDtT, uDx, uDy, uM0, uTauY, uKp;   // uKp: dp/dd, kPa/mm
layout(location = 0) out vec4 oS0;

float Pr(vec2 uv){ return texture(uS1, uv).z; }            // sigma_int, kPa
float Mo(vec2 uv){ return uM0 * texture(uS0, uv).w; }      // gated by activation a

float faceFlux(vec2 A, vec2 B, float dl){
  float g = (Pr(B) - Pr(A)) / dl;                          // COMPACT difference. Never 2*dl.
  float m = 0.5 * (Mo(A) + Mo(B));                         // symmetric => bit-exact antisymmetry
  return m * sign(g) * max(abs(g) - uTauY, 0.0);           // Bingham: rim freezes below yield
}

void main(){
  vec2 uv = gl_FragCoord.xy * uTexel;
  vec2 ex = vec2(uTexel.x, 0.0), ey = vec2(0.0, uTexel.y);
  float Fxp = faceFlux(uv,    uv+ex, uDx);
  float Fxm = faceFlux(uv-ex, uv,    uDx);
  float Fyp = faceFlux(uv,    uv+ey, uDy);
  float Fym = faceFlux(uv-ey, uv,    uDy);
  vec4 S = texture(uS0, uv);
  S.y += uDtT * ((Fxm - Fxp)/uDx + (Fym - Fyp)/uDy) / uKp;  // transport eps_b, not eps_tot
  oS0 = S;
}
```

Wrapping: u (`gl_FragCoord.x`) is **clamped**, v is **wrapped**. Because we index by `gl_FragCoord`, set the sampler wrap modes (`ClampToEdge` on S, `Repeat` on T) and let the hardware do it — the `uv±ey` taps then wrap for free.

**Why gradient flow and not hyperbolic transport.** Dense foam creeping laterally under a pressure gradient is Darcy‑like, not inertial — lubrication/gradient flow is the correct model, not an approximation to one. First‑order upwind hyperbolic is so diffusive it destroys the rim; semi‑Lagrangian is unconditionally stable but not mass conserving, which defeats the purpose. The rim sharpness that plain diffusion loses comes back from the **degenerate mobility M ∝ a**, which gives finite propagation speed and a compactly supported front. Reserve hyperbolic transport for ballistic spall during cracking.

---

## 4. Coarse lattice

### 4.1 Geometry, constraints, compliances

17 × 6 × 6 = **612 nodes**. L_x = 115/16 = **7.1875 mm**, L_y = L_z = 27.5/5 = **5.5 mm**.

| family | count | note |
|---|---|---|
| structural | 1596 | 16·36 + 17·30 + 17·30 |
| face diagonals (1 per face, alternating orientation) | 1385 | **not** 2 per face — see below |
| axial bend (i, i+2 along x) | 540 | drop **last**; this is what lets the stick hold a bend and crack |
| volume (one‑sided barrier) | 400 | projected only when V < 0.25 V₀, evaluated every 4th substep |
| **total per substep** | **~3621** | |

Generalised spring: k = E·(L_⊥1·L_⊥2)/L_axis. At E_lattice = 40 kPa:

- k_x = 40000 × (5.5e‑3)²/7.1875e‑3 = **168.3 N/m** → α_x = **5.940e‑3 m/N**
- k_y = k_z = 40000 × (7.1875e‑3 × 5.5e‑3)/5.5e‑3 = **287.5 N/m** → α_y = α_z = **3.478e‑3 m/N**
- α_diag = **10 ×** α_struct (soft: present for shear stability, not for bulk stiffness)

**A bare cube has 24 DOF − 6 rigid = 18 deformation modes.** 12 edges + 4 body diagonals = 16 constraints leaves 2 free — body diagonals alone are insufficient. Face diagonals are required. One per face (1385) rather than two (2770) is enough to remove the shear modes provided the orientation alternates in a 3‑D checkerboard so no cell face pair shares a diagonal direction; that halves the cost with no observable softening. If a shear mode appears in T6, add back the second diagonal on the 5×5 end cells only (+50).

### 4.2 Compressible volume

ν ≈ 0 by construction ⇒ **K = E/(3(1−2ν)) = E/3 = 13.3 kPa** (rubber, for contrast: K = E/0.0003). Do not add incompressibility (C8).

One‑sided barrier: C = V/V₀ − 0.25, project only when C < 0, α_vol = 1e‑7 m/N (near‑hard).
Plastic crush: `V_rest = min(V_rest, V/(1 − ε_set))` with ε_set = 0.12, applied at most once per 0.1 s per cell. This bakes permanent gross squash and is the gross‑scale counterpart of the SRF's Perzyna branch.

### 4.3 XPBD core

$$\tilde\alpha=\frac{\alpha}{\Delta t^2},\quad \Delta\lambda=\frac{-C-\tilde\alpha\lambda-\frac{\tilde\beta}{\Delta t}\nabla C\cdot(x-x_{prev})}{(1+\frac{\tilde\beta}{\Delta t})\sum_j w_j|\nabla_j C|^2+\tilde\alpha},\quad \Delta x_i=w_i\nabla_i C\,\Delta\lambda$$

with β̃ = Δt²β and β = α·2ζ/ω. For tan δ ≈ 0.3, ζ = 0.15 ⇒ **β ≈ α·1.5e‑4** at ω ≈ 1943 rad/s (revised from the research's α·7.8e‑5, which assumed the 880 Hz eigenfrequency of the 80 kg/m³ mass).

**Mass.** Use **ρ_sim = 400 kg/m³**, not the physical 80. Volume ≈ 68.3 cm³ ⇒ 27.3 g ⇒ m_node = 44.6e‑6 kg ⇒ ω_x = √(168.3/4.46e‑5) = **1943 rad/s = 309 Hz**. At 2 substeps per 1/120 s (dt_sub = 4.17e‑3 s) ω·dt_sub = **8.1**; at 4 substeps, **4.05**. Ship **4 substeps × 1 iteration** (Macklin *Small Steps*: n substeps × 1 iteration beats 1 step × n iterations). That is 2 substeps per 1/120 physics step, 4 per 60 Hz display frame.

Budget: 3621 × 4 = **14.5k projections/display frame**. At 60 ns/projection in SoA `Float32Array` with graph‑coloured batches and zero allocation: **0.87 ms**. This is the honest number and it is the largest CPU item in the frame; the 5306‑constraint × 6‑substep figure (31.8k, ~1.9 ms) does not fit alongside MediaPipe.

**Drive with positions, not forces.** ω·dt_sub ≈ 4–8 puts the lattice permanently in the stiff, artificially damped regime. Real viscoelastic PU is heavily overdamped and shows no inertial ringing, so the numerical damping is standing in for genuine material damping — but it also means gravity sag and inertial follow‑through are effectively absent. All deformation must come from imposed contact positions.

### 4.4 Coupling without double‑counting — enforced by construction

The identity is `a − b + b = a`:

1. Compute total penetration `δ_total(u,v)` against the **currently skinned** mesh.
2. Low‑pass at the lattice cell scale: `δ_lattice = G_σ * δ_total`, σ = L/2 = 2.75 mm = **4.08 texels in u**. Practical kernel: 3 separable passes of a 9‑texel box (σ = √(3·80/12) = 4.47 texels = 2.01 mm in u); use a 11‑texel box in u and 7‑texel in v to match the 1.5 anisotropy → σ ≈ 2.7 mm both ways. 6 passes over 32k texels — trivial.
3. Drive the lattice with `δ_lattice`.
4. Give the SRF the **residual** `δ_surface = δ_total − δ_lattice`.
5. Render at `skinned_position − δ_surface·n`.

Because `δ_lattice` is already baked into the skinned position, the sum is `δ_total` identically. Double‑counting is structurally impossible, not merely tuned away. The residual is legitimately **negative** at the rim — that is what makes the rim bulge.

**Staggered coupling stability.** One‑frame‑lagged Gauss‑Seidel is stable iff the surface layer is softer than the lattice:

$$k_{surface}=\frac{E_\infty}{h_{layer}}=\frac{3}{6.5333}=0.459\ \text{kPa/mm} \quad\ll\quad k_{lattice}=\frac{E_{lat}}{L_x}=\frac{40}{7.1875}=5.565\ \text{kPa/mm}$$

**12.1× margin.** Re‑check this ratio any time E_∞ rises or h_layer thins; it is the thing that turns a stable coupling into a buzzing one.

### 4.5 Skinning

**Tricubic B‑spline, not trilinear.** Trilinear FFD is C⁰ ⇒ discontinuous normals ⇒ specular banding at the 5.5–7.2 mm lattice frequency on a glossy wax coat. Invisible in wireframe, flat shading, and on matte materials — i.e. invisible until the exact moment the look matters.

- Lattice in an **RGBA16F 3D texture**, padded 21×10×10 with linearly extrapolated ghost nodes `p[−1] = 2p[0] − p[1]`. 16F because hardware linear filtering of 16F is core WebGL2 and the Sigg–Hadwiger 8‑tap weight‑folding depends on it. 21·10·10·8 B = 16.8 KB.
- **B‑spline is approximating, not interpolating**: the rest pose must be defined by applying the same B‑spline to the undeformed lattice and stored as the reference, or the rest shape is subtly wrong.
- **Deformation frame, 4 evaluations = 32 filtered fetches per vertex:**

```glsl
vec3 Pc = latSample(pRest);
vec3 Td = (latSample(pRest + aTangent   * EPS) - Pc) / EPS;   // deformed tangent
vec3 Bd = (latSample(pRest + aBitangent * EPS) - Pc) / EPS;   // deformed bitangent
vec3 Nn = (latSample(pRest + normal     * EPS) - Pc) / EPS;   // normal-direction stretch
float lamU = length(Td), lamV = length(Bd), lamN = length(Nn);
vec3  Nd   = normalize(cross(Td, Bd));
vec2  arc  = aArc * vec2(lamU, lamV);        // LIVE arc length, not rest
float hLoc = uH0 * lamN;                     // surface layer follows the lattice (C6)
```

  EPS = 0.35 mm. 32 fetches × 25k verts = 800k/frame — negligible against 920k fragments. Using the *live* arc length removes the "20–30 % mis‑tilted normals exactly when the player squeezes hardest" failure that the rest‑pose `aArc` would cause.

---

## 5. Shell fracture

### 5.1 The design law (locked before any tuning)

$$Z(\alpha)=2.2\,(1-\alpha)^{-0.62},\qquad \alpha=\frac{\bar E_f-\bar E_s}{\bar E_f+\bar E_s},\qquad \ell = Z\,h_{mech}\sqrt{1-\nu^2}\approx0.94\,Z\,h_{mech}$$

$$\varepsilon_c=\sqrt{\frac{\Gamma_f}{Z\,\bar E_f\,h_{mech}}},\qquad S_{sat}\approx 4\,\ell\,\frac{\varepsilon_c}{\varepsilon_0}$$

Worked for wax: Ē_f = 130/(1−0.33²) = 145.9 MPa, Ē_s = 76 kPa ⇒ ratio 1920 ⇒ 1−α = 1.0411e‑3 ⇒ **Z = 155.6**. For ℓ = 5 mm ⇒ h_mech = **34.2 µm** ⇒ ε_c = √(50/(155.6·1.459e8·3.42e‑5)) = **0.802 %**. Set ε₀ = ε_c so the Weibull scale and the fracture mechanics agree by construction.

**Calibration order — lock ℓ first, then never touch it.** (1) Pick visual cell size S_mm. (2) ℓ_mm = S_mm/(4·ε_c/ε₀); at the design squeeze of 2× onset, ℓ_mm = S_mm/2. (3) ℓ_tex = ℓ_mm/0.2246. (4) Set ε₀ = ε_c, m = 6. (5) Verify plate count ≈ (86.4·115)/S_mm². For S = 10 mm that is **99 plates** — a good target. (6) *Only then* touch TORT and A, which change the look of individual cracks but not the pattern statistics.

**Do not treat the physics as the target.** Real 0.3 mm wax on real memory foam gives ℓ ≈ 44 mm — the stick is barely 2 shear‑lag lengths around, giving 3–6 giant plates and no network. That is what real butter‑squishy videos look like; it is not what a toy wants. ℓ is the art dial (C10).

### 5.2 Relief field — the whole algorithm

`R(u,v) ∈ [0,1]` on a coarse **64×32** grid: "fraction of drive already shed to nearby cuts." On each 16‑texel advance, splat over a disk of radius 2ℓ (metric):

$$R \mathrel{+}= A_{splat}\left[0.7\,e^{-r/\ell} + 0.3\,\frac{1}{1+r/\ell}\right],\quad A_{splat}=0.45,\ \ \text{clamp to }1$$

The fat 1/(1+r/ℓ) tail is a **correction to the pure exponential**: Huang et al. 2003 Fig. 9 shows that at α = 0.99 the approach to saturation had not converged even at S/h = 800, so a pure exponential under‑relieves at α = 0.998 and produces cells that are too small. The 70/30 mix is calibrated to hit S_sat = 4ℓ(ε_c/ε₀) at α = 0.998; drop to 85/15 if plates come out too coarse.

Effective drive at a texel = ε₁·(1 − R). This one field produces (a) correct saturation spacing, (b) crack arrest, (c) Bohn/Pauchard/Couder hierarchical bisection (new cracks appear mid‑domain because that is where R is lowest), and (d) T‑junctions.

### 5.3 Propagation

```js
// preallocated: cutU/cutV Uint8Array(512*256/8) = 16 KB each
// tipX,tipY:Int32Array(MAXTIP); tipDx,tipDy,tipErr:Float32Array; tipLife:Int32Array
const ARREST=0.65, MAXTIP=12, BUDGET=192, LIFE=220, ANISO=0.2246/0.3375; // 0.6655

function crackStep(dt){
  updateCoarseStrain();            // 32x16 from the 612-node XPBD lattice. NO GPU READBACK.
  seedNewCracks(2);                // <= 2 nucleations/frame, at argmax of drive/epsF in unrelieved cells
  let budget = BUDGET;
  for (let k = 0; k < nTips && budget > 0; ){
    budget -= advanceTip(k);
    if (tipLife[k] <= 0) retireTip(k); else ++k;
  }
  splatRelief(); flushSDFSegments(); uploadDirtyTiles();
}

function advanceTip(k){
  const x = tipX[k], y = tipY[k];
  const exx = Exx(x,y), eyy = Eyy(x,y), exy = Exy(x,y);      // bilinear from 32x16 coarse
  const c = 0.5*(exx+eyy), r = Math.hypot(0.5*(exx-eyy), exy);
  const e1 = c + r, th1 = 0.5*Math.atan2(2*exy, exx - eyy);
  const drive = e1 * (1 - relief(x,y));
  const epsF  = weibull(x,y);
  if (drive < ARREST*epsF){ tipLife[k] = 0; return 1; }      // ARREST -> fire 'click' event

  let ang = th1 + Math.PI*0.5 + TORT*gauss();                // crack LINE _|_ max principal strain
  let dx = Math.cos(ang), dy = Math.sin(ang)*ANISO;          // metric correction
  dx = A*tipDx[k] + (1-A)*dx;  dy = A*tipDy[k] + (1-A)*dy;   // Iben-O'Brien persistence
  const inv = 1/Math.hypot(dx,dy); dx *= inv; dy *= inv;

  // Bresenham error accumulation on the MAJOR axis so diagonals do not staircase
  let nx = x, ny = y, dir;
  if (Math.abs(dx) >= Math.abs(dy)) {
    tipErr[k] += Math.abs(dy)/Math.abs(dx);
    nx = x + Math.sign(dx); dir = DIR_U;
    if (tipErr[k] >= 0.5){ ny = y + Math.sign(dy); tipErr[k] -= 1; }
  } else {
    tipErr[k] += Math.abs(dx)/Math.abs(dy);
    ny = y + Math.sign(dy); dir = DIR_V;
    if (tipErr[k] >= 0.5){ nx = x + Math.sign(dx); tipErr[k] -= 1; }
  }
  ny = ny & 255;                                             // v WRAPS (C1)
  if (nx < 0 || nx > 511) return capHandoff(k, nx, ny);       // C2b

  if (edgeCut(x,y,dir) || nodeTouched(nx,ny)){ closeTip(k,nx,ny); return 2; }  // hard T-junction
  cutEdge(x,y,dir);
  pushSDFSegment(x,y,nx,ny);
  const res = uf.link(nodeId(x,y), nodeId(nx,ny), dvWrap(y,ny));
  if (res === NEW_PLATE) queueFaceWalk(x,y,nx,ny);            // audio: 'cycle closure'
  else if (res === RING_CUT) fireEvent(EV_SNAPPED);
  tipX[k]=nx; tipY[k]=ny; tipDx[k]=dx; tipDy[k]=dy; --tipLife[k];
  if (rand() < P_BRANCH*clamp(drive/epsF - 1, 0, 3))
    spawnTip(nx, ny, ang + (rand()<0.5?-1:1)*BRANCH);
  return 1;
}
```

**Do not get the network from bifurcation.** Microbranching is velocity‑gated at v_c ≈ 0.36–0.4 c_R (330 ± 30 m/s in PMMA); a quasi‑static field‑driven crack in a coating never reaches it. The network comes from (a) sequential nucleation at new Weibull‑weak texels in unrelieved regions and (b) hard T‑junction termination. P_BRANCH stays 0.002–0.01 and is gated on overdrive.

**Never read back the GPU strain field.** Evaluate shell membrane strain on the CPU directly from the 612‑node lattice onto the 32×16 grid — 512 samples with trilinear weights baked once, ~15 µs. An async PBO readback adds 2 frames of latency, which makes the crack lag the squeeze: the single most feel‑destroying failure mode for an ASMR toy.

### 5.4 Weibull sampling

Identical hash on CPU and GPU so they agree:

```glsl
float hash21(vec2 p){ p = fract(p*vec2(443.897,441.423)); p += dot(p, p+19.19); return fract(p.x*p.y); }
float weibullStrain(vec2 texel, float eps0, float m){
  float U = max(hash21(texel), 1e-6);
  return clamp(eps0 * exp(log(-log(U))/m), 0.5*eps0, 3.0*eps0);   // CLAMP IS MANDATORY
}
```

The clamp to [0.5ε₀, 3ε₀] is not cosmetic: at m = 3 the strain range from 10 % to 90 % cracked is 9.5× and you run out of finger travel, leaving whole regions permanently uncracked, which reads as broken rather than as variation.

Size correction if lattice resolution changes: ε₀(A) = ε₀(A_ref)·(A_ref/A)^{1/m}. **Going from 256×128 to 512×256 quarters the texel area**, so `ε₀_new = ε₀_old · 4^{1/6} = 1.26 ε₀_old`. Apply it or the whole shell cracks one notch too early.

Feel mapping (CV ≈ 1.2/m; strain ratio 10 %→90 % = 21.85^{1/m}): m = 3–4, one lonely crack, never finishes. **m = 5–8, ragged and sequential — ship this** (m = 6: CV 0.20, 1.66× strain window). m = 15–25, crackle burst. m ≥ 40, everything crazes in one frame.

### 5.5 Incremental component labelling — planar duality

Cutting material edges is **decremental** connectivity (a full relabel per cut, 15 ms). Cutting an edge of the material is equivalent to **adding** an edge to the planar dual (the crack lattice), which is monotone and perfect for union‑find. This is not an optimisation; it is the difference between 0.1 ms and 15 ms.

```js
// weighted union-find over 513x256 crack-lattice NODES, storing v-winding relative to root
function link(a, b, dv){                      // dv = +1 / -1 if the edge wraps v, else 0
  const [ra, wa] = findW(a), [rb, wb] = findW(b);   // findW accumulates winding to root
  if (ra !== rb){ unionW(ra, rb, dv + wa - wb); return NO_NEW_FACE; }
  const cycleWind = wa - wb + dv;             // Euler: each cycle-closing edge increments F by 1
  return cycleWind === 0 ? NEW_PLATE : RING_CUT;
}
```

`RING_CUT` = a cycle that wraps the circumference: it encloses **no** plate, it severs the stick. Fire `EV_SNAPPED`, not `EV_FLAKE`. This is a real bug you will otherwise ship (C1: the winding is in **v**).

On `NEW_PLATE`: walk the face with the left‑hand rule from the closing edge in both directions; the loop with positive signed area is the interior. Flood‑fill interior texels into `Uint16Array(512*256)`, **capped at 4096 texels per frame, resuming next frame**. A giant plate does not have to be discovered atomically.

### 5.6 Detachment

Per‑texel bond ∈ [0,1], decayed by interfacial shear:

$$\frac{d\,\text{bond}}{dt} = -\left(\frac{|\tau|}{\tau_0}\right)^{q}\frac{\text{bond}}{t_c},\qquad q=2,\ t_c=0.25\ \text{s},\ \tau_0=4\ \text{kPa}$$

Release plate P when

$$\underbrace{Z_{del}\,\frac{\sigma^2 h_{mech}}{\bar E_f}}_{G_{del}}\cdot\kappa_{geom} \;>\; \Gamma_{adh}\cdot\overline{\text{bond}}_P,\qquad \kappa_{geom}=1+0.35\left(\frac{\text{perimeter}}{\sqrt{\text{area}}}-3.6\right)$$

with Z_del = 0.5 (uniaxial plane strain) to 1.0 (equibiaxial); ship 0.7. κ_geom rewards slivers, so they go first — which is what real flaking looks like. Also release unconditionally on a direct fingernail impulse over the plate.

**Peel vs shatter is one scalar, D = Γ_adh/Γ_coh.** D ≪ 1 → delaminates/peels; D ≫ 1 → channels and shatters. The gate is Kendall's cross‑over angle:

$$\theta^*=\arccos\!\left(1-\sqrt{\frac{2\Gamma_{adh}}{E h}}\right)$$

Below θ*, F/b jumps toward √(2EhΓ) — 35× harder — so the material **cracks instead of peeling**. A shallow fingertip drag cannot peel; a steep pick‑at‑the‑edge does. That single gate is the whole peel/shatter interaction design and it comes straight out of the 1975 paper.

Peel front (not a crack tip): an ordered list of ~24 texel positions. Per frame: (a) F/b from the finger constraint; (b) invert Kendall, R_avail = (F/b)(1−cos θ) + (F/b)²/(2Eh); (c) advance at `v = v0·max(0,(R_avail−Γ₀)/Γ₀)^n`, n = 0.4, v0 = 40 mm/s — **R must be rate‑dependent or the peel feels weightless** (C11n); (d) attach a 16‑particle XPBD chain with bend compliance from Eh³/12 and rest curvature κ₀.

### 5.7 Flake mesh construction

1. **Boundary** — already a closed cycle of lattice edges from the face walk. Free.
2. **Douglas–Peucker** to 0.5 texel tolerance. A 10 mm plate → 12–30 boundary points.
3. **UV → surface point** via a baked `256×256 → (triangleIndex:uint16, bary:uint8×2)` table (256 KB) over the fixed‑topology mesh. O(1) lookup of P, N and the tangent frame.
4. **Earcut** the simplified polygon.
5. **Emit**: outer ring at P + N·T0_render, inner ring at P + N·0, plus a quad strip side wall. Vertex count 2(n_boundary + n_interior) ≈ 60–200; index count ≈ 6n.
6. **Same frame**: zero the shell alpha mask over the plate's texels so the shell stops drawing there and the core shows through. Miss this and the flake appears to duplicate.
7. **Rigid body** with the 3–4 nearest lattice nodes as collision proxies. Cap 24 live flakes, LRU‑retire with a 1.5 s fade.
8. **Curl** from residual strain: κ₀ ≈ 3ε_res/T0_render, baked as a bend in the extruded mesh rather than simulated.

**Pool everything into one pre‑sized `BufferGeometry` with draw ranges.** 24 flakes × 150 verts is trivial GPU‑side, but naive per‑flake `Float32Array` allocation causes a GC hitch *exactly* when a big plate lets go — the worst possible frame.

### 5.8 CPU budget

strain 15 µs + seed scan 5 µs + 192 tip steps 45 µs + relief splat 12 µs + union‑find/face 25 µs + SDF vertex build 8 µs + dirty upload 5 µs ≈ **115 µs typical, ~300 µs worst**. *Estimated from operation counts on typed arrays; not benchmarked.* The 192‑advance budget is the safety mechanism regardless. A crack that crosses the stick in 5–8 frames looks better anyway and lets audio sync to it.

### 5.9 Crack SDF — MIN‑blended segment quads, metric‑correct

R8 at 512×256, d_max = 8 texels (1/32‑texel quantisation), `gl.blendEquation(gl.MIN)`, `gl.blendFunc(gl.ONE, gl.ONE)`. Cost ∝ crack *length*, not domain area, and exact rather than a JFA approximation. Clear to 1.0 on reset, never full‑clear afterwards.

```glsl
in  vec2 vP;            // fragment position in TEXEL space
flat in vec2 vA, vB;
uniform vec2  uMPT;     // metres per texel = vec2(0.2246e-3, 0.3375e-3)
uniform float uDMAX;    // 8.0
out vec4 o;
void main(){
  vec2 ab = (vB - vA) * uMPT, ap = (vP - vA) * uMPT;      // METRES, not texels (C1)
  float t = clamp(dot(ap, ab)/max(dot(ab, ab), 1e-9), 0.0, 1.0);
  float d = length(ap - ab*t) / uMPT.x;                    // back to u-texel units
  o = vec4(clamp(d/uDMAX, 0.0, 1.0), 0.0, 0.0, 1.0);
}
```

Every distance and direction computation in metres. Forgetting this biases cracks toward the axis with smaller texels and makes the SDF grooves elliptical — easy to miss because it looks *plausible*.

### 5.10 Audio events, free from the algorithm

Six discrete events, all already emitted: **nucleation** (short tick, pitch ∝ 1/√ε_c), **run** (granular crackle, rate = edge‑advances/frame, so a fast crack literally sounds fast), **arrest/T‑junction** (click — exactly the moment relief wins), **cycle closure** (`find(a)==find(b)` — a plate just became a plate; the single most satisfying event), **release** (bond integral < adhesion), **ring cut**. Do not synthesise these from the renderer.

---

## 6. Coating table

Ten **authored** parameters per material. Derived columns are marked *(d)*. **†** = guess with no primary source; **‡** = extrapolated from a real measurement on a different formulation.

| # | parameter | meaning |
|---|---|---|
| 1 | **ℓ_mm** | shear‑lag length. **The one art dial.** Lock first; changing it invalidates everything downstream. |
| 2 | **Γ_f** (J/m²) | coating fracture energy; sets ε_c with ℓ |
| 3 | **T0** (mm) | *rendered* shell thickness — groove depth, POM range, flake extrusion. **Independent of h_mech** (C10) |
| 4 | **ε₀** | Weibull scale strain. Set = ε_c *(d)* for consistency |
| 5 | **m** | Weibull modulus. 5–8 = ragged & sequential |
| 6 | **TORT** (rad) | per‑step Gaussian angle jitter |
| 7 | **A** | Iben–O'Brien persistence. 0.5 jagged / 0.85–0.92 long. A > 1 unconditionally unstable |
| 8 | **D** = Γ_adh/Γ_f | peel vs shatter selector |
| 9 | **P_branch** | per‑step branch probability, gated on overdrive |
| 10 | **κ₀·T0** | flake curl (dimensionless); 3ε_res |

| material | ℓ_mm | Γ_f | T0 (mm) | ε₀ | m | TORT | A | D | P_br | κ₀T0 | Ē_f (MPa) *(in)* | Z *(d)* | h_mech µm *(d)* | ℓ_tex *(d)* | S@2× mm *(d)* | plates *(d)* |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **Wax** (paraffin/paint blend) | 5.0 | 50 ‡ | 0.35 | 0.0080 | 6 | 0.18 | 0.85 | 3.0 † | 0.004 | 0.045 | 146 ‡ | 155.6 | 34.2 | 22.3 | 10.0 | **99** |
| **Dark chocolate** | 10.0 | 12 † | 0.90 | 0.0034 | 9 | 0.35 | 0.50 | 8.0 † | 0.008 | 0.020 | 1650 † | 700 | 15.2 | 44.5 | 20.0 | **25** |
| **Nail polish** (nitrocellulose) | 2.0 | 30 † | 0.10 | 0.0110 | 7 | 0.06 | 0.92 | **0.25** † | 0.002 | 0.11 | 1100 † | 543 | 3.9 | 8.9 | 4.0 | **621** |
| **Sugar glass** (isomalt) | 1.0 | 4 † | 0.55 | 0.0028 | 14 | 0.22 | 0.70 | 5.0 † | 0.010 | 0.008 | 2000 † | 764 | 1.4 | 4.5 | 2.0 | **2484** |
| **Royal icing** | 3.2 | 5 † | 0.70 | 0.0055 | 4.5 | 0.42 | 0.55 | 1.2 † | 0.012 | 0.015 | 550 † | 356 | 9.6 | 14.2 | 6.4 | **243** |
| **Caramel** (ductile) | — | — | 1.20 | **0.35** † | 40 | — | — | **0.05** † | 0.000 | 0.30 | 3 † | — | — | — | *no craquelure* | 0 |

Notes and flags:

- **Wax is the ship‑default.** ε₀ = 0.80 % falls out of Γ_f = 50 and h_mech = 34.2 µm with no fudging — the only row where the fracture mechanics and the Weibull scale are mutually consistent from real inputs.
- **Every Ē_f except wax is a guess (†).** Paraffin moduli (109–147 MPa) and strengths (1–3 MPa) come from propellant‑grade and blended paraffins, not from toy coating wax (‡). Γ_f for wax is back‑solved from a target onset strain, not measured — no K_Ic data for coating wax was found. Chocolate, nitrocellulose lacquer, isomalt and royal icing moduli and toughnesses are **not verified at all**. The research's nail‑polish figures (E = 120 MPa, Γ_adh = 20 J/m²) are placeholders; I have raised E to 1.0 GPa because 120 MPa is a soft‑elastomer value and nitrocellulose lacquer is glassy. Both are guesses.
- **Nail polish, sugar glass and royal icing all have h_mech < 10 µm.** This is the C10 point made numerically: h_mech is a fiction. T0 is what you see.
- **Caramel is deliberately degenerate.** ε₀ = 0.35 means it never reaches threshold within finger travel; it routes to plastic thinning, stringing and D = 0.05 peeling instead. It is the ductile counterpoint that makes the brittle materials read as brittle.
- **Plate counts** = 9936 mm² / S². Sugar glass at 2484 plates will exceed the flake pool 100×; it is intended to shed as **dust** — flakes below 3 mm² skip mesh construction entirely and become a GPU particle burst. Set the mesh threshold at 4 mm² (≈ 53 crack‑lattice texels).
- **Z at α > 0.99** is outside the regressed interpolant's validated range (0.5 < α < 0.99). Chocolate (α = 0.99991) and sugar glass are extrapolations of an extrapolation. They are art parameters; treat Z as a monotone knob, not a prediction.

---

## 7. Rendering

### 7.1 Material — `MeshPhysicalMaterial` + `onBeforeCompile`

```js
import * as THREE from 'three';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';

export function makeButterMaterial(variant, srfS1, latticeTex, crackSDF, crackOpen, shellTex) {
  const P = COATING[variant];                       // §6 row
  const mat = new THREE.MeshPhysicalMaterial({
    color: P.color, roughness: P.roughness,
    clearcoat: P.clearcoat, clearcoatRoughness: P.clearcoatRoughness,
    ior: P.ior, transmission: P.transmission, thickness: P.thickness,
    attenuationColor: P.attenuationColor, attenuationDistance: P.attenuationDistance,
    sheen: P.sheen, sheenRoughness: P.sheenRoughness, sheenColor: P.sheenColor,
    transparent: false,                             // let transmission handle blending
  });

  const u = mat.userData.u = {
    uSRF:       { value: srfS1 },                   // RGBA32F: (e1, eps_tot, sigma_int, phi)
    uSRFTexel:  { value: new THREE.Vector2(1/256, 1/128) },
    uLattice:   { value: latticeTex },              // RGBA16F 3D, 21x10x10
    uLatOrigin: { value: new THREE.Vector3(-0.0575, -0.01375, -0.01375) },
    uLatInvCell:{ value: new THREE.Vector3(1/0.0071875, 1/0.0055, 1/0.0055) },
    uH0:        { value: 0.0065333 },               // metres; h_layer
    uEps:       { value: 0.00035 },                 // finite-difference step, metres
    uCrackSDF:  { value: crackSDF },  uCrackOpen: { value: crackOpen },
    uShell:     { value: shellTex },
    uDMAX:      { value: 8.0 },
    uShellT:    { value: P.T0 * 1e-3 },
    uTexelMeters:{ value: 0.2246e-3 },
    uCrackTexel:{ value: new THREE.Vector2(1/512, 1/256) },
    uCore:      { value: new THREE.Color(0.86,0.80,0.68).convertSRGBToLinear() },
    uFresh:     { value: new THREE.Color(P.freshFracture).convertSRGBToLinear() },
    uLTDir:     { value: new THREE.Vector3() },     // world-space SURFACE->rim light
    uLTDistortion:{ value: 0.18 }, uLTPower: { value: 3.0 },
    uLTScale:   { value: 1.6 },     uLTAmbient: { value: 0.08 },
    uLTColor:   { value: new THREE.Color(1.0,0.62,0.38) },
    uLTAtten:   { value: 1.0 },     uDentThins: { value: 0.55 },
    uThickness: { value: P.thicknessMap },
    uMicroAmp:  { value: P.microAmp }, uMicroFreq: { value: P.microFreq },
    uPrintAmp:  { value: 0.035 },
  };

  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, u);
    shader.vertexShader   = patchVert(shader.vertexShader);
    shader.fragmentShader = patchFrag(shader.fragmentShader, variant);
  };
  // MANDATORY (C11f): default key is onBeforeCompile.toString(), identical across variants
  mat.customProgramCacheKey = () => 'butter-v1|' + variant + '|' + (P.transmission > 0 ? 'T' : 'O');
  return mat;
}
```

`patchVert` / `patchFrag` use `.replace('#include <chunk>', decl + body)`. **Write `attribute`, `varying`, `texture2D` in injected GLSL** — three prefixes WebGL2 programs with `#define attribute in` etc., which is why r185's own chunks still use `texture2D`. Hand‑writing `in`/`out`/`texture` desyncs you from the surrounding chunks. Do **not** mutate `shader.defines` (C11g).

### 7.2 Vertex injection — lattice skinning, 5‑tap SRF, analytic normal

```glsl
// ---- prepended to <common> (vertex) ----
uniform sampler2D uSRF;   uniform vec2 uSRFTexel;
uniform highp sampler3D uLattice;
uniform vec3  uLatOrigin, uLatInvCell;
uniform float uH0, uEps;
attribute vec3 aTangent;    // unit, along +u (axial), baked at build time
attribute vec3 aBitangent;  // unit, along +v (circumferential)
attribute vec2 aArc;        // REST world metres per unit u, per unit v
varying float vDent; varying vec2 vSrfUv; varying vec3 vWorldPos;

// Sigg-Hadwiger: tricubic B-spline via 8 hardware-trilinear fetches
vec3 latSample(vec3 p){
  vec3 c = (p - uLatOrigin) * uLatInvCell + 1.0;      // +1 for the ghost ring
  vec3 i = floor(c - 0.5) + 0.5, f = c - i;
  vec3 f2 = f*f, f3 = f2*f;
  vec3 w0 = (1.0 - 3.0*f + 3.0*f2 -     f3) / 6.0;
  vec3 w1 = (4.0        - 6.0*f2 + 3.0*f3) / 6.0;
  vec3 w2 = (1.0 + 3.0*f + 3.0*f2 - 3.0*f3) / 6.0;
  vec3 w3 =                                f3  / 6.0;
  vec3 g0 = w0 + w1, g1 = w2 + w3;
  vec3 h0 = (w1/g0 - 0.5 + i) * uLatSize;             // uLatSize = 1.0/vec3(21,10,10)
  vec3 h1 = (w3/g1 + 1.5 + i) * uLatSize;
  vec3 t000 = texture(uLattice, vec3(h0.x,h0.y,h0.z)).xyz;
  vec3 t100 = texture(uLattice, vec3(h1.x,h0.y,h0.z)).xyz;
  vec3 t010 = texture(uLattice, vec3(h0.x,h1.y,h0.z)).xyz;
  vec3 t110 = texture(uLattice, vec3(h1.x,h1.y,h0.z)).xyz;
  vec3 t001 = texture(uLattice, vec3(h0.x,h0.y,h1.z)).xyz;
  vec3 t101 = texture(uLattice, vec3(h1.x,h0.y,h1.z)).xyz;
  vec3 t011 = texture(uLattice, vec3(h0.x,h1.y,h1.z)).xyz;
  vec3 t111 = texture(uLattice, vec3(h1.x,h1.y,h1.z)).xyz;
  vec3 a = mix(t100,t000,g0.x), b = mix(t110,t010,g0.x);
  vec3 c0 = mix(b,a,g0.y);
  vec3 d = mix(t101,t001,g0.x), e = mix(t111,t011,g0.x);
  vec3 c1 = mix(e,d,g0.y);
  return mix(c1,c0,g0.z);
}
float srfEps(vec2 t){ return texture2D(uSRF, t).y; }   // eps_tot

// ---- replaces <beginnormal_vertex> ----
vec3 Pc = latSample(position);
vec3 Td = (latSample(position + aTangent   * uEps) - Pc) / uEps;
vec3 Bd = (latSample(position + aBitangent * uEps) - Pc) / uEps;
vec3 Nn = (latSample(position + normal     * uEps) - Pc) / uEps;
float lamU = length(Td), lamV = length(Bd), lamN = length(Nn);
vec3  Nd   = normalize(cross(Td, Bd));
float hLoc = uH0 * lamN;                                // C6: layer follows the lattice

float eC = srfEps(uv);
float eL = srfEps(uv - vec2(uSRFTexel.x, 0.0));
float eR = srfEps(uv + vec2(uSRFTexel.x, 0.0));
float eD = srfEps(uv - vec2(0.0, uSRFTexel.y));
float eU = srfEps(uv + vec2(0.0, uSRFTexel.y));
float dispC = -hLoc * eC;                               // indentation goes INWARD
float ddu   = -hLoc * (eR - eL) / (2.0 * uSRFTexel.x);  // metres per unit u
float ddv   = -hLoc * (eU - eD) / (2.0 * uSRFTexel.y);
vec2  arc      = aArc * vec2(lamU, lamV);               // LIVE arc length, not rest
vec2  invArc   = 1.0 / max(arc, vec2(1e-4));
float poleFade = 1.0;                                   // capsule cap charts => no pole (C2b)
vec3 objectNormal = normalize( Nd
    - normalize(Td) * (ddu * invArc.x) * poleFade
    - normalize(Bd) * (ddv * invArc.y) );
vDent = eC; vSrfUv = uv;

// ---- replaces <begin_vertex> ----
vec3 transformed = Pc + Nd * dispC;
vWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;   // C11i
```

**Derivation of the normal formula.** For P = S + N d, drop the curvature term N_u d (valid for sub‑mm dents on a ~13.75 mm radius):

$$\mathbf{P}_u\times\mathbf{P}_v = |S_u||S_v|\,\mathbf N - d_v|S_u|\mathbf B - d_u|S_v|\mathbf T \;\Rightarrow\; \mathbf N' = \mathrm{normalize}\!\left(\mathbf N - \mathbf T\frac{d_u}{|S_u|} - \mathbf B\frac{d_v}{|S_v|}\right)$$

The `/|S_u|`, `/|S_v|` convert "height per unit UV" into "height per world metre." Omit them and the normals tilt wrongly wherever the parameterisation stretches — which on a lofted stick is everywhere near the caps. Sign: SRF stores indentation depth so d = −h·ε and the minus signs stand.

**Do not cut this** when over budget. It is ~40 texture fetches in the *vertex* shader over only 25k vertices, and it is most of the perceived surface quality.

### 7.3 Fragment injection — translucency + craquelure

```glsl
// ---- prepended to <opaque_fragment> ----
vec3 Vw  = normalize(cameraPosition - vWorldPos);
vec3 Nw  = transformNormalByInverseViewMatrix(normal, viewMatrix);   // r185 name (C11e)
vec3 ltL = normalize(uLTDir + Nw * uLTDistortion);
float ltDot = pow(clamp(dot(Vw, -ltL), 0.0, 1.0), uLTPower) * uLTScale;
float thin  = clamp(texture2D(uThickness, vSrfUv).r + vDent * uDentThins, 0.0, 1.0);
vec3  lt    = uLTAtten * (ltDot + uLTAmbient) * thin;
outgoingLight += material.diffuseContribution * uLTColor * lt;       // C11d
```

`vLight` is SURFACE→LIGHT and `vEye` is SURFACE→CAMERA, so `dot(vEye, -vLTLight)` peaks when you look *into* the light through the object. `fLTThickness` must be **large where the object is thin** — if the glow appears on the thick parts, invert the map.

**The payoff specific to this project:** `vDent * uDentThins` means squeezing the stick makes it locally thinner and therefore brighter through the backlight, in real time, for free. Set uDentThins ≈ 0.55. That single term is the strongest "this is a real soft translucent object" cue in the whole renderer.

Craquelure goes in via `.replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + CRACK_CHUNK)` so the perturbed normal feeds the standard BRDF and `ao` multiplies the AO term. Ship **AO and core reveal first; POM is the last 15 %** — it is the AO plus the core‑colour reveal that sell depth, not the parallax. Use the metric‑corrected SDF from §5.9; note the early‑out (`if (d0 > w0 + 2.0) return;`) means 99 % of texels pay one tap.

Micro‑normals use Quilez gradient noise with analytic derivatives (no dFdx, no extra taps): value = k₀ + k₁u_x + k₂u_y + k₃u_xu_y over quintic u, gradient = du_x(k₁ + k₃u_y), du_y(k₂ + k₃u_x). **Foam**: Worley F1 at 0.3–0.8 mm, amp 0.06–0.10. **Wax**: 3 octaves stretched 4:1 along the stick axis, amp 0.012–0.020 — over‑noising wax is the single most common way to make it read as plastic. **Chocolate**: isotropic pitting at 0.15 mm, amp 0.03. **Sugar glass**: amp < 0.005, with conchoidal facets driven from the shell damage channel, not from noise. Fingerprint ridges are synthesised here at full fragment resolution, amplitude‑modulated by the low‑frequency contact stamp in the SRF (C11k) — they cost zero SRF bandwidth and survive arbitrary zoom.

### 7.4 Lighting rig — no downloads

```js
RectAreaLightUniformsLib.init();                              // MANDATORY before any RectAreaLight

// Environment: PMREM a tiny warm emissive rig ONCE. ~20-40 ms at startup, 0/frame.
const pmrem = new THREE.PMREMGenerator(renderer);
pmrem.compileEquirectangularShader();
scene.environment = pmrem.fromScene(buildWarmStudio(), 0.04).texture;
pmrem.dispose();

// KEY: large area source -> long soft specular streak = 'wet/waxy'. A PointLight reads as CGI.
const key = new THREE.RectAreaLight(0xfff7ea, 11, 0.30, 0.15);
key.position.set(-0.22, 0.26, 0.20); key.lookAt(0,0,0);

const fill = new THREE.RectAreaLight(0xeaf2ff, 2.5, 0.40, 0.40);
fill.position.set(0.30, 0.05, 0.18); fill.lookAt(0,0,0);

// RIM/KICKER: drives uLTDir AND the specular rim. Behind, above, ~20 deg off-axis.
const rim = new THREE.SpotLight(0xffe0c0, 22, 2.0, 0.5, 0.6, 2);
rim.position.set(0.10, 0.30, -0.36);

// RectAreaLight casts no shadows in WebGLRenderer -> contact shadow from one aligned dir light
const shadowKey = new THREE.DirectionalLight(0xffffff, 0.001);   // shadow only
shadowKey.castShadow = true; shadowKey.shadow.mapSize.set(1024,1024);
shadowKey.position.copy(key.position);

renderer.toneMapping = THREE.NeutralToneMapping;   // Khronos PBR Neutral: preserves hue through
renderer.toneMappingExposure = 1.05;               // the highlight rolloff. ACES desaturates and
renderer.transmissionResolutionScale = 0.5;        // shifts warm highlights white -- wrong on
                                                   // chocolate and wax. (C11h)
// per frame:
uLTDir.value.copy(rim.position).sub(objectCenter).normalize();
```

### 7.5 Hexagonal DOF

A hexagon is the Minkowski sum of three segments 120° apart, decomposing into three rhombi. Naively 6 blurs; the White / Barré‑Brisebois MRT trick gets it to 4.

```js
const d0 = new THREE.Vector2( 0.0,        1.0);
const d1 = new THREE.Vector2(-0.8660254, -0.5);
const d2 = new THREE.Vector2( 0.8660254, -0.5);
const rtMRT = new THREE.WebGLRenderTarget(W/2, H/2, { count: 2 });   // verified RenderTarget.js:37
// rtMRT.textures[0], rtMRT.textures[1]
```

```glsl
// shared inner loop (alpha carries the CoC weight; the premultiply is what lets near-field
// blur bleed correctly OVER in-focus geometry -- the artifact that makes BokehPass look wrong)
const int NUM_SAMPLES = 16;
vec4 blurDir(sampler2D tex, vec2 uv, vec2 dir){
  vec4 acc = vec4(0.0); float w = 0.0;
  uv += dir * 0.5;                                   // prevents edge overlaps
  for (int i = 0; i < NUM_SAMPLES; ++i){
    vec4 c = texture2D(tex, uv + dir * float(i));
    c *= c.a; w += c.a; acc += c;
  }
  return acc / max(w, 1e-4);
}
// PASS 1, glslVersion: THREE.GLSL3
layout(location = 0) out vec4 outVert;
layout(location = 1) out vec4 outDiag;
vec4 a = blurDir(tScene, vUv, uD0 * uStep);
outVert = a;
outDiag = a + blurDir(tScene, vUv, uD1 * uStep);
// PASS 2
fragColor = ( blurDir(tVert, vUv, uD1 * uStep) + blurDir(tDiag, vUv, uD2 * uStep) ) / 3.0;
```

`uStep = texel * coc / float(NUM_SAMPLES)`.

**Thin‑lens CoC.** Aperture diameter A = f/N; CoC on sensor = A·f·|z−z_f| / (z(z_f−f)); pixels = coc/sensorWidth × renderWidth.

**Revised macro rig** (the research's z_f = 0.18 m with f = 100 mm gives magnification 1.25× and 1–2 mm of focus depth — unusable for a 27.5 mm object): **f = 0.100 m, N = 4.0 (A = 0.025 m), z_f = 0.350 m, sensorWidth = 0.036 m, renderWidth = 1280**. Magnification 0.4×. At z = 0.36 m → 0.36 mm on sensor → **13 px**; at z = 0.37 m → **19 px**. Over the stick's ~50 mm depth extent (tilted 25°) that is 0–40 px — the macro look, controllable. Clamp maxCoC to **24 px at half‑res**; beyond that the per‑sample step exceeds coc/16 and you band. Store CoC normalised into alpha at downsample.

**Then one full‑res pass, ~0.1 ms, that buys more "expensive lens" than anything else in the chain:** sample the blurred result three times at radii 1.015 / 1.000 / 0.985 for R/G/B, scaled by CoC — longitudinal chromatic fringing on the bokeh. Viewers read it as optical quality without being able to name it.

Rejected: `BokehPass` (depth‑weighted smear, no aperture shape); `BokehShader2` (**pentagonal**, full‑res gather, gather‑as‑scatter so foreground blur does not bleed, 3–6 ms); pmndrs `postprocessing` 6.39.4 (circular bokeh, peer range `three >= 0.168.0 < 0.186.0` — works on 0.185.1 today, **one release from a peer‑dep failure**).

### 7.6 Per‑pass budget, 1280×720

*Engineering estimates from ALU counts, fill rates and bandwidth. Treat relative ordering as reliable and absolute numbers as ±50 %. Instrument before trusting.*

| pass | Iris Xe (ms) | GTX 1650 (ms) | note |
|---|---|---|---|
| Webcam texture upload | 0.5–1.0 | 0.3–0.6 | |
| SRF element (256×128, MRT×2) | 0.05–0.10 | 0.03 | |
| SRF nonlocal `a += ξ²∇²a` | 0.02–0.04 | 0.01 | |
| Lateral transport ×1 substep | 0.03–0.06 | 0.02 | |
| Crack SDF splat (incremental) | 0.02–0.08 | 0.01–0.04 | ∝ crack length |
| Shadow map 1024² | 0.15–0.30 | 0.08–0.15 | |
| **Transmission scene re‑render @ scale 0.5** | **0.50–0.80** | 0.25–0.40 | **1.6–2.6 ms at scale 1.0** |
| Main opaque (clearcoat+sheen+custom, ~45 % cov.) | 1.80–3.00 | 0.90–1.40 | dominant |
| Flake pass (pooled, 1 draw) | 0.05–0.15 | 0.03–0.08 | |
| Backdrop | 0.20–0.40 | 0.10–0.20 | |
| Half‑res downsample + CoC | 0.10–0.18 | 0.05–0.09 | |
| Hex DOF pass 1 (MRT, 2×16 taps) | 0.30–0.50 | 0.16–0.26 | |
| Hex DOF pass 2 (2×16 taps) | 0.28–0.45 | 0.15–0.24 | |
| Composite + chromatic fringe | 0.12–0.20 | 0.06–0.10 | |
| FXAA | 0.25–0.40 | 0.13–0.20 | |
| OutputPass | 0.15–0.25 | 0.08–0.13 | |
| **GPU subtotal** | **4.5–7.9** | **2.4–4.0** | |
| CPU: XPBD (14.5k projections) | 0.87–1.40 | — | largest CPU item |
| CPU: crack step | 0.12–0.30 | — | |
| CPU: coupling low‑pass + bookkeeping | 0.10–0.20 | — | |
| **MediaPipe HandLandmarker @30 Hz in worker** | **2.0–4.0 amortised** | 1.5–2.5 | competes for the same device, invisible in `renderer.info` |
| **End‑to‑end** | **7.5–13 ms** | 4.5–8 ms | |

**Cut order when you miss frame time.** (1) `transmissionResolutionScale = 0.5`, then 0.35 — biggest win, near‑invisible, one line. (2) **Never** add `UnrealBloomPass` (2.0–3.5 ms); fake glow by lifting emissive on rim‑lit texels. (3) Disable sheen on wax/chocolate/sugar; keep it only on foam where it does real work. (4) DOF half‑res → quarter‑res. (5) Hand tracking 30 → 20 Hz with One Euro extrapolation. (6) `setPixelRatio(min(dpr,1.0))`, render 1152×648 and upscale — macro DOF hides resolution loss better than anything else. (7) Never enable `iridescence`. (8) Drop `dispersion` on sugar glass. **Do not cut** the 4‑tap analytic normals.

### 7.7 Adoption sequence

Build the three.js path *beside* the existing raw‑WebGL2 `src/render/butterRenderer.ts` — this is greenfield, not a conversion. Order: (1) lofted stick geometry with baked `aTangent`/`aBitangent`/`aArc` and capsule cap UV islands, lit by PMREM only, checker‑verified; (2) `MeshPhysicalMaterial` + `onBeforeCompile` with a **hand‑painted static SRF texture**, so normals are validated independently of the simulation; (3) three‑light rig + `NeutralToneMapping`; (4) Frostbite term; (5) transmission; (6) hexagonal DOF; (7) micro‑normals and fingerprints last. Steps 1–2 expose the seam and cap handling, which is where this design is most likely to bite, and they need no simulation at all.

---

## 8. Unit tests

Each test is the one that catches its subsystem being wrong. Ranges are what a *correct* implementation produces.

| # | subsystem | test | assert |
|---|---|---|---|
| **T1** | SRF topology | Hold ε = 0.05, locking **disabled** (ε_D = 1e9), integrate 10 s. | σ(0) = E₁ε = **3.800 kPa** ±1e‑6. σ(∞) = E_∞ε = **0.1500 kPa** ±1e‑4. σ(τ_rel) = E_∞ε + (E₀−E_∞)ε/e within 1 %. **Catches:** Maxwell topology instead of Kelvin; E_a computed as E_∞. |
| **T2** | τ ratio (the C3 test) | σ = 10 kPa for 20 s, release, observe 20 s. **Locking disabled.** | d(0⁺)/d(20 s) = E_∞/E₀ = **0.03947 ± 2 %**. τ_recovery/τ_relaxation = **25.333 ± 2 %**. **Tolerance must be < 4 %** — the two candidate formulas predict 25.333 vs 26.333 and 5 % passes both. *With locking enabled the ratio is 0.1828, not 0.0395 (C7) — do not run T2 with locking on.* |
| **T3** | dt jitter | Same pressure history at (a) dt = 1/120, (b) dt ~ U[1/240, 1/30], (c) one injected 500 ms spike. | Final depth agrees within **1 %**. Reference (exponential integrator, single‑arm calibration): **0.1925 / 0.1937 / 0.1961 mm** at dt = 1/120, 1/60, 1/30; **0.1935 mm** jittered. Case (c) must produce **zero** extra ε_p (plasticCredit gate). **Catches:** forward Euler anywhere; unclamped dt; a plastic branch that integrates a spike into permanent damage. |
| **T4a** | transport mass | Random field, 10,000 steps, no source. | Relative \|Σd − Σd₀\| < **1e‑5** in fp32. **Catches:** asymmetric face flux; driver FMA reassociation. |
| **T4b** | transport checkerboard (the decisive one) | d = d₀ + A(−1)^{i+j}, 200 steps. | Amplitude decays by **> 99 %**. Correct compact face flux gives **4.3e‑45**; the wide 2dx stencil gives **exactly 1.000000** and passes T4a and T5. No grey zone. |
| **T5** | CFL bracket | Set D so dt = 1.01·dt_max, then 0.99·dt_max; 200 steps each. | Grows, then decays. Pins dt_max at **13.45 ms** with dx = 0.4492, dy = 0.6749, D = 5.208. **Catches:** off‑by‑2; an isotropic CFL formula applied to the anisotropic grid; the axis swap from C1 (which moves dt_max to 7.8 ms). |
| **T6** | lattice compressibility | Compress to 70 % height, hold, release. | V_held < **0.85 V₀** (expect ~0.72–0.78). With plastic crush, V_after_release < V₀ (expect 0.94–0.98). An accidentally incompressible solver returns **~1.00** and the silhouette still looks plausible — this is the only test that notices. |
| **T7** | coupling / double‑count | Rigid indenter to exactly 3.00 mm penetration. | Rendered surface displacement at contact centre = **3.00 ± 0.05 mm**. Separately: δ_lattice + δ_surface = **3.00 mm**. A double‑counting bug gives ~6 mm and reads as "the material is just soft." |
| **T8** | skinning smoothness | Smooth global bend. For every adjacent triangle pair, inter‑normal angle; compare the distribution **across** lattice cell boundaries vs **within** cells. | Ratio of means < **1.2** (tricubic ≈ 1.02–1.10; trilinear ≈ 2.5–6). Cheap alternative: FFT the specular image under a mirror env map, assert no peak at 1/7.1875 mm⁻¹ or 1/5.5 mm⁻¹. |
| **T9** | hysteresis | Ramp σ up through τ_stat and back down through τ_dyn with 5 % white noise. | \|da/dt\| never exceeds **1.1/τ_a**; the a‑vs‑σ curve encloses non‑zero area with loop width ≥ **0.1·τ_stat = 0.8 kPa**. The loop‑width clause matters: a constant a would pass a naive chatter test. |
| **T10** | Perzyna | (a) σ = 0.99σ_Y for 60 s. (b) σ = 2σ_Y for 1 s. (c) σ = 100σ_Y for one step. (d) saturation sweep. | (a) ε_p == **0.0 exactly** — not "small"; a leaky Macaulay bracket shows here. (b) matches the analytic integral within 1 %. (c) σ does **not** fall below σ_Y and ε_p stays finite (the `min()` limiter). (d) permanent depth **0.903 / 2.237 / 2.987 mm** at 10 / 15 / 20 kPa, ±1 %. |
| **T11** | passivity | Any closed pressure loop returning to σ = 0. | ε_a, ε_b → 0 within 1e‑4; ε_p **monotonically non‑decreasing** over the whole run. A sign error in the viscoelastic update and a plastic branch that can decrease both look like plausible squishiness in isolation and are caught nowhere else. |
| **T12** | shell spacing law | Set ℓ_tex = 22.3 (wax), apply uniform ε₀ = 2ε_c over the whole shell, run to arrest (budget‑capped, allow 200 frames). | Mean nearest‑neighbour plate spacing = **2ℓ = 10.0 mm, ±25 %**. Plate count **99 ± 30**. Mean sides per plate → **4.0 ± 0.4** (Bohn/Pauchard/Couder). Junction angle histogram peaks at **90° not 120°** (sequential, T‑junctions). **Catches:** the h^{4/3} desiccation scaling used instead of h¹ elastic mismatch — the two exponents diverge as soon as anyone changes thickness. |
| **T13** | crack topology | Drive a crack deliberately around the full circumference; separately close a small interior loop. | Circumferential loop returns **RING_CUT** (v‑winding ≠ 0) and fires `EV_SNAPPED`, **not** `EV_FLAKE`. Interior loop returns **NEW_PLATE** (winding = 0). Face walk finds a boundary of the expected length ±2 edges. **Catches:** the C1 axis error, and a plain (unweighted) union‑find, which reports a plate for a ring cut. |
| **T14** | Weibull calibration | Sample 1e6 thresholds at m = 6, ε₀ = 0.008. | CV = **0.2035 ± 0.005** (theory 1.2/m ≈ 0.20). Strain ratio 10 %→90 % cracked = **21.85^{1/6} = 1.663 ± 0.03**. After the 512×256 resolution change, ε₀ must be **1.26× its 256×128 value** (4^{1/6}); assert the size‑corrected mean matches the reference. |
| **T15** | flake allocation | Release 24 plates in 4 consecutive frames. | **Zero** new `Float32Array`/`BufferGeometry`/`Map`/`Set` allocations (instrument with a `performance.measureUserAgentSpecificMemory` delta or a patched constructor). Frame time delta < **0.5 ms**. Flake meshes are the GC hazard, not the crack field, and the hitch lands exactly when a big plate lets go. |
| **T16** | renderer normals | Hand‑painted static SRF with a known analytic dent (Gaussian, σ = 3 mm, depth 2 mm). Render with a single directional light, compare the shaded image against a CPU reference using the exact `N' = normalize(N − T d_u/\|S_u\| − B d_v/\|S_v\|)`. | Mean absolute shading error < **2 %**; no discontinuity at u = 0/1 or across cap chart seams. **Catches:** the missing `/\|S_u\|` (fails hardest near the caps, up to 30 % error); the rest‑pose vs live arc length (fails only under squeeze, up to 25 %); the C1 wrap‑mode swap (fails as a hairline down the visible side). |
| **T17** | program cache | Instantiate all six coating materials in one scene, count `onBeforeCompile` invocations. | Exactly **6** (or 6 distinct `customProgramCacheKey` values). If it is 1, C11f has bitten and five materials silently share one program — the failure mode is "my chocolate looks like wax," with **no error**. |
| **T18** | end‑to‑end frame time | 60 s of scripted squeeze + crack + flake release, on Iris Xe. | p50 < **13 ms**, p99 < **16.6 ms**, measured **end to end** (rAF‑to‑rAF), not via `renderer.info`. MediaPipe's GPU inference is invisible to three's timings; a renderer that profiles at 5 ms can still miss 60 fps. |

**Live‑build instrumentation** (ship these three numbers behind a debug key — they catch essentially every failure above during ordinary play): (1) total transported mass drift since load; (2) max \|ε_tot\| against ε_D; (3) count of texels with a ∈ (0.05, 0.95). Drift in (1) means flux symmetry broke. (2) approaching 0.75 means the locking clamp is being hit and depths are about to be wrong. (3) collapsing to zero means the hysteresis has degenerated into a binary switch.

---

## Unverified

Carried forward, plus what this addendum adds.

**From the research, still unverified:**
- `Z(α) = 2.2(1−α)^{−0.62}` is a regression on three Beuth points tabulated in Huang et al. 2003. Not published in that closed form; 11 % high at α = 0 (2.2 vs the exact 1.976). Engineering interpolant valid for 0.5 < α < 0.99 — chocolate and sugar glass in §6 are **outside** that range.
- `ℓ = Z·h·√(1−ν²)` is a calibration obtained by equating Xia–Hutchinson's long‑crack G to Beuth's exact G_ss. Neither paper states it. Self‑consistent by construction; no independent check found.
- `S_sat ≈ 4ℓ(ε_c/ε₀)` is strictly verified only at α = 0. Extrapolation to α ≈ 0.998 is untested, and Huang Fig. 9's slow saturation suggests the true constant is **larger** than 4 at extreme mismatch. The 70/30 exponential/tail relief kernel in §5.2 is my mitigation and is itself unvalidated.
- Paraffin wax moduli (109–147 MPa) and strengths (1–3 MPa) are propellant‑grade and blended paraffins, not toy coating wax. Γ_f = 50 J/m² is back‑solved from a target onset strain; no K_Ic data for coating wax found. **Every non‑wax row in §6 is unsourced.**
- E₀ = 76 kPa / E_∞ = 3 kPa for slow‑rise PU. No primary source for this pair. Literature confirms only 2–30 s recovery after 50 % compression and multi‑mode relaxation.
- ε_D = 0.75, inferred from Gibson–Ashby ε_D ≈ 1 − 1.4(ρ*/ρ_s) at ~80 kg/m³; the relation was not checked against the text.
- ν ≈ 0 for viscoelastic PU in compression (justifies M ≈ E and K = E/3). Commonly stated for open‑cell foams under cell buckling; not confirmed against a primary source.
- Sigg & Hadwiger's 8‑trilinear‑fetch tricubic (GPU Gems 2 ch. 20) cited from memory; the 64‑tap fallback is always available.
- Frostbite `fLTThickness` sign convention (pre‑inverted at bake or not) not confirmed from the primary GDC 2011 slides — the mirror timed out. Check against a backlit reference; if the glow lands on the **thick** parts, invert.
- The 2‑pass/4‑blur MRT decomposition and the `/3.0` normalisation for hexagonal bokeh are a derivation from the three‑rhombi geometry, not diffed against the reference implementation (which was explicitly withheld). Only the inner `BlurTexture` loop is verified verbatim. The alpha‑normalised `blurDir` is an average, not a sum, so the linearity argument holds only approximately where neighbouring CoC weights differ sharply — expect mild artifacts at strong depth discontinuities.
- Peel velocity law `v = v0((R_avail−Γ₀)/Γ₀)^n`, n ≈ 0.3–0.5, v0 ≈ 40 mm/s: fitted by eye to the shape of Kendall Fig. 2, not to tabulated data.
- Flake curl κ₀ ≈ 3ε_res/h: art heuristic loosely motivated by bimetallic‑strip curvature.
- T‑junction dominance for a single‑shot squeeze is supported for mud and glaze; no study found for wax on foam specifically.
- `gl.MIN` blending on R16F without `EXT_color_buffer_float`/`EXT_float_blend` across current browsers: unverified. R8 sidesteps it entirely, which is why R8 is specified.
- MediaPipe HandLandmarker GPU‑delegate cost of 4–8 ms on Iris Xe: assumption, not measured.
- Availability of `EXT_color_buffer_float` and `OES_texture_float_linear` across the target device matrix: not checked. The RGBA16F lattice fallback exists precisely because of this.
- Whether `dispersion` multiplies the volume‑refraction sample count in r185 — `transmission_fragment.glsl.js` passes it to `getIBLVolumeRefraction` but that function's body was not read. First thing to check if sugar glass profiles badly.
- Fingerprint ridge geometry (0.4–0.5 mm period, 20–50 µm depth) from general recollection. The Nyquist argument holds for any period under ~0.9 mm, so the architectural conclusion is robust regardless.

**New to this addendum, unverified:**
- The **two‑arm Kelvin split** (E_a = 12 kPa/τ = 0.12 s, E_b = 4.2222 kPa/τ = 1.45 s) is my construction. E_∞ = 3.0000 kPa and E₀ = 76 kPa are exact by algebra, and the 95.31 % recovery at 4.0 s is computed analytically — but the *feel* of the 0.12 s vs 1.45 s split is a guess. Expect to retune τ_a by feel; retuning τ_a does not disturb the 4 s target because arm A is fully decayed by then.
- The **70/30 exponential/algebraic relief kernel** is my fix for the extreme‑mismatch under‑relief risk. Untested; the 85/15 alternative is the fallback.
- **ρ_sim = 400 kg/m³** (5× physical) to move ω·dt_sub from 11.5 to 4.05. This trades physical honesty for numerical conditioning and is defensible only because the lattice is position‑driven and the material is genuinely overdamped. If gravity sag or inertial follow‑through is later wanted, this decision must be revisited — it is not a tuning pass.
- **One face diagonal per face instead of two** (1385 vs 2770), with 3‑D checkerboard alternation. I believe this removes all shear modes; I have not proved it. T6 is the detector.
- The **512×256 crack lattice** and the resulting ε₀ size correction of 4^{1/6} = 1.26. The correction formula is standard weakest‑link scaling; the resolution choice is mine.
- The **capsule cap chart + `capHandoff` table** design is specified but not prototyped. It is the highest‑risk unbuilt piece in this addendum.
- **60 ns per XPBD constraint projection** in JS (giving 0.87 ms for 14.5k). Engineering rule of thumb, not measured on this codebase. Profile before committing to 4 substeps.
- All millisecond figures in §7.6. Extrapolated from ALU counts, fill rate and bandwidth for Iris Xe and GTX 1650; nothing was run on either GPU. Relative ordering (transmission dominates; DOF beats bloom; SRF update is negligible) is reliable; absolutes are ±50 %.
- The revised **macro rig (f = 100 mm, N = 4.0, z_f = 0.35 m)** is arithmetic, but whether 0–40 px of CoC across the stick reads as "ASMR macro" rather than "out of focus" is an art judgement made without a render.