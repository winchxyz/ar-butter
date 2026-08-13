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
build; 358 tests today. **One of them now BUILDS the artefact and runs it**, which
no stage of that command did until 2026-08-13 — see the trap below, and
`NEXT.md` §4g.

Licence is PolyForm Noncommercial 1.0.0 — deliberately not MIT, commercial use
forbidden.

---

## How this project works, and it is not optional

Nine habits carry more weight here than any individual decision. A chat that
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

**9. "It cannot be tested" is a fact about where the code SITS, and the answer
is to move it.** Vitest here has no DOM, so `main.ts`, `scene.ts`, `camera.ts`,
`handTracker.ts`, `handWorker.ts` and `debris.ts` are executed by nothing — and
that is the wiring layer, where nearly every defect in `NEXT.md` lives. Three
times now the response has been to probe by hand and hope: the grip bookkeeping
that survived a rebuild, the room that a rebuild dropped, and a fully specified
tracker fix that sat unbuilt for a session because the file it belonged in could
not be run. The third one is what settled the rule. A policy is arithmetic over
integers and milliseconds; it does not need a GPU, and it only looked as though
it did because it was written next to one. Lift the decision into its own module
and gate it there, leaving the untestable file holding only the calls that
genuinely need a browser. Then build the instrument for what is left — see the
first trap below, and note that the instrument found its own bug on its first
run.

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
- **Twist.** A fist takes two grips either side of the palm, so turning both
  hands through 90° turns the body 72° about the stick's own axis. This is the
  gesture `README.md` has always sold and the code did not have.

### Closed since this list was written, and NOT to be dispatched again

**This section used to be item 1 of the list below — "the object does not obey
the hands" — and it was the right list.** It came out of the owner playing on a
real camera for an hour and two screen recordings scanned frame by frame
(`docs/CAMERA-01.md`, 5827 frames, every one decoded), and it inverted the
priorities the plan had predicted. Every entry on it is now fixed and gated. It
is kept as a list of names rather than deleted, because a chat that reads an old
commit message or an old paragraph of `NEXT.md` will meet these claims again and
needs to know they are dead. **Each was checked by running its gate for this
rewrite, not by reading a status line.**

- ~~**Turning is not implemented.**~~ `OrientationAccumulator` no longer exists
  anywhere in `src/`, and `handContacts.rotation()` — which used to return a
  hardcoded zero — is live. A fist takes two grips either side of the palm, and
  90° of hand gives 72° of body about the stick's own axis. `twist.test.ts`,
  four gates, angle AND axis.
- ~~**Tearing can happen exactly once, ever.**~~ `grip.test.ts`, "a piece can be
  torn again → halves a half instead of stopping at two": 2 pieces after the
  first tear, 3 after tearing a half, the second split at 4.15 s.
- ~~**A grip drags 12 of 425 nodes, so 20 mm requested delivers 9 mm.**~~ The
  11.0 mm constant shortfall was static sag — g/ω² for the 5 Hz grip spring —
  and not lag. `carryPieces` translates the whole piece rigidly toward the mean
  demand of the hands holding it. Gated: an ordinary carry opens 6 bonds of 444,
  drops nothing, and lifts **19.0 mm of a requested 20**.
- ~~**The stick renders about 2.0× oversized.**~~ Two constants, not a bug in
  the renderer. `AR_DISTANCE`/`AR_HORIZONTAL_FOV` are 0.6 m / 68.5° framing
  817 mm, and size is now a knob the player turns with the summon. `NEXT.md`
  §4b, §4c.
- ~~**The coating is a ten-second resource and then the toy is inert.**~~ The
  mechanism was ALIASING in the pick path, not speed: contact velocity divided
  by one 120 Hz step while landmarks arrive at 10, so a merely shaking fingertip
  handed it 0.72 m/s. `disturb` judges a 0.5 s average now. Sixty seconds of
  play leaves **45.8 plates of 90** against 2.0, gated in `playProbe.test.ts`.
  `NEXT.md` §0 is the account, including the second suspect that was real
  arithmetic and swamped by the first.
- ~~**Sheets do not come off whole.**~~ Built in full — ring router, girth cap,
  compound release body — and gated by eleven tests in `ring.test.ts`: 5, 9, 20,
  6 plates severed in one coherent step across four layout seeds, against 2, 2,
  2, 2 before. `docs/RING-PLAN.md` is the plan and `NEXT.md` §1 the record.
  **Two measurement rules from it outlive the design and still bind: the metric
  is *largest coherent single-step release* — plates leaving on the same step
  AND adjacent in the bond graph — and piece size is so seed-dependent (6, 20,
  6, 7 at one setting) that any single-seed number is noise.**

### Known broken or unfinished, in the order I would take them

1. **The tracker's rate — the mechanism is fixed, the rate is unconfirmed.** The
   owner played at 10–15 Hz — 15 on a pristine shell, 10 during collapse, 9 with
   77 pieces on the floor — while the render held 60 fps on every single frame.
   The renderer was blamed for it and is not near it: the whole
   `scene.render()`, `gl.finish()` forced, is **0.6 ms** in the room.

   **The mechanism is `numHands`, and it is now BUILT.** With ONE hand in frame,
   a cap of two costs 43.9 ms an inference against 21.0 for a cap of one — and
   9.6 ms more than actually *finding* two hands, because short of its cap
   MediaPipe re-runs palm detection every frame hunting for the hand it is
   missing. So the toy was at its most expensive exactly when the player had one
   hand up, which is what summon, squeeze and grab all are, and `pump` drops any
   frame arriving mid-inference, so delivered rate is 30 Hz over an integer:
   43.9 ms is above the 33.33 ms frame period and 21.0 is below it.

   `src/input/handSchedule.ts` is the policy, with twelve gates — cap 1 on EVERY
   frame so the aiming stream never switches tracker, plus a cap-2 probe on
   every tenth purely to notice a second hand. Publishing the probe's result
   instead is 40 % cheaper, was measured, and is REFUTED: two instances disagree
   about the same hand by 7–10 mm typically and 19–26 mm at p90, which is the
   noise `CLOSURE_TAU_MS` was built to remove. The bitmap downscale, the other
   lever `NEXT.md` named, stays empty at 3.6–5.7 % of inference and 0.0 Hz.

   **Confirmed live, GPU delegate, through the real worker, 40 frames**: two
   instances build, 40 of 40 published from cap 1, the probe on exactly every
   tenth frame, 0 stream switches.

   **What is left is the rate itself, and it is the only thing here that needs a
   person with a screen.** The live fixture was a painted canvas with no hand in
   it, so its cost figures say nothing about a distribution taken on real hands,
   and a pane that does not composite cannot measure a rate at all. With a real
   camera, or a clip dropped in `public/clips/`: `__butter.trackerStats()` should
   read `interleaved: true`, `cap: 1`, and an `fps` near 27 with one hand up
   against 15 before. `__butter.trackerStep(n)` drives frames without
   `requestVideoFrameCallback`, which is what made this unverifiable before —
   rVFC fires once in a hidden pane and then stops.
2. **The grab latch still flickers, less.** `CAMERA-01` Q4 counted 1–3 frame
   bursts. It reproduces with the object between the fingers, and the cure is
   NOT the compression band this list used to name — it is `CLOSURE_TAU_MS`,
   which takes the bursts from three to one. Three single-sample gaps are left,
   and that is what is open here.

   The other half of this entry is now closed. The same window holds three
   genuine tracker dropouts, of 3, 5 and 3 frames, which a player sees as the
   drawn hand itself blinking — and the reason no gate covered it was not that
   nobody wrote one. **A capture's `hands` is the tracker's own OUTPUT, so the
   fixture was structurally blind to the tracker missing a hand**: those frames
   read as "no hand in front of the camera", which is the exact failure reported
   as fingers that "теряются иногда". `bridgeDropouts` labels a gap bounded on
   both sides by tracked hands and shorter than 250 ms, recovering exactly the
   15 frames, and the shipped 500 ms fade blanks 0 % of them against 53.1 % at
   the old 220. Two things fell out: the fade invents **no** hands at all here
   (the ghost count everyone had been comparing was 15 frames of tracker
   dropout, not 15 hallucinations), and 300 ms would not have been enough.

3. **Nobody has used it on a real camera except the owner**, and every session so
   far has found something no test could. `GRAIN_GAIN` in particular is
   calibrated against reasoning, not against a sensor. So is the camera-privacy
   chip's layout, which was written in a shape that cannot wrap rather than one
   measured to fit, because the pane it was built in cannot screenshot.
4. **The object walks away from a squeeze, three mechanisms deep, and the last
   call is the owner's.** Six ordinary squeezes of the owner's own landmarks
   walk the centroid **+79.98 mm** along the view axis — which since `NEXT.md`
   §4c is the SIZE knob, so the butter grows 15 % while the player squeezes it.

   A third contributor was found while gating the momentum property and it is
   the one nobody had: with **no contacts at all**, two grips squeezing 12 mm
   symmetrically and then releasing, the body walks **12.5 mm** on its own in
   the ten seconds after the hands let go — along the axes it bulged in, never
   along the squeeze axis, without tearing. 0 mm squeeze drifts a picometre and
   6 mm drifts 0.39, so it is depth-dependent and 12 mm is exactly what the
   caliper's own cap imposes. Gated as a defect in `sim3d/momentum.test.ts`.
   Subtract it before re-taking the +79.98.
   `CoreConfig.balanceMomentum` fixes a real momentum bug and costs the coat
   economy; `CoreConfig.pinDepth` fixes the geometric remainder and costs three
   gates that all push along depth. `NEXT.md`'s "no z containment" entry has the
   per-stage diagnosis. What is undecided is a product question: whether a
   butter that cannot be pushed in depth is the toy the owner wants.
5. **"Filling most of the screen" is a ratio of 3.0 and the playable band is
   1.0–1.8.** A hand cannot straddle something wider than itself, and the
   thumb-against-palm jaw that was supposed to reach past 1.8 buys 15 % of
   aperture against an object that has doubled — tens of squeeze samples against
   hundreds below. Going further needs a bigger OBJECT, a block rather than a
   domestic stick, and that is the owner's call rather than a measurement.
6. **The debris obstacle is a box, and it is now the right box in the wrong
   shape.** ~~It is axis-aligned and will read wrong now the object is routinely
   turned.~~ That half is fixed and gated: measured through the shipped twist,
   a world-aligned box around a rolled stick is **1.65× the volume** of one that
   turns with it and stands 5.4 mm proud of a 30 mm thickness, so wax that
   should rest on the butter rested on air above it. `componentBox` fits in the
   piece's own polar frame now — and its rotation cross-checks to 72.1° against
   the 72° `twist.test.ts` measures by a completely different route.

   What is left is the shape itself: still a cuboid standing in for a deforming
   lofted superellipse, so it is square where the stick has an arris. Worth much
   less than the orientation was — a corner is millimetres where the roll was
   centimetres — and it wants a convex hull refreshed from the lattice rather
   than another box.
7. **`worker.format` says one thing and the artefact does another, and nobody
   has decided which is wanted.** `vite.config.ts` asks for `'es'`; `vite build`
   emits a classic worker anyway, and `vite dev` serves a module one. The app no
   longer depends on the answer — `usesModuleRuntime` asks the scope at runtime
   and `artefactLoad.test.ts` pins all three scopes against the built bundle —
   so this is a question about intent, not a defect. Worth an hour only if
   somebody wants the two builds to agree.
8. **No post-processing chain, deliberately.** Every stock pass composites onto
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

- **"It cannot be verified from here" is now mostly false, and it was an
  expensive thing to believe.** The `numHands` fix was specified, measured and
  left unbuilt for a session on the grounds that `handWorker.ts` is unreachable
  by any test and the real pump does not run in a hidden pane. Both halves were
  true and neither was the end of it. The POLICY moved into
  `src/input/handSchedule.ts`, which is arithmetic over integers and takes
  twelve gates; and `HandTracker.step()` pushes one frame through the identical
  path — `createImageBitmap`, the postMessage, the worker's own schedule — off a
  promise instead of off `requestVideoFrameCallback`, so a `for` loop is a feed
  even in a pane where rVFC fires once and stops. A video element fed by
  `canvas.captureStream(30)` needs no camera permission and no clip.

  What that still cannot reach is a RATE, because `step` waits for each frame
  where `pump` drops it, and cost figures taken on a painted canvas are not
  cost figures — MediaPipe finding no hand is not MediaPipe tracking one. Say
  which of the two you have.

  **The PRODUCTION build is reachable too, and the claim that it was not cost a
  day.** 3165761 said "the preview tooling starts the dev server whatever
  configuration it is given" and committed an `ar-butter-dist` launch config it
  believed it could not drive. That config works: `vite preview` on 4173, and the
  page there has no `@vite/client` and no `__butter`, which is how you tell which
  build you are looking at. A production build has no console surface, so drive
  the shipped worker chunk directly — `fetch` the built entry, regex out
  `handWorker-*.js`, `new Worker(url)` exactly as the entry does, post `init`,
  and feed it `createImageBitmap` of a seeked `<video>`. That is the whole
  instrument, and it is what took the reading below.

- **The suite was blind to whether the thing it built could load, and both
  possible wrong answers had shipped by the time anyone checked.** `npm run
  smoke` is typecheck + vitest + build, and no stage of it executes what the
  last stage writes. So the toy shipped its entire history with hand tracking
  dead in every production build, the fix for that broke the dev server the same
  way, and typecheck, build and 346 tests were green for both.

  The mechanism was one predicate, and the truth table it was written against is
  wrong. **`importScripts` is defined in BOTH workers** — it is on
  `WorkerGlobalScope` either way, and in a module worker it exists and throws
  TypeError. Measured, by posting `typeof` out of a blob worker of each kind:

  | scope | `document` | `importScripts` | calling it | `useModule` |
  |---|---|---|---|---|
  | main thread | `object` | `undefined` | n/a | false |
  | module worker | `undefined` | **`function`** | **TypeError** | **true** |
  | classic worker | `undefined` | **`function`** | ok | false |

  Every predicate that reads that middle column without calling it is a
  constant. `usesModuleRuntime` in `landmarker.ts` calls it, and
  `artefactLoad.test.ts` builds the bundle and runs the emitted worker chunk in
  a Node `vm` shaped like each of the three scopes, asserting which wasm loader
  it asks for. Put either old predicate back and it goes red — checked, because
  a gate nobody has seen fail is not a gate.

  **Confirmed behaviourally, `vite preview`, shipped chunk, GPU delegate**:
  `ready` with `interleaved: true`, and 12 of 12 frames of `clips/b.mp4` at
  t=6.0 returned exactly one hand at handedness 0.63–0.95. That is the first
  hand this project has detected in a production build. `NEXT.md` §4g is the
  account.

- **A SECOND MediaPipe landmarker in the worker will not build, and the error
  names nothing.** `createFromOptions` throws a bare "ModuleFactory not set."
  tasks-vision loads its runtime with `await import(wasmLoaderPath)`, relies on
  that module's top-level side effect to set `globalThis.ModuleFactory`, and
  then CONSUMES it — `self.ModuleFactory(...), self.ModuleFactory = self.Module
  = void 0` — while an ES module import is cached, so the second create finds
  nothing. `landmarker.ts` gives each create in module mode a distinct loader
  URL. Caching the fileset instead does nothing: the throw is inside
  `createFromOptions`, not inside `forVisionTasks`.

  **The instructive part is why no instrument caught it.** `benchInterleaved`
  builds FOUR landmarkers and works, because it runs on the MAIN thread, where
  tasks-vision injects a `<script>` tag and re-running a classic script
  re-assigns the global every time. It was written specifically to de-risk this
  change and it measured the wrong thread. An instrument that runs somewhere
  else measures somewhere else.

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
  `debris`, `trackerStats`, `trackerStep`. Most measurements in `NEXT.md` came
  from it.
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
