/**
 * The camera preview and the skeleton drawn on it.
 *
 * This exists because of one report: "I tried squeezing the butter through the
 * camera and it looks bad. I cannot tell how to interact." Without a preview,
 * every failure mode looks identical — a hand out of frame, a hand too dark to
 * detect, a hand tracked perfectly but aimed where the object is not — and all
 * of them read as "the toy is broken". You cannot aim at something you cannot
 * see yourself aiming at.
 *
 * MIRRORED, both the video and the drawing, via one CSS transform on the panel.
 * An un-mirrored preview of your own hand is disorienting: you move left, the
 * hand on screen goes right, and every correction you make is backwards.
 */
import type { HandState } from '../core/types'
import { HAND_CONNECTIONS, LM } from './landmarks'

/** Colours by state, so the drawing answers "what is it about to do?". */
const COLOUR = {
  bone: 'rgba(255, 246, 232, 0.5)',
  joint: 'rgba(255, 246, 232, 0.72)',
  /** A fingertip that can press. */
  tip: '#ffd88a',
  /** Pressing right now. */
  pressing: '#ff9d4d',
  /** Thumb and index close enough that a grab is armed. */
  pinching: '#7ee0a0',
  /** Holding the object. */
  grabbing: '#4ad07a',
} as const

const TIPS = [LM.THUMB_TIP, LM.INDEX_TIP, LM.MIDDLE_TIP, LM.RING_TIP, LM.PINKY_TIP] as const

export class HandOverlay {
  private readonly ctx: CanvasRenderingContext2D | null

  constructor(
    private readonly panel: HTMLElement,
    private readonly video: HTMLVideoElement,
    private readonly canvas: HTMLCanvasElement,
    private readonly hint: HTMLElement,
  ) {
    this.ctx = canvas.getContext('2d')
  }

  /** Show the panel, playing whatever stream the tracker is already using. */
  attach(source: HTMLVideoElement): void {
    const stream = source.srcObject
    if (stream) this.video.srcObject = stream
    this.panel.hidden = false
    // Autoplay refusal is not fatal: the skeleton still draws over black, which
    // is enough to tell whether tracking is alive.
    void this.video.play().catch(() => {})
  }

  detach(): void {
    this.panel.hidden = true
    this.video.srcObject = null
  }

  /**
   * Draw this frame's hands.
   *
   * `aspect` is required because stage space is `(1 - 2*nx) * aspect` — already
   * mirrored relative to the image — so recovering image coordinates means
   * undoing exactly that, and getting it wrong puts the skeleton on the opposite
   * hand.
   */
  draw(hands: readonly HandState[], tracking: boolean, aspect: number): void {
    const ctx = this.ctx
    if (!ctx || this.panel.hidden) return

    const w = this.canvas.clientWidth || 240
    const h = this.canvas.clientHeight || 180
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w
      this.canvas.height = h
    }
    ctx.clearRect(0, 0, w, h)

    for (const hand of hands) this.drawHand(ctx, hand, w, h, Math.max(aspect, 0.001))

    this.hint.textContent = !tracking
      ? 'no hand — hold it up, palm toward the camera'
      : hands.length > 1
        ? 'two hands'
        : 'pinch to grab · poke to press'
  }

  private drawHand(
    ctx: CanvasRenderingContext2D,
    hand: HandState,
    w: number,
    h: number,
    aspect: number,
  ): void {
    const p = hand.points
    if (p.length < 42) return
    // Stage -> normalised image. The canvas carries the same CSS mirror as the
    // video, so drawing in plain image coordinates lands correctly on screen.
    const x = (i: number) => ((1 - p[i * 2]! / aspect) / 2) * w
    const y = (i: number) => ((1 - p[i * 2 + 1]!) / 2) * h

    ctx.globalAlpha = Math.max(0.25, hand.confidence)

    ctx.lineWidth = 2
    ctx.strokeStyle = COLOUR.bone
    ctx.beginPath()
    for (const [a, b] of HAND_CONNECTIONS) {
      ctx.moveTo(x(a), y(a))
      ctx.lineTo(x(b), y(b))
    }
    ctx.stroke()

    // Every joint. This is what makes "each finger is recognised" legible
    // instead of something the player has to take on trust.
    ctx.fillStyle = COLOUR.joint
    for (let i = 0; i < 21; i++) {
      ctx.beginPath()
      ctx.arc(x(i), y(i), 2, 0, Math.PI * 2)
      ctx.fill()
    }

    // Fingertips, larger and coloured by what they are doing.
    for (let f = 0; f < TIPS.length; f++) {
      const press = hand.fingertips[f]?.press ?? 0
      ctx.fillStyle = hand.grabbing ? COLOUR.grabbing : press > 0.15 ? COLOUR.pressing : COLOUR.tip
      ctx.beginPath()
      ctx.arc(x(TIPS[f]!), y(TIPS[f]!), 4 + press * 5, 0, Math.PI * 2)
      ctx.fill()
    }

    // The pinch, drawn as a line between thumb and index that thickens and turns
    // green as the grab arms. Showing a gesture BEFORE it fires is what teaches
    // it; showing it only afterwards teaches nothing.
    ctx.strokeStyle = hand.grabbing
      ? COLOUR.grabbing
      : hand.pinch > 0.5
        ? COLOUR.pinching
        : 'rgba(255,255,255,0.26)'
    ctx.lineWidth = hand.grabbing ? 3.5 : 1.5 + hand.pinch * 2
    ctx.beginPath()
    ctx.moveTo(x(LM.THUMB_TIP), y(LM.THUMB_TIP))
    ctx.lineTo(x(LM.INDEX_TIP), y(LM.INDEX_TIP))
    ctx.stroke()

    ctx.globalAlpha = 1
  }
}
