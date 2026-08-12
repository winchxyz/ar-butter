import { describe, expect, it } from 'vitest'
import { HandInputModel } from './handModel'
import { OneEuroFilter } from './oneEuro'
import { makeHand, type SyntheticHand } from './testing'

const DT = 1 / 30

/** Feed the model `frames` identical detections and return the final sample. */
function feed(model: HandInputModel, hand: SyntheticHand, frames: number, startMs = 1000) {
  let now = startMs
  for (let i = 0; i < frames; i++) {
    now += DT * 1000
    model.update([makeHand(hand)], now)
  }
  return { frame: model.sample(now), now }
}

describe('OneEuroFilter', () => {
  it('converges to a constant input', () => {
    const f = new OneEuroFilter()
    let v = 0
    for (let i = 0; i < 120; i++) v = f.filter(0.42, DT)
    expect(v).toBeCloseTo(0.42, 4)
  })

  it('suppresses jitter around a stationary value', () => {
    const filtered = new OneEuroFilter()
    const noise = [0.02, -0.03, 0.015, -0.025, 0.03, -0.01, 0.02, -0.02]
    let rawSpread = 0
    let outSpread = 0

    // Settle first so we measure steady-state rejection, not the initial ramp.
    for (let i = 0; i < 60; i++) filtered.filter(0.5, DT)

    for (let i = 0; i < 80; i++) {
      const n = noise[i % noise.length]!
      const out = filtered.filter(0.5 + n, DT)
      rawSpread += Math.abs(n)
      outSpread += Math.abs(out - 0.5)
    }
    // Jitter this fast should be cut to a small fraction of its input amplitude.
    expect(outSpread).toBeLessThan(rawSpread * 0.5)
  })

  it('lags less during fast motion than slow motion (the point of One Euro)', () => {
    const lagFor = (speed: number) => {
      const f = new OneEuroFilter()
      let x = 0
      let out = 0
      for (let i = 0; i < 60; i++) {
        x += speed * DT
        out = f.filter(x, DT)
      }
      // Normalise by distance travelled so the two speeds are comparable.
      return (x - out) / (speed * DT)
    }
    // Lag measured in frames should shrink as the signal speeds up.
    expect(lagFor(4.0)).toBeLessThan(lagFor(0.25))
  })
})

describe('HandInputModel depth', () => {
  const base: SyntheticHand = { cx: 0.5, cy: 0.5, scale: 0.15, pinchRatio: 0.9 }

  it('reads no press when the hand holds its resting distance', () => {
    const model = new HandInputModel()
    const { frame } = feed(model, base, 40)
    expect(frame.hands).toHaveLength(1)
    expect(frame.hands[0]!.press).toBeLessThan(0.05)
  })

  it('reads full press when the hand moves toward the camera', () => {
    const model = new HandInputModel()
    let now = 1000
    for (let i = 0; i < 30; i++) {
      now += DT * 1000
      model.update([makeHand(base)], now)
    }
    // 35% larger on screen is the configured full-press distance.
    const closer = { ...base, scale: base.scale * 1.35 }
    for (let i = 0; i < 30; i++) {
      now += DT * 1000
      model.update([makeHand(closer)], now)
    }
    expect(model.sample(now).hands[0]!.press).toBeGreaterThan(0.8)
  })

  it('ignores landmark z entirely when computing press', () => {
    // `handContacts.ts` promises in its own docblock that press is apparent hand
    // closure and "never a z coordinate". The model used to add
    // `-z / restScale` at gain 0.5, so up to HALF the press came from the axis
    // MediaPipe is worst at — supervised on synthetic data, relative to the
    // wrist, and described by Google as 2.5D. Under a still hand it jumped
    // around, which is what "I cannot press properly" felt like.
    const model = new HandInputModel()
    let now = 1000
    for (let i = 0; i < 40; i++) {
      now += DT * 1000
      model.update([makeHand(base)], now)
    }
    const flat = model.sample(now).hands[0]!.fingertips[1]!.press

    // Same hand, same apparent size, index finger jabbed hard at the camera.
    for (let i = 0; i < 40; i++) {
      now += DT * 1000
      model.update([makeHand({ ...base, indexZ: -0.09 })], now)
    }
    const jabbed = model.sample(now).hands[0]!.fingertips[1]!.press

    expect(Math.abs(jabbed - flat)).toBeLessThan(0.02)
  })

  it('does not drop a grab when the pinch flickers for a single frame', () => {
    // Amplitude hysteresis alone still loses the object when one inference puts
    // a landmark across the band. At 30 Hz that is a single frame — invisible to
    // the player, who only sees the butter fall out of their hand.
    const model = new HandInputModel()
    let now = 1000
    const closed = { ...base, pinchRatio: 0.15 }
    for (let i = 0; i < 40; i++) {
      now += DT * 1000
      model.update([makeHand(closed)], now)
    }
    expect(model.sample(now).hands[0]!.grabbing).toBe(true)

    // One bad frame, wide open, then straight back.
    now += DT * 1000
    model.update([makeHand({ ...base, pinchRatio: 1.4 })], now)
    expect(model.sample(now).hands[0]!.grabbing).toBe(true)

    // A deliberate release still works.
    for (let i = 0; i < 30; i++) {
      now += DT * 1000
      model.update([makeHand({ ...base, pinchRatio: 1.4 })], now)
    }
    expect(model.sample(now).hands[0]!.grabbing).toBe(false)
  })

  it('does not let a sustained press quietly redefine the resting distance', () => {
    const model = new HandInputModel()
    let now = 1000
    for (let i = 0; i < 30; i++) {
      now += DT * 1000
      model.update([makeHand(base)], now)
    }
    const closer = { ...base, scale: base.scale * 1.35 }
    // Hold the press for four seconds. If rest-distance adaptation ran at full
    // rate while pressing, press would decay back toward zero and the butter
    // would spring out from under a finger that never moved.
    for (let i = 0; i < 120; i++) {
      now += DT * 1000
      model.update([makeHand(closer)], now)
    }
    expect(model.sample(now).hands[0]!.press).toBeGreaterThan(0.6)
  })
})

describe('HandInputModel pinch and grab', () => {
  const open: SyntheticHand = { cx: 0.5, cy: 0.5, scale: 0.15, pinchRatio: 0.9 }

  it('latches a grab only past the upper threshold', () => {
    const model = new HandInputModel()
    const { frame } = feed(model, { ...open, pinchRatio: 0.30 }, 40)
    expect(frame.hands[0]!.grabbing).toBe(true)
  })

  it('holds the grab through the hysteresis band', () => {
    const model = new HandInputModel()
    let now = 1000
    for (let i = 0; i < 40; i++) {
      now += DT * 1000
      model.update([makeHand({ ...open, pinchRatio: 0.30 })], now)
    }
    expect(model.sample(now).hands[0]!.grabbing).toBe(true)

    // Drift back into the band between release and grab thresholds. A bare
    // threshold would chatter here; hysteresis must keep holding.
    for (let i = 0; i < 40; i++) {
      now += DT * 1000
      model.update([makeHand({ ...open, pinchRatio: 0.38 })], now)
    }
    expect(model.sample(now).hands[0]!.grabbing).toBe(true)
  })

  it('releases once clearly open', () => {
    const model = new HandInputModel()
    let now = 1000
    for (let i = 0; i < 40; i++) {
      now += DT * 1000
      model.update([makeHand({ ...open, pinchRatio: 0.30 })], now)
    }
    for (let i = 0; i < 40; i++) {
      now += DT * 1000
      model.update([makeHand({ ...open, pinchRatio: 0.85 })], now)
    }
    expect(model.sample(now).hands[0]!.grabbing).toBe(false)
  })
})

describe('HandInputModel tracking loss', () => {
  const hand: SyntheticHand = { cx: 0.5, cy: 0.5, scale: 0.15, pinchRatio: 0.9 }

  it('fades confidence out rather than dropping the hand instantly', () => {
    const model = new HandInputModel()
    const { now } = feed(model, hand, 40)

    // Expressed in the constant rather than in the numbers it happened to have.
    // This test read 110 ms and 400 ms against a 220 ms fade, so raising the
    // fade to cover the tracker's own p90 interval failed it — on the value,
    // not on the behaviour.
    const fade = model.lostFadeMs
    expect(model.sample(now).hands[0]!.confidence).toBeCloseTo(1, 2)
    const mid = model.sample(now + fade * 0.5)
    expect(mid.hands[0]!.confidence).toBeGreaterThan(0.4)
    expect(mid.hands[0]!.confidence).toBeLessThan(0.6)
    expect(model.sample(now + fade + 10).hands).toHaveLength(0)
    // And the value is a measurement, so it gets a ratchet: it has to outlast
    // the p90 interval between detections that `docs/CAMERA-01.md` measured on
    // the live tracker, 259-486 ms, or an ordinary stall blanks the hand and
    // every marker with it. The sweep is beside `lostFadeMs`.
    expect(fade).toBeGreaterThanOrEqual(486)
  })

  it('keeps left and right hands in stable, separate slots', () => {
    const model = new HandInputModel()
    let now = 1000
    for (let i = 0; i < 30; i++) {
      now += DT * 1000
      model.update(
        [
          makeHand({ ...hand, cx: 0.3, handedness: 'Left' }),
          makeHand({ ...hand, cx: 0.7, handedness: 'Right' }),
        ],
        now,
      )
    }
    const frame = model.sample(now)
    expect(frame.hands).toHaveLength(2)
    const left = frame.hands.find((h) => h.handedness === 'Left')!
    const right = frame.hands.find((h) => h.handedness === 'Right')!
    // Image x is mirrored into world space, so the hand at image x=0.3 must end
    // up on the +x side of the world. Getting this backwards is the classic
    // hand-tracking bug and it is invisible until someone uses two hands.
    expect(left.fingertips[1]!.x).toBeGreaterThan(0)
    expect(right.fingertips[1]!.x).toBeLessThan(0)
  })
})

describe('HandInputModel world mapping', () => {
  it('maps the camera frame onto the full stage, mirrored', () => {
    const model = new HandInputModel()
    model.aspect = 16 / 9
    const { frame } = feed(model, { cx: 0.5, cy: 0.5, scale: 0.15, pinchRatio: 0.9 }, 40)
    const tip = frame.hands[0]!.fingertips[1]!
    // A hand centred in frame lands near the centre of the stage.
    expect(Math.abs(tip.x)).toBeLessThan(0.3)
    expect(Math.abs(tip.y)).toBeLessThan(0.6)
  })

  it('grows the fingertip collider as press increases', () => {
    const model = new HandInputModel()
    const base: SyntheticHand = { cx: 0.5, cy: 0.5, scale: 0.15, pinchRatio: 0.9 }
    const rest = feed(model, base, 40).frame.hands[0]!.fingertips[1]!.radius

    const model2 = new HandInputModel()
    let now = 1000
    for (let i = 0; i < 30; i++) {
      now += DT * 1000
      model2.update([makeHand(base)], now)
    }
    for (let i = 0; i < 30; i++) {
      now += DT * 1000
      model2.update([makeHand({ ...base, scale: base.scale * 1.35 })], now)
    }
    expect(model2.sample(now).hands[0]!.fingertips[1]!.radius).toBeGreaterThan(rest)
  })
})
