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

By default the butter appears **in the player's own room**, composited over the
camera image, summoned onto an open palm.

Vanilla TypeScript, Vite, three.js r185, Rapier for debris, MediaPipe
HandLandmarker in a worker. No framework. `npm run smoke` is typecheck + tests +
build; 178 tests today.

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
measuring the wrong thing. The contact-shadow gate reads 10 against a bound of
40, and that is correct — the shipped object floats 13 mm clear of the tray, so
there is no contact to shadow. Moving a gate is allowed; moving one without
saying why in the file is not.

**5. Comments carry the measurement, not the intent.** Constants in this codebase
sit next to the sweep that chose them and, where it happened, the value that was
tried and failed. `EPS_BREAK`, `ARRIS_DENSITY`, `creakFullLoad`, `FLANK_RELIEF`
(refuted and removed, with its numbers left behind) are all examples. A reader
must be able to tell a measurement from a guess.

**6. Do not stop early.** The user has said this four times, escalating. Finish
the whole task; an empty task list is not a stopping condition either.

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

1. **Sheets still do not come off whole — and this one is fully designed, so
   dispatch it first.** The plan is `docs/RING-PLAN.md`, produced by a
   sixteen-agent pass and kept verbatim. Do not re-derive it.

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

Somebody who has never seen it opens the page, shows the camera an open palm,
and a stick of butter appears in their hand. They squeeze it and the wax cracks
with a sound worth wearing headphones for. They pull it apart slowly. They press
`V`, and send the clip to a friend.

Everything in `NEXT.md` is in service of that sentence.
