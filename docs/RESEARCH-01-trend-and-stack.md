# ASMR Butter — Architecture Decision Document

**Version 1.0 · 2026-08-09 · For the implementer**
Every call in this document is made. Where a number is a guess, it says so. Where a claim is unverified, it is listed in §8.

---

## 1. What ASMR butter actually is

Build the **wax-cracking butter squishy**, not the AI-generated hot-knife-on-toast variant. The AI variant peaked mid-2025 and now carries an "AI slop" stigma; the physical wax-cracked squishy is the dominant 2026 form (17M-view Shorts, retail stockouts, two Roblox clones past 5M visits each). *Why:* building the glossy AI look means shipping into an active backlash, and the wax-cracking format is literally a two-material mechanic that maps onto a physics engine.

### The look

It is **two materials in visual opposition**. That contrast is the entire payoff.

| | Brittle shell (crust) | Ductile body (butter) |
|---|---|---|
| Finish | High gloss, wet/cold, sharp near-white specular | Matte-to-satin, "creamy satin finish" |
| Perceptual roughness | 0.08 – 0.15 | 0.45 – 0.60 (see §5 bands) |
| Colour | Near-white to pale translucent, whiter at frost/shatter | Three-band yellow (below) |
| Break behaviour | Fast, branching cracks; **plate-like** shards, thin in one axis; edges sharp and lighter than faces | Smears and tears; never bounces |
| Translucency | Slight, glassy | Strong SSS, light bleeds at thin edges |

**Palette — three bands, never one yellow.** Saturated "butter yellow" (`#F6EB61`, `#FFFD74`) is the fashion/Pantone reading and looks like neon lemon on screen. Reserve it for rim-light and caustics only.

- Freshly-exposed interior (palest, wet-looking): `#FBF3D2` → `#F7EBC0`
- Main body surface: `#F5E8AA` → `#F2DE96`
- Oxidised rind / crack-edge darkening: `#EAD07A` → `#E0BE5C`
- Crevice shadow tint: **warm-olive, never grey** — `#C9A94E` at 30–50% mix. Deep shadows land near `#4A3A22`.

**Staging** (copy the short-form house style exactly): macro close-up, long lens (fov 14–18°, *not* orthographic — see §5), shallow depth of field, soft large-source key from upper-left, slab occupying 60–80% of frame width, clean low-contrast backdrop (pale wood or matte cream seamless), no props, no UI over the butter.

**The two motion signatures you must nail:**
1. **Slow-rise recovery.** Squeeze it flat and it drifts back over *several silent seconds*. Heavily over-damped, non-linear, 0.8–2.5 s settle, last 20% visibly asymptotic. Not a springy critically-damped return.
2. **Permanent dent.** Butter is a Bingham plastic: elastic below a yield stress, flowing above it. Past yield, the dent **never recovers**. This single property is what separates butter from generic jelly and it is the most important feel decision in the project.

### The sound

Four simultaneous layers, crossfaded by gesture:

1. **Transient crack** — attack < 5 ms, energy 1–4 kHz, plus a short 200–400 Hz body thump.
2. **Crackle bed** — dense stochastic grain cloud of 2–6 kHz ticks, density driven by strain rate.
3. **Squelch/smear** — sustained, 200 Hz–1.5 kHz, "creamy swish of a spatula through thick batter."
4. **Body thud** — 60–200 Hz, presses and drops.

Three counter-intuitive rules, all evidence-backed:

- **Cut, don't boost, around 5 kHz.** Stronger tingling correlates with *lower* amplitude near 5 kHz (PubMed 39005038). Broad −3 to −6 dB dip at 5 kHz on the master ASMR bus; roll off above ~10 kHz the way a 3Dio capsule does. Brightening the crunch is what makes it sound cheap.
- **Anticipation beats the hit.** Tingles are predicted (r=0.52) from a 750 ms window sitting **1500–750 ms before** the tingle. Ship a pre-crack tell: rising micro-crackle and stress-ticks starting ~1–1.5 s before the shell gives.
- **Decorrelate, don't spatialise.** ASMR score correlates r = −0.89 with interaural cross-correlation. Wide, decorrelated stereo wins. Skip HRTF entirely.

**Reward slow hands.** C-tactile afferent pleasantness peaks at 1–10 cm/s, maximum ~3 cm/s. Richest sound, deepest deformation and finest crack detail live in the slow band; fast flailing gets a dull, muddy, low-reward response. This is scientifically grounded, it protects the mood, it is a free anti-spam mechanic, **and it is also the least fatiguing input** — the reward curve and the ergonomics point the same way.

---

## 2. The stack

### Recommended stack — exact versions

All versions re-verified against the npm registry on 2026-08-09.

| Package | Version | Pin | Why |
|---|---|---|---|
| `typescript` | `7.0.2` | `~` | — |
| `vite` | `8.2.1` | `^` | Dev server on `localhost` is a secure context, so `getUserMedia` works in `npm run dev` with zero setup. |
| `@mediapipe/tasks-vision` | **`1.0.1` exact** | `=` | Only actively-maintained browser hand tracking in 2026 (published 9 days ago vs 3 years for TFJS). **Never use `@latest` on a CDN** — the WASM must match the JS bundle version. The 1.0.0 major bump does *not* touch HandLandmarker (verified by `.d.ts` diff: the entire 343-line delta is InteractiveSegmenter). |
| `three` | `0.185.1` | `=` | Used *only* as a WebGL2 plumbing layer: render targets, MRT, mesh upload, shader compilation, tone-mapping constants. All shading is hand-written GLSL ES 3.00 (`glslVersion: THREE.GLSL3`). |
| `electron` | `43.3.0` | `=` major | Chromium 150 bundled. The only wrapper where `getUserMedia` works with zero config, where the Steam Overlay can be made to work at all, and where you control the exact browser version on every customer's machine. |
| `electron-builder` | `26.15.3` | `^` | `win-unpacked/` output *is* the Steam depot ContentRoot. |
| `steamworks-ffi-node` | `0.10.4` | `^` | **Not `steamworks.js`.** 47 published versions, five in 2026, Koffi FFI so no native rebuild per Electron major. `steamworks.js` is npm 0.4.0 from Aug 2024, has never cut a single GitHub release, last main-branch commit 2025-09-07, and its README recommends `contextIsolation:false`. |

**Deliberately NOT used:**

- **`postprocessing` (pmndrs 6.39.4)** — rejected. Its DOF is depth-based; ours must be **height**-based (a flat slab has no depth variation). Its bloom is unmasked; ours must be specular-masked (butter albedo ~0.9 will haze the whole frame). Its peer range `>= 0.168.0 < 0.186.0` also breaks on the next three.js release. Write six fullscreen passes yourself; it is less code than the integration.
- **Tone.js / Elementary Audio** — rejected. Tone.js is a music-sequencing framework over exactly the low-level one-shot scheduling we need direct control of. Elementary's declarative `render()` reconciliation diffs the graph on the main thread, which is a poor fit for hundreds of transient events per second.
- **WebGPU** — deferred, not used in v1. Firefox still has no WebGPU on Linux/Android; the CPU physics path has headroom; and the GPU is already contended by MediaPipe. Keep every shader as portable GLSL ES 3.00 source strings so a WebGPU/TSL path stays open.
- **Tauri / Wails / Neutralino** — rejected. All sit on the OS WebView2, which (a) always uses a separate GPU process so the Steam Overlay can never hook it, and (b) has no released permission handler in Tauri (published `tauri-runtime-wry 2.11.4` pins `wry ^0.55.0`; the permission API landed in wry 0.56.0, which caret-on-0.x excludes). Tauri's size advantage is also illusory: guaranteeing WebView2 offline costs +127 MB to +180 MB, and WebView2 is not in Valve's Common Redistributables. *Note: the popular "Tauri camera block is unrecoverable" claim is overstated — a `webview2-com ICoreWebView2Profile4` reset exists. Do not defend the Electron choice with that argument; defend it with the Steam Overlay and the bundled Chromium.*
- **SharedArrayBuffer** — not used in v1. It would require COOP/COEP on the web build, and whether `crossOriginIsolated` is true under an Electron `app://` scheme is unverified. Feed the audio worklet by `postMessage` of one small packed `Float32Array` per frame (60/s, ~200 bytes) instead. Verified: MediaPipe itself contains **zero** occurrences of `SharedArrayBuffer` or `crossOriginIsolated`, so no headers are needed for tracking either.

### Browser-to-Steam path

One codebase. The rule that makes it real: **nothing under `src/` ever imports `electron`.** Every desktop/Steam touchpoint goes through `src/platform/index.ts`, which reads `window.__STEAM__` (injected by the preload script) and falls back to a web no-op. `npm run dev` has no Electron in the process tree at all.

```
asmr-butter/
├─ src/                          ← platform-agnostic. Never imports electron.
│  ├─ main.ts                    ← boot, mode select, main loop owner
│  ├─ tracking/
│  │  ├─ camera.ts               ← getUserMedia, rVFC pump, device errors
│  │  ├─ landmarker.worker.ts    ← module worker: MediaPipe lives here
│  │  ├─ oneEuro.ts              ← filter, seconds-based timestamps
│  │  ├─ handState.ts            ← smoothing, scale-invariant depth proxy, loss FSM
│  │  └─ inputModel.ts           ← pinch / press / grab / smear classification
│  ├─ sim/
│  │  ├─ lattice.ts              ← XPBD solver, typed arrays
│  │  ├─ plastic.ts              ← yield + creep + warmth accumulator
│  │  ├─ fracture.ts             ← strain-threshold constraint removal, event emit
│  │  └─ events.ts               ← ring buffer of sim→audio/render events
│  ├─ render/
│  │  ├─ renderer.ts             ← three.js WebGL2 setup, RT allocation
│  │  ├─ passes/                 ← gbuffer, crackField, lighting, sss, dof, bloom, grade
│  │  └─ glsl/                   ← *.glsl imported as raw strings (vite ?raw)
│  ├─ audio/
│  │  ├─ engine.ts               ← AudioContext, buses, grain-bank build
│  │  ├─ voices.worklet.ts       ← the whole voice engine, one AudioWorkletProcessor
│  │  └─ mapping.ts              ← sim state → audio params
│  ├─ game/
│  │  ├─ block.ts                ← the session object (see §7)
│  │  ├─ ladder.ts               ← crust/variant unlock content ladder
│  │  └─ shelf.ts                ← persistence of finished blocks
│  ├─ ui/                        ← preflight, calibration, settings, shelf. Never over the butter.
│  └─ platform/
│     ├─ index.ts                ← const platform = window.__STEAM__ ?? webNoop
│     ├─ web.ts                  ← no-op achievements, localStorage saves
│     └─ steam.d.ts              ← the bridge contract (achievements, cloud saves, overlay)
├─ public/
│  ├─ mediapipe/                 ← vision_wasm_internal.{js,wasm} ONLY (drop nosimd + module variants)
│  ├─ models/hand_landmarker.task
│  └─ audio/grains.bin           ← pre-rendered grain bank (see §6)
├─ electron/
│  ├─ main.ts                    ← BrowserWindow, app:// protocol, permission handlers, steamworks init
│  └─ preload.ts                 ← contextBridge.exposeInMainWorld('__STEAM__', …)
├─ steam/{app_build.vdf, depot_win64.vdf}
├─ electron-builder.yml
└─ vite.config.ts
```

**Scripts:**

| Script | Command | Output |
|---|---|---|
| `dev` | `vite` | Plain browser. Camera works (localhost is a secure context). |
| `dev:desktop` | `vite` + `electron electron/main.ts` pointed at `:5173` | Desktop dev with Steam bridge live. |
| `build:web` | `vite build` | Deployable itch.io demo / marketing build. |
| `build:steam` | `vite build && electron-builder --win --dir` | `release/win-unpacked/` = Steam depot ContentRoot. |
| `steam:upload` | `steamcmd +run_app_build steam/app_build.vdf` | — |

**Non-obvious things that will bite you, all pre-solved:**

- `asarUnpack: ['**/mediapipe/**', '**/audio/**']` in `electron-builder.yml`. WASM inside `app.asar` fails `instantiateStreaming` on MIME type — and it only manifests in the packaged build, never in `npm run dev`.
- Register `app://` as privileged (`{standard:true, secure:true, supportFetchAPI:true, stream:true}`) so the packaged build is a secure context.
- Set **both** `setPermissionRequestHandler` and `setPermissionCheckHandler` for `'media'`. Electron auto-approves everything by default, which is a real security hole; the check handler additionally backs `navigator.permissions.query` and device labels in `enumerateDevices`.
- Init Steamworks in the **main** process, bridge over IPC with `contextIsolation:true, nodeIntegration:false`.
- **Block network access at the session level in the packaged build.** This makes "no video leaves your machine" verifiable by a player with a network monitor, not just a store-page claim. See §7.
- Budget a **quarterly Electron bump** with a packaged-build smoke test. Only the latest three majors get security fixes; 44.0.0-beta.1 already exists.

---

## 3. Architecture

### Threading model

Three independent rates. **Do not couple them.**

```
┌─ WORKER THREAD ──────────────────────────────────────────────┐
│  landmarker.worker.ts                                        │
│  FilesetResolver.forVisionTasks(path, /* useModule */ true)  │  ← the `true` is MANDATORY
│  HandLandmarker { delegate:'GPU', runningMode:'VIDEO',       │     or you get "ModuleFactory not set."
│                   canvas: new OffscreenCanvas(640,480) }     │
│  ← ImageBitmap in (transferred)                              │
│  → {landmarks, worldLandmarks, handedness, tCapture} out     │
└──────────────────────────────────────────────────────────────┘
        ▲ rVFC-paced, 15–30 Hz adaptive          │ postMessage
        │                                        ▼
┌─ MAIN THREAD ────────────────────────────────────────────────┐
│  camera.ts  ──requestVideoFrameCallback──► createImageBitmap │
│  handState  ──One Euro (seconds!) ──► inputModel             │
│  rAF 60 Hz: sim.step() → events → render.frame()             │
│                              │                               │
│                              └── postMessage(Float32Array) ──┼─► AUDIO THREAD
└──────────────────────────────────────────────────────────────┘      voices.worklet
```

**Decision: MediaPipe runs in a module Web Worker, not on the main thread.** Throughput is ~20% worse in a worker (39.3 vs 32.2 ms measured on an RTX 4070 laptop), but a 25–40 ms *synchronous* `detectForVideo` on the main thread eats two-to-three render frames every time it fires. For a 60 fps ASMR game, never blocking the sim/render loop is worth more than raw inference throughput. *Why the measured advice says otherwise:* that benchmark optimised for detections/second, which is not what this game needs.

**Decision: tracking rate is adaptive, render rate is not.** Measure inference GPU time each detect; target tracking Hz such that inference consumes ≤ 35% of GPU frame time. On a 4070 that lands at 30 Hz; on Iris Xe it may land at 15–20 Hz. Render stays 60 Hz always, driven by extrapolated fingertip positions. The butter must keep simulating smoothly even when tracking crawls.

### Data flow, camera frame to photon

```
1  CAPTURE      video.requestVideoFrameCallback(cb) → cb(now, meta{mediaTime, presentationTime})
                createImageBitmap(video) → postMessage(bitmap, [bitmap])
                640×480 ideal. NEVER `exact` on width/height/frameRate — one unusual webcam
                mode and you get OverconstrainedError and a dead game.

2  INFER        detectForVideo(bitmap, monotonicUsTimestamp)   ← timestamp is REQUIRED.
                                                                 The official docs sample omits it
                                                                 and throws INVALID_ARGUMENT.
                bitmap.close() immediately after, or you leak GPU memory fast.
                → 21 landmarks × {x,y,z} normalized, 21 worldLandmarks in METRES,
                  handedness[h][0].score  ← the ONLY confidence signal you get.
                  (`visibility` is verified always 0 on hand landmarks. Do not use it.)

3  SMOOTH       One Euro, 126 filters (21 pts × 3 axes × 2 hands).
                ⚠ Timestamps in SECONDS (performance.now()/1000). Feeding ms silently
                  degenerates the filter into a fixed heavy low-pass no beta can fix.
                ⚠ Scale-normalize before filtering: divide coords by the hand bbox max side,
                  filter, multiply back. Google's production values (min_cutoff 0.05, beta 80)
                  assume this. Without it, behaviour changes with how close the player sits.
                Start: normalized min_cutoff 0.05 / beta 80 / dcutoff 1.0 (scale-normalized).
                       world     min_cutoff 0.10 / beta 40 / dcutoff 1.0.
                Tune in the authors' order: beta=0, drop min_cutoff until a held-still hand
                stops jittering; then raise beta until fast swipes stop lagging. Then
                DELIBERATELY bias toward MORE lag than a cursor app would — the butter should
                feel heavy, and tracking latency reads as material viscosity.

4  DEPTH        distanceProxy = |world[9]−world[0]| / |lm[9]−lm[0]|
                (wrist → middle-finger MCP; both on the rigid palm, so it does not change when
                fingers open/close — which matters enormously in a finger-articulation game.)
                This auto-calibrates to hand size: a child and an adult both get sensible press depth.
                ⚠ Do NOT build press on `z`. It is per-hand relative depth with the wrist pinned
                  to ~0, in normalized-x units, and it is the noisiest channel the model emits.

5  INPUT MODEL  scale   = |lm[0] − lm[9]|
                pinch   = |lm[4] − lm[8]| / scale   → engage <0.35, release >0.50 (hysteresis)
                press   = d(distanceProxy)/dt, gated on palm-normal facing camera
                smear   = tangential fingertip velocity in slab plane
                grab    = pinch engaged AND ≥N particles within radius of pinch midpoint
                Emits: 10 fingertip colliders (world m), per-finger press force, grab anchors.

6  SIM          XPBD, 60 Hz, 8 substeps. Fingertip positions INTERPOLATED across substeps
                (this is what makes fast hand motion feel crisp instead of tunnelling).

7  EVENTS       Ring buffer: {tSim, constraintEnergy, materialUV, kind}. Read by BOTH the
                render crack-field splatter and the audio packer in the same frame.

8  RENDER       G-buffer → crack eikonal → lighting → SSS → composite → post.

9  AUDIO        One packed Float32Array per frame → worklet. start(0), no lookahead scheduler.
```

### Handedness and mirroring — decide once, write it down

The model **assumes a mirrored (selfie-flipped) input image**. Decision: **feed the raw unmirrored camera frame to the detector, mirror only the display and the coordinate mapping into slab space** (`u = 1 − lm.x`). Then `categoryName` is already correct for the mirrored view the player sees. A left/right swap is invisible one-handed and glaringly obvious two-handed; this is the single easiest thing to ship backwards.

### Hand visualisation — the missing design piece

With a single RGB webcam there is no depth, so **the player cannot tell whether they are about to touch the butter or miss it.** This is not polish; without it the core interaction is guesswork.

Decision: **no webcam feed, no skeleton overlay** (both destroy the macro ASMR staging). Instead:

- A soft, low-opacity **contact shadow** cast onto the slab from each fingertip, whose softness and darkness are driven by `distanceProxy`. Approaching a finger tightens and darkens its shadow. That reads as proximity without a UI element.
- Subtle **wet specular highlights** that track fingertips even before contact (§5's practical light and wetMap already provide the mechanism).
- Crucially: **render the hand proxy from the UNSMOOTHED, extrapolated landmark position while the butter responds on the smoothed one.** The proxy hides input lag; the butter's lag then reads as viscosity. This is the trick that makes 100–160 ms end-to-end latency acceptable.

### Tracking-loss state machine — specify it now or ship it as a bug

This fires many times per minute in real use (hand leaves frame, player scratches nose, confidence dips).

| State | Trigger | Behaviour |
|---|---|---|
| `TRACKING` | ≥1 hand, `handedness[h][0].score` > 0.6 | Normal. |
| `FADING` | score 0.4–0.6 for < 300 ms | Lerp collider influence to 0 over 250 ms. No snap. |
| `LOST` | no hand, or score < 0.4 for > 300 ms | **Hold the plastic state.** Grabs release with an over-damped 0.8–2.5 s settle (§1's slow-rise curve is exactly the right cover). Audio decays naturally. No error toast — a calm ambient "resting block" state. |
| `REACQUIRE` | hand returns | **Reset all One Euro filters.** Otherwise the first frame produces a huge bogus velocity and a violent butter spike. Same bug as tab-visibility resume; more common trigger. |

Also handle `visibilitychange`: pause tracking, relax the camera, reset filters on resume.

### Frame budget

Two tiers. **Tier A is min spec and it is the one that decides shippability.**

**Tier A — Intel Iris Xe / Radeon 780M, 1080p window, render 60 Hz, tracking adaptive**

| Main-thread CPU per 16.67 ms frame | ms |
|---|---|
| Input model + One Euro (amortized over tracking frames) | 0.3 |
| XPBD 80×32 lattice, 8 substeps, 10 colliders, plasticity, fracture | 2.5 |
| Event extraction + audio message pack | 0.4 |
| Draw submission, 7 passes | 1.2 |
| GC / slack | 2.0 |
| **Total** | **6.4 / 16.67** |

| GPU per 16.67 ms frame | ms |
|---|---|
| G-buffer MRT (2.5k tri) | 0.5 |
| Crack eikonal, 8 Jacobi iters @ 512² R16F | 0.4 |
| Lighting fullscreen (wrap + GGX×2 + DICE) | 1.0 |
| Separable SSS, 2 passes @ **half res**, 17-tap | 0.7 |
| Composite + height-DOF | 1.0 |
| Bloom chain, 5 levels from half res | 0.8 |
| Tonemap + CDL + CA + grain | 0.3 |
| **Render subtotal** | **4.7** |
| MediaPipe inference amortized @ 20 Hz tracking, ~25 ms/detect | **~8.3** |
| **Total** | **13.0 / 16.67** |

Tier A is *tight but feasible only at 15–20 Hz tracking with half-res SSS and a half-res bloom start.* This is the gate at Milestone 1. If measurement shows worse, the degradation order is fixed: (1) drop `numHands` to 1 and enable one-handed mode, (2) drop tracking to 12 Hz with stronger extrapolation, (3) drop SSS to a single pass, (4) lock render to 30 Hz. Never drop the sim rate — that changes the feel.

**Tier B — RTX 4070 laptop:** render ~2.0 ms GPU, tracking at 30 Hz costs ~14 ms amortized, total ~16 ms. Comfortable at 60 Hz.

### Latency spec — the correct one

**Reject the "under 30 ms gesture-to-audio" target. It is unachievable.** Real end-to-end is webcam capture-to-canvas (30–80 ms, unmeasured by anyone and probably the largest single term) + inference (25–40 ms) + filter group delay + sim + render + present + `baseLatency + outputLatency` (~10–30 ms; Chrome on Windows is stuck in WASAPI shared mode at a 480-frame/10 ms floor). Expect **100–200 ms motion-to-photon.**

**The spec that actually matters:**

> **Audio onset must occur within 20 ms of the visual frame that caused it.**

Because the deformation and the sound are both driven by the *same simulation frame*, they stay mutually aligned regardless of camera latency, and A/V coherence is what the ASMR audience detects. This turns an impossible requirement into an easy one. **Do not add lookahead or predictive audio scheduling to "fix" latency** — that would break the alignment that is carrying the whole illusion. Fire reactive one-shots with `start(0)`.

Absolute lag is hidden by the unsmoothed hand proxy (above) and by the slow-motion aesthetic itself.

---

## 4. The butter simulation

**Chosen technique: a coupled two-material system — a 2D XPBD lattice for the ductile body, and a texture-space damage/eikonal field for the brittle shell.** The shell is *not* a second lattice. *Why:* the shell needs sub-millimetre crack detail that no affordable lattice resolution can provide, and it needs to be visually independent of sim topology; the body needs plasticity and grab, which a texture field cannot provide. Each layer does what it is good at, and they couple through a single scalar per lattice cell.

Rejected: mass-spring (tiny timesteps for stiff materials), pure shape matching (tears badly, clusters are rigid units), MPM/SPH (10–100× cost, GPU-compute-first, hostile to the Steam CPU path), Verlet cloth (mass-spring wearing a hat), pure shader fakery (no coupling to fingertips, which is the entire game).

### Body: XPBD lattice

**Resolution: 80 × 32 = 2,560 particles.** *Why not the measured-optimal 96×40:* 96×40 is 3,840 particles, which sits ~6% below a measured 4× throughput cliff at ~4,096 particles that cannot be fixed by constraint reordering (cache tiling tested: 51.4 vs 52.7 ns, no help). 80×32 measured 1.26 ms vs 1.97 ms and leaves genuine room to raise fidelity later. Browsers add overhead over the Node benchmark, and Tier A CPUs run 3–4× slower.

**Constraint set:** distance constraints on the lattice edges **plus area constraints per triangle.** *Why area constraints are mandatory:* a distance-only lattice with plasticity inverts and collapses when the player squashes the slab flat — which is exactly what a player squashing butter does. `C_area = A − A₀`, `A = 0.5·cross(x₂−x₁, x₃−x₁)`, gradients are the perpendiculars of the opposing edges.

**Solver, per frame:**

```
h  = dt / 8;  aT = alpha / (h*h);
for (s = 0; s < 8; ++s) {
  for each particle: xprev = x;  v *= damp;  v += g*h;  x += v*h;
  solveDistanceConstraints(aT);            // one Gauss-Seidel pass
  solveAreaConstraints(aT_area);
  applyFingerColliders(lerp(prevFinger, curFinger, (s+1)/8));   // INTERPOLATED
  applyGrabs();
  for each particle: v = (x - xprev) / h;
}
```

Distance projection is the whole solver: `dLambda = -(len - L0) / (w1 + w2 + alphaTilde)`.

**Substeps beat iterations.** 8 substeps × 1 pass, not 1 substep × 8 passes. Reset λ each substep (the "small steps" variant).

**Parameters** — all tuning starting points, none are calibrated constants:

| Parameter | Value | Note |
|---|---|---|
| `alpha` (compliance, distance) | `3e-4` m²/N | Butter sits near/above fat (published fat = 1e-3, rubber = 1e-6). Sweep 1e-5…1e-3. |
| `alpha_area` | `1e-4` | Stiffer than distance — butter resists volume change more than shear. |
| substeps | 8 | |
| `damp` | 0.995/substep | |
| `eps_yield` | 0.05 | Below this strain, purely elastic. |
| `k_creep` | 0.30 | How fast rest length flows toward current. |
| `eps_max` | 0.50 | Clamp vs **ORIGINAL** L₀. |
| `eps_break` | 0.55 (body), 0.12 (under shell) | Shell-covered regions break far earlier. |
| grab stiffness | 0.35 | |
| finger collider radius | 8 mm world | |

**Plasticity — the money mechanic:**

```js
const strain = (len - L) * invL;
if (Math.abs(strain) > eps_yield) {
  L   += k_creep * (Math.abs(strain) - eps_yield) * Math.sign(strain) * L;
  L    = clamp(L, L0 * (1 - eps_max), L0 * (1 + eps_max));   // vs ORIGINAL L0
  invL = 1 / L;
}
```

⚠ **Clamp against the ORIGINAL rest length, not the current one.** Unclamped plastic flow was measured diverging by seven orders of magnitude (1.41e-2 → 5.41e5). Clamping against the current length lets the clamp itself drift.

⚠ **Cache `invL = 1/L`** alongside `L`. Replacing the per-constraint division with a stored reciprocal cut plastic solve cost ~15% for free.

**Warmth accumulator — free progression, zero gamification.** Per lattice cell, a scalar `warmth ∈ [0,1]` that rises on contact and decays slowly. Real butter loses up to 10× rigidity by 15 °C. Map: `alpha_eff = alpha * (1 + 9*warmth)`, `eps_yield_eff = eps_yield * (1 - 0.6*warmth)`. Result: the same gesture yields **crumble early in a session and smear late**. This gives a visible material arc across a 5-minute block without a single UI element.

**Re-merging.** With a uniform-grid spatial hash, re-add distance constraints between nearby unconnected particles below a threshold. Real butter smooshes back together; deleting constraints only ever weakens the slab. This is a genuine differentiator and a perfect fit for the destroy/re-form ASMR loop — see §7's reform phase.

### Shell: crack field, not geometry

A single **RGBA16F texture in material (rest-space) UV, 512×512**:

| Channel | Contents |
|---|---|
| R | Distance to nearest crack line (iq's exact two-pass Voronoi bisector distance, fbm-domain-warped) |
| G | Time-of-arrival `T(u,v)` |
| B | Crack depth |
| A | Shard id / branch direction |

**Use iq's exact border distance, not `F2 − F1`.** F2−F1 gives visibly non-uniform line widths that read as fake.

**Growth is an eikonal solve.** Two implementations; ship (B):

- (A) Cheap: splat a constant-speed cone per fracture event with `MIN` blending into an R16F arrival texture. Composes any number of seeds for free.
- (B) **Better, and what to ship:** 8 Jacobi sweep iterations per frame at 512², with crack speed driven by local lattice strain. Cracks then follow where the material is *actually* being torn. 8 iterations at 512² is ~0.4 ms.

```glsl
float t = texture(uT, vUv).r;
float s = max(0.05, texture(uStress, vUv).r);
float h = uTexel.x;
float best = t;
best = min(best, texture(uT, vUv + vec2( uTexel.x, 0.0)).r + h/s);
best = min(best, texture(uT, vUv + vec2(-uTexel.x, 0.0)).r + h/s);
best = min(best, texture(uT, vUv + vec2(0.0,  uTexel.y)).r + h/s);
best = min(best, texture(uT, vUv + vec2(0.0, -uTexel.y)).r + h/s);
best = min(best, texture(uT, vUv + uTexel).r + 1.41421*h/s);   // + 3 diagonals
outT = best;
```

⚠ Normalise `T` to 0..1 over a rolling window rather than storing absolute seconds — fp16 precision will not hold absolute time.

**Coupling, both directions:**

- Lattice → shell: aggregate cell strain writes the `uStress` speed field. Constraint breaks splat crack seeds at the break's material UV.
- Shell → lattice: cells under intact shell get `eps_break` 0.12 instead of 0.55 and a 4× stiffer effective compliance. When the shell above a cell has fully cracked (`grown > 0.5 && depth*core > threshold`), that cell reverts to soft butter parameters. **The player literally feels the slab go soft the instant the crust gives.**

**Fracture in the lattice** is strain-threshold constraint deletion, driven off the same `strain` already computed for plasticity — zero extra cost, and because plasticity ran first, cracks appear where the material was worked hardest. Use a **dead-flag plus periodic compaction every ~30 frames**, not swap-remove: Gauss-Seidel results depend on constraint ordering, and swap-remove reorders on every break, which causes visible popping.

**Detached pieces.** Constraint deletion gives tearing, not crumbling. Decision: keep the main slab on the lattice path; when connected-component labelling on the damage field finds a genuinely separated island, **promote it to an SDF blob** and render it with iq's quadratic `smin` (`k *= 4.0; h = max(k-abs(a-b),0)/k; return min(a,b) - h*h*k*0.25;`). Blobs visually re-merge when smooshed back into the slab, which is a huge affordance and falls out of the representation for free. Do not try to unify the two paths.

---

## 5. Rendering

### The one structural decision: G-buffer hybrid

Render the deformed grid into a thin MRT G-buffer, then shade **fullscreen**.

| RT | Format | Contents |
|---|---|---|
| RT0 | RG16F | Rest-space (material) UV |
| RT1 | RGBA16F | height, compression ratio, strain magnitude, smear angle |
| RT2 | R8 | coverage / shell damage |

*Why:* knife marks and cracks travel **with** the butter under deformation (a purely fullscreen displacement lookup would need an inverse map that sims do not give you, and semi-Lagrangian back-advection drifts until your marks slide off the block); shading cost becomes independent of mesh density; and the separable SSS blur is nearly free because you already have a screen-space diffuse buffer.

Use **RGBA16F / RG16F / R16F everywhere** (`EXT_color_buffer_half_float`), never fp32. `EXT_color_buffer_float` is only exposed where FP32 render targets exist and has historically been absent on iOS.

### 2.5D, and the one line that sells it

Fixed **long-lens perspective camera at fov 14–18°**, not orthographic. *Why not ortho:* parallax goes to exactly zero head-on, which kills every depth cue for cracks, and it kills the option of hand-driven virtual eye offset.

Single deformed grid in XY, real height along Z, real normals, real three-light rig. Flat 2D fails because butter's identity *is* its shading response. Full 3D fails because the camera never moves.

**Area preservation is the trick.** Butter is incompressible, so squeezing in-plane must bulge out-of-plane:

```glsl
float areaRatio = restArea / max(currentArea, 1e-4);
float h = restHeight * areaRatio;
```

Press with a finger and the ring of material around it *rises and catches the key light*. That one line buys more perceived three-dimensionality than any shader in this document.

Handle the slab's **side faces** (a butter block has visible sides) by bevelling the normal field near the silhouette: `bevel = 1.0 - smoothstep(0.0, edgeW, distToSilhouette)`, lerp N toward the outward in-plane direction.

### Lighting rig — designed around the translucency term

Four lights. This is not art direction, it is a functional requirement:

1. **Key**, 45° upper-left, `vec3(1.0, 0.96, 0.90)` — owns the specular.
2. **Back/under light**, behind the slab, amber `vec3(1.0, 0.72, 0.35)` — **this is the one that drives the translucency term, which produces literally zero output under pure front lighting.** Build the rig around it from day one or you will implement the shader, see nothing, and conclude it doesn't work.
3. **Broad low SH ambient fill** so shadows don't die.
4. **Practical that tracks the player's hand** — makes the specular travel with the motion, so shading feels causally attached to the input, and doubles as the hand proxy from §3.

### SSS stack — three steps, in value order

**Step 1 — per-RGB-channel wrap diffuse.** Free, and gets you ~70% of "butter":

```glsl
const vec3 WRAP = vec3(0.45, 0.28, 0.15);   // red scatters furthest
vec3 wrapDiffuse(float NoL) {
  return clamp((vec3(NoL) + WRAP) / ((1.0 + WRAP) * (1.0 + WRAP)), 0.0, 1.0);
}
```

The per-channel widths are the whole trick: the terminator goes **amber instead of grey**, which is precisely what separates butter from plastic. Tune `WRAP.r` up until the shadow edge looks like warm honey.

**Step 2 — Jimenez separable screen-space SSS, 2 passes at half resolution, 17-tap.** On the diffuse-lighting buffer only — never on specular, never on albedo alone. Blur radius depth-scaled so screen-space width stays physically constant: `scale = (1/tan(0.5*fovy)) / depthM; finalStep = sssWidth * scale * dir;` with `sssWidth` ≈ 2–4 mm in slab world scale. Enable `FOLLOW_SURFACE` to prevent bleed across silhouettes. A full-frame slab with no silhouette complexity is exactly the case where screen-space SSS shines, and it "presents the least corner cases" of any real-time SSS approach.

**Step 3 — DICE/Frostbite translucency with DYNAMIC thickness.** Verified form:

```glsl
vec3 vLTLight = vLight + vNormal * fLTDistortion;
float fLTDot  = exp2(clamp(dot(vEye, -vLTLight), 0.0, 1.0) * fLTPower - fLTPower) * fLTScale;
vec3  fLT     = fLightAttenuation * (fLTDot + fLTAmbient) * fLTThickness;
vec3  cLT     = cDiffuseAlbedo * cLightDiffuse * fLT;
```

Do not bake a thickness map. Compute it live:

```glsl
float thickness = uBaseThickness
                * compression                       // restArea/currentArea, from the sim
                * (1.0 - crackCore * crackDepth);   // cracks thin the slab locally
```

**This is the wow moment.** Squeeze → thin → the compressed region **lights up amber from behind**. Crack it → light leaks through the fissure. Deformation directly modulating a glow is worth more than any amount of texture detail.

**Step 4 — do NOT ship pre-integrated curvature SSS.** `curvature = length(fwidth(N))/length(fwidth(P))` is ~0 across a flat face, so the LUT collapses to plain Lambert and you have paid for two lookup textures for nothing. If you ever want it, derive curvature from the **Laplacian of your own height field**, not from geometry.

### Surface detail and normals

Build **one authoritative height field**: `h = h_base(procedural grain + knife strokes) + h_deform(sim, area-preserving) − h_crack(depth × growthGate)`.

Derive normals by **analytic central differences in material UV space**, never screen-space `dFdx`. Screen derivatives are quad-constant — visibly blocky 2×2 stair-stepping on fine grain, and apparent bump strength changes with zoom. That is precisely the wrong failure mode for a macro game where the player is meant to stare at the detail.

```glsl
vec3 normalFromHeight(sampler2D hMap, vec2 uv, vec2 texel, float bumpScale, float uvPerMetre) {
  float hL = texture(hMap, uv - vec2(texel.x, 0.0)).r;
  float hR = texture(hMap, uv + vec2(texel.x, 0.0)).r;
  float hD = texture(hMap, uv - vec2(0.0, texel.y)).r;
  float hU = texture(hMap, uv + vec2(0.0, texel.y)).r;
  float dhdx = (hR - hL) * bumpScale / (2.0 * texel.x * uvPerMetre);
  float dhdy = (hU - hD) * bumpScale / (2.0 * texel.y * uvPerMetre);
  return normalize(vec3(-dhdx, -dhdy, 1.0));
}
```

When **combining** layers (grain + deform + crack), do **not** average or lerp normals. Convert each to a surface gradient, sum the gradients, resolve once (Mikkelsen):

```glsl
vec3 surfgradFromTS(vec3 nTS, vec3 t, vec3 b) { return -(nTS.x*t + nTS.y*b) / max(1e-5, abs(nTS.z)); }
vec3 resolveNormal(vec3 n, vec3 gradSum)      { return normalize(n - gradSum); }
```

Guard against texture stretching: once cells stretch >2×, blend in a second strain-driven detail layer tiled at `1/sqrt(areaRatio)`.

### Specular — dual-lobe GGX with a hand-driven wet film

Use Filament's GGX (`D_GGX` + `V_SmithGGXCorrelated` + Schlick F, F0 ≈ 0.035–0.045). GGX's long tail *is* the waxy/greasy read; Blinn-Phong looks like plastic. Butter is a rough waxy body under a thin wet film, so two lobes, with the sharp one gated on a decaying wetness map splatted where the hand just touched:

```glsl
float wet   = texture(uWetMap, uv).r;          // splatted on contact, decays over ~0.6 s
float aBody = 0.48*0.48, aFilm = 0.13*0.13;    // alpha = perceptualRoughness^2
vec3 spec = F * ( D_GGX(aBody, NoH, N, H) * V_SmithGGXCorrelated(NoV, NoL, aBody) * 0.75
                + D_GGX(aFilm, NoH, N, H) * V_SmithGGXCorrelated(NoV, NoL, aFilm) * 0.25 * wet );
```

Always clamp `perceptualRoughness >= 0.089` (fp16 underflow, and the wet lobe at 0.13 is right in the firefly zone on a 0.9-albedo surface).

**Roughness bands** (craft estimates, no measured BRDF data for butter exists — tune by eye):

| Surface | perceptualRoughness |
|---|---|
| Wax shell | 0.08 – 0.15 |
| Freshly pressed / wet smear | 0.25 – 0.35 |
| Knife-smeared face | 0.35 – 0.50 |
| Torn / fractured interior | 0.55 – 0.75 |

Add `D_Charlie` sheen (sheenRoughness ~0.35, pale cream) **masked to crack-proximate crumbly edges only** — that fuzzy retroreflective rim is what broken fat looks like.

For **smear anisotropy**, use the sim's principal-strain direction (already in RT1) as the tangent and drive Filament's `at`/`ab` remap with anisotropy 0.3–0.5 scaled by strain magnitude, so the highlight elongates *along the drag direction*.

### Cracks reading as deep

**Do not use POM.** Its offset is `viewDir.xy / viewDir.z * height`, which collapses head-on, and its adaptive layer count simultaneously drops to `minLayers` there. Instead, **ray-march the crack height field along the LIGHT direction** for a hard inner shadow, which reads as depth at any view angle:

```glsl
float crackInnerShadow(sampler2D crackH, vec2 uv, vec3 L, float len) {
  float h0 = texture(crackH, uv).r;   // negative inside the fissure
  float occl = 0.0;
  for (int i = 1; i <= 8; ++i) {
    float f   = float(i) / 8.0;
    float hs  = texture(crackH, uv + L.xy * len * f).r;
    float ray = h0 + f * len * L.z;
    occl = max(occl, (hs - ray) * 12.0);
  }
  return 1.0 - clamp(occl, 0.0, 1.0);
}
```

Layer three bands off the crack distance `d`:

```glsl
float core = 1.0 - smoothstep(0.0, w, d);           // inside the fissure
float ao   = 1.0 - smoothstep(0.0, w*6.0, d);       // wide falloff
float lip  = smoothstep(w, w*1.6, d) * (1.0 - smoothstep(w*1.6, w*3.0, d));
albedo = mix(surfaceAlbedo, interiorAlbedo, core);  // interior is PALER
rough  = mix(0.40, 0.70, core);                      // and crumblier
```

Gate growth and brighten the propagating front — new fracture surfaces are pale and slightly wet, and the front visibly racing outward is the money shot:

```glsl
float grown = 1.0 - smoothstep(uTime - feather, uTime + feather, arrival);
float fresh = exp(-max(0.0, uTime - arrival) * 6.0);
```

**Tear by fragment discard, not retopology:** `if (grown > 0.5 && crackDepth*core > uFullThrough) discard;` with `fwidth`-based AA. Silhouette quality comes from the crack distance field, so you get sub-triangle-resolution tears from a coarse grid. Real topology splitting is a large engineering cost with sliver and re-merge edge cases; add it later only for pieces that must physically fall.

### Post chain — order is load-bearing

`linear HDR → DOF → bloom → AgX tonemap → CDL grade → chromatic aberration → blue-noise grain → vignette → sRGB`

CA and grain **must** come after tone mapping or they read as digital artifacts rather than lens/film.

1. **DOF driven by HEIGHT, not depth.** A flat slab gives a depth-based CoC nothing to work with. Focus on mid-height so both raised bulges and deep crack floors go soft — which is exactly the real macro read:
   ```glsl
   float coc = abs(height - uFocusHeight) * uMacroK
             + smoothstep(0.28, 0.62, length(screenUv - 0.5)) * uFieldCurvature;
   coc = clamp(coc, 0.0, 1.0);
   ```
   Circular bokeh with a slightly brighter rim.
2. **Bloom, specular-masked.** 13-tap downsample / 3×3 tent upsample chain, partial-Karis on the **first downsample only** (full Karis kills the glisten that sells "wet"). ⚠ Butter albedo is 0.85–0.92 — **unmasked bloom will haze the entire frame and destroy your crack contrast.** Write specular intensity into a bloom-weight channel and prefilter `color * bloomWeight`. No hard threshold; mix the chain in at ~0.04.
3. **AgX tone mapping**, not ACES. ACES pushes yellows orange and crushes them; AgX desaturates highlights gracefully so the yellow doesn't clip into flat white-yellow blobs.
4. **ASC-CDL grade** toward the palette — warm key, **amber shadows** (butter shadows are never neutral grey; target near `#4A3A22`):
   ```glsl
   vec3 cdl(vec3 c, vec3 slope, vec3 offset, vec3 power) { return pow(max(c*slope + offset, 0.0), power); }
   // slope ~vec3(1.06, 1.00, 0.90), offset ~vec3(0.012, 0.006, -0.004), power ~vec3(0.98, 1.00, 1.04)
   ```
5. **CA: lateral only, radial, outer ~40% of frame**, `k ≈ 0.0015–0.004`. Uniform global CA reads as a glitch effect, not a lens.
6. **Grain: blue-noise texture** (not a hash), amplitude 0.006–0.015 in display space, masked to midtones so it doesn't crawl in highlights.

### Licensing — the highest-consequence item in this section

**Shadertoy's default shader licence is CC BY-NC-SA 3.0 — "no commercial use whatsoever."** The widely-ported "Cracked Glass" crack shader on godotshaders is explicitly CC BY-NC-SA 3.0 too. Copying either into a paid Steam game is a violation, and ShareAlike would infect your entire shader codebase.

**Rule: implement every crack and detail shader from the published math** — iq's `voronoilines` and `smin` articles, Filament (Apache-2.0), LearnOpenGL's POM/bloom listings — never from a Shadertoy or Godot port. Read the algorithm, close the tab, write it yourself.

---

## 6. Audio

### Engine: four buses, one AudioWorklet, hybrid granular resynthesis

```
new AudioContext({ latencyHint: 'interactive', sampleRate: 48000 })   ← pin 48k to match WASAPI's 10 ms unit
```

| Bus | Content | Signal chain |
|---|---|---|
| **A — Crack/event** | Discrete micro-fracture one-shots | Grain → gain → StereoPanner → EQ. **No compressor** (its fixed 6 ms lookahead would be on your tightest layer). Use a `WaveShaper` soft-clip instead — zero latency. |
| **B — Crackle bed** | Continuous granular, Poisson density | Worklet-generated → EQ → master |
| **C — Squelch/wet** | Contact-force-driven resonant noise + bubble chirps | Noise/grain → lowpass (Q 2–6, cutoff from force) → WaveShaper → gentle compressor |
| **D — Body/sub** | 50–200 Hz deformation thud | → gentle compressor |

**The whole voice engine lives in ONE `AudioWorkletProcessor`**, fed by `postMessage` of one packed `Float32Array` per frame. No SharedArrayBuffer (see §2). No per-event main-thread node allocation, so no GC risk on the audio thread. *Why a worklet at all, given `AudioBufferSourceNode.start()` is already sample-accurate:* per-sample stochastic Poisson processes for the bed, and escaping main-thread node churn above ~100–200 events/s.

**Never use the 100 ms lookahead scheduler.** It is the most-cited Web Audio scheduling advice on the internet and it is wrong here — it is for sequenced music where events are known in advance. Applying it to reactive hand-driven events adds 100 ms of dead latency and destroys the causality that is the entire point.

### The grain bank — record your own foley

**Procedural controls the STRUCTURE (when, how many, how loud, how bright). Recorded foley provides the TIMBRE.** *Why the hybrid:* pure procedural sounds like a noise generator; a folder of 12 wavs audibly loops within a minute and reads as cheap.

Record 30–60 s of real material, slice into **200–400 grains of 10–80 ms**, pack into **one** binary asset decoded to a single `AudioBuffer` (~4 s @ 48 kHz ≈ 768 kB/channel), with an index table of `{offset, duration, brightnessClass, lengthClass}`. `start(when, offset, duration)` plays any slice, so an entire bank costs one node per event.

Foley recipes, all cheap and all correct for this material:
- **Cornstarch packed in a leather pouch** — snow-like crunch; the closest real analogue to cracking a frozen wax shell.
- **Celery snapped near the mic** — sharp breaking crack.
- **Frozen lettuce peeled apart** — wet crust separation (this is the Titanic "frozen hair" sound).
- **Cornstarch + water** — mud squelch.
- Cold butter/margarine blocks, wet clay, crushed ice, cornflour in a bag, wet chamois.

Close-miked at 5–15 cm in a dead room, single cardioid condenser is enough — you need short grains, not long takes. **Record your own.** It eliminates all licensing risk, gives the game a unique sonic identity, and the source material costs £20. If you must use third-party: Sonniss GDC bundles (commercial OK, no attribution, **no AI training**, no reselling as-is) > Kenney (CC0) > Freesound filtered to `license:"Creative Commons 0"`. **Never ship CC-BY-NC in a paid game** — it is prominently mixed into Freesound results.

### The single biggest perceptual win: power-law event energies

Acoustic emission from crumpling follows `p(E) ∝ E^−α` with **α = 1.3–1.6** over 2+ decades (Houle & Sethna, PRE 54 278). Sample crack energies from a Pareto, not uniform or Gaussian:

```js
const E = E_min * Math.pow(Math.random(), -1.0 / (alpha - 1.0));   // alpha ≈ 1.4
const A = Math.min(Math.sqrt(E), A_max);
```

Then let E drive timbre too: high-E events get **lower** f0 (500 Hz–2 kHz), longer τ, and a modal bank; low-E events get short bright ticks (3–6 kHz, τ ≈ 4 ms). This produces the "occasional big pop among many small ticks" signature of real material failing. Without it the bed reads as synthetic no matter how good the individual grains are.

### Anti-machine-gunning, in this exact order

Perceptual basis: clicks within 2–10 ms fuse (echo threshold/precedence); gap-detection thresholds measure ~4.6–4.9 ms.

1. **Cluster.** Bin all break events into **3 ms** buckets; emit ONE voice per bucket with `A_cluster = sqrt(ΣAᵢ²)` — **incoherent power summation, not amplitude summation** (adding amplitudes gives sudden clipping spikes when many constraints break at once). Cap at 2× the loudest member.
2. **Budget.** Hard cap 32 concurrent one-shot voices; priority = amplitude × recency; steal quietest-oldest.
3. **Decimate with compensation.** Keeping fraction `r` of events, scale survivors by `1/sqrt(r)`. Without this the sound gets *quieter* exactly when the action gets most violent.
4. **LOD crossfade.** Above ~200 events/s, stop spawning discrete voices and crossfade into the continuous bed with density = λ.
5. **Decorrelate.** Per-event random grain index, `playbackRate` 0.85–1.25, pan ±0.7, 0–2 ms start jitter. Never fire the same grain slice twice in a row.
6. **Spatial refractory.** No two events from the same ~30 px material region within 8 ms.

### Sim-to-sound mapping table

| Sim signal | Audio target |
|---|---|
| Constraint break | One crack grain on bus A; energy from released constraint energy, Pareto-shaped |
| Aggregate strain rate ε̇ | Bed Poisson rate `λ = k·softplus(ε̇ − ε̇₀)`, clamped. Idle 0–5/s, gentle press 20–80/s, firm squeeze 150–500/s, tear 500–1500/s. Also drives bed bandpass centre (800 Hz → 5 kHz) and bed gain. |
| Contact normal force | Bus C gain + resonant lowpass cutoff 200 Hz → 1.5 kHz, Q 2–6. Attack 20–60 ms, release 80–250 ms. |
| Tangential smear velocity | Scrape noise gain + high-shelf brightness. **Peaks at ~3 cm/s, falls off above 10 cm/s.** |
| Peak deformation impulse | Bus D thud, 60–250 Hz, τ 80–250 ms |
| Squeeze *release* rate | Bubble transients on C: chirp 100–900 Hz rising exponentially, exp decay 20–80 ms. This is what makes "wet" read as wet rather than just muffled. |
| Post-release relaxation | Grain decay τ lengthening 40 → 300 ms |
| **Shell stress approaching `eps_break`** | **The anticipation tell** — see below |

Smooth every continuous mapping with a one-pole at 20–60 Hz or you get zipper noise.

### The anticipation tell — do not skip this

Tingles are best predicted from a window **1500–750 ms before** the peak. When the player loads pressure slowly (`dForce/dt` low, force rising, shell intact), start a rising micro-crackle plus faint stress-ticks ~1–1.5 s before the shell gives, with density scaling as `(stress / eps_break)^3`. The player must have something to anticipate. Cracks that are purely instantaneous and unforeseeable measurably underperform.

This also solves a latency problem for free: the tell is *predictive*, so it is generated from a slowly-varying signal that survives tracking lag intact.

### Master chain

```
buses → sum → broad −4 dB bell @ 5 kHz (Q ~1.0)      ← peer-reviewed: LOWER 5k = STRONGER tingle
      → −2 to −3 dB peaking cut @ 3.5 kHz (Q 2–3)    ← ear-canal resonance / harshness
      → high-shelf −3 dB above 6 kHz
      → gentle roll-off above 10 kHz                 ← the 3Dio capsule signature
      → low-shelf +3 dB below 200 Hz                 ← proximity effect; closeness correlates r=0.93–0.96 with ASMR
      → highpass 40 Hz
      → brickwall limiter (ratio 20, fast attack)    ← MANDATORY, hearing safety
```

**Targets:** ~−20 to −23 LUFS integrated, true peaks ≤ −3 dBTP. **Design so it is satisfying QUIET** — the research presented all stimuli at 45 dBA. Players will raise their system volume, so a missing limiter is a genuine hearing hazard when a large fracture fires.

**Spatialisation: decorrelate, don't spatialise.** Independent noise seeds per channel; ±3–8 ms micro-delays L/R on the crackle bus; per-grain random pan; a subtle 6–12 ms Haas offset on a quiet duplicate. **Skip `PannerNode` HRTF entirely** — convolution per node, k-rate-only in Chromium, and worth nothing for a slab directly in front of the listener.

**Ship sliders**, not one "correct" mix: crunch brightness, wetness, stereo width, overall level. ASMR trigger preference varies enormously between individuals.

**First-run:** headphones prompt + volume calibration screen. Non-negotiable.

**Debug HUD from day one:** `baseLatency`, `outputLatency`, active voices, events/frame, events/s, cluster-collapse ratio, worklet render capacity. Profile with the Audion DevTools extension; watch Callback Interval variance (should be ~0) and Render Capacity (glitches near 100%).

---

## 7. The game design

### The problem, stated honestly

The research says: no score, no combo, no timer, no fail state, no music, no UI over the butter — the ASMR audience watches to relax and sleep, and any of that breaks the state. That describes a **toy**.

Steam auto-approves refunds under two hours played. A 90-second toy sold as a game is a refund magnet. And the two Roblox competitors that cleared 5–6M visits each did so *precisely* by using the incremental/simulator framing the research tells you to avoid.

**The resolution: make the CONTENT the progression, and make the BLOCK the session.** Zero numbers on screen, but a real beginning, middle, end, and reason to return.

### The Block — the core session structure

One session = one block of butter, 4–7 minutes, five diegetic phases with no UI:

| Phase | What the player does | What the material does | Why it's satisfying |
|---|---|---|---|
| **1. Unwrap** | Pinch the wrapper corner, peel | Paper tears with a dry rasp; the block is revealed cold and matte | 20 s of pure anticipation. Sets the mic distance and the mood. |
| **2. Chill** | Nothing — hands rest | Frost/wax crust visibly creeps across the surface over ~15 s, gloss rising, colour whitening | A forced pause that teaches "slow is the mode." Also covers first-frame warm-up and camera settling. |
| **3. Crack** | Press slowly, load the crust, feel it give | Stress-ticks build → crack propagates and branches → shard plates lift and fall → **pale wet butter exposed beneath, glowing amber from the back light** | This is the payoff and the entire pitch. |
| **4. Smoosh** | Squeeze, drag, pinch, pull | Plastic deformation holds. Warmth accumulates: it crumbles early, smears late. Remaining shell islands crack as you work under them | The permanence is the hook — every mark you make stays. |
| **5. Reform** | Push the crumbs and shards back into the mass | SDF blobs `smin`-merge; lattice re-merge re-adds constraints; the block becomes a smooth reformed puck | Closure. The destroy/re-form cycle is the loop. |

When the puck is smooth and warm, it is re-wrapped and takes a place **on the shelf**.

**The block itself is the progress bar.** How much crust remains, how warm the butter has become, how smooth the puck is — all visible, all diegetic, no HUD.

### The content ladder is the progression

Unlocks gated on **cumulative blocks completed**, never on skill or score. Each rung is a distinct crack timbre + colour + crust behaviour, i.e. cheap content per unit of novelty. Taken straight from what actually performs:

`plain stick → wax-coated → 50-layer wax → frozen/wet-tissue crust → sprinkle- and crumb-coated → gradient/rainbow butter → fruity/flavoured sticks → bakery-themed`

Eight rungs at ~5 minutes each is ~40 minutes of first-run content, plus endless replay. Enough to clear the refund window honestly.

### Skill expression without numbers

There *is* a skill, and it is expressed **entirely through material response**:

- **Slow, loaded, anticipated pressure** → longer crack propagation, larger intact shard **plates**, richer resonant sound, cleaner separation.
- **Fast flailing** → dull crumbs, muddy audio, small shards, no propagation.
- **The perfect peel** — lifting an entire shell plate off in one piece. Rare, requires patience, and feels enormous. It gets a distinct long tearing sound and the shard settles on the board intact.

No score for any of it. The player learns because the *material* rewards them. This is also the anti-flail mechanic and the CT-afferent pleasantness curve, aligned.

### The shelf — the reason to launch it a second time

Finished blocks persist as **sculptures**, each preserving the exact dents, smears and crack pattern the player made. The shelf is the only screen with UI, and you leave the butter to get there. Over weeks it becomes a personal record. This gives return motivation without a single number.

Achievements (Steam) exist but are **silent and diegetic** — "Peeled a whole plate," "Reformed a block completely," "Warmed a block to smearing point." No toasts over the butter; the overlay is optional anyway (§8).

### Modes

- **Block mode** (default) — the structure above.
- **Zen mode** — endless, no unlocks, no phase gates, a block that never fully finishes. Unlocked after the first completed block.
- **One-handed mode** — a fully supported first-class mode, not a degradation. Also halves the CPU-fallback inference cost.
- **Pointer mode** — mouse/touch, always available, never a dead end.

### Designing for the actual player: dark room, in bed, one hand, tired

This is the largest design gap in the research and it must be built in, not discovered.

The person who wants this game most is in a **dim bedroom at 11 pm**, possibly in bed, hands low, often one-handed — and **every one of those conditions degrades single-RGB-webcam hand tracking** (published comparison: 85.9% accuracy under optimal lighting, 71.6% with reduced lighting and clutter; `google-ai-edge/mediapipe#3208` exists specifically for dark rooms; IR input is documented unusable because it doesn't preserve finger shape).

Mandatory mitigations:

1. **First-run lighting check.** Measure mean frame luma + detection confidence; tell the player plainly if the room is too dark, in friendly language, with a fix.
2. **Screen-as-fill-light.** In low light, bloom a bright warm frame border that illuminates the player's hands. It is on-theme (it looks like a lightbox) and it directly raises detection accuracy. Make it automatic and adjustable.
3. **Hands rest on a desk, low in frame.** Never require raised arms. "Gorilla arm" from unsupported mid-air input is a decades-old failure of gestural interfaces, and a *relaxation* game that tires you in two minutes has failed at its stated purpose. Small motions must always be sufficient.
4. **Camera can be angled down at a desk**, not only at face level. Calibration handles the plane.
5. **Pointer mode is mandatory**, for four independent reasons: no webcam; **no Steam Deck model has a camera**; accessibility (one-handed, limited range of motion, wheelchair users who cannot hold arms up, tremor — which interacts badly with any velocity-based reward); and plain fatigue relief. It is nearly free — the sim already takes generic circle colliders, so one pointer is one collider and a held click is a grab constraint.

### Calibration flow (30 seconds, once)

Hold one open hand still → capture `worldSpan` (hand size) → hold both hands at comfortable resting height → capture the slab plane and the press-depth range → done. Store per-profile. This is what makes a child's hands and an adult's hands both work.

### Privacy as an engineering requirement

For a game whose controller is a camera pointed at the player in their bedroom, a store-page sentence is not enough. Make it **provable**:

- **No network permission at all in the Electron build**, blocked at the session level — a player can verify this with a network monitor.
- A persistent, player-controlled on-screen camera indicator.
- A camera-off button that genuinely calls `track.stop()` (this is an additional argument for Electron: Tauri issue #6623, still open, means `track.stop()` may leave the OS camera indicator lit, which reads as "the game is still watching me").
- An explicit first-run panel: *nothing is recorded, nothing is uploaded, no frames touch disk.*
- A published privacy policy, linked from the store page.
- Store page: "Webcam is required" in System Requirements; **Steam Deck marked Unsupported** (no Deck has a camera — doing this proactively avoids refunds and "doesn't work" reviews).

### IP hygiene

Original wrapper design. **Do not** reproduce Land O'Lakes / Kerrygold-style trade dress, Sunny Days Entertainment's "Squeezy" branding, or the specific navy-blue-label butter squishy print. **Do not** use creator-recorded audio from TikTok/YouTube. Record your own foley (§6). Do not copy Shadertoy shaders (§5).

**Do not hard-code butter into the engine.** Toy fads rotate — the Squeezy line already went cheese → duck → banana, with 16 new designs by end-2026. Make the slab a swappable material definition (palette, crust type, SSS profile, grain bank, physics params) so you can ship a new subject in a week.

---

## 8. Open risks and unknowns, ranked

### R1 — The target audience plays in the dark, and hand tracking does not work in the dark
**Severity: existential.** The core audience is a sleep/relaxation audience (`#asmrforsleep` is a top tag on the biggest butter channel) and the input is a single RGB webcam. These are incompatible. Detection falls from 85.9% to 71.6% with reduced light and clutter.
**De-risk:** Milestone 1 must include a dark-room test with the actual target setup (11 pm bedroom, one hand, hands low). Ship the lighting check, the screen-as-fill-light, and pointer mode. If dark-room tracking is unusable even with fill light, pointer mode becomes the *primary* input and webcam becomes the premium mode.

### R2 — Nobody has tested MediaPipe inside Electron, and the Steam Overlay flags may break the GPU delegate
**Severity: high, and it forks two architectural decisions at once.** The overlay recipe requires `--in-process-gpu` and `--disable-direct-composition`, which relocate the GPU process and disable DirectComposition presentation — precisely the subsystems MediaPipe's WebGL2 GPU delegate depends on. If they conflict, you must choose between the Steam Overlay and 3–6× faster tracking.
**De-risk:** A two-hour spike on day one. Run `HandLandmarker` with `delegate:'GPU'` inside Electron 43, loaded from `app://`, with and without the overlay flags, in a worker with `OffscreenCanvas`. This single test de-risks the two biggest architectural decisions simultaneously. **Fallback is already decided: ship without the overlay.** Achievements unlock fine through the API without it — only the toast, screenshots and in-game purchases need it. QA sign-off on "achievements work" must therefore mean "verified in the Steam client stats page," not "I saw a popup."

### R3 — The frame budget on min-spec hardware has never been measured by anyone
**Severity: high.** Every number in every source report traces to one RTX 4070 laptop or one i7-13700H. On Iris Xe, inference alone plausibly lands at 75–150 ms — 7–13 fps tracking — before physics, before the renderer, before audio.
**De-risk:** Milestone 1 measures on actual Iris Xe / Radeon 780M hardware. The adaptive tracking-rate governor (§3) and the fixed degradation ladder are the mitigation. Prototype the renderer at **half** the specced quality first, measure *with MediaPipe running*, and add effects back only if headroom exists.

### R4 — Webcam capture-to-canvas latency is completely unmeasured
**Severity: high, and it is probably the largest single latency term.** No source measured it. It plausibly exceeds inference cost.
**De-risk:** Measure it directly in Milestone 0 with a phone camera filming the screen and a physical hand motion at 240 fps. The A/V-coherence reframing (§3) makes it survivable, and the unsmoothed hand proxy hides it — but you need the number to know how aggressive the proxy extrapolation must be.

### R5 — "Too gamey" versus "refunded in under 2 hours"
**Severity: high, commercial.** The ASMR audience will name and reject score/timer/streak/achievement-toast. Steam's 2-hour auto-refund punishes a 90-second toy.
**De-risk:** §7's Block + content-ladder + shelf design is the reconciliation. Validate it with 5 real players at Milestone 5 — specifically, does anyone launch it a *second* time? If not, price it as a cheap toy (£4–6) and set expectations honestly rather than adding game furniture.

### R6 — Direct competition at proven scale has already claimed the framing
Two Roblox butter-crunching games launched five weeks apart in 2026 and both cleared 5M+ visits with "satisfying butter presses, crunchy shell cracks, creamy visuals."
**De-risk:** The hand-tracking direct-manipulation angle **must be the entire pitch** — every trailer frame, every screenshot. If the game reads as "the same thing but in a browser," you lose. Also note: the engagement figures themselves are third-party-aggregator, order-of-magnitude only (one source said ~3,500 CCU where the aggregator page showed 754). Treat the "proven demand" argument as directional.

### R7 — Uncanny valley: a sim that is too clean reads as AI slop
Critics of AI ASMR specifically cite physical impossibilities and "a sheen of artificiality, lacking the errors and imprecision" of real footage. Too-symmetric cracks, too-regular shards, audibly repeating audio all land in exactly that valley.
**De-risk:** Bake in irregularity deliberately — asymmetric shard shapes, occasional duds (a press that *doesn't* crack), non-repeating crack audio via the Pareto/grain system, tiny crumbs left behind, slightly imperfect wrapper alignment. Budget a specific tuning pass for this.

### R8 — Almost every numeric parameter in this document is a proposal, not a measurement
Plasticity constants, all grain/filter/envelope/voice-budget numbers, butter roughness and F0, and **every colour hex** (explicitly never sampled from real footage — screenshots were blocked during research) are starting points.
**De-risk:** Budget two full weeks of taste-tuning with a working prototype and real hands. **Sample real frames from actual viral footage before locking the palette.** Build parameter live-reload into the sim and the shader from Milestone 2.

### R9 — Electron's support treadmill on a shipped product
Only the latest three majors get security fixes; majors ship ~every eight weeks; 44.0.0-beta.1 already exists. A game frozen on 43 falls out of support within ~6 months.
**De-risk:** `steamworks-ffi-node` (Koffi FFI, no native rebuild per Electron major) is chosen precisely to make bumps cheap. Schedule a quarterly bump with a packaged-build smoke test.

### R10 — The sim resolution has less headroom than it looks
80×32 is the safe choice, but the measured 4× cache cliff at ~4,096 particles is real and unavoidable by reordering. Fidelity cannot grow past ~64×64 on the CPU path.
**De-risk:** Accept it. The crack-field/SDF architecture means visual detail is decoupled from sim resolution, which is exactly why this ceiling is tolerable. MLS-MPM on WebGPU is the escape hatch if the lattice ends up feeling like jelly rather than butter — but it is a rewrite, not a tweak.

### R11 — Shadertoy / godotshaders licence contamination
CC BY-NC-SA 3.0 is a hard blocker for a paid release **and** ShareAlike would infect derived shaders.
**De-risk:** Written policy: no shader enters the repo without a named primary-source algorithm and a from-scratch implementation. Cheap to enforce, catastrophic to skip.

### Explicitly unverified — carry these forward

| Claim | Status |
|---|---|
| MediaPipe GPU delegate behaviour inside Electron 43, with and without `--in-process-gpu` | **Never tested by anyone.** Highest-value untested claim in the project. |
| Webcam capture-to-canvas latency on any real hardware | Never measured. |
| MediaPipe performance on integrated graphics (Iris Xe, 780M) | Never measured. All numbers come from one RTX 4070. |
| Real-world end-to-end achievable FPS with a live camera | The only worker figures available were contaminated by rAF throttling in a backgrounded tab. |
| `crossOriginIsolated` under an Electron `app://` scheme | Untested — sidestepped by the no-SAB decision. |
| Frame-pacing cost of `--in-process-gpu` on a 60 fps WebGL2 loop | No published benchmarks exist. |
| Whether lowercase `runningMode: 'video'` (as the docs show) works | Type is `"IMAGE"｜"VIDEO"`; only uppercase was executed. **Use uppercase.** |
| `video.requestVideoFrameCallback()` availability in Firefox | Not tested. Feature-detect and fall back to rAF. |
| Whether handedness-assumes-mirrored still holds in the Tasks API | The quote is from legacy MediaPipe Hands docs; the Tasks API wraps the same frozen 2023 model so it almost certainly carries over, but no restatement was found. **Verify empirically in M1 with a known-handed test.** |
| SSS mean-free-path / scatter values for butter | No published measured data. Ranges extrapolated from generic wax/dairy guidance. |
| Butter IOR ~1.46 / F0 ≈ 0.035 | Plausible for triglycerides; no primary measurement found. |
| The wrap-lighting `(1+w)²` denominator | The derived normalisation is `(1+w)`; the squared form circulates widely but is unverified. Both are energy-plausible. **Test both.** |
| WebGL2 core support for MIN/MAX blend equations | Core in GLES 3.0, so it should hold, but unverified against the WebGL2 spec. The Jacobi eikonal path (which we ship) needs no special blending, so this is moot. |
| DynamicsCompressorNode's 6 ms lookahead | Stated in one respected source, not confirmed in spec text. Assume true and route around it (we do). |
| Whether MediaPipe hand detection degrades disproportionately for darker skin tones | No source measures this for HandLandmarker specifically. **Test directly** — it is both an accessibility and a review-risk issue. |
| Whether MediaPipe applies any internal temporal smoothing to hand landmarks | One Euro config was found only in the *pose* graphs, suggesting hands are unsmoothed — could not positively confirm the absence. |
| Roblox / TikTok / YouTube engagement figures throughout §1 | Third-party aggregators that disagree with each other. Order-of-magnitude only. |
| Whether `steamworks.js`'s prebuilt `.node` loads under Electron 43 | Moot — we ship `steamworks-ffi-node`. |
| The exact Chrome milestone for `renderSizeHint` | Intent-to-Ship dated 2026-07-23; stable is 151. The operative conclusion (unusable today, design for the 128-frame quantum) holds regardless. |

---

## 9. Build order

Each milestone is independently demoable and has a **gate** — a measurable condition that must pass before the next one starts. M0 and M1 exist purely to prove the riskiest assumptions before any art or audio work.

---

### M0 — "One crack." The latency and budget harness. *(1 week)*

**The smallest thing that proves the riskiest assumption:** that a webcam-driven hand can trigger a satisfying, tightly-coupled crack event at 60 fps.

Build: camera → worker HandLandmarker → one fingertip → one press threshold → one hard-coded crack sound → one crude visual crack line. No physics, no shaders, no game.

Instrument **all six latency terms nobody has ever summed**:

1. Capture-to-canvas (phone at 240 fps filming a physical hand motion vs the screen)
2. Inference time per detect
3. One Euro group delay
4. Sim step time (stub)
5. Render + present
6. `ctx.baseLatency + ctx.outputLatency`

Run it in **plain Chrome AND in packaged Electron 43** (from `app://`, with `asarUnpack`), **with and without** `--in-process-gpu --disable-direct-composition`, on **both** an RTX-class machine **and** an Iris Xe / 780M machine, in a **bright room and a dark bedroom**.

> **GATE:** Audio onset lands within 20 ms of the causing sim frame. Tracking sustains ≥15 Hz on Iris Xe with the render loop at 60. The GPU delegate initialises in packaged Electron. Dark-room detection confidence with screen-fill-light exceeds 0.6 on a resting hand.
> **If the overlay flags break the GPU delegate: ship without the Steam Overlay, decided here, on evidence.**

**Demo:** "I move my finger, and 100 ms later something cracks, and it feels connected."

---

### M1 — Input model and the tracking state machine. *(1 week)*

Full One Euro (scale-normalized, seconds), the `worldSpan/normSpan` depth proxy, hysteretic pinch, press, smear, grab. The tracking-loss FSM from §3. The 30-second calibration flow. Mirroring decided, written down, and verified two-handed. The unsmoothed hand proxy (contact shadows) rendered against a flat placeholder quad. Pointer mode implemented in parallel from day one.

> **GATE:** A player can reliably pinch, press and drag on a flat quad without ever seeing a false grab or a snap-to-zero on hand exit. Left/right never swaps. A child-sized and adult-sized hand both produce sensible press depth after calibration.

**Demo:** "I can push a dent into a rubber sheet with my finger, one-handed, in a dim room, and if I take my hand away nothing jumps."

---

### M2 — The XPBD lattice with plasticity. *(1.5 weeks)*

80×32 lattice, distance + area constraints, 8 substeps, interpolated fingertip colliders, grab, plastic rest-length flow **with the clamp against original L₀**, the warmth accumulator, the slow-rise recovery curve. Debug-wireframe rendering only. Live parameter reload.

Gate every benchmark on a stability check (finite positions, bounded max speed, constant constraint count) — an exploding sim silently produces fast, meaningless timings.

> **GATE:** ≤ 3.0 ms/frame in-browser on the Iris Xe machine. Squashing the slab flat does not invert or collapse. A hard press leaves a dent that **never** recovers. A gentle press fully recovers over 1–2 s.

**Demo:** "It holds the dent. That's butter."

---

### M3 — The crack field and two-material coupling. *(2 weeks)*

Material-space RGBA16F crack field. iq's exact Voronoi border distance, fbm-warped. Stress-driven Jacobi eikonal propagation. Constraint-break → crack-seed splat. Shell → lattice parameter coupling (`eps_break` 0.12 under intact shell, reverting on full crack). Fragment-discard tearing with `fwidth` AA. Connected-component detection promoting islands to SDF blobs with `smin` re-merge.

Still flat-shaded — no SSS, no post.

> **GATE:** Cracks propagate and **branch**, following where the material is actually stressed. Shards are plate-like and asymmetric, never repeating. The slab audibly and tangibly goes soft the instant the crust gives. Crumbs can be pressed back in and re-merge.

**Demo:** "The crust cracks, and the crack goes where I pushed."

---

### M4 — The look. *(2.5 weeks)*

G-buffer MRT. Four-light rig **built around the back light first**. Per-channel wrap diffuse → separable SSS at half res → DICE translucency with dynamic sim-driven thickness. Dual-lobe GGX + wetMap. Area-preservation bulge. Light-direction crack inner-shadow march + three-band crack shading. Silhouette bevel. Post chain: height-DOF, specular-masked bloom, AgX, CDL, CA, blue-noise grain.

Palette locked **after sampling real reference frames** (R8).

> **GATE:** Squeezing a region makes it visibly glow amber from behind. A press bulges the surrounding ring and it catches the key light. The gloss-shell / matte-interior contrast reads instantly in a still frame. Render GPU cost ≤ 5 ms on Iris Xe with tracking running.

**Demo:** A silent 15-second capture that would be indistinguishable from a real wax-cracking video on a phone screen.

---

### M5 — The sound. *(2.5 weeks)*

Foley recording session (one day, £20 of materials). Grain slicing and bank packing. The single AudioWorklet voice engine, `postMessage`-fed. Four buses. Pareto energies. Poisson bed. The full anti-machine-gun ladder. The **anticipation tell**. Bubble transients. Master chain with the 5 kHz dip and the limiter. Debug HUD. Headphone prompt + volume calibration.

> **GATE:** Two minutes of continuous play with no audible repetition. A/V onset within 20 ms, measured. The anticipation tell fires ~1–1.5 s before a slow-loaded crack, every time. Peak playback level with the limiter engaged is safe on headphones at a *raised* system volume. Worklet render capacity < 60% on Iris Xe.

**Demo:** Eyes closed, it is convincingly a real block of frozen wax cracking under real hands. **This is the first build worth putting in front of a stranger.**

---

### M6 — The Block. *(2 weeks)*

The five-phase session structure. Content ladder with three rungs (plain, wax, frozen crust). The shelf with persistence. Zen mode, one-handed mode, pointer mode. First-run flow: camera preflight (distinct handling for `NotAllowedError` / `NotFoundError` / `OverconstrainedError` / the global Windows "Let desktop apps access your camera" gate, with a deep link to `ms-settings:privacy-webcam`), lighting check, headphone prompt, privacy panel, calibration.

> **GATE:** Five real players complete a block unprompted. At least three launch it a **second** time. Median session ≥ 6 minutes. Nobody asks "what am I supposed to do."

**Demo:** The actual game.

---

### M7 — Steam. *(2 weeks + calendar)*

`steamworks-ffi-node` bridged over IPC. Silent achievements. Cloud saves for the shelf. Session-level network block. Store page: "Webcam is required," local-processing statement, privacy policy, **Deck marked Unsupported**. Remaining five content-ladder rungs.

Start the Steam calendar **at M4, not here**: $100 Direct fee → 30-day minimum wait to release eligibility → 2 weeks of a public "coming soon" page → 1–5 days review. Set up the build account (Edit App Metadata + Publish App Changes, phone attached) early; security changes impose a 3-day wait.

> **GATE:** Achievements verified **in the Steam client stats page**, not by seeing a toast. Packaged build runs offline on a clean Windows VM with no dev tools. WASM loads from `asarUnpack`. Camera works after a fresh install.

---

### Not in v1, deliberately

Linux build (doubles QA for a platform whose only audience — the Deck — has no camera). WebGPU compute. Real topology splitting. Two-player. Any form of score, timer, streak, or music.

---

**Total: ~15 weeks to a Steam-ready v1**, with the two existential risks (dark-room tracking, Electron+MediaPipe+overlay) resolved in the first week and the "does it actually feel good" question answered by week 12.