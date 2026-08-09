# ar-butter 3D Architecture — Decisive Spec v1

**Date:** 2026-08-09 · **Status:** binding for v1 · **Supersedes:** the 2D prototype in `C:\Users\oxman\ar-butter\src\sim\butter.ts`

**The one-line call:** ship a *3D object* with a *2D physics surface*. The volume is coarse and cheap; the material behaviour and all the visible detail live in a per-texel surface rheology field. There is no volumetric MPM in v1. The critic's arithmetic is accepted in full.

---

## 1. The real materials

### Core candidates

| Property | Slow-rise PU foam (the squishy) | Kinetic sand | Butter |
|---|---|---|---|
| Class | viscoelastic open-cell cellular solid | cohesive frictional granular medium | plastic fat: β′ crystal network in liquid oil |
| Composition | 87–92 vol% air; PU solid ρ≈1200 kg/m³ | 98% quartz sand + 2% PDMS (dimethicone) | ≥80% fat, ≤16% water, ≤2% SNF (W/O emulsion) |
| Bulk density | 45–96 kg/m³ (ref 45.0±3.2) | 918→1560 kg/m³, working 1100±50 | ~911 kg/m³ |
| Microstructure scale | cells 250–700 µm | grains 125–250 µm; PDMS film ~1.75 µm (derived) | fat crystals ~1 µm; water droplets 1–10 µm *(unverified)* |
| Stiffness | E₀ = 76.18 kPa, E∞ = 3.05 kPa (Prony, 65 kg/m³) | oedometric 0.4–0.5 MPa @ 4.5–50 kPa → 5.0–8.7 MPa @ 150–200 kPa | G′ ~10⁶ Pa @5 °C → ~10⁵ @20 °C *(unverified)* |
| Yield | compressive plateau 0.6–1.6 kPa | φ′ = 27.7°, c′ = 4.7 kPa confined; **use 0.3–1.5 kPa unconfined** | pressure-independent, temperature-driven |
| Volume | ν ≈ 0.3 → ~0 past buckling. **Loses volume** | φ_pack 0.37→0.63; **compacts to 59%** | ν ≈ 0.49. **Conserves volume** |
| Recovery | 3–5 s (retardation = ~25× relaxation, E₀/E∞ = 25) | never | never |
| Rate signature | Prony τ 0.01–100 s, g = .314/.259/.118/.163/.107, g∞=.040 | **viscous/capillary crossover ≈1 mm/s** (range 0.5–5) | shear-thinning, no sharp knee |
| Optics | matte near-Lambertian, SSS mfp ≈ cell size (~1 mm), integral skin intact / open cells on torn faces | thousands of discrete oil-film specular highlights, darker & more saturated than dry sand, always reads wet, holds fingerprint ridges (0.5 mm ridges vs 0.19 mm grains) | satin, short-range SSS, drag striations, oil sheen |

Two facts drive everything: **only butter preserves volume**, and **kinetic sand's ~1 mm/s rate knee sits inside hand speed** — that knee is the entire "flows like liquid, cracks like solid" sensation.

The viral butter squishy is a *moulded slow-rise PU foam* core (integral skin, painted) coated in wax. That specific product has not been cut open by anyone in this research; the foam numbers are general VEPUR values. *(unverified)*

### Coatings

Chocolate, wax and butter are one material class: a crystal network suspended in liquid, differing in **solid fraction** and **melt sharpness**. Sugar glass and nail polish are the other class: amorphous glassy solids that craze. All coating stiffness/strength numbers below are order-of-magnitude engineering values, **not verified against primary sources this session** — see §10 R6. The simulation deliberately consumes only dimensionless quantities (failure *strain*, Weibull modulus, adhesion ratio) plus thickness in mm, so GPa uncertainty is not load-bearing.

| Coating | What it is | Thickness as applied | E (order) | Failure strain | Fracture mode |
|---|---|---|---|---|---|
| Hard wax (paraffin) | high-crystallinity alkane, mp 50–60 °C | 0.5–2 mm | ~0.3–1 GPa | ~0.5–1% | craze → medium plates, clean release |
| Soft wax (beeswax/petrolatum blend) | lower crystallinity, plasticised | 1–3 mm | ~10–50 MPa | ~10–30% | tears and smears, few flakes |
| Nail polish (nitrocellulose lacquer) | pigmented polymer film | 20–60 µm | ~1–2 GPa | ~1–2% | dense fine craze, peels in sheets |
| Chocolate (tempered, form V) | ~60% SFC fat crystal network, sharp melt 32–34 °C | 1–3 mm | ~1–2 GPa @20 °C | ~0.3–0.6% | **the snap** — few large fragments |
| Sugar glass (isomalt) | amorphous sucrose/isomalt | 1–2 mm | ~5–10 GPa | ~0.1–0.3% | catastrophic shatter, many shards |
| *(stretch)* PVA peel | flexible film | 0.2 mm | ~50 MPa | >100% | no fracture — peels |

---

## 2. The material model

**One technique: the Surface Rheology Field (SRF) — a per-texel three-branch elasto-visco-plastic element with pressure- and rate-dependent yield, plus lateral material transport, riding on a coarse compressible lattice.**

*Why:* the two interactions that exist (local indentation, cracking) are both surface phenomena. This puts sim resolution (≈0.25 mm/texel) *below* the grain and cell scale — better than the materials report's own 1–2 mm "floor" — at ~1.3 ms GPU, while the critic's MPM path was 30–500× over budget on four V100s.

### Representation

- **Base geometry**: analytic rounded box 120×35×35 mm, r=4 mm, tessellated once to a fixed-topology mesh (~40k tris, no re-extraction ever).
- **Coarse lattice** `L`: 17×6×6 = 612 XPBD nodes, 7.5 mm spacing, carrying position + per-node packing fraction φ_pack. Handles gross squeeze, sag, bending, and global volume loss. 4 substeps × 6 iterations = ~0.4 ms CPU.
- **Surface field** `S`: 512×512 RG32F+RGBA8 textures over a box unwrap (~0.25 mm/texel), carrying per texel: `d_e`, `d_v`, `d_p`, `φ_pack`, `σ_hist`.

### The element (per texel, along the surface normal)

```
σ      = contact pressure from hand capsules  (Pa)
v_n    = |normal approach speed|              (m/s)
R(v)   = 1 + (k_rate - 1) * smoothstep(v_c*0.3, v_c*3, v_n)   // rate stiffening
σ_y1   = (c1 + σ_conf*tan(φ_fric)) * R(v)     // enter slow-recovering branch
σ_y2   = (c2 + σ_conf*tan(φ_fric)) * R(v)     // enter permanent branch
σ_y*   = flowing ? 0.87*σ_y : σ_y             // static/dynamic hysteresis (PNAS 2020)

d_e   += (σ - σ_y1)⁻ / E0                     // instantaneous, springs back <50 ms
d_v   += Perzyna(σ - σ_y1) * dt / η           // returns with τ_rec
d_p   += Perzyna(σ - σ_y2) * dt / η           // never returns
d_v   *= exp(-dt / τ_rec)                     // THE SLOW RISE
```

**The τ conversion, non-negotiable:** τ_relax = τ_recovery / (1 + E₀/E∞). With E₀/E∞ = 25, a 4 s visible rise needs τ_relax = **0.16 s**. Typing 4.0 into the solver yields ~100 s. This gets a unit test on day one (§9 M0).

### Volume: the transport pass

After plasticity, run a mass-conserving lateral transport over `S`: material removed from an indented texel is deposited into a rim, weighted by `κ_v`.

- `κ_v = 1.0` → perfectly conserved: butter smears, ridges pile up.
- `κ_v ≈ 0.4` → kinetic sand: some volume is genuinely lost to compaction (φ_pack rises locally, texel darkens and stiffens — the sand literally gets denser and stickier where you worked it, matching the 4.5%→9.7% pendular→funicular saturation result).
- `κ_v ≈ 0.05` → foam: air is expelled, essentially no rim.

This is how compressibility is expressed without a volumetric solver. The lattice mirrors it: its volume constraint target shrinks toward φ_pack_max instead of being enforced, which is the compressible-XPBD answer to the materials report's "do not use PBD" objection. That objection conflated *position-based* with *incompressible*; the property actually needed is a non-enforced volume constraint, which XPBD provides.

### Presets

| Parameter | **Butter squishy (v1 ship)** | Kinetic sand | Butter (20 °C) | Rubber (negative control) |
|---|---|---|---|---|
| τ_rec (s) | **4.0** | ∞ | ∞ | 0.05 |
| τ_relax (s), derived | **0.16** | — | — | 0.05 |
| E₀ / E∞ (kPa) | 76 / 3.05 | 400 / 400 | 200 / 200 | 60 / 60 |
| c1 static (Pa) | 700 | 300 | 600 | ∞ |
| c2 static (Pa) | 40 000 (never) | 300 | 800 | ∞ |
| dynamic/static | 0.87 | 0.87 | 0.95 | — |
| φ_fric (deg) | 8 | **27.7** | **0** | 0 |
| v_c (m/s) | 0.004 | **0.001** | — | — |
| k_rate | 3 | **10** | 1.5 | 1 |
| κ_v | **0.05** | 0.40 | 1.00 | 1.00 |
| φ_pack range | 0.05→0.20 | **0.37→0.63** | fixed | fixed |
| η (Pa·s) | 300 | 120 | 900 | — |

Three knobs are exposed to design; everything else derives: **τ_rec** (∞ = sand, 4 s = squishy, 0 = rubber), **φ_fric** (0° = putty, 28° = grainy shear bands), **κ_v** (volume loss).

---

## 3. The coating system

Separate shell system. Never MPM particles in the core's grid — a 1 GPa shell over a 3 kPa core is a 1:300 000 stiffness ratio that breaks any monolithic solver and overflows fixed-point atomics.

**Representation:** the shell shares the 512² UV domain with `S` and adds `thickness t`, `damage D ∈ [0,1]`, and `bond b ∈ [0,1]`. A 256×256 crack lattice carries a bit-per-edge cut graph. Crack propagation is a stress-thresholded flood on the crack lattice, driven by the underlying core's surface strain from `S`. When a connected component's remaining bond integral falls below threshold, it detaches: CPU marches the component boundary, extrudes by `t`, and spawns a small rigid flake (≤200 tris, ≤64 live).

**The ten parameters:**

1. `eps_fail` — critical surface strain for craze initiation
2. `weibull_m` — scatter of local failure strain (low = ragged, high = uniform simultaneous crazing)
3. `branch_p` — crack branching probability per lattice step → craze density
4. `tortuosity` — deviation angle per step → straight snap vs meandering craze
5. `flake_area_mm2` — target detached-flake area (emergent, but seeded by branch_p × tortuosity)
6. `adhesion` — bond strength to core, 0–1; when does a cracked plate actually let go
7. `ductility` — plastic strain absorbed before fracture (0 = glass, 1 = smears, never cracks)
8. `thickness_mm`
9. Appearance block: `basecolor, roughness, IOR, absorption(σ_t), sss_radius_mm, sheen`
10. Acoustic block: `f0_Hz, Q, n_modes, noise_ratio, crackle_lambda`

| | **Hard wax** | **Soft wax** | **Nail polish** | **Chocolate** | **Sugar glass** |
|---|---|---|---|---|---|
| eps_fail | 0.008 | 0.20 | 0.015 | 0.005 | 0.002 |
| weibull_m | 6 | 3 | 12 | 9 | 20 |
| branch_p | 0.25 | 0.05 | 0.55 | 0.10 | 0.75 |
| tortuosity | 0.35 | 0.60 | 0.20 | 0.15 | 0.10 |
| flake area (mm²) | 40–150 | n/a | 5–25 | 200–900 | 3–40 |
| adhesion | 0.35 | 0.85 | 0.70 | 0.25 | 0.15 |
| ductility | 0.05 | 0.80 | 0.15 | 0.02 | 0.00 |
| thickness (mm) | 1.2 | 2.0 | 0.04 | 2.0 | 1.5 |
| basecolor | warm white .90 | cream .85 | saturated, opaque | dark brown .12 | clear, tint .02 |
| roughness | 0.35 | 0.55 | **0.04** | 0.18 | 0.06 |
| IOR | 1.44 | 1.44 | 1.52 | 1.50 | 1.52 |
| absorption σ_t (1/mm) | 1.5 | 1.0 | opaque | 12 | **0.15** |
| sss radius (mm) | 1.8 | 3.0 | 0 | 0.4 | **6.0** |
| f0 (Hz) | 1200 | 400 | 3500 | 800 | 5000 |
| Q | 30 | 6 | 20 | 45 | 60 |
| n_modes | 12 | 5 | 8 | 16 | 24 |
| noise_ratio | 0.45 | 0.85 | 0.60 | 0.25 | 0.35 |
| crackle λ (events/s per unit strain rate) | 900 | 60 | 2400 | 250 | 5000 |
| **Reads as** | dry plates snapping off | reluctant peel, no snap | brittle lacquer, glassy tick | one loud SNAP, big slabs | shatter, glitter shower |

Temperature (`T`, chocolate/soft wax only) scales `eps_fail` and `ductility` — deferred to v2 with the freeze loop.

---

## 4. Interaction

**MediaPipe z is used for exactly nothing.** Google calls the output "2.5D"; depth is supervised only by synthetic images and `WorldLandmarkProjectionCalculator` applies only a 2D roll with z passed through untouched. Every control signal below is derived from image-plane x,y (after multiplying y by `height/width`, since z is scaled like x — the aspect-ratio trap).

### Rotation: turntable, not tumble

| State | Behaviour |
|---|---|
| Idle | continuous yaw at 6°/s, camera locked, macro, shallow DOF, hero framing |
| Hand enters frame | turntable decelerates to 0 over ~0.5 s — reads as anticipation of contact before any touch |
| Two-hand twist | angle of the line between the two hand centroids drives yaw at 2.5× gain. ~0.40 m baseline vs 0.08 m palm ⇒ ~10× better angular SNR than any single-hand orientation estimate |
| Release | flick inertia, damping 0.75/s, low-speed dead zone |
| Pitch nudge | two-hand vertical counter-motion, clamped ±35°, spring-back to hero after 2 s idle |
| Flip | two-hand opposed vertical sweep triggers a scripted damped 180° roll about the long axis, so the underside becomes the front face |
| Camera roll | **banned** |

Rotation composes incrementally (`q ← Δq · q`), never absolutely, so release/regrab is a free clutch. This satisfies "inspect from any angle, crack from any side" — every face reaches the front, and the crack fields cover the whole UV domain — while preserving the locked-off macro composition the ASMR format depends on and gliding straight through the ~22% tracking dropout.

### Contact

| Gesture | Detection | Effect | Space |
|---|---|---|---|
| **Poke** | one extended fingertip near silhouette | ray-vs-SDF *closest point* (not a hit test) → contact patch → SRF pressure | screen-space ray, true 3D contact point |
| **Caliper squeeze** (signature) | thumb + index both within ~20 px of the silhouette, opposed | take the screen-space segment between fingertips, intersect the object's screen footprint, apply **symmetric compression along that segment** proportional to aperture *closing* | pure screen-space, zero depth needed |
| **Palm smear** | ≥3 landmarks over the footprint, lateral velocity | wide capsule contact patch + tangential transport in `S` (rim pile-up, striations) | screen-space |
| **Crack** | caliper closing rate above `v_c` while shell strain > eps_fail | seed craze at max-strain texel, propagate | shell system |
| **Bend-snap** | two hands gripping opposite ends, opposed screen rotation | bending moment on lattice → ring crack at mid-span | lattice + shell |

**Press magnitude is never depth.** It is the existing apparent-hand-closure scalar in `src\input\handModel.ts` (wrist↔middle-MCP distance vs a slowly learned rest scale), which is built from the accurate xy axis. The player controls *how much the hand closes*, never *how far it reaches*.

### Four free monocular depth cues

1. Soft contact shadow of the hand skeleton cast onto the object (strongest cue, one shadow pass).
2. Hand overlay occluded by the object via the depth buffer (free).
3. Fingertip reticle projected on the surface, tightening as press rises.
4. Object stays in focus; hand overlay blurs as it moves away — doubles as the macro look.

### Robustness

- Dropout is a first-class state: hold orientation, keep inertia, fade confidence over 220 ms, require 4 consecutive misses to drop a grab.
- Roll is frozen while press is high (fists are rotationally ambiguous).
- Reuse `src\input\oneEuro.ts`; filter axis and angle separately, never raw quaternion components.
- Never require two hands for a core action: poke, caliper and crack are all one-handed. Two hands only ever *adds* (twist, flip, bend-snap).
- Interaction ring is drawn in the **lower half** of the frame with an on-screen framing guide, because a laptop lid webcam crops out desk-height hands.

### Mouse fallback (deliberately lesser)

Mouse gets: single-point poke, turntable drag, crack-on-click. Mouse does **not** get: multi-fingertip simultaneous contact, palm smear, caliper squeeze, two-hand twist. If the mouse could do everything, playtesters would prefer it and the premise would be refuted by our own build.

---

## 5. Rendering

**Stack:** three.js r185 `WebGLRenderer` (WebGL2). Electron 43.x wrapper with `app.commandLine.appendSwitch('force_high_performance_gpu')` and an on-screen adapter readout — Chrome silently defaults to integrated graphics on laptops. WebGPU is a v2 flag only, because MediaPipe's GPU delegate is WebGL and mixing renderers means two non-interoperating GPU contexts with double camera uploads.

**Surface extraction: none.** Fixed-topology mesh, displaced in the vertex shader by `S`, normals from the displacement derivative (screen-space `dFdx`-free: analytic from the texture, 4 taps). No marching cubes, no popping, no per-frame remesh. Detached flakes are the only dynamic geometry, built on CPU at ≤~8/s.

**Shading:**

| Layer | Model |
|---|---|
| Foam core | Burley diffuse + screen-space SSS, radius ~1 mm, roughness 0.75. Intact faces use the integral-skin normal map; torn faces switch to an open-cell map with fuzzy struts via a per-texel `torn` mask |
| Kinetic sand | GGX with a high-density micro-normal map (0.19 mm features) + energy-conserving multi-scatter; darkened, saturated albedo; roughness modulated by φ_pack so worked areas go wetter and glossier. Fingerprint ridges written into the normal map by the contact patch |
| Butter | satin GGX (roughness 0.30) + short SSS (0.4 mm), anisotropic drag striations along transport direction |
| Coating shell | layered dielectric over the core: coat lobe with per-material IOR/roughness, absorption-tinted transmission through `thickness_mm`, thickness-driven translucency. Sugar glass gets a cheap two-bounce refraction; chocolate gets high absorption + specular sheen |
| Crack lines | crack SDF texture → darkened V-groove with fake AO, width from `t`; freshly exposed faces are matte and unpolished (the tell that reads as "real break") |

**Post:** ACES tonemap → shallow DOF (hexagonal bokeh, focus locked to object) → subtle bloom on specular highlights → fine grain → vignette. A **reduced-flash** option caps crack-event luminance spikes and particle burst count.

---

## 6. Audio

Audio is the product. It runs entirely in an `AudioWorklet` so a sim hitch cannot glitch a crackle, extending `src\audio\engine.ts`. Measure `baseLatency + outputLatency` on the shipped Electron build; target visual-to-audio offset <30 ms, and offer an exclusive-mode output option on Steam.

**Three generators, all driven by the same coating/core parameters:**

1. **Craze crackle** — a Poisson impulse train, rate `λ = crackle_lambda × d(damage)/dt`. Each event is a 1–3 ms filtered click, centre frequency sampled around `f0` with ±1 octave scatter, amplitude ∝ released strain energy of that lattice edge. Hard wax ticks; sugar glass hisses like ice.
2. **Fracture modal ring** — on a component detaching, excite `n_modes` resonators. Plate scaling: `f_i ≈ f0 · sqrt(A_ref/A_flake) · μ_i`, decay `τ_i = Q/(π f_i)`. Chocolate's high Q and low mode count give the single tonal SNAP; soft wax's Q=6 gives a dull thud with no ring.
3. **Core squish** — granular synthesis whose grain rate ∝ plastic strain rate in `S` and whose grain filter tracks `φ_pack`. This is where the **1 mm/s rate crossover is audible**: below `v_c` the grains are sparse, low-passed and wet; above it the rate jumps 10× and the spectrum brightens. Foam adds a slow filtered-noise creak and a near-silent 1/f bed for the 4 s rise.

Impact/flake-landing sounds reuse generator 2 at low energy. Every parameter is per-material, so distinctiveness is structural rather than a sample bank — but the shipped `f0/Q` values are design starting points to be replaced by measured recordings of real wax and real chocolate.

---

## 7. Frame budget

Mid-range laptop, Intel Iris Xe / GTX 1650 class, 1280×720 render, 60 Hz. Hand tracking runs at 30 Hz in a worker (amortised below). "Wall" is the contribution to the 16.7 ms critical path after CPU/GPU overlap.

| Stage | CPU main (ms) | GPU (ms) | Audio thread (ms) | Wall (ms) |
|---|---|---|---|---|
| MediaPipe inference (worker, 30 Hz, WebGL delegate) | 0.35 | 2.40 | — | 2.40 |
| Filtering, gesture FSM, caliper/ray/SDF closest point | 0.30 | — | — | 0.30 |
| Lattice XPBD (612 nodes, 4×6) | 0.40 | — | — | 0.40 |
| SRF update (512², yield + relax + transport, 2 passes) | 0.05 | 1.30 | — | 1.30 |
| Shell fracture (256² crack lattice + amortised CC labelling) | 0.45 | 0.60 | — | 0.85 |
| Flake spawn + rigid bodies (≤64) | 0.20 | — | — | 0.20 |
| Mesh displacement + normals (40k verts) | — | 0.90 | — | 0.90 |
| Shadow pass (hand skeleton) | 0.10 | 0.70 | — | 0.70 |
| Main shading pass (layered coat + SSS) | 0.55 | 4.10 | — | 4.10 |
| Post (DOF, bloom, tonemap, grain) | 0.05 | 2.10 | — | 2.10 |
| Hand overlay + UI | 0.15 | 0.35 | — | 0.35 |
| Audio synthesis (worklet, off critical path) | — | — | 1.10 | 0.00 |
| Present / driver | 0.10 | 0.30 | — | 0.40 |
| **Total** | **2.70** | **12.75** | **1.10** | **16.00** |

Headroom 0.7 ms. GPU is the binding constraint; the first thing to cut under pressure is DOF quality, then shadow resolution, then SRF to 384². Dynamic resolution scaling on the post chain is the automatic escape valve. On failure to hold 60, drop to 30 Hz render with the turntable and audio unaffected (both are time-parameterised, not frame-parameterised).

---

## 8. Cut list

| Cut | Why |
|---|---|
| Volumetric MPM (any flavour) | 445 substeps/frame at the recommended 2 mm grid = 3.9e9 particle-steps/s; best published real-time GPU MPM is ~1e8 on **four Tesla V100s**. Not a tuning gap |
| PB-MPM port | Only the stability property is verified; the reference is strictly 2D (`vec2f`/`mat2x2f`), unmaintained since 2024-10-17, and its shared-memory tiling needs 20 480 B in 3D against WebGPU's guaranteed 16 384 B. Original research, not a dependency |
| 4 of 6 coatings | Ship **hard wax** + **chocolate** — maximally different flake size, sound, and colour. The other four are data rows, not code |
| Freeze / thermal loop | Physically correct and cheap, but it multiplies the coating state space before the base loop is proven |
| Free hand-tracked tumbling | Fights locked-off macro framing, demands proprioceptive effort, invalidates the key light, and stutters on the 22% dropout. Turntable + twist + flip reaches every face |
| Any camera motion | Camera movement is the only real motion-sickness vector here, and this audience is down-regulating |
| Tearing the core apart / crumbling | Needs topology change; that is the v2 MPM mode |
| Kinetic sand and butter as player-facing modes | Ship as debug presets; they validate the model without adding UI |
| WebGPU as the only path | MediaPipe is WebGL; two contexts, double uploads, unprofilable contention |
| Steam Deck | No webcam; Chrome's Linux WebGPU is Intel Gen12+ only |
| Marching cubes / dynamic remesh | Fixed topology removes an entire class of cost and popping |

---

## 9. Build order

Riskiest assumption first. Every milestone is demoable.

- **M0 — Feel oracle, on the *existing 2D* prototype (3 days).** Add the rate crossover, static/dynamic yield hysteresis, and the three-branch element to `src\sim\butter.ts`. Ship the recovery unit test: press, release, assert 90% shape recovery between 3.0 and 5.0 s. *Kills or confirms the whole material model before any 3D code exists.*
- **M0b — Environment truth (parallel, 2 days).** Record tracking rate and dropout at 30/80/300 lux with a laptop lid camera and hands at desk height. Decide the framing guide and exposure lock. *This can force UX changes that invalidate later work.*
- **M1 — 3D shell, no physics (1 week).** three.js scene, locked macro camera, turntable, hero lighting, layered coat shader, DOF. Demo: a beautiful stick rotating.
- **M2 — SRF indentation (1.5 weeks).** Poke via ray-vs-SDF closest point, per-texel SRF, slow rise, fingerprint normals. Demo: press it, it dents, it comes back over 4 s.
- **M3 — Caliper squeeze + lattice (1 week).** Two-finger aperture compression, coarse lattice, compressible volume response, palm smear. Demo: squeeze it flat, watch it inflate.
- **M4 — Shell fracture (2 weeks).** Crack lattice, craze propagation, flake detachment, hard wax preset. Demo: the crack.
- **M5 — Audio (1 week).** Worklet, three generators, latency measurement. Demo: it sounds right with eyes closed.
- **M6 — Chocolate + two-hand twist/flip/bend-snap (1 week).** Demo: material contrast, full-object access.
- **M7 — Electron/Steam hardening (1 week).** Forced high-performance GPU, adapter diagnostics, mouse fallback, reduced-flash, gamepad rumble haptic crack channel, dynamic res scaling.

Reused as-is: `src\input\oneEuro.ts`, `handModel.ts`, `handWorker.ts`, `camera.ts`, `mouseInput.ts`, `src\audio\engine.ts`. Rewritten: all of `src\sim\` and `src\render\`. Note `handWorker.ts` currently maps only `result.landmarks`; plumb `worldLandmarks` through for scale-invariant curl/pinch metrics only — never for control.

---

## 10. Open risks, ranked

| # | Risk | Cheapest experiment that settles it |
|---|---|---|
| R1 | **The surface-field reduction doesn't feel like a squishy** — a dent that doesn't affect global silhouette may read as a decal | M0: implement it in the existing 2D prototype and A/B against the current XPBD lattice with 5 people. 3 days, no 3D code |
| R2 | **Tracking dies in ASMR lighting / laptop-lid framing** — long exposure at 15 fps, hands cropped below frame | M0b: measure dropout at 30/80/300 lux on a lid camera. 2 days. May force a framing ring and exposure lock |
| R3 | **The turntable reads as passive** — players want to grab and tumble | Build turntable and free-tumble side by side in M1 and watch which one testers stop using. 1 day extra |
| R4 | **Audio latency breaks causality** — >30 ms offset destroys the crack | Measure `baseLatency + outputLatency` in a 20-line Electron probe today. 2 hours |
| R5 | **Mouse fallback beats hand tracking** — refutes the premise | At M3, run the caliper squeeze against the mouse poke with 5 testers. If mouse wins, the exclusive verbs are wrong, not the tracking |
| R6 | **Coating numbers are unverified** (all §1 coating mechanical values, and butter's Pa figures) | Buy a butter squishy, wax and chocolate; film the cracks at 240 fps; fit `eps_fail`, `branch_p`, `flake_area` from footage. One afternoon, and it also produces the audio recordings |
| R7 | **Fixed 40k-tri topology can't express a deep squeeze silhouette** | At M3, render the caliper squeeze at 40k vs 160k tris and diff the silhouettes |
| R8 | **GPU budget wrong on Iris Xe** — 12.75 ms GPU is estimated, not measured | Ship a synthetic load test at M1 that runs the full post chain and shading over a dummy mesh. 1 day, before physics exists |
| R9 | **MediaPipe WebGL + three.js WebGL contention** unprofilable from JS | Measure combined frame time at M1 with tracking on/off. Free |
| R10 | **PB-MPM v2 path may not exist** — its 3D perf is unpublished and the reference is 2D | Deferred; do not spend on it until v1 ships |
| R11 | **Fatigue is under-modelled** — Consumed Endurance's sub-15%-of-max "lasts forever" assumption is documented wrong (NICER, TOG 43(4):102) | 10-minute unstructured play sessions at M3 with a Borg CR10 rating |
| R12 | **Accessibility gaps** — photosensitivity, deaf/HoH players, one-handed players | Reduced-flash option, rumble crack channel, and full mouse completability are in M7 scope; test with a one-handed play-through |

### Consolidated unverified

The materials researcher's kinetic-sand cohesion (4.7 kPa is a confined shear-box intercept — implies a 0.87 m free-standing column, obviously wrong; use 0.3–1.5 kPa unconfined); the 1 mm/s crossover (PDMS grade unpublished, range 0.5–5 mm/s); the Prony series (measured on conventional 65 kg/m³ seat foam, not memory foam — treat as shape template); all butter Pa figures; all §1 coating mechanical values; the integral-skin claim for moulded squishies; PB-MPM's 3D performance; WebView2/Tauri WebGPU-by-default status; Windows WASAPI output latency; and the assumption that ASMR's locked-off framing preference transfers to an interactive toy (R3 tests it). The ~22% MediaPipe dropout figure comes from a clinical study with physical objects occluding the hand — it is an upper bound here, not a prediction.