/**
 * Does the body move itself when nothing is pushing it?
 *
 * `NEXT.md`'s "Known gaps" carried "the momentum-conservation property has no
 * regression test — the comments assert per-stage centroid drift of 0.0000 mm;
 * nothing asserts it" for long enough that the property drifted underneath the
 * claim. This is that test, and taking it found the drift.
 *
 * **The scenario is public API only, and that is not a style preference.** The
 * first version of this file deformed the lattice by writing `core.pos`
 * directly and measured 16.2 mm of drift. `prev` is private, so writing `pos`
 * alone hands every node a velocity of `dp/dt` — the probe was injecting the
 * motion it then reported. Corrected, it squeezes with two grips moving equal
 * and opposite, which is a thing the app itself can do and which sums to zero
 * demand by construction. Same class of trap as `replayCapture` reading the
 * future: an instrument that can do what the app cannot is measuring something
 * else.
 *
 * `FLOATING_CORE` is gravity 0, so every number below is the solver talking to
 * itself.
 */
import { Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { BUTTER_PLASTIC } from '../materials/presets'
import { CoreLattice, FLOATING_CORE, PHYSICS_DT } from './core'
import { DEFAULT_STICK } from './stickGeometry'

interface Drift {
  /** Furthest the centroid got from where it started while gripped, mm. */
  heldMm: number
  /** Where it ended up, `freeSteps` after both grips were released, mm. */
  endMm: number
  /** Per axis at the end, mm — the squeeze is along x. */
  axisMm: [number, number, number]
  components: number
}

/**
 * Squeeze the ends together symmetrically, release, and watch the centroid.
 *
 * Two grips at ±0.75 of the half-length, the reach `__butter.tearTest` uses,
 * closing by equal and opposite amounts. Nothing external acts on the body: no
 * gravity, no contacts, no tray.
 */
function squeezeRelease(squeezeMm: number, freeSteps = 1200): Drift {
  const core = new CoreLattice(DEFAULT_STICK, BUTTER_PLASTIC, FLOATING_CORE)
  for (let i = 0; i < 240; i++) core.step(PHYSICS_DT, [])

  const c = core.centroid(new Vector3())
  const reach = (DEFAULT_STICK.length / 2) * 0.75
  core.addGrip(1, c.x - reach, c.y, c.z, 0.022, 20)
  core.addGrip(2, c.x + reach, c.y, c.z, 0.022, 20)
  const start = core.centroid(new Vector3())

  const HOLD = 240
  let heldMm = 0
  for (let s = 1; s <= HOLD; s++) {
    const d = (squeezeMm / 1000) * (s / HOLD)
    core.moveGrip(1, c.x - reach + d, c.y, c.z)
    core.moveGrip(2, c.x + reach - d, c.y, c.z)
    core.beginFrame()
    core.step(PHYSICS_DT, [])
    heldMm = Math.max(heldMm, core.centroid(new Vector3()).distanceTo(start) * 1000)
  }
  core.releaseGrip(1)
  core.releaseGrip(2)

  for (let s = 0; s < freeSteps; s++) {
    core.beginFrame()
    core.step(PHYSICS_DT, [])
  }
  const end = core.centroid(new Vector3())
  return {
    heldMm,
    endMm: end.distanceTo(start) * 1000,
    axisMm: [(end.x - start.x) * 1000, (end.y - start.y) * 1000, (end.z - start.z) * 1000],
    components: core.componentCount,
  }
}

describe('the body does not move itself', () => {
  it('does not drift when nothing has deformed it', () => {
    // The grips are added, held for two seconds and released without ever being
    // moved, so this is the control that makes every number below attributable
    // to the deformation rather than to the grip bookkeeping.
    //
    // Bounded at a picometre rather than asserted as exactly zero, and the
    // difference is a lesson rather than pedantry: the probe that took these
    // numbers printed `0.0000` and the raw value is **1.24e-14 mm**. It was
    // `toFixed(4)` that was exact, not the solver. A gate written from that
    // printout would have failed on arithmetic noise and sent its reader into
    // the solver looking for a bug in the last bits of a double.
    const flat = squeezeRelease(0)
    expect(flat.endMm).toBeLessThan(1e-9)
    expect(flat.heldMm).toBeLessThan(1e-9)
    expect(flat.components).toBe(1)
  })

  it('holds the centroid to a fraction of a millimetre at ordinary depths', () => {
    // A symmetric squeeze is zero net demand, so the body should stay put while
    // it is squashed. Measured: 0.05 mm held / 0.08 mm settled at 2 mm, and
    // 0.18 / 0.38 at 6 mm. Bounded well above those so this is a regression
    // gate rather than a transcript of one run.
    const two = squeezeRelease(2)
    expect(two.heldMm).toBeLessThan(0.2)
    expect(two.endMm).toBeLessThan(0.3)

    const six = squeezeRelease(6)
    expect(six.heldMm).toBeLessThan(0.5)
    expect(six.endMm).toBeLessThan(1)
  })

  it('DEFECT: a deep squeeze walks the body away after the hands let go', () => {
    // Gated as a defect with its measured size, the way `depthPin.test.ts` gates
    // the drift along the view axis, so it cannot quietly get worse and a fix
    // has a baseline to beat.
    //
    // 12 mm is not an extreme: `handContacts.ts:283` caps imposed depth there
    // and `playProbe`'s `LIVE_HAND` squeezes exactly that, so this is what an
    // ordinary caliper close does. Measured, ten seconds after release:
    //
    //   squeeze | held  | settled
    //     0 mm  | 0.000 |  0.000
    //     2 mm  | 0.050 |  0.077
    //     6 mm  | 0.182 |  0.385
    //    12 mm  | 0.252 | 12.498   <- here
    //
    // The shape of it is the useful part. While the hands are ON it the body is
    // steady to a quarter of a millimetre; the walk happens AFTER release, slowly
    // at first and then in bursts, and it is +9.7 mm in y and +7.9 mm in z with
    // x — the squeeze axis — staying inside half a millimetre. So the body
    // accelerates along the axes it BULGED in, not the one it was pressed along,
    // and it never tears: one component throughout.
    //
    // Related but NOT the same as `NEXT.md`'s "no z containment", which measured
    // +79.98 mm along the view axis and attributed it to contact — the friction
    // and lift blocks writing `pos` and `prev` separately, and to bones flattened
    // onto the object's mid-depth plane. There are NO contacts here at all, only
    // grips, so this is a third contributor rather than a rediscovery of those
    // two, and it is evidence against contact flattening being the whole story.
    const deep = squeezeRelease(12)
    expect(deep.components).toBe(1)
    expect(deep.heldMm).toBeLessThan(0.5)

    // The defect, bounded. Tighten this when it is fixed; do not delete it.
    expect(deep.endMm).toBeGreaterThan(5)
    expect(deep.endMm).toBeLessThan(20)
    expect(Math.abs(deep.axisMm[0])).toBeLessThan(2)
    expect(Math.hypot(deep.axisMm[1], deep.axisMm[2])).toBeGreaterThan(5)
  })
})
