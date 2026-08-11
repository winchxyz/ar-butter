/**
 * Pointer fallback.
 *
 * Not an afterthought: without it the toy is unplayable on a machine with no
 * webcam, unusable by anyone who can't or won't hold their hands up, and
 * impossible to debug when tracking misbehaves. It produces exactly the same
 * InputFrame the camera path does, so nothing downstream knows the difference.
 *
 *   move        — glide over the surface
 *   hold left   — press in
 *   hold shift  — grab and pull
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
    })
    window.addEventListener('keydown', this.onKey)
    window.addEventListener('keyup', this.onKey)
  }

  private onKey = (e: KeyboardEvent): void => {
    this.grabbing = e.shiftKey
  }

  private onMove = (e: PointerEvent): void => {
    const rect = this.element.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) return
    // Same convention as the camera path: y up, x scaled by aspect.
    this.x = ((e.clientX - rect.left) / rect.width - 0.5) * 2 * this.aspect
    this.y = -(((e.clientY - rect.top) / rect.height - 0.5) * 2)
    this.inside = true
  }

  private onDown = (e: PointerEvent): void => {
    if (e.button === 0) this.pressing = true
    this.grabbing = e.shiftKey
  }

  private onUp = (): void => {
    this.pressing = false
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
