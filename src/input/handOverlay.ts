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
import { BONE_RADIUS, HAND_BONES } from './handSkeleton'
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

/** One drawn capsule, in canvas pixels. */
export interface DrawnCapsule {
  ax: number
  ay: number
  bx: number
  by: number
  r: number
}

/**
 * The solid hand's geometry, in canvas pixels — everything about the drawing
 * except the drawing.
 *
 * Split out because `main.ts` builds a WebGL scene at module load and vitest
 * has no DOM, so nothing that touches a canvas can be reached by a test. This
 * can: it is arithmetic, and `handDrawnPixels` turns it into the one number the
 * room-mode gate needs. The paint path below consumes exactly this, so a gate
 * on it is a gate on what is actually drawn — not on a second implementation.
 *
 * Returns an empty list for a hand whose landmarks are not there, or whose palm
 * has collapsed to a point; both would otherwise draw a smear at the origin.
 */
export function solidHandGeometry(
  hand: Pick<HandState, 'points'>,
  w: number,
  h: number,
  aspect: number,
): DrawnCapsule[] {
  const p = hand.points
  if (p.length < 42) return []
  const a = Math.max(aspect, 0.001)
  const x = (i: number) => ((1 - p[i * 2]! / a) / 2) * w
  const y = (i: number) => ((1 - p[i * 2 + 1]!) / 2) * h
  const palmPx = Math.hypot(x(LM.MIDDLE_MCP) - x(LM.WRIST), y(LM.MIDDLE_MCP) - y(LM.WRIST))
  if (!(palmPx > 1)) return []
  return HAND_BONES.map((bone) => ({
    ax: x(bone.a),
    ay: y(bone.a),
    bx: x(bone.b),
    by: y(bone.b),
    r: BONE_RADIUS[bone.part] * palmPx,
  }))
}

/**
 * How much of the canvas the solid hand covers, in pixels.
 *
 * Sampled on a grid rather than integrated, because the capsules overlap
 * heavily — a palm's four spars share most of their area — and summing capsule
 * areas would count the palm three times over and report a hand larger than the
 * screen. `step` is the grid pitch in pixels.
 *
 * This is the room-mode gate. It read 0 before, and that zero was a CSS rule.
 */
export function handDrawnPixels(capsules: readonly DrawnCapsule[], w: number, h: number, step = 4): number {
  if (capsules.length === 0) return 0
  let hits = 0
  for (let py = step / 2; py < h; py += step) {
    for (let px = step / 2; px < w; px += step) {
      for (const c of capsules) {
        const ex = c.bx - c.ax
        const ey = c.by - c.ay
        const ee = ex * ex + ey * ey
        let t = 0
        if (ee > 1e-9) {
          t = ((px - c.ax) * ex + (py - c.ay) * ey) / ee
          t = t < 0 ? 0 : t > 1 ? 1 : t
        }
        if (Math.hypot(px - c.ax - ex * t, py - c.ay - ey * t) < c.r) {
          hits++
          break
        }
      }
    }
  }
  return hits * step * step
}

export class HandOverlay {
  private readonly ctx: CanvasRenderingContext2D | null

  /**
   * Draw the SOLID hand rather than the wireframe. Set in the augmented room.
   *
   * The room used to draw nothing at all — `index.html` carried
   * `#camera-panel.ar #camera-overlay { display: none }`, and the reasoning
   * beside it was that you are looking at your own hands so a wireframe over
   * them is noise. Confirmed by frame-by-frame scan: `docs/CAMERA-01.md` Q1,
   * "the panel does not appear on a single frame of either recording."
   *
   * That reasoning was wrong for the same reason the whole complaint is: what
   * the player needs to see is not their hand, it is where the SYSTEM thinks
   * their hand is and how thick it thinks it is. "До сих пор целиться нормально
   * невозможно" is not solved by looking at your own fingers. So this draws the
   * same twenty capsules the physics collides with, at the same radii — the
   * picture is the collider, not a decoration of it.
   */
  room = false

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

    for (const hand of hands) {
      if (this.room) this.drawSolidHand(ctx, hand, w, h, Math.max(aspect, 0.001))
      else this.drawHand(ctx, hand, w, h, Math.max(aspect, 0.001))
    }

    this.hint.textContent = !tracking
      ? 'no hand — hold it up, palm toward the camera'
      : hands.length > 1
        ? 'two hands'
        : 'pinch to grab · poke to press'
  }

  /**
   * The hand as the simulation actually holds it: twenty capsules.
   *
   * Drawn with round line caps, which IS a capsule — a segment swept by a
   * circle — so the picture and `solveContacts` are the same shape and cannot
   * drift apart. Radii come from `BONE_RADIUS` against this hand's own palm
   * length in pixels, exactly as `handContacts.ts` sizes them against the same
   * distance in metres.
   *
   * Two passes, dark under light, because a single stroke over a live camera
   * image is invisible against half the kitchens it will be seen in.
   *
   * What this CANNOT show, and the player should not be led to expect: depth.
   * Every bone here is flat in the screen plane, which is exactly what the
   * physics believes too — see the header of `handSkeleton.ts`. A hand held in
   * front of the butter and a hand held level with it draw identically.
   */
  private drawSolidHand(
    ctx: CanvasRenderingContext2D,
    hand: HandState,
    w: number,
    h: number,
    aspect: number,
  ): void {
    const capsules = solidHandGeometry(hand, w, h, aspect)
    if (capsules.length === 0) return
    const p = hand.points
    const a = Math.max(aspect, 0.001)
    const x = (i: number) => ((1 - p[i * 2]! / a) / 2) * w
    const y = (i: number) => ((1 - p[i * 2 + 1]!) / 2) * h
    const palmPx = Math.hypot(x(LM.MIDDLE_MCP) - x(LM.WRIST), y(LM.MIDDLE_MCP) - y(LM.WRIST))

    const pressing = hand.fingertips.reduce((m, f) => Math.max(m, f?.press ?? 0), 0)
    const skin = hand.grabbing ? COLOUR.grabbing : pressing > 0.15 ? COLOUR.pressing : COLOUR.tip

    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    for (const pass of [0, 1] as const) {
      ctx.globalAlpha = pass === 0 ? Math.max(0.2, hand.confidence) * 0.55 : Math.max(0.25, hand.confidence) * 0.4
      ctx.strokeStyle = pass === 0 ? 'rgba(0, 0, 0, 0.85)' : skin
      for (const c of capsules) {
        ctx.lineWidth = 2 * c.r + (pass === 0 ? 2.5 : 0)
        ctx.beginPath()
        ctx.moveTo(c.ax, c.ay)
        ctx.lineTo(c.bx, c.by)
        ctx.stroke()
      }
    }

    // The joints on top, so the drawing still says "all twenty-one landmarks
    // are tracked" — which was the whole point of the wireframe and is the one
    // thing a solid silhouette hides.
    ctx.globalAlpha = Math.max(0.35, hand.confidence)
    ctx.fillStyle = COLOUR.joint
    for (let i = 0; i < 21; i++) {
      ctx.beginPath()
      ctx.arc(x(i), y(i), Math.max(1.5, palmPx * 0.022), 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.globalAlpha = 1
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
