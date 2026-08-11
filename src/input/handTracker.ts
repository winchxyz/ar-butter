/**
 * Main-thread host for the hand tracking worker.
 *
 * Pulls frames from the camera and feeds them to the worker one at a time.
 * The one-in-flight rule matters: without it a 20 ms inference behind a 33 ms
 * camera is fine, but the moment inference slows down the queue grows without
 * bound and the butter starts responding to where your hand was a second ago.
 * Dropping frames is always the right call for direct manipulation.
 */
// The `?worker` suffix is load-bearing. Constructing the worker with
// `new Worker(new URL('./handWorker.ts', import.meta.url))` works in a
// production build but NOT in dev, where Vite serves the file through its normal
// transform pipeline and the result fails to parse. Only the suffix form makes
// Vite pre-bundle the worker and honour `worker.format` in both dev and build.
import HandWorker from './handWorker?worker'
import type { HandFrame, WorkerIn, WorkerOut } from './handWorker'

export interface TrackerStats {
  delegate: 'GPU' | 'CPU' | 'unknown'
  /** Inference time of the most recent frame, ms. */
  detectMs: number
  /** Frames actually processed per second. */
  fps: number
  /** Frames skipped because the worker was still busy. */
  dropped: number
}

/** Resolves asset URLs identically under `vite dev`, `vite build`, and file://. */
function assetUrl(path: string): string {
  const base = new URL(import.meta.env.BASE_URL, document.baseURI)
  return new URL(path, base).href
}

/**
 * Where MediaPipe's runtime and weights live, for anything that needs its own
 * landmarker — the offline video scan does, and it must ask for the same files
 * as the worker or it is measuring a different tracker.
 */
export function landmarkerPaths(numHands = 2): {
  wasmBase: string
  modelPath: string
  numHands: number
} {
  return {
    wasmBase: assetUrl('mediapipe/wasm'),
    modelPath: assetUrl('mediapipe/models/hand_landmarker.task'),
    numHands,
  }
}

interface VideoFrameCallbackHost {
  requestVideoFrameCallback?: (cb: () => void) => number
}

export class HandTracker {
  private worker: Worker | null = null
  private pending = false
  private running = false
  private frameHandle = 0
  private frameCount = 0
  private windowStart = 0
  /** Media time of the last frame handed to the worker, for the rAF fallback. */
  private lastFrameTime = -1

  readonly stats: TrackerStats = {
    delegate: 'unknown',
    detectMs: 0,
    fps: 0,
    dropped: 0,
  }

  /** Called on every successful detection, on the main thread. */
  onResult: ((hands: HandFrame[]) => void) | null = null
  onError: ((message: string) => void) | null = null

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly numHands = 2,
  ) {}

  async start(): Promise<void> {
    this.worker = new HandWorker()

    await new Promise<void>((resolve, reject) => {
      const worker = this.worker!
      worker.onmessage = (e: MessageEvent<WorkerOut>) => {
        const msg = e.data
        if (msg.type === 'ready') {
          this.stats.delegate = msg.delegate
          worker.onmessage = (ev: MessageEvent<WorkerOut>) => this.handleMessage(ev.data)
          resolve()
        } else if (msg.type === 'error') {
          reject(new Error(msg.message))
        }
      }
      worker.onerror = (e) => reject(new Error(e.message || 'hand worker failed to load'))

      const init: WorkerIn = {
        type: 'init',
        wasmBase: assetUrl('mediapipe/wasm'),
        modelPath: assetUrl('mediapipe/models/hand_landmarker.task'),
        numHands: this.numHands,
      }
      worker.postMessage(init)
    })

    this.running = true
    this.windowStart = performance.now()
    this.pump()
  }

  private handleMessage(msg: WorkerOut): void {
    if (msg.type === 'error') {
      this.onError?.(msg.message)
      this.pending = false
      return
    }
    if (msg.type !== 'result') return

    this.pending = false
    this.stats.detectMs = msg.detectMs
    this.frameCount++

    const now = performance.now()
    const elapsed = now - this.windowStart
    if (elapsed >= 500) {
      this.stats.fps = (this.frameCount * 1000) / elapsed
      this.frameCount = 0
      this.windowStart = now
    }

    this.onResult?.(msg.hands)
  }

  /**
   * requestVideoFrameCallback fires once per decoded camera frame, so we never
   * hand the worker the same image twice. rAF is the fallback — Firefox has no
   * rVFC — and it fires on the RENDER's clock, not the camera's, so at 60 fps
   * against a 30 fps camera every second frame is the same image.
   *
   * That was written off as "harmless, just wasted inference". It is not
   * harmless here: MediaPipe runs on the GPU delegate and so does the renderer,
   * they are the same device, and the tracker in the owner's own session
   * measured 15 Hz with the shell intact falling to 9 Hz with 77 plates on the
   * floor (`docs/CAMERA-01.md` Q2). Half of every inference budget spent
   * re-deriving landmarks from a frame already answered is the cheapest thing
   * in this file to stop spending.
   *
   * `currentTime` is the honest test: it only advances when the element has a
   * new frame to show, on any source, including a file being replayed.
   */
  private pump = (): void => {
    if (!this.running) return

    const host = this.video as HTMLVideoElement & VideoFrameCallbackHost
    const schedule = host.requestVideoFrameCallback
      ? () => host.requestVideoFrameCallback!(this.pump)
      : () => requestAnimationFrame(this.pump)

    if (this.pending) {
      this.stats.dropped++
      this.frameHandle = schedule()
      return
    }
    if (this.video.readyState < 2 || this.video.videoWidth === 0) {
      this.frameHandle = schedule()
      return
    }
    if (!host.requestVideoFrameCallback && this.video.currentTime === this.lastFrameTime) {
      this.frameHandle = schedule()
      return
    }
    this.lastFrameTime = this.video.currentTime

    this.pending = true
    createImageBitmap(this.video)
      .then((bitmap) => {
        if (!this.running || !this.worker) {
          bitmap.close()
          return
        }
        const msg: WorkerIn = { type: 'frame', bitmap, timestamp: performance.now() }
        this.worker.postMessage(msg, [bitmap])
      })
      .catch((err) => {
        this.pending = false
        this.onError?.(String(err))
      })

    this.frameHandle = schedule()
  }

  stop(): void {
    this.running = false
    cancelAnimationFrame(this.frameHandle)
    this.worker?.terminate()
    this.worker = null
  }
}
