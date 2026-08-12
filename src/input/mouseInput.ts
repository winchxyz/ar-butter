/**
 * Pointer fallback. NOT WIRED, and it documented the controls BACKWARDS.
 *
 * Read the second sentence before the first. `main.ts` owns the pointer path
 * and always has — `main.ts:216`, `left = grab and move, right or shift =
 * press into it` — and nothing imports this file. What it carried until now was
 * the opposite binding, in the header AND in `onDown`, which made it a trap
 * rather than merely dead: a reader learning the mouse controls from the module
 * named after them learned them inverted, and anyone wiring it up would have
 * shipped the inversion. `README.md`'s table has been right the whole time.
 *
 * Corrected to match what ships:
 *
 *   move                     — glide over the surface
 *   hold left                — grab and move the stick
 *   hold right, or shift     — press into the surface
 *
 * Kept rather than deleted because the argument in its favour still holds:
 * without a pointer path the toy is unplayable on a machine with no webcam,
 * unusable by anyone who can't or won't hold their hands up, and hard to debug
 * when tracking misbehaves. It produces exactly the same `InputFrame` the
 * camera path does, so nothing downstream knows the difference.
 *
 * Two things to know before wiring it up. It attaches its OWN listeners in the
 * constructor, so it would double up with the ones `main.ts` already installs
 * on the canvas; and vitest here runs with no DOM, so none of this can be
 * covered by a test — the binding above is checked by reading `main.ts`, which
 * is exactly how it came to be wrong.
 */
import type { Fingertip, InputFrame } from '../core/types'

const PRESS_RISE = 6.0
const PRESS_FALL = 9.0
const RADIUS_MIN = 0.05
const RADIUS_MAX = 0.095

export class MouseInput {
  private x = 0
  private y = 0
  private prevX = 0
  private prevY = 0
  private vx = 0
  private vy = 0
  private pressing = false
  private grabbing = false
  private press = 0
  private inside = false

  aspect = 1

  constructor(private readonly element: HTMLElement) {
    element.addEventListener('pointermove', this.onMove)
    element.addEventListener('pointerdown', this.onDown)
    window.addEventListener('pointerup', this.onUp)
    element.addEventListener('pointerenter', () => (this.inside = true))
    element.addEventListener('pointerleave', () => {
      this.inside = false
      this.pressing = false
      this.grabbing = false
    })
  }

  // No keydown/keyup listener, deliberately: shift is read AT CLICK TIME, which
  // is what `main.ts` does. Tracking it as its own state is what let the two
  // paths disagree — this file used to set `grabbing = e.shiftKey` on every key
  // event, so merely holding shift grabbed the object without a click.

  private onMove = (e: PointerEvent): void => {
    const rect = this.element.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) return
    // Same convention as the camera path: y up, x scaled by aspect.
    this.x = ((e.clientX - rect.left) / rect.width - 0.5) * 2 * this.aspect
    this.y = -(((e.clientY - rect.top) / rect.height - 0.5) * 2)
    this.inside = true
  }

  private onDown = (e: PointerEvent): void => {
    // The same split as `main.ts:216`, and it used to be the other way round.
    if (e.button === 0 && !e.shiftKey) this.grabbing = true
    else this.pressing = true
  }

  private onUp = (): void => {
    this.pressing = false
    this.grabbing = false
  }

  sample(dt: number): InputFrame {
    const rate = this.pressing ? PRESS_RISE : PRESS_FALL
    const target = this.pressing ? 1 : 0
    this.press += (target - this.press) * Math.min(1, rate * dt)

    if (dt > 0) {
      this.vx = (this.x - this.prevX) / dt
      this.vy = (this.y - this.prevY) / dt
    }
    this.prevX = this.x
    this.prevY = this.y

    if (!this.inside) {
      return { hands: [], fingertips: [], tracking: false, source: 'mouse' }
    }

    const tip: Fingertip = {
      x: this.x,
      y: this.y,
      vx: this.vx,
      vy: this.vy,
      press: this.press,
      radius: RADIUS_MIN + (RADIUS_MAX - RADIUS_MIN) * this.press,
      handIndex: 0,
      fingerIndex: 1,
    }

    return {
      hands: [
        {
          index: 0,
          handedness: 'Right',
          points: new Float32Array(0),
          // No metric landmarks from a pointer; two-hand rotation is
          // unavailable in this mode, which the mapper handles by bailing out.
          world: new Float32Array(0),
          fingertips: [tip],
          pinch: this.grabbing ? 1 : 0,
          grabbing: this.grabbing,
          // A pointer has no pose, so it is never a fist and its openness is
          // reported as a relaxed hand: nothing in the mouse path reads either.
          fist: false,
          openness: 1.6,
          press: this.press,
          confidence: 1,
          jump: 0,
          sinceUpdateMs: 0,
        },
      ],
      fingertips: [tip],
      tracking: true,
      source: 'mouse',
    }
  }
}
