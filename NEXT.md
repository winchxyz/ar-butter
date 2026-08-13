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

## 0a. The genre change, built — and the two things it leaves open

The owner decided on 2026-08-12 that the product is a studio scene, not a
composite over the player's room: butter on a table seen from above, the webcam
a service inset in a corner, the player's hands drawn into the scene. Built
2026-08-13. Read `HANDOFF.md` for the decision; this is what it cost and what
it did not cover.

**What shipped.** Choosing hands opens the table (`A` still goes to the room).
The shot is 45° above the table at 0.242 m on the **same measured lens the room
uses** — that unification is the point, because a studio with its own field of
view is how the drawn hand came to be a third of the butter's size with nothing
failing. The table plane went 0.5 → 1.2 m so its corners leave the picture. The
solid hand moved out of the camera panel onto `#hand-layer`, a full-viewport
canvas that draws in **both** modes; the panel keeps the wireframe at 240 px,
which is the right picture for "am I tracked" and the wrong one for "where am I
reaching".

**Measured, end to end through the shipped drawing, with a recorded hand:**

| | old studio shot | now |
|---|---|---|
| butter : hand, on screen | 4.05 | **1.79** |
| butter, % of viewport width | 88 | **38.7** |
| `look()` p5–p95 (gate 90) | 93.7 | **97.7** |
| `look()` contact (gate 40) | **10.0** | **62.1** |
| hand painted, % of viewport | 2.98 | 2.98 (unchanged — it is NDC-mapped) |

The drawn fingertip lands on the pixel the contact is computed at, and that is
now gated twice: as arithmetic in `handSkeleton.test.ts`, and as alpha sampled
off the live layer by `__butter.drawHands`.

**Open, and both are honest consequences rather than bugs.**

1. **The size gesture is unreachable in the mode that ships.** `distanceForPalm`
   and the summon dwell are the size knob, and `applyObjectDistance` is a no-op
   outside the room — so the shot's 1.5 is fixed and "поставить масло дальше или
   ближе" has no expression on the table. The mechanism it needs is not the same
   one: in the room the OBJECT moves along the view axis, and on a table that
   lifts it off the table. Moving the table with it, or dollying the locked-off
   camera, are the two candidates and they are not equivalent — the camera one
   is a motion-sickness vector in a toy whose audience is trying to relax.
2. **"Filling most of the screen" is still not what it does, and cannot be for
   this stick.** The genre sentence asks for a screen-filling slab AND hands on
   the table beside it. A real hand spans 22–25 % of the frame; a 115 mm stick
   filling 70 % of that frame is a size ratio of 3.0, and the caliper is dead by
   2.0 because a hand cannot straddle something wider than itself (the sweep is
   above `SIZE_NEAR_M`). 1.5 is the peak and 1.8 is the top of the band. Going
   past it needs a **bigger object** — a block rather than a domestic stick —
   or the thumb-against-palm grip §4 already names, not a nearer camera. That
   is a product decision and it is the owner's.

---

## 0. The ten-second coat — measured, split and fixed

HANDOFF's item 2 was "the coating is a ten-second resource and then the toy is
inert", with a prime suspect (`disturb` fires on any contact above 0.05 m/s) and
a headline of "the test rig sheds 3 plates where the live app sheds 84".

**The headline compared two different quantities.** 84 is a TOTAL fallen count
off the HUD; 3 was `releaseProbe`'s LARGEST SINGLE-STEP RELEASE. On the same
quantity the old rig sheds 14–30 of 150 in a 2 s squeeze. The gap is real but it
is between two DRIVE LOOPS, not between two shells: `releaseProbe` steps
`core.step` then `sim.step`, and `main.ts:814` runs `disturbDebris` between them.

### The rig that reproduces it — `src/sim3d/playProbe.ts`

Five things had to be right before the live number came out, and each was worth
a plate count on its own:

| | value | source |
|---|---|---|
| plates | **90**, not 150 | `main.ts:50`, and the HUD in both recordings |
| caliper depth | **12 mm** | `handContacts.ts:283`, `min(MAX_DEPTH*2, …)` |
| contacts | **4** — two opposed pairs | `CALIPER_PAIRS`, thumb+index AND thumb+middle |
| shake | **6 mm at 10 Hz** | CAMERA-01 Q4 (25–32 px) and Q2 (10 Hz) |
| the hand moves | wanders 40 mm, squeezes every 3 s | CAMERA-01 Q7 |

The rig also has to **follow the object**: the core is plastic and keeps its
dent, so a rig reaching for `DEFAULT_STICK`'s analytic half-extent stops touching
the thing it is squeezing. Missing that read 12.5 plates left where the correct
rig reads 45.8.

**Reproduced: 78.5 of 90 gone in ten seconds (76, 82, 75, 81 by layout) against
the recordings' 84, and 88.0 in sixty against their 84 with the counters frozen.**

### Did the ring router make it worse? No — it made it better

The recordings predate the ring: the majority cling rule landed in `501e6e8`
(08-10) and the ring in `5f686e3` (08-10 23:48), which reached `main` only on
08-11. So the 84 was measured on a tree that had the rule and not the ring. That
tree is `85492bb`, and the same rig runs on it — hard wax at 90 plates,
adhesion 0.35, `GAP_TO_FALL` 1.5, `PICK_SPEED` 0.05:

| ten seconds, four layouts | pre-ring `85492bb` | today's `main` |
|---|---|---|
| gone, pick path on | **86.5** (86, 85, 88, 87) | **78.5** |
| gone, pick path off | **65.5** | **27.5** |

The recorded 84 sits between them and nearest the pre-ring tree, which is what
you would expect if that is the build the owner was running.

**HANDOFF's note that the ring "makes item 2 worse, not better" is refuted.** It
more than halved what comes off unaided — 65.5 plates per ten seconds to 27.5 —
because a mesh perforates plates individually and they drop freely, while a ring
cuts a coherent piece that then has to open a gap and lose its cling majority
before it can go. The worry that big pieces plus the majority rule would invert
and accelerate the spend is real arithmetic (it is worth 8 plates in ten
seconds, measured below) and it is swamped by the effect going the other way.

### The split, at that reproduction point

Two independent switches, `pickRule` and `ClingHold`, both on `ShellSim`:

```
neither switch          19.5 plates gone in 10 s
+ (b) the cling rule    +8.0    -> 27.5
+ (a) the pick path    +59.0    -> 78.5
both                            -> 78.5
interaction            -8.0     (a) absorbs (b) exactly
```

**(a) is the whole of it, and (b) contributes nothing while (a) is running** —
`disturb` clears `cling` before detaching, so the release rule never gets asked.
The curator's second suspect is real arithmetic and costs 8 plates in 10 s, but
it is invisible behind the first.

**The mechanism inside (a) is aliasing, not speed.** `main.ts:770` divides the
change in contact position by one 120 Hz step while landmarks arrive at 10 Hz, so
a fingertip that is merely shaking hands the pick path 0.72 m/s once every twelve
steps — and `disturb` then took EVERY cracked plate within `radius * 1.6` =
17.6 mm. With the shake switched off and everything else identical the pick path
fires on **zero** contact-steps of an ordinary squeeze: the caliper closes 12 mm
in 0.4 s, which is 0.030 m/s. Every pick in the live app was a sampling artefact.

### What changed, and what it cost

All in `shellSim.ts` and `presets.ts`; `main.ts` was not touched.

- **`disturb` judges the AVERAGED velocity**, over `PICK_VELOCITY_TAU` = 0.5 s,
  not the value of one call. A shake is zero-mean and reads ~0.023 m/s; a stroke
  reads 0.150. Two earlier attempts are recorded in the file because both are
  obvious and both died on measurement — raising `PICK_SPEED` cannot work at all
  against a 0.72 m/s spike, and requiring net displacement from a low-passed
  anchor has no stable value (20 mm still picked 29 plates a minute, 24 mm killed
  the gesture).
- **`PICK_SPEED` 0.05 → 0.09**, because on the corrected quantity a squeeze plus
  a shake is ~0.053 and clears the old line. Closing two fingers on something IS
  motion; the separation available is 0.053 against 0.150.
- **One flake per pick**, the nearest, paced by `PICK_SPACING` = 12 mm — one
  plate. A severed piece still leaves whole, which is what `release` is for.
- **Every released piece must have visibly parted**, single plates included. The
  exemption was where most of a session's coat went, and it costs the sheet
  nothing: `largestRelease` at 8 mm reads the same either way.
- **`GAP_TO_FALL` 1.5 → 2.0 mm** and **`HARD_WAX.adhesion` 0.35 → 0.45**, both
  swept with their numbers in the file. 3.5 mm and 0.55 both measure better on
  lifetime and were rejected for taking `largestRelease` below the gate.

**Lifetime, four layouts, sixty seconds of play: 2.0 plates left → 45.8**
(1, 0, 3, 4 → 47, 46, 42, 48). Ten seconds: 11.5 → 62.5. The 8 mm release gate is
unmoved at 5, 9, 4, 6.

### Built to survive the hand rewrite

`hand-body` is replacing up to twelve independent fingertip spheres with a
capsule rig expected to produce fewer than six, so nothing here may be tuned
against today's contact count. Nothing is, and there is a gate that says so
rather than a promise: `PICK_SPEED` applies to a fingertip's own averaged
velocity, `PICK_SPACING` is a plate width, `MAX_PICK_ANCHORS` is a ceiling above
both models.

**The averaging window is the one constant that had to be chosen for this**, and
it is why it is 0.5 s and not 0.35. A shake's running average is a random walk,
so a spurious pick is a tail event — once per fingertip, so more fingertips means
more rolls of the same dice. Plates picked during a twenty-second shaky hold:

| `PICK_VELOCITY_TAU` | 1 pair | 2 | 3 | 4 | deliberate stroke |
|---|---|---|---|---|---|
| 0.35 s | 0 | 0 | 2 | 9 | 8, 2, 3, 12 |
| **0.50 s** | **0** | **0** | **0** | **0** | **1, 2, 3, 3** |
| 0.70 s | 0 | 0 | 0 | 0 | 0, 0, 1, 0 — gesture dead |

0.35 would have passed today and broken the moment the hand changed size.

For the record, the leak at 0.35 is NOT `disturbDebris` mis-matching fingertips:
feeding `disturb` each contact's true velocity by index — which the app cannot
do, and which the rig can — gives exactly the same 2 and 9.

**`LIVE_HAND` in `playProbe.ts` is the rig's model of a hand and it is
provisional.** Its `pairs: 2` and `jitterMm: 6` describe `handContacts` as it is
today. When the capsule rig lands, that object is what needs revisiting — not the
constants in `shellSim`.

### Published, NOT fixed — it belongs to the contact path

**The shake is a 10 Hz hammer, not only a harvester.** A 6 mm landmark step is
6 mm of contact DEPTH as much as 6 mm across the coat, because
`handContacts.ts:283` makes depth a function of finger separation. So a hand the
player believes is holding still is poking the object several millimetres deep
ten times a second, and the release rule answers whatever the pick path does.
Measured, worst layout, thirty seconds of light hold: the pick path now takes
**0**, and the shake still costs **2** plates through that other route. A gate in
`playProbe.test.ts` holds it at ≤ 6 so it cannot get worse. Fixing it means
smoothing depth in `handContacts`/`main.ts`, which this chat did not own.

---

## 1. Big pieces — BUILT, and this heading said otherwise for too long

**It is built, it is gated, and this section spent an unknown number of sessions
telling readers it was "not yet built" and "the first task to dispatch".**
`HANDOFF.md` had it right — "this is BUILT, do not dispatch it again" — and this
file contradicted it; a chat that trusts the backlog over the handoff loses the
afternoon. Checked rather than read: `shellSim.ts` carries `GIRTH_CAP` and
`flakeTargetMm2`, exports `share`, `debris.spawnCompound` exists with its own
tests, `releaseProbe.ts` is the instrument, and `ring.test.ts` is eleven green
gates. Measured, at the shipped tree:

- **5, 9, 20, 6 plates** severed in one coherent step at 8 mm across four layout
  seeds, against 2, 2, 2, 2 before the ring — single chips at every depth.
- **444 mm²** released against the 400 the coating asks for, from a 207 baseline.
- the girth cap holds a hard 12 mm squeeze to **15, 16, 6, 7** plates of 150,
  where an uncapped ring wraps the tube and takes 44-62.
- a light 4 mm prod still only chips: **1, 1, 2, 2**.
- rings are closed curves with no open bond inside them, on every seed.

What follows is the design record. It is worth reading for the diagnosis and the
two measurement rules, which still hold; ignore its status claims.

The one question this section used to leave open is also answered: **§1's table
reproduces to the digit at `bd6965a` and does not describe anything later.**
`b370880` reverted the ring but not `d4f74fc`'s front widening, which roughly
doubled open bonds at every depth. And §1 understated the runaway it warns
about — `bd6965a` already reached 22 and 25 plates on two seeds at 12 mm, which
§1 does not mention because it quotes one seed.

**Two cautions I wrote here have since been refuted, and both are worth keeping
as examples.** I claimed the ring made the ten-second coat worse, on the
reasoning that bigger pieces spend the same budget: measured on `85492bb`, the
tree with the majority-cling rule and without the ring, the coat sheds 65.5
plates of 90 unaided against 27.5 with the ring — it more than HALVED it. And I
flagged the cling-rule inversion as the thing to watch; it is real and worth
about 8 plates in ten seconds, against the pick path's 59. The thing I nearly
missed dominated the thing I flagged.

`docs/RESEARCH-06-squish-material.md` reframes the whole quantity: in the
reference footage the wax never leaves the object at all, so "plates still
attached at sixty seconds" measures something the material does not do.

A sixteen-agent design pass settled the original problem. The plan is in
`docs/RING-PLAN.md`, kept verbatim.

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

**~~Partially implemented and reverted.~~** That was true of one attempt, which
reached 3-4 plates at 447-495 mm² but skipped three of the plan's own safeguards
(girth cap, zombie-seed fall-through, compound release body) and left three
gates red. All three safeguards are in the tree now and all three gates are
green — see the heading above.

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
- **~~The contact-darkening gate is stale, not failing.~~ REFUTED, and it was
  measuring the camera.** The claim here — and in `HANDOFF.md` — was that it
  reads 10.2 against a gate of 40 because the object floats 13 mm clear of the
  tray, so there is no contact to cast a shadow into. The float is real
  (`trayYFor` puts the tray at −31.4 mm under a body whose underside is at
  −18.4 mm; measured live, not inferred). It is not what the gate was reading.
  Swept live at a fixed distance, changing nothing but the eye's elevation:

  | elevation | p5–p95 | contact |
  |---|---|---|
  | 12 (as shipped) | 93.7 | **10.0** |
  | 30 | 99.1 | 65.3 |
  | 45 | 98.0 | 65.0 |
  | 60 | 96.8 | 63.7 |
  | 75 | **71.6** | 63.0 |
  | 88 | **33.0** | 62.1 |

  Same float at every row. The shadow was always being cast; from 12° the
  object stood between the camera and its own shadow and hid it. Habit 4, and
  the gate was right for three months while the explanation beside it was
  wrong. The other half of the sweep is new: past 60° the form gate collapses,
  because the overhead softbox lights the top face flat and a top-down view
  sees nothing else. **"Seen from above" has a ceiling as well as a floor.**
  The studio now stands at 45° and both gates pass — 97.7 and 62.1.
- **~~The backdrop is a flat constant colour~~ meeting a hard tray edge 69 % up
  the frame. Gone with the genre change:** the studio looks down at the table
  and never sees a horizon, and the tray is 1.2 m so its own corners are
  outside the picture. The background colour is still there and is now only
  ever seen past the table's far edge in `angles()`.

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
calls it into your hand.

> ⚠ **EVERY CALIPER COUNT IN §4, §4b AND §4c WAS TAKEN ON A BROKEN HARNESS AND
> IS BEING RE-TAKEN.** `replayCapture` advanced the model to detection `i+1` and
> then sampled at times between `i` and `i+1`; `sample()` clamps age to zero, so
> every sample came back with the hand freshly updated. Measured on the owner's
> own fixture at a 400 ms feed: all 1775 hand samples read confidence exactly
> 1.0, where the live model drops the hand for nearly half of every gap. **The
> harness never once exercised the delivery path.** The shapes of the
> conclusions mostly survive; the numbers mostly do not — a jaw headline of
> `ready` 48 → 301 and `squeeze` 0 → 72 is really 55 → 162 and 2 → 4, and the
> closure filter that "removed the orange bursts outright" takes them from three
> to one. Do not quote a caliper figure from these sections until the re-take
> lands. `deliveredError` in the same file always did it correctly, which is
> what makes this a bug rather than a convention.

**This section used to open by saying all four verbs were "reachable and measured
through the shipped path", and quoted numbers for each. That sentence was true
about the CODE PATH and false about the INPUT, and it is the single most
expensive wrong claim this file has carried.** Every one of those figures —
hover 0 bonds, squeeze 0 → 158 → 209, lift 31.6 mm — was produced by feeding
`makeHand()` from `src/input/testing.ts`, which builds landmarks from
parameters. The header of that very file admits real captures would be better
fixtures. Nothing in that list had ever met a camera.

Then the owner played the build on a webcam for an hour, and two screen
recordings were scanned frame by frame — all 5827 of them, `docs/CAMERA-01.md`.
What that found, against what this section claimed:

| claimed here | measured on a camera |
|---|---|
| four verbs reachable | summon works; the caliper fires but its latch flickers in 1–3 frame bursts; **turning is not implemented at all** (`OrientationAccumulator`, zero production callers); tear and roll were never successfully performed in 194 s of play |
| lift 31.6 mm | a requested 20 mm delivered **9.0 mm**, 40 delivered 29.0, 60 delivered 49.0 — a constant 11.0 mm short at every size |
| "the lens sets SIZE only, and that IS an assumption" | the assumption was wrong by **2.0×**. Stick-length over hand-length measured **1.21** against a true 115/190 = 0.605 |
| a 577 mm frame at 60° | **no such frame ever shipped.** The code held 45° at 0.5 m = 414 mm. `README.md` said 577 mm too. Neither number was the app's |

Three of those are now fixed and one is not, and the fixes are worth reading for
their mechanisms rather than their diffs:

- **Size was two constants, not a bug.** The renderer was doing exactly what
  `AR_DISTANCE` and `AR_HORIZONTAL_FOV` asked — predicted 533 px against 540
  measured, +1.3 %. Now 0.6 m and 68.5°, framing 817 mm, a 1.978× shrink against
  1.973× predicted. The cross-check that makes this trustworthy: the OLD
  constants, re-emulated on the render, measure 28.13 % of frame against the
  28.2 % segmented off the video by a completely separate route — 0.07 points
  apart.
- **"It is always tethered to something" was literally true, and the something
  was its own other half.** `addGrip` measured its wall-reach clamp over the
  whole lattice, so after a tear the far end of the OTHER piece set the limit:
  the surviving window was **0.4 mm** wide against 165 mm for an intact stick.
  Now 204.5 mm, and the gate is written as an identity so a wider frame cannot
  rot it.
- **"Cannot move it" was static sag, not lag.** The 11.0 mm constant shortfall
  is g/ω² = 9.9 mm for the 5 Hz grip spring — half of every small gesture was
  spent standing the object back up. `carryPieces` now translates the whole
  piece rigidly toward the mean demand of the hands holding it, which is what
  §1b named and nobody had built. 20 mm delivers 19.0, and because a rigid
  translation adds no internal strain, an ordinary pick-up now opens **6 bonds
  of 444 and drops nothing**, against 9–12 before. Two fists pulling apart sum
  to zero, so the twelve tear gates are untouched.
- **Still open: the shell is a ten-second resource.** Measured 0 → 77 plates
  gone in ~10 s, after which every shell counter froze for the last 44 s of one
  recording and 23 s of the other. The player spends most of a session working a
  bare stick. Prime suspect, unproven: `main.ts` calls `disturb` every frame for
  any contact above 0.05 m/s — the test rig sheds 3 plates where the live app
  sheds 84.

Alignment needs no calibration and gets none: landmarks arrive in normalised
image coordinates, the video fills the viewport, and contacts are placed by
raycasting the object's plane through those same coordinates.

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

**The hand is now a body, and measuring it corrected the brief that asked for
it.** The task was dispatched on "two hands are up to twelve independent
full-authority presses, expect about twelve when you measure". Twelve is the
DESIGN's ceiling — two hands, two caliper pairs, two spheres each, plus four
palm balls — and it is not what a hand did. Taken on the owner's own landmarks
through the real mapper, core and shell, before any edit:

| | 414 mm lens (what the owner played) | 817 mm lens (ships) |
|---|---|---|
| open hand travelling onto the object | **0** contacts, **0** bonds | 0, 0 |
| open over it, then relax — the pose a hand rests in | **4** contacts on 55/60 frames, **57 bonds** in 1 s | **0** on 60/60 |
| the recording replayed, object under the palm | peak 4, mean 0.07–0.20 | peak 4, mean 0.03–0.07 |
| palm patch with the hand turned 90° | 43.1 mm and 43.1 mm | same |

So "только я навожу руку — сразу масло ломается" is real and reproduces — at
the lens the owner played, where a 100–120 mm resting hand span meets a 115 mm
stick and IS a caliper closure. At the lens that ships it has inverted: the
hand mostly does nothing, which is the same defect from the other side and
agrees with the 0-of-7953 figure above. Either inert, or a 12 mm stamp; the
imposed depth hit its cap in every case, so geometry never limited anything.

After, with the same landmarks, the same closure and the same imposed depth —
only the SHAPE delivering it changed:

- **57 → 15 bonds** in that first second. A rod loads more material less hard
  than a ball, and it is the peak that breaks bonds (§1z's "the loaded region
  is far too narrow" seen from the other end).
- **The palm patch follows the hand**: 43.1 mm at both orientations before,
  57.5 → 115.0 mm after. The before figure was identical *to the digit* when
  the hand was turned through 90°, which is the whole of what "точка, а не
  поверхность" means.
- **0.439 → 0.466 ms** per 120 Hz step for one hand, 0.556 for two rolling.

Twenty capsules per hand — fifteen phalanges, a five-spar palm plate — sized off
that hand's own projected palm length rather than a fixed 11 mm. The room draws
them, where `#camera-panel.ar #camera-overlay { display: none }` drew nothing:
it draws the collider itself, so what the player aims with is what touches the
butter.

Depth is invented and the code says where: every bone is flattened onto the
object's mid-depth plane and MediaPipe's z is ignored, exactly as the grab
already ignores it. Not a VR hand, and it cannot be one from one camera.

**The other half of the aliasing, handed over by `wax-economy` and closed
here.** That chat found the tracker harvesting the coat through the PICKING
path — contact velocity divided by one 120 Hz step while landmarks arrive at
10 — and cured it by judging speed averaged over 0.35 s. It published the half
it could not reach: the same landmark step is contact DEPTH as well as contact
travel, because `compression = chord - gap` is a difference of two tracked
fingertips and then becomes a penetration.

Measured on the owner's own landmarks, fed at the rate the live tracker managed
and sampled at the physics rate, the step in depth from one substep to the next
at the lens that ships:

| window | median | p99 | worst |
|---|---|---|---|
| hold | 0.06 mm | 3.56 | **16.05** |
| squeeze | 0.03 | 1.91 | **34.82** |
| flicker | 0.06 | 6.49 | 13.13 |

against a DELIBERATE squeeze — 12 mm of finger travel over 0.4 s — at
**0.125 mm** per substep. So the tracker's p99 is 28–52× the player's and its
worst is more than the entire 12 mm depth cap arriving inside one 8.3 ms step.
Worse than the 6 mm the rig assumed, because a difference of two noisy points
carries about root-two of each one's noise while its signal is small.

The cure is a first-order filter on the finger GAP, `CLOSURE_TAU_MS = 90`,
swept rather than chosen — the sweep is beside the constant. It smooths the
DERIVED quantity and leaves fingertip positions raw, because position lag is
aiming lag and aiming is the complaint; it is time-based, not per-call, because
`map` runs once per substep and a flat fraction would be the frame-rate bug
`PRESS_TAU` already exists to have fixed. Results: worst step 16.05 → 1.01 mm;
`platesLostToJitterAlone` **2 → 0**; coat at sixty seconds **39.75 → 42.25**;
onset of a gesture from a step change +100 ms, which is what it costs.

**Two things that measuring this corrected, and neither was in the brief.**
Filtering `chord - gap` instead of `gap` took an ordinary open-then-relax from
contact on 55 frames of 60 to 0 — the filter burned its whole response climbing
from −60 mm to +15 mm through ground the clamp throws away. And every caliper
test in `handContacts.test.ts` closed the hand in ONE 16 ms frame, 65 mm of
finger gap to 2 mm, which is 3.8 m/s of fingertip travel and was only ever
expressible because depth was unfiltered.

**`platesPickedAfterAMinute` was hit by two chats on the same day from opposite
sides, and both were right.** `wax-economy` found the STROKE was three seconds,
too short to find out whether the coat answers, and lengthened it to five — the
third probe in that file reading its own window. This chat widened the seed set
and found the gate's statistic — the MINIMUM over four layouts — reads 0 on the
fifth layout in every configuration either of us measured, before any filter
existed. The cross is kept on `platesPickedAfterAMinuteBySeed`:

| stroke | depthTau | eight layouts | min of 4 | min of 8 | mean |
|---|---|---|---|---|---|
| 3 s | 0 | 4,2,3,0,1,0,0,3 | 0 | 0 | 1.63 |
| 5 s | 0 | 4,2,6,3,2,0,0,3 | **2** | 0 | 2.50 |
| 5 s | 90 | 6,0,0,13,0,3,2,0 | 0 | 0 | 3.00 |
| 8 s | 0 | 4,2,6,3,6,1,0,6 | 2 | 0 | 3.50 |

The quantity scatters 0 to 13 across layouts, so a bound on its lowest tail was
passing on which four seeds the list happened to hold. It gates the mean now.
And note what the corrected measurement says about the filter, which is the
reverse of what the minimum said: at the right stroke length the mean goes UP,
2.50 → 3.00. The filter does not cost the gesture.

**What this deliberately did NOT do, and what should go next.** The gestures are
untouched — caliper, fist, summon, roll all decide exactly what they decided
before. That means the biggest thing between the owner and the toy at the
shipped lens is still open: **a single hand's caliper cannot reach.** A 190 mm
hand has to converge on a 37 mm stick and the straddle latch demands the fingers
start outside it. Now that a hand has a palm and fingers with real extent, the
obvious jaw pair is thumb against fingers-and-palm rather than thumb against one
fingertip — which is what a hand actually does — and that is a gesture change
with a body to build it on. `STRADDLE_TOL`'s units are still wrong and still not
the lever; see the sweep above.

> **BUILT — §4d.** And measuring it moved the reason. The paragraph above
> expected a wider jaw; what the jaw is actually worth is a wider TARGET. With
> the object parked where the summon left it, at the size that ships, the
> caliper reaches `ready` on 163 samples of 1323 against 55. The ceiling it was
> supposed to lift barely moves — with one exception at the very top of the
> size range, which §4d has.
>
> Taking that measurement is also what found the instrument bug that
> invalidates most of the counts in this section and in §4c. Read §4d before
> trusting a number here.

Still open, and only a camera can close them:

- ~~**The tracker runs at 10 Hz and DECAYS AS YOU PLAY.**~~ Half answered, and
  the half that survives is not the half that was suspected. The standing
  hypothesis — that inference fights the renderer for the same GPU — is
  SUPPORTED: replaying the owner's own session, `scene.render()` as a no-op
  takes the tracker from 12.9 Hz to 21.7, three alternating pairs, tight on the
  OFF side and scattered on the ON side. The decay with debris is NOT confirmed:
  in one continuous run `fallen` only swept 11 to 40 and the rate moved with
  render load rather than with the pile. Numbers, method and caveats below under
  "the tracker loses to the renderer". The 25-32 px steps between updates are
  real and are now partly bought back — see `maxExtrapolationMs`.
- ~~**An invisible wall is about to appear INSIDE the picture.**~~ FIXED before
  the lens landed, and derived from the lens rather than moved past 0.41, so the
  next lens change cannot bring it back. `RECALL_DISTANCE` had the same disease
  and was already inside the picture at the OLD lens. Both are in the table
  further down; gated in `src/core/roomBounds.test.ts` against both lenses and
  five window shapes.
- ~~**The summon threshold.** `handOpenness` fires above 2.15 held 0.55 s; on
  synthetic poses a flat palm is 2.4, relaxed 1.9, a fist 1.2.~~ MEASURED, and
  every figure in that sentence was wrong including the threshold, which ships
  at 1.45. On 3318 frames of the owner's own sessions run back through MediaPipe
  (`__butter.scanVideo`), `handOpenness` is bimodal: a closed hand peaks at
  **1.10**, an open palm at **1.67**, and the valley between them is at
  **1.33**. Summon at 1.45 sits on the open side of the valley and is fine. What
  was not fine was `FIST_OPENNESS = 1.05`, which sat ON the closed-hand mode —
  see `grabLatch.ts`.
- **Whether hands travel far enough to tear.** Neither recording shows a
  successful tear, twist or roll, so the 1.53x reach question is exactly as open
  as it was — except that the frame is now 817 mm rather than the 414 mm that
  shipped, which can only help.
- **Contact shadow.** There is none in the room, because there is nothing to
  receive one. Correct for an object floating in front of you; worth revisiting
  if it reads as pasted on.
- **`GRAIN_GAIN`.** The 32x18 downsample averages about 20x20 source pixels per
  sample, so the measured figure is far below the per-pixel noise a viewer sees,
  and 14 is a reasoned guess at putting it back rather than a measurement. Judge
  it against a real sensor.

**Two constants in `main.ts` were coupled to the lens and are now derived from
it.** Both were safe at 45 deg / 0.5 m and neither survives the 68.5 deg / 0.6 m
that `claude/youthful-curran-b92d31` measured. Verified in a throwaway worktree
with that branch actually merged — the code merges clean, only this file
conflicts, and the full suite reads 247 there.

| | old lens, 414 mm frame | new lens, 817 mm frame |
|---|---|---|
| half-frame (16:9) | 207 mm | 409 mm |
| wall at the shipped 320 mm | 155 % — outside, unfeelable | **78 % — inside the shot** |
| wall, derived | 322 mm (156 %) | 524 mm (128 %) |
| recall at the shipped 160 mm | 77 % — already inside | **39 % of the way to the edge** |

The wall is `core.setBounds`, and a wall you can feel but cannot see is the
"в кадре оно постоянно к чему-то привязано" report waiting to come true. It now
derives from `scene.camera` rather than from a copy of the lens constants, so it
follows any future change without a second source of truth, and it re-derives
when the window changes shape — half-height is half-width over the aspect, so a
portrait window at the new lens needs 841 mm where a wide one needs 524.

`RECALL_DISTANCE` was found while fixing the wall and is the same bug wearing a
different hat: 0.16 m, beside a comment claiming that was "comfortably outside
the frame's 414 mm width". 414 mm is the frame's FULL width and the test is on
distance from the middle, so the number to clear was 207 mm — it was already
inside. At the new lens an open palm would snatch back a butter the player had
deliberately set aside and could still plainly see. It now fires when the
centroid reaches the frame edge.

Gated in `src/core/roomBounds.test.ts` against BOTH lenses and five window
shapes. When `youthful-curran` lands, re-point that gate at the
`arFrameWidthMm()` it exports, so a third lens fails there rather than in
somebody's hands.

**A rebuild left the hand holding a grip that no longer existed.** Found with
`__butter.grabProbe`, which runs the real `updateHandGrab` on a supplied frame.
`rebuild()` replaces `core` and resets `handMapper`, but `handGrips` — the record
of which hands are holding — lived on, so `updateHandGrab` took its "already
held" branch and called `moveGrip` on ids belonging to a discarded lattice,
forever. Pressing `R`, or changing coating with `1`-`5`, left the butter
ungrabbable until the player opened their hand and closed it again. Measured: a
real fist over the object produced 2 grips, then 0 after a rebuild, and 2 again
with the maps cleared.

Not gated, and that is worth saying plainly: `main.ts` builds a WebGL scene at
module load, so vitest cannot import it and nothing in `updateHandGrab` can be
reached by a test. The console probe is the only instrument that reaches it. If
this bookkeeping bites a third time, the fix is to lift it out of `main.ts` into
something importable rather than to keep probing by hand.

**The caliper's marker-outs, by cause — and the compression hysteresis is NOT
the fix.** `handContacts.ts` counts every way a caliper can stop reporting a
squeeze, separating the five latch losses from `compressionLost`, which is the
one where the latch survives and `compression = chord - gap` merely crossed zero
with no band. Across every capture, and again live with the object summoned,
grabbed and carried:

| cause | offline, 34 outs | live, 22 outs | finger gap when it fires |
|---|---|---|---|
| `noChord` | 44 % | 45 % | median **37.3 mm** |
| `straddleLost` | 38 % | 23 % | median 14.5 mm |
| `compressionLost` | 15 % | 23 % | median 39.0 mm |
| `axisTurned` | 3 % | 9 % | 10.6 mm |
| `noFinger` / `offPlane` / `degenerate` | 0 | 0 | — |

So a band on compression would address a fifth of it. `AXIS_HOLD_COS` at 30 deg
is not the culprit either, at 3-9 %. Two thirds is `noChord` + `straddleLost` —
the line through the fingers no longer crossing the object at all.

**And the obvious cure for that is refuted too.** Carrying the delivered hand
further past its last detection does not help: sweeping `maxExtrapolationMs` at
0 / 45 / 110 / 200 / 300 ms takes the total marker-outs 29 → 31 → 34 → 35 → 35.
It gets slightly WORSE, because a hand carried further is a hand that has more
room to leave the object.

The gap column is why. `noChord` fires at a median gap of 37.3 mm — the stick's
own thickness — so the fingers are wide open, not closed, and the axis between
them is well conditioned. It is not jitter. It is the finger line missing a
small object.

**Which points at the lens, and this one needs somebody's attention before it
reaches a player.** ANSWERED in §4c below, and not the way this paragraph
expected: the lens is right and the SIZE is now a knob the player turns, which
takes the held-object squeeze count from 293 to 594 and the parked one from 0 to
232. Read the table below first — it is what §4c had to buy back. Replaying the
SAME recorded landmarks through the SAME code at both lenses:

| | 414 mm frame | 817 mm frame |
|---|---|---|
| frames the caliper reached `squeeze` | 440 of 7953 | **0** |
| same, with the object glued to the palm (a control) | 484 | **128** |
| `noChord` | 15 | 30 |

The control matters: parking the object where the summon put it is unfair to the
wide lens, so the second row removes that excuse — and the caliper is still
about four times harder. The mechanism is not a bug in either change. Before, the
butter was modelled twice too big AND the hand twice too small, and the two
errors cancelled inside the caliper; now both are right, so a 190 mm hand really
does have to converge on a 37 mm stick. Physically correct, and considerably
harder than what the owner's hands have learned. `STRADDLE_TOL` is an absolute
4 mm and may want to scale with the hand rather than the world.

> **FIXED — see §4e.** The constant is a fraction of the frame now, 0.0097,
> taken on the OBJECT's plane so it follows the size knob as well as the lens.
> The sweep below came through the harness bug in §4d; re-taken, its central
> claim — that a frame fraction does not carry across lenses — does not hold.

**`STRADDLE_TOL` has the wrong UNITS, and fixing them is still not the lever.**
The constant is 4 mm of world length, justified by "tracking noise on a
fingertip is a few millimetres" — but that noise lives in the image, and a
fingertip's world position is its image position raycast onto the object's
plane. One pixel was worth 0.32 mm at the 414 mm frame and is worth 0.64 mm at
the 817 mm one, so the same 4 mm went from 12.4 px of slack to 6.3 px. It became
twice as strict the moment the lens was corrected, and nothing said so.

Swept at the lens that now ships, over every capture:

| tol | px | frames reaching `squeeze` | marker-outs |
|---|---|---|---|
| 0 mm | 0 | 0 | 20 |
| 4 mm (shipped) | 6.3 | 0 | 27 |
| 8 mm | 12.5 | 19 | 32 |
| 16 mm | 25.1 | 61 | 38 |
| 48 mm | 75.2 | 178 | 63 |

And expressed as a FRACTION OF THE FRAME — the shape it should take if what it
defends against is image-space noise — replayed at both lenses:

| fraction | 414 mm | 817 mm | ratio |
|---|---|---|---|
| 0.0097 (= the shipped 4 mm at the old frame) | 440 | 19 | 0.04 |
| 0.02 | 518 | 61 | 0.12 |
| 0.06 | 1014 | 178 | 0.18 |

**The ratio never approaches 1.** Restoring the same pixel slack does not restore
the same behaviour, so the units are genuinely wrong and genuinely not the
mechanism: the four-fold difficulty is the hand's world span having doubled
against a fixed-size object, and no tolerance recovers that. Correct the units
because they are incorrect, not because it will fix the squeeze.

**A relaxed hand is now exactly as wide as the stick, and that is new.** The
inert-pose guard in `handContacts.test.ts` includes "relaxed pinch along the
stick", fingers at stage ±0.25. At the old frame that was ±28.7 mm, comfortably
inside a stick whose ends are at ±57.5 mm. At the new frame it is ±57.4 mm — on
them. So that pose stops being idle and becomes a legitimate lengthwise caliper,
and it is the ONLY one of the six that fires (verified by attribution, at every
tolerance above zero). Not a phantom-contact regression: the guard poses are
lens-coupled too and were chosen against a 414 mm frame. But it says something
real about the shipped scale — an adult thumb-to-middle span is 100-120 mm and
the stick is 115 mm, so "a finger at each end" is now the RESTING hand rather
than a deliberate gesture.

**`rebuild()` degrades the tracker, and it recovers — which names the
mechanism.** Measured on a fresh page replaying one fixed window, doing nothing
but calling `setCoating` between measurements:

| rebuilds | tracker |
|---|---|
| 0 | 23.8 Hz |
| 3 | 20.9 Hz |
| 6 | 16.7 Hz |
| 9 | **0.5 Hz** |
| 12 | 22.3 Hz — recovered |

Monotone down and then a snap back, which is what a resource ceiling being hit
and reclaimed looks like rather than a leak that only grows. `rebuild()` calls
`scene.dispose()` and then `new ButterScene(canvas, ...)`; dispose frees
geometries, materials and `renderer.dispose()`, but a `WebGLRenderer` holds more
than that. `R` and `1`-`5` both run it, so a player exploring coatings walks
straight into this — and it is a far better fit for "портится тем сильнее, чем
дольше играешь" than the debris hypothesis, which did NOT reproduce (see below).

Not fixed here: `render3d/scene.ts` owns the renderer's lifetime and this task
does not. The best guess to start from, so the next chat does not spend an hour
on the wrong thing: **the shadow map.** `key.shadow.mapSize.set(2048, 2048)` at
`scene.ts:377` allocates a 2048x2048 depth target on first render, `dispose()`
never calls `light.shadow.dispose()`, and the lights are rebuilt with the scene —
so every `R` leaks one. Ruled out already: the PMREM output IS captured in
`envTarget` and disposed, and a second `WebGLRenderer` on the same canvas shares
its context rather than allocating a new one. `forceContextLoss()` appears
nowhere. The measurement is reproducible in about a minute with
`__butter.replay` plus `__butter.record`.

**The debris hypothesis did not reproduce.** Three repeats of 0 fallen against
~72 fallen with no rebuild in between: 22.7 → 25.6 Hz, 23.0 → 30.3, 15.2 → 1.3.
Debris was FASTER in two of three, and the third sits inside the rebuild
degradation above (its 0-fallen side had already fallen to 15.2). What is real
is the render contention already recorded here; what is not supported is the
pile of wax on the floor.

Still open, and this one is NOT the input layer's to fix:

- **The tracker loses to the renderer for the GPU, and it is worth 2x.** The
  whole hand stack can now be run without a camera — `__butter.replay(url)`
  points the real `HandTracker` at a recording and everything downstream behaves
  as if it were a webcam. Replaying video B on the machine that recorded it,
  alternating conditions on the same 12 s of video and discarding a warm-up run
  that read 2.5 Hz against 15 for every later run of the same condition:

  | condition | detections | median interval | p90 |
  |---|---|---|---|
  | `scene.render()` normal | 12.9 Hz | 77 ms | 259-486 ms |
  | `scene.render()` a no-op | 21.7 Hz | 46 ms | 82-199 ms |

  Three alternating pairs, tight on the OFF side and scattered on the ON side —
  so the renderer both slows inference and makes it erratic. Debris load is a
  separate question and is NOT answered: `fallen` only swept 11 to 40 inside
  that run.

  Caveats worth keeping, because this rig is not the shipping one: the pane it
  was measured in does not composite, the source is a file rather than a live
  camera, and an hour of `setCoating` rebuilds degraded an earlier session's
  numbers to noise until the page was reloaded. Anyone taking this should
  reproduce it on a real camera first. The levers are in `render3d/scene.ts`
  (renderer settings, which this task was not allowed to touch) and in
  `handTracker.ts` (`createImageBitmap` currently uploads the full 1280x720 to
  the GPU every inference; `resizeWidth` is untested).

  > **BOTH LEVERS MEASURED, BOTH EMPTY — THE MECHANISM ABOVE IS NOT SUPPORTED,
  > AND THE 2x IS `numHands`.** Headline first, because the two levers this
  > entry named cost an afternoon and the thing that pays is one line of
  > config. Same window, ONE hand in frame on every frame (t=6.0 of
  > `/clips/b.mp4`, verified at 1.00 hands/frame), 30 frames a row, three
  > repeats, median `detectForVideo`:
  >
  > | in frame  | numHands | medians          | mean |
  > |-----------|----------|------------------|------|
  > | one hand  | 2        | 41.1, 44.5, 46.0 | **43.9** |
  > | one hand  | 1        | 21.2, 17.3, 24.6 | **21.0** |
  > | two hands | 2        | 34.3, 35.4, 33.1 | 34.3 |
  >
  > **A cap of two costs 2.09x a cap of one on the identical frames, and 9.6 ms
  > more than actually finding two hands.** The app is at its most expensive
  > exactly when the player has ONE hand up — which is what summon, squeeze and
  > grab all are. That is the palm detector: short of its cap, MediaPipe re-runs
  > detection every frame hunting for the hand it is missing; at its full
  > complement it skips to tracking. 43.9 ms is above the camera's 33.33 ms
  > frame period and 21.0 is below it, so the two sit on opposite treads of the
  > staircase below. **This is the 2x the renderer was being blamed for.**
  >
  > The instrument is `benchInference` in `videoScan.ts`, reachable as
  > `__butter.benchInference([{width,numHands}], from, reps)`, and it reproduces
  > everything here in about two minutes.
  >
  > *The bitmap.* A 4x cut in pixels is worth **3.6-5.7 %** of
  > `detectForVideo` — 34.50 ms native against 32.55 at 640 wide, on a run whose
  > native row was taken twice and agreed to 0.05 ms. The upload it was supposed
  > to save is **0.5 ms**, and downscaling hands 0.2 ms of that back because the
  > resize is itself work. The full table is beside `INFERENCE_WIDTH`.
  >
  > *The renderer.* The whole `scene.render()`, CPU and GPU, `gl.finish()` to
  > force completion, at 2400x1350 (dpr 1.25): **0.6 ms in the room, 2.1 ms in
  > the studio.** The room is what ships, and 0.6 ms a frame is 3.6 % duty at
  > 60 fps. A throughput story needs the render to be stealing 30 ms from a
  > 34.5 ms inference; it costs 0.6. Turning the lights' shadow casting off in
  > the room changes nothing at all (0.6 → 0.6), because `setAugmented` already
  > clears `castShadow` on the core and the shell, so the two 2048² passes have
  > no casters to draw — a suspected waste that measured as zero.
  >
  > **Why any of it matters: inference straddles the camera's frame period, so
  > the rate is bistable.** `pump` runs one inference at a time and drops
  > whatever arrives while one is in flight, so delivered rate is 30 Hz over an
  > integer — a staircase with its first step at 33.33 ms. Ten points across
  > `/clips/b.mp4` read 22.7, 24.9, 27.0, 36.6, 37.9, 38.2, 39.0, 41.0, 42.1,
  > 58.4 ms, which straddles that step in both directions. That is the mechanism
  > behind every "erratic" tracker reading in this file, and **15 Hz is exactly
  > what `CAMERA-01` Q2 measured on a pristine shell.**
  >
  > **A trap this nearly walked into, kept because the gate was the thing that
  > caught it.** From two CONSTANT costs either side of the step, 34.50 against
  > 32.55, the downscale reads as "5.7 % of cost is worth 2.0x of rate" — and
  > that was written up as a finding about this app. It is not; it is a property
  > of the drop rule. Fed the measured distribution above, the same 1.75 ms moves
  > NO sample across the step and is worth **0.0 Hz** (18.0 → 18.0). It takes
  > about 5 ms to move the rate at all and about 10 to be worth having, which is
  > why the `numHands` figure at the top is the one that pays. `trackerRate.test.ts`
  > holds both halves on purpose, so the flattering one cannot be quoted alone —
  > including the flat treads, where 61 ms and 33.4 ms deliver the identical rate.
  >
  > **BUILT — see §4f, which is also where the thing this section could not have
  > seen is recorded.** What follows is the measurement that chose the design,
  > and it stands. The claim it ends on — that it cannot be verified from here —
  > does not.
  >
  > **Both of its risks were measured, and one of them killed the obvious
  > design.** The instrument is `benchInterleaved`, as
  > `__butter.benchInterleaved(period, from, reps)`. Two landmarkers, cap 1 and
  > cap 2, 60 frames at t=6.0 with one hand in frame throughout:
  >
  > | period | cheap | probe | average | jump px med | p90   |
  > |--------|-------|-------|---------|-------------|-------|
  > | 0      | 23.0  | —     | 23.54   | —           | —     |
  > | 20     | 22.9  | 32.65 | 23.46   | 16.10       | 40.02 |
  > | 10     | 23.7  | 33.20 | 26.06   | 11.17       | 29.91 |
  > | 5      | 24.4  | 35.10 | 27.71   | —           | —     |
  >
  > *The cost risk is refuted.* A cap-1 landmarker called one frame in twenty
  > still costs 22.9 ms against a 23.0 control — the gaps do not lose it its
  > track — so the average falls from 43.9 to 23.5-26.1 and crosses the step.
  >
  > *The correctness risk is real.* The two instances disagree about the SAME
  > hand on the SAME frame by 11-16 px median and 30-40 at p90. At 0.64 mm a
  > pixel that is **7-10 mm typically and 19-26 mm at p90**, injected into the
  > aiming signal every Nth frame — and `CLOSURE_TAU_MS` exists because the
  > tracker's worst single step was 16 mm and that was judged worth a filter.
  > **Alternating the published stream is refuted**: it buys 40 % of inference
  > by putting back the noise a previous session spent itself removing.
  >
  > **What survives, and it is what to build.** Never switch the stream. Run
  > cap 1 on EVERY frame, so the hand being aimed with always comes from one
  > tracker, and run cap 2 additionally one frame in ten purely to answer "is a
  > second hand up?" — 23.7 + 33.2/10 = **27.0 ms** against 43.9, still under
  > the step, no jump on the primary hand, and 333 ms to notice a hand going up.
  > The only switch left is the frame a second hand IS found, which is a frame
  > where the player is raising a hand rather than gesturing with it.
  >
  > ~~It was not built because **it cannot be verified from here**: the change
  > is in `handWorker.ts`, vitest has no DOM so nothing in that file is
  > reachable by a test, and the real pump does not run in a hidden pane.~~
  > **Both halves true, and neither is the end of it — §4f.** The policy is not
  > in `handWorker.ts` any more, and `HandTracker.step()` drives the real path
  > without rVFC.
  >
  > **None of these numbers is a RATE, and that part still holds.** No pane here
  > has a VISIBLE window: both report `document.hidden`, rAF never fires so the
  > render loop never runs, and `requestVideoFrameCallback` fires once and then
  > stops — measured, 45 s of replay with `detectMs` frozen at its first value
  > and `dropped` still 0. Everything above is inference in isolation, which is
  > what `benchInference` was built for. On a screen somebody can see, the
  > confirmation is two calls: `__butter.replay('/clips/b.mp4')`, then
  > `__butter.trackerStats()`.
  >
  > If anyone does revisit the downscale, `scanVideo` now takes its own
  > `inferenceWidth`, so the accuracy half — the same frames at two widths,
  > landmark against landmark — is one deterministic call away. It was never
  > taken, because a change worth 0.0 Hz did not earn it.
  >
  > **And the 2x itself is now unexplained rather than refuted.** The effect was
  > measured; the mechanism offered for it was GPU throughput, and 0.6 ms says
  > that is not it. The next hypothesis worth its afternoon is the MAIN THREAD —
  > `computeVertexNormals()` at 0.5-0.8 ms, the skinning at 0.167, the substeps
  > at 0.49 each — because rVFC callbacks, `createImageBitmap` and the
  > postMessage to the worker all queue behind it, and a tracker starved of
  > frames looks identical to a tracker starved of GPU from the outside.

Still true regardless of room:

- ~~**Press smoothing is frame-rate dependent.** `press += (target - press) *
  0.2` lives in `currentContacts()`, which runs once per SUBSTEP, so a tap ramps
  2-4x faster on a slow machine.~~ **Stale — that line is not in the tree and
  the entry survived the fix that removed it.** `main.ts:1086` reads
  `press += (target - press) * (1 - Math.exp(-PHYSICS_DT / PRESS_TAU))` with the
  comment "exists so behaviour stops being a function of frame rate" directly
  above it, and `mouseInput.ts` does the same against its own `dt`. Checked by
  grep rather than by reading: no fixed-fraction accumulator survives anywhere
  in `src/input/`, `main.ts` or `core.ts`, and all three smoothers that remain
  are `1 - exp(-dt/tau)`. `CLOSURE_TAU_MS` was later built to the same rule and
  its docblock cites `PRESS_TAU` as the precedent, so this is a habit the
  codebase has rather than a fix it happened to make.
- ~~**The caliper's `squeeze` state has no hysteresis.**~~ REPRODUCED, and the
  cure was already in the tree. The symptom is real: with `followGrip` — the
  object between the fingers, which is the control this entry said was missing
  — the `squeeze` window at the 414 mm lens the owner played shows gaps between
  runs of `squeeze` of `[6, 7, 2, 42, 7, 1, 6, 14]` in 60 Hz samples. Gaps of 6,
  2 and 6 samples are 100, 33 and 100 ms — the 1-3 video frames
  `docs/CAMERA-01.md` Q4 counted.

  What this entry named as the cure — a band on `compression` — is **refuted:
  the lever is the closure filter.** The same window with `CLOSURE_TAU_MS` at
  its shipped 90 reads `[7, 46, 1, 1, 1, 3, 14]`, one burst in the 2-6 band
  against three. The filter was built for a completely different reason (a
  tracked finger gap steps 16 mm inside one 8.3 ms substep) and it cut this on
  the way past. Gated in `realCapture.test.ts`, numbers beside the constant.

  **Both readings above are the SECOND set.** The first, `[25, 41, 6, 6, 11]`
  against `[25, 41, 35]`, came off the harness bug in §4d and said the filter
  removed the bursts outright. It does not — three to one, with three
  single-sample gaps left behind. Smaller claim, true one.

  Two candidates excluded rather than argued away. The delivered hand never
  vanishes in that run — `lostFadeMs` carries it — and the `squeeze` window has
  a hand on 211 of 211 raw frames, so this is the caliper and not the tracker.
  And `maxExtrapolationMs` is not the lever: at 45 ms and at 110 the bursts are
  identical with the closure filter off.

  Still true and NOT this: the `flicker` window has three genuine tracker
  dropouts, of 3, 5 and 3 frames at 30 fps. Nothing in the replay turns those
  into caliper losses, but they are what a player would see as the drawn hand
  itself blinking. ~~No gate covers that yet.~~ **GATED, and the reason it went
  ungated for so long is the more useful half.** A capture's `hands` is the
  tracker's own output, so the fixture is structurally blind to the tracker
  missing a hand: those frames read as "no hand in front of the camera", which
  is the exact failure the player reports as fingers that "теряются иногда".
  `bridgeDropouts` in `replayHarness.ts` labels a gap that is bounded on BOTH
  sides by tracked hands and short — nobody removes a hand and puts it back
  inside a fifth of a second mid-gesture. Every interior gap in the fixture is
  133, 67, 133, 200, 133 ms, so a 250 ms bridge clears all five rather than
  sitting on a boundary, and it recovers exactly the 15 frames: truth 648 → 663.

  At the p90 detection interval, the shipped 500 ms fade blanks **0 %** of them.
  The old 220 blanks **53.1 %** and 300 blanks **39.8 %**, so the gate can fail
  and 500 is not a generous round number. Its limit is stated in the gate: a
  dropout longer than the bridge is still invisible, and so is one at the edge
  of a window with no hand on the far side to bound it, so the count is a LOWER
  bound. A real one needs a labelled video this repository does not have.
- ~~**Two-hand twist is computed every frame and voided.**
  `OrientationAccumulator` has four passing tests and zero production callers.~~
  Stale twice over. The class was already gone — `grep OrientationAccumulator`
  over `src/` returns nothing, tests included — and the twist it was supposed to
  drive did not exist either way: `handContacts.rotation()` returns a hardcoded
  zero, and the docblock claiming the physics did the job instead was wrong,
  measured at 0.00 degrees of body rotation for 90 degrees of hand. A fist now
  takes two grips either side of the palm and the same gesture reads 72 degrees,
  about the stick's own axis (`twist.test.ts` gates both the angle and the
  axis).

## 4b. The lens fix, as measured — the working for §4's numbers

§4 above is the account of the scale defect and it is the one to read first.
This section is the measurement record behind it, plus the one thing the fix
breaks elsewhere.

**Where the two numbers came from.** `AR_DISTANCE` 0.5 → **0.6 m** because the
owner works at about 60 cm out in both recordings; `AR_HORIZONTAL_FOV` 45° →
**68.5°** because that is what an 816 mm frame at 0.6 m implies, and it is an
ordinary laptop-webcam figure rather than a value chosen to make a gate pass.
The pair frames **817 mm**, mid-band of the measured 766-867, in which a stick
is **14.1 %** against 27.8 % before. Nothing else moved: not the object, not
the mesh scale, not the camera except through those two constants. Both sit
next to their own working in `scene.ts`, including the two values that were
tried and failed.

**The gate.** `render3d/scene.test.ts` asserts on `arFrameWidthMm()` and
`stickShareOfFrame()`, both exported from `scene.ts`. They read `applyLens`'s
own arithmetic through a shared `arHalfFrameM()` rather than restating the
formula — a gate against a second copy would have passed happily while the
renderer framed 414 mm.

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
a lens cannot deform geometry and did not. These two sets are also the worked
example of the `angles()` caveat in "Known gaps": **do not read a size change
off them.** It takes its orbit radius from the current camera, so at a fixed
per-view fov the pair carries the 0.5 → 0.6 m move as an apparent **1.2x**
shrink — a tool artefact, not the 1.97x fix. The fix is in the locked-off view,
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

**One of these is a defect now**, and it is the `boundX` entry under "Still
open" above. The room wall used to sit half again beyond the edge of the
picture, so the object left the frame before it could reach it. It now sits
**inside** the picture at 78 % of the way out — an invisible wall the player
can push the butter into and watch it stop dead with a quarter of the screen
still to go. `boundX` wants at least 0.41 to clear the frame, and probably
~0.45 for margin. Dispatched to whoever holds `main.ts`.

The other two shift but are not broken: recall becomes available at a shorter
screen travel (still gated on an open palm as well), and tearing gets easier,
which is the direction §4 above already wanted. All three live in `main.ts`,
which the lens task did not own — hence published rather than changed.

## 4c. Size is a knob the hand turns, and the colour was the wax

§4b fixed the lens and §4 published what it cost: the same recorded landmarks
reach `squeeze` on **440 frames of 7953 at the 414 mm lens and 0 at 817 mm**,
four times harder with the object glued to the palm as a control. That fix is
right and stays. What it exposed is that **the size of the object relative to
the hand is a product decision, not a measurable quantity** — 0.605 is honest
and unplayable, 1.21 was accidental and playable — and the owner has now taken
it: "я бы хотел большое масло, чуть ли не на весь экран", adjusted **by hand**.

### The knob is the object's DISTANCE, and the camera still does not move

`AR_DISTANCE` and `AR_HORIZONTAL_FOV` describe the player's webcam and are
untouched. What was missing is that the object had no distance of its own: it
sat on the plane the lens is quoted at, always, so a player summoning with their
hand held close got a butter aligned with their palm on screen and standing
0.6 m behind it. `scene.setObjectDistance` moves the turntable along the view
axis, clamped to **0.121–0.90 m**, default 0.6 unchanged.

**A pure translation, and that is the load-bearing part of the design.** The
hand is projected onto the object's plane, so a nearer object meets a hand that
lands SMALLER in world units while the stick stays 115 mm — which is exactly
what a lens change cannot do, since a lens carries the hand with it. It also
means every world length in the input layer rides along for free: bone radii
(a fraction of the projected palm), the caliper's chord, `MAX_DEPTH`, the walls.
A scale on the turntable would have drawn the same picture and silently broken
all of them, because `capsuleContact` passes a radius through a matrix that does
not scale it.

Checked against the render, not only the arithmetic — object pixels segmented
out of a transparent frame in room mode:

| size ratio | share of frame, predicted | measured |
|---|---|---|
| 0.404 | 0.0939 | 0.0938 |
| 0.605 | 0.1407 | 0.1406 |
| 1.500 | 0.3488 | 0.3656 |
| 3.000 | 0.6976 | 0.7813 |

Exact at the far end, up to 12 % LARGER at the near end, and that is not an
error in either: `stickShareOfFrame` divides by the frame at the object's centre
plane, and at 121 mm the stick's own 30 mm of depth puts its front face 12 %
closer. The prediction is the conservative one.

### What the size buys, and where it stops

Replaying the owner's own landmarks (`fixtures/hands-real.json`, 1320 samples —
three windows of the 7953-frame scan, so read the counts against their own
denominator). Samples in which the caliper reached `squeeze`:

| ratio | 0.40 | 0.61 | 0.81 | 1.04 | 1.30 | **1.50** | 1.65 | 1.82 | 2.02 | 2.27 | 3.46 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| object held | 118 | 293 | 264 | 295 | 512 | **594** | 565 | 156 | 0 | 20 | 0 |
| object parked | 0 | 0 | 0 | 123 | 205 | 10 | 162 | 261 | 33 | 11 | 0 |

> **Every count in this subsection came through the harness bug in §4d** —
> `replayCapture` sampling the model in the past — and none of them survives
> re-taking. The re-taken table is in §4d. The SHAPE holds: parked squeezes are
> scarce at and below the shipped size and plentiful above it, and the held
> column peaks around 1.5. The numbers do not: the shipped-size parked column
> reads 2 rather than 0, and the "0" at ratio 2.02 in both columns is really 80.

**Parked reads 0 at every size at or below the one that ships** — the "0 of
7953" reproduced — and never 0 above it until the object outgrows the hand. But
parked is a lottery about where the hand wandered, re-rolled by every change of
distance, which is why 10 sits between 232 and 162 with nothing between them but
luck. The gate is on the held column.

**There is a ceiling and it is the hand, not a bug.** The caliper must get two
fingertips OUTSIDE the object, and a hand cannot straddle something wider than
itself. The playable band is ratio 1.0–1.8; the owner's "almost the whole
screen" is 3.0 and is outside it. The range goes there anyway — habit 7, and a
toy that refuses to be big is not the fix — with the table beside the constant
so `settings-menu` can mark the band on its slider. The gesture that would reach
past 1.8 is thumb-against-palm rather than thumb-against-fingertip, which is
§4's own open item.

**That last sentence is REFUTED, with one exception, and the band stands.**
Thumb-against-palm is built (§4d). Held-object squeezes above 1.82 read 23, 8,
27, 12, 0 at ratios 2.02 → 3.46 against 23, 6, 19, 0, 0 — tens against the
hundreds below. The jaw is genuinely wider, by 15 % (156.3 → 179.9 mm of
aperture), and 15 % does not answer an object that has doubled. The exception is
near the top: at ratio 3.0 the pinch scores 0 and the plate jaw scores 12. The
playable band is still 1.0–1.8, and §4e made the big end harder still by
correcting the straddle slack's units.

### The gesture is the summon, and the alternative died on measurement

The butter arrives at the palm that called it, **including how far away that
palm is**. At the instant of arrival the ratio is 0.605 by construction — it is
in your hand. Withdrawing the hand is the latch: the object keeps its distance
and the hand goes back to a comfortable one. Summon with your palm a third of
the frame's height and you get 1.5; two thirds and you get 3.0. The owner's own
recorded palms never exceed 18.6 % of frame height without being asked to, so
this is a deliberate pose rather than something a hand does in passing.

`PALM_FRACTION_REF = 0.134` is the median of 1931 confident detections in the
fixture, and it is what makes the whole curve relative: a player whose hand sits
where the owner's sits gets exactly the 0.6 m the app already shipped. Turning a
palm's apparent size into an ABSOLUTE distance would need the webcam's true
field of view, which this project has never measured — only the product of
distance and field of view, which is all the frame width depends on.

**Following the fist that carries it is REFUTED**, and it was the obvious
answer: it needs no new pose and it is the most physically honest reading of
"поставить масло дальше или ближе". Over the five fist episodes in the fixture
the size does not wander, it RATCHETS — every episode ends further away than it
started (0.6 m → 0.65, 0.69, 0.69, 0.87, 0.90 with a 300 ms filter, hitting the
far clamp twice) — because a fist is taken while the hand is reaching in and
released after it has withdrawn, so the palm is systematically larger at the
start of a hold than at the end. A deadband cannot fix a systematic bias.

The summon can now be repeated with the butter already out, which is what makes
this an adjustment rather than a one-shot. Guards, counted on the fixture with
the object held in the hand:

| guard | hold | squeeze | flicker |
|---|---|---|---|
| the pose and the dwell alone | 1 | 12 | 1 |
| + exactly one hand | 0 | 8 | 1 |
| + not working the object | 0 | **0** | **0** |

The caliper's own state is what does the work: its whole `ready` state is an
open hand straddling the butter emitting no contacts, so a squeeze in progress
is indistinguishable from a summon unless you ask the caliper directly.

### The colour: the base was innocent and so was the room's cast

Third pass at "цвет масла до сих пор какой-то серо-жёлтый, а не жёлтый как в
оригинале", and the first two both repainted the core. `__butter.colour` renders
the object in a named room and samples its own pixels — `look()`'s sibling.
Median RGB in a dim tungsten room:

| | RGB | b/r |
|---|---|---|
| bare core, shell hidden | (166, 131, 17) | 0.102 |
| the same core under the coat, before | (160, 139, 83) | 0.519 |
| `docs/CAMERA-01.md`, off the owner's screen | (132, 122, 79) | 0.598 |
| **after** | **(207, 169, 80)** | **0.386** |

**The butter was already yellow and what the player was looking at was not the
butter.** The suspects, ranked by measurement:

- **the core's base — innocent.** Bare it reads 0.102; repainting it again could
  only have made it more saturated than it already was.
- **`sheen` — innocent by a wide margin.** Turning the core's 0.25 off moves b/r
  by 0.019 with the shell hidden and 0.007 with it on.
- **the room's colour cast — a modulation, not a cause.** Across four rooms b/r
  moved 0.476 → 0.565, and at a FIXED gain those four sit within 0.008 of each
  other. It was the gain moving, not the hue.
- **the coat — guilty of the hue.** 65 % opaque, near-neutral off-white, over
  the whole object: two thirds of every pixel was white paint.
- **the room's gain — guilty of the dullness.** Median red against the gain the
  room asks for: 0.60 → 125, 1.03 → 161, 1.54 → 194, 2.00 → 218. A dim room
  asked for 1.03.

The fix is not a nicer off-white. An alpha blend models the coat as a VEIL, and
a dipped coat is a thin scattering layer: most of what comes back out has been
through it, off the body, and back out again, so it carries the coat's tint AND
the body's. The split is Beer-Lambert over a round trip through the coat's own
thickness, so the coating's authored absorption decides it and there is no
constant to tune — hard wax comes out **#f3d898**, chocolate is untouched at
12/mm, which is right. `shellRenderer.ts`'s own header already claimed the coat
"takes its colour from the core beneath" and nothing implemented it;
`attenuationColor` was authored for exactly this and read by nothing, because
three gates it behind `USE_TRANSMISSION` and transmission is deliberately off.

`ROOM_LIFT` 1.35 → **2.4**, gain floor 0.6 → **1.25**. **This mostly retires
exposure matching** and the comment beside it says so: every ordinarily lit room
now lands on the 2.0 cap, and only a genuinely gloomy one sees the bottom. It is
a product decision taken against habit 7 — a physically faithful exposure that
reads as khaki is the wrong trade for a toy whose reference is a ring-lit macro
shot. The room's colour cast and the key's bearing are untouched.

Hue shift across the four rooms: **0.089 → 0.048** in b/r. `__butter.look()`
range 98.7 → **93.4** against a gate of 90 — the coat is yellower and therefore
slightly darker in the studio, and that is what it costs.

### Found on the way, and fixed

**`rebuild()` dropped the room.** It replaced the scene and nothing restored
`scene.setAugmented`, so pressing `1`-`5` or `R` while playing in the room put
the 16-degree studio macro back and an opaque backdrop over the camera image.
The size went with it. Same class as the grip bookkeeping already recorded here,
and found by looking for it once the grips had shown that a rebuild forgets
things the player cares about. Not gated, for the same reason that one is not:
`main.ts` builds a WebGL scene at module load and vitest cannot import it.

**`presets.ts` documented its `color` field as linear and its only consumer
reads it as sRGB.** Comment corrected rather than the code — every value in that
file was chosen by eye against the render.

## 4d. The hand is a jaw, not two nominated fingertips

§4 left one item at the top of its own list — "a single hand's caliper cannot
reach" — and named the fix: thumb against fingers-and-palm rather than thumb
against one fingertip. It is built, and **the measurement moved the reason it
was worth building.**

### What it is

A third jaw beside the two fingertip pairs. Its face is not a landmark but a
body: all sixteen landmarks of the four fingers, `INDEX_MCP` through
`PINKY_TIP`, and whichever of them reaches furthest from the thumb along the
hand's own opposition direction is the jaw. That direction is taken on the
CENTROID of those sixteen rather than on any one of them, because the axis is
what `AXIS_HOLD_COS` holds the latch against and a fingertip is the noisiest
point on a tracked hand.

Everything else is the fingertip caliper's, unchanged and shared rather than
re-derived: the same straddle latch, the same local chord, the same
`CLOSURE_TAU_MS` filter, the same grace, the same drop bookkeeping. `squeeze()`
and `plate()` are two ways of choosing two points; `jaws()` is the caliper.

It runs only when no fingertip pair reached `squeeze` — and that is not a
preference, it is correctness. The index finger belongs to both jaws, so running
them together would deliver one finger's three capsules twice, at two different
depths, into the same lattice on the same step.

### What it buys — and every number below is the SECOND set

The first set was published in a commit and retracted in the next, because
taking these measurements is what found the instrument bug in the section after
this one. Read that first if you are comparing against anything older than it.

On the owner's own landmarks (`fixtures/hands-real.json`, 1323 samples through
three windows of the 7953-frame scan), at the 817 mm lens that ships, samples in
which the caliper reached `squeeze`:

| ratio | 0.40 | 0.61 | 0.81 | 1.04 | 1.30 | 1.50 | 1.65 | 1.82 | 2.02 | 2.27 | 2.79 | 3.00 | 3.46 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **parked**, pairs alone | 0 | 2 | 8 | 20 | 108 | 162 | 182 | 31 | 50 | 16 | 2 | 0 | 0 |
| **parked**, + plate jaw | 1 | 5 | 14 | 27 | 142 | 170 | 200 | 51 | 50 | 16 | 2 | 0 | 0 |
| **held**, pairs alone | 404 | 286 | 404 | 374 | 519 | 577 | 423 | 69 | 23 | 6 | 19 | **0** | 0 |
| **held**, + plate jaw | 404 | 290 | 406 | 397 | 527 | 590 | 445 | 69 | 23 | 8 | 27 | **12** | 0 |

(Taken at the straddle tolerance that ships, which §4e changed in the same pass;
the same table at the old fixed 4 mm is in §4e, and the plate jaw's contribution
is the same shape under both.)

**A bigger TARGET, not a bigger aperture**, and both halves are measured:

- the target: with the object parked at the shipped size, samples reaching
  `ready` — the caliper OPEN AROUND the object, which is the state the pinch
  could not get to — go **55 of 1323 to 163**, a factor of 3.0. Squeeze follows
  it 2 to 5, and 5 is the honest size of it: whether the player then closed
  their hand in those samples is theirs, not the gesture layer's.
- the aperture: the widest finger gap the caliper ever evaluates goes
  **156.3 → 179.9 mm**, +15 %, and the median 36.3 → 56.5. Thumb-to-pinky
  really is wider than thumb-to-index.

**Held barely moves through the middle of the band, and that is right rather
than suspicious.** 0.40, 1.82 and 2.02 are identical to the sample, and
1.30-1.65 gain 2-5 %: `followGrip` puts the object between thumb and index by
construction, so the pinch works and a jaw that only runs when the pinch does
not is never consulted.

15 % of aperture does not answer an object that has doubled, so the ceiling
essentially holds: above 1.82 it is tens against hundreds. **§4c's prediction
that this was "the gesture that would reach past 1.8" is refuted** — but not
flatly, and the exception is worth the ink: at ratio 3.0 the pinch scores 0 and
the plate jaw scores 12. The playable band is still 1.0-1.8.

What it answers instead is the other two thirds of §4's marker-out table —
`noChord` 44 % and `straddleLost` 38 %, both of them the LINE between two points
missing a small object at a median finger gap of 37.3 mm. The fingers were at
the right distance; the line was in the wrong place. A jaw sixteen landmarks
wide has a face wherever the hand is.

### The instrument was reading the future, and that is the real finding here

`replayCapture` — the harness behind every caliper number in this file, §4's
and §4c's included — updated the model with detection *i+1* and THEN sampled it
at times between *i* and *i+1*. `sample()` clamps `age = max(0, now - lastSeen)`
to zero, so every sample came back with the hand freshly updated: no
extrapolation, and `confidenceAt` never below 1.

Measured, on the owner's own fixture, feeding at 400 ms against a 220 ms fade —
a rate at which the live model drops the hand for nearly half of every gap:
**all 1775 hand samples read confidence exactly 1.0.**

So the harness has never exercised the delivery path at all. `deliveredError` in
the same file does it correctly and always did — it feeds, then scores the
frames AFTER the fed one and skips the fed one explicitly — which is what makes
this a bug rather than a convention.

**What it invalidates.** Every caliper count in §4, §4b and §4c, and the first
version of this section. The shapes mostly survive and the numbers mostly do
not: the §4c held column read 118/293/295/512/594/565/156 and now reads
164/269/374/519/577/562/211, the shipped-size parked column read a flat 0 and
now reads 2, and a "hole" at ratio 2.02 that read 0 in both columns turns out to
be 80. What does NOT survive is any claim resting on a specific count.

**And a gate that had just started agreeing with me.** The latch-stability test
briefly asserted the plate jaw held the caliper for 88 % of a capture against
58 %. On the corrected instrument it is 214 samples of 421 either way, 4 flips
either way, 1.12 flips per latched second either way — the plate jaw does not
move that quantity at all. The number that flattered the change was the broken
harness talking, and it took a second bug in the same hour to catch it.

That gate had ALSO been wrong for an unrelated reason first, and it is the more
ordinary trap: it bounded flips inside "the longest continuous stretch with any
caliper not `off`", a window whose length is decided by the code under test. A
change that keeps the caliper engaged for longer fails a stability bound by
being more stable.

### What it costs, and what it cannot do

Twenty capsules per hand — seventeen of plate, three of thumb — which is the
same count `handSkeleton.ts` already measured at 0.466 ms per 120 Hz step, and
the roll's two-handed 40 is still the worst case this input layer can produce.
Nothing new to measure there.

Guards, on real landmarks rather than synthetic ones. An open hand travelling
onto the object still makes **0 contacts on 0 frames at both lenses** — the jaw
whose face is any of sixteen landmarks is exactly the kind of thing that starts
pressing on approach, and it does not. An open-then-relax at the 414 mm lens
opens **24 bonds either way, to the bond**.

Still open, and this jaw does not touch them: `STRADDLE_TOL`'s units are still
wrong (§4's sweep says fixing them is not the lever either), and the ceiling
above ratio 1.8 is the hand and stays. The `squeeze` state's own flicker was
open when this section was written and is answered in §4 above — it reproduces,
and the closure filter rather than a compression band is what cuts it.

### Found on the way, and fixed

**The drawn hand blinks out at the rate the tracker actually runs.**
`lostFadeMs` was 220 ms — shorter than the p90 interval between detections,
which `docs/CAMERA-01.md` measured at 259-486 ms. Past the fade nothing is
delivered at all: no markers, no colliders, no drawn hand. Feeding the owner's
own 648 frames at fixed intervals and asking how often a hand is really in front
of the camera and none is delivered:

| feed interval | 46 | 77 | 100 | 180 | 259 | 350 | 486 ms |
|---|---|---|---|---|---|---|---|
| fade 220 (was) | 0.2 % | 0 | 0 | 2.0 | **14.0** | **37.2** | **52.9** |
| fade 500 (ships) | 0 | 0 | 0 | 0.5 | 1.1 | 0.5 | **0** |

No gate could see it, because every gate in this repo feeds the model at a
uniform 10 Hz and 100 ms is comfortably inside 220. `handPresence` in
`replayHarness.ts` is the instrument — `deliveredError`'s sibling, and the half
it cannot see: that one asks how far the drawn fingertip is from the tracked
one, which presupposes a hand to draw.

What it buys the caliper, on the CORRECTED harness, object in the grip, by feed
interval — `ready`/`squeeze`:

| feed | fade 220 | fade 500 |
|---|---|---|
| 100 ms | 827/255 | 843/265 |
| 167 ms | 889/298 | 934/297 |
| 266 ms | 725/185 | 871/154 |
| **400 ms** | **477/129** | **838/228** |

Nearly double at 400 ms, which is inside the measured p90 band. The 266 ms cell
is the one that is not flattering — `ready` up 20 % and `squeeze` down 17 % —
and it is published rather than smoothed over.

**The price — a hand drawn with none in front of the camera — was written up
here as one this fixture "cannot pay", and the truth underneath it is stronger:
there is no price at all in this fixture.** The reasoning was right as far as it
went (every hand-free stretch is 1-5 frames, so all 15 sit inside a fade window
at 220 as well as at 700, and the ghost count is identical across the sweep) and
it stopped one step short. A capture's `hands` is the TRACKER'S OUTPUT, so those
15 frames are not frames with no hand in front of the camera — they are frames
the tracker LOST, bounded on both sides by tracked hands 133-200 ms apart.
`bridgeDropouts` labels them, and the ghost count goes **15 → 0 at every fade
and every feed interval swept**. Every hand the fade was scored as inventing was
one it correctly kept.

So the old gate compared two artefacts to each other. It is an assertion of zero
now — see `realCapture.test.ts`, "it invents none" — and the same bridging
closes the blink gate below.

**The suite was a coin toss and it read as a broken build.** One full run of
`npm test` failed SEVEN tests across four files; a second run of the same tree
failed one, in a different file. Every failure was `Test timed out in 5000ms`
and not one was an assertion. The physics gates step a 425-node lattice and a
150-plate shell for whole simulated seconds — `ring.test.ts` alone takes 17.2 s
for eleven tests, its longest single test 7.1 s under load — against vitest's
5 s default. `testTimeout` is 30 s in `vite.config.ts`, with the numbers beside
it: a bound, so a genuinely hung test still fails, rather than none.

## 4e. The straddle slack was a world length defending against pixels

§4 ended its sweep with "correct the units because they are incorrect, not
because it will fix the squeeze". Done, and it turns out to mean more than it
sounded like.

**The units.** `STRADDLE_TOL` was 0.004 m of world length, justified by
"tracking noise on a fingertip is a few millimetres". That noise lives in the
IMAGE. A fingertip's world position is its image position raycast onto the
object's plane, so the lens sets the exchange rate — one pixel was 0.32 mm at
the 414 mm frame and is 0.64 mm at the 817 mm one — and correcting the lens
silently took the same 4 mm from 12.4 px of slack to 6.3.

It is `STRADDLE_TOL_FRAME = 0.0097` now, 12.4 px of a 1280-wide frame, which is
what the owner actually played with. The frame width is MEASURED rather than
derived from the lens constants: two ray/plane intersections a frame, through
the same projection every landmark takes, onto the OBJECT's own plane. So it
follows the size knob as well as the lens — a nearer object sees a narrower
frame at its own depth, and one pixel there is worth fewer millimetres.

**§4's refutation of this shape is itself refuted.** That sweep concluded a
frame fraction could not be right because the wide/narrow ratio at a fixed
fraction "never approaches 1" — 0.04, 0.12, 0.18. It came through the harness
bug in §4d. Re-taken: 0.56, 0.63, 0.89, 0.71, 0.64. And the identity that
matters is exact rather than approximate — at the 414 mm frame the fraction IS
the old 4 mm, and both read 472 squeeze samples to the digit. Gated as that
identity.

**The sweep is a cliff, and that is the finding worth keeping.** Held-object
squeezes against the world tolerance:

| tol | 4 mm | 5-7 | 7.9 | **8.0** | 9 | 10 | 16 |
|---|---|---|---|---|---|---|---|
| squeeze | 265 | 267 | 296 | **394** | 405 | 389 | 609 |

A hundred samples arrive at a tenth of a millimetre, and 10 mm reads LOWER than
9. An earned caliper is sticky, so one latch tipping over the line carries a
long run of squeeze with it. **8 mm was chosen off that step first, and the step
is the reason it is not the shipped value.** This is `NEXT.md` §1's "any
single-seed number is noise" wearing different clothes: a metric that is
discontinuous in the constant you are choosing cannot choose it for you.

**What it costs, and it is not nothing.** The tolerance now shrinks as the
object comes nearer, which is correct for image-space noise and makes the BIG
end of the size knob harder. Held squeezes, pairs alone:

| ratio | 0.40 | 0.61 | 1.04 | 1.30 | 1.50 | 1.65 | 1.82 |
|---|---|---|---|---|---|---|---|
| 4 mm fixed | 164 | 269 | 374 | 519 | 577 | 562 | 211 |
| 0.0097 of frame | **404** | 286 | 374 | 519 | 577 | **423** | **69** |

The small end gains two and a half times; 1.65 loses a quarter and 1.82 loses
two thirds. The owner asked for a big butter, so that is a real cost against
habit 7 — and the answer
is not to put the units back, because a fixed world length gives a near object
MORE slack than its own noise justifies, which is the crush complaint from the
other side. If the big end needs help it needs it from the gesture, not from
this constant.

**The guard says the units change itself is free.** On the pose that is not a
gesture — a hand opened over the butter and allowed to relax, at the shipped
lens — 4 mm and 8 mm both open **69 bonds** in the first second from **6 frames**
of contact, identical to the bond. 16 mm opens 166 from 43 frames. So there was
headroom between the old value and the new one, and there is none past it: 16 mm
is where this constant would start buying reach with "только я навожу руку —
сразу масло ломается".

## 4f. The tracker's 2x, built — and what building it found

§4's tracker bullet ends on "it cannot be verified from here", and that sentence
cost a session: the design was fully specified and fully measured and nobody
wrote it, because `handWorker.ts` has no DOM, no `ImageBitmap` and no MediaPipe,
and the real pump does not run in a hidden pane. Both facts are true. Neither
was the end of it.

### What shipped

`src/input/handSchedule.ts` — a pure state machine over camera frames, twelve
gates in `handSchedule.test.ts`. Cap 1 on EVERY frame, so the hand the player
aims with always comes from one tracker; a cap-2 probe on every tenth frame,
purely to answer "is a second hand up?"; the switch happens on the frame the
second hand is FOUND, because the probe's result is the only one on that frame
carrying both hands and it is already paid for. `handWorker.ts` holds the two
instances and nothing else that decides anything.

Two of the gates are on the property the measurement BOUGHT rather than on the
saving, and they are the ones to keep if the rest ever have to go: the published
stream never alternates, and it switches only when the number of hands really
changes. The cheaper design that violates both is 40 % less inference for 7-10 mm
of injected aiming noise, and it stays refuted.

**Nothing here is a knob.** `PROBE_PERIOD` is 10 because that is what
`benchInterleaved` was swept at and what the 27.0 ms is quoted for, and the
probe frame costs 23.7 + 33.2 = 56.9 ms, which is between one and two frame
periods — so it drops exactly ONE camera frame however often it fires, and the
period is nowhere near a cliff in either direction. The fallback hold is TIED to
`HandInputModel.lostFadeMs`, not swept: past the fade a hand with no detection is
not delivered at all, so a second hand gone longer than that is one the app has
already stopped drawing, and dropping the cap then cannot take away anything the
player can still see. A gate holds the two equal.

Driven by the schedule's own decisions rather than a hand-written array:
one-handed play averages **27.02 ms** against the 27.0 the design was quoted at,
and clears the 33.33 ms step at **27.0 Hz against 15.0**. Two-handed play is
unchanged at 15 Hz, because it is already cap 2 there — **the whole of this
change is one-handed play**, which is summon, squeeze and grab, and saying so is
its honest size.

### The defect that only building it could find

**Asking tasks-vision for a second landmarker in the worker throws
"ModuleFactory not set."** It loads its runtime with
`await import(wasmLoaderPath)`, relies on that module's top-level side effect to
set `globalThis.ModuleFactory`, and then CONSUMES it — the minified source is
`self.ModuleFactory(self.Module||i), self.ModuleFactory = self.Module = void 0`.
An ES module import is cached, so the side effect does not re-run and the second
create finds nothing. `landmarker.ts` gives each create in module mode a distinct
loader URL; `wasmBinaryPath` is untouched, so the 8 MB of wasm is still fetched
once. **Caching the FILESET was tried first and changes nothing** — the throw is
inside `createFromOptions`, not inside `forVisionTasks` — and it is recorded here
because it is the obvious fix and it looks right.

**`benchInterleaved` was written to de-risk exactly this change and could not
have caught it.** It builds FOUR landmarkers and works, because it runs on the
MAIN thread where tasks-vision injects a `<script>` tag and re-running a classic
script re-assigns the global every time. `landmarker.ts`'s own `useModule`
docblock has said the two threads differ since the video scan died on the mirror
image of this bug. An instrument that runs somewhere else measures somewhere
else, and this repository now has that written down twice.

The failure is also SILENT by design: the second instance is an optimisation, so
the worker logs a warning, reports `interleaved: false` and runs the single cap-2
path that shipped before. That is the right behaviour and it is why the flag is
in `trackerStats` — without it the toy would simply have gone on being slow.

### The instrument, and what it still cannot reach

`HandTracker.step()` pushes one frame through the identical path —
`createImageBitmap`, the postMessage, the worker's own schedule — off a promise
instead of off `requestVideoFrameCallback`. A `for` loop is therefore a feed even
in a pane where rVFC fires once and stops. `__butter.trackerStep(n)` is the
console form. It found its own bug on the first run: `start()` kicks the pump, so
the first `step()` always collided with a frame already in flight and returned
false; it waits that one out now.

A video element fed by `canvas.captureStream(30)` needs no camera permission and
no clip, which is how the confirmation below was taken with `public/clips/` empty.

**Confirmed live, GPU delegate, through the real worker:**

| | `numHands = 2` | `numHands = 1` |
|---|---|---|
| both landmarkers built | **yes** (`interleaved: true`) | n/a (`false`) |
| frames published from cap 1 | **22 of 22** | **22 of 22** |
| probe frames | 0, 9, 19 — every **10th** | **none** |
| stream switches | **0** | **0** |

The right-hand column is a defect this found rather than a control. The first
wiring built a cap-TWO instance whenever the app asked for one hand — which is
the 43.9 ms configuration this entire section exists to stop paying, delivered
silently to a caller who asked for the cheap one. Nothing constructs
`HandTracker` with 1 today, so no gate and no session would have seen it.

The first `step()` is not like the others and a reader should not take it for a
cost: 978 ms at a cap of one and 1338 at two on a warm page, against 30-50 ms
for every call after. On a freshly loaded page with two graphs still building it
ran past `step`'s original 5 s timeout and reported a stall that read exactly
like a broken worker. The default is 20 s now, with that measurement beside it.

**NOT confirmed, and not claimed.** The cost saving and the delivered rate. The
fixture is a painted canvas with no hand in it — MediaPipe finding nothing is not
MediaPipe tracking something, and its 8-31 ms says nothing about a distribution
taken on real hands. And `step` waits for each frame where `pump` drops it, so it
reports throughput on a feed that never overruns, which is not a rate by
construction. On a screen somebody can see, with a camera or a clip in
`public/clips/`: `__butter.trackerStats()` should read `interleaved: true`,
`cap: 1`, and an `fps` near 27 with one hand up against 15 before.

**Still open and untouched by this**: the "decays as you play" half. `CAMERA-01`
measured 15 Hz pristine falling to 9 Hz with 77 pieces on the floor, and the
`numHands` mechanism explains the level rather than the decay. §4's last
paragraph names the next hypothesis — the MAIN THREAD, where
`computeVertexNormals()` at 0.5-0.8 ms and the substeps at 0.49 each queue ahead
of the rVFC callback and the postMessage — and it is untested.

## 4g. The suite never loaded the artefact, and that is worth more than either bug it hid

Two opposite defects shipped a day apart, both in one predicate, and between them
they had hand tracking broken in **every production build this project has ever
made** and then in the **dev server** as well. Typecheck was clean for both. The
build was clean for both. 346 tests were green for both. None of the three loads
what `vite build` writes.

### The predicate, and the row that was wrong

`landmarker.ts` must tell tasks-vision which of three wasm loaders to fetch, and
the answer differs by scope. The table 3165761 wrote it against was read, not
measured, and its middle row is false. Measured in Chrome by posting `typeof`
out of a blob worker of each kind:

| scope | `document` | `importScripts` | calling it | `useModule` |
|---|---|---|---|---|
| main thread | `object` | **`undefined`** | n/a | false |
| module worker | `undefined` | **`function`** | **TypeError** | **true** |
| classic worker | `undefined` | **`function`** | ok | false |

`importScripts` is on `WorkerGlobalScope` in BOTH workers — in a module worker it
exists and throws. So `typeof document === 'undefined' && typeof importScripts
=== 'undefined'` is **false in every scope there is**: right for the classic
worker Vite bundles, wrong for the ES module worker it serves in dev. And the
predicate before it, `typeof document === 'undefined'`, was true in both: right
for dev, wrong for the artefact. Each was a constant that happened to name one
of the two workers.

tasks-vision fails differently in each direction, and both were taken by loading
something rather than by reading it:

| build | predicate | what it throws |
|---|---|---|
| `vite preview` | 3165761's predecessor | `SyntaxError: Failed to execute 'importScripts' on 'WorkerGlobalScope': Cannot use 'import.meta' outside a module` |
| `vite dev` | 3165761 | `Error: ModuleFactory not set.` |

The second is what `__butter.replay('/clips/b.mp4', 6)` threw on 5173 for the
length of one commit. The first was reproduced from the SHIPPING bundle by
patching that one expression back and running it as a blob worker — same chunk,
same page, one string changed.

The fix is `usesModuleRuntime(scope)`, which **calls** `importScripts` on a data
URL rather than sniffing for it, because what calling it does is the only thing
that separates the two workers. It is a free function over a scope object, so
the decision that has now been wrong twice is somewhere a test can execute it.

### The gate

`src/input/artefactLoad.test.ts` runs `vite build` into a temp dir, finds the
worker chunk the built entry actually constructs, and executes that chunk in a
Node `vm` context shaped like each of the three scopes — then asks the one
question that separates them: which loader did the artefact ask for?

| scope | `importScripts` | loader requested |
|---|---|---|
| classic worker | works | `vision_wasm_internal.js` |
| module worker | throws TypeError | `vision_wasm_module_internal.js` |
| main thread | absent, `document` present | `vision_wasm_internal.js`, via `<script>` |

The two worker rows differ in nothing but whether the call throws, and they
demand different files, so a predicate that reads a global instead of calling one
fails one row or the other whichever way it is written. **Verified by putting
both bugs back**, which is the only way to know a gate gates: 3165761's predicate
fails 3 assertions, its predecessor fails 1. Three more assertions came free —
the entry constructs the worker with no `type: "module"`, the chunk compiles
under classic-script semantics, and every loader name it asks for exists in the
tasks-vision package `npm run vendor` copies from.

Cost 1.2 s, of which 0.9 s is the build. 346 → 358 tests.

Two harness traps are in that file, both of which invented a bug before they were
found. **`instanceof` does not cross a vm realm**, and tasks-vision's fallback to
dynamic import is guarded by `e instanceof TypeError` — a TypeError minted
outside the context reads as an ordinary error inside it, so the module row
rethrew where a browser falls back. And **a classic worker really does run
`data:` URLs**: an `importScripts` stub that refuses them was refusing the
capability probe inside `usesModuleRuntime` itself, which made every scope look
like a module worker. An instrument that models a scope has to model all of it.

### What the gate does not do, and what did it instead

It instantiates no wasm, opens no GPU and loads no model, so it cannot see a
hand. That reading was taken in a browser, against the same bundle:

**`vite preview` on the production build**, worker chunk driven directly — there
is no `__butter` in a production build, so the probe constructs
`new Worker('/assets/handWorker-*.js')` exactly as the built entry does, posts
`init`, and feeds it decoded frames of `clips/b.mp4`:

| | |
|---|---|
| worker init | `ready`, GPU delegate, `interleaved: true` |
| frames at t = 6.0 + 0.05 n | **12 of 12 returned exactly 1 hand** |
| handedness score | 0.63 – 0.95 |
| wrist landmark | 0.613, 0.616 → 0.628, 0.595 across the 12 |
| published from cap 1 | 12 of 12; probe on frames 0 and 10 |

**This is the first hand ever detected in a production build of this project.**
First inference 995 ms, the rest 20–141 ms, which is the new-graph cost §4f
already warns not to read as a rate.

**`vite dev`**, `__butter.replay('/clips/b.mp4', 6)` + `trackerStep(12)`: 12
frames ran, `interleaved: true`, GPU, mean 41.2 ms, caps {1: 9, 2: 3}.

Still not a rate, for the reason §4f gives: `step` waits where `pump` drops. The
Browser pane does not composite, so rVFC fires once and stops there too.

### Two things this leaves behind for whoever is next

- **`vite.config.ts` asks for `worker.format: 'es'` and the build does not give
  it.** The emitted chunk is a classic script and the entry constructs it with no
  `type: "module"` — measured on the artefact, and now asserted. `handWorker.ts`'s
  own docblock says the config reads `'iife'`, which it does not. Nobody has
  established which of the two the project wants; the predicate is now correct
  either way, which is the point of measuring the scope instead of assuming it.
- **The preview tooling is no longer stuck on the dev server.** 3165761 said it
  "starts the dev server whatever configuration it is given" and committed an
  `ar-butter-dist` launch config anyway. That config works: it serves `dist/` on
  4173, and the page there has no `@vite/client` and no `__butter`, which is how
  a session can tell which build it is looking at.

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
- ~~Debris stands the object in as a kinematic **axis-aligned box**, which will
  read wrong now that the object is routinely picked up and turned.~~ **The
  orientation half is FIXED and gated; the shape half stands.**

  Measured through the shipped twist gesture rather than argued, world-aligned
  box volume against a fit that turns with the piece:

  | hand turn | 0 | 30° | 60° | 90° | 120° |
  |---|---|---|---|---|---|
  | volume ratio | 1.000 | 1.575 | **1.652** | 1.280 | 1.043 |
  | half-extents, mm | 18.4 × 15.2 | 23.2 × 21.4 | 24.4 × 23.9 | 21.8 × 22.2 | 19.0 × 20.9 |
  | oriented, mm | 18.4 × 15.2 | 18.7 × 16.8 | 19.0 × 18.5 | 19.1 × 19.7 | 19.0 × 20.2 |

  At the worst of it the collider's cross-section stands **5.4 mm proud of a
  30 mm stick**, so wax that should be resting on the butter rests on air.
  `componentBox` takes an optional quaternion now and fits in the piece's own
  polar frame — the same decomposition `solveShapeMatch` performs every substep
  and discards. `syncObstacles` rides it on the kinematic path, since rotating
  is not resizing and Rapier only forbids the latter.

  **Read the 120° column before quoting a bound.** The ratio comes back down to
  1.043 not because the fit is better there but because the body has come round
  far enough to re-align with the world axes, so a gate written at that turn
  would have measured nothing. The gates are on 30° and 60°.

  Two things kept it honest. It is free at rest — ratio 1.000 to three places,
  box rotation under 0.5°, centres within 0.01 mm — so the fix cannot be a
  regression in the pose the toy spends most of its life in. And the box's own
  rotation is cross-checked against `twist.test.ts`'s independent polar
  decomposition of two node snapshots: **72.1° against 72°**, two
  implementations of the same quantity agreeing.

  Still open, and much smaller: the box is a CUBOID standing in for a deforming
  lofted superellipse, so it is square where the stick has an arris. That is
  millimetres where the roll was centimetres, and it wants a convex hull
  refreshed from the lattice rather than a third box.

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
- ~~**No determinism and no seed.**~~ **FIXED**, and measuring it first said
  which half was really missing. `Shell` did accept an injectable generator and
  `main.ts` did pass nothing, so the plate layout AND the per-bond Weibull draw
  came from `Math.random`. But `ShellSim`'s six `Math.random()` calls turned out
  to be **debris velocity, all six** — which bond crosses its threshold and
  which plate the crack reaches next was already deterministic, and
  `shellSim.ts:1531` says so at the one place it would have been easy to reach
  for a random number.

  `?seed=12345` now reproduces a stick exactly, `__butter.seed` reads back the
  one a session started with, and `R` / `1`-`5` advance to `seed + 1` rather
  than re-drawing, so the same key sequence from the same URL walks the same
  sticks. Two streams off the one number — `seed` for the shell, `seed ^
  0x5bf03635` for the debris — because sharing one would make the plate layout
  depend on how much wax had already come off, which is the opposite of a seed.

  Gated in `seed.test.ts`, and two of those gates are there because the obvious
  ones prove less than they look like they do. "Same seed twice is the same
  stick" passes trivially against a generator that is threaded and ignored, so
  there is a different-seed half. And "a different seed gives a different stick"
  would pass with the DEBRIS generator ignored, since the shell alone carries
  it — so the detach gate holds the shell seed fixed and moves only the debris
  stream, under the real Rapier build, because with `debris: null` three of the
  four draws per detach are short-circuited and never happen at all.

  The generator itself is now one function (`sim3d/rng.ts`) instead of the TEN
  copy-pasted copies it was. `roomLight.test.ts` keeps its own on purpose and
  says why: it divides by `0xffffffff` rather than 2^32, so it is a different
  stream and swapping it would re-roll every number in that file.
- ~~**The privacy promise has no runtime backing.**~~ CLOSED. There is a red
  camera-on chip in the corner whenever the stream is live and a **Turn camera
  off** button in it that stops the tracker, stops the `MediaStream`'s own
  tracks — which is what extinguishes the hardware light — releases every hand
  grip, drops the room back to the studio and re-enables the start button. The
  curtain's privacy paragraph names the control, so the claim and the affordance
  cannot drift apart. `F` still swaps hands for mouse WITHOUT stopping the
  camera and now says so, in the chip's own tooltip.

  Gated in `src/input/cameraPrivacy.test.ts`, and the gates are text gates on
  `index.html` and `main.ts` because vitest cannot import a module that builds a
  WebGL scene at load — the same instrument, and the same reason, as the CSS
  gate in `handSkeleton.test.ts`. What they hold: the chip exists, it is hidden
  by default, the stop control exists and is wired, `stopCamera` stops the
  tracker before the stream and clears `handGrips`, and the privacy paragraph
  mentions the button.

  **Not verified by looking at it**, and that is worth saying plainly: the
  Browser pane this was built in does not composite, so it cannot screenshot and
  its layout numbers are meaningless. The chip is therefore written in a shape
  that cannot wrap rather than one measured to fit — `flex-wrap: nowrap`, the
  label ellipses, `max-width: calc(100vw - 1.4rem)` — and the computed styles
  were read back rather than the pixels. Somebody with a display should look at
  it once.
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

- **FIXED, AND THE DIAGNOSIS RECORDED HERE WAS WRONG ON ALL THREE COUNTS — read
  this before trusting any other entry in this list.** The old text said
  `deformationRms` could return `Infinity` on a valid state, that
  `polarRotation`'s `det <= 1e-9` was a too-tight threshold rejecting good
  states, and that the trace-normalisation which fixed `invert3` was the cure.
  Measured, none of it holds:
  - What fires is **exact rank deficiency**, not a tight bound. `cut(1)`
    isolates a 25-node plane, every node sharing a rest x, so a column of `Apq`
    is identically zero and the determinant is 0 rather than small. Slab sweep,
    one to five layers: **0, 0.2011, 0.5037, 0.7965, 0.9296** — a cliff, not a
    slope, which is why six orders of magnitude of headroom never mattered. The
    whole suite never takes the normalised det below 4.8e-3 against a 1e-9 floor.
  - **Renormalising cannot restore rank**, so the `invert3` precedent does not
    transfer, and `polarRotation` already normalises anyway.
  - **`deformationRms` stayed finite through every abort measured.** It is the
    whole-body path and structurally cannot see a per-component degeneracy. And
    `REAL_BUTTER` never tore in 45 grip geometries, so the scenario this entry
    named cannot have produced the symptom it claimed.

  The fix is a **band** around zero rather than a threshold, found by fuzzing 120
  random action scripts: −2.04e-2 is a genuine fold and stays refused, −2.53e-5
  is a coplanar piece tipped past zero by arithmetic and is now accepted. The
  band, 1e-3, sits in an empty gap — full-rank pieces measure at least 0.055,
  coplanar ones exactly 0. After: 0 of 120 seeds abort. **The finding worth
  keeping is causal:** the deepest inversion anywhere fell from −2.04e-2 to
  −3.54e-4, so the deep fold was a CONSEQUENCE of the freeze, not a separate
  failure — a piece that cannot recover its shape keeps deforming until it folds
  through itself. Read the "no self-collision" entry below in that light.
- **FIXED: the core unit tests ran at `DT = 1/60` while the app runs at
  `PHYSICS_DT = 1/120`**, so every test exercised a body ~3.8× more sagged than
  the shipping one. `core.test.ts` is on `PHYSICS_DT`, and `expect(DT).toBe(
  PHYSICS_DT)` is now a ratchet so putting it back is a failing test rather than
  a one-character edit.
- **Corrected: there is ONE "KNOWN GAP" block in `core.test.ts`, not two.** This
  file claimed two. Do not trust a count in this document that you have not
  grepped.
- **FIXED: the headline silhouette gate is no longer `it.skip`.** It passes with
  24 % margin (5 mm press → 4.975 mm of pressed-node travel against 4 mm) and it
  is the test that distinguishes this lattice from the displacement-map build it
  replaced. `it.skip` in `src/**/*.test.ts` is now zero — keep it that way.
- ~~**The momentum-conservation property has no regression test.**~~ **GATED —
  `sim3d/momentum.test.ts` — and taking the measurement found that the property
  does not hold.** Two grips at ±0.75 of the half-length closing by equal and
  opposite amounts, `FLOATING_CORE` so gravity is 0, nothing else touching it.
  Centroid displacement, ten seconds after the grips are released:

  | squeeze | while held | settled |
  |---|---|---|
  | 0 mm | 1.2e-14 mm | 1.2e-14 mm |
  | 2 mm | 0.050 | 0.077 |
  | 6 mm | 0.182 | 0.385 |
  | **12 mm** | **0.252** | **12.498** |

  12 mm is not an extreme: `handContacts.ts:283` caps imposed depth there and
  `playProbe`'s `LIVE_HAND` squeezes exactly that, so it is what an ordinary
  caliper close does.

  **The shape of it is the useful part.** While the hands are ON the object it is
  steady to a quarter of a millimetre; the walk happens AFTER release, slowly and
  then in bursts, and it is +9.7 mm in y and +7.9 mm in z with x — the squeeze
  axis — inside half a millimetre. The body accelerates along the axes it BULGED
  in, not the one it was pressed along, and it never tears: one component
  throughout. `beginFrame()` only resets the break budget, so it is inside
  `step`.

  **This is a THIRD contributor, not a rediscovery of the two in "no z
  containment" below.** That entry measured +79.98 mm along the view axis and
  laid it at contact's door — the friction and lift blocks writing `pos` and
  `prev` separately, and bones flattened onto the object's mid-depth plane.
  There are no contacts here at all, only grips. So contact flattening is not
  the whole story, and anyone re-taking that entry's baseline should subtract
  this first.

  **Two traps this cost, both worth more than the result.** The first version
  deformed the lattice by writing `core.pos` directly and reported 16.2 mm.
  `prev` is private, so writing `pos` alone hands every node a velocity of
  `dp/dt` — the probe was injecting the motion it then measured. Only the public
  API can be trusted here, because only it can be trusted to do what the app
  does. And the zero row above is not zero: the probe printed `0.0000` because
  it used `toFixed(4)`, and a gate written from that printout would fail on the
  last bits of a double. It is bounded at a picometre.
- **`computeVertexNormals()` on the 11k-triangle core mesh every frame** is the
  single most expensive CPU item in the chain, measured around 0.5–0.8 ms.
- **No self-collision.** Nothing stops the lattice folding through itself;
  2 of 256 cells inverted at the peak of a two-grip pull. Tearing means thin
  folded sections, which is exactly the regime that inverts elements.
- **No z containment — DIAGNOSED IN FULL, two candidates wired and both OFF.**
  The entry used to say a grip could push the object out of shot. What it
  actually does is change the SIZE: since §4c the view axis is the size knob, so
  drift along it is silent size drift on a quantity the player sets with the
  summon.

  Measured, six ordinary squeezes of the owner's own landmarks through the real
  mapper: the centroid walks **+79.98 mm** and stays there, monotone — 0.66 mm
  at one second, then 28.4, 60.6, 77.2, 79.6. At the shipped 0.6 m that is the
  butter growing **15 %** while the player squeezes it. Per stage, `core.step`
  accounts for all 79.98 and `sim.step` for exactly 0.00. Sideways it is
  **+55.5 mm** over the same script, inside the ±140 mm walls so nothing catches
  it. Gated as a defect in `depthPin.test.ts`.

  **Two causes, and only one of them is a bug.**

  *The bug — `CoreConfig.balanceMomentum`, wired, OFF.* The balanced pair's sum
  counted the PUSH alone, while the friction block writes `pos` without `prev`
  and the lift block writes `prev` without `pos`. So a squeeze that must not
  move the object imposed net momentum every substep. Counting all three, with
  `pos` and `prev` taking their own means, cuts the sideways drift **55.5 →
  -11.1 mm**. Ablation says neither term is the culprit alone, so nobody should
  try deleting one: friction off reads **-82.8 mm**, the lift off **+111.2**.
  What stops it shipping is the COAT — all three "has not gone inert" guards in
  `playProbe.test.ts` fire, the rig picking 0 plates where it must pick some and
  the sixty-second survivor count reading 1.125 against 1.5. Consistent rather
  than surprising: picking needs relative motion between hand and coat, and this
  removes the shove that was supplying it. It may be the right direction — §0
  exists because the coat died in ten seconds — but it means re-taking
  `PICK_SPEED` against the corrected physics, and a coat economy retuned as a
  side effect of a solver fix is the kind of change this project has had to undo
  before.

  *The one that is not a bug — `CoreConfig.pinDepth`, wired, OFF.* With the
  balance fixed, z barely moves: 79.98 → 68.1. The rest is GEOMETRY, and it
  follows from the bargain `handSkeleton.ts` struck. Bones are flattened onto
  the object's mid-depth plane and the stick is 30 mm thick, so a ~10 mm finger
  capsule sits ENTIRELY INSIDE the butter, and a body impaled on a wire at its
  own mid-plane runs away from any offset it picks up along that wire's normals.
  Monotone runaway; no amount of balancing touches it, because it is not a net
  force. Pinning each piece to its own mid-depth plane takes the drift to
  **+0.05 mm**, and it is the counterpart of the flattening bargain rather than
  a plaster on it: the choice that makes depth unmeasurable is the choice that
  makes depth unstable, and the answer to both is that nobody owns the axis.

  It costs three gates and **all three push along depth**, which the app's input
  path cannot do — contacts are capsules flattened to mid-depth, and a grip
  rides a plane captured once at grab time. `core.test.ts`'s `pressFace` puts a
  sphere on the +z face and the volume-conservation comparison inverts by 0.1 %
  when the body cannot recede; `shellSim.test.ts`'s `poke` drives along a
  surface normal of (0.000, 0.028, 1.000) and ductile damage reads 0.326 against
  a 0.1 bound; `grip.test.ts`'s `pullApart` follows the PIECE's own principal
  axis, which after a tear has tumbled to (0.740, 0.592, 0.319) — 18.6° of depth
  — so the second tear never nucleates.

  **What is left to decide is a product question, not a physics one**, which is
  why both flags are off rather than one of them guessed at: whether a butter
  that cannot be pushed in depth is the toy the owner wants, and what the coat
  economy should read once a squeeze stops shoving. Both need a pass with these
  numbers as the baseline.

- **Nine preset fields have no consumer**: `rateCrossover`, `rateStiffening`,
  `dynamicYieldRatio`, `packMin`, `packMax`, `branchP`, `tortuosity`, plus the
  whole `appearance.ior`/`sssRadiusMm`/`sheen` group and the entire `audio`
  block. `rateCrossover` is documented in the presets as *the* kinetic-sand
  parameter, and rate stiffening is what would make a fast pull snap while a slow
  pull stretches — precisely the distinction a tear model needs.
- **Dead code, and one of the two was worse than dead.** `src/sim3d/srf.ts`
  (238 lines + 305 of tests) and `src/input/mouseInput.ts` (117 lines) are
  imported by nothing — verified by grep, not by reading this entry.

  `mouseInput.ts` is **FIXED**, and the trap was in two places rather than one.
  Its header documented `left = press, shift = grab`; `main.ts:216` binds
  `left = grab, right or shift = press`; and `onDown` IMPLEMENTED the header
  rather than the app, so anyone wiring the fallback up would have shipped
  inverted controls. Worse, `onKey` set `grabbing = e.shiftKey` on every key
  event, so merely holding shift grabbed the object with no click at all. Both
  corrected, the key listener removed (the shipped path reads shift at click
  time and keeps no state of its own), and the header now leads with the fact
  that it is unwired. `README.md`'s control table was right throughout, which is
  the only reason this never reached a player. Not gated: vitest here has no
  DOM, so the binding is checked by reading `main.ts` — which is exactly how it
  came to be wrong.

  `srf.ts` is **left alone deliberately.** It is a generalised Kelvin chain with
  a Perzyna slider and a densification lock, and its header carries the
  derivation plus four decisions each recorded as "arrived at by getting it
  wrong first". That is unwired design rather than dead weight, and this
  repository has no remote — deleting 543 lines of worked-out rheology from the
  only copy is not a tidy-up. Wire it or keep it; do not bin it on a line count.

  `Shard.component` is **gone.** It was declared "component id, updated by
  union-find as bonds open", set once to the shard's own index and never touched
  again — but the part this entry missed is that NOTHING READ IT. Every
  `.component` in the tree belongs to `CoreLattice` (`componentCount`,
  `componentAt`, `componentGeneration`, `nodeComponent`). A field that is both a
  lie and unread can only mislead the next person who trusts its docstring, and
  there is no design in it to preserve, so it is deleted rather than corrected.
  If the shell ever needs plate components, `ShellSim` already computes them. `src/sim3d/__headSim.ts`
  is gone — it was a 1138-line verbatim snapshot of `shellSim.ts` and it was
  deleted with the ring work.
- **EVERY GESTURE TEST IS FED A SYNTHETIC HAND, and green there means the code
  ran, not that the gesture works.** `makeHand()` in `src/input/testing.ts`
  builds landmarks from parameters; its own header admits real captures would be
  better fixtures. Worse than the header knew: it fills every landmark with the
  hand's centre and then overwrites only nine of the twenty-one, so every PIP
  and DIP sits on top of the wrist. A skeleton built from one is not a hand,
  which is why `handSkeleton.test.ts` is on the recorded fixture throughout. The
  same hole bit `handContacts.test.ts`'s own `palm()` helper, which set a wrist
  and a middle knuckle and nothing else — harmless while a palm was one sphere
  between them, and two spars running to the stage origin the moment it became
  a plate. This is not a small caveat: the grab hysteresis in
  `handModel.ts` is written, tested and green (`input.test.ts:167`, "holds the
  grab through the hysteresis band") and on a real hand the latch flickers in
  1–3 frame bursts. Every "four verbs reachable and measured" figure that used
  to head §4 came through this door. Until a recorded-landmark fixture exists in
  the repository, treat that whole suite as untested.
- **`__butter.angles()` was showing ONE view eight times, and habit 2 rests on
  it.** Eight byte-identical JPEGs, one md5 across the set: it moved the camera,
  then `capture → resize → applyLens` re-asserted the locked-off shot before
  anything drew. Two chats found it independently on the same day, both on pixel
  buffers rather than by looking. Fixed, and it now fingerprints its own captures
  and throws if they all hash alike. **Every visual sign-off taken before that
  fix saw the front, eight times** — which is worth remembering whenever this
  document says something "was checked from every angle". One live caveat: it
  takes its orbit radius from the current camera, so a lens change shows up in
  those files as an apparent size change. Do not read size off `angles()`.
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
