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
  /**
   * Whether the worker got its second landmarker. False means it is running
   * one instance at cap 2 on every frame — what shipped before `handSchedule.ts`
   * — either because `numHands` is 1 or because the machine would not build a
   * second one.
   */
  interleaved: boolean
  /** `numHands` of the instance the last result came from. See `handSchedule.ts`. */
  cap: 1 | 2
  /** Frames on which the cap-2 probe also ran. */
  probes: number
  /**
   * Times the published instance changed. This is the quantity the design is
   * careful about — every switch is 7-10 mm of disagreement injected into the
   * aiming signal — so it is counted rather than assumed. It should track the
   * number of times a second hand went up or came down, and nothing else.
   */
  capSwitches: number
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

/**
 * Width of the bitmap handed to MediaPipe, in pixels. 0 means the camera's own.
 *
 * SHIPS AT 0, AND THE MEASUREMENT IS WHY — but read the second half before
 * concluding it does not matter, because the first half nearly buried it.
 *
 * `NEXT.md` named this as a lever: "`createImageBitmap` currently uploads the
 * full 1280x720 to the GPU every inference; `resizeWidth` is untested." Swept
 * with `benchInference` on `/clips/b.mp4` at t=10, 25 frames a row, two hands
 * found on every one of them, GPU delegate, no render running.
 *
 * TWO RUNS, REPORTED SEPARATELY, because their absolute levels differ by ~7 ms
 * and averaging them would invent a number neither took. Only run B carries an
 * internal repeat, so only run B's level is trustworthy; run A is kept because
 * it reaches widths B did not, and because the two agree on the RATIO, which is
 * the quantity in question.
 *
 * Run A — median `detectForVideo`, and the `createImageBitmap` beside it:
 *
 * | width | bitmap   | bitmap ms | detect ms | vs native |
 * |-------|----------|-----------|-----------|-----------|
 * | 0     | 1280x863 | 0.50      | 41.45     | —         |
 * | 640   | 640x432  | 0.70      | 39.95     | -3.6 %    |
 * | 480   | 480x324  | 0.60      | 39.90     | -3.7 %    |
 * | 320   | 320x216  | 0.70      | 37.85     | -8.7 %    |
 * | 256   | 256x173  | 0.60      | 36.75     | -11.3 %   |
 *
 * Run B — the same rig an hour later, with the native row taken twice:
 *
 * | width | hands | bitmap ms | detect ms | p90  |
 * |-------|-------|-----------|-----------|------|
 * | 0     | 2     | 0.50      | **34.50** | 38.2 |
 * | 640   | 2     | 0.70      | 32.55     | 37.3 |
 * | 0     | 2     | 0.50      | 34.55     | 39.7 |
 * | 0     | 1     | 0.50      | **23.75** | 26.3 |
 * | 640   | 1     | 0.60      | 23.15     | 25.4 |
 *
 * So a 4x cut in pixels is worth **3.6-5.7 %** of inference, and the upload it
 * was supposed to save is 0.5 ms — of which downscaling gives 0.2 ms BACK,
 * because the resize is itself work. On magnitude the lever is empty, and that
 * is how this was first written up.
 *
 * THE SECOND HAND IS WORTH SIX TIMES AS MUCH: 34.50 ms against 23.75, so it is
 * **31 %** of every inference. Said precisely, because the two moved together
 * in that run and the control separating them was NOT taken: this is two hands
 * FOUND at a cap of two, against one hand found at a cap of one. Whether the
 * cap alone costs anything is unmeasured, and it was left unmeasured on
 * purpose — `numHands` is fixed when the landmarker is built, lowering it means
 * reloading the model mid-session, and the app wants both hands for tear, roll
 * and twist. No answer to that control changes what ships.
 *
 * AND THE COST IS NOT STABLE, which matters more than either row above. Six
 * frames at each of ten points across the same clip, cap of two:
 *
 * | t (s)     | 0    | 5    | 15   | 20   | 25   | 30 | 35 | 40   | 45   | 50   |
 * | hands/fr  | 0    | 1.33 | 0.33 | 0    | 0    | 2  | 1.83 | 2  | 1.33 | 1.83 |
 * | detect ms | 41.0 | 58.4 | 42.1 | 24.9 | 22.7 | 27 | 39 | 36.6 | 37.9 | 38.2 |
 *
 * 22.7 to 58.4 ms, and NOT a function of hand count in any simple way — 0 hands
 * reads 41.0 at t=0 and 24.9 at t=20. The 33.33 ms frame period sits in the
 * middle of that spread, so a real session crosses the step in both directions
 * continually. That is the mechanism behind every "erratic" tracker reading in
 * this repository, and it is why a 2 ms change can read as 2x.
 *
 * WHY 5 % COULD HAVE MATTERED, AND WHY HERE IT DOES NOT. `pump` runs one
 * inference at a time and drops any frame arriving while one is in flight, so
 * delivered rate is a STAIRCASE in inference time with its first step at the
 * camera's period — 33.33 ms at 30 fps. A constant 34.50 ms therefore delivers
 * 15 Hz and 32.55 delivers 30, which is a factor of two for 5.7 %. That is a
 * property of the drop rule, and it was very nearly written up as a property of
 * this app. It is not: fed the cost distribution actually measured across the
 * clip, the same 1.75 ms of net saving moves NO sample across the step and is
 * worth 0.0 Hz. It takes about 5 ms to move the rate at all and about 10 to be
 * worth having. `deliveredRate` below is that arithmetic and
 * `trackerRate.test.ts` holds both halves, deliberately, so the flattering one
 * cannot be quoted alone.
 *
 * SHIPS AT 0. Not a thin margin — no effect at all on the real distribution.
 *
 * AND THE 10 MS IS SITTING RIGHT THERE, IN `numHands`. The one control that
 * mattered was nearly skipped as unactionable. Same window, ONE hand in frame
 * on every frame (t=6.0, verified at 1.00 hands/frame), 30 frames a row, three
 * repeats, median `detectForVideo`:
 *
 * | in frame  | cap | medians          | mean |
 * |-----------|-----|------------------|------|
 * | one hand  | 2   | 41.1, 44.5, 46.0 | 43.9 |
 * | one hand  | 1   | 21.2, 17.3, 24.6 | 21.0 |
 * | two hands | 2   | 34.3, 35.4, 33.1 | 34.3 |
 *
 * So a cap of two costs **2.09x** what a cap of one costs on the identical
 * frames — and 9.6 ms MORE than actually finding two hands. The app is at its
 * most expensive exactly when the player has one hand up, which is what summon,
 * squeeze and grab all are. That is the signature of the palm detector: with
 * fewer tracked hands than its cap, MediaPipe re-runs detection every frame
 * hunting for the one it is missing, and with its full complement it skips
 * straight to tracking.
 *
 * Against the step: 43.9 is over it and 21.0 is under. **This is the 2x the
 * renderer was being blamed for**, and it costs 0.6 ms of render to reach.
 *
 * BOTH OF ITS RISKS ARE MEASURED — `benchInterleaved` in `videoScan.ts`, whose
 * docblock carries the table — and it is BUILT: `handSchedule.ts` is the policy
 * and `handWorker.ts` holds the two instances. That file is where the design
 * lives now; what follows is the measurement that chose it.
 *
 * The COST risk is refuted. A cap-1 landmarker called one frame in twenty still
 * costs 22.9 ms against a 23.0 ms control, so the gaps do not lose it its
 * track, and the average falls from 43.9 to 23.5-26.1.
 *
 * The CORRECTNESS risk is real and it kills the obvious design. Two instances
 * tracking independently disagree about the same hand on the same frame by
 * 11-16 px median and 30-40 at p90, which at 0.64 mm a pixel is **7-10 mm
 * typically and 19-26 mm at p90** — every Nth frame, injected straight into the
 * aiming signal. `CLOSURE_TAU_MS` exists because the worst single tracker step
 * was 16 mm. So alternating the PUBLISHED stream buys 40 % of inference by
 * putting back the noise a previous session removed.
 *
 * What survives: never switch the stream. Run cap 1 on EVERY frame, so the hand
 * being aimed with always comes from one tracker, and run cap 2 additionally
 * one frame in N purely to answer "is a second hand up?" — 23.7 + 33.2/10 =
 * **27.0 ms** against 43.9, still under the step, and no jump on the primary
 * hand at all. The only switch left is the frame a second hand IS found, which
 * is a frame where the player is raising a hand rather than gesturing with it.
 *
 * The other measurement nobody here could take needs a VISIBLE window. Both
 * panes available to this session report `document.hidden`, rAF never fires,
 * and `requestVideoFrameCallback` fires once and stops — 45 s of replay with
 * `detectMs` frozen at its first value and `dropped` still 0. So every number
 * above is inference in ISOLATION and none of them is a rate. On a screen
 * somebody can see: `__butter.replay('/clips/b.mp4')`, then
 * `__butter.trackerStats()`.
 */
export const INFERENCE_WIDTH = 0

/**
 * What `pump`'s one-in-flight rule delivers, given what inference costs.
 *
 * A MODEL of the loop above, not the loop itself, and it exists because the
 * thing it predicts is counter-intuitive enough that a 5.7 % measurement was
 * nearly filed as "no effect". Frames arrive every `framePeriodMs`; one that
 * finds an inference in flight is dropped and never retried. So the delivered
 * rate is the camera's rate divided by an INTEGER, and it steps rather than
 * slopes: anything under one frame period delivers every frame, and one
 * millisecond over delivers every second frame.
 *
 * What it deliberately does not model: `createImageBitmap` and the postMessage
 * to the worker, both on the main thread and both ahead of the inference, so
 * the real cliff is slightly EARLIER than this puts it. Use it for the shape of
 * the curve and for which side of a step a number sits on, never for a rate to
 * quote — `HandTracker.stats.fps` is the only thing that measures that.
 */
export function deliveredRate(
  inferenceMs: readonly number[],
  framePeriodMs: number,
): { delivered: number; dropped: number; hz: number } {
  // A frame landing within a nanosecond of the worker finishing is kept, and
  // the tolerance is arithmetic rather than policy: `i * framePeriodMs` and
  // `arrival + framePeriodMs` are the same number reached two ways and differ
  // in their last bits, so an exact `<` drops roughly one frame in seven when
  // inference equals the frame period — 25.8 Hz for something that is 30 by
  // construction. Far below any distinction a real feed can carry.
  const EPS = 1e-6
  let busyUntil = -Infinity
  let delivered = 0
  let dropped = 0
  for (let i = 0; i < inferenceMs.length; i++) {
    const arrival = i * framePeriodMs
    if (arrival + EPS < busyUntil) {
      dropped++
      continue
    }
    busyUntil = arrival + inferenceMs[i]
    delivered++
  }
  const spanMs = inferenceMs.length * framePeriodMs
  return { delivered, dropped, hz: spanMs > 0 ? (delivered * 1000) / spanMs : 0 }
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
  /** The cap of the previous result, or null before the first one. */
  private capSeen: 1 | 2 | null = null
  /** Resolver for an in-flight `step()`. */
  private stepResolve: (() => void) | null = null

  readonly stats: TrackerStats = {
    delegate: 'unknown',
    detectMs: 0,
    fps: 0,
    dropped: 0,
    interleaved: false,
    cap: 2,
    probes: 0,
    capSwitches: 0,
  }

  /**
   * Width, in pixels, of the bitmap handed to MediaPipe. 0 keeps the camera's.
   *
   * Mutable on purpose: a session sweeps this from the console without a
   * reload, which is how the number beside `INFERENCE_WIDTH` was taken.
   */
  inferenceWidth = INFERENCE_WIDTH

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
          this.stats.interleaved = msg.interleaved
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
      this.settleStep()
      return
    }
    if (msg.type !== 'result') return

    this.pending = false
    this.stats.detectMs = msg.detectMs
    // Counted from the SECOND result, not against `stats.cap`'s initial value:
    // an interleaved worker's first frame comes from cap 1, and scoring that
    // against a field initialised to 2 would report a switch nobody made.
    if (this.capSeen !== null && msg.cap !== this.capSeen) this.stats.capSwitches++
    this.capSeen = msg.cap
    this.stats.cap = msg.cap
    if (msg.probed) this.stats.probes++
    this.frameCount++

    const now = performance.now()
    const elapsed = now - this.windowStart
    if (elapsed >= 500) {
      this.stats.fps = (this.frameCount * 1000) / elapsed
      this.frameCount = 0
      this.windowStart = now
    }

    this.onResult?.(msg.hands)
    // After `onResult`, so a `step()` loop sees the same state the app does.
    this.settleStep()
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
    if (!host.requestVideoFrameCallback && this.video.currentTime === this.lastFrameTime) {
      this.frameHandle = schedule()
      return
    }
    this.submit()
    this.frameHandle = schedule()
  }

  /** Hands the video's current frame to the worker. False if it could not. */
  private submit(): boolean {
    if (this.pending || !this.worker) return false
    if (this.video.readyState < 2 || this.video.videoWidth === 0) return false
    this.lastFrameTime = this.video.currentTime

    this.pending = true
    // Only `resizeWidth`. The spec computes the other side from the source's
    // aspect, and MediaPipe returns landmarks normalised to the bitmap it was
    // given — so a uniform downscale moves no coordinate, and a non-uniform one
    // would move every one of them.
    const resize =
      this.inferenceWidth > 0 && this.video.videoWidth > this.inferenceWidth
        ? ({ resizeWidth: this.inferenceWidth, resizeQuality: 'medium' } as ImageBitmapOptions)
        : undefined
    createImageBitmap(this.video, resize)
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
        this.settleStep()
        this.onError?.(String(err))
      })
    return true
  }

  /**
   * Push ONE frame through the worker and resolve when its result is back.
   *
   * The instrument that closes "it cannot be verified from here". `pump` rides
   * `requestVideoFrameCallback`, which in a pane that does not composite fires
   * once and then stops — measured, 45 s of replay with `detectMs` frozen at its
   * first value and `dropped` still 0 — so every previous attempt to confirm
   * anything about this tracker off a real screen stalled on the first frame.
   * This drives the identical path (`createImageBitmap`, the postMessage, the
   * worker's own schedule) off nothing but a promise, so a `for` loop is a feed.
   *
   * What it measures and what it does NOT. It exercises the SCHEDULE — which
   * instance ran, which result was published, how often the probe fired — and
   * inference cost. It is not a rate: `pump` drops frames that arrive mid-
   * inference and this one waits for each, so it reports throughput on a feed
   * that never overruns. A delivered rate still needs a 30 fps source and a
   * window somebody can see; `stats.fps` is the only thing that measures it.
   *
   * The default timeout is 20 s because the FIRST call is not like the others:
   * measured on a warm page it took 978 ms at a cap of one and 1338 at two,
   * against 30-50 ms for every call after it, and on a freshly loaded page with
   * two graphs still building it ran past a 5 s default and reported a stall
   * that looked exactly like a broken worker. MediaPipe's first
   * `detectForVideo` on a new graph is its own event; do not read it as a cost.
   */
  async step(timeoutMs = 20_000): Promise<boolean> {
    if (!this.running) return false
    // `start()` kicks the pump, so on the first call a frame is normally already
    // in flight and `submit()` would refuse. Wait that one out rather than
    // returning a false the caller cannot act on — measured, this is exactly
    // what a loop calling `step()` straight after `start()` hits, every time.
    if (this.pending && !(await this.settled(timeoutMs))) return false

    const done = this.settled(timeoutMs)
    if (!this.submit()) {
      this.settleStep()
      return false
    }
    return done
  }

  /**
   * Resolves when the next worker result lands, false on timeout.
   *
   * One resolver, so this assumes the caller is the only thing driving frames.
   * It is: in a pane that composites, `pump` owns the feed and nobody calls
   * `step`; in one that does not, rVFC has already stopped firing and `step` is
   * the only source.
   */
  private settled(timeoutMs: number): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        this.stepResolve = null
        resolve(false)
      }, timeoutMs)
      this.stepResolve = () => {
        clearTimeout(timer)
        this.stepResolve = null
        resolve(true)
      }
    })
  }

  private settleStep(): void {
    this.stepResolve?.()
  }

  stop(): void {
    this.running = false
    cancelAnimationFrame(this.frameHandle)
    this.worker?.terminate()
    this.worker = null
  }
}
