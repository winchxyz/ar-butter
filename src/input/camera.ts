/**
 * Webcam capture.
 *
 * Everything here stays on the device: the MediaStream is attached to a detached
 * <video>, sampled into ImageBitmaps, and handed to a local worker. No frame is
 * ever uploaded, encoded, or persisted. The HUD says so; this file is why that
 * claim is true.
 */

export interface CameraOptions {
  width: number
  height: number
  frameRate: number
}

export const DEFAULT_CAMERA: CameraOptions = {
  /*
   * 1280x720, and the comment that used to sit here was wrong in a way worth
   * recording: "MediaPipe downscales to its own input size anyway, so a bigger
   * capture buys nothing but latency". It downscales from whatever it is GIVEN,
   * and downscaling a 640x480 frame that has already thrown away detail is not
   * the same as downscaling a sharp one. The hand crop it actually runs the
   * landmark model on is a fraction of the frame, so capture resolution lands
   * on it almost in full.
   *
   * Reported from a real session on an HD webcam: "очень плохо трекаются
   * пальца, сбивается все, они теряются иногда". A browser downscales this
   * request on a camera that cannot do it, so the floor is unchanged.
   */
  width: 1280,
  height: 720,
  frameRate: 30,
}

export class CameraError extends Error {
  constructor(
    message: string,
    readonly kind: 'denied' | 'missing' | 'insecure' | 'unknown',
  ) {
    super(message)
    this.name = 'CameraError'
  }
}

export class Camera {
  readonly video: HTMLVideoElement
  private stream: MediaStream | null = null

  constructor(private readonly options: CameraOptions = DEFAULT_CAMERA) {
    this.video = document.createElement('video')
    this.video.playsInline = true
    this.video.muted = true
    this.video.autoplay = true
  }

  get running(): boolean {
    return this.stream !== null
  }

  get width(): number {
    return this.video.videoWidth || this.options.width
  }

  get height(): number {
    return this.video.videoHeight || this.options.height
  }

  async start(): Promise<void> {
    if (!window.isSecureContext) {
      throw new CameraError(
        'Camera needs a secure context. Use http://localhost or https://.',
        'insecure',
      )
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new CameraError('This browser exposes no camera API.', 'missing')
    }

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: 'user',
          width: { ideal: this.options.width },
          height: { ideal: this.options.height },
          frameRate: { ideal: this.options.frameRate },
        },
      })
    } catch (err) {
      const name = err instanceof DOMException ? err.name : ''
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        throw new CameraError('Camera permission was denied.', 'denied')
      }
      if (name === 'NotFoundError' || name === 'OverconstrainedError') {
        throw new CameraError('No camera found.', 'missing')
      }
      throw new CameraError(`Camera failed to start: ${String(err)}`, 'unknown')
    }

    this.video.srcObject = this.stream
    await this.video.play()
    await this.waitForFirstFrame()
  }

  /**
   * play() resolves before dimensions are known; grabbing a bitmap from a
   * 0x0 video throws. Wait for real metadata before anyone tries.
   */
  private waitForFirstFrame(): Promise<void> {
    if (this.video.videoWidth > 0) return Promise.resolve()
    return new Promise((resolve) => {
      const done = () => {
        this.video.removeEventListener('loadeddata', done)
        resolve()
      }
      this.video.addEventListener('loadeddata', done)
    })
  }

  stop(): void {
    this.stream?.getTracks().forEach((t) => t.stop())
    this.stream = null
    this.video.srcObject = null
  }
}
