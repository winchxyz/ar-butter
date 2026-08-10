# Next steps

Ordered by "what most changes whether this is fun", not by what is easiest.

Every number here was measured, not estimated. Where a claim is about absence, it
is backed by a grep that returned nothing.

---

## Just fixed (so you know the baseline)

Four defects were repaired in the session that produced this document. They are
listed because each one invalidated a measurement someone might otherwise trust.

- **The object was not on screen.** `trayY` existed as three independent
  literals — physics at −73.4 mm, the rendered plane and the Rapier floor both
  computing `−halfHeight−13 mm` = −31.4 mm. The body settled at the bottom of
  that 42 mm gap while an opaque half-metre tray plane sat 5.6 mm *above* the top
  of the butter, seen from a camera looking down. The product rendered an empty
  tray. There is now one `trayYFor()` in `stickGeometry.ts` and a test asserting
  the three agree.
- **Input never reached the object.** `pickProxy` — the invisible mesh every
  raycast tests, for both the mouse grab and all ten fingertips — was built once
  at the analytic rest pose and never moved. It is now skinned to the lattice in
  `syncCore`, with its bounding sphere recomputed so the raycaster does not
  early-out.
- **The shell shattered itself on load.** Untouched, it opened 123 bonds and
  dropped 84 plates within one second. Two causes: the solver's residual makes
  the resting shape a function of the timestep (0.03 mm at 144 Hz, 0.57 at 60,
  2.50 at 30) and the app was stepping on the raw frame delta; and the shell's
  zero-strain reference came from the pristine analytic surface, so the
  gravity-settled shape read as permanent strain. Fixed with `PHYSICS_DT` plus a
  clamped accumulator, and `ShellSim.settle()`/`rebaseline()`.
- **The frame walls were a charged spring.** `solveBounds` relaxed 5 % of
  penetration per substep without carrying `prev`, so `finish()` re-read every
  correction as velocity. A 40 mm drag walked all the way home on release. Now a
  hard inelastic wall; retention is 39.4 mm of 40.

- **A spot gave up everything on the first press.** Five presses at the same
  place and depth opened 19 bonds, then 19, 19, 19, 19 — an identical press
  reproduces an identical strain field, and nothing recorded that the survivors
  had ever been loaded. Perfectly brittle elasticity with no memory. Bonds now
  carry irreversible fatigue damage that erodes their threshold, gated below a
  floor so the far field cannot rot. Ten presses at one spot now run
  18 → 21 → 23 → 24 → 25 → 26 → 27 → 27 → 27 → 28 bonds and 1 → 4 fallen plates.
  Two independent guards keep an untouched object inert, and each has its own
  test: accrual is gated on an active contact (damage is exactly 0, not merely
  small, while nothing presses), and the rest baseline relaxes toward the
  object's actual resting pose when untouched, which defuses the stale field
  left by carrying it — measured 0.489 at release, 0.005 five seconds later,
  against a permanent 0.204 before.

**Measured now:** 0.490 ms mean per 120 Hz substep for `core.step + sim.step`
under load (0.451 ms before fatigue, so +9 %); 0.167 ms to skin 5,883 core verts.
115 tests pass, 1 skipped.

---

## 1. The crack network still cannot produce a big piece

Fatigue now exists, so working a patch progresses — see "Just fixed". What is
still wrong is the *shape* of what comes off.

- **Detachment is per-plate cell isolation**, which `RESEARCH-04 §4` explicitly
  forbids: it can only ever produce single ~11 mm chips, never the 5–12 large
  first-break plates or the peelable coherent sheet the reference shows. The
  union-find that would fix this is still allocated in `shellSim.ts` and never
  read, and `Shard.component` is set to the shard index and never updated. Two
  dead data structures that a future reader will assume are live.
- **Crack gaps are a third of the designed width.** `shell.ts`'s own note
  promises ~1 mm of parallax; the widest measured after a 6 mm press is 0.31 mm.
  At macro framing that is a hairline, which is the same complaint as a painted
  crack texture.
- **Cracks radiate rather than run.** `fractureFrom` enqueues every bond incident
  on both endpoint shards with no directional-continuation test, so the flood is
  a strain-gated blob around the contact patch rather than a line. `branchP` and
  `tortuosity` exist in every preset to shape this and are read by nothing.
- **The loaded region is far too narrow**, and this is what caps how much any one
  press can achieve. At the peak of a 6 mm press, **385 of 444 bonds sit below
  0.1× their own threshold**, with nothing at all between 0.6× and 1.0× and the
  hottest at 11.8×. Rigid plates bonded only at their centres have no bending
  stiffness of their own and cannot spread a point load the way a real shell on
  an elastic foundation does. Widening it adds rungs to the fatigue ladder — a
  spot currently exhausts around press 12–14 because only ~10 bonds per site sit
  in the band where fatigue can reach them. Do this before re-tuning
  `FATIGUE_FLOOR`, because widening moves the histogram the floor is fitted to.

## 1b. Grip robustness — mostly a false alarm, one real bug

An earlier draft claimed a firm pick-up opened 145 of 444 bonds and dropped 13
plates. **That was an artefact of the test, not the code.** The harness restarted
each leg of the carry from the *original* centroid, so the grip target teleported
twice mid-manoeuvre. A correctly-pathed pick-up opens **9–12 bonds of 444 and
drops nothing** — about 2.7 % of the bond graph, which is a reasonable amount of
crazing for gripping a wax-coated squishy hard enough to lift it.

The accident did expose a real bug, now fixed: **a teleporting grip target
shredded the shell, and the force limit did not protect against it.** Measured at
one-frame jumps: 3 bonds at 5 mm, 20 at 20 mm, 46 at 50 mm, and 303 with 50
plates lost at 90 mm — with results *identical* at `forceScale` 8 and 60.
Clamping force does not clamp displacement when a node's inverse mass is ~59,800;
even pinned at the clamp, one substep moves a bound node ~18 mm while the rest of
the body stays. Rate-limiting the grip target to 0.6 m/s takes the 90 mm case to
86 bonds and 4 plates, and costs nothing in normal play. This matters because
MediaPipe moves a landmark across the frame whenever it re-acquires or swaps
hands — it is a routine event, not an edge case.

Still open, and worth measuring rather than assuming:

- **The grip binds only 12 nodes and shell damage rises if it binds more** —
  measured 12 bonds for uniform authority over 12 nodes, 15 for a peaked kernel
  over 48, 25 for a flat-topped kernel over 48. A larger bound region means a
  longer boundary between what the hand moves and what it does not, and the shell
  tears along it. That suggests the real improvement is a grip that accelerates
  the *whole body* rather than dragging it by its middle.
- **The object lags the hand heavily**: a requested 20 mm lift produces 9 mm.
  Intended ("heavy, laggy mass") but never judged on screen.

## 2. The look pack — tone, environment and shadows are done; the rest is not

The first three items landed and the wax is now visible: the plate network reads,
bare butter shows where a plate has come away, and the object is grounded.
Measured against the research's gates, p5–p95 across the object went **10.1 →
93.1 levels of 255** (gate 90) and contact darkening **1 → 72.5** (gate 40).
`__butter.look()` measures both. Still open:

- **No post-processing chain.** `render()` is a bare `renderer.render()`. Macro
  depth of field, bloom on the hotspots, AO, vignette and grain all live in post,
  so the missing piece is the framework, not any one effect. Now that the tonal
  range is above 90, GTAO is unblocked — the research is explicit that it must
  not go in before that, or it lands in the shoulder and vanishes.
- **No ambient occlusion**, so a 1 mm gap between plates renders as two lit
  surfaces with no shading gradient — open cracks read as flat seams. Research
  recommends GTAO at `radius: 0.012`; the example default of 0.25 is 2.2× the
  whole object and produces a grey wash.
- **The pour texture perturbs no normals.** It writes `diffuseColor` and
  `roughnessFactor` only. In a high-key setup a poured coat is carried almost
  entirely by how the highlight *bends* over the runs and pools; modulating
  roughness alone keeps the highlight geometrically perfect, which still reads as
  a smooth manufactured surface.
- **The plates read as soft quilting rather than flat wax facets** at the current
  shading. Geometry-level pour displacement (±0.35–0.5 mm on the 1.2 mm shell) is
  the research's answer, and it is the item that moves the silhouette.
- **The drip anisotropy runs the wrong way.** `shellRenderer.ts` samples ~9
  cycles along the 115 mm axis against ~22.5 around the ~100 mm circumference, so
  features elongate *along* the stick — horizontal bands on screen, perpendicular
  to gravity, reading as machining marks. The comment two lines above claims they
  follow gravity. Swapping the ratio is one line.
- **The pour noise is discontinuous at the v = 0/1 wrap**, and that seam lands on
  the front centreline pointing straight at the camera — the exact place
  `stickGeometry.ts` warns is the worst possible one for a seam.
- **The backdrop is a flat constant colour** meeting a hard tray edge 69 % up the
  frame. A high-key reference has a seamless with visible falloff.

## 3. Audio — where most of the ASMR payload actually lives

Most of this section has landed. Plates make a sound when they are levered off
(`pick`) and when they hit the tray (`land`); `areaMm2` is carried through so a
plate rings like its size; `audio.update` runs every frame rather than only on
fracture frames (the old gate parked the crackle bed at its last gain forever and
would have swallowed every landing); the squelch bed is driven by `core.motion`
rather than by a fracture count; there is a brickwall limiter; and the master EQ
and stereo decorrelation are in.

Both of the last two are measurable rather than a matter of taste, and
`__butter.audioResponse()` measures them. Delivered response, in dB:
200 Hz 0.0 · 2 kHz −0.6 · **3.5 kHz −2.9** · **5 kHz −5.6** · 6 kHz −4.2 ·
8 kHz −2.0 · 14 kHz −9.6 — so 5 kHz is the minimum, which is the point.
Interaural cross-correlation of a bed: **1.0 → −0.004**.

What is left:

- **Ship the anticipation tell.** Tingles are predicted from a window 1500–750 ms
  *before* them. `evaluateBonds()` already computes `worst = max(strain −
  threshold)` across every bond and then discards it into a local.
- **All five coatings sound identical.** `AsmrAudio` never receives a
  `CoatingMaterial`; the per-material `f0`/`q`/`nModes`/`noiseRatio`/
  `crackleLambda` block is dead data. Chocolate should be one tonal SNAP and
  sugar glass a shatter — that is most of the reason to have five presets.

## 4. Hand verbs — the caliper works; touching is still expensive

The camera path is fully wired end to end and the signature gesture exists: open
your fingers around the stick and close them, and the wax cracks progressively
— measured through the shipped mapper, 0 -> 63 -> 189 -> 313 bonds and
0 -> 5 -> 39 -> 61 plates as the gap closes from 38.5 mm to 28.8 mm. Idle poses
are inert. `__butter.handProbe(tips, seconds)` drives the whole path from the
console without a camera.

Three defects were fixed to get there, and the first two were much worse than
the report suggested:

- **A hand anywhere in frame crushed the butter, every frame.** `widthAlong`
  returned the object's GLOBAL extent along the caliper axis, so a caliper laid
  near the stick's long axis compared a ~25 mm finger gap against 115 mm and
  clamped to full penetration. Nothing checked the fingers were near the object,
  because the infinite line through two fingertips passes close to it from
  almost anywhere. Measured: hand far left, above, below, or off right each gave
  four contacts at the full 12 mm cap. The single inert pose — fingers spread
  vertically across the 37 mm thickness — was the one the tests used.
- **A pinch threw the object instead of squeezing it.** A symmetric two-finger
  pinch drifted the centre of mass 33 mm in two seconds; per-stage centroid
  tracing put 12.6 of the 13.8 mm in `integrate`, so the body had been given
  170 mm/s of real velocity. The contact carried `prev` with the whole
  correction, which injects no velocity but also never REMOVES the momentum the
  material arrives with. Contacts now absorb the inward normal component the way
  the ground does, carry Coulomb friction, and opposed pairs declare themselves
  `balanced` so the group cannot translate the body. Drift 33.3 -> 3.5 mm.
- **The coating vanished in three tenths of a second.** Sustained fingertip,
  shipped configuration: single-digit open bonds at 0.20 s, ~430 of 444 by
  0.50 s, object barely moved. Structural, not mistuned — TIP_RELIEF weakens
  every bond beside an open one and opening a bond relieves nothing, because
  the plates are driven by the core and the core keeps pushing.
  `MAX_OPEN_PER_STEP` is the brake.

What is still true and still costs the player:

- **Lifting is fixed too, and it was never the material.** Traced frame by
  frame, the object tracked a 50 mm lift PERFECTLY to 30 mm with zero bonds
  open, then stopped dead — 31.5 mm is exactly `boundYTop` (50 mm) minus the
  stick's half-height (18.5 mm). It had reached the ceiling of the playfield and
  the hand kept pulling for 20 mm it could never have, grinding the held nodes
  into an invisible wall. Grips now freeze their reach at commit, from the whole
  BODY's extent, and `advanceGrips` clamps the request. Lift: 31.6 mm reached,
  1 bond of 444. Everything previously blamed on the material — that it was not
  force-limited (17.2 mm identical at forces 14, 40 and 120), that 20x the yield
  stress or 60 grip nodes barely helped — was the wall all along.
- **What "a press destroys everything" actually was, for the record.**
  `solveShapeMatch` bailed out for every plastic material, which deleted the
  lattice's only global restoring force and left the constraint set linearly
  unstable: one node displaced 0.2 mm at zero velocity, nothing touching, ran to
  1266 mm/s in 0.7 s. Fixed by keeping the attractor and letting its GOAL flow
  (Mueller 2005 s4.5). A 1 mm press went from 430 open bonds and 97 fallen
  plates to 3 and 0. Everything measured before that fix about presses, drift
  and shell loss was measuring the instability.
- **Depth is still refused entirely**, by design, and the caliper is honest about
  working in the screen plane. The open question is whether a usable depth cue
  exists — apparent hand span, MediaPipe world landmarks, a one-time
  calibration — that would let a hand hover without engaging at all.
- **Press smoothing is still frame-rate dependent.** `press += (target - press)
  * 0.2` lives in `currentContacts()`, which runs once per SUBSTEP, so a tap
  ramps 2-4x faster on a slow machine.
- **Two-hand twist is computed every frame and voided.**
  `OrientationAccumulator` has four passing tests and zero production callers.

## 5. Debris hardening

`RESEARCH-05 §6` lists these as required before tearing ships. One is a live bug:

- Sleep tolerances are at Rapier's defaults, where the allowed linear error is
  larger than the 0.9 mm plate thickness — so bodies never sleep and one sinks
  through the tray.
- The force-retire removes an awake body wherever it happens to be, visibly
  stopping plates in mid-air.
- Debris now has a kinematic **axis-aligned box** standing in for the stick so it
  rests against the object rather than sinking through it. That is a coarse
  stand-in for a deforming lofted superellipse, and it will read wrong once the
  object is routinely picked up and turned.

## 6. Tearing (M5) — DONE, and here is what it actually cost

Shipped in three stages, twelve gates in `src/sim3d/tear.test.ts`. Pull the stick
apart with two hands and it nucleates a crack at 1.7 s, about 24 mm clear of the
hands, runs it along a line, and parts into two spinning pieces 0.27 s later.
`__butter.tearTest()` reproduces it from the console.

The four things that made it hard were not the four things the plan predicted.

- **Per-component rigid damping was the whole ballgame**, as the plan said. One
  rigid (v_cm, omega) fitted over the whole node set makes two halves separating
  symmetrically look like pure deformation — v_cm and L are identically zero — so
  100% of the separation velocity was damped at tau = 71 ms instead of the rigid
  625 ms. The halves stopped 35 mm apart and two seconds later had fallen back
  THROUGH each other. Also `invert3` rejected a quarter-piece's inertia outright
  (det 2.1e-20 against a 1e-18 floor), so torn pieces would not tumble; the
  tensor is normalised by its trace before inversion now, det 0.032-0.036 at
  every piece size.
- **The crack front rule everyone writes first is self-extinguishing.** Defining
  a candidate as "shares a node with an edge that already broke" cannot work:
  severing an edge frees its endpoints to drift apart, which relieves everything
  still attached to them. Traced mid-pull, 57 edges stood over threshold and
  exactly 0 touched the front. The loaded material is 1-4 hops AHEAD, peaking at
  2-3 — the process zone — so the front is a BFS distance field over live edges.
- **Guards have to be anchored to material, not to space.** The grip halo was
  centred on the grip TARGET, which walks away from the body every frame during a
  pull, sliding the protection off the very material it protects. And the
  "never tears inside your own hand" gate was asked in world space, where it
  measured the parted halves being carried off rather than where anything broke.
- **An instantaneous criterion has no feel.** One frame over the line and the
  edge was gone, so a fingertip that grazed the threshold broke the lattice as
  surely as a hard pull (25 edges under an ordinary press). Damage now accrues
  Miner-linearly at (load - 1)/0.22 s and heals over 0.35 s, and crack tips give
  way 8x faster than intact material.

Things the plan expected that turned out not to matter:

- **Node duplication was never needed.** Constraint removal on a regular lattice
  plus union-find over live edges is enough; there is no splitting code.
- **17x5x5 was not too coarse.** The plan predicted a 16-quad staircase with no
  room for a neck. The measured break histogram is a clean bell centred on the
  middle layer — 3,26,90,130,109,72,35,14 — with 69% of the damage in three
  adjacent layers. The lattice was never refined and the tear does not read as
  a staircase.
- **Shell coupling is unnecessary.** The plan called for a core-edge to
  shell-bond map so the wax would crack along the tear. Measured: at the moment
  the core nucleates, 0 of 150 plates are still intact and 98 have already
  fallen. You cannot stretch a wax-coated stick to 1.5x its length and keep the
  wax on it, so the map would be dead code. The shell follows the tear anyway,
  through `sample()` being split-aware.

**The one number to watch:** the stick parts at 1.53x its rest length, and that
is stubbornly insensitive to everything that looks like it should own it —
EPS_BREAK across 0.45 to 0.20 moved it 1.59 to 1.49, tip relief across 5x moved
it not at all, and binding more material per hand made it *worse* (1.68x at 40
nodes). It is the model being self-consistent, not a knob being broken. A gate
holds it under 1.8x, because a 165 mm frame cannot contain a stick drawn out to
three times its length.

**Reachable with two real hands today.** `updateHandGrab` already opens one grip
per tracked hand (`HAND_GRIP_BASE + hand.index`) and the tracker runs at
`numHands = 2`, so two pinches pulling apart is the tear. What has NOT been
verified is the ergonomics: whether a player's hands can travel far enough, in
the plane the grab commits to, to reach 1.53x — the grab deliberately refuses
MediaPipe's z, so the pull is across the screen plane only. That wants a session
with a real camera, not another measurement in the console.

## 7. Nothing produces the artifact the product exists to produce

The premise is a viral-clip format, and there is no capture, no recording, no
screenshot and no share in any shipping path. `__butter.capture`/`save` is
DEV-only and POSTs to a Vite middleware that does not exist in a build. Because
the audio is synthesised, a screen recorder loses it unless the user knows to
enable tab audio — and audio is where most of the payload lives.

`MediaRecorder` over `canvas.captureStream()` plus a `MediaStreamDestination` tap
on the audio master is about a day, and it is the difference between a demo and a
distribution format.

## 8. Reward slow hands

Pleasant-touch response peaks at 1–10 cm/s. Richest sound and finest crack detail
should live in the slow band, with fast flailing giving a dull, muddy response.
Good for the mood, and it doubles as an anti-spam mechanic. Note this needs
`core.motion` plumbed to the audio engine first (§3).

---

## Cross-cutting, and nobody owns these

- **The repository is local only.** Git, CI and licensing now exist — PolyForm
  Noncommercial 1.0.0, and a GitHub Actions job running typecheck, tests and a
  production build — but there is no remote, so nothing is backed up off this
  machine and the CI has never actually run. Pushing is a publishing decision.
- **No determinism and no seed.** `Shell` accepts an injectable RNG and `main.ts`
  never passes one; `ShellSim.detach()` calls `Math.random()` directly. So there
  is no shareable crack pattern, no replay, no way for a user to report "this
  stick broke wrong", and no deterministic test of the detach path. Cheap now,
  expensive after tearing lands.
- **The privacy promise has no runtime backing.** `index.html` makes an explicit,
  load-bearing trust claim. The code honours it, but there is no camera-on
  indicator, no stop-camera control, and no way back to mouse except an
  undocumented `f` key. Once started the webcam runs until the tab closes. For a
  webcam toy this is the most reputationally sensitive gap in the build.
- **Vitest runs with no DOM environment**, so `main.ts`, `scene.ts`,
  `shellRenderer.ts`, `engine.ts`, `camera.ts`, `handTracker.ts` and `debris.ts`
  are never executed by any test. That is the wiring layer, and nearly every
  defect in this document lives there. The audio numbers above are a concrete
  casualty: there is no `AudioContext` in Node, so the EQ shape and the
  correlation figure can only be measured from the browser console via
  `__butter.audioResponse()` and cannot be regressed in CI. A hand-rolled biquad
  in the test would be worse than none — it would be asserting a second
  implementation's idea of the filter, not the one that ships.
- **Mobile is shipped for but not built for.** `index.html` sets
  `width=device-width, user-scalable=no`, yet every affordance is desktop:
  number keys, right-click, `pointerleave`, no `touch-action: none`, and a ~17 MB
  WASM + model download. The trend's audience is overwhelmingly mobile. This
  needs a written scope decision more than it needs code.
- **Accessibility is entirely absent** — no keyboard path to press or grab, no
  `prefers-reduced-motion`, no focus management, and no visual substitute for the
  audio in a product whose primary channel is sound.
- **`public/models/butter.glb` has no provenance.** 18.4 MB, unknown origin, no
  attribution, a printed wrapper resembling a real dairy brand, and it is copied
  into `dist/` on every build although no production code path can reach it.
  Headed for a Steam release, that is a trademark question, not a rendering one.

---

## Known gaps and honest caveats

- **`deformationRms` can return `Infinity` on a perfectly valid state**, and the
  same code path silently disables shape matching. `polarRotation` rejects any
  normalised `Apq` with `det <= 1e-9`; measured for `REAL_BUTTER` after a hard
  pull, with 0/256 cells inverted and volume within 0.3 % of rest. When it fires
  the object stops recovering its shape permanently, invisibly. Hours to fix, and
  probably the best value-per-hour item in this file.
- **The core unit tests run at `DT = 1/60` while the app runs at `PHYSICS_DT =
  1/120`**, so every test exercises a body ~3.8× more sagged than the shipping
  one — on a solver whose own docstring says the resting shape is a function of
  h. `settle()` was fixed for exactly this reason; `core.test.ts` was not. This
  is a prerequisite for trusting any threshold in that file.
- **Two "KNOWN GAP" comment blocks in `core.test.ts` are stale by an order of
  magnitude** and their thresholds are ~20× looser than reality. A regression
  back to the 90 %-walk-home failure the tests exist to catch would pass
  silently, and the comments actively mislead the next reader into re-debugging a
  solver that was fixed.
- **The momentum-conservation property has no regression test.** The comments
  assert per-stage centroid drift of 0.0000 mm; nothing asserts it.
- **The headline silhouette gate is still `it.skip`** although it now passes with
  24 % margin (5 mm press → 4.975 mm of pressed-node travel against a 4 mm
  threshold). It is the test that distinguishes this lattice from the
  displacement-map build it replaced.
- **`computeVertexNormals()` on the 11k-triangle core mesh every frame** is the
  single most expensive CPU item in the chain, measured around 0.5–0.8 ms.
- **No self-collision.** Nothing stops the lattice folding through itself;
  2 of 256 cells inverted at the peak of a two-grip pull. Tearing means thin
  folded sections, which is exactly the regime that inverts elements.
- **No z containment.** `solveBounds` handles ±x and +y only. A grip dragged the
  centroid to z = +492 mm and it stayed there. The mouse path is safe only
  because it pins a constant grab plane; any 3D input can push the object out of
  shot with no way back but `R`.
- **Nine preset fields have no consumer**: `rateCrossover`, `rateStiffening`,
  `dynamicYieldRatio`, `packMin`, `packMax`, `branchP`, `tortuosity`, plus the
  whole `appearance.ior`/`sssRadiusMm`/`sheen` group and the entire `audio`
  block. `rateCrossover` is documented in the presets as *the* kinetic-sand
  parameter, and rate stiffening is what would make a fast pull snap while a slow
  pull stretches — precisely the distinction a tear model needs.
- **Dead code**: `src/sim3d/srf.ts` (238 lines + 305 lines of tests) and
  `src/input/mouseInput.ts` (117 lines) are imported by nothing. `mouseInput.ts`
  is worse than unused — it documents the *opposite* binding to the one `main.ts`
  implements, so it is a trap. `ShellSim.parent` and `Shard.component` are
  allocated, initialised and never read.
- **The mechanical coating parameters are still estimates.** `epsFail`,
  `weibullM` and `branchP` came from a partial source after the coating research
  agent died twice on API errors. The cheapest fix is empirical: buy a butter
  squishy, wax and chocolate, film the cracks at 240 fps, and fit from footage —
  which also produces the audio reference recordings.
- **`ButterScene.dispose()` leaks on every rebuild** — it strands `coreMaterial`,
  the tray geometry and its material, then constructs a fresh `WebGLRenderer`
  over a canvas that already owns a WebGL2 context. `rebuild()` runs on every `R`
  and every coating switch, which is the main way the toy is exercised.
