/**
 * The two pictures of the player's hands, and they are not the same picture.
 *
 * `SceneHands` draws the hand the SIMULATION has, full-viewport, over the
 * table — the twenty capsules the physics collides with, at the same radii, in
 * the coordinates the contacts are computed in. That is the aiming aid, and
 * since the genre change it is the primary feedback channel: the webcam is a
 * corner inset, so nothing else says where the player is reaching.
 *
 * `HandOverlay` is that corner inset — the camera preview and the wireframe
 * skeleton over it, answering "am I tracked" rather than "where am I reaching".
 * Its header follows.
 *
 * ---
 *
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
  const x = (i: number) => ((p[i * 2]! / a + 1) / 2) * w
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

/**
 * The hand the simulation has, painted into a 2D context.
 *
 * Twenty capsules, drawn with round line caps — which IS a capsule, a segment
 * swept by a circle — so the picture and `solveContacts` are the same shape and
 * cannot drift apart. Radii come from `BONE_RADIUS` against this hand's own
 * palm length in pixels, exactly as `handContacts.ts` sizes them against the
 * same distance in metres.
 *
 * Two passes, dark under light, because a single stroke over a live camera
 * image is invisible against half the kitchens it will be seen in, and over a
 * lit table it is invisible against the butter.
 *
 * What this CANNOT show, and the player should not be led to expect: depth.
 * Every bone here is flat in the screen plane, which is exactly what the
 * physics believes too — see the header of `handSkeleton.ts`. A hand held in
 * front of the butter and a hand held level with it draw identically.
 *
 * A free function rather than a method on `HandOverlay`, where it used to live:
 * exactly one surface paints it — the full-screen `SceneHands` layer — and that
 * surface is not the camera panel. Keeping ONE painter for it is the point. The
 * hand the player aims with and the hand the physics collides with have to stay
 * one drawing, and the cheapest way to guarantee that is for there to be
 * nowhere else the picture could be produced.
 */
export function paintSolidHand(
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
  const x = (i: number) => ((p[i * 2]! / a + 1) / 2) * w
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

/**
 * The player's hands, drawn INTO the scene at the size the scene sees them.
 *
 * This is the primary feedback channel since the genre changed, and it is a
 * promotion rather than a new feature. When the webcam filled the frame the
 * player could see their own hands and the drawn hand was an aiming aid over
 * the top of them. With the camera demoted to a corner inset there is nothing
 * else on screen that says where they are reaching: the table, the butter and
 * the hands are all rendered, and only this one is not made of triangles.
 *
 * A separate full-viewport canvas rather than the corner panel's, because those
 * are two different pictures at two different scales. The panel answers "am I
 * tracked" at 240 px, where a filled hand is a blob and the wireframe is right.
 * This answers "where am I reaching", and to do that it has to be laid over the
 * scene in exactly the coordinates the contacts are computed in.
 *
 * ALIGNMENT IS BY CONSTRUCTION, and needs no calibration for the same reason
 * the room mode's did not. `HandContactMapper.onPlane` projects a stage point
 * through the scene camera with `ndc = (x / aspect, y)`; `solidHandGeometry`
 * maps the same point to `((x/aspect + 1) / 2) * w`, which IS the screen
 * position of that NDC. So a fingertip is drawn exactly where the physics
 * believes it is, in either mode, at any window shape.
 *
 * **THE CANVAS CARRIES NO MIRROR, and that changed on 2026-08-14.** It used to
 * paint `((1 - x/aspect) / 2) * w` under a CSS `scaleX(-1)`, and the two
 * composed to the same screen position — correct in PLACE and wrong in
 * CHIRALITY. The hand was drawn as its own mirror image, so bending a finger
 * bent the picture the other way; reported as "правая рука зеркальная, я сгибаю
 * палец, а он сгибает её в другую сторону". Putting a `scaleX(-1)` back on this
 * layer mirrors the drawing again without moving it, which is the failure that
 * is easy to reintroduce and hard to see in a screenshot of a symmetric pose.
 *
 * The camera PREVIEW underneath keeps its mirror, and should: that is a picture
 * of the player, where un-mirrored is disorienting. This layer is a drawing of
 * what the physics holds, where mirrored is simply wrong.
 */
export class SceneHands {
  private readonly ctx: CanvasRenderingContext2D | null

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')
  }

  private on = false

  /**
   * Show or hide the hand. Hiding clears it, so none is left frozen on screen.
   *
   * In script rather than in CSS on purpose: the room drew no hand for its
   * whole life because of one `display: none`, and the stylesheet has no say
   * here — an empty canvas is already invisible.
   */
  setVisible(on: boolean): void {
    this.on = on
    if (!on) this.clear()
  }

  clear(): void {
    this.ctx?.clearRect(0, 0, this.canvas.width, this.canvas.height)
  }

  /**
   * Draw this frame's hands over the scene.
   *
   * The backing store tracks the CSS box rather than the device pixel ratio:
   * this is a soft, translucent silhouette, not text, and a 2x buffer over a
   * 1280-wide viewport costs four times the fill for nothing the eye can find.
   */
  draw(hands: readonly HandState[], aspect: number): void {
    const ctx = this.ctx
    if (!ctx || !this.on) return
    const w = this.canvas.clientWidth
    const h = this.canvas.clientHeight
    if (w === 0 || h === 0) return
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w
      this.canvas.height = h
    }
    ctx.clearRect(0, 0, w, h)
    for (const hand of hands) paintSolidHand(ctx, hand, w, h, Math.max(aspect, 0.001))
  }
}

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

    // Always the wireframe. The solid hand moved out to `SceneHands`, which
    // draws it over the whole viewport in scene coordinates; this panel is
    // 240 px of "am I tracked", where a filled hand is a blob and every joint
    // being visible is the entire point.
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
