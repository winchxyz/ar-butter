# CAMERA-01 — what two screen recordings actually show

First session on a real camera. This file is a **measurement report only**: no
diagnosis, no fixes. Every number came out of the pixels, and the method that
produced it is named so it can be repeated or refuted.

## The recordings

| | video A | video B |
|---|---|---|
| file | `Запись 2026-08-11 002457.mp4` | `консоль.mp4` |
| size | 1918 × 1084 | 1918 × 1022 |
| rate | 30 fps | 30 fps |
| length | 138.4 s / 4152 frames | 55.8 s / 1675 frames |
| DevTools | closed | docked right, occupies x ≥ 1516 |
| app viewport | x 0–1918, y ≥ 52 (browser chrome above) | x 0–1516, y ≥ 0 |

Both are the **augmented mode**: webcam image full-bleed, stick composited over
it. Hands roughly 60 cm from the lens. Both start at the `ASMR Butter` curtain
and the player chooses `Use my hands`.

## Method

Every frame of both recordings was decoded and scanned — 5827 frames, not a
sample. Contact sheets were used for narrative only; every number below came
from a per-frame scan.

**Marker colours were calibrated against measured in-frame rivals, not against
the source hex.** Markers are `MeshBasicMaterial`, opacity 0.7, drawn over the
camera image and then tone mapped, so a rendered marker is nowhere near its
authored value. Three successive tightenings were needed, each forced by a
measured false positive; the first two would have produced a wrong answer to Q1:

1. `r-g ≥ 45` also caught the lit SpongeBob shirt, (246,200,133), r-g = 46.
2. Ratio `g/r ≤ 0.73` fixed that but still caught the shirt's dark red mouth,
   (111,63,46), g/r = 0.57.
3. Final test — `r > 145`, `0.58 ≤ g/r ≤ 0.73`, `b/r ≤ 0.48`, `g-b ≥ 22`.
   Verified **0 blobs** on A f30/f60/f75/f1800 (no markers present) and
   **1–3 blobs** on A f1990/f2700 and B f375/f420/f900 (markers present).

Measured reference colours (A f180, B f375):

| thing | RGB | g/r | b/r |
|---|---|---|---|
| squeeze marker | (181,120,57) (184,127,69) (186,116,58) | 0.62–0.69 | 0.31–0.38 |
| `over` marker | (193,175,115) | 0.91 | 0.60 |
| `off` marker | (129,109,101) | 0.84 | 0.78 |
| butter body | (132,122,79) (139,128,87) | 0.92 | 0.60–0.63 |
| lit shirt | (246,200,133) | 0.81 | 0.54 |
| skin / face | (136,104,99) | 0.76 | 0.73 |

The butter was segmented separately (`g-b ≥ 30`, `b/r < 0.75`, `0.78 ≤ g/r ≤ 1.05`,
largest connected component). Sanity check that it is the right object: measured
540 × 175 px, aspect **3.09**, against the stick's real 115 / 37 = **3.11**.

---

## Timeline

| timecode | frame | what is visible | number |
|---|---|---|---|
| **A** 0:00 | 0 | curtain, `Use my hands` / `Use the mouse` | — |
| A 0:04–0:06 | 120–180 | butter present, two open palms | 90 plates · 0 cracks · 0 fallen |
| A 0:11.5 | 345 | first cracks | 5 cracks · 0 fallen |
| A 0:22 | 660 | still nothing off | 20 cracks · 0 fallen |
| A **0:23.90** | **717** | **first orange markers** | 50→61 cracks · 2→4 fallen |
| A 0:24.53 | 736 | collapse under way | 106 cracks · 17 fallen |
| A 0:25.60–0:25.97 | 768–779 | second squeeze | 119→124 cracks · 23→25 fallen |
| A 0:28 | 840 | shell mostly gone | 245 cracks · 62 fallen |
| A 0:32.5 | 975 | shell spent | 255 cracks · 77 fallen |
| A 1:06 | 1980 | squeeze registers, nothing breaks | 259 cracks · 84 fallen · squash 0.87 mm |
| A 1:34 → 2:18 | 2820–4152 | **counters frozen for the last 44 s** | 259 cracks · 6 attached · 84 fallen |
| **B** 0:04.03–0:06.20 | 121–186 | all console output lands | ✗1 ⚠3 |
| B **0:06.20** | **186** | **butter summoned into the palm** | 0 cracks · 0 fallen |
| B 0:10.83 | 325 | still pristine | 0 cracks · 0 fallen |
| B **0:12.30** | **369** | **first orange markers** | 36 cracks · 10 fallen |
| B 0:13.83 | 415 | collapse | 162 cracks · 39 fallen |
| B 0:21.33 | 640 | shell spent | 256 cracks · 78 fallen |
| B 0:31.83 → 0:54.3 | 955–1630 | **counters frozen for the last 23 s** | 257 cracks · 9 attached · 81 fallen |

---

## Q1 — which orange

**It is (b), the on-object markers. System (a), the hand skeleton, is not drawn
at all in these recordings.** Four independent lines, the last one decisive.

**1. The overlay is switched off in this mode.** `index.html:75` —
`#camera-panel.ar #camera-overlay { display: none; }`. In augmented mode the
preview panel becomes the full-bleed room and the skeleton canvas is removed.

**2. No preview panel appears in any frame of either recording.** The only piece
of the panel still on screen is its hint text, bottom-centre, reading
`two hands` (A) and `pinch to grab · poke to press` (B).

**3. The markers are where `scene.setCursors` puts them** — on the object and on
the fingertips in the main view. A f1800 shows four `off` markers riding the
fingertips of one hand, measured (131,111,102), (128,105,94), (119,99,92),
(95,85,75) against the authored `0x6a6157` = (106,97,87).

**4. The count and the split are impossible for the skeleton.** In
`handOverlay.ts:127` the tip colour is chosen from `hand.fingertips[f].press`,
but the overlay draws all five tips from one per-hand `press`, so on the
skeleton all five tips change together. That is never observed. At **B f375
(0:12.50)**, one hand carries simultaneously:

- **3 orange** — (975,520) (1027,508) (921,638), RGB (181,120,57) (184,127,69) (186,116,58)
- **1 pale `over`** — (1077,537), RGB (193,175,115)
- **1 grey `off`** — (1128,606), RGB (129,109,101)

Five markers, three states, one hand, one frame. That is exactly what
`CALIPER_PAIRS = [[0,1],[0,2]]` produces — `mark()` sets both cursors of each
pair, so tips 0, 1 and 2 (thumb, index, middle) go orange together while ring
and pinky stay `over`/`off`.

**Blend check.** Marker pixel (181,120,57) over butter background (132,122,79) at
opacity 0.7 inverts to an unblended ≈ (201,119,47), b/r = **0.23**. Authored
squeeze `0xff8a3d` has b/r = **0.239**; overlay `#ff9d4d` has b/r = **0.302**.

**How many, exactly:** never five, never ten. **Max simultaneous orange markers
is 3 in video B and 4 in video A** (4 = both hands contributing), across all
5827 frames. The brief's premise that there are "always exactly two" is wrong —
two is the common case, but the thumb is a member of *both* caliper pairs, so
one hand can show three.

---

## Q2 — fps and tracker rate

**Render fps is 60 on every frame examined, including every breakage frame.**
Tracker rate is **10 Hz**. Read directly off the HUD.

| timecode | frame | fps | sim ms | tracker |
|---|---|---|---|---|
| A 0:06.00 | 180 | 60 | 1.20 | GPU, **15 Hz** |
| A 0:23.33 | 700 | 60 | 2.00 | GPU, 10 Hz |
| A 0:23.83 | 715 | 60 | 1.90 | GPU, 10 Hz |
| **A 0:23.93** | **718** | **60** | **2.10** | **GPU, 10 Hz** ← breakage starts |
| A 0:24.33 | 730 | 60 | 2.80 | GPU, 10 Hz |
| A 0:24.53 | 736 | 60 | 2.20 | GPU, 10 Hz |
| A 0:25.03 | 751 | 60 | 3.30 | GPU, 10 Hz |
| A 0:26.13 | 784 | 60 | 4.10 | GPU, 10 Hz |
| A 0:26.53 | 796 | 60 | 2.50 | GPU, **9 Hz** |
| A 0:26.73 | 802 | 60 | 3.00 | GPU, 9 Hz |
| A 1:05.67 | 1970 | 60 | 2.30 | GPU, 10 Hz |
| A 1:05.93 | 1978 | 60 | 2.80 | GPU, 10 Hz |
| A 1:06.13 | 1984 | 60 | 3.20 | GPU, 10 Hz |
| A 1:07.13 | 2014 | 60 | 2.00 | GPU, 10 Hz |
| A 1:00.00 | 1800 | 60 | 2.90 | GPU, 10 Hz |
| B 0:06.67 | 200 | 60 | 1.20 | GPU, 10 Hz |
| B 0:30.00 | 900 | 60 | 2.60 | GPU, 10 Hz |

Every one of the 35 consecutive frames sampled across the video A collapse
(f700–f802, step 3) reads **60 fps**; `sim` ranges 1.70–4.10 ms. Every one of
the 23 frames across the 1:06 event (f1970–f2014, step 2) also reads 60 fps,
`sim` 1.90–3.20 ms.

**So the low-fps hypothesis is not supported by these recordings.** The render
was at its cap throughout. The one rate that is low is the tracker: 10 Hz
against a 60 fps render and a 120 Hz sim.

---

## Q3 — how long the event takes

**It is a ramp, not a jump.** Video A, first collapse, HUD read every 3rd frame:

| frame | t | cracks | fallen |
|---|---|---|---|
| 700–715 | 0:23.33–0:23.83 | 50 | 2 |
| 718 | 0:23.93 | 61 | 4 |
| 721 | 0:24.03 | 70 | 5 |
| 724 | 0:24.13 | 79 | 8 |
| 727 | 0:24.23 | 83 | 10 |
| 730 | 0:24.33 | 99 | 17 |
| 736 | 0:24.53 | 106 | 17 |
| 739–766 | 0:24.63–0:25.53 | 106 | 17 (plateau) |
| 769 | 0:25.63 | 119 | 23 |
| 802 | 0:26.73 | 159 | 34 |

- **Normal → first orange marker: ≤ 3 frames.** Orange appears at f717; cracks
  begin rising between f715 and f718. The two are simultaneous within sampling.
- **Orange → 17 plates gone: 21 frames (0.70 s)**, f715 → f736. Per 3-frame
  step the crack count rises +11, +9, +9, +4, +16, +4, +3 — monotone and
  gradual, with no single-frame discontinuity.
- **Whole shell: 0 → 77 fallen in ~10 s** (A, 0:22 → 0:32.5);
  **0 → 81 fallen in 9.5 s** (B, 0:12.3 → 0:21.8).

By the brief's own rubric (1–2 frames = teleport, 15–30 = ramp) this is
**a ramp at 21 frames**.

The same event in video B: 0 cracks at 0:10.83, orange onset f369 (0:12.30),
36 cracks / 10 fallen by 0:12.33, 162 / 39 by 0:13.83.

---

## Q4 — do the landmarks jump

The skeleton is not drawn (Q1), so joint-level motion cannot be read directly.
What *can* be measured is the on-object markers, which sit at MediaPipe
fingertip landmarks — so their displacement **is** landmark displacement.
Markers were matched between consecutive frames by nearest neighbour (< 120 px).

**Video B, f369–400 (across the first squeeze):**
82 matched steps · **88 % below 3 px** · median **0.0** · p90 **3.2** · max 60.0
(the 60 is the frame where the blob count goes 1 → 3, i.e. a new marker
appearing, not a marker moving).

**Video A, f714–782 (across the collapse):**
23 matched steps · 48 % below 3 px · median **3.2** · p90 **23.3** · max **41.3**.

Two things are visible and neither is a teleport:

- **The markers step, because the tracker is 10 Hz against 30 fps video.**
  Positions are piecewise-constant for ~3 video frames, then move. Sampled at
  A f2213–2239: (633,470) → (636,472) → (637,474) → (637,474) → step 32 px →
  (662,454), and so on. The 25–32 px steps are the tracker's update interval,
  not tracking failure.
- **The squeeze state flickers.** Through the video A collapse the markers are
  present at f717, absent f718–723, present f724–726, absent f727–728, present
  f729–731, absent again — the caliper latches and unlatches in 1–3 frame
  bursts rather than holding.

**No hand loss or hand swap was observed.** The HUD read `hands (GPU, N Hz)` on
every frame sampled in both recordings; the `hands — none detected` string never
appeared in any frame examined. Note this is a sampled result, not exhaustive —
see "what is not in the recordings".

---

## Q5 — scale, against the prediction

**Prediction was butter/hand = 115/190 = 0.61. Measured ≈ 1.20, so the butter
renders about 2.0× larger than it should relative to the hand.**

Butter length, oriented extent, four frames of video A plus video B:

| frame | t | length px | width px |
|---|---|---|---|
| A f240 | 0:08 | **540** | 175 |
| A f300 | 0:10 | **541** | 175 |
| A f360 | 0:12 | **540** | 219 |
| A f420 | 0:14 | **551** | 176 |
| B f186–206 | 0:06.2–0:06.9 | **423** | 145 |

Hand length, wrist crease → tip of the longest finger, measured off gridded
crops (the knuckle line in B was fixed by counting skin runs per scanline: the
fingers merge into the palm at y ≈ 440–460):

| frame | hand px | butter px | ratio |
|---|---|---|---|
| A f180 | 420 | 540 | **1.29** |
| A f240 | 438 | 540 | **1.23** |
| B f184/186 | 376–381 | 423 | **1.12** |

Mean **1.21**, spread **1.12–1.29**. Against the predicted 0.605 that is
**1.85–2.13×**, i.e. about **2.0× oversized**, not the 1.7× the brief guessed.

Hand-length estimation is the weak link here (the wrist crease is a judgement
call, ±25 px), which is why three frames are given rather than one. The butter
figure is not a judgement call — it is a colour segmentation whose aspect ratio
independently checks out at 3.09 vs the true 3.11.

**Independent cross-check that does not use the hand at all.** The rendered
butter occupies **540/1918 = 28.2 %** of video A's viewport and
**423/1516 = 27.9 %** of video B's. `render3d/scene.ts:793-795` sets
`AR_DISTANCE = 0.5` m and `AR_HORIZONTAL_FOV = 45°`, giving a frame
2·tan(22.5°)·0.5 = **414 mm** wide, in which a 115 mm stick is **27.8 %**.
Predicted 533 px in A (measured 540, +1.3 %) and 421 px in B (measured 423,
+0.5 %). **The renderer is doing exactly what those two constants ask.**

Inverting the same arithmetic on the hand: a 190 mm hand at 376–438 px of
viewport implies a real frame **766–867 mm** wide where the hand is, against the
414 mm the app assumes — ratio 1.85–2.09, which is the same factor arrived at
independently.

For the record, `README.md:51-52` and `NEXT.md:287` both describe this frame as
**577 mm at a 60° view**; the shipped constant is 45°. 577 mm would itself still
be narrower than the 766–867 mm measured here.

---

## Q6 — summon accuracy

Measured on video B, where the summon is unobstructed. The butter first appears
at **f186 (0:06.20)** — it is absent at f185 and full-size at f186, so the
placement is a single-frame teleport, as intended.

- Butter centroid at f186: **(897, 545)**, oriented length 423 px.
- Hand at f184, unoccluded: `WRIST` ≈ (950, 650) (±25 px), `MIDDLE_MCP` ≈
  (922, 450) (knuckle line fixed at y ≈ 450 by scanline run-counting).
- `main.ts:426` places the object at the **midpoint of wrist and MIDDLE_MCP**,
  not at the knuckle: target ≈ **(936, 550)**.

**Offset = 39 px** (range 39–51 px across the MCP/wrist uncertainty).

Converted two ways, because the two rulers disagree by the Q5 factor:

- **Real-world**, using the hand as the ruler (379 px = 190 mm → 1.99 px/mm):
  **≈ 20 mm** (range 20–26 mm).
- **In butter units**, using the stick as the ruler (423 px = 115 mm →
  3.68 px/mm): **≈ 11 mm** (range 11–14 mm).

Either way the summon lands within about a finger's width of its target. **Q6 is
the one thing measured here that is working as documented** — with the caveat
that README says "middle knuckle" while the code targets the wrist-to-knuckle
midpoint, and 39 px is roughly the distance between those two points.

---

## Q7 — what was attempted, and what answered

Intent is read from the picture; where it is not legible it is marked so.

**Video A**

| t | frame | attempt | response |
|---|---|---|---|
| 0:00–0:02 | 0–60 | curtain, chooses `Use my hands` | camera starts |
| 0:04–0:10 | 120–300 | both palms open to camera, butter already present at right | 0 cracks, 0 fallen; markers grey on fingertips |
| 0:11.5 | 345 | reaches toward the stick | first 5 cracks |
| 0:14–0:22 | 420–660 | hand moved over and around the stick repeatedly | 18–20 cracks, still **0 fallen** |
| **0:23.9–0:26** | **717–780** | **first caliper closes** (green `ready` f719–767 → orange `squeeze`) | **2 → 34 fallen in 2.8 s** |
| 0:28–0:32.5 | 840–975 | continues squeezing | 62 → 77 fallen; shell effectively gone |
| 0:34–0:51 | 1030–1540 | repeated squeezes, object carried around | 77–78 fallen; almost nothing left to break |
| 0:55.3–0:56.7 | 1659–1702 | object thrown/dragged, centroid jumps 765 px at f897 | object relocated |
| 1:06, 1:14, 1:17–1:25 | 1978–2549 | further squeezes, `squash` reaches 0.87 mm | **`fallen` never moves off 84** |
| 1:29.4–1:34.2 | 2683–2826 | longest single squeeze, 144 frames | no change in any counter |
| 1:36.9 | 2907 | centroid jumps 493 px | object relocated |
| **1:48–2:18** | **3240–4152** | a second yellow body sits fixed in the upper-right corner while the player works a separate one in front | **counters frozen 44 s** |

**Video B**

| t | frame | attempt | response |
|---|---|---|---|
| 0:00–0:04 | 0–120 | curtain | — |
| 0:06.1 | 184 | open palm held up | summon fires |
| **0:06.20** | **186** | — | **butter teleports into the palm** |
| 0:08–0:10.8 | 240–325 | both palms open, stick held | 0 cracks, 0 fallen |
| 0:11.4–0:12.3 | 342–374 | fingers open around the stick | green `ready`, 3 markers |
| **0:12.30–0:14.8** | **369–444** | **caliper closes** | **0 → 39 fallen** |
| 0:15.5–0:18.3 | 464–550 | second squeeze | 47 → 69 fallen |
| 0:19.8–0:21.3 | 595–640 | continues | 72 → 78 fallen |
| 0:25.5–0:30.5 | 765–915 | ready → squeeze twice more | 79 → 81 fallen |
| 0:32.7–0:37 | 982–1112 | ready → squeeze | **no change** |
| 0:39.7–0:49.5 | 1192–1485 | four more ready/squeeze cycles | **no change** |
| 0:31.8–0:55.8 | 955–1675 | object carried, turned | **counters frozen 23 s** |

The shape both recordings share: **the caliper works — a green `ready` run
precedes or overlaps the orange `squeeze` in 6 of B's 7 episodes and 19 of A's
21 — and the first successful squeeze destroys ~90 % of the shell inside 10 s.
Everything after that is the player squeezing a stick that has no wax left.**
Video A spends its last 44 s, and video B its last 23 s, with every shell
counter frozen.

**Not legible from the picture:** whether any of the two-handed motions between
A 0:36–0:56 were intended as tear, twist or roll; and what the player intended
at A 1:48–2:18, when a second body is parked in the corner.

---

## Q8 — the console

**Nothing is logged during play. Every message predates the first squeeze by at
least 6 seconds.**

The console region (x ≥ 1516) was diffed against the previous frame for all 1675
frames. **It changes on exactly 4 frames**, then never again:

| frame | t | what changed |
|---|---|---|
| 121 | 0:04.03 | MediaPipe / THREE messages appear |
| 124 | 0:04.13 | " (12505 px changed, the largest single change) |
| 128 | 0:04.27 | " |
| 186 | 0:06.20 | the favicon 404 error appears — badge goes ⚠3 → ✗1 ⚠3 |

Median per-frame change: **0 px**. After f186 (0:06.20) the panel is static for
the remaining 49.6 s, and the state at f1670 (0:55.67) is identical to f900.

Verbatim, in order:

1. `vision_wasm_module_internal.js:4663` — `I0811 ... 21:27:35.947000 2196592
   gl_context.cc:407] GL version: 3.0 (OpenGL ES 3.0 (WebGL 2.0 (OpenGL ES 3.0
   Chromium))), renderer: WebKit WebGL`
2. ⚠ `vision_wasm_module_internal.js:8369` — `W0811 ... 21:27:35.948999 2196592
   gl_context.cc:1119] OpenGL error checking is disabled`
3. `vision_wasm_module_internal.js:1363` — `Graph successfully started running.`
4. ⚠ `scene.ts:758` — `THREE.WebGLShadowMap: PCFSoftShadowMap has been
   deprecated. Using PCFShadowMap instead.`
5. ⚠ `vision_wasm_module_internal.js:8369` — `W0811 ... 21:27:36.196000 2196592
   landmark_projection_calculator.cc:81] Using NORM_RECT without IMAGE_DIMENSIONS
   is only supported for the square ROI. Provide IMAGE_DIMENSIONS or use
   PROJECTION_MATRIX.`
6. ✗ `favicon.ico:1` — `GET http://127.0.0.1:5173/favicon.ico 404 (Not Found)`

**Ordering against Q1–Q4:** all six land at 0:04.03–0:06.20. The first orange
marker in video B is at **0:12.30** and the first crack at **0:12.33**. So the
console entries **precede** every flash and every breakage by ≥ 6 s and are
plainly unrelated to them — nothing is written to the console at the moment of
any event.

The three MediaPipe timestamps (21:27:35.947, .948999, 21:27:36.196) span 249 ms
and are all from graph startup.

---

## What is **not** in these recordings

The limits of this data, so nobody reads more into it than it holds.

1. **The hand skeleton is never drawn.** `#camera-overlay` is `display:none` in
   augmented mode, so no recording here can show joint positions, per-joint
   colour, `hand.pinch`, `hand.grabbing`, or which hand is index 0. Everything in
   Q4 is inferred from five fingertip markers, not from 21 landmarks.
2. **`press` is never visible as a number.** The HUD shows `squash` (core
   deformation, mm) but not `press`, so the `press += (target-press)*0.2` ramp
   cannot be observed directly — only its effect on `squash`.
3. **DevTools says `5 hidden`** on every frame. At `Default levels` some console
   output is filtered out and is not in the recording. The claim "nothing was
   logged during play" is therefore about *visible* console output only.
4. **No audio was analysed.** Both files may carry sound; nothing here says
   whether the crackle, the creak or the limiter behaved.
5. **The `hands — none detected` state was never caught**, but the HUD was only
   read on ~90 sampled frames plus two dense windows, not all 5827. A brief
   dropout between sampled frames would not have been seen. A full-video scan of
   that HUD string was not run.
6. **Only one player, one room, one camera, one light level.** The room is dim
   and warm; the player wears a large yellow print that cost this analysis two
   false-positive rounds. Nothing here generalises to daylight or a second user.
7. **Hand distance was given as ~60 cm, not measured.** Every millimetre figure
   in Q5 and Q6 that uses the hand as a ruler inherits the assumption that adult
   hand length is 190 mm.
8. **The wrist crease is a judgement call** in every hand measurement (±25 px).
   The butter measurements are not — they are segmented and checked against the
   known 3.11 aspect ratio.
9. **What the second body in video A from 1:48 is** — torn piece, second summon,
   or debris — was not determined. It is stationary in the upper-right corner for
   the last 30 s while the player works a different object.
10. **Neither recording shows a successful tear, twist or roll**, so the
    ergonomics question in `NEXT.md §6` ("can a player's hands travel far enough
    to reach 1.53×") is still unanswered.
11. **No recording of a first-time user.** Both are the owner, who knows what the
    gestures are.
