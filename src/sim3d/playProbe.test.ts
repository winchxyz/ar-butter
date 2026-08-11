import { describe, expect, it } from 'vitest'
import {
  LIVE_HAND,
  PLAY_SEEDS,
  platesAttachedAfter,
  platesAttachedBySeed,
  platesLostToJitterAlone,
  platesPickedWhileHeld,
  platesPickedAfterAMinute,
  platesPickedByDeliberateStroke,
} from './playProbe'
import { probe } from './releaseProbe'

/**
 * The coating has to outlast ten seconds of play.
 *
 * WHAT WAS MEASURED, AND WHY IT IS NOT WHAT WAS REPORTED. Two real sessions
 * (`docs/CAMERA-01.md`, 5827 frames decoded) put 84 of 90 plates on the floor
 * inside ten seconds and then froze every shell counter for the next 44. That
 * was carried into this work beside a bench figure of "3 plates" — but 3 was
 * `releaseProbe`'s LARGEST SINGLE-STEP RELEASE and 84 was a TOTAL, so the
 * headline 3-versus-84 compared two different quantities. Measured on the same
 * quantity, the old bench sheds 14-30 of 150 in a 2 s squeeze, and the live rig
 * here sheds 78.5 of 90 in ten seconds and 88.0 in sixty. The gap is real and
 * it is between two DRIVE LOOPS, not between two shells — the same code under a
 * static bench squeeze and under a hand.
 *
 * An explicit timeout for the reason `releaseProbe.test.ts` carries one: each
 * gate below drives the solver for a minute of simulated time on four layouts.
 */
const TIMEOUT = 600_000

describe('the coating survives a minute of play', () => {
  it(
    'leaves more than 40% of the coat on after sixty seconds',
    () => {
      // BEFORE, on the shipping tree through the same rig: 2.0 plates of 90
      // left after sixty seconds — 1, 0, 3 and 4 by layout — and 11.5 left
      // after only ten. The coat was spent inside the first ten seconds and the
      // remaining fifty changed nothing, which is exactly the frozen counters
      // CAMERA-01 read off the HUD for 44 s of one recording and 23 of the
      // other.
      const attached = platesAttachedAfter(60)
      const each = platesAttachedBySeed(60)
      expect(attached).toBeGreaterThan(0.4 * 90) // measured 45.8 of 90
      // The spread matters as much as the mean here, so it is asserted rather
      // than admired: one layout must not carry the gate on its own.
      expect(Math.min(...each)).toBeGreaterThan(30) // measured 47, 46, 42, 48
    },
    TIMEOUT,
  )

  it(
    'picks nothing at all while the tracker shakes in place',
    () => {
      // THE mechanism behind the ten-second coat. `main.ts:770` divides the
      // change in contact position by ONE 120 Hz step while MediaPipe delivers
      // landmarks at 10 Hz, so a fingertip that is merely shaking hands the pick
      // path 0.72 m/s twelve times a second, and `disturb` used to take every
      // cracked plate within `radius * 1.6` = 17.6 mm each time. Before: a
      // thirty-second hold after one squeeze picked 37 plates on the worst
      // layout. It has to pick none.
      expect(platesPickedWhileHeld(30)).toBe(0)
    },
    TIMEOUT,
  )

  it(
    'reports what the shake still costs through the OTHER path',
    () => {
      // NOT A PASS, AND IT IS HERE SO THAT IT CANNOT BE FORGOTTEN. The shake
      // stops picking, but it does not stop working the object: a 6 mm landmark
      // step is 6 mm of contact DEPTH as much as 6 mm across the coat, so a hand
      // the player thinks is holding still pokes several millimetres deep ten
      // times a second, and the release rule answers. Measured, worst layout,
      // thirty seconds — the excess over the same hold with a steady hand.
      //
      // The fix is not in this file: `handContacts.ts:283` turns finger
      // separation into depth and `main.ts` feeds it, and neither is ours. The
      // bound is deliberately loose — it exists to catch this getting WORSE, not
      // to claim it is solved.
      expect(platesLostToJitterAlone(30)).toBeLessThanOrEqual(6) // measured 2
    },
    TIMEOUT,
  )

  it(
    'still comes away under a deliberate stroke',
    () => {
      // The other side of the same gate, and the main verb of the reference
      // footage: fixing the shake must not cost the gesture. Reported as the
      // WORST of the four layouts, because a stroke that works on three of them
      // is a stroke that does not work.
      expect(platesPickedByDeliberateStroke()).toBeGreaterThan(0) // measured 2, worst layout
    },
    TIMEOUT,
  )

  it(
    'still answers after the full minute',
    () => {
      // The complaint itself. Plates left on the object is only half of it; the
      // other half is whether any of them can still be got at, and CAMERA-01's
      // last 44 seconds are the player squeezing a stick that answers nothing.
      expect(platesPickedAfterAMinute()).toBeGreaterThan(0) // measured 2, worst layout
    },
    TIMEOUT,
  )

  it(
    'has not rolled the ring back — pieces are still big',
    () => {
      // Held here as well as in `ring.test.ts` because everything above trades
      // against it: every lever that makes the coat last makes pieces smaller,
      // and two that measured well on lifetime were dropped for failing this.
      // GAP_TO_FALL at 3.5 mm reads 11,0,0,6; adhesion at 0.55 reads 5,9,4,1.
      for (const seed of PLAY_SEEDS) {
        expect(probe(seed, 8, 2).largestRelease).toBeGreaterThanOrEqual(4) // 5,9,4,6
      }
    },
    TIMEOUT,
  )

  it(
    'reproduces the live collapse when the pick path is put back',
    () => {
      // The rig has to be able to produce the bad number or it cannot be
      // trusted to show the good one. `pickRule: 'sweep'` is the shipped
      // behaviour restored, and against CAMERA-01's 84 of 90 in ten seconds it
      // reads 78.5 of 90 gone in ten seconds and 88.0 in sixty, against the
      // recordings' 84 and 84 — so 11.5 plates left where the live app left 6.
      const before = platesAttachedAfter(10, { ...LIVE_HAND, pickRule: 'sweep' })
      const after = platesAttachedAfter(10)
      expect(before).toBeLessThan(15) // measured 11.5 of 90, live 6 of 90
      expect(after).toBeGreaterThan(3 * before) // measured 62.5, a factor of 5.4
    },
    TIMEOUT,
  )

  it(
    'holds whatever the hand model turns out to be',
    () => {
      // THE GATE THAT KEEPS THIS WORK ALIVE ACROSS THE HAND REWRITE.
      //
      // `handContacts` today can put up to twelve independent spheres on the
      // object; the capsule rig replacing it expects fewer than six. Anything in
      // `shellSim` that was tuned against today's count would be tuned against a
      // world that is ending. Nothing here is: PICK_SPEED is applied to a
      // fingertip's own averaged velocity, PICK_SPACING is a plate width, and
      // MAX_PICK_ANCHORS is a ceiling above both models. This asserts that,
      // rather than asserting that somebody remembered it — one caliper pair up
      // to four, which is two spheres up to eight.
      for (const pairs of [1, 2, 3, 4] as const) {
        const hand = { ...LIVE_HAND, pairs }
        expect(platesPickedWhileHeld(20, hand)).toBe(0)
        expect(platesPickedByDeliberateStroke(hand)).toBeGreaterThan(0)
      }
    },
    TIMEOUT,
  )

  it(
    'squeezes at one spot measure one spot',
    () => {
      // Why LIVE_HAND wanders, asserted where the claim was made: under the
      // SHIPPED pick rule, which is the configuration that has to reproduce
      // CAMERA-01. A caliper pinned to the middle of the stick stops answering
      // because the load never reaches the ends, not because the coat is spent,
      // and it under-reports the collapse badly.
      //
      // Note it does NOT hold under the fixed rule — pinned and roaming read 55
      // and 62.5 plates left, the other way round — which is itself the point.
      // Once a brush stops harvesting, working the whole stick spreads the
      // damage instead of concentrating it, and spread damage sheds less.
      // Over four layouts, never one: on seed 4242 alone the pinned rig sheds
      // more even under `sweep`.
      const sweep = { ...LIVE_HAND, pickRule: 'sweep' } as const
      const pinned = platesAttachedAfter(10, { ...sweep, wanderMm: 0 })
      const roaming = platesAttachedAfter(10, sweep)
      expect(roaming).toBeLessThan(pinned) // measured 11.5 against 34.0
    },
    TIMEOUT,
  )
})
