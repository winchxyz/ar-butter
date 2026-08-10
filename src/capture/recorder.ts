/**
 * Record what the player is seeing and hearing, as one shareable file.
 *
 * The premise of this whole thing is a clip somebody sends to somebody else, and
 * until now there was no capture in any shipping path at all — the only one that
 * existed POSTed to a Vite dev middleware that does not exist in a build. Two
 * things make a naive `canvas.captureStream()` useless here:
 *
 * 1. The audio is SYNTHESISED. A screen recorder gets none of it unless the user
 *    knows to enable tab audio, which nobody does, and audio is where most of
 *    the payload lives.
 * 2. In the augmented mode the canvas is TRANSPARENT over a video element. Its
 *    stream on its own is a butter-shaped hole with nothing behind it.
 *
 * So this composites: the room first, the object over it, into an offscreen
 * canvas whose stream carries the picture, married to a tap taken after the
 * audio limiter so the recording has the same glue and ceiling as the live mix.
 */

export interface RecorderSources {
  /** The rendered scene. Transparent in the augmented mode. */
  canvas: HTMLCanvasElement
  /** The room behind it, when there is one. */
  video: HTMLVideoElement | null
  /** Mirrored, because the player is shown a mirror and the clip must match. */
  mirrored: boolean
  audio: MediaStream | null
}

/** Codecs in order of preference; the first the browser admits to is used. */
const CANDIDATES = [
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
]

export function pickMimeType(
  supported: (type: string) => boolean = (t) =>
    typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t),
): string | null {
  for (const type of CANDIDATES) if (supported(type)) return type
  return null
}

export class Recorder {
  private composite: HTMLCanvasElement | null = null
  private ctx: CanvasRenderingContext2D | null = null
  private recorder: MediaRecorder | null = null
  private chunks: Blob[] = []
  private raf = 0
  private startedAt = 0

  get recording(): boolean {
    return this.recorder?.state === 'recording'
  }

  /** Seconds elapsed, for the indicator. */
  get elapsed(): number {
    return this.recording ? (performance.now() - this.startedAt) / 1000 : 0
  }

  start(sources: RecorderSources, fps = 30): boolean {
    if (this.recording) return true
    const mime = pickMimeType()
    if (!mime || typeof MediaRecorder === 'undefined') return false

    const w = sources.canvas.width
    const h = sources.canvas.height
    if (!w || !h) return false

    const composite = document.createElement('canvas')
    composite.width = w
    composite.height = h
    const ctx = composite.getContext('2d', { alpha: false })
    if (!ctx) return false
    this.composite = composite
    this.ctx = ctx

    const stream = composite.captureStream(fps)
    if (sources.audio) for (const t of sources.audio.getAudioTracks()) stream.addTrack(t)

    this.chunks = []
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 8_000_000 })
    rec.ondataavailable = (e) => {
      if (e.data.size) this.chunks.push(e.data)
    }
    this.recorder = rec
    rec.start(250)
    this.startedAt = performance.now()

    const draw = (): void => {
      this.raf = requestAnimationFrame(draw)
      this.paint(sources)
    }
    this.paint(sources)
    this.raf = requestAnimationFrame(draw)
    return true
  }

  /** Compose one frame: the room, then the object over it. */
  private paint(sources: RecorderSources): void {
    const ctx = this.ctx
    const composite = this.composite
    if (!ctx || !composite) return
    const { width: w, height: h } = composite

    ctx.save()
    if (sources.mirrored) {
      ctx.translate(w, 0)
      ctx.scale(-1, 1)
    }
    const video = sources.video
    if (video && video.readyState >= 2 && video.videoWidth) {
      // `object-fit: cover`, by hand: the element is styled that way and a clip
      // that framed the room differently from the live view would be wrong.
      const scale = Math.max(w / video.videoWidth, h / video.videoHeight)
      const dw = video.videoWidth * scale
      const dh = video.videoHeight * scale
      ctx.drawImage(video, (w - dw) / 2, (h - dh) / 2, dw, dh)
    } else {
      ctx.fillStyle = '#0c0b0b'
      ctx.fillRect(0, 0, w, h)
    }
    ctx.restore()

    // NOT mirrored: the scene is rendered through a camera that already agrees
    // with the mirrored room, so flipping it again would undo the alignment
    // that everything else in the input path depends on.
    ctx.drawImage(sources.canvas, 0, 0, w, h)
  }

  /** Stop and hand back the finished file, or null if nothing was captured. */
  async stop(): Promise<Blob | null> {
    const rec = this.recorder
    if (!rec) return null
    cancelAnimationFrame(this.raf)
    this.raf = 0

    const done = new Promise<void>((resolve) => {
      rec.onstop = () => resolve()
    })
    if (rec.state !== 'inactive') rec.stop()
    await done

    this.recorder = null
    this.composite = null
    this.ctx = null
    if (!this.chunks.length) return null
    const blob = new Blob(this.chunks, { type: rec.mimeType || 'video/webm' })
    this.chunks = []
    return blob
  }

  dispose(): void {
    cancelAnimationFrame(this.raf)
    this.raf = 0
    if (this.recorder && this.recorder.state !== 'inactive') this.recorder.stop()
    this.recorder = null
    this.composite = null
    this.ctx = null
    this.chunks = []
  }
}
