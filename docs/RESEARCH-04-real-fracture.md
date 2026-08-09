# REBUILD PLAN — real fracture, not painted fracture

**Target:** `C:\Users\oxman\ar-butter`. Keep `src/input/*`, `src/audio/engine.ts`, `src/sim/events.ts`, `src/ui/overlay.ts`, `src/sim3d/stickGeometry.ts`. Rewrite everything else in the simulation and render path.

Every number tagged **[M]** was measured on this machine (i7-13700H) during this pass; scripts are named. Everything else is tagged **[E]** (estimate) or listed under Unverified.

---

## 1. What the reference actually does

### 1a. The shipped Roblox games — the commercial mechanic, not the technique

All six named titles are one nine-week trend cluster (created 2026-05-18 → 2026-06-29). They split into two shapes, **neither of which is a handheld squeeze toy**:

- **Tower obbies** (ASMR Tower 94.0M visits, +1 Crunchy Wax Escape 37.7M, Wax Squishy Tower 13.4M, Butter Wax Tower 5.1M, Needoh Tower 0.83M): you *walk* on wax-coated platforms. Each footfall fires a crunch. Frame evidence shows a faint Y-shaped crack decal on an otherwise unbroken box. **Nothing detaches.**
- **Tycoon** (Crunch My Butter, 8.2M visits): you push a *roller* over a floor grid of butter slabs. The upgrade panel literally sells contact radius — "Roller Size 1x→1.3x" ($250).

The one frame in the entire corpus that shows real detachment (YouTube `tNgHuSk--oc` @75%) shows a "MATCHA BUTTER 8 oz" slab with **8–12 thin dark crack polylines meeting at T- and Y-junctions forming ~6–10 large irregular cells, one polygonal region missing with a darker green core exposed along the exact crack boundary, and 2–3 pale flat shards falling below the slab.**

**What to clone from Roblox — three things and no more:**

1. **The visual event is bound to a contact that has a position and a radius.** That is the entire causal chain. It is what the current build does not have.
2. **Coarse granularity reads fine.** ~6–12 cells across a whole face, large irregular convex polygons, not noise.
3. **Per-material audio is the headline product.** Needoh Tower ships five distinct crack banks (Paraffin Wax, Nail Polish, Plaster, Soy Wax, Bee's Wax); Needoh 2 is marketed purely as "Wax Crack ONLY Tower — new crack sounds".

**Do not clone their tolerances.** These are third-person locomotion games where cracking is ambient feedback on a level surface the player is not staring at. Your object fills the screen at ~8 px/mm. Their decal tier will read as cheap instantly.

### 1b. Real wax-cracking video — the mechanic that must be cloned exactly

Frame-stepped at 29.97 fps (Vito ASMR `mkiP-wPor5M`, ASMR Bakery `z9dHQNm6Xw0`, miss foxy `f_Yll5hjSyg`, Sweets `2po-4H_BbaM`). The observed sequence, in order:

| # | Stage | Duration | What drives it |
|---|---|---|---|
| 1 | Press. Shell deforms elastically *with* the core, only specular highlights slide | continuous | finger |
| 2 | (optional) stress-whitening: white hairlines, **zero relief** | — | flexure |
| 3 | **SNAP** — a through-crack appears at **FULL LENGTH in one frame** (≤33 ms) | ≤1 frame | strain crossing threshold |
| 4 | The gap **opens** to 3–4 mm | 65–130 ms (2–4 frames) | the finger continuing to move |
| 5 | Secondary cracks snap in, meeting the first at **~90°** | 1 frame each | redistributed stress |
| 6 | Plate edges **lift and hinge**, casting shadow with a specular line on the raised edge | 100s of ms | curvature mismatch |
| 7 | Plates **STAY IN PLACE**, rocking and clicking | indefinite | residual centre adhesion |
| 8 | Peel — a finger catches a lifted edge, removes a **large coherent curved sheet in one piece** | player-driven | player |
| 9 | Small 3–10 mm chips detach freely, slide down curvature, fall, **land and stay** | fall of 100 mm = 0.14 s | gravity |

**There is no frame anywhere in which a crack is caught half-way across.** The arithmetic agrees: paraffin c_R ≈ 232 m/s, terminal crack speed 0.4–0.6 c_R ≈ 93–139 m/s, so 100 mm in **0.7–1.1 ms** — 1/20 of a 60 fps frame. **Snap the whole crack in one frame. Animate only the aperture, the lift, and the rigid-body motion.**

**Two crack scales, and they need different implementations:**

- **Coarse plate network** — through-thickness, real aperture, irregular convex polygons, **8–30 mm** on a 110×35×30 mm stick, **5–12 plates on the first break**. → real separate geometry. This is the whole job.
- **Fine craze network** — bright white hairlines, **zero aperture**, meandering arcs with dead ends, cells 1.5–4 mm. → shader/decal, legitimately. **Ships last or not at all.**

**Topology:** predominantly ~90° T-junctions — later cracks terminate perpendicular on earlier ones. **No Y-branching, no 120° hexagonal junctions.** (Goehring & Conroy: 120° junctions require repeated crack/heal cycles that never happen here. Dynamic branching requires v > 0.5–0.6 c_R, never reached.)

**Crack paths run along geometric stress concentrators** — moulded grooves, label edges, the stick's arrises. Verified at Vito 11.85–12.35 s where the crack runs precisely along a moulded groove.

**The three-way optical contrast carries most of the payoff:**
- Shell in place: **translucent, glossy**, takes the core's hue heavily desaturated (grey over chocolate, cream over yellow).
- Fresh fracture face: **bright white, matte, opaque**.
- Exposed core: **saturated, satin, sharp detail**.
- A fully detached flake **brightens the instant it separates** — it loses its core backing and is white on both faces.

**The core extrudes through holes.** Sweets 27–31 s: the soft core bulges out through a gap in the shell as a smooth saturated blister. Cheap, and it is a real silhouette change.

**The shell is physically a separate poured layer.** Same video, 0–10 s: molten wax poured repeatedly, "at least two to three more pours", and the result peels off intact as one sheet and is remelted. The real object's coating is a discrete shell. The architecture you are missing is the architecture the object has.

**Corrected material numbers** (the current presets are wrong):

| | E | failure strain | consequence |
|---|---|---|---|
| Paraffin wax | **0.11–0.21 GPa** (not ~1 GPa) | **1.7%** | large 8–30 mm plates, edges curl, sheets peel |
| Chocolate | 1.26–2.30 GPa | **0.04–0.08%** | cracks at 25–40× less deformation, many smaller fragments, no curling |
| Sugar glass | — | lower still | shatters, shards fly, **conchoidal glossy** fracture faces, not white |
| Nail polish | — (20–30 µm film) | — | chips and peels, **no relief at all** |
| PU foam substrate | 18–140 kPa quasi-static / 0.5–2 MPa @10 Hz | — | **rate dependence is not optional** |

`HARD_WAX.epsFail = 0.008` should be **0.017**.

---

## 2. The verdict on the current build

The four failures are all real and all structural. Here is exactly what dies.

### Delete outright

| File / region | Why |
|---|---|
| **`src/sim3d/surfaceField.ts`** (whole file) + `surfaceField.test.ts` | One **independent** 1D Kelvin element per texel: `srfStepAt(this.srf, i, ...)` steps each in isolation. **Neighbours never exchange force.** The only neighbour interaction in the file is `neighbourDamage` lowering a threshold. There is no mechanical field. "Stress" is the gradient of the brush footprint. Replacing a noise mask with a brush-shaped mask is not a fix. |
| **`damage: Float32Array`** and everything reading it | The painted decal. Failure #1. |
| **`CRAQUELURE_HELPERS` / `CRAQUELURE_FRAGMENT`** in `render3d/shaderChunks.ts` | Worley-noise reveal. This *is* failure #1. |
| **`SRF_VERTEX_DISPLACE`** + `bumpMap: this.depthTexture` + `bumpScale: -1.6` in `scene.ts` | `transformed -= normalize(objectNormal) * srfDepth` is a normal-offset heightfield. **[M]** Pressing the camera-facing face moves the side outline **0.000 mm**. Pressing the outline face moves it 0.46 mm at a 2 mm dent, 0.58 mm at 6 mm — and it *saturates* (tripling dent depth buys 26% more) because the silhouette is set by the rounded-square arris the dent never reaches. Volume is **deleted, not displaced**: 68,627 mm³ → 68,326 mm³ at a 4 mm dent, 301 mm³ simply gone. No rim, no bulge, no bend. Failure #4, measured. (`scratchpad/critic2.mjs`) |
| **`ButterScene.syncFields()`**, `depthTexture`, `damageTexture`, `crackScaleFor()` | Service infrastructure for the above. |
| **`CoatingMaterial.branchP`, `.tortuosity`** | Parameters of a random-walk crack painter that no longer exists. |
| **`src/render/butterRenderer.ts`, `src/sim/butter.ts`** | Orphaned 2D legacy. Nothing imports them (`src/sim/events.ts` is imported by audio and stays). |

### Keep, unchanged

`src/input/*` (camera, handWorker, handModel, oneEuro, handPose — all unit-tested, all correct), `src/audio/engine.ts` and its `FractureEvent` interface, `src/ui/overlay.ts`, the fixed-120-Hz clamped accumulator in `main.ts`, and **`src/sim3d/stickGeometry.ts`** — `surfacePoint(u,v)` remains the single source of truth for the shape and the shared chart for core, shell and bond graph.

### Keep, demoted to a parameter mapper

`src/sim3d/srf.ts` — delete the per-texel state machine; **keep the `recovery90s` → time-constant conversion and the Perzyna yield semantics.** That conversion (the "internal constant is ~25× shorter than visible recovery" footgun) is genuinely good work and the new solver needs the same mapping. Move to `src/sim3d/rheology.ts`.

### One report claim that is false — do not design around it

The research asserted "`ShaderLib/distance.glsl.js` has ZERO batching includes, so point-light shadows are broken with BatchedMesh." **[M] Verified false** in the installed `three@0.185.1`: `distance.glsl.js` line 7 is `#include <batching_pars_vertex>`, line 18 is `#include <batching_vertex>` — the same two `depth.glsl.js` has. Use whatever key light the macro look wants. The existing `PointLight` kicker at `scene.ts:170` can stay.

---

## 3. Shell architecture

### 3.1 The chart fix, first — it is load-bearing

`surfacePoint` is metrically singular in v. **[M]** At u=0.5, `|dP/dv|` ranges from **51.4 mm/unit-v** (mid-face) to **3446 mm/unit-v** near θ = 0, π/2, π, 3π/2 — a **67× spread**, because d/dθ of |sin θ|^0.5 diverges at the corners. True circumference is **96.49 mm**; `main.ts:35` currently approximates it as `radius*7.2 = 99.0 mm`.

Running the Voronoi in raw (u,v) therefore stretches every cell by the local metric, and the stretch direction **flips four times around the circumference**, worst exactly on the four flat faces the camera sees. **[M]** Raw-uv at 400 shards: span **4.35 / p50 8.22 / max 14.05 mm, 3.23× spread**.

**Fix: build two 1D arc-length tables at load and run the tessellation in millimetre space.**

```ts
// src/sim3d/chart.ts
const NV = 4096, NU = 2048
const sv = new Float64Array(NV + 1)   // cumulative circumferential arclength at u = 0.5
const su = new Float64Array(NU + 1)   // cumulative axial arclength at v = 0.125
// sv[NV] = CIRC = 0.09649 m   su[NU] = AXLEN = 0.13941 m   [M]
export const s_of_v = (v: number) => /* lerp into sv */
export const v_of_s = (s: number) => /* binary search sv */
export const a_of_u = (u: number) => /* lerp into su */
export const u_of_a = (a: number) => /* binary search su */
```

The metric is separable — `|dP/dv|(u,v) = endTaper(u) · g(v)` — so a separable chart removes the entire v-anisotropy. Residual u-dependence only bites near the tapered ends, which `U_PAD` already trims.

**[M] Result** (`scratchpad/arcchart.mjs`):

| chart | N | Lloyd | span min / p50 / max (mm) | spread | p50 area | gen |
|---|---|---|---|---|---|---|
| raw uv | 400 | 3 | 4.35 / 8.22 / 14.05 | 3.23× | 23.1 mm² | 26 ms |
| **arc** | 400 | 3 | 4.67 / 7.02 / 10.44 | 2.23× | 26.0 mm² | 22 ms |
| raw uv | 150 | 3 | 8.64 / 13.35 / 18.23 | 2.11× | 56.5 mm² | 5 ms |
| **arc** | **150** | **6** | **9.07 / 11.17 / 13.70** | **1.51×** | **68.8 mm²** | **6 ms** |
| arc | 120 | 3 | 9.43 / 13.07 / 16.15 | 1.71× | 84.3 mm² | 4 ms |

The same fix retroactively repairs `texelVmm`, which is currently wrong by up to 3.5× around the circumference.

### 3.2 Shard count: **150, not 400**

400 shards = 6.0 mm plates. The measured reference coarse plates are **8–30 mm**, and 1.5–4 mm is explicitly the *craze* scale that must not be geometry. 400 sits below the plate band and inside the craze band — it will read as sand or mosaic, and it is the expensive choice.

**Ship 150 shards, arc chart, 6 Lloyd passes: p50 span 11.2 mm, range 9.1–13.7 mm, p50 area 68.8 mm².** That lands inside the reference band, matches the "5–12 plates on first break" observation once components are merged, halves the vertex budget versus 400, and moves the Rapier awake-body cap from a constraint into slack.

Expose count per coating: chocolate 90 (≈14 mm slabs), hard wax 150, nail polish 260, sugar glass 320.

### 3.3 Generation algorithm

```
1. Build arc-length tables sv[], su[].                                    ~2 ms  [M]
2. Rejection-sample N seeds in raw (u,v) weighted by |dP/du × dP/dv|,
   then map each into chart space (a_of_u(u), s_of_v(v)).                 ~3 ms  [M]
   (Area weighting is what stops the tapered ends getting giant shards.)
3. PERIODIC VORONOI. s wraps, so triple every seed at s−CIRC, s, s+CIRC,
   Delaunay.from(tripled).voronoi([aLo, −CIRC, aHi, 2·CIRC]),
   keep ONLY the middle copy's cells: vor.cellPolygon(i + N).
   Skipping this leaves a hard seam of malformed shards down the stick.
4. 6× Lloyd relaxation in chart space (centroid of each cell).            ~1 ms  [M]
5. Snap cell edges onto crack-affinity features (§3.6).
6. Extrude each cell into a shard (§3.4).                                 ~5 ms  [E]
7. Build the bond graph from vor.neighbors(i + N), folding replicas
   back with ((gj % N) + N) % N.                                          <1 ms  [M]
                                                            TOTAL ≈ 12 ms at load
```

`U_PAD = 0.015` in u. `endTaper` is very flat — at u=0.015 the radius is still ~97% of full — so this costs almost no coverage and removes every degenerate sliver cell at the poles.

### 3.4 Shard geometry

Per cell, `segsPerEdge = 2`, **≈49 vertices** (shared walls, inner cap). At 150 shards: **≈7,350 verts / ≈4,800 tris / ≈290 KB.**

- **Outer cap**: cell polygon resampled onto `surfacePoint`, triangle fan from the centroid (Voronoi cells are convex — no ear-clipping).
- **Inner cap**: same ring offset inward by `coating.thicknessMm` along the normal, reversed winding.
- **Side walls**: quads joining the two rings. **Own vertices, flat per-quad normals.**
- **`aFace: Uint8BufferAttribute(itemSize 1)`** — 0 = outer, 1 = inner, 2 = wall. **[M]** A `Uint8BufferAttribute` with `itemSize 1` and no `gpuType` binds through `gl.vertexAttribPointer` (three only takes the integer path when `type === gl.INT || gl.UNSIGNED_INT || gpuType === IntType`, `WebGLBindingStates.js:357`), so GLSL reads it as `attribute float aFace` giving 0.0/1.0/2.0, and it survives into the BatchedMesh combined geometry.
- **NEVER call `computeVertexNormals()` on a shard.** It smooths the 90° edge between the painted face and the fracture wall — the single most legible feature of broken wax. Emit explicit normals.
- **Emit vertices in the shard's own rest frame** (origin at the outer-cap centroid, +Z = surface normal, +X = axial tangent). This is required for BatchedMesh rotation *and* makes Rapier's centre of mass correct with no offset, *and* makes ASSEMBLED and DETACHED literally the same `setMatrixAt` call with a different matrix source.
- **No chamfer, no bevel, no seam decal at rest.** (§4 explains why this is non-negotiable.)

### 3.5 Data structures

```ts
export interface Shard {
  index: number
  geometry: BufferGeometry     // in shard-local rest frame
  uv: Vector2                  // chart centroid — where it samples the core
  restPosition: Vector3
  restQuaternion: Quaternion
  areaMm2: number              // → flake mass, impact loudness
  latticeNodes: Int32Array     // core lattice nodes it clamps (§6)
  attachW: Float32Array        // barycentric weights, 4 per sample point ×3
}

export interface Bond {          // ~435 of these at 150 shards  [M]
  a: number; b: number
  restLenM: number             // TRUE metric length between shard centroids
  edgeLenM: number             // TRUE metric length of the shared edge
  midUv: Vector2
  threshold: number            // Weibull-sampled failure strain
  open: boolean
  affinity: number             // 0.3–1.0, feature-edge discount (§3.6)
}

// SoA mirrors for the hot loop
bondA: Int32Array; bondB: Int32Array
bondRest: Float32Array; bondThresh: Float32Array; bondOpen: Uint8Array
bondsOf: Int32Array + offsets  // CSR adjacency, mean degree 5.80  [M]
```

**[M]** At 400 shards the graph is 1161 bonds, mean degree **5.80**, median 6 (exactly the Voronoi expectation), min 2, max 11, **zero isolated shards**, 18 bonds crossing the seam. 23 KB. At 150 shards: ≈435 bonds, ≈13 KB.

**Weibull threshold, weakest-link scaled by real edge length:**

```
threshold[i] = coating.epsFail * (−ln(1−U))^(1/m) / (ln2)^(1/m)   // median = epsFail
             * (L_REF / edgeLenM)^(1/m)                            // longer edge = weaker
             * bond.affinity
```

with `L_REF = 0.010 m`. Normalising to the median keeps `epsFail` meaning what its name says as `weibullM` is tuned.

### 3.6 Crack-path affinity — cheap causality

Reference cracks demonstrably run along moulded grooves, label edges and the stick's arrises. Give each bond an `affinity` multiplier:

- Bond midpoint within 1.5 mm of a **corner arris** (v near 0, 0.25, 0.5, 0.75 — where `|dP/dv|` spikes): `affinity = 0.45`.
- Bond within 2 mm of a printed **label boundary** in the coating texture: `affinity = 0.6`.
- Bond aligned within 20° of the local **maximum-curvature direction**: `affinity = 0.8`.
- Otherwise `1.0`.

Also snap Voronoi cell edges within 1 mm of a feature line *onto* it during generation (step 5). This buys a large amount of perceived causality for almost nothing.

### 3.7 Bond stress — the actual causal link

This is where the current build dies and the rebuild must not. Per bond, per frame, sample the **deformed core lattice** (§5), not the brush:

```
p_a, n_a = deformed position + normal at shard a's attachment point
p_b, n_b = same for shard b

ε_membrane = (|p_a − p_b| − restLenM) / restLenM
θ          = acos(clamp(dot(n_a, n_b), −1, 1))          // relative plate rotation
ε_bend     = (h/2) · θ / restLenM                        // outer-fibre strain, h = thickness
ε_edge     = ε_membrane + ε_bend
```

The bending term is what makes the **plate-on-elastic-foundation** field expressible — radial cracks under the fingertip, roughly circumferential cracks at the dimple rim, which is what the reference actually shows. A pure membrane model cannot produce it, and rigid plates alone cannot bend, so the bending signal *must* come from relative plate rotation. That single term is the difference between a stereotyped bullseye and the observed pattern.

Sanity check against the physics: for a 1.5 mm shell in pure bending, 1.7% outer-fibre strain is reached at radius of curvature R = h/(2ε) = **44 mm** — a modest, easily-reached bend. A fingertip dimple 3 mm deep over a 10 mm contact radius gives ~4.5% membrane strain. Both cross threshold; a 1 mm graze peaks around 0.14% and correctly does nothing.

### 3.8 Propagation — one frame, always

```ts
function fracture(seedBondIdx: number) {
  const q = new PriorityQueue()               // max-heap on (ε_edge − threshold)
  q.push(seedBondIdx)
  const opened: number[] = []
  while (q.size && opened.length < MAX_OPEN_PER_EVENT) {   // 24
    const b = q.pop()
    if (bondOpen[b]) continue
    if (strain(b) <= bondThresh[b] * tipRelief(b)) continue
    bondOpen[b] = 1; opened.push(b)
    // spread to bonds sharing an endpoint with this one
    for (const nb of bondsTouching(b)) {
      if (bondOpen[nb]) continue              // ← 90° T-junction rule: terminate on
      q.push(nb)                              //   an existing crack, never cross it
    }
  }
  return opened
}
```

- **`tipRelief(b) = 1 − 0.55 · (fraction of b's endpoint bonds already open)`** — stress concentrates at a crack tip, so a bond adjacent to an existing crack fails at a lower strain. This is the one line that makes cracks form *networks* rather than isolated ticks. (It is the one genuinely good idea in the current `updateShell`; it survives, moved from texels to bonds.)
- **The whole flood runs to completion in a single frame.** No creeping animation. Physics: 0.7–1.1 ms to cross 100 mm of wax, 1/20 of a frame, and 30 fps footage never catches a crack half-way.
- `MAX_OPEN_PER_EVENT = 24` caps a single event; a hard squeeze fires it again next frame.
- After the flood, run union-find (§4).

---

## 4. The detachment sequence

Five states, one `shardState: Uint8Array` plus `adhesion: Float32Array` per **component** (not per shard). `setVisibleAt` stays `true` throughout; **only the source of the matrix changes.**

| State | Visual | Matrix source | Enter when | Exit when | Duration |
|---|---|---|---|---|---|
| **0 INTACT** | Seamless. **No dark line, no bevel, no craze.** | Resampled from the deformed core every frame | load | any incident bond opens | — |
| **1 HAIRLINE** | A **real geometric gap** opens between two rigid plates as the core bends beneath them. | same | ≥1 incident bond open, still in the largest component | component separates | 65–130 ms of opening |
| **2 LOOSENING** | Plate stops following the core's curvature; edges start to stand proud. Rocks and clicks under further pressing. | Rigid body of the whole component, **kinematically** driven by the mean of its patch, no longer per-shard | union-find separates it from the largest component; `adhesion` starts at `coating.adhesion` | `adhesion < 0.35` | seconds — player-driven |
| **3 LIFT** | Hinges about the edge of maximum remaining adhesion. 0.5–2 mm of lift, hard shadow, bright specular line on the raised edge, **white fracture wall now facing camera**. | Same rigid body + a hinge rotation blended in over 150 ms | `adhesion < 0.35` | `adhesion ≤ 0` | 150 ms transition, then indefinite |
| **4 FALL** | Rapier dynamic body. Tumbles, lands, **persists on the tray forever**. Brightens on separation. | Rapier | `adhesion ≤ 0` | body sleeps → retire, freeze matrix | free fall of 100 mm = 0.14 s |

**Why HAIRLINE needs no decal, and why the chamfer is banned.** At macro framing (~8 px/mm, 115 mm stick in a ~1000 px viewport) a real 20–50 µm hairline is **0.16–0.4 px** — sub-pixel. But a 11 mm plate under 9% surface strain opens **~1.0 mm ≈ 8 px** of *real parallax*, and the 0.9–1.2 mm shell wall is 7–10 px tall the moment a plate tilts. **Rigid plates riding a deforming core give "looks whole at rest, cracks visibly open under the press" for free, with no gap and no shading trick authored at all.**

A chamfered outer edge that "catches a dark line under key light" is a painted crack network visible at t=0. The research correctly rejected "shrink each shard to leave a gap" because the object would read as a mosaic from frame one — and then reintroduced exactly that through shading. **Do not.** The user's complaint was "you are just painting a 3D soft model"; a permanently painted mosaic is the same complaint with more triangles. **Earn the first visible crack.**

**Adhesion decay** — what the player defeats:

```
dAdhesion/dt = −( k_curv · |κ_core − κ_plate|          // stiff plate can't follow the new curvature
               + k_rock · |ω_plate|                     // rocking works the bond loose
               + k_touch · pressureOnPlate )            // the finger catching an edge
             · dt / coating.adhesionTime
```

`k_touch` dominates when the contact point is within 2 mm of a lifted edge — that is the **peel**, and it must remove the whole component as one coherent sheet, exactly as in the reference (Sweets 12–18 s: a whole floppy leathery white sheet comes off in one piece).

**Detach by connected component, never by cell isolation.** Cell isolation — "when *all* of a shard's bonds are open, it leaves" — can only ever produce single 11 mm chips. It can never produce the 5–12 large first-break plates or the peelable coherent sheet that the reference actually shows. Run union-find over the unbroken-bond graph after every fracture flood; **any component that becomes disconnected from the largest component detaches as one rigid body, however many cells it contains.** **[M]** One union-find pass over 150 nodes / 435 bonds is inside the 0.018 ms measured for the whole shell step.

**Free-chip fast path.** Components of 1–2 shards with area < 40 mm² skip states 2–3 and go straight to FALL, matching the observed behaviour of small 3–10 mm chips that detach freely and slide down curvature.

**Shards persist.** Roblox uses `Debris` cleanup because it has a 30-player server budget. A single-user browser toy has no such excuse, and a carpet of white flakes on the tray is the payoff shot in every reference video. **Retire on sleep** (§8), never delete.

---

## 5. Core deformation

### Solver: XPBD tetrahedral soft body

Delete the heightfield. Adopt a real volumetric solver — Müller's `10-softBodies` formulation (edge distance constraints + tet volume constraints, XPBD compliance).

**[M] Measured** (`scratchpad/bench-xpbd.mjs`, this machine, JS/V8, single thread):

| lattice (nx,ny,nz) | verts | tets | edges | ms/frame @5 sub | **@10 sub** | @20 sub |
|---|---|---|---|---|---|---|
| 8,3,3 | 144 | 360 | 617 | 0.180 | 0.345 | 0.727 |
| **12,4,4** | **325** | **960** | **1508** | 0.453 | **0.910** | 1.872 |
| 16,5,5 | 612 | 2000 | 2981 | 0.943 | 1.860 | 3.937 |
| 20,6,6 | 1029 | 3600 | 5180 | 1.662 | 3.697 | 7.009 |

**Ship 12×4×4 = 325 nodes / 960 tets / 1508 edges, 10 substeps at 60 Hz (dt = 1/600 s), 0.910 ms/frame.** 16×5×5 at 1.86 ms is the upgrade path if 12×4×4 reads too blocky. A hex lattice fitted to the stick's bounding volume, each hex split into 5 tets with alternating parity so faces match between cells; nodes outside the superellipse are dropped.

Note this is measured *tet FEM*, not the shape-matching lattice the earlier pass hand-waved in one bullet. Tets are barely more expensive and give you a real volume constraint, which is the thing that produces a rim.

### Constraints

**Edge distance**, compliance from instantaneous stiffness:
```
α_edge = 1 / (E0 · L0)        with E0 = coreMaterial.e0 = 76.18 kPa for the squishy
```

**Tet volume — this is where `volumeConservation` finally gets consumed.** It is currently an unused parameter in `presets.ts` and NEXT.md §3 already flags it:
```
α_vol = lerp(1e-3, 1e-8, coreMaterial.volumeConservation)
// foam 0.05 → nearly free to lose volume (air is expelled, almost no rim)
// butter 1.0 → nearly incompressible (smears, piles a real rim)
```
**The rim is not authored. It falls out of the volume constraint.** So does the bulge, the bend, and the fact that pressing one face moves the *other* face.

**Plasticity — Perzyna, ported from `srf.ts`.** Per edge, above the static yield:
```
ε      = (L − L0) / L0
if |ε| > yieldStatic/E0:
    ratio = dynamicYieldRatio while flowing (hysteresis — cohesive media are
            measurably harder to start moving than to keep moving; this is what
            makes kinetic sand feel like it "gives way")
    L0   += creepRate · (|ε| − ε_y) · sign(ε) · L0 · dt / viscosity
    L0    = clamp(L0, L0₀ · (1 − maxPlastic), L0₀ · (1 + maxPlastic))   maxPlastic = 0.5
```
Permanent set is gated by `yieldPermanent` (40 kPa for the squishy = effectively never, so dents always come back).

**Recovery.** Rest lengths relax back toward `L0₀` first-order with τ derived from `recovery90s`. **Reuse the existing conversion in `srf.ts`** — it already handles the "internal constant is ~25× shorter than visible recovery" footgun that would otherwise give a body that takes 90 seconds to rise. The XPBD rest-length relaxation has a *different* visible-to-internal factor than the standard linear solid, so re-derive it and **unit-test it in the style `srf.test.ts` already uses**: press, release, assert 90% recovery at t = `recovery90s` ± 10%.

**Rate dependence is not optional.** The substrate's modulus differs by 10–40× between quasi-static (18–140 kPa) and dynamic (0.5–2 MPa at 10 Hz) — that gap *is* what "slow-rise" means, and it changes whether the shell cracks at all. Scale `α_edge` by `rateStiffening` blended on `|v_node| / rateCrossover` (0.004 m/s for the squishy — squarely inside the range of a human hand, which is why the real stuff feels alive).

**Contact.** The fingertip is a sphere collider (radius from `handModel`'s closure scalar), pushed against nodes as a one-sided XPBD constraint. The caliper squeeze is two spheres. No raycast into a texture.

### Skinning

The core mesh is `buildStickGeometry` inset by `coating.thicknessMm`, ~19k verts. **Skin it on the GPU**: upload the 325 deformed node positions as a 32×32 RGB32F `DataTexture` (3.9 KB/frame, negligible), give each core vertex 4 tet-node indices + weights as static attributes, and do the barycentric blend in a custom vertex shader. Zero per-frame CPU cost for the mesh.

Only the **shell** needs CPU-side deformed positions, and that is 150 shards × 3 sample points = 450 barycentric evals.

---

## 6. Coupling

### 6.1 Assembled shards ride the lattice — but do not bend

Each shard stores 3 sample points (centroid, +du offset, +dv offset), each expressed as 4 tet-node barycentric weights. Per frame:

```
for each shard:
   p0,p1,p2 = Σ w_j · node_j        (3 × 4 madds)
   n        = normalize((p1−p0) × (p2−p0))
   t        = normalize(p1−p0)
   matrix   = compose(p0 + n·(h/2), quatFromBasis(t, n×t, n), 1)
   batch.setMatrixAt(shardId, matrix)
```

**[M] 0.018 ms/frame** for 150 shards including bond strain and union-find (`scratchpad/shellstep.mjs`); 0.046 ms at 400 shards. `setMatrixAt` itself is 0.048 ms for 400 → ~0.018 ms for 150 **[M]**.

Do **not** skin the shell. A brittle plate genuinely does not bend. Keeping it rigid is both cheaper *and* more physically correct, and it is what makes the seams open and close as real parallax.

### 6.2 The shell stiffens the core — the mechanic that makes peeling feel like something

Each **intact** shard applies a rigid-attachment constraint on the lattice nodes whose chart position falls inside its cell (typically 2–4 nodes), pulling them toward their position in the shard's rigid frame with compliance:

```
α_attach = 1 / (E_coating · thickness · cellArea)
// hard wax: E = 150 MPa (NOT the ~1 GPa currently assumed — bulk paraffin
// tensile is 0.11–0.21 GPa; the 1.9–3.5 GPa figures are nanoindentation on
// composites and do not apply to a poured coating)
```

Three things fall out of this one constraint, all free:

1. **The intact object is genuinely stiffer than the peeled one.** Correct physics: 150 MPa wax on 76 kPa foam.
2. **The object visibly softens as the shell comes off** — a real progression the player feels.
3. **The core extrudes through holes.** Where a shard has gone, no constraint exists; the volume constraint pushes the region out as a smooth saturated blister. This is the "I popped it and it POOPED" shot in Sweets 27–31 s, and it is a genuine silhouette change plus the darker-core colour payoff, for zero extra code.

### 6.3 Handoff to rigid bodies

**Add Rapier deliberately — it is not currently installed.** `package.json` has no `@dimforge` entry; `package-lock.json` shows it only as a `@types/three` *typings* transitive pinned at `~0.12.0`. Run `npm i @dimforge/rapier3d-compat@0.20.0`, then **`npm ls @dimforge/rapier3d-compat` and confirm exactly one copy in the bundle**, not a hoisted 0.20 plus a nested 0.12. Budget **756 KB gzipped** (the compat build inlines the WASM as base64; `rapier.es.js` is 2,050,249 bytes raw) and check it against the MediaPipe payload before committing.

**0.12 is unusable and this is not a style preference.** A 6 mm × 0.9 mm convex plate at true metric scale lands at y = 0.00198 and is then **launched to y = +2.05 m** and flies away (y = −306 m after 10 s). Balls at the same scale are fine — it is specifically thin convex hulls. 0.20 lands the same plate at y = 0.00046 (resting flat on half-thickness), 0 escapes, sleeps. Note 0.13 renamed `toi` → `timeOfImpact` and 0.20 restructured the package (`dist/rapier.mjs` with an exports map, not `rapier.es.js` at root) — do this **before** writing physics code.

**Leave `world.lengthUnit` at its default 1.0.** Counter-intuitively, setting it to the shard size makes things worse: only 30/64 shards ever sleep, versus 64/64 at default, with lower penetration.

On FALL:

```ts
const body = world.createRigidBody(
  RAPIER.RigidBodyDesc.dynamic()
    .setTranslation(...pos).setRotation(quat)
    .setLinvel(...coreSurfaceVelocity + normal * popImpulse)   // flicks away, not limp
    .setAngvel(...tangentialSpin))
for (const shard of component.shards) {
  const cd = RAPIER.ColliderDesc.convexHull(shard.geometry.getAttribute('position').array as Float32Array)!
  cd.setDensity(900).setRestitution(0.1).setFriction(0.7)
  world.createCollider(cd, body)      // compound: one hull per shard in the component
}
```

Rapier computes the hull in WASM — you do **not** need `quickhull3d`, and you must **not** use `trimesh` (three's own `RapierPhysics` addon returns trimesh for a generic BufferGeometry, which is for static geometry and wrong for tumbling debris; that addon also pins `rapier3d-compat@0.17.3` from a CDN and needs internet at runtime).

**One hull per shard, not one per component.** Over an 11 mm chord on the 13.75 mm-radius stick the sagitta is c²/(8R) = **0.91 mm**, comparable to the entire shell thickness — a single hull over a large curved plate would sit visibly proud. A compound of per-shard hulls keeps the sagitta at 0.145–0.33 mm per piece.

**Retire on sleep, from the first commit.** When `body.isSleeping()`: read its final matrix, `world.removeRigidBody(body)`, leave the shard drawn by the BatchedMesh at that frozen matrix. Debris then costs one matrix in a texture and **nothing** in physics.

**Cap simultaneously awake bodies at 32.** **[M]** Rapier 0.20 step cost, median / p95 / max ms: 32 → 0.003/**0.65**/1.69; 64 → 0.002/1.30/2.61; 128 → 0.002/3.36/8.69; 200 → 0.002/8.30/30.1; 600 → 41.9/98.0/1069.9. Asleep, cost is **0.002 ms at every N up to 600** — total shard count is irrelevant once bodies rest.

**The absorbing failure state is a jammed pile, not raw count.** 400 bodies dropped together never slept (0/400) and sustained ~17 ms/step indefinitely with a 350 ms spike. Design the tray flat and wide with no bowl and no walls, scatter spawn positions, and enforce retire-on-sleep rather than adding it when it hurts.

---

## 7. Rendering

One `BatchedMesh` for the shell, one skinned `Mesh` for the core, one plane for the tray. Assembled and detached shards are the **same** batch — nothing is re-parented, ever.

```ts
// src/render3d/shellRenderer.ts
import {
  BatchedMesh, MeshPhysicalMaterial, Color, Matrix4, SRGBColorSpace,
} from 'three'
import type { Shell } from '../sim3d/shell'
import type { CoatingMaterial } from '../materials/presets'

const MAX_SHARDS  = 384        // headroom over the 320-shard sugar-glass preset
const MAX_VERTS   = 1 << 16    // 65536 — see the trap below
const MAX_INDICES = MAX_VERTS * 3

export function buildShellBatch(shell: Shell, coating: CoatingMaterial) {
  const a = coating.appearance

  const material = new MeshPhysicalMaterial({
    color: new Color().setRGB(a.color[0], a.color[1], a.color[2], SRGBColorSpace),
    roughness: a.roughness,
    metalness: 0,
    clearcoat: a.sheen,
    clearcoatRoughness: Math.max(0.04, a.roughness * 0.6),
    // Translucent: the shell in place takes the core's hue heavily desaturated.
    transmission: Math.max(0, Math.min(0.55, 1.2 / (1 + a.absorption))),
    thickness: Math.max(0.4, a.sssRadiusMm) * 0.004,
    attenuationColor: new Color().setRGB(a.color[0], a.color[1] * 0.85, a.color[2] * 0.6),
    attenuationDistance: 0.02,
  })

  material.onBeforeCompile = (shader) => {
    // Fresh fracture face: bright white, MATTE, OPAQUE. Microcrack scattering.
    shader.uniforms.uWallColor = { value: new Color(0.97, 0.96, 0.93) }
    shader.uniforms.uWallRough = { value: 0.88 }
    // Raised per-component the instant a piece separates: it loses its core
    // backing and reads white on BOTH faces.
    shader.uniforms.uFreeGain  = { value: 1.0 }

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', /* glsl */`
        #include <common>
        attribute float aFace;
        varying float vFace;
        varying float vShard;`)
      // getIndirectIndex() is declared in <batching_pars_vertex> and RETURNS A
      // FLOAT (verified in r185). It works on BOTH the WEBGL_multi_draw path and
      // the Firefox fallback, which #defines gl_DrawID to a uniform int.
      .replace('#include <batching_vertex>', /* glsl */`
        #include <batching_vertex>
        vFace = aFace;
        #ifdef USE_BATCHING
          vShard = getIndirectIndex( gl_DrawID );
        #else
          vShard = 0.0;
        #endif`)

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', /* glsl */`
        #include <common>
        uniform vec3  uWallColor;
        uniform float uWallRough;
        uniform float uFreeGain;
        varying float vFace;
        varying float vShard;`)
      .replace('#include <roughnessmap_fragment>', /* glsl */`
        #include <roughnessmap_fragment>
        float isWall = step( 1.5, vFace );                    // aFace == 2
        float jitter = fract( sin( vShard * 12.9898 ) * 43758.5453 );
        diffuseColor.rgb *= ( 0.94 + 0.12 * jitter ) * uFreeGain;
        diffuseColor.rgb  = mix( diffuseColor.rgb, uWallColor, isWall );
        roughnessFactor   = mix( roughnessFactor, uWallRough, isWall );`)
      // A fracture face has no clearcoat. Without this the break reads as
      // polished plastic and the whole white/glossy contrast collapses.
      .replace('#include <lights_physical_fragment>', /* glsl */`
        #include <lights_physical_fragment>
        material.clearcoat *= ( 1.0 - isWall );`)
  }

  // Without this every coating shares one cached program (onBeforeCompile only
  // runs on a cache MISS, and the default key is the closure's source text).
  material.customProgramCacheKey = () => `shell-${coating.id}`

  const batch = new BatchedMesh(MAX_SHARDS, MAX_VERTS, MAX_INDICES, material)

  // *** SILENT CORRUPTION TRAP *** BatchedMesh packs indices GLOBALLY and picks
  // Uint32Array only when maxVertexCount > 65535 (BatchedMesh.js:402-404,
  // verified in the installed r185). Passing 1<<16 forces the wide path with no
  // error to catch if a future preset pushes the count up.
  // *** DEFAULTS *** perObjectFrustumCulled (:211) and sortObjects (:221) both
  // default TRUE and run a per-instance CPU loop with getMatrixAt +
  // getBoundingSphereAt + applyMatrix4 + a full sort on EVERY render AND every
  // shadow pass. For one small object always in frame both are worthless.
  // (three.js issue #28776.)
  batch.perObjectFrustumCulled = false
  batch.sortObjects = false
  batch.castShadow = true
  batch.receiveShadow = true

  const instanceOf = new Int32Array(shell.shards.length)
  for (const shard of shell.shards) {
    const gid = batch.addGeometry(shard.geometry)
    instanceOf[shard.index] = batch.addInstance(gid)
  }
  return { batch, instanceOf }
}

// --- per frame --------------------------------------------------------------
const _m = new Matrix4()
export function syncShell(batch: BatchedMesh, instanceOf: Int32Array, frames: Float32Array) {
  for (let s = 0; s < instanceOf.length; s++) {
    _m.fromArray(frames, s * 16)          // written by §6.1 (assembled) or Rapier (fallen)
    batch.setMatrixAt(instanceOf[s], _m)
  }
}
```

**Notes that matter:**

- **`InstancedMesh` is simply the wrong tool** — one geometry, N transforms. Every shard differs.
- **`ConvexGeometry` cannot be mixed into the batch.** It produces non-indexed geometry with position+normal only, no uv; `BatchedMesh._validateGeometry` throws on inconsistent attributes. You do not need it: the extruded Voronoi cell *is* the shard.
- **`ConvexObjectBreaker` is the wrong tool for the primary shell** — it requires convex input *and* output and cuts radially around an impact, which cannot express a thin curved shell over a deforming core. Keep it only as an optional secondary shatter when a landed shard is struck again.
- **Firefox has no `WEBGL_multi_draw`** (Chrome/Edge 86+, Safari 15+, Chrome Android mirrors Chrome; Mozilla bug 1536673, no intent to implement; ~91% global coverage). The fallback loops one `drawElements` + one uniform upload per visible shard — still **one material bind and one VAO bind**. At 150 shards that is unremarkable. At 400 it would be the thing that makes Firefox the profiling target. Another reason 150 is the right number.
- **The matrix texture** at 384 instances is a 32×32 RGBA32F = 16 KB re-upload per frame. Trivial.
- **Core mesh** uses its own `MeshPhysicalMaterial`: saturated, satin, sharp — the deliberate contrast against the translucent shell. Vertex shader does the 4-node barycentric skin from the lattice texture.
- **Key light**: keep the existing `DirectionalLight` rig; enable shadows on the key only. The `PointLight` kicker may stay — the claim that it breaks BatchedMesh shadows is **[M] false** in r185.
- **NEXT.md §3 items still apply and now cost almost nothing**: contact shadow of the hand onto the surface (one shadow pass, strongest monocular depth cue there is) and depth-of-field (most of the macro-lens look).

---

## 8. Frame budget

Target 16.7 ms. Measured column is this machine (i7-13700H). Budget column is the mid-range target at a **2.2× derate**, which is the upper end of the 1.5–2.5× the research recommends.

| # | Item | Measured | Budget | Source |
|---|---|---|---|---|
| 1 | Input adapter — hand pose read from worker, or raycast | — | 0.40 | [E] |
| 2 | **Core XPBD, 325 nodes / 960 tets, 10 substeps** | **0.910** | **2.00** | **[M]** `bench-xpbd.mjs` |
| 3 | Shell→lattice attachment constraints (150 × ~3 nodes) | — | 0.35 | [E] |
| 4 | Lattice → node texture upload (325 × RGB32F = 3.9 KB) | 0.010 | 0.03 | [E] |
| 5 | **Shard frame resample + bond strain + union-find** | **0.018** | **0.04** | **[M]** `shellstep.mjs` |
| 6 | Fracture flood (amortized; ≤24 bonds, only on break frames) | — | 0.05 | [E] |
| 7 | **`setMatrixAt` ×150 + matrix texture upload** | **0.018** | **0.05** | **[M]** scaled from 0.048 @400 |
| 8 | **Rapier step, ≤32 awake bodies (p95)** | **0.65** | **1.50** | **[M]** rapier 0.20 harness |
| 9 | Audio event dispatch on main thread (DSP is in the graph) | — | 0.25 | [E] |
| 10 | three.js render submit, CPU side | — | 1.40 | [E] |
| 11 | **GPU frame** — opaque + transmission @0.5 scale + 1 shadow map @1024, 1080p | — | **6.00** | [E] |
| | **TOTAL** | **~1.6 CPU + GPU** | **12.07** | |
| | **Headroom** | | **4.6 ms** | |

Rows 1, 3, 6, 9, 10, 11 are budgets, not measurements. **Row 11 is the one real unknown** — nothing in this pass rendered a single pixel. Measure it at Milestone 1 with `renderer.info` and a GPU timer query, and if it exceeds 6.0 ms the first cut is `transmission` (replace with a cheap thickness-tinted fake), which is currently the most expensive thing the renderer does.

**Cut list, in order, if you miss budget:**

1. Awake-body cap 32 → 16 (**[M]** 32 p95 0.65 ms; halving is roughly halving).
2. Core substeps 10 → 5 (**[M]** 0.910 → 0.453 ms; check the press does not go mushy).
3. `transmission` → fake. Biggest single GPU win.
4. `segsPerEdge` 2 → 1 (49 → 19 verts/shard, no silhouette change at 11 mm plates).
5. Drop the inner cap; build it lazily only when a shard actually detaches (−25% verts).
6. Shard count 150 → 120 (**[M]** p50 span 13.1 mm — still inside the reference band).

**Do not cut shard count first.** It is cheap and it is the most visible thing in the system.

---

## 9. Build order

Each milestone is independently demoable and each ends with a **screenshot in front of the user**. The original failure was "nobody caught it until the user looked at the result" — the entire research corpus reproduces that condition (one report states outright "I RENDERED NOTHING"). Break the pattern at every milestone.

### M1 — A shell that visibly breaks into pieces that fall. *(riskiest, first, no core solver)*

**Scope:** rigid stick (no soft body at all). Arc-length chart. 150 shards. Bond graph. Rapier 0.20. BatchedMesh. Mouse press applies an analytic dimple to the *rest* surface (a temporary stand-in for §5) purely to generate bond strain.

**Demo:** click the stick. 6–10 bonds snap in one frame into 3–5 multi-shard plates. Plates open, lift, stay. Click again near a lifted edge: 2–4 pieces fall to the tray, tumble, land, **persist**.

**Ship-blocking asserts, automated:**
- Σ shard outer area / integrated surface area > 0.99 — catches any regression in the periodic v-wrap, which fails in a way that is easy to miss visually.
- Bond graph: zero isolated shards, mean degree ∈ [5, 7]. An isolated shard silently falls off at t = 0.
- After a scripted press: component count ∈ [3, 6], each component ≥ 2 shards.
- Zero Rapier bodies with |position| > 1 m after 10 s (the 0.12 launch bug regression test).

**If M1 does not read as breaking wax, nothing downstream saves it. Stop and iterate here.**

### M2 — Silhouette gate. *(stop-the-line)*

**Scope:** XPBD tet core, 12×4×4, plasticity, recovery, volume constraint. GPU skinning. Shell still driven by the analytic dimple.

**The gate:** render the stick squeezed between two calipers. Screenshot. Overlay the rest outline. **The outline must move ≥ 2 mm (≥16 px at macro framing) somewhere OTHER than directly under the contact.** The current architecture gives **[M] 0.00–0.58 mm**. If the new one does not clear 2 mm, the core is wrong and the shell will be rigid plates riding a bump map. **Do not proceed.**

Second assert: divergence-theorem volume of the deformed core changes by < 1% at a 4 mm dent with `volumeConservation = 1.0`. (Currently 301 mm³ vanishes.)

### M3 — Real coupling.

**Scope:** shards attach to the lattice (§6.1). Bond stress comes from lattice membrane + bending strain (§3.7), and the analytic dimple is deleted. Shell-stiffens-core constraint (§6.2). Core extrudes through holes.

**Demo:** press the *back* of the stick — cracks appear on the *front* where the bending puts the outer fibre in tension. That single observation is impossible for any brush-shaped mask and it is the proof that the pattern is causal, not stereotyped.

**Assert:** two presses at the same UV with different turntable angles produce the *same* crack path (deterministic from stress). Two presses at different UVs produce *different* paths. A 1 mm graze produces **zero** open bonds.

### M4 — Detachment polish.

Adhesion decay, the LIFT hinge, peel-by-finger, free-chip fast path, retire-on-sleep, the tray. Per-component `uFreeGain` brightening. Fracture-wall shading tuned against `still_choc_2350.png` / `plate_zoom.png` in the scratchpad.

### M5 — Audio, and it is the actual product.

Every one of the six Roblox games is marketed on sound; Needoh Tower ships five distinct material banks. Keep `AsmrAudio` and its `FractureEvent` interface; rework per NEXT.md §5:
- **Cut around 5 kHz, don't boost it** — tingle intensity correlates with *lower* amplitude near 5 kHz. Brightening the crunch is what makes it sound cheap.
- **Ship the anticipation tell** — tingles are predicted from a window 1500–750 ms *before* them. Rising micro-crackle as bonds approach threshold but before they open. The bond graph gives you this signal for free: `max(ε/threshold)` over all bonds.
- **Decorrelate rather than spatialise** — ASMR rating correlates r = −0.89 with interaural cross-correlation. Skip HRTF.
- One one-shot per **component** detach (not per shard — that machine-guns), gain ∝ `areaMm2`, pitch ∝ `1/sqrt(areaMm2)`. Cap polyphony at 12.
- Drive the modal ring from the existing per-material `audio` block: `f0`, `q`, `nModes`. Chocolate = one tonal SNAP; sugar glass = a shatter.
- Ship **3 coating banks minimum** at launch.
- Reward slow hands: pleasant-touch response peaks at 1–10 cm/s. Richest sound in the slow band; fast flailing gives a dull muddy response. Good for the mood and it doubles as an anti-spam mechanic.

### M6 — Completion state.

Every reference game has one. Expose shell-removed percentage, shift the sound character as coverage rises, distinct fully-peeled state, reset. Retail listings note the real toy's wax shell is a **one-time experience that cannot be restored** — respect that, and make reset explicit rather than automatic.

### M7 — Fine craze shader. **LAST, and only if M1–M4 already read as cracking without it.**

**Hard rule: no craze layer ships until multi-cell plates detach and land.** It is cheap, it looks good immediately, and it is a decal. If it goes in early it will eat the schedule and take the credit, and the coarse layer gets deprioritised exactly as the shell did last time.

When it does ship: white hairlines, **zero aperture, no shadow, no relief**, cells 1.5–4 mm, revealed by local curvature/strain on the *already-deformed* shell — and **never visible at rest.**

---

## 10. How we will know it is real this time

Six tests. Every one is a thing you *look at* or a number a script prints. A painted decal fails all six.

**T1 — The edge-on test.** Press once. Freeze. Rotate the turntable 180°. A detached piece must be visible **from behind**, showing its bright white fracture wall, and must **occlude the core**. A decal has no back and cannot be seen edge-on. *This is the single test that distinguishes geometry from paint.*

**T2 — The flat-shading test.** Add a dev toggle that renders the shell with `MeshBasicMaterial` and a random per-shard hue (`vShard` jitter turned to 1.0). If the object still reads as discrete broken plates with correct parallax and correct occlusion, it is geometry. **A painted crack network disappears completely under flat shading.** Ship this toggle; run it at every milestone.

**T3 — The silhouette gate (M2).** Caliper squeeze, screenshot, overlay the rest outline. **≥ 2 mm / ≥ 16 px of outline movement away from the contact point.** Current build: **[M] 0.00 mm** on the camera-facing face, 0.58 mm and saturating on the outline face.

**T4 — The causality test (M3).** Press the *back* of the stick; cracks must appear on the *front* along the bending tension line. Same press twice → identical crack path. Different press location → different path. 1 mm graze → **zero** open bonds. A brush-shaped mask cannot pass the first of these and a noise mask cannot pass any.

**T5 — The census.** Automated, headless, asserted in CI:
- After the first press: **3–5 components**, each ≥ 2 shards, total open bonds 6–12.
- After a sustained squeeze: **≥ 8 pieces on the tray**, still there 60 s later.
- Σ (assembled shard area + fallen shard area) / rest shell area > 0.99 at all times. Nothing may silently vanish.
- Zero shards ever occupy the same world position as another.

**T6 — The shadow test.** Fallen pieces must cast shadows **onto the tray and onto the stick**, and a lifted-but-attached plate must cast a shadow onto the shell beneath it with a specular line along its raised edge. That shadow is geometric proof of relief, and it is exactly the frame the reference video is full of.

**The single frame that means it worked:** the stick, one polygonal region missing, the darker saturated core exposed with its boundary following the crack lines *exactly*, two or three pale flat shards mid-fall below it, and a bright white matte fracture wall catching the key light. That is the matcha-slab frame from `tNgHuSk--oc`. Reproduce it and the job is done.

---

## Unverified

Carried forward, plus what this synthesis could not close.

**Not verified in this pass:**
- **Nothing has been rendered.** Every appearance claim in this plan — the white fracture wall reading correctly, the gaps opening legibly, the shell-in-place translucency — is geometric and photometric arithmetic. The 6.00 ms GPU budget row is an estimate with no measurement behind it.
- Frame-budget rows 1, 3, 6, 9, 10, 11 are estimates. Only rows 2, 5, 7, 8 are measured.
- The XPBD numbers are for the *generic* tet solver in `bench-xpbd.mjs`. The shell attachment constraints, the fingertip colliders and the plastic/recovery branches are not in that measurement.
- All measurements are on an i7-13700H with nothing else running. The real frame also carries MediaPipe hand tracking, a webcam decode and three.js. **Nobody has measured the combined frame — only the pieces.**
- The Rapier figures are from Node, not a browser, and not the SIMD flavor (`@dimforge/rapier3d-simd-compat@0.20.0` exists and may be materially faster).
- Firefox's actual cost under the non-`multi_draw` fallback was never benchmarked, only read from `WebGLRenderer.js:1305`.
- The retire-on-sleep strategy was exercised cleanly at 128 bodies; the 256/400/600 rows in the source harness were the same 200-body scenario and prove nothing about those counts.
- Whether `WebGPURenderer` changes the BatchedMesh calculus (different batching, no `multi_draw` dependence) was not investigated.
- The ~8 px/mm figure assumes a 115 mm object in a ~1000 px viewport; the project's real framing was not measured, and every sub-pixel and visible-gap threshold scales with it.
- Coverage: my arc-chart script measures ~10,400 mm² of the 11,387 mm² surface, but that uses raw polygon chords with no edge subdivision plus `U_PAD` end trim. The 99%+ watertightness assert in M1 must be run against the *subdivided* geometry.
- The 4-stage adhesion model, the 0.35 lift threshold, the 150 ms hinge and the `k_curv`/`k_rock`/`k_touch` coefficients are design proposals derived from the mechanism. **None is measured from reference video or tuned against anything.**
- `α_attach`, the Weibull edge-length exponent, and the coating stiffness table are engineering estimates.

**Not verified about the reference:**
- Whether Crunch My Butter's coating is genuinely separate shard geometry or a pre-authored crack atlas plus a shard particle emitter. The falling flat pieces and the crack-aligned core boundary strongly favour geometry, but no place file or script for any of these six games is publicly readable.
- Whether the five tower obbies detach anything at all. Crack decals on intact boxes were observed; a shard leaving a platform never was.
- Shard lifetime and persistence in any Roblox title; whether cracks appear at the roller's contact point or run a scripted per-slab sequence; the exact cell counts (~6–12 is off one compressed 480×360 frame of one slab).
- Whether "Needoh Tower by BeefTwurky" from the brief is a distinct game. BeefTwurky appears to be a TikTok creator playing takikomi's Needoh Tower, not a developer.
- The Roblox stats are a single snapshot from 2026-08-09 and will drift.

**Not verified about the physics:**
- **No high-speed footage of wax-shell cracking exists.** The sub-frame propagation claim rests on the Rayleigh-speed arithmetic plus the absence of any partially-traversed crack in 30 fps footage, not on direct observation.
- Paraffin fracture energy Γ_f and K_IC: no published value found; ~10 J/m² is an estimate from failure strain and a plausible flaw size.
- Paraffin modulus is genuinely contested — 0.11–0.21 GPa (bulk tensile) vs 1.9–3.5 GPa (nanoindentation on composites). This plan uses the bulk value. If the shell reads too soft, that is the reason to reconsider.
- Interfacial toughness of wax on open-cell PU foam: no value found.
- Sugar glass / isomalt modulus: no value found; the "glass-like, conchoidal, glossy" characterisation is inferred from its amorphous structure.
- Chocolate's 0.04–0.08% failure strain is derived from a Brazilian diametral-compression study where modulus and tensile strength may be measured on different bases — treat as order of magnitude.
- The claim that fresh wax fracture faces are white because of microcrack scattering is an interpretation of observed appearance, not a sourced result.
- Real shell thickness (assumed 1–2 mm) has no vendor specification behind it.
- Cell-size figures in mm are video-measured *fractions* of the object's short dimension converted using an assumed 110×35×30 mm stick. The ratios are reliable; the absolute mm inherit that assumption.

**Known limits of this architecture:**
- **Rigid plates are wrong for part of the material roster.** `SOFT_WAX` (`epsFail 0.20`, `ductility 0.80`) and any PVA-peel coating tear and smear rather than fracture. Do not let the shell system define the material roster or those presets get silently dropped or ship looking wrong.
- **Nail polish at 0.04 mm** produces a shell wall of 0.3 px. The plate architecture cannot express it; it needs a genuinely different representation (chips and peels, zero relief).
- The jammed-pile Rapier state is an absorbing failure that a lower shard count delays but does not remove.