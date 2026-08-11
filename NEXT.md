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

## 1. Big pieces — diagnosed properly, designed, not yet built

A sixteen-agent design pass settled this. The plan is in `docs/RING-PLAN.md`,
kept verbatim; **it is the first task to dispatch.**

**What is actually wrong.** The crack does not fail to travel far enough — it
opens a MESH rather than a curve. Measured: 84 open bonds forming 117 junctions,
7 curves and 40 independent cycles, and not one of those cycles encloses a
region. Ten plates end with every bond open while the crack never once closes on
itself. It eats plates from the inside instead of drawing a line around them.

**The graph was never the constraint**, which inverts what an earlier note here
claimed. Hand-opening exactly the 14 boundary bonds of a real 6-plate blob during
a squeeze detaches all six. The boundary-to-internal ratio IMPROVES with size —
3.90:1 at K=3, 1.70:1 at K=6, 0.93:1 at K=12, 0.66:1 at K=20 — so cost per plate
freed falls from 3.8 bonds to 1.5. The graph rewards big sheets.

**The fix is to track the region, not the curve.** A ring carries the piece it is
cutting; its front is the whole boundary of a connected plate set, closed by
construction. It grows toward `flakeAreaMm2` — a field authored in every coating
since the material system landed and read by nothing — and opens its own boundary
with `share = 1 - open/total`, which is a statics identity rather than a knob: the
survivors of a part-cut ring carry what the whole ring carried, so the cut
crosses ground a tip front died on.

**Partially implemented and reverted.** The ring reached 3-4 plates at 447-495
mm2, stable across four layout seeds at 8 and 12 mm, with light presses still
chipping — but it skipped three of the plan's own safeguards (girth cap,
zombie-seed fall-through, compound release body) and left three gates red. The
tree is back at the last green state deliberately.

**Two measurement rules the plan establishes, and they matter more than the
design.** First, the metric is *largest coherent single-step release* — plates
that leave on the same step AND are adjacent in the bond graph — not "largest
surviving non-main component". On the same tree those read 1-3 and 1. Every
previous session in this repo measured the wrong one, including twice by me.
Second, piece size is strongly seed-dependent: 6, 20, 6, 7 at one setting. Any
single-seed number is noise. A "23 plates" figure quoted earlier here was exactly
that.

**Refuted, so nobody spends the afternoon on it.** Making TIP_RELIEF directional
— full ahead of the crack, none to the flanks — takes open bonds from 147 to 62
and the largest piece from 3 to 1. A counterfactual with TIP_RELIEF at zero
still gives a largest piece of 1, so it is not the cap either way. And widening
the tip front to four candidates with load-aware ranking, which sounds like the
obvious fix and is what the tree currently carries, measures 1-2 plates typical
with a runaway tail of 15 at 12 mm.

## 1z. The original notes## 1z. The original notes, kept because parts still hold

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

## 2. The look pack — done except for what the augmented mode forbids

Tone, environment and shadows landed earlier; the pour is now finished too.
`__butter.look()` reads **100.7** against a range gate of 90, past the 93.1 it
managed before any of this.

What was fixed here, each found by measuring rather than looking:

- The wax had **silently lost its pour texture entirely**. `addGrain` assigned
  over `material.onBeforeCompile`, which is a single slot the shell already
  used, and a shader that has lost a feature still compiles perfectly. Caught
  only by asking the compiled source whether `float thickness` survived.
- The **drips ran across gravity** — 9 cycles along the 115 mm stick against
  22.5 around it, stretching every run into horizontal bands that read as
  machining marks. The comment above it claimed the opposite. Now 40.5 to 5.
- The **pour noise jumped at the v = 0/1 seam**, which lands on the front
  centreline pointing at the camera. The lattice now wraps with its own period.
- The **pour bent no light**. Mikkelsen's derivative bump needs no tangent
  frame; scanline neighbour variation goes 0.41 → 5.06 → 9.88 across the relief
  range, and it is a uniform so that stays measurable.
- The **pour moved no geometry**. The same field now runs in the vertex stage:
  at 12 mm of swell the silhouette's top edge spreads from 8 px to 19 px, and
  the shipped 0.8 mm is deliberately sub-pixel, which is the research's
  ±0.35–0.5 mm.
- The **studio backdrop had gone see-through**, because asking for an alpha
  buffer for the augmented mode flips three's default clear alpha to 0.

Still open, and the first one is a decision rather than a task:

- **No post-processing chain, and it stays out.** Every stock pass composites
  onto an opaque buffer, and the mode that ships needs the framebuffer
  transparent so the room shows through — a `RenderPass` would fill the
  player's kitchen with grey. That takes GTAO, bloom, depth of field and
  vignette with it. Reopen only with an alpha-correct chain, and weigh it
  against the fact that AO on a 1 mm crack gap is invisible against a live
  camera image anyway.
- **The contact-darkening gate is stale, not failing.** It reads 10.2 against a
  gate of 40 because the shipped configuration floats at zero gravity, measured
  13 mm clear of the tray. There is no contact to cast a shadow into.
- **The backdrop is a flat constant colour** meeting a hard tray edge 69 % up
  the frame. Only visible in the studio mode now, which is the debug view.

### The authored model — its shape is in, the asset is not

324k triangles, 166k vertices, four 2048-square maps, 19 MB, against a core mesh
that has to be CPU-skinned to the lattice every frame and whose UVs do not
correspond to the asset's. It does not ship, and it does not need to: fitting
|y/h|^n + |z/d|^n = 1 to 1446 of its vertices within 2 mm of mid-length gives a
corner exponent of **5.55**, and that is now what `stickGeometry.ts` uses. Its
half-extents had already come from the same model; the corner was the last of
its shape to arrive.

Taking it needed the plate layout to change first. Area-weighted seeding and
Lloyd relaxation both push toward EQUAL cells, so one plate could straddle a
whole corner — extent in mm across 150 plates on a 4 mm coating, before:

| exponent | min | median | p90 | max |
|---|---|---|---|---|
| 4 | 1.23 | 2.32 | 3.80 | 6.14 |
| 4.5 | 1.23 | 2.20 | 3.83 | 8.23 |
| 5.55 | 1.23 | ~2.2 | ~3.8 | 9.17 |

The flats never moved; only the worst plate grew, past the 8 mm cap. Seeding is
now weighted by how fast the surface normal swings — a curvature stand-in that
assumes nothing about the section's formula, which matters when the exponent is
the thing changing — and the weight goes into the Lloyd centroid too, or
relaxation erases it between passes. Real poured wax cracks into smaller facets
over an arris, so this is the physical answer as well as the numerical one.

One result ran against expectation: denser arris seeding made the ductile-coating
fatigue gate BETTER. Swept at 5.55, damage after twenty presses on soft wax
failed at density 0.8 and 1.4 and passed at 2.2. Smaller plates over a corner
each carry less strain, so concentrating them there relieves the population.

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

Both remaining items are now done, and the anticipation tell only worked once
the question changed.

The brief asked to PREDICT a crack 1500–750 ms ahead, on the research finding
that tingles are anticipated from that window. That cannot be built here and the
attempt is worth recording rather than quietly dropping: fracture is
Weibull-scattered and no candidate signal gave a usable lead at that horizon.
What does work is sonifying the state instead. `ShellSim.peakLoad` and
`strainedCount` report how close the worst intact bond is and how many are
working — both were already being computed inside `evaluateBonds` and thrown
away — and wax under load genuinely creaks before it snaps, so tension rises
into the crack rather than the crack arriving out of silence.

Calibrated against the shipped mapper, not taste. A settled shell measures 8e-6;
a caliper squeeze runs 3.43, 3.65, 1.72, 1.41, 1.22 as the gap closes. Full
scale at load 1 — which looks right, since 1 is a bond at its threshold —
pinned the entire squeeze at maximum and made the tell a switch.

## 4. Hand verbs, and the augmented room

The butter now lives in the player's own room by default: the webcam image fills
the frame, the stick is composited over it, and an open palm held for 0.55 s
calls it into your hand. All four verbs are reachable and measured through the
shipped path — hover 0 bonds across five idle poses, squeeze 0 -> 158 -> 209
bonds and 23 plates as the gap closes, lift 31.6 mm at 0 bonds, tear two pieces.

Alignment needs no calibration and gets none: landmarks arrive in normalised
image coordinates, the video fills the viewport, and contacts are placed by
raycasting the object's plane through those same coordinates. The lens sets SIZE
only, and that was an assumption — hands 0.5 m out in a 60-degree view, so a
577 mm frame in which a stick covers a fifth of the width. It is now a
measurement: hands 0.6 m out in a 68.5-degree view, an **817 mm frame in which
a stick covers 14 per cent**. See "The butter was twice the size it should be"
below; note also that the paragraph above described 577 mm while the shipped
constant framed 414, so neither number was ever what the app drew.

What the room broke that the studio had been hiding, all now fixed and each
found by measuring rather than by looking: `solveGround` kept a floor under an
object with no tray (a body summoned 30 mm low was shoved to +13 mm); the debris
world kept a 1 x 1 m slab at tray height, so wax would have settled in mid-air
(probe body: rests at -29.5 mm in the studio, falls past -122 m in the room);
the lighting rig stayed studio-lit over somebody's kitchen, and did not restore
itself on the way back out; and the summoning pose left the caliper armed, so a
hand relaxing after the gesture crushed the butter on arrival.

The room is also measured back INTO the render, twice over: `estimateRoomLight`
drives the rig's gain, colour cast and key bearing off the frame, and
`estimateGrain` mixes the camera's own sensor noise into the object so it is not
conspicuously cleaner than everything around it.

Still open, and only a camera can close them:

- ~~**Scale.**~~ **Closed by a camera** — see "The butter was twice the size it
  should be" below. `AR_DISTANCE` and `AR_HORIZONTAL_FOV` in `render3d/scene.ts`
  were and remain the only knobs, and position was not touched to fix size.
- **The summon threshold.** `handOpenness` fires above 2.15 held 0.55 s; on
  synthetic poses a flat palm is 2.4, relaxed 1.9, a fist 1.2, but the real
  tracker's world landmarks may sit elsewhere.
- **Whether hands travel far enough to tear.** The augmented frame is 817 mm
  rather than 165 mm — and note that this bullet said 577 mm while the shipped
  constant framed 414, so it was never describing the app. 817 makes the 1.53x
  stretch far more reachable than either, but nobody has done it on a camera.
- **Contact shadow.** There is none in the room, because there is nothing to
  receive one. Correct for an object floating in front of you; worth revisiting
  if it reads as pasted on.
- **`GRAIN_GAIN`.** The 32x18 downsample averages about 20x20 source pixels per
  sample, so the measured figure is far below the per-pixel noise a viewer sees,
  and 14 is a reasoned guess at putting it back rather than a measurement. Judge
  it against a real sensor.

Still true regardless of room:

- **Press smoothing is frame-rate dependent.** `press += (target - press) * 0.2`
  lives in `currentContacts()`, which runs once per SUBSTEP, so a tap ramps
  2-4x faster on a slow machine.
- **Two-hand twist is computed every frame and voided.**
  `OrientationAccumulator` has four passing tests and zero production callers.

## 4b. The butter was twice the size it should be — fixed, and the docs were wrong too

The first thing a real camera closed. Two hour-long recordings of an actual
session were measured frame by frame.

**The measurement.** Rendered stick length over hand length came out at **1.21**
(1.12-1.29 across three frames) where the physical truth is
115 mm / 190 mm = **0.605**. That is **2.0x oversized**, not the 1.7x anyone had
guessed. Hand length is the weak link there — the wrist crease is a judgement
call at ±25 px — which is why three frames were taken rather than one.

**A cross-check that never touches the hand, and it agrees.** The render covered
**540/1918 = 28.2 %** of the viewport in video A and 27.9 % in video B. The
shipped `AR_DISTANCE = 0.5` and `AR_HORIZONTAL_FOV = 45°` frame
2·tan(22.5°)·0.5 = **414 mm**, in which 115 mm is **27.8 %** — predicting 533 px
against 540 measured, **+1.3 %**. So this was never a rendering bug: the
renderer was doing exactly what the two constants asked, and the constants were
wrong. Inverting the same arithmetic on the hand (190 mm at 376-438 px) puts the
real frame at **766-867 mm**.

**The fix, which is two numbers.** `AR_DISTANCE` 0.5 → **0.6 m** (the owner
works at about 60 cm out in both recordings) and `AR_HORIZONTAL_FOV` 45° →
**68.5°** (an ordinary laptop-webcam figure, and what 816 mm at 0.6 m implies).
That frames **817 mm**, mid-band of the measured 766-867, in which a stick is
**14.1 %** instead of 27.8 % — a **1.97x** shrink against the 1.85-2.09x the
hand asks for. Nothing else moved: not the object, not the mesh scale, not the
camera except through those two constants.

**The documentation described a third frame that never shipped.** `README.md`
and §4 above both said "577 mm at 60°" while the code held 45°/414 mm. Neither
number was the app's, and neither was the measured 766-867. Both are corrected.

Gated in `render3d/scene.test.ts` against `arFrameWidthMm()` and
`stickShareOfFrame()`, which read `applyLens`'s own arithmetic rather than a
second copy of the formula — a gate against a copy would have passed happily
while the renderer framed 414 mm.

**Measured on the actual render, not only on the arithmetic.** In room mode at
1280x720, the object's opaque pixels segmented out of a transparent frame — the
same measurement the recordings took, alpha instead of colour. The "before" is
the old constants reproduced through `overrideView`, whose four parameters are
the whole of what `applyLens` sets:

| | camera | rendered width | share of frame |
|---|---|---|---|
| before, 45° at 0.5 m | z 0.500, fov 26.23 | 360 / 1280 px | **28.13 %** |
| after, 68.5° at 0.6 m | z 0.600, fov 41.91 | 182 / 1280 px | **14.22 %** |

28.13 % against the **28.2 %** measured off video A independently — 0.07
points apart, so the emulated "before" really is what shipped and what the
camera saw. The shipped share now reads 14.22 % against 14.08 % predicted,
+1.0 % relative, the balance being the wax shell standing proud of the core.
Shrink **1.978x** measured against 1.973x predicted.

`__butter.angles('ar-scale-before'/'-after')` — sixteen captures, sixteen
distinct MD5s, so the repaired `angles()` is still rendering eight viewpoints
rather than eight copies of the front. The object is intact from every side;
a lens cannot deform geometry and did not. **Do not read a size change off
those files**: `angles()` takes its orbit radius from the current camera, so
its captures also carry the 0.5 → 0.6 m move at a fixed per-view fov, which is
a 1.2x tool artefact and not the 1.97x fix. The fix is in the locked-off view,
in the table above.

### What the wider frame collides with — published, NOT fixed here

Widening the lens does not move anything, but it changes what a world
millimetre is worth on screen: `handContacts.ts:457-460` raycasts normalised
image coordinates onto the object's plane, so the same hand gesture now drags
the object **1.973x further in world mm**. Every constant pinned in world mm is
therefore now a different fraction of the picture. Measured by building both
cameras and raycasting them (three.js, viewport 1918x1080):

| pinned in world mm | value | % of half-frame before | after |
|---|---|---|---|
| room wall `boundX`, `main.ts:463` | 320 mm | 154.5 % | **78.3 %** |
| `RECALL_DISTANCE`, `main.ts:560` | 160 mm | 77.3 % | 39.2 % |
| tear hand span, half of 239 mm | 119.5 mm | 57.7 % | 29.3 % |

**One of these is a defect now.** The room wall used to sit half again beyond
the edge of the picture, so the object left the frame before it could reach it.
It now sits **inside** the picture at 78 % of the way out — an invisible wall
the player can push the butter into and watch it stop dead with a quarter of
the screen still to go. `boundX` wants to be at least 0.41 to clear the frame,
and probably ~0.45 for margin.

The other two shift but are not broken: recall becomes available at a shorter
screen travel (still gated on an open palm as well), and tearing gets easier,
which is the direction §4 above already wanted.

All three live in `main.ts`, which this task did not own — hence published
rather than changed. Whoever takes `main.ts` next should take `boundX` with it.

## 5. Debris hardening — the live bug was not live

`RESEARCH-05 §6` predicts that Rapier's default tolerances, being sized for
metre-scale bodies, leave an allowed linear error larger than a 0.9 mm plate is
thick — so bodies never sleep and one sinks through the tray.

The first half is true and is fixed: `integrationParameters.lengthUnit` is now
0.01 rather than 1, which takes the allowed error from 5 mm to 0.05 mm.

The second half does not reproduce, and the numbers are worth keeping so nobody
chases it again. A single plate dropped on the tray sleeps at 0.62 s with the
default unit and 0.85 s with the corrected one, resting 0.33 mm above it either
way. A 24-plate pile settles with all 24 asleep and none below the tray at both
settings. What the fix actually buys is contact accuracy: deepest penetration
0.048 mm → 0.021 mm.

Still open from that list:

- The force-retire removing an awake body wherever it happens to be. Reading the
  code, `makeRoom` already skips anything above `trayY + ALOFT`, so it only ever
  retires bodies that have landed — this may be stale too, but it has not been
  measured under a genuine overflow.
- Debris stands the object in as a kinematic **axis-aligned box**, which is a
  coarse stand-in for a deforming lofted superellipse and will read wrong now
  that the object is routinely picked up and turned.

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

## 7. Capture — done

`V` records the room and the object as one mp4 with the sound in it. The audio is
tapped after the limiter, so a clip carries the same glue and ceiling as the live
mix; the picture is composited rather than taken straight off the canvas,
because in the augmented mode that canvas is transparent and its stream alone is
a butter-shaped hole. mp4 first where the browser allows it, since a webm lands
in a message thread as a file half of phones will not play inline. A silent
recording — the audio context has not been started by a gesture yet — says so in
the indicator rather than being discovered afterwards.

## 8. Reward slow hands — done

`AsmrAudio.touchQuality` rises across 1–10 cm/s, the band pleasant-touch
afferents fire hardest in, and falls away above it, halving per doubling to a
floor of 0.15. The squelch bed used to grow with speed all the way up, so the
loudest the toy ever got was somebody shaking it; now that is the quietest thing
you can do with it that is not standing still. The floor is deliberate — full
silence reads as a broken toy rather than as a reprimand.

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
- **The release metric now has one implementation and a measured baseline.**
  `src/sim3d/releaseProbe.ts` is the only place "largest coherent single-step
  release" is computed, and `docs/RING-PLAN.md` §1a carries its sixteen-cell
  table on three trees plus the 1/120-vs-1/60 column. The headline: RING-PLAN's
  §1 table reproduces exactly at `bd6965a` and does not describe HEAD, because
  `b370880` reverted the ring but not `d4f74fc`'s front widening. Quote the
  table, never a single seed — at 8 mm the four seeds read 5, 9, 20, 6.
