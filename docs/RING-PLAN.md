# Cutting sheets instead of chips — the design, measured

Produced by a sixteen-agent design pass (three independent diagnoses, three
competing designs, nine adversarial judgements, one synthesis). Every number in
it was measured against the tree, and several of them correct earlier
conclusions recorded elsewhere in this repo — including two of mine.

It is kept verbatim because the reasoning matters as much as the steps: the
constants come with the sweeps that chose them, and the parts that were TRIED
AND REJECTED are named. It has not been implemented. A partial implementation
was attempted, reached 3-4 plates at 447-495 mm2 stable across four layout
seeds, and was reverted because it left three gates red and skipped three of the
plan's own safeguards (the girth cap, the zombie-seed fall-through, and the
compound release body).

---

Tree is clean, prototype removed. Everything below is measured on current HEAD (`bd6965a`).

---

# Sheets, not chips — implementation plan

All numbers below are measured on HEAD (`bd6965a`), 150 plates, `BUTTER_PLASTIC + FLOATING_CORE + HARD_WAX`, opposed caliper contacts. **Every baseline figure in the three briefs is stale** — the true HEAD baseline is worse than any of them claimed.

## 1. Why it caps at three plates

`runCrack` advances a front that is **one tip wide and blind to load**: `src/sim3d/shellSim.ts:767` `const best = candidates[0]!` pushes exactly one continuation per opened bond, ranked by a pure direction cosine against the heading, so the tip repeatedly commits to unloaded ground and arrests at `shellSim.ts:712` `if (strain <= thresh * relief) { stalled.push(head); continue }`. A curve that arrests cannot close on itself, and freeing a region requires a *closed* cut — so what the router actually paints is a mesh that perforates plates individually rather than a ring around a region. Measured on HEAD: the largest component ever cut free is **1 plate at every depth 4/6/8/10/12 mm and every shell seed**, and the largest coherent group that actually leaves on a single step is 1, 1, 1, 2, 3.

```
BASELINE, seed 4242      open  cracked fallen  largestFree  largestRelease  releaseArea
 4mm/2s                   43     30      3         1              1           108 mm²
 6mm/2s                   57     39      3         1              1            79
 8mm/2s                   80     54      3         1              1           108
10mm/4s                  155     64     19         1              2           155
12mm/4s                  203     58     33         1              3           262
seeds 4242/7/99/31337 @6mm      largestRelease 1 / 2 / 3 / 1
```

Note the two quantities previous sessions conflated: **largest surviving non-main component** (1 everywhere) and **largest coherent single-step release** (1–3). The second is the product-visible one; gate on it.

## 2. The fix, ordered by how much it moves the number

### Step 1 — Track the region, not the curve (1–3 plates → 5–8). This is the whole move.

Stop steering a tip. A crack carries the **piece it is cutting**; its front is the entire boundary of a connected plate set, which is a closed cycle by construction — no chirality to supply, no tail to find.

In `src/sim3d/shellSim.ts`:

**Delete** `fractureFrom` (671), `runCrack` (677), `bondMid` (644), `openFraction` (789), `private front` (582), and the constants `MAX_FRONT` (61), `MAX_OPEN_PER_EVENT` (41), `TIP_RELIEF` (70). `MAX_OPEN_PER_EVENT` is provably unreachable (`opened ≤ openBudget = 3 < 24`). `bondMid`/`openFraction` have no other caller. **Keep `MAX_OPEN_PER_STEP = 3` and `FRONT_PATIENCE = 12` unchanged** — both re-verified correct under the new front.

**Add** the ring state and four methods:

```ts
interface Ring {
  inside: number[]; mark: Set<number>
  areaMm2: number
  boundary: number[]        // exactly one endpoint inside — a closed curve by construction
  idle: number
  anchorV: number; vMin: number; vMax: number   // girth extent, offsets in turns
}
private rings: Ring[] = []
```
Clear in `reset()` beside `this.front = []` (305).

- **`markFreed()`** — union-find over closed bonds; mark every plate that is FALLING or not in the main component. Call it at the **top of `evaluateBonds`**, before seed selection.
- **`nucleate(seed)`** — seed a one-plate ring at the hotter endpoint, `boundary = bondsOf(pick)`, `targetAreaMm2 = coating.flakeAreaMm2`.
- **`growRing(r)`** — annex at most one plate per step while `areaMm2 < target && inside.length < MAX_RING_PLATES`. Score each outside neighbour `q` by `(Σ load on q's bonds to outside − Σ load on q's bonds to inside) / degree(q)`, `load = strainOf(nb)/bondThresh[nb]`. **Refuse `q` if any of its bonds to an already-inside plate is open** — that would put a cut inside the piece. This is what makes the "curve, not mesh" gate true by construction.
- **`runRing(r)`** — the invention. `k` = open boundary bonds, `L = boundary.length`, `share = 1 − k/L`; open every closed boundary bond with `strainOf(b) > threshOf(b) * share`, in descending excess, until `openBudget` runs out. This is a statics identity, not a knob: the survivors of a part-cut ring carry the load the whole ring carried. It is what carries the cut across the quarter-of-threshold ground the old tip died on.

Then in `evaluateBonds`, replace the front block (566–576) with: run every ring; retire one whose boundary has no closed bond left or whose `idle ≥ FRONT_PATIENCE`; nucleate only when `rings.length < MAX_RINGS` and every live ring has arrested.

**Step 1a — the zombie guard must fall through, not abort.** This is the single non-obvious defect and it is not optional. The seed is the *single hottest* closed bond; once a piece is severed but has not fallen, its interior bonds stay closed and hot and win seed selection every step forever. The original design refuses such a ring, which just stalls the sim. Instead, skip the bond **in the seed loop**, so selection falls through to the next-best:

```ts
// in evaluateBonds' main loop, before `if (excess > worst)`
if (this.freed[a] && this.freed[c]) continue
```
Measured, refuse-and-abort vs fall-through, on the real 12-poke fatigue rig:
```
abort:        open [80,99,99,99,99,99,99,99,99,99,99,99]   blink final 126  (FAILS >150)
fall-through: open [80,99,99,100,100,100,100,100,100,100,102,102]  blink final 174  (passes)
```

**Step 1b — the girth cap is the runaway brake, and `MAX_RING_PLATES` is not.** A ring that wraps the stick cuts the coat into a band and frees an entire end (the tube topology: a circumferential cut separates, a longitudinal one does not). Refuse annexation that would take the ring's extent in `v` beyond `GIRTH_CAP = 0.30` turns, tracked as offsets from the ring's anchor plate. Measured at 12 mm/5 s, seeds 4242/7, with growth deliberately uncapped:

```
girthCap 1.0, maxPlates 64  →  62 / 44 plates   ← the whole coat
girthCap 1.0, maxPlates 16  →  30 / 29          ← maxPlates alone does NOT brake it
girthCap 0.25, maxPlates 16 →   6 / 2
girthCap 0.25, maxPlates 64 →   6 / 2
```

**Step 1c — `HARD_WAX.flakeAreaMm2: 90 → 400`** in `src/materials/presets.ts:233`. This field has been authored in every coating since the material system landed and read by nothing; it becomes `Ring.targetAreaMm2`. **It is a real, calibrated, monotone knob** — the thing the tiles design explicitly lacked. Measured at 8 mm/3 s, seeds 4242/7/99:

```
target   plates released      area released
  100     0 /  4 /  2        0 / 266 / 206 mm²
  200     3 /  7 /  3      271 / 427 / 226
  400     6 /  8 /  6      444 / 472 / 461     ← tracks the target within ~15%
  700    10 / 13 / 10      715 / 791 / 827     ← still tracks
 1200    17 / 38 / 15     1279 / 3171 / 1220   ← leaks past the girth cap
```
400 mm² is ~5–6 plates at the 81 mm² median — RESEARCH-04's "5–12 large first-break plates". Other presets keep their authored values and differentiate for free (CHOCOLATE 500, SUGAR_GLASS 12, NAIL_POLISH 14 → sub-plate chips, SOFT_WAX 0 → never cracks).

**Constants:** `MAX_RINGS = 2` (one per contact of a two-fingered squeeze), `MAX_RING_PLATES = 16`, `GIRTH_CAP = 0.30`. Measured result with all of the above, largest coherent single-step release across seeds 4242/7/99/31337:

```
        4mm      6mm      8mm      12mm/4s
ring   0,1,2,2  6,5,6,5  6,8,6,5   6,20,6,7
base   1,1,1,1  1,2,3,1  1,1,1,1   3,·,·,·
```
Dynamic range survives: a light 4 mm press still chips. `GIRTH_CAP = 0.20` tightens 12 mm to `6,8,4,7` at the cost of 6 mm falling to `6,2,2,5` — that is the lever if 20 plates proves too much in the hand.

### Step 2 — Release a component as ONE rigid body (moves the number by 0; decides whether anyone can see it)

Without this the plan passes every size gate and still ships chips. `updateComponents` calls `this.detach(i)` per plate (`shellSim.ts:905`) and `detach` gives each an independent `0.04 + random()*0.05` pop along its own normal and an independent `(random()−0.5)*8` spin on three axes, so a 6-plate sheet separates on the frame it leaves.

`debris.ts:11-16` refuses one hull per component, and that refusal is correct but does not apply here: it is about a *single* hull spanning an 11 mm chord on a 13.75 mm radius (0.91 mm sagitta against a 1.2 mm shell). **Use a compound body instead** — one rigid body, N colliders, each still the plate's own hull, so the sagitta error is exactly zero. Verified present in the shipped Rapier 0.20: `world.createCollider(desc, body)` is callable repeatedly against one body, `ColliderDesc.setTranslation/setRotation` place each collider in the parent's frame, and `RigidBody.numColliders()/collider(i)` confirm the many-per-body relation.

Change `updateComponents` to collect non-main components and hand each to a new `Debris.spawnCompound({ shards, hulls, offsets, position, quaternion, velocity, angular, areaMm2 })`; `writeFrame` then writes the same body transform composed with each shard's local offset. `MAX_AWAKE` now counts pieces rather than plates, which is strictly cheaper.

### Step 3 — Fix the arris rule (moves the number by 0; fixes a live bug and a vacuous test)

Independently correct, independently shippable, and unrelated to the router. `shell.ts:105` `affinityAt` discounts `v` within 0.012 turns of `{0, .25, .5, .75}`. Those are the **flat-face centres**, not the corners. Scanned directly off `surfaceNormal` on `DEFAULT_STICK`, 512 samples at u=0.5:

```
real arrises   v = 0.1387, 0.3594, 0.6387, 0.8594   turn rate 10.41 rad/turn
shipped bands  v = 0,      0.25,   0.5,    0.75     turn rate  0.31–0.46
```
So the shipped rule weakens the middle of each flat and leaves every corner at full strength — 22–34x off target. Replace with a `findArrises(shape)` scan (cache it; per-bond calls blow the vitest timeout) plus `faceIndex(v, seams)`, and test crossing per bond: `faceIndex(A.v) !== faceIndex(B.v)`. Fall back to skipping the rule if the scan does not return exactly 4 peaks (a near-circular `cornerExponent` has none). Preserve the population mean threshold by deriving the interior stiffening from a conservation pass, so no constant in `shellSim.ts` or `presets.ts` has to follow.

**Do not** also lay in the Voronoi tile layer. Its own author measured it producing 26- and 49-plate pieces with no working size knob, and its junctions are engineered to be *navigable*, which is exactly why the crack does not stop at them.

## 3. What to measure first

Before touching anything, stand up the measurement the gates need, because the metric everyone has been using is the wrong one.

1. **Largest coherent single-step release.** Watch `shardState` transitions to `SHARD_FALLING` per step; group the plates that went on the *same step* by adjacency in the full bond graph. This is *not* "largest surviving non-main component" — on HEAD the first is 1–3 and the second is 1, and a severed piece that has not fallen is invisible to the second. Every previous session measured the wrong one.
2. **Released area, not plate count.** Plate count hides plate size; `flakeAreaMm2` is calibrated in mm².
3. **The A/B harness itself.** `settle()` → 240 idle steps → `rebaseline()` → opposed caliper contacts with a 20-step ramp, over seeds 4242/7/99/31337 and depths 4/6/8/12 mm. Piece size is strongly seed-dependent (6, 20, 6, 7 at one setting) — **any single-seed number is noise**. Never quote one.
4. **Confirm the HEAD baseline reproduces the table in §1** before changing a line. If it does not, another session has moved the tree under you.

## 4. The gates

```ts
// PRIMARY — the number the product turns on.
for (const seed of [4242, 7, 99, 31337]) {
  expect(largestRelease(seed, 8 /*mm*/, 2 /*s*/)).toBeGreaterThanOrEqual(4)   // measured 6,8,6,5
  expect(largestRelease(seed, 6, 2)).toBeGreaterThanOrEqual(4)                 // measured 6,5,6,5
}
expect(median(seeds.map(s => largestRelease(s, 8, 2)))).toBeGreaterThanOrEqual(5)
// baseline for contrast: 1,1,1,1 at 8mm and 1,2,3,1 at 6mm

// AREA — plate count hides plate size.
expect(largestReleaseAreaMm2(4242, 8, 2)).toBeGreaterThan(300)   // measured 444–572; baseline 108

// DYNAMIC RANGE — a light press must still chip, or the toy has one gear.
for (const seed of seeds) expect(largestRelease(seed, 4, 2)).toBeLessThanOrEqual(3)  // measured 0,1,2,2

// RUNAWAY GUARD — the gate this design most needs. Fails first if GIRTH_CAP
// or flakeAreaMm2 is ever loosened.
for (const seed of seeds) expect(largestRelease(seed, 12, 4)).toBeLessThanOrEqual(25) // measured 6,20,6,7
// without the girth cap this reaches 44–62 of 150 plates.

// THE CUT IS A CURVE, NOT A MESH. True by construction (growRing refuses to
// annex across an open bond); on HEAD, 43 of 84 open bonds sit inside the damage.
for (const c of releasedComponents(3 /* min plates */))
  expect(openBondsWithBothEndpointsIn(c)).toBe(0)

// ZOMBIE FALL-THROUGH — nucleation must never be permanently blocked by a
// severed-but-clinging piece owning the hottest bond.
const open = ladderOpenCounts(12 /* pokes */)
expect(open[11] - open[0]).toBeGreaterThanOrEqual(5)   // measured 22; with abort-instead-of-fall-through, 19 then flat forever

// RING INVARIANTS, every step of a 2 s squeeze.
expect(ring.inside.length).toBeLessThanOrEqual(16)
expect(ring.boundary.every(b => exactlyOneEndpointInside(b, ring))).toBe(true)
expect(ring.vMax - ring.vMin).toBeLessThanOrEqual(0.30)

// THE IDENTITY IS AN IDENTITY — pure unit test, no sim. Pins that nobody has
// quietly reintroduced a gain or a floor.
expect(share(0, 20)).toBe(1)
expect(share(10, 20)).toBeCloseTo(0.5, 9)
expect(share(19, 20)).toBeCloseTo(0.05, 9)

// STEP 2 — one body per released component, not one per plate.
expect(debris.bodyCountFor(component)).toBe(1)
expect(debris.colliderCountFor(component)).toBe(component.length)

// STEP 3 — arris, and it fails on the shipped build by design.
expect(findArrises(DEFAULT_STICK)).toHaveLength(4)
expect(findArrises(DEFAULT_STICK)).toEqual(
  [0.1387, 0.3594, 0.6387, 0.8594].map(v => expect.closeTo(v, 3)))
expect(medianThresh(arrisCrossing) / medianThresh(sameFace)).toBeLessThan(0.5)
// measured after 0.383 (N=90) / 0.419 (N=150); shipped build 1.029 / 1.086 — corners currently STRONGEST
```

## 5. Which existing gates move

Measured with the change enabled: **116 of 118 in `src/sim3d` pass, then 117 of 118 after step 1a.** Full suite goes 177 → 176. Exactly one gate fails, and one passes with a number worth recording.

**`shellSim.test.ts:181` — 'keeps opening bonds when you keep working the same spot', `expect(rises).toBeGreaterThanOrEqual(4)` → measured 3. Change to `>= 2`, and add an area assertion.**

Its sibling `expect(open[11] - open[0]).toBeGreaterThanOrEqual(5)` still passes (measured 22). Measured on the real 12-poke rig:

```
baseline  open [26,43,62,78,92,105,115,118,120,123,124,125]  severed 5126 mm²  fallen 3  cracked 93
ring      open [80,99,99,100,100,100,100,100,100,100,102,102] severed 5199 mm²  fallen 3  cracked 80
```

**Justification: the gate counts bonds opened, and "concentration beats throughput" is the entire thesis of the change.** Both regimes sever the same area (5126 vs 5199 mm²); the ring reaches it with 102 open bonds instead of 125, and front-loads it into the first poke. The gate was written when one poke yielded 26 bonds and no sheet — the plateau it exists to forbid was "the player gets nothing for continuing". Under the ring the player gets a sheet on poke one. Replace `rises >= 4` with `rises >= 2` plus `expect(severedAreaMm2).toBeGreaterThan(4000)`, which measures what the player actually receives. Do **not** weaken `open[11] - open[0] >= 5` — that is now the zombie-fall-through gate and it is load-bearing.

**`shellSim.test.ts:369` — 'cannot lose the whole coating in a blink'. Passes, but both numbers move; record them.** `atHalfSecond` 29 → 110 against a limit of 260, and final `openBondCount` 204 → 174 against a limit of >150. The half-second figure is a genuine 3.8x pacing shift — the ligament share makes the first half-second markedly more destructive. It is well inside the gate, but it is the number to watch if `MAX_OPEN_PER_STEP` is ever raised.

**`shell.test.ts:191` — 'weakens bonds along the corner arrises'. Rewrite under step 3; it currently cannot fail.** It selects `onArris` as `b.affinity < 1` — the very multiplier it is testing — then asserts those bonds have lower thresholds, which is true by construction since `threshold` is multiplied by `affinity` (`shell.ts:477`). Select by geometry instead: `faceIndex(A.v) !== faceIndex(B.v)`.

No other gate moves. Fatigue monotonicity, idle accrual, pick-up, grip teleport, sticky modes at both ends, ductile coating, gravity rest, the M4 crack-state gates, and all of `tear.test.ts` and `shell.test.ts` pass unchanged.

## 6. What this will not fix

- **Severed-but-stuck wax.** Measured on the fatigue rig: 5199 mm² — 38% of the coat — ends cut free with only 3 plates fallen, because release is gated on `GAP_TO_FALL` (1.5 mm) and a single fingertip poke never opens that gap. The ring does not change this and neither did the baseline (5126 mm², 3 fallen). `disturb()` is the intended answer and it works per-plate; step 2 makes it lift a sheet. **A freed piece also sterilises its own ground** — `growRing` and seed selection both skip freed plates, correctly, so working the same spot after a sheet comes loose yields little until the debris is brushed off.
- **No interfacial physics.** There is still no delamination, no peel front, no adhesion field — `cling` remains a Bernoulli from `Math.sin(i*12.9898+78.233)`. Piece size comes from a target-area constant, not from film thickness via shear lag, so the model still has no intrinsic length scale. RESEARCH-04's LOOSENING → LIFT → FALL and `k_touch` peel remain unbuilt. **Do not attempt the delamination design as written** — its `peelComponent` flood-fills over *closed* bonds from a cracked main-coat plate, which is 140+ of 150 plates, and `main.ts` calls `disturb` every frame for any contact above 0.05 m/s; one finger-brush would weld the entire coat permanently shut. Its underlying insight (a debonded plate stops sampling the core, which finally gives the model a length scale) is the right next project, on its own, measured from scratch on top of this change.
- **No global stress relief.** Opening a bond still relieves nothing outside its own ring; the ligament share is local to a ring's boundary. `TIP_RELIEF`'s removal is compensated only inside rings.
- **Two preset fields go dark.** `tortuosity` and `branchP` become unread when `runCrack` is deleted (`flakeAreaMm2` becomes read, having never been). That is a real loss and should be stated in the commit message; mapping `branchP` onto Marthelot self-replication — a completed ring seeding a daughter alongside itself — is the natural home for it, and is unmeasured.
- **Step 3 does not move piece size.** It is a correctness fix and it un-vacuums a test; it was measured to do nothing for sheets, and the tile layer that was supposed to exploit it is refuted.
- **Coarsening the shell is not an option.** N=60 still gives 1–2 plate pieces and breaks two `shell.test.ts` geometry assertions (local-Z p50 < 3.5, max < 8).

**One piece of housekeeping, unrelated:** `src/sim3d/__headSim.ts` is still tracked at HEAD — a 1138-line verbatim duplicate of `shellSim.ts` that a previous session created as a scratch snapshot. Nothing imports it. `git rm` it in the same commit; it is excluded from the vitest glob, so it is invisible dead weight that will silently rot out of sync with the file you are about to rewrite.
---

# §1a. The real baseline, measured three ways

Everything above this line is the sixteen-agent design pass, kept verbatim.
Everything below was measured afterwards by `src/sim3d/releaseProbe.ts`, which
is now the only implementation of this metric in the repository.

**Does the §1 table reproduce? Yes — exactly, at `bd6965a`, and not at HEAD.**
Every cell of §1 reproduces to the digit at the commit it names. It does not
describe HEAD, because `d4f74fc` ("reapply crack front widening") landed after
it: `b370880` reverted the *ring*, not the *front widening*. That is expected,
not a breakage.

## The instrument

`settle()` → 240 idle steps → `rebaseline()` → opposed caliper contacts ramped
over 20 steps, 150 plates, `BUTTER_PLASTIC + FLOATING_CORE + HARD_WAX`, stepped
at `PHYSICS_DT`. Four layout seeds by four depths, always. `release` is the
largest group of plates turning `SHARD_FALLING` on ONE step and adjacent in the
bond graph; `surviving` is the old metric — largest non-main component still
attached — kept only so the two can be seen to differ.

## Three trees, seed 4242

| cell | `bd6965a` (plan's) | `85492bb` (pre-ring HEAD) | ring + compound + arris |
|---|---|---|---|
| 4mm/2s | 1 / 108 mm² / 43 open | 1 / 108 / 75 | 0 / 0 / 101 |
| 6mm/2s | 1 / 79 / 57 | 2 / 79 / 129 | 5 / 433 / 149 |
| 8mm/2s | 1 / 108 / 80 | 2 / 207 / 155 | 5 / 433 / 153 |
| 12mm/4s | 3 / 262 / 203 | 3 / 255 / 246 | 6 / 445 / 158 |

`release` across all four seeds:

```
              4mm         6mm          8mm          12mm/4s
bd6965a     1,2,1,2     1,2,3,1      1,2,1,1       3,22,25,2
85492bb     1,1,1,1     2,1,2,2      2,2,2,2       3,2,19,3
ring        0,1,2,1     5,5,6,1      5,9,20,6      6,21,16,7
```

Two things fall out of the middle row that matter to anyone reading §1. The
front widening roughly doubles the open-bond count at every depth and lifts
release from 1 to 2 — it is not nothing — and it does not change the shape of
the problem, which is chips. And `bd6965a` already had a runaway at 12 mm on
two seeds (22 and 25 plates) that §1 does not mention, because §1 quotes seed
4242 only. **Any single-seed number here is noise.** That is not a slogan: at
8 mm on the ring tree the four seeds read 5, 9, 20, 6.

## The timestep column

The resting shape of this solver is a function of the timestep, so this is not
a free choice. Seed 4242, 8 mm, 2 s, same wall-clock duration:

| tree | 1/120 (shipping) | 1/60 (older tests) |
|---|---|---|
| `bd6965a` | 1 plate / 108 mm² / 80 open | 0 / 0 / 39 |
| `85492bb` | 2 / 207 / 155 | 2 / 207 / 142 |
| ring | 5 / 433 / 153 | 6 / 468 / 128 |

At `bd6965a` the difference is the whole result: at 1/60 that cell releases
**nothing at all**. So none of the divergence from §1 is attributable to the
timestep — §1 was taken at the shipping step and reproduces there — but any
test in this repo still running at 1/60 (`shellSim.test.ts`'s `press` helper,
and everything built on it) is exercising a measurably different body.

## What the gates on this are

`src/sim3d/releaseProbe.test.ts` gates the INSTRUMENT, not the shell: that
`release` and `surviving` actually diverge, that every counted group is
connected in the bond graph, that a cell is deterministic across two runs, and
that `baseline()` is sixteen cells. Those four are the failure modes this
measurement has actually suffered in this project.
