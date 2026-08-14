<div align="center">

<img src="docs/media/cracked.jpg" width="860" alt="A stick of butter with its wax coat cracked open, plates lifting away and the blue printed wrapper showing through underneath">

# ASMR Butter

### Squeeze a stick of wax-dipped butter with your bare hands, through a webcam, in a browser tab.

<a href="https://winchxyz.github.io/ar-butter/"><img src="https://img.shields.io/badge/OPEN_IT-ffcd5a?style=for-the-badge&labelColor=1a1512&color=ffcd5a" alt="Open it"></a>

<br><br>

<img src="https://img.shields.io/badge/TypeScript-1a1512?style=flat-square&logo=typescript&logoColor=ffcd5a" alt="TypeScript">
<img src="https://img.shields.io/badge/three.js_r185-1a1512?style=flat-square&logo=three.js&logoColor=ffcd5a" alt="three.js r185">
<img src="https://img.shields.io/badge/MediaPipe-1a1512?style=flat-square&logo=google&logoColor=ffcd5a" alt="MediaPipe">
<img src="https://img.shields.io/badge/Rapier_3D-1a1512?style=flat-square" alt="Rapier 3D">
<img src="https://img.shields.io/badge/Vite_8-1a1512?style=flat-square&logo=vite&logoColor=ffcd5a" alt="Vite 8">
<img src="https://img.shields.io/badge/362_tests-1a1512?style=flat-square" alt="362 tests">
<img src="https://img.shields.io/badge/licence-PolyForm_NC-1a1512?style=flat-square" alt="PolyForm Noncommercial">

<sub>Needs a webcam and WebGL2. Nothing you do leaves your machine.</sub>

<br>

**My first experiment with hand tracking. More are on the way.**

</div>

---

It comes from the butter squishy trend: a slow-rise foam stick, dipped in wax,
frozen, then cracked apart on camera. Show your palm, the butter lands in your
hand. Close two fingers around it and the wax craze-cracks and comes away in
sheets. Pull with two fists and it tears.

---

## What is going on under it

The wax is not a texture. It is about ninety separate rigid plates, cut from the
surface by a Voronoi tessellation and bonded to each other in a graph. Nothing
about the cracking is painted or pre-authored.

```
your hand
    │
    ▼
capsule contacts ──► XPBD lattice, 17×5×5 nodes, fixed 1/120 s step
                          │
                          ├─ butter mesh skinned to it every frame
                          │
                          └─ ~90 rigid wax plates riding on top
                                   │
                                   ├─ a bond passes its Weibull threshold
                                   ├─ a ring cuts a closed curve around a piece
                                   ├─ the piece parts, still attached
                                   └─ 1.5 mm of gap and it falls off
```

The trick that makes it work: the plates are rigid, and they ride a soft body.
At rest you cannot see a single seam. Bend the butter and real gaps open by
themselves, because the plates cannot bend with it.

### The butter

An XPBD lattice with distance, shear and bend constraints, a volumetric strain
constraint per cell, and co-rotated shape matching. It is plastic, not elastic:
press a dent into it and the dent stays. Measured on a 10 mm press, the surface
comes back 0.9 mm over the next eight seconds and keeps the other 90%.

The timestep is fixed at 1/120 s and that is not a detail. This solver leaves a
small residual each sweep, so the shape it settles into depends on how long the
step was: 0.03 mm at 144 Hz, 0.57 mm at 60 Hz, 2.50 mm at 30 Hz. Driving it from
the frame delta meant the butter changed shape when the frame rate moved.

Full MPM was considered and rejected on arithmetic. At this stiffness and grid
pitch it wants roughly 445 substeps a frame, and the fastest published real-time
GPU MPM manages about a hundredth of that on four V100s.

### The wax

Bonds remember what they have been through. Working the same spot ten times runs
18, 21, 23, 24, 25, 26, 27, 27, 27, 28 open bonds, so a patch you keep pressing
gives way instead of repeating itself.

Sheets come off whole because a ring tracks the region it is cutting rather than
chasing a crack front. Its boundary is closed by construction, it grows toward
the size the coating asks for, and it opens that boundary in proportion to what
is left holding. Across four layout seeds at an 8 mm press it frees 5, 9, 20 and
6 plates in one go, where the old crack front managed 2 every time.

### The hands

MediaPipe HandLandmarker, running in a worker. Each hand becomes twenty capsules,
fifteen finger bones and a palm plate, sized from that hand's own palm as it
appears on screen, so a hand further away gets thinner bones.

Those capsules are the colliders and they are also what gets drawn. What you aim
with is what touches the butter, and there is no second prettier hand drawn
somewhere near it to drift out of step.

Depth is invented, and the code says so where it does it. One camera cannot see
a hand behind an object, so closing two fingers on screen is read as a squeeze
and the same bargain is taken anywhere else z would be needed.

### The sound

All synthesised, no samples. Each plate rings according to its own area, the wet
bed follows how fast the body is actually deforming, and slow hands get more
than fast ones: the response peaks between 1 and 10 cm/s, which is the band
pleasant-touch nerve endings fire hardest in, and falls away above it.

---

## What it looks like

| | |
|---|---|
| <img src="docs/media/intact.jpg" width="400" alt="The stick at rest, wax coat unbroken and seamless"> | **At rest.** Ninety separate plates and you cannot find a seam. A permanently visible mosaic would be the same cheat as painting the cracks on. |
| <img src="docs/media/wrapper.jpg" width="400" alt="Top view, the words SALTED BUTTER printed in blue and read through the translucent wax"> | **The print is on the butter, not on the wax,** and you read it through the coat. Dip a wrapped stick and that is what you get. |
| <img src="docs/media/cracked.jpg" width="400" alt="The coat cracked open under repeated presses, sheets lifting and the print revealed"> | **Pressed.** The coat lifts in sheets rather than crumbling into chips, and the print underneath shows through where the wax has gone. |
| <img src="docs/media/torn.jpg" width="400" alt="The stick torn into two pieces, each with a closed break face, wax fragments scattered"> | **Torn.** Two fists apart and it parts at about 1.5 times its length. The break face is closed with real geometry, so a torn piece is solid and not a hollow tube, and you can tear a half again. |

---

## Built with

| | |
|---|---|
| language | TypeScript, no framework |
| build | Vite 8 |
| graphics | three.js r185, one `BatchedMesh` for the whole coat |
| physics | XPBD written for this project, Rapier 3D for fallen debris |
| hands | MediaPipe Tasks Vision, GPU delegate, in a worker |
| tests | Vitest, 362 of them, one of which builds the site and runs it |
| recording | `MediaRecorder`, mp4 where the browser allows it |

---

## Running it

```bash
npm install
npm run vendor     # MediaPipe wasm and hand model, once
npm run dev
```

Do not skip `npm run vendor`. Those files are not in the repository, and without
them hand tracking fails to load and quietly falls back, which looks like a
broken tracker rather than like missing files.

| command | what it does |
|---|---|
| `npm run dev` | dev server |
| `npm test` | tests |
| `npm run check` | typecheck and tests |
| `npm run build` | typecheck and production build |
| `npm run smoke` | typecheck, tests, build |
| `npm run vendor` | fetch the MediaPipe files again |

### Controls

| you do | it does |
|---|---|
| hold an open palm up | the butter arrives in your hand, and closer to the lens means bigger |
| make a fist | you are holding it, one fist per hand |
| open two fingers around it, then close | squeeze |
| two open palms either side | roll it round |
| `1` to `5` | wax, chocolate, sugar glass, nail polish, soft wax |
| `R` | fresh stick |
| `V` | record a clip with the sound in it |
| `A` | table or your own room |
| `M` | mute |
| `S` | how much of the coat clings |

A caliper has to be open around something before it can close on it. That is the
whole rule, and it is also what stops a hand resting near the butter from
crushing it by accident. The markers tell you where you are: grey off the
object, pale over it, green when a squeeze will register, orange while you are
squeezing.

---

## Your camera

Hand tracking runs on your machine. Frames go from the webcam into a worker and
are thrown away one at a time. Nothing is recorded, nothing is uploaded, and
there is no server to upload it to. A red dot shows while the camera is live,
and the **Turn camera off** button stops the stream itself, so the light on your
webcam goes out.

---

## How this repository is written

Three habits, spelled out in `HANDOFF.md`, and they have earned their place.

**Measure before believing anything, including yourself.** Almost every hard bug
here was diagnosed wrong the first time. The scales people kept seeing on the
coat were blamed on the plate walls, then the normals, then transparency, then
the pour texture. Changing one thing at a time and taking a picture after each
found the two real causes: 0.8 mm of vertex displacement, and a mirror finish
that gave every plate its own highlight.

**Comments carry the measurement, not the intention.** Constants sit next to the
sweep that picked them, and next to the value that was tried and did not work.

**A test that has never caught anything is not a test.** One of them builds the
site and runs it, and it was checked by putting the bug back. That mattered:
until it existed, no production build of this project had ever shipped with
working hand tracking, while the typecheck, the tests and the build were all
green.

---

## Licence

PolyForm Noncommercial 1.0.0. Source available, not open source. Use it, change
it and share it for study or for fun, but not commercially. Terms in
[LICENSE.md](LICENSE.md), reasoning in [COPYRIGHT.md](COPYRIGHT.md),
third-party credits in [NOTICE.md](NOTICE.md).
