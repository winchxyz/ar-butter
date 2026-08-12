# RESEARCH-06 — what the reference material actually does

Taken by the curator, after three dispatched chats failed to produce it. Every
number below came out of one clip; the method is named so it can be repeated or
refuted.

**Read the limits section before quoting anything here.** This is one clip, one
performer, one product, one light.

## The recording

| | |
|---|---|
| file | `Video Project 14.mp4` (supplied by the owner, from the trend) |
| container | 1920 × 1080, 30 fps, 5.1 s, **153 frames** |
| real content | **1174 × 1080 at x = 372** — the rest is pillarbox, found with `cropdetect` |
| caption burned in | "hard wax" |
| product | a moulded stick with "SALTED BUTTER 4 OZ NET WT 113g" printed in blue |

**Sampling.** Every 4th frame — 38 of 153 — read as one contact sheet, plus
full-resolution crops at frames 8, 60 and 140 for colour. Colour figures are
averages of a whole patch reduced to 1 × 1, not single pixels.

---

## Timeline

Frame numbers are the container's; times are frame ÷ 30.

| frames | t | what is visible |
|---|---|---|
| 0–16 | 0.00–0.53 | Intact stick held **across two hands**: thumbs on top, fingers beneath. Print crisp. Surface pale. |
| 20–36 | 0.67–1.20 | Thumbs press down into the middle. **First dark crack seam** opens under the print. Pale flakes appear at the lower edge. |
| 40–56 | 1.33–1.87 | A clear **V-fold** across the middle. The coat has split along the top and **yellow shows through the split**. |
| 60–76 | 2.00–2.53 | Deep fold. Coat panels stand off the surface as distinct plates. Yellow bulges out of the crease. |
| 80–96 | 2.67–3.20 | Form is **amorphous**. Large white sheets stand proud of the yellow mass, still attached. |
| 100–116 | 3.33–3.87 | Squeezed through the fingers; lobes bulge between them; wax shards protrude at angles. |
| 120–136 | 4.00–4.53 | Fully kneaded blob. One hand **pulls a strand downward** — the material draws out rather than snapping. |
| 140–152 | 4.67–5.07 | Kneading continues. White wax **embedded in** the yellow mass. |

**After ≈1.3 s the object never moves back toward a stick in any sampled frame.**

---

## Q1 — is the material plastic or elastic? **Plastic. This is the finding.**

Across all 38 sampled frames there is **not one recovery event**. Every
deformation persists: the V-fold at 1.3 s is still a fold at 2.5 s, the
amorphous mass at 3.2 s never re-rounds, and the strand pulled at 4.3 s draws
out instead of springing back.

The shipped model is the opposite by construction. `REAL_BUTTER` carries
`recovery90s = 4.0`, and `solveShapeMatch` pulls every component toward its
**rest shape** — the stick it was born as. Our object cannot be kneaded, because
something in it is always steering back to a stick.

**This is a statement about the model, not a parameter.** Lowering
`recovery90s` does not help while the shape matcher holds the rest pose; that is
what makes this `HANDOFF.md` habit 8 rather than a tuning task.

## Q2 — which verb is primary? **A two-handed fold, and it is not any verb we have.**

The grip through the whole clip is **thumbs on top, fingers beneath, both
hands**, and the action is to fold the body across itself. Late on it becomes
one-handed strand-pulling.

What the toy implements instead: a fingertip press, a two-finger caliper
(opened around the object, then closed), a fist grab, a two-palm roll, and a
two-fist tear. **None of them is the fold.** The whole of yesterday's caliper
work — chord clearance, jaws, straddle tolerance — is aimed at a verb the
reference barely uses.

And the owner's second complaint, *"if you tear it, you cannot squash the pieces
back together"*, is **the same verb**, not a separate feature.

## Q3 — where does the wax go? **It stays on the object.**

Some flakes fall at 0.7–1.9 s, visible at the lower edge. But large sheets stay
attached through the entire clip, and at frame 140 white wax is plainly
**embedded in** the kneaded mass — measured as a patch of (232, 225, 153)
sitting on yellow body at (234, 233, 132).

The toy does the opposite: a released plate becomes a Rapier body and falls to a
tray. `RING-PLAN` §6 recorded "severed-but-stuck wax" as a known non-fix. The
reference says **stuck is the normal case**, and the tray is the exception.

## Q4 — how long does the coat last? **The question was wrong.**

Coat *integrity* is gone fast: first crack at ≈0.8 s, the coat substantially
open by ≈1.6 s. But the wax is never *gone* — it is carried, kneaded and
embedded for the remaining 3.5 s.

So "how many plates are still on the object at sixty seconds" measures something
the reference does not do either way. `wax-economy` moved that figure from 2.0
to 39.8 plates and I called it a win; against this clip, **the right quantity is
not how many plates remain attached but whether wax leaves the object at all.**
In the reference it mostly does not.

I do not think that work was wasted — it removed wax being harvested by tracker
jitter, which was a real defect worth 59 of 78.5 plates. But its target was
chosen against a question this clip does not ask.

## Colour, measured

All patches averaged, same clip. The scene is lit pink/purple; a finger reads
(166, 105, 107) at frame 8 and (188, 124, 119) at frame 140, so **treat these as
within-frame comparisons only**, never as absolute targets.

| what | frame | RGB | b/r |
|---|---|---|---|
| intact coat, top band | 8 | (223, 218, 172) | **0.771** |
| intact coat, right end | 8 | (226, 208, 185) | 0.819 |
| body in a fresh break | 60 | (204, 194, 118) | **0.578** |
| kneaded body | 140 | (234, 233, 132) | **0.564** |
| wax embedded in the mass | 140 | (232, 225, 153) | 0.659 |

Two things follow.

**The intact coat is PALE, not yellow.** b/r 0.77 against the body's 0.56. The
outside of an untouched stick is nearly cream. This independently confirms what
`big-butter` measured from the other side — the player looking at an intact
object is looking at wax, not butter.

**Our butter may now be too saturated.** After `big-butter`'s fix ours reads
b/r **0.386**; the reference's kneaded body reads **0.564**. Ours is the more
orange of the two. Different white balance forbids reading that as a target, but
the within-frame ratio does not: in the reference, body ÷ coat is
0.564 / 0.771 = **0.73**. That ratio is the thing to match.

---

## What is **not** in this recording

1. **No unloaded recovery.** The hands never leave the object, so the clip
   cannot say whether it would rebound if released. Q1's answer rests on
   deformations persisting *while handled*, which is weaker than a release test.
2. **Speed is unverified.** The clip may have been sped up by its author. Hand
   motion across 4-frame steps looks continuous and plausible, but nothing here
   proves real time, so **every duration above is provisional**.
3. **One clip, one performer, one product, one light.** No claim here
   generalises to a second toy or a daylight room.
4. **Colour is within-frame only** — see the white-balance caveat above.
5. **38 of 153 frames were read as a sheet.** A short event between samples
   would have been missed. Nothing here needed sub-130 ms resolution, but a
   recovery event might have.
6. **No audio analysed.**
7. **No before/after of a second object**, so nothing about variation between
   sticks.

## What the current model cannot produce, and why

Not a plan — a list of the places where the code and this clip are
incompatible.

- **`solveShapeMatch` pulls toward the rest pose.** The reference never returns
  toward its original shape after 1.3 s. While a rest shape exists and is
  steered to, kneading cannot look like this.
- **`recovery90s = 4.0`** compounds it, but is the smaller half. Setting it to
  infinity leaves the shape matcher.
- **`core.ts:1230` — "Edges only ever die here, so a component can split but
  never merge."** Topology is one-way by construction. The blob at frame 140 is
  material folded onto itself and pressed; our model has no operation that can
  form it, and the owner's "pieces cannot be squashed together" is exactly this
  line.
- **The lattice is 17 × 5 × 5.** Five nodes across 37 mm is ≈9 mm of pitch,
  while the folds visible from frame 100 on have radii of roughly 5–10 mm. The
  reference's characteristic feature is at or below our resolution.
- **Detachment spawns a Rapier body on a tray.** The reference carries its wax
  in the mass; our shell has no state for "attached to a body that is being
  folded".

**Which of these is the cheapest to change is not answered here, and should not
be guessed from this document.** What it does establish is that the target
material is plastic, folds, keeps its wax, and has no rest shape — and that four
separate mechanisms in the current core assume the opposite.
