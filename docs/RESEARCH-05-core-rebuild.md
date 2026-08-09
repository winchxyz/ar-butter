# Core Rebuild Plan — ar-butter

**Everything marked MEASURED in this document I measured today, on this machine, against this codebase.** Node v24 / V8 (same engine as Chrome), 400-frame runs, median and p95 after a 100-frame warm-up discard. Temporary benchmark files were deleted after running. Everything marked ESTIMATE is an estimate and is labelled as such.

The shell system stays. `shell.ts`, `shellSim.ts`'s binding and bond-graph machinery, `debris.ts` — all kept. The core is replaced.

---

## 0. Three corrections to the brief, before anything else

These change what the plan has to do, so they go first.

**(a) There are three pins, not one.** Every research report said "delete `recentre()` and the object is free". That is wrong, and I measured it:

| configuration | centroid Y after 1 s under 1 g |
|---|---|
| `recentre()` active, equilibrium on | **0.00 mm** |
| `recentre()` active, equilibrium off | **0.00 mm** |
| `recentre()` removed, equilibrium **on** (shipping material) | −344.6 mm |
| `recentre()` removed, equilibrium **off** | −637.3 mm |
| true free fall | −4905 mm |

And the decisive one — teleport the body +40 mm, release, no gravity, `recentre()` already removed:

| material | t=0 | 0.5 s | 1 s | 3 s | 5 s |
|---|---|---|---|---|---|
| BUTTER_SQUISHY (equilibrium **on**) | 40 mm | 18.67 | 7.45 | 0.19 | **0.00** |
| KINETIC_SAND (equilibrium **off**) | 40 mm | 40.00 | 40.00 | 40.00 | 40.00 |

`solveEquilibrium()` (core.ts:495–515) pulls every node toward `this.rest[i]`, an **absolute lattice-space coordinate**. It is a world-space position-and-orientation spring with τ ≈ 0.6 s, and it is active for the shipping material. Delete `recentre()` alone and the object still walks home. The adversarial critic was right and is now measured rather than asserted.

Note also: that τ ≈ 0.6 s is set by an undocumented compliance `1/(e0/25 · cell.x)`, **not** by the authored `recovery90s = 4.0`. The number in `presets.ts` gates whether the branch runs; it does not set its rate.

**(b) There is a fourth pin nobody named.** `integrate()` applies `damp = exp(−14·h)` to **absolute** velocity. At 4 substeps that is ×0.792 per frame, giving the whole body a terminal velocity of ≈ 0.79 m/s. That is why the free case above falls only 13% of free-fall distance. A rigid body moving through the scene is damped as hard as a wobbling one. **Damping must be split into rigid and deformation components** or nothing you drop will ever look dropped. This is a required part of the rebuild and it appears in no report.

**(c) The premise of complaint 3 is false, and its real cause is elsewhere.** `public/models/butter.glb` exists, is 19,279,664 bytes, and carries three PNG maps. It is reachable only from the dev-only `__butter.loadModel()` hook (main.ts:348). `.captures/model-0-front.jpg` is that fully textured asset — and it still reads as a prototype. Textures are not the gap.

Look at `.captures/frac-3-worked.jpg` instead. The shell does not crack; it **peels off in a sheet**. There is not one visible crack line in any capture in the repo. `updateComponents()` (shellSim.ts:284–288) detaches every non-largest component on the frame it is cut free, so 150 real Voronoi plates produce **area loss, not a crack network**. The project's best-engineered feature has never been visible. That, plus the total absence of shadow, environment and ground contact (verified: `grep` for `shadowMap|castShadow|scene.environment|PMREM|EffectComposer` over `src/` returns nothing), is the "cheap prototype" read — not albedo detail.

---

## 1. The verdict

### Breakable XPBD lattice at **25 × 7 × 7**. Not a chunked rigid core.

**The numbers that decide it:**

1. **Chunks cannot squish, structurally, not by tuning.** A kinematic finger (r = 8 mm) pressed 6 mm into a 90-chunk / 201-fixed-joint assembly moved the surface 0.00 mm at `numSolverIterations=16`, −0.05 at 8, 0.03 at 4, −0.03 at 2. The only setting that moved it (iters=1, 13 mm) left 3.10 mm permanent set and 81.8% joint strain — collapse, not squish. The cause is verified in the installed bindings: **Rapier 0.20 exposes no joint compliance of any kind.** `IntegrationParameters` has `contact_erp` and `contact_natural_frequency` and nothing joint-side; `JointData.fixed()` takes anchors and frames only; the WASM export table has 8 `rawimpulsejointset_*` symbols and none is impulse- or force-related. Rust has `pub impulses: SpatialVector`; JS does not. Treat the gap as permanent.

2. **The stronger argument, which the perf reports missed: a rigid chunk carries no strain state.** `relax()` (core.ts:558–592) already implements Müller-2005 plastic rest-length flow in 1D, and slow-rise recovery is expressed as strain relaxation. On chunks, both are unrepresentable except by animating joint rest frames — i.e. scripting, which is exactly the failure mode of the previous two rounds.

3. **Cost. MEASURED, this codebase, today:**

| lattice | nodes | edges | step med | step p95 | union-find |
|---|---|---|---|---|---|
| 17×5×5 (today) | 425 | 3,279 | **0.289 ms** | 0.371 | 0.025 ms |
| 21×7×7 | 1,029 | 8,547 | 0.783 | 1.045 | 0.037 |
| **25×7×7 (chosen)** | **1,225** | **10,235** | **0.941** | **1.490** | **0.084** |
| 33×9×9 | 2,673 | 23,295 | 2.232 | 4.244 | 0.100 |
| 41×9×9 | 3,321 | 29,071 | 2.687 | 4.007 | 0.113 |

The 90-chunk Rapier core measured 0.783 ms. XPBD at more than double the node count is comparable, and it deforms.

**Why 25×7×7 and not 17×5×5:** a 5-node cross-section is 4 cells across a 30.4 mm minor axis. A tear plane would be one cell wide and read as a seam, not a tear. 7 gives 6 cells ≈ 5 mm each, so the tear front can wander ±1 cell and still look organic. 33×9×9 is affordable at median and blows p95.

**One correction to the record, because it will otherwise be used to justify the wrong thing.** Report A's "XPBD produces a 4.59 mm dent vs chunks' 0.03 mm" is not a material response. `.captures/core-probe.json` shows `maxDispMm` = 1.999 at a 2 mm press, 4.997 at 5 mm, 7.113 at 7 mm — always at node `[8,2,4]`, the node directly under the sphere. The dent metric equals the penetration you commanded. It measures the contact projection, not compliance. The lattice wins on the chunk measurement and on the strain-state argument, not on that number.

**Add a real compliance metric in the same commit as M1:** apply a known force to a face and report displacement, or press with a *force-controlled* rather than displacement-controlled sphere. `core.test.ts:65` currently gates on the tautology.

Also: `src/sim3d/srf.ts` is dead code. `grep -rln srf src/` returns only `srf.ts` and `srf.test.ts`. Report A's headline risk — "rebuilding on chunks discards the srf.ts Kelvin-chain calibration" — defends a module the app never executes. The conclusion (keep XPBD) is right; that particular reason is not.

---

## 2. Free body

### What replaces `recentre()`

Four things, all required, in this order.

**2.1 Delete `recentre()` (core.ts:320–340).** No replacement. Net translation becomes a real degree of freedom.

**2.2 Replace `solveEquilibrium()` with co-rotated shape matching.** Do **not** delete it — that silently deletes slow-rise recovery, which trend coverage identifies as half of why the toy went viral, and core.ts:479–494 documents that rest-length restoration alone caps shape recovery at 47%.

Per component, once per substep:

```
c_rest = Σ w_i q0_i / Σ w_i      // rest centroid, precomputed
c_cur  = Σ w_i p_i  / Σ w_i
Apq    = Σ w_i (p_i − c_cur)(q0_i − c_rest)^T     // 3×3
R      = polar(Apq)               // Higham iteration, R ← (R + R^-T)/2, ~4 iters
target_i = R (q0_i − c_rest) + c_cur
```

then the existing XPBD projection toward `target_i` with the existing compliance. Free in translation **and** rotation; the recovery force is unchanged in magnitude.

Two fixes to fold in while you are there: express the compliance in terms of `recovery90s` so the authored number actually sets the rate (`τ = recovery90s / ln 10`, then choose α so the position error decays with that τ), and gate the branch off for `recovery90s = Infinity` exactly as today.

**2.3 Split the damping.** In `integrate()`, replace the single `exp(−14 h)` on absolute velocity with:

```
v_cm  = Σ m_i v_i / Σ m_i
L     = Σ m_i (r_i × v_i);  ω = I^-1 L          // I from current positions
v_rigid_i = v_cm + ω × r_i
v_i = v_rigid_i * exp(−0.30 h)  +  (v_i − v_rigid_i) * exp(−14 h)
```

Deformation stays as dead as it is now (that damping is correct — foam does not ring). Rigid motion is damped only by air, so a drop reads. Cost: one inertia tensor and one inverse per component per substep — negligible at 1,225 nodes.

**2.4 Delete the turntable.** `main.ts:253` sets `scene.turntable.rotation.x = spin` with a 6°/s idle drift, and the lattice lives inside that group. Adding `vel.y -= 9.81h` in lattice space while the group spins gives a gravity direction that rotates with the object — it reads as "the physics is drunk" and is very hard to diagnose from inside the solver. Remove the group; the object's own shape-matched R carries orientation. The idle spin goes with it: it is the most obviously scripted thing in the build, and "you can turn it by picking it up and turning it" is strictly better.

`handContacts.ts:63` inverts `target.matrixWorld` — with the turntable gone that becomes the body's own (R, t).

### Gravity, ground, friction

Gravity: `vel.y -= 9.81 * h` in `integrate()`, world −Y, per substep.

Ground: a half-space at `trayY`, solved with the momentum-safe pattern already proven at core.ts:542–544 (move `prev` by the same delta so `finish()` derives no velocity from the correction — this is the fix for the "2 mm press drives a 7 mm dent" bug and it applies identically here).

Friction: position-level, Macklin 2014 §6.1 — after resolving penetration depth `d`, take the tangential delta perpendicular to the normal; if `|Δ⊥| < μs·d` apply it **in full** (true static friction, zero drift), else clamp to `μk·d`. Velocity-level damping cannot hold a resting object still and the stick will creep across the tray forever. Foam on tray: μs 0.90 / μk 0.80.

### Mass

`invMass` is 1 for all 425 nodes (core.ts:126) and never modified. The lattice has no mass and no notion of the stick's weight, so "F_max = 15·m·g" has no defined meaning today. **Assign per-node mass by cell volume × density in the same commit as the grab**, surface nodes at half / corner nodes at quarter weight.

Derived masses: bounding volume 0.115 × 0.0368 × 0.0304 = 1.286×10⁻⁴ m³, superellipse fill ≈ 85% → 1.09×10⁻⁴ m³. Foam at 65 kg/m³ (the density in `presets.ts`'s own comment) → **≈ 7 g**. Wax shell: ≈ 0.0121 m² × 1.2 mm × 900 kg/m³ → **≈ 13 g**. Total ≈ **20 g**, and the shell is two thirds of it — so cracking the shell off genuinely makes the object lighter, which is free characterisation.

The uncertainty in that 20 g is not load-bearing, and this matters: **free fall is mass-independent, and the grip only cares about F_max/(m·g).** Express the grip ceiling as a multiple of weight and mass error cancels — the same dimensionless-parameter discipline `presets.ts` already documents.

### Restaging the shot — do this before writing gravity, not after

Computed from the shipped camera (scene.ts:78–80, `PerspectiveCamera(16°)` at (0, 0.075, 0.33) looking at (0, −0.004, 0)):

- distance 0.3393 m, frame height 2·0.3393·tan 8° = **95.4 mm**, width at 16:9 = 169.6 mm, stick = 67.8% of width.
- tray at y = −halfHeight − 0.013 = **−31.4 mm**; stick underside at −18.4 mm.
- **Drop height 13.0 mm = 51 ms = 3.1 frames at 60 fps.** "Droppable" at this framing is a state change, not an event.

Restage: camera to z = 0.400 m, look at y = −0.030. Frame height becomes 112.5 mm (−86 mm to +26 mm), width 200 mm, stick 57.5% of width — still macro. Tray to y = −0.0734, giving a **55 mm drop = 106 ms = 6.4 frames**, doubled and in frame. That is the honest ceiling at macro framing; the rest of the drop must be sold with audio, a settle bounce and a squash on landing.

### Not leaving the frame

Removing the pins means the object can be flung offscreen. Add a soft viscous boundary — a quadratic restoring acceleration outside ±90 mm in x and above +30 mm in y, zero inside — plus `R` for a fresh stick becomes load-bearing rather than a convenience. Do **not** use a hard wall; it reads as an invisible box.

Expect drift and slow spin the moment the pins go: XPBD Gauss-Seidel is not momentum-conserving and `recentre()` has been absorbing the ordering bias. **Verify angular momentum, not just linear**, and budget a velocity-level conservation pass (project out net linear and angular momentum error each frame — cheap, and it is the honest fix rather than re-adding a pin).

---

## 3. Grab, lift, hold

### The exact constraint

An **XPBD attachment constraint with a clamped Lagrange multiplier**. Not a Rapier joint, not a kinematic body.

On commit:
- Find the `k` lattice nodes nearest the grip point (k = 8–12 at 25×7×7, weights by inverse distance, normalised).
- **Freeze the offset** between the grip target and each node's position at commit. Never teleport the object to the hand — Hand Physics Lab shipped a whole "Grip Update" because raw physics grabbing without this is unreliable.

Each substep, per bound node:

```
C  = |p_i − target_i|
α  = 1 / (m_i ω²) / h²,   ω = 2π·5 Hz          // Box2D mouse-joint default
λ += Δλ;  Δλ = −C / (w_i + α)
λ  = clamp(λ, −F_max_i·h², +F_max_i·h²)         // ← the whole design
apply w_i·Δλ·n
```

plus a damping term at ζ = 0.7.

**F_max is the design.** It sets how heavy the butter feels, when your fingers slip, how much you can lift, and — structurally — the hard upper bound on the energy a teleporting landmark can inject. Start at **F_max = 12·m·g for a whole-hand grip**, scaled by bound-node count (a fingertip pinch on one corner gets ~1/5 of that). Tune this before tuning anything else. Because it is a weight multiple, the 20 g mass estimate does not need to be right.

The soft grip is also the fix for the latency you cannot fix. Direct-touch dragging has a JND of ~11 ms and degrades above ~25 ms; a webcam + MediaPipe pipeline is 50–100 ms end to end. A rigid attachment makes that lag visible as a gap between fingers and butter. A force-limited spring converts exactly the same lag into a heavy, laggy, satisfying mass. This is the single most important perceptual trick in the design.

**Two anchors per hand** (thumb and index), so one hand carries orientation. That is what makes deleting the turntable free.

### Commit conditions — all four required

1. **Aperture**, hysteretic: `d = |THUMB_TIP − INDEX_TIP| / |INDEX_MCP − PINKY_MCP|` from **world** landmarks (scale- and depth-invariant). Close at `d < 0.20`, release at `d > 0.375`. This is Meta's shipped 1.6 cm / 3.0 cm against an ~8 cm MCP span, preserving the 1.9:1 ratio. Ultraleap's shipped equivalent is 0.8 activate / 0.7 release.
2. **Volume**: a 25 mm sphere at the thumb–index midpoint must overlap the body on the frame the pinch closes. Be generous — collider size acts as a perceptual ruler (larger collider → smaller normalised grip aperture, p = 0.012), and haptic-free grasp already takes ~2× as long (0.63 s vs 0.33 s).
3. **Persistence**: closed for 2 consecutive *tracked* frames (~66 ms at 30 Hz).
4. **Anchor frozen** as above.

### Surviving a tracking dropout

**Coast, do not drop, do not extrapolate.**

- On loss: hold the grip, **freeze the target in place** (extrapolating during a tear launches the piece), ramp `F_max` linearly to 0 over **250 ms**.
- If the hand returns inside the window with the pinch still closed: re-acquire the **same** anchor, ramp `F_max` back over 100 ms.
- If it does not return: release with whatever momentum the object has.

This deliberately deviates from Meta's shipped policy (immediate release on tracking loss) — Meta has multiple 60 Hz cameras; a webcam does not, and the two-handed tear puts both hands close together where self-occlusion is worst. The ramp makes loss read as **slipping**, which is legible and in-fiction, rather than as a bug. The 250 ms figure is a judgement call, not a published number.

**Damage is never undone by tracking loss.** Broken core edges, cracked plates and separated pieces stay broken. A lost hand may abort a tear in progress; it may never reverse one already achieved.

### Five-layer anti-explosion stack

1. The grip target is a **position**, never a velocity — the solver derives velocity, so a landmark jump cannot become an impulse.
2. Rate-limit the target to `v_max·dt`, `v_max ≈ 3 m/s`.
3. Outlier gate: if the *unfiltered* hand centroid moves more than 25% of that hand's own palm span in one frame, hold the previous target and mark the frame suspect; two suspect frames releases the grip.
4. Retune One Euro while gripping: `minCutoff` 1.1 → 0.8, `beta` 0.45 → 0.3. A held object wants stability, and the object's own physics lag hides the added latency.
5. `λ_max` is the backstop. Worst case is F_max for one substep.

### The one that will silently ruin a demo

**Track hand identity yourself.** Associate hands frame-to-frame by nearest centroid and identify the two-handed pair by **image-x ordering**, never by MediaPipe's handedness classifier or array order. A handedness flip mid-tear swaps both anchors in one frame and rips the object in the wrong place or ejects it. It is invisible in testing until a hand rotates palm-away.

Also interpolate the grip target between the ~30 Hz tracking samples and the 60–120 Hz physics step, using real dt. Step-holding creates a 30 Hz staircase that XPBD turns into visible buzz.

### The pick proxy has to go

`scene.pickProxy` (scene.ts:117–122) is an **undeformed, unmoved** 40×20 stand-in in turntable space, and both `main.ts:190` and `handContacts.ts:75` raycast against it. Acceptable at ~1 mm error today; wrong the moment the object is free-moving, deeply dented or torn — and the failure mode ("my finger went through it") reads to players as broken tracking, not as a proxy bug. Replace with: transform the ray into the body's shape-matched (R, t), test the analytic superellipse, then refine against the nearest lattice cell. After tearing, one proxy per component.

### The mouse path is first class

`mouseInput.ts` is the accessibility path, the no-webcam path, the low-light path, and probably the majority-of-sessions path. Drag = grip with the same F_max. Shift-drag = second anchor. Right-drag = rotate the held object. Wheel = squeeze aperture. Every gesture needs this equivalent or M1 cannot even be tested.

---

## 4. Tearing

### The failure criterion

Per-edge, **tension only**:

```
ε = (L − L_rest) / L_rest
if ε > εbreak[e]:  begin ductile softening
```

Compression never breaks. The asymmetry is not optional — it is why cohesive material tears but does not crumble when squeezed, and it is taken from MPM snow (critical stretch 0.0075 vs critical compression 0.025, a 3.3× ratio).

`εbreak[e]` is Weibull-sampled from a **fixed PRNG keyed on edge index**, so a given build always tears the same way for a given input trace. Weibull scatter with m ≤ 6 is what makes the tear line wander 1–2 cells instead of being a plane.

**Ductile window, not an instant pop.** Above threshold the edge does not die; its compliance is scaled by `1/(1 − progress)` over 6–10 frames, then it is removed. That short softening window *is* the perceived necking, and it is the difference between "it tore" and "it popped".

**Tip relief.** When an edge dies, multiply its 1-ring neighbours' thresholds by 0.60 for 10 frames. This is the same mechanism `shellSim.ts` already uses (`TIP_RELIEF = 0.55`) and it is what localises failure into a band instead of scattering it into mush. Cap it so it cannot cascade the whole lattice in one frame.

**Cap breaks per frame at 5% of live edges.** The tear should flood over 8–14 frames — unlike the wax crack, which correctly floods in one (paraffin's crack speed is ~100 m/s, 1/20 of a frame; a granular band is load-limited and slow). Anything under ~8 frames of visible resistance reads as a bug, not a tear.

Data structures: `alive: Uint8Array` over edges, skipped in `solveDistance`; `cellAlive: Uint8Array` over volume cells — **a cell whose edges are mostly dead must have its volume constraint disabled**, or the cell resists separation and the two halves stay glued by a constraint nobody is looking at.

Frame-spike gate: skip both plastic flow and edge breaking when `dt > 1/30`. `NEXT.md` already warns that an unguarded alt-tab permanently crushes the object; tears are the second irreversible state and they interact — a frame spike during a grab can yield *and* tear in the same step.

### How components separate

Union-find over live edges. **MEASURED: 0.084 ms per full pass at 25×7×7.** Run it only on frames where an edge died — amortised to ≈ 0.01 ms.

Each component gets:
- its own rest subset and its own shape-matching (R, t) — this is why shape matching must be per-component from the start, not retrofitted;
- its own centre-of-mass velocity, inherited at the split;
- its own pick proxy.

Components below **12 nodes** dissolve into Rapier debris. Below that, trilinear skinning weights degenerate and bound shell plates fly to the origin.

### How torn faces are rendered — cut-surface cache, not chunks

Do **not** pre-fracture the core volume into rigid bodies. Instead:

**At load**, precompute a cut cache: every internal cell face of the lattice (at 25×7×7 that is 24·7·7 + 25·6·7 + 25·7·6 = 3,826 faces) as a quad polygon in rest space, with its 4 corners trilinearly bound and its two adjacent cell ids recorded. Cost: one array, built once, ~0.1 MB.

**On a split**, the cut surface is exactly the set of cached faces whose two cells are now in different components. A full cross-section of the stick is 6×6 = 36 quads. Build one `BufferGeometry` per new cut, skinned trilinearly to the same lattice every frame like the core mesh already is, with:

- **its own material** — the fresh-interior material, which must be visibly a different substance from the exterior. Roughness 0.85 vs the exterior's ~0.50, albedo +12–18%, no clearcoat, no sheen, open-cell pore normal detail. A fresh face is broken structure and exposed cell walls: matte, lighter, grainier, desaturated. A flat-shaded plastic cut face at the moment of maximum attention would undercut everything else in this document.
- **20–60 shed particles** from the new faces on the split frame.
- **the reveal in the same frame as the separation**, never a frame later.

This reuses the Voronoi/skinning machinery already written and never pays the rigid-chunk stiffness penalty.

### The satisfaction beat, in order

Build-up 150–400 ms of visible resisting strain, force rising faster than displacement in the last third → micro-crackle ramp from ~80% of the way to failure, with event **size** growing exponentially (acoustic-emission data: energy grows, rate does not) → yield frame where >30% of the band goes at once and force drops to near zero → release: 40–80 ms hit-stop (timescale to 0.15, eased back over 120 ms), a 2–4 px camera kick along the tear normal, the loudest audio event of the interaction → reveal.

---

## 5. Kinetic-sand feel

### First, an honest framing that the user needs to sign off on

The reference object is slow-rise PU foam: 100–400 kPa tensile strength, 80–200% elongation at break. **It cannot be torn by hand.** And the viral loop, per the trend coverage, is slow-rise recovery *plus* wax cracking — "a beginning, peak and resolution, a mini narrative in about four seconds" — not tearing.

So ship two materials on one solver and make it an explicit choice:

**BUTTER_SQUISHY (default, 1:1 with the reference):** shape matching **on**, ε_yield 0.60 (nothing yields in normal play), ε_break 1.2 with Weibull m = 12 — effectively untearable by hand. The **wax** shatters into real pieces; the **foam** survives and rises back. This is the honest 1:1 build.

**COLD BUTTER / KINETIC SAND (the tearable mode):** shape matching **off** (`recovery90s = Infinity` already early-returns), and the parameters below. This is a legitimate stylised choice, but it *deletes the slow rise*, and that trade should be made in writing.

### Parameters — tearable mode

| parameter | value | why |
|---|---|---|
| edge compliance α | 4×10⁻⁶ – 1×10⁻⁵ m/N (E ≈ 100–250 kPa) | stiffer and drier than the foam |
| ε_yield tension | **0.008** | from MPM snow critical stretch |
| ε_yield compression | **0.025** | 3.3× asymmetry — tears but does not crumble |
| plastic rate κ·dt | **1.0** | instant set, zero recovery |
| ε_break | **0.35** mean, Weibull **m = 5** | broad scatter → wandering tear line, failures spread over 8–14 frames |
| restitution | 0 | |
| friction | μs 0.70 / μk 0.55 | ≈ 35° friction angle, matches Klar et al. sand |
| volume constraint | **stiff**, ν_eff 0.45–0.49 | sand shears, it does not compact |
| adhesion to finger | 0 | cohesion ≫ adhesion is the mechanical signature of kinetic sand |
| rate stiffening | ×(1 + (v/v\*)^0.4), capped at **2.5** | v\* = 1.5 mm/s, input velocity filtered over 80 ms |
| static/dynamic yield ratio | **0.87** | `dynamicYieldRatio` already exists in presets and is currently unconsumed |

### Yield, hysteresis, no recovery

The plastic flow **already exists** — `relax()` (core.ts:558–592) computes per-edge strain, moves `restLen` toward current length at `flowRate` above `yieldStatic/e0`, clamped to [0.5, 1.5]×`restLen0`, with a recovery branch below `yieldPermanent/e0`. Report B presents this as "THE ONE-LINE FIX FOR RUBBER" and as new work. **It is shipped.** The reason it does not read is that `solveEquilibrium` overrides it at the position level — the rest lengths change and then the position spring drags the nodes back anyway. A team that writes it again will find it changes nothing and conclude the model is wrong.

So: the fix for rubber is **§2.2**, not `relax()`.

Hysteresis: consume `dynamicYieldRatio`. Track a per-edge `flowing` flag; the threshold to *start* flowing is `yieldStatic`, the threshold to *keep* flowing is `yieldStatic · 0.87`. That discontinuity is Coussot's viscosity bifurcation and it is what makes a finger press feel like a sudden give rather than a spring.

### What stops it feeling like rubber

The acceptance test, and it is one frame to check: pull two grips apart until it necks, then release mid-stretch. **The halves must not move toward each other by a single pixel.** If they do, there is still a spring somewhere. Also assert in code that after a yield event no node's target references `this.rest[i]` in world space.

### What stops it feeling like mush

Instant plastic set plus breakable edges is a positive feedback loop — yielding softens a region, which concentrates strain there, which yields more. Five guards, all needed:

1. Per-edge plastic clamp `restLen ∈ [0.5, 1.5]·restLen0` — already in `relax()`.
2. Breaks-per-frame cap at 5% of live edges.
3. Tip relief, so failures cluster into a band rather than spreading evenly.
4. Hysteresis, so it stops abruptly rather than creeping.
5. **A session-level plastic budget**: track `Σ|restLen − restLen0| / Σ restLen0`; past ~0.18, stop yielding and allow only breaking. Without this the toy degrades into a formless blob within a couple of minutes and there is no way back except `R`.

---

## 6. Shell coupling

### What does not change

`shellSim.ts` binds three points per plate (centre, alongU, alongV) trilinearly and reconstructs a rigid frame each step. **That works unchanged over a torn lattice, because trilinear sampling is local.** Do not touch it.

### What must change — the architectural blocker

`updateComponents()` (shellSim.ts:260–289) keeps the **largest** component and detaches everything else on the frame it is cut free. Tear the core in two and you get one shelled half plus a shower of loose plates. Tearing the stick into two shelled halves is not expressible in the current topology model. This is the item no report named, and discovering it after core tearing works is the expensive ordering.

**Fix: components become first class.**

- Add `shardComponent: Int32Array` (plate → core component id).
- At bind time, store each plate's 8 supporting lattice node indices.
- Each frame, a plate is **attached** iff all 8 support nodes are in one core component. Its frame comes from that component's lattice, as today.
- If the supports straddle a break, the plate is **on the tear line** → detach it and make it debris (it is a plate on a torn face; it should come away).
- "Largest component wins" is deleted. Every core component keeps its own plates.

### The single biggest look fix, and it lives here

**Make "cracked but attached" a real state.** Today `shardState` is INTACT | FALLING, and FALLING is assigned the instant a component is cut free. That is why every capture in `.captures/` shows peeling sheets and **zero crack lines**.

Add `SHARD_CRACKED`: unbonded from its neighbours, still trilinearly bound to the core, still riding the lattice, with a real geometric gap opening between it and its neighbours as the core deforms beneath. Promote CRACKED → FALLING only on a separate trigger:

- accumulated inter-plate gap exceeds ~1.5 mm, **or**
- the plate's outward normal has turned downward and the core beneath it is gone, **or**
- a grab pulls the piece.

Zero cost, and it makes the project's best-engineered feature visible for the first time. This is item 1 on the look list in §7.

### Seeding the wax crack from the core tear

Do not build a second fracture model. Precompute, at load, a map from each core edge → the shell bonds whose two plates' support nodes straddle it. When a core edge dies, multiply those bonds' thresholds by 0.40. One lookup. It stops the wax and the core tearing in unrelated places, which would read as two independent bugs.

### Debris fixes, required before tearing ships

1. **`world.integrationParameters.normalizedAllowedLinearError = 0.0002`** in `Debris.init()` (and `normalizedPredictionDistance = 0.0004`). The default is 0.001 m, **larger than the 0.9 mm plate thickness**: at the default, 64 plates never all sleep across 900 frames and one sinks through the tray; at 2×10⁻⁴ they are all asleep by frame 54 with none sunk. `debris.ts`'s entire cost model depends on bodies sleeping, and at the default they never do. Do not go below 1×10⁻⁴ — it breaks again.
2. **`lengthUnit` stays at 1.0** and the comment in `debris.ts` gets corrected. It is a unit-conversion factor ("how many of your units equal 1 metre"), not a size knob. The project is in SI metres. The thin-plate instability that comment describes is the penetration tolerance above, not `lengthUnit`.
3. **Raise `MAX_AWAKE` 32 → 64 and the force-retire from 64 → 192.** `debris.ts:145` removes any awake body once `bodies.size > MAX_AWAKE*2`, **wherever it happens to be** — a tear that sheds many plates at once will visibly stop them dead in mid-air. Today this never fires because cracking sheds few pieces.
4. **Set collision groups on everything.** Measured (Report A): stopping self-collision took 90 chunks + 201 joints from 2.099 ms to 0.470 ms (4.5×) and cohesion drift from 5.7% to 0.1%. `setContactsEnabled(false)` alone gave only 2.099 → 1.977. Plates should not test against each other unless you actually want plate-on-plate piling; core pieces should never test against plates still attached to them. Without groups, scaling is ~O(n²) from contact-pair explosion; with them it is linear.
5. **Sanitise every convex hull** — minimum thickness, centroid-to-origin check, handle `ColliderDesc.convexHull` returning null. Degenerate or off-centre hulls diverge by metres from a stable rest state, and Voronoi cells clipped against the stick surface produce slivers.

---

## 7. The look

### Correcting the premise

The project has three texture maps (`butter.glb`, verified 19,279,664 bytes, three PNGs, 166,419 verts), and `.captures/model-0-front.jpg` — the fully textured version — still reads as a prototype. **Textures are not the gap.** Buying assets before fixing shadow, environment and ground contact repeats the mistake of adding detail into a tonal range that cannot show it. The garbled "OALTED" typography Report D attributed to a procedural placeholder is that GLB's diffuse texture — the one item flagged as needing an asset already has one, and it is wrong.

### Ranked, with expected impact

| # | fix | cost | expected impact |
|---|---|---|---|
| 1 | **`SHARD_CRACKED`** (§6) — make crack lines exist at all | 0 ms, ~40 lines | **largest single item.** Zero visible fissures in any capture today |
| 2 | **Ground contact**: stock three.js contact-shadow pass + `shadowMap` on the key light (`normalBias ≈ 0.0006` at 0.115 m scale, `bias` small and negative) | ~0.25 ms | huge — measured **1 level of darkening out of 255** under the object today. It floats |
| 3 | **IBL**: `RoomEnvironment` + `PMREMGenerator`, then a custom 8-box env (large emissive plane above-front as the ring light, warm wall behind camera, cool ceiling bounce, desk below) | **0 ms/frame**, ~15 lines | huge. Every roughness procedural in `shellRenderer.ts` is currently invisible — measured high-pass detail **0.05 levels** — because there is nothing to reflect |
| 4 | **Tone mapping**: `ACESFilmic`@0.92 → `NeutralToneMapping`@1.0, then relight to key-lit face ≈ 0.78 linear / shadow side ≈ 0.20 (ambient 0.7 → 0.15, key 2.3 → 1.4, fill 0.9 → 0.35, delete both point kickers) | 0 ms | measured p5–p95 today is **10.1 levels of 255 (4.0%)**; target ≥ 90. ACES pre-multiplies by exposure/0.6, so 0.92 is an effective 1.53× and the whole object sits in the shoulder |
| 5 | **Delete `transmission`** (currently 0.35) | **−2.5 ms** | a full-res 4×MSAA extra scene render plus mip chain every frame, for ~0.05 levels on screen. Pays for 2 and 3 outright |
| 6 | **Analytic normals** from the lattice deformation gradient instead of `computeVertexNormals()` | **−0.42 ms** | MEASURED 0.515 ms med / 0.802 p95 — the single most expensive CPU item in the whole chain, larger than the entire XPBD solve |
| 7 | **Geometry-level pour displacement** at shell build time: ±0.35–0.5 mm on the 1.2 mm shell = low-freq pooling + gravity-aligned drip runs + a pooled foot with a flattened facet where it set against the table | 0 ms runtime | turns a machined rounded rectangle into something a person poured. This is the item that moves the **silhouette** |
| 8 | **Laminated fracture walls**: per-vertex `aWallDepth`, 5 layers, per-lamina normal tilt | ~free | real wax is poured in ~30 s-spaced layers, so a broken edge shows 4–8 stacked laminae. A homogeneous white wall says "CG" |
| 9 | **GTAO at `radius: 0.012`** — *after* 3 and 4, never before | ~1.0 ms at half res | the example's 0.25 default is **2.2× the entire object** and produces a grey wash. AO is what makes an open crack read as a crack |
| 10 | Curvature-driven wear/bloom (screen-space, ~6 ALU), colour mottling to 5–7% saturation | ~free | measured saturation today **1.6%** |

**Order matters absolutely.** AO, bloom and grain applied before the tone-mapping fix land in the ACES shoulder and vanish exactly the way the existing pour shader did. Do not let GTAO into the build until the object's tonal range is above ~90 levels.

Also clamp `composer.setPixelRatio()` to 1.0–1.25 **independently** of the beauty pass. `scene.ts:209` clamps devicePixelRatio to 2, so on a retina display the whole post chain would run at 4× the pixel cost budgeted.

And fix the colour-space ambiguity: `presets.ts` documents `appearance.color` as "Linear-space base colour"; `shellRenderer.ts` converts it with `setRGB(..., SRGBColorSpace)`. Pick one and say so. Also drop the base albedo — 0.90 sRGB = 245/255 is brighter than any real white surface; wax is ~#EFE9DE to #F5F1E8.

### The honest ceiling without photographed assets

With 1–10 you land at **"an excellent stylised render of a butter squishy"**. You do not reach photoreal, because the three things that carry photoreal on this specific object are not procedurally reachable at macro framing: measured albedo, real subsurface transport through a 1.2 mm translucent wax shell, and micro-scale wax bloom, which is dendritic and cannot be faked with value noise.

### The stylised alternative — and it is the better bet

**Frame it as "real physics, stylised light."** That is precisely what stops something reading as *failed* realism. The fracture simulation is the differentiator and it is genuinely 1:1; nothing about it requires photoreal shading.

- **Commit to matte.** Every roughness 0.6–0.9, zero clearcoat, zero transmission. Form reads from silhouette + AO + shadow, never from specular.
- **Near-monochrome warm palette with exactly one saturated colour.** Wax `#F2EDE4`, ground `#E8DED0`, backdrop `#DCCFC0`, shadow tint a cool `#B8A895` — and the butter core `#F5CE6B` as the only chromatic element in frame. **Every crack becomes a chroma event.** Breaking the shell is the only way to introduce colour into the image. That is an art-direction decision that doubles as a game-design decision.
- **Exaggerate rather than measure**: shadow 20% darker than physical, AO 30% stronger, silhouette lumps 2× real amplitude, laminae 2× contrast. Stylisation licenses this; realism does not.
- **Why it is easier to be excellent:** it deletes the four hardest realism problems and replaces them with problems you can nail — silhouette, value structure, palette, motion timing. And matte *shows* a form break cleanly where gloss hides it under a highlight, so the stylised look literally makes your best feature more legible.
- **Keep the phone-camera grammar anyway:** locked-off frame, grain ≤ 0.03, vignette ≤ 0.4, sub-pixel chromatic fringe, shallow DOF, hands entering from below.

**Decide this in writing before day 3.** It is currently being decided by drift — an unused 19 MB photoscan-grade asset in the repo pulls toward realism while every other decision pulls toward stylised. Switching after a week of photoreal wax throws away transmission, clearcoat, micro-normals and measured albedo.

---

## 8. Frame budget

**Baseline, MEASURED today** — this codebase, 400 frames, median / p95, 17×5×5 lattice + 150 plates + 444 bonds:

| item | med | p95 |
|---|---|---|
| `core.step` (425 nodes, 3,279 edges, 256 cells, 4 substeps) | 0.307 | 0.474 |
| `shellSim.step` (150 plates, 444 bonds) | 0.063 | 0.086 |
| trilinear skin, 5,883 core-mesh verts | 0.157 | 0.225 |
| `computeVertexNormals`, 11,336 tris | **0.515** | **0.802** |
| **total CPU sim + skin** | **1.042** | **1.587** |

**Target after rebuild** — 25×7×7, tearing, grab, hand tracking, post chain:

| item | med ms | p95 ms | basis |
|---|---|---|---|
| `core.step` 25×7×7, 4 substeps | 0.94 | 1.49 | **MEASURED** |
| co-rotated shape matching, ≤3 components | 0.05 | 0.08 | ESTIMATE (1,225 nodes, 3 polar decomps) |
| gravity + ground + position-level friction | 0.06 | 0.10 | ESTIMATE (one pass over nodes) |
| grip constraints (≤ 24 bound nodes) | 0.01 | 0.02 | ESTIMATE |
| breakable-edge test + tip relief, 10,235 edges | 0.08 | 0.12 | ESTIMATE |
| union-find, break frames only (~10%) | 0.01 | 0.42 | **MEASURED** 0.084/pass |
| `shellSim.step` | 0.07 | 0.10 | **MEASURED** |
| Rapier debris (sleep fix applied, ≤ 64 awake) | 0.20 | 0.65 | Report A + `debris.ts` measured note |
| trilinear skin, core mesh reduced to 70×34 | 0.07 | 0.11 | **MEASURED** 0.157 at 110×52, scaled |
| **analytic** normals from lattice ∇ | 0.09 | 0.14 | ESTIMATE; **replaces** measured 0.515 / 0.802 |
| torn-cap geometry rebuild (tear frames only) | 0.00 | 0.60 | ESTIMATE |
| **CPU sim subtotal** | **1.58** | **3.83** | |
| MediaPipe worker — main-thread share | 0.60 | 1.20 | ESTIMATE; `handTracker.ts` already enforces one-frame-in-flight and drops frames |
| beauty render + shadow map + contact shadow | 1.50 | 2.60 | ESTIMATE, integrated GPU, `transmission` **deleted** (−2.5) |
| GTAO (half res) + bloom + OutputPass + grade | 1.40 | 2.20 | ESTIMATE |
| **TOTAL** | **5.08** | **9.83** | |

**Headroom at p95: 6.9 ms against 16.7.**

Two caveats stated plainly: the render figures are estimates from tap counts and resolutions, not measurements — verify with pass-toggle **median** differencing (`pass.enabled = false`, 300 frames, median of `performance.now()` deltas; a single GC destroys the mean) or `EXT_disjoint_timer_query_webgl2` where exposed. And every sim figure is Node, not browser; the render thread competes for the frame in a way these numbers do not represent.

**If p95 misses, in order:** drop to 21×7×7 (MEASURED 0.783 / 1.045, −0.45 ms), then halve the AO resolution (−0.7), then substeps 4 → 3 (−0.24), then evaluate `@dimforge/rapier3d-simd-compat@0.20.0` — it exists on npm at the exact installed version and is a one-line dynamic-import swap in `debris.ts`; Dimforge claims 2–5×, unverified for this workload, and WASM SIMD support gates it on older Safari/iOS.

---

## 9. Build order

Riskiest first. Each milestone has a one-frame acceptance test.

### M1 — **Pick it up and move it.** (highest leverage; nothing else matters until this works)

Delete `recentre()`. Replace `solveEquilibrium` with co-rotated shape matching. Split damping into rigid vs deformation. Delete the turntable. Assign per-node masses. Grip constraint with clamped λ and F_max. Mouse drag = grip. Replace the pick proxy.

No gravity, no tearing, no shading in this milestone.

> **Acceptance: grab it, drag 40 mm, release, wait 5 seconds.** Measured today it returns to 0.00 mm. After M1 it must stay where you put it. If it walks home, the pin is still there and everything built on top is built on sand.

This is the riskiest milestone because it removes three stabilisers at once and exposes every drift and ordering bias `recentre()` was absorbing. It is also the one that makes the user say *"yes, that is it"* — today there is no drag path at all; `main.ts:185–211` is pointerDown → raycast → push a sphere in, and that is the entire interaction.

### M2 — Free body

Gravity, ground half-space, position-level friction, momentum-conservation pass, soft world bounds, restage the shot (camera 0.33 → 0.40 m, tray to −0.0734, 55 mm drop).

> **Acceptance:** drop it, it lands, it settles, and after 10 s it has neither rotated nor translated by itself. Verify **angular** momentum, not just linear.

### M3 — The look Day-1 pack (do it early; it is cheap and it changes how every later judgement is made)

Delete `transmission`. `RoomEnvironment` + PMREM. `shadowMap` on the key + contact-shadow pass. `NeutralToneMapping` @ 1.0 and relight. Analytic normals.

> **Acceptance:** re-capture and re-run the pixel measurement. p5–p95 on the object goes **10.1 → ≥ 90 levels**; contact darkening under the object goes **1 → ≥ 40 levels**. Do not proceed to GTAO until both pass.

### M4 — `SHARD_CRACKED`

Three states instead of two, gap-threshold promotion, per-component plate ownership.

> **Acceptance:** press it and see a **crack line** — a visible fissure with plates still attached on both sides. There has never been one in this project.

### M5 — Tearing

Lattice to 25×7×7. Breakable edges with Weibull thresholds and ductile softening. Tip relief. Cell-alive gating. Union-find components. Per-component shape matching. Plate→component mapping. Cut-surface cache and the fresh-interior material. Debris caps and the sleep fix.

> **Acceptance:** two grips, pull apart, release mid-stretch. It tears over 8–14 frames, the tear line wanders 1–2 cells, the halves do **not** move toward each other by a pixel, and the fresh face is visible in the same frame as the separation.

### M6 — Hands

Four-condition grip commit. Coast-and-ramp on dropout. Hand identity by image-x. Target interpolation and rate-limiting. Two-handed tear. Early-warning vignette when a hand nears the frame edge (measured elsewhere to cut out-of-view tracking failures 83% and self-occlusion 62%).

### M7 — Audio

One float per frame: `bondsBrokenThisFrame`, plus `strainEnergyReleaseRate`. Everything derives from those two. PhISEM-style event train in **one** AudioWorklet (1,000–2,000 events during a tear will glitch a naive per-event `AudioBufferSourceNode`). Sand: 2–8 kHz band-passed noise, event energies P(E) ~ E^−1.25, waits P(τ) ~ τ^−1.0, amplitude from ⟨E⟩ ~ dt³, nothing below 800 Hz. Foam: a low breathy air-rush at 200 Hz–1.5 kHz driven by *volumetric* strain rate — the layer sand does not have — plus a 30–60 ms downward sweep (2.5 kHz → 700 Hz) at final separation. Wax: bright, short, tonal, 5–12 kHz with brief modal ring. The three must be separable with your eyes closed.

### M8 — Look, part two

Pour displacement geometry. Laminated fracture walls. GTAO at 0.012. Combined grade/vignette/grain/aberration pass. Curvature wear and bloom.

---

## 10. Honest limits

**What will still not be 1:1:**

- **Latency.** 50–100 ms end-to-end from a webcam, against an ~11 ms JND for direct-touch dragging and measurable degradation above 25 ms. Structural, unfixable in a browser. The soft force-limited grip disguises it as inertia; it does not remove it. Anything requiring quick grabs or reflex will feel bad.
- **Depth.** One RGB camera. MediaPipe's normalised z is wrist-relative and image-width-scaled; world landmarks are metric but centred on the hand's own geometry and carry no room position. Depth stays a bounded, self-centring push channel. You will never reach around and grab from behind.
- **The drop.** Frame height is 95.4 mm today and 112.5 mm restaged. Even restaged, a fall is ~106 ms / 6 frames. A drop that *reads* as a drop needs a wider frame, which costs the macro ASMR look. Pick one; you cannot have both.
- **Tearing foam.** Real slow-rise PU is 100–400 kPa tensile and 80–200% elongation — unbreakable by hand. Tearing the *core* is a stylised departure from the reference, and it costs the slow rise. The 1:1 build is: liftable, droppable, deeply squeezable with visible slow rise, and the **wax** shatters while the **foam** survives.
- **Shear-band width.** Kinetic sand fails in a band 5–10 grain diameters wide. At 7 nodes across a 30.4 mm axis, one cell is ~5 mm ≈ 100 grains. The tear will always be an idealised surface, never a band.
- **Photoreal shading.** Without measured albedo, a real captured environment and micro-scale detail, the ceiling is "excellent stylised".
- **Reproducibility.** Weibull scatter makes tears non-deterministic by design. Seed from a fixed PRNG keyed on edge index or bug reports become unreproducible.
- **Two irreversible states.** Plastic flow and torn edges. Both need the same frame-time gate, and `R` becomes load-bearing.

**What it would take to close the visual gap** (roughly one day of shooting, two of processing):

- 60–80 turntable photos → RealityScan/KIRI → a mesh you **do not ship**. Project it onto the stick's existing (u, v) parameterisation and bake a heightfield = radial distance minus the analytic surface. **That heightfield *is* the pour-thickness map**, and it converts the procedural pipeline from invented to measured in one step.
- A £10 crossed-polariser pass (film over lens and torch) for true diffuse albedo. Prediction to test: wax lands near #EFE9DE–#F5F1E8, foam near #F2D98A–#F7E2A0 — both meaningfully darker and less saturated than the current presets.
- Four-shot photometric stereo with a fixed tripod and the phone torch at four known positions, for foam pores and wax frost normals.
- One orbit video of a fixed specular source: read roughness off the highlight's angular width. Prediction: 0.35–0.50, not the 0.22 currently forced.
- An **original** wrapper design, referenced from a flat perspective-corrected shot but never copied — real butter squishies imitate specific commercial brands and shipping that texture is trade-dress infringement.

**Unverified in this plan, explicitly:**

- All timings are Node v24 / V8 on this Windows desktop. Browser WASM and main-thread contention are not represented. The relative ranking is solid; the absolute numbers are a guide.
- Every render-pass millisecond figure is an estimate from tap counts and resolutions, not a measurement on this hardware. GTAO in particular can be 3–5× the estimate on a weak integrated GPU at high DPR.
- The ~20 g mass is derived (7 g foam at the 65 kg/m³ in `presets.ts` + 13 g wax at 900 kg/m³), not from a datasheet. The design deliberately makes it non-load-bearing by expressing F_max as a weight multiple.
- Report A's chunk measurements (0.00–0.05 mm dent, collision-group 4.5×, sleep threshold) are its own; I verified the Rapier binding claims independently in `node_modules` but did not re-run its physics benchmarks.
- The grip aperture thresholds (0.20 / 0.375) are a conversion of Meta's shipped 1.6 cm / 3.0 cm against an assumed ~8 cm MCP span. The 1.9:1 ratio is Meta's; the palm span is a typical anthropometric value.
- The 250 ms coast window and 100 ms re-acquire ramp are judgement calls. No published study specifies a grab grace period for camera-based tracking, and shipped platforms release immediately.
- No published rheometry gives kinetic sand's yield stress in Pa. The tearable-mode parameters are transferred from adjacent well-characterised systems (wet glass beads, MPM sand, MPM snow, caramel) and will need visual tuning against footage.
- The ~1 mm/s viscous crossover is derived from a capillary-number balance, not cited from a measurement on kinetic sand.
- I did not run any of this in a browser, and I did not verify the shell geometry's small black triangles along the top edge in `frac-3-worked.jpg` — they may be missing inner faces or legitimate gaps. One-line test: `material.side = DoubleSide`.