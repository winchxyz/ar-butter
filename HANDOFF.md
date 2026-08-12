# ar-butter — handoff to the project curator

You are taking over `ar-butter` as its **curator**. You do not implement. You
hold the state of the project, decide what is worth doing next, and dispatch each
task to a fresh chat with everything that chat needs to succeed without you.

Read this file, then `NEXT.md`, then `README.md`. `NEXT.md` is the live backlog
and it is written to be argued with — it carries measurements, and several of its
entries are corrections of earlier entries that turned out to be wrong.

---

## What the thing is

A browser toy: a 115 × 37 × 30 mm stick of butter under a shell of ~90 rigid wax
plates, manipulated by hand tracking through a webcam. The premise is the viral
"butter squishy dipped in wax" clip — you squeeze it, the coating craze-cracks
and comes away in flakes, and it sounds good.

**The genre changed on 2026-08-12, by the owner's decision, and most of this
repository was written for the previous one.** It is no longer the butter
composited into the player's own room. It is a **studio scene — the butter on a
table, seen from above** — with the webcam reduced to a **small service inset in
a corner**, and the player's hands drawn **into the scene, on the table**, as
virtual hands. The camera filling the frame was a testing arrangement, not the
product.

**It is built, as of 2026-08-13.** Choosing hands opens the table; `A` still
goes to the room. The shot stands 45° above the table at 0.242 m on the same
measured lens the room uses (`STUDIO_ELEVATION`, `STUDIO_DISTANCE` in
`scene.ts`), the table is 1.2 m so its edges are outside the picture, and the
hands are drawn full-viewport by `SceneHands` in `handOverlay.ts` — in BOTH
modes, so switching rooms can no longer take the aiming aid away. Measured
end to end through the shipped drawing, with a recorded hand: butter-to-hand
on screen **4.05 → 1.79**, and `look()` **93.7/10.0 → 97.7/62.1**.

Three consequences, because they invalidate work rather than merely redirecting
it. **Framing is now direction, not measurement**: `AR_DISTANCE` and
`AR_HORIZONTAL_FOV` were a measured claim about the player's webcam and are
correct for compositing over a room; on a table they do not bind, and "make the
butter big" is a camera decision rather than the object-translation problem it
was. **The drawn hand is promoted from debug overlay to the primary feedback
channel** — with the camera in a corner the player cannot see their own hands on
the object, so the virtual hand is the only thing that says where they are
reaching. And the studio mode this needs **already existed** behind `A`, with a
tray, a backdrop and its own lighting, and it measures better than the room does
(contact darkening 62.1 against 10.2, because a room has nothing to receive a
shadow). **The 72.5 this file quoted was mine and was wrong** — it is a figure
from a lighting sweep in `scene.ts`, not a reading of the shipped studio, which
measured 10.2 exactly like the room until the eye was raised. Do not take a
number out of a comment and quote it as the state of the build.

What did NOT change: the material. `docs/RESEARCH-06-squish-material.md` holds
regardless of where the camera stands.

Vanilla TypeScript, Vite, three.js r185, Rapier for debris, MediaPipe
HandLandmarker in a worker. No framework. `npm run smoke` is typecheck + tests +
build; 307 tests today.

Licence is PolyForm Noncommercial 1.0.0 — deliberately not MIT, commercial use
forbidden.

---

## How this project works, and it is not optional

Six habits carry more weight here than any individual decision. A chat that
ignores them produces work that has to be redone.

**1. Measure before believing anything, including yourself.** Nearly every hard
bug in this project's history was misdiagnosed first and the wrong thing was
fixed. The frame-wall spring was blamed on `solveShapeMatch` for a long time. A
"grip shatters a third of the shell" figure was an artefact of the test harness
restarting each leg of a carry. Most recently, a claim that torn pieces are
always exactly 2 plates came from a probe holding a reference to the shell taken
*before* `setCoating` rebuilt it — it was stepping a live core against a stale
simulation, and the number was meaningless. Publish the number, then act.

**2. Look from every angle, not one.** `__butter.angles('name')` renders eight
views into `.captures/`. A change that looks right from the front is routinely
wrong from above. This is how the corduroy in the wax was found, and it was
invisible in the metrics.

**3. Fix what you find, do not report it.** Side findings get carried through to
a fix and a gate in the same chat, not written up for later.

**4. Check the metric, not just the code.** A failing gate is very often
measuring the wrong thing — and so is a confident explanation of why it fails.
The contact-shadow gate read 10 against a bound of 40 for months, and this file
said that was correct because the shipped object floats 13 mm clear of the tray
so there is no contact to shadow. **Refuted on 2026-08-13.** The float is real
and measures 13.0 mm; the gate was reading the CAMERA. Nothing changed but the
eye's elevation, 12° to 45°, and the same floating object read 65. The shadow
was always cast, and from 12° the object stood between the camera and it. An
explanation that accounts for a number is not a measurement of it. Moving a
gate is allowed; moving one without saying why in the file is not.

**5. Comments carry the measurement, not the intent.** Constants in this codebase
sit next to the sweep that chose them and, where it happened, the value that was
tried and failed. `EPS_BREAK`, `ARRIS_DENSITY`, `creakFullLoad`, `FLANK_RELIEF`
(refuted and removed, with its numbers left behind) are all examples. A reader
must be able to tell a measurement from a guess.

**6. Do not stop early.** The user has said this four times, escalating. Finish
the whole task; an empty task list is not a stopping condition either.

**7. On how it FEELS in the hand, the owner is the instrument and the console is
the approximation.** Numbers can explain a complaint or locate its cause. They
cannot overrule it. This habit exists because the curator broke it: told that
the gestures were unusable, it called that "evidence, not a measurement", waited
for a frame-by-frame analysis, and then — because that analysis measured
*whether the caliper latched* rather than *whether the object was controllable*
— reported back that the gestures worked. Both were true and the second was
useless. The same recording, read again with the complaint taken as given, held
the answer all along: the latch flickers in 1–3 frame bursts, the tracker runs
at 10 Hz and decays to 9 as debris accumulates, and the object is dragged by
12 of its 425 nodes. This is habit 4 — check the metric, not just the code —
turned on a person instead of a gate, and it cost a day. When the owner reports
how something behaves under their own hands, that report IS the measurement;
the job is to find the mechanism, never to litigate the symptom.

**8. Three different fixes and the same complaint means the MODEL is wrong, not
the constants.** This is the counterpart to habit 1, and it is the one the
curator missed for a full day. Told the interaction was unusable, it dispatched
four tasks — which flag is wrong, which two constants are wrong, which threshold
chatters, which release rule is wrong — and every one of them found something
real. `angles()` really was showing one view eight times; the object really was
tethered to its own other half by a 0.4 mm window; the stick really was 2.0×
oversized. Each success confirmed the digging was in the right place, and the
digging was in the right place inside the wrong frame. What none of it could
ever produce was the owner's actual diagnosis, arrived at in an hour with no
access to the code: **there are no hands in this build, only spheres on
fingertips** — a statement about the model, unreachable by measuring any
constant. The same failure ran through the video analysis: eight questions were
asked of 5827 frames and all eight were framed inside the existing design, so
the answer could not come back. When a user reports the same class of failure
after two separate fixes, stop tuning and ask what the thing is modelled as.

---

## The state of it

### Working, and measured

- **Summon.** Open palm to the camera, 0.55 s, and the butter arrives at your
  middle knuckle. The same gesture recalls it if it drifts past 160 mm.
- **Squeeze.** Open two fingers around it and close — a caliper that must be
  opened around the object before it can close on it.
- **Grab.** Make a fist. A fist in each hand gives you both ends: pull apart to
  tear, turn to twist.
- **Roll.** Two open palms either side, closing and sliding, rounds it off —
  0.26 → 0.47 roundness in a minute.
- **Record.** `V` writes an mp4 with the synthesised audio in it.
- **The augmented room.** Lighting and sensor grain are both estimated from the
  camera frame and fed back into the render.
- **Tear.** Two fists apart tears the core in two at a 239 mm hand span.

### Known broken or unfinished, in the order I would take them

**This order was rewritten after the owner played the build on a real camera for
an hour and two screen recordings were scanned frame by frame
(`docs/CAMERA-01.md`, 5827 frames, every one decoded). It inverted the
priorities. What follows is what that measured, not what the plan predicted.**

1. **The object does not obey the hands, and that outranks everything about the
   wax.** The owner's words: cannot move it properly, cannot grab it reliably,
   cannot turn it at all, everything lags, and the times it worked were
   accidents. Every one has a located mechanism, and none of them is a tuning
   slip:
   - **Turning is not implemented.** `OrientationAccumulator` has four green
     tests and **zero production callers**, while `README.md` sells the gesture
     ("a fist in each hand … turn them to twist it").
   - **Tearing can happen exactly once, ever.** `core.ts:441`,
     `/** True once anything has broken, so nucleation only ever happens once. */`
     A half can never be torn again.
   - **A grip drags 12 of 425 nodes** through a force- and rate-limited spring
     (`core.ts:2067`, `:143`), so 20 mm requested delivers 9 mm and a soft body
     stretches instead of travelling. `NEXT.md` §1b already names the fix —
     accelerate the whole body — and nobody did it.
   - **The grab latch flickers in 1–3 frame bursts** (`CAMERA-01` Q4). The
     hysteresis that should prevent this is written AND green
     (`input.test.ts:167`) — because every test in that area is fed synthetic
     poses from `makeHand()`. See trap 1 below.
   - **The tracker runs at 10 Hz and decays with play**: 15 Hz on a pristine
     shell, 10 during collapse, 9 with 77 pieces on the floor, while the render
     holds 60 fps on every single frame. The low-fps explanation is refuted.

     **MECHANISM FOUND, and it is `numHands`.** With ONE hand in frame, a cap of
     two costs 43.9 ms an inference against 21.0 for a cap of one — and 9.6 ms
     more than actually finding two hands, because short of its cap MediaPipe
     re-runs palm detection every frame hunting for the hand it is missing. So
     the toy is at its most expensive exactly when the player has one hand up,
     which is what summon, squeeze and grab all are. `pump` drops any frame
     arriving mid-inference, so delivered rate is 30 Hz over an integer: 43.9 ms
     is above the 33.33 ms frame period and 21.0 is below it. That is the 15 Hz.

     The renderer was blamed for this and is not near it — the whole
     `scene.render()`, `gl.finish()` forced, is **0.6 ms** in the room. Both
     levers `NEXT.md` named are empty: the bitmap downscale is worth 3.6-5.7 %
     of inference and 0.0 Hz of rate on the real distribution.

     The fix is specified and measured but NOT built, because `handWorker.ts`
     cannot be reached by any test and the real pump does not run in a hidden
     pane. `NEXT.md` §4 carries the design, the variant that measurement killed,
     and the two instruments — `__butter.benchInference` and
     `__butter.benchInterleaved`. **It needs a window somebody can see.**
   - **The stick renders about 2.0× oversized.** Stick-length over hand-length
     measures 1.21 against a true 0.605; the real frame at the hand is
     766–867 mm where `AR_DISTANCE`/`AR_HORIZONTAL_FOV` assume 414 mm. The
     renderer is doing exactly what those two constants ask — it is not a bug in
     the code, it is two wrong numbers.
2. **The coating is a ten-second resource and then the toy is inert.** Measured:
   0 → 77 plates gone in ~10 s, then every shell counter frozen for the last
   44 s of one recording and 23 s of the other. The player spends most of a
   session squeezing a bare stick. Prime suspect, unproven: `main.ts` calls
   `disturb` every frame for any contact above 0.05 m/s — the test rig sheds 3
   plates where the live app sheds 84.
3. **Sheets now come off whole — this is BUILT, do not dispatch it again.** The
   plan is `docs/RING-PLAN.md`, kept verbatim, and it was implemented in full
   (ring router, compound release body, arris fix) plus the measuring instrument
   `src/sim3d/releaseProbe.ts`. Confirmed: §1's baseline reproduces to the digit
   at `bd6965a` and does NOT describe what came after it.

   **This entry used to warn that the ring makes item 2 worse — that was my
   guess and it is refuted.** Measured on `85492bb`, the tree that carries the
   majority-cling rule and not the ring: 86.5 of 90 plates gone in ten seconds
   against today's 78.5, and with the pick path switched off 65.5 against 27.5.
   The ring MORE THAN HALVED what the coat sheds unaided. The rule inversion I
   worried about is real and worth about 8 plates in ten seconds, and it is
   swamped by the pick path, which is worth 59.

   The diagnosis: the crack opens a MESH, not a curve. 84 open bonds forming
   117 junctions and 40 independent cycles, none of which encloses a region — it
   eats plates from the inside rather than drawing a line around them. The plate
   graph was never the constraint; hand-opening exactly the 14 boundary bonds of
   a real 6-plate blob detaches all six, and the boundary-to-internal ratio
   *improves* with size.

   The design: track the region, not the curve. A ring carries the piece it is
   cutting, so its front is a closed curve by construction; it grows toward
   `flakeAreaMm2` (authored in every coating and read by nothing) and cuts its
   own boundary with `share = 1 − open/total`, a statics identity rather than a
   knob.

   A compressed version was built and reverted. It measured **3–4 plates at
   447–495 mm² across four layout seeds**, with light presses still chipping —
   the right band — but skipped the plan's girth cap, zombie-seed fall-through
   and compound release body, and reconciling the gates became trading one red
   for another. The tree is at the last green state on purpose.

   **Two measurement rules from that pass matter more than the design itself.**
   The metric is *largest coherent single-step release* — plates leaving on the
   same step AND adjacent in the bond graph — not "largest surviving non-main
   component"; on one tree those read 1–3 and 1, and every previous session
   measured the wrong one, twice by me. And piece size is strongly
   seed-dependent (6, 20, 6, 7 at one setting), so **any single-seed number is
   noise**. A "23 plates" figure I quoted was exactly that.
2. **Nobody has used it on a real camera except the owner**, and every session so
   far has found something no test could. Scale, the summon threshold and
   `GRAIN_GAIN` in particular are calibrated against reasoning, not against a
   sensor.
3. **The debris obstacle is an axis-aligned box** standing in for a deforming
   lofted superellipse. It will read wrong now the object is routinely turned.
4. **No post-processing chain, deliberately.** Every stock pass composites onto
   an opaque buffer and the shipping mode needs the framebuffer transparent. That
   rules out GTAO, bloom and depth of field until someone writes an alpha-correct
   chain. Weigh it against the fact that AO on a 1 mm crack gap is invisible
   against a live camera image anyway.

---

## Dispatching a task

Each task goes to its own fresh chat. That chat has no memory of this one, so the
brief has to stand alone. Give it:

- **The one sentence of what changes**, in terms of behaviour rather than code.
- **The measurement that says it is wrong now**, with the number. If there isn't
  one, the first job is to take it.
- **The files.** Real paths. This codebase rewards knowing where to look:
  `src/sim3d/core.ts` is the lattice, `shellSim.ts` the bonds and cracks,
  `shell.ts` the plate layout, `src/input/handContacts.ts` the gestures,
  `src/render3d/scene.ts` the camera, lighting and augmented room.
- **The gate it has to end with**, as an assertion with a number in it.
- **The habits above**, or at least points 1, 2 and 5.

Do not send two chats at the same file. Do not send a task whose first step is
"work out what the problem is" without saying so explicitly — that is a
measurement task and it should end with a number, not a fix.

---

## Traps that have already cost time

- **A replay harness that advances the model before it samples reads the FUTURE,
  and everything it ever said has to be re-taken.** `replayCapture` stepped to
  detection `i+1` and then sampled at times between `i` and `i+1`; `sample()`
  clamps age to zero, so every sample came back freshly updated — all 1775 hand
  samples at confidence exactly 1.0, on a feed where the live model drops the
  hand for half of every gap. The harness never exercised the delivery path at
  all, and it is the instrument behind every caliper number in `NEXT.md` §4,
  §4b and §4c. The shapes survived the re-take; the numbers did not. **It was
  caught the right way and the rule generalises: the chat noticed a gate that
  had just started AGREEING with it** — a latch-stability test suddenly reading
  88 % against 58 % — and went looking for the instrument instead of banking the
  win. Corrected, that quantity does not move at all: 214 samples of 421 either
  way. A number that suddenly flatters the change you are making is a reason to
  audit the harness, not to celebrate.

- **`npm run vendor` is mandatory in every fresh worktree, and forgetting it
  looks exactly like broken hand tracking.** `public/` is not in git, so a new
  worktree has no MediaPipe wasm and no hand model. The app then reports
  "Hand tracking failed to load: Failed to fetch dynamically imported module …
  vision_wasm_module_internal.js. Falling back to the mouse", which reads as a
  tracker fault and sends the reader into `handTracker.ts`. It is missing files.
  Copying `public/` from another worktree is faster than re-downloading 60 MB.

- **`__butter.angles()` spent an unknown period showing ONE view eight times,
  and habit 2 rests on it.** The eight JPEGs it wrote were byte-identical — one
  md5 across the set — because it moved the camera and then called
  `capture → resize → applyLens`, which re-asserted the locked-off shot before
  anything was drawn. Two separate chats found it independently on the same day,
  both by checking pixel buffers rather than by looking. It is fixed, and it now
  fingerprints its own captures and throws if they all hash alike. **Every
  visual sign-off taken before that fix saw the front, eight times.** If you
  ever see eight identical files again, that is a regression, not normal.
- **Every test of a hand gesture is fed a synthetic hand.** `makeHand()` in
  `src/input/testing.ts` builds landmarks from parameters, and the file's own
  header admits real captures would be better fixtures. So a green test in
  `input.test.ts` / `handContacts.test.ts` proves the code path runs, not that
  the gesture works — grab hysteresis is green and flickers on a real hand, and
  every "all four verbs are reachable and measured" number in `NEXT.md` §4 came
  through this door. Treat green there as untested until a recorded-landmark
  fixture exists.

- **Background agents write into this working tree, and one of them reverted
  mine.** A finished change was measured, and by the time it was committed the
  file was back at its previous state — `git status` clean, the edit simply
  gone. Commit as soon as a change measures, not after the write-up. Separately,
  one agent put a `process.env` read into `shell.ts` and the whole app stopped
  loading in the browser; another left directories of failing sweeps that read
  as a broken build. The test glob and tsconfig now exclude `__*` and `_*` under
  `src/`, and `peellab/` and `protolab/` are gitignored. If the app suddenly will
  not load, or an edit you are sure you made is absent, check `git status`
  before anything else.
- **`setCoating` rebuilds core, shell and sim.** Any probe holding references
  from before the call is measuring a ghost. This has produced published wrong
  numbers once already.
- **Never rewrite source files through PowerShell redirection.** `Set-Content`
  has corrupted UTF-8 in this repo twice. Use the editing tools.
- **`__butter` is the console surface** and it is DEV-only: `angles`, `look`,
  `handProbe`, `mapHands`, `setRoom`, `setCoating`, `tearTest`, `loadModel`,
  `debris`. Most measurements in `NEXT.md` came from it.
- **The physics timestep is `PHYSICS_DT` and nothing else.** Feeding `step()` a
  raw frame delta is a bug, not a shortcut; the resting shape is a function of
  the timestep.
- **The camera never moves.** That is a rule, not a default — a locked-off shot
  is what the reference looks like and camera motion is the one real
  motion-sickness vector in a toy whose audience is trying to relax.

---

## What "done" looks like

**Rewritten 2026-08-12 with the genre. The previous sentence — "a stick of
butter appears in their hand" — described the room composite and is kept here
because a lot of `NEXT.md` still argues for it.**

Somebody who has never seen it opens the page and there is a slab of butter on a
table, seen from above, filling most of the screen. Their hands appear on the
table beside it, and the webcam sits small in a corner where it does not compete.
They press into it with both hands and it **stays** pressed. They fold it over
itself and knead it, and the wax cracks off in sheets with a sound worth wearing
headphones for, and the sheets stay in the mass rather than falling away. They
tear it and push the pieces back together and they join. They press `V`, and send
the clip to a friend.

Everything in `NEXT.md` is in service of that sentence, and roughly half of it
was written in service of the old one. Read it with that in mind: its
measurements are good, its priorities are a year of a different product.
