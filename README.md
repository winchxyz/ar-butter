# ar-butter

A browser toy: a stick of "butter squishy" under a brittle coating. Press it, and
the coating craze-cracks into a polygonal network while the soft core dents and
then slowly rises back.

Based on the viral **butter squishy + wax cracking** trend — a moulded slow-rise
polyurethane foam stick, coated in wax, frozen, and cracked.

```bash
npm install
npm run vendor     # fetch MediaPipe wasm + hand model into public/ (one time)
npm run dev        # http://127.0.0.1:5173
```

| command | what it does |
|---|---|
| `npm run dev` | dev server |
| `npm test` | unit tests (307 passing, none skipped) |
| `npm run check` | typecheck + tests |
| `npm run smoke` | typecheck + tests + production build |
| `npm run build` | typecheck + production build |
| `npm run vendor` | re-download MediaPipe assets |

## Controls

| input | action |
|---|---|
| left mouse | grab and move the stick |
| right mouse / shift-drag | press into the surface |
| `1`–`5` | switch coating (wax, chocolate, sugar glass, nail polish, soft wax) |
| `R` | fresh stick |
| `M` | mute |
| `F` | toggle hands / mouse (only once the camera has started; the camera stays on) |
| `A` | studio table / augmented room (hands mode only) |
| `V` | start / stop recording — saves an mp4 with the sound in it |
| `S` | cycle how much of the shell clings: coating default → 0% → 50% → 85% → 100% |

### With your hands

Choosing hands puts the butter **on a table, seen from above**, filling the
middle of the screen. The webcam is a small inset in the corner, and **your
hands are drawn into the scene** — the same twenty capsules the physics
collides with, at the same radii, laid over the table where the simulation
believes your fingers are. That drawing is the aiming aid, not a decoration:
with the camera in a corner it is the only thing on screen that says where you
are reaching.

`A` puts the butter in **your own room** instead: the webcam image fills the
frame and the stick is composited over it. There, **open your palm to the
camera and hold it for half a second** — the butter arrives at your middle
knuckle, and until then there is nothing there to touch. On the table it is
already in front of you.

The table was the debug view until 2026-08-12 and the room was the product;
that is the other way round now, by the owner's decision. The table also
measures better on the one gate that reads the shot — contact darkening 62
against the room's 10, because a room has no surface to receive a shadow.

While the webcam is on there is a red dot in the top-left corner saying so, with
a **Turn camera off** button beside it. That button stops the camera itself, not
just the tracking: the stream's tracks are stopped, the hardware light goes out,
and you carry on with the mouse. Nothing from the camera ever leaves the
machine — it goes from the webcam into a local worker and is discarded frame by
frame — but a promise in a paragraph is not a control, which is why the control
is there.

Alignment needs no calibration. Landmarks arrive in normalised image
coordinates, the video fills the viewport, and contacts are placed by raycasting
the object's plane through those same coordinates, so a fingertip and the butter
under it land on the same pixel whatever the webcam's field of view happens to
be. The lens does set SIZE, and that part used to be an assumption: hands about
half a metre out in a 60-degree view. Two recordings of a real session say
otherwise — hands sit about 0.6 m out in a **68.5-degree view, giving a 817 mm
frame in which a stick covers 14 per cent of the width**. The assumed values
drew it at twice that share, so the butter was about 2.0x too big next to a real
hand.

**Close your hand into a fist to hold it.** That is the whole grab — a fist
changes every landmark at once, so it survives the jitter a two-fingertip pinch
does not, and it is what a hand does when it takes hold of something. A fist in
each hand gives you both ends: pull them apart to tear it, turn them to twist
it. A pinch still works if you prefer one.

The fist is a PAIR of grips, one either side of the palm, and that is what makes
the twist real rather than promised. A grip in the solver is a point, so a single
one per hand carries no orientation at all: roll your wrists about the stick's
own axis and a palm centre barely moves, which measured as exactly 0.00 degrees
of object rotation for 90 degrees of hand. Two anchors turn the same motion into
a couple, and the shape matcher carries the body round — 72 degrees for the same
90, crazing the coating without shedding it.

Where the thresholds come from: `handOpenness` is a ratio within one hand, so it
does not care how far away you are, and on 3318 frames of real tracking it is
bimodal — a closed hand at 1.10, an open palm at 1.67, and a clean valley
between them at 1.33. The grab closes at 1.33 and does not let go until 1.45,
with a 100 ms debounce, because a single inference of ordinary noise moves that
signal by as much as the whole distance from the fist to the valley.

**Two open palms either side of it, closing and sliding, roll it round.** The
palms press in the screen plane and through the view axis at once — one camera
can never see a hand behind the object, so the depth half is an interpretation
of what two open palms working something round obviously mean, the same bargain
the caliper makes when it reads screen-space closure as a squeeze. Measured, a
minute of it takes the stick from 115 x 37 x 30 mm to 135 x 80 x 64 and its
roundness from 0.26 to 0.47.

If it drifts out of reach, hold an open palm up again and it comes back.

Every stick has a **seed**, and `?seed=12345` brings the same one back — the
same plates, the same bonds, breaking in the same order. `R` and the coating
keys walk to the next seed rather than re-rolling, so a run is repeatable from
the URL. If something breaks wrong, the seed is the whole bug report.

To squeeze it, open two fingers **around** the stick and close them — a caliper
has to be opened around a thing before it can close on it, which is also what
stops a hand resting anywhere near the butter from crushing it. Or just take
hold of it: thumb one side, fingers and palm the other, the way you would pick
up anything. Same rule, wider jaw — 15 % more of one, and a far bigger target,
so the caliper finds the butter about three times as often when it is sitting
where you left it (`NEXT.md` §4d). The on-object markers say which
state you are in: grey off the object, pale over it, green once the caliper is
open around it and a squeeze will register, orange while squeezing.

Dragging a contact across cracked wax **picks it off**, and dragging through
pieces already on the tray shoves them around. A still contact is a press; only
a moving one picks. At 100% cling nothing ever drops on its own — the shell
crazes all over and stays put, and picking is the only way to take it apart,
which is what the reference footage mostly shows.

There is no turntable. Idle spin was removed — a scripted rotation was the most
obviously fake thing in the build, and gravity in lattice space under a rotating
parent gives a gravity direction that rotates with the object. Orientation is
meant to come from the body's own shape-matched rotation: you turn it by picking
it up.

## How it works

**The coating is real geometry, not a texture.** ~150 discrete wax plates, each
with an outer face, an inner face and side walls, generated by a periodic Voronoi
tessellation and bonded to each other in a graph. Press it, and:

```
pointer / hand
      │
      ▼
 sphere contact ──► CoreLattice (17×5×5 XPBD volume, fixed 1/120 s step)
                          │
                          ├─ core mesh + pick proxy skinned to it ──► real
                          │  silhouette change, and raycasts that hit the body
                          │
                          └─ 150 RIGID plates ride it
                                   │
                                   ├─ bond strain > Weibull threshold
                                   ├─ crack floods the graph in ONE frame
                                   ├─ plate parts but stays attached (CRACKED)
                                   └─ gap > 1.5 mm ──► Rapier body ──► it falls
```

The elegant bit: **plates are rigid and ride a deforming core.** At rest they are
seamless — no gap, no bevel, no seam decal, because a permanently visible mosaic
is the same failure as painting crack textures, only with more triangles. When
the core bends beneath them, real geometric gaps open by themselves. **Nothing in
the crack path is painted.**

Volumetric MPM was rejected on arithmetic: at the material's real stiffness and
grid pitch it needs ~445 substeps/frame (~3.9×10⁹ particle-steps/s), where the
best published real-time GPU MPM reaches ~10⁸ on four Tesla V100s.

### The core — `src/sim3d/core.ts`

An XPBD lattice of 17×5×5 nodes with structural, face-diagonal shear and 2-step
bend distance constraints, a per-cell volumetric-*strain* constraint, co-rotated
shape matching via polar decomposition, plastic flow with timed recovery, and
damping that splits rigid motion from deformation so a thrown object still
carries. Ground contact uses position-level Macklin friction; the frame walls are
hard and inelastic.

**The timestep is not negotiable.** `PHYSICS_DT` is 1/120 s and `main.ts` drives
it from a clamped accumulator. With one Gauss-Seidel sweep per substep the solver
leaves a residual deformation of roughly 3.4·g·h², so the object's resting
*shape* is a function of the timestep — measured at 4 substeps: 0.03 mm at
144 Hz, 0.57 mm at 60 Hz, 2.50 mm at 30 Hz, each dead stable at its own value for
30 s. Feeding `step()` a raw frame delta meant the butter visibly changed shape
when the frame rate moved, and a dip to 30 fps deformed it enough to shatter its
own wax shell untouched.

### Six bugs worth knowing about

The first three made the shell disintegrate on first contact, and all three came
from confusing the object's *own geometry* with strain:

1. **Bending measured from the absolute normal angle.** Two adjacent plates 11 mm
   apart on a 13.75 mm radius already sit ~46° apart at rest, so every bond read
   as catastrophically overstrained before being touched. Bend must be deviation
   from the rest angle.
2. **Rest length measured at plate mid-thickness, sampled on the base surface.**
   That offset alone is ~4 % membrane strain at rest — double the fracture
   threshold. The rest state has to be *exactly* zero strain.
3. **Contact injecting momentum.** Position-based contact moves a node, and the
   velocity update then reads that move as velocity. A 2 mm press drove a 7 mm
   dent. Contacts must move `prev` by the same amount.

The next two are the same mistake in the opposite direction — a positional
constraint that *should* absorb momentum and did not:

4. **The ground did not support the body.** It carried `prev` with the
   correction, which is right for a kinematic pusher and wrong for a floor, so
   the stick sank exactly its own half-height. A floor must clamp `prev` too.
5. **The frame walls were a charged spring.** They relaxed 5 % of penetration per
   substep and left `prev` alone, so `finish()` re-read every correction as
   velocity and the wall handed back everything it had stored. A 40 mm drag
   walked all the way home on release. This was misdiagnosed as a fault in
   `solveShapeMatch` for a long time; a per-stage centroid trace put the whole
   −39 mm on `integrate`, i.e. on velocity, and the shape matcher at 0.0000 mm.

And one that made a parameter silently inert:

6. **The volume constraint used raw volume** (C ~1e-7 m³), so compliance
   outweighed the gradients by 10⁴ and `volumeConservation` changed nothing for
   any material. It has to be volumetric *strain*, with α = 1/(K·V₀).

### One frame, three floors

`trayY` was written as three independent literals — physics at −73.4 mm, the
rendered plane and the Rapier debris floor both computing `−halfHeight−13 mm`.
Forty-two millimetres apart. The body settled at the bottom of that gap while an
opaque half-metre tray plane sat 5.6 mm *above* the top of the butter, seen from
a camera looking down: **the product rendered an empty tray**. Meanwhile every
raycast that input depends on tested `pickProxy`, an invisible mesh built once at
the analytic rest pose and never moved, so the mouse grab silently returned false
and every fingertip contact landed in mid-air.

Both are fixed — one `trayYFor()` in `stickGeometry.ts`, a test asserting the
three agree, and the proxy skinned to the lattice alongside the core mesh. The
lesson is the general one: **a value that describes one physical surface must
have one definition.** Correcting three numbers would only have postponed it.

### Making the wax visible — a tonal-range problem, not a shader one

For a long time the coating was invisible. It read as a thin dark rim on the
silhouette and nothing else; a shell with 121 broken bonds and 10 fallen plates
rendered indistinguishably from a pristine one. The instinct is to reach for the
material. The cause was the tone curve.

`ACESFilmic` pre-multiplies by `exposure / 0.6`, so the authored 0.92 was an
effective **1.53×** and the whole object sat in the shoulder. Measured p5–p95
luminance across it was **10.1 levels of 255** — four per cent of the available
range. Every roughness procedural, every crack and every dent was being written
into a window too narrow to show any of them.

Three changes, in this order, because order matters — detail added before the
curve is fixed lands in the shoulder and vanishes:

1. **`NeutralToneMapping` at 0.9**, and relight for it. The rig was built for the
   old curve, so the correct new values look far too low: ambient 0.7 → 0.03,
   key 2.3 → 1.0, both point kickers deleted.
2. **A procedural studio environment** (four emissive panels, PMREM-filtered once
   at load, zero per-frame cost). The coat carries `clearcoat: 1.0` at roughness
   0.06 — a mirror-smooth lacquer with nothing whatsoever to mirror.
3. **Shadows**, including a high, slightly-behind caster whose only job is the
   contact shadow. A vertical caster drops its shadow inside the object's own
   footprint, where the object hides it; pushing the source behind stretches it
   toward the viewer where the eye reads contact.

Two things worth knowing, both measured by sweeping live rather than guessed:

- **Exposure does not widen the range.** From 1.0 down to 0.5 it moved p5–p95
  between 53.7 and 42.6 levels. Range comes from the lighting ratio.
- **Raising the key COMPRESSES the range.** Past about 1.0 it pushes the lit face
  into the top of the curve: 2.1 gave 78.9 levels, 3.0 gave 45.4.

Result against the research's acceptance gates: p5–p95 **10.1 → 97.7** (gate 90),
contact darkening **1 → 62.1** levels (gate 40). `__butter.look()` measures both,
so this is a number that can be regressed rather than an opinion.

The contact figure is the one to be careful with, because it spent months
reading **10.2** in the shot that shipped and being explained away as "the
object floats 13 mm clear of the tray, so there is no contact". It floats, and
that was not the reason: the eye stood 12.8° above the table and the object hid
its own shadow. Raising it to 45° reads 62 with the same float. A fourth
lighting sweep would never have found that — see `STUDIO_ELEVATION` in
`src/render3d/scene.ts` for the elevation sweep that did.

### Rendering — `src/render3d/`

three.js r185 `WebGLRenderer`. Two meshes: an 11.3k-triangle core skinned to the
lattice on the CPU each frame, and a `BatchedMesh` of ~150 independent shard
geometries. The shell material is `MeshPhysicalMaterial` with a clearcoat and a
procedural stick-space pour texture injected via `onBeforeCompile`.

Wax uses `transparent` + `opacity`, deliberately **not** `transmission`: three's
glass path samples the backdrop, which turns wax the colour of the room. Fracture
walls are forced opaque in the shader so a broken edge reads as thickness.

One trap, commented in place: `onBeforeCompile` only fires on a program-cache
miss, and the default key is the function's source text — without an explicit
`customProgramCacheKey`, every coating silently renders as whichever compiled
first.

## Status

**Working:** a free body you can grab, move and put down, that stays where you
put it (39.4 mm retained from a 40 mm drag) and rests on its tray without
drifting. Real fracture — plates part while still attached, then detach onto
Rapier rigid bodies. Weibull-scattered failure with tip-relief propagation. Five
coating presets. Fixed-timestep physics. Camera → MediaPipe → contact path wired
end to end. Procedural audio. 108 tests.

**Measured** (Node, this machine): 0.451 ms mean / 0.683 ms p95 per 120 Hz
substep for core + shell; 0.167 ms to skin 5,883 core verts. At 60 fps that is
two substeps plus skinning, and `computeVertexNormals()` on the core mesh is the
single most expensive item in the chain.

**Not built:** the caliper-squeeze gesture (the one verb a mouse cannot do),
pinch-to-grab wiring, tearing, shadows, environment lighting, any
post-processing, per-material audio voices, and any way to capture a clip.

**Known rough:**

- **Detachment is per-plate cell isolation**, so the shell can only ever shed
  single ~11 mm chips — never the large first-break plates or the peelable sheet
  the reference shows. The union-find that would fix it is allocated and never
  read.
- **Debris collides with the stick as an axis-aligned box**, which is a coarse
  stand-in for a deforming lofted superellipse and will read wrong once the
  object is routinely picked up and turned.
- **A piece swept off the tray is culled, not caught.** The ground is a finite
  slab with no walls, so anything pushed past its rim used to free-fall forever —
  measured 65 m down after four seconds, still being drawn. It now vanishes at
  the edge, which is honest but not satisfying.
- Detachment is per-plate cell isolation rather than by connected component, so
  it can only ever produce single small chips, never a peelable sheet.
- Crack gaps measure 0.31 mm against the ~1 mm the design calls for.
- All five coatings sound identical; the per-material audio block has no consumer.
- Audio beds get stuck at their last gain, and the squelch layer is driven by a
  fracture count rather than by how fast the butter is moving.
- Fallen pieces are inert scenery — they cannot be picked at, and the stick has
  no collider in the Rapier world, so debris falls through it.
- `src/sim3d/srf.ts` and `src/input/mouseInput.ts` are dead code. `mouseInput.ts`
  documents the *opposite* mouse binding to the one `main.ts` implements.

This is a prototype, not a release: the physics-adjacent wiring layer
(`main.ts`, `scene.ts`, `engine.ts`) has no test coverage, because vitest runs
without a DOM and nothing constructs a renderer or an audio context.

See `docs/` for the five research documents these decisions came from, and
`NEXT.md` for the ordered next steps with measurements.

## Licence

**PolyForm Noncommercial License 1.0.0** — source-available, *not* open source.
You may run, modify and redistribute it for study, hobby and other noncommercial
purposes; you may not use it commercially. Full terms in [LICENSE.md](LICENSE.md),
plain-language summary and the reasoning in [COPYRIGHT.md](COPYRIGHT.md),
third-party attributions in [NOTICE.md](NOTICE.md).

`public/models/butter.glb` is not covered and is not in this repository — its
provenance is unrecorded. See `COPYRIGHT.md` before any release.
