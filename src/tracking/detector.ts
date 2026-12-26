import type { Detector, Reply } from './vision.worker'
import type { Inputs } from './signals'

// One worker per detector. Enabling hands must never stall the face pipeline.
// Worker termination also releases its WASM heap, including during initialization.
export class VideoDetector {
  private worker = new Worker(new URL('./vision.worker.ts', import.meta.url), { type: 'module' })
  private stopped = false
  private busy = true
  private lastTime = -Infinity
  private lastFrame = -1
  private resultTime = -Infinity
  private values: Inputs | null = null
  private interval: number
  private finish: () => void
  readonly ready: Promise<void>
  private fail: (message: string) => void

  constructor(detector: Detector, fail: (message: string) => void) {
    this.interval = detector === 'face' ? 32 : 65
    this.fail = fail
    let resolveReady!: () => void
    this.ready = new Promise<void>(resolve => { resolveReady = resolve })
    const timeout = window.setTimeout(() => fail('Tracking model startup timed out.'), 30000)
    this.finish = () => {
      window.clearTimeout(timeout)
      resolveReady()
    }
    this.worker.onerror = event => {
      event.preventDefault()
      if (!this.stopped) fail(event.message || 'Could not load the tracking worker.')
    }
    this.worker.onmessage = ({ data }: MessageEvent<Reply>) => {
      if (this.stopped) return
      if ('error' in data) return fail(data.error)
      if ('ready' in data) this.finish()
      else {
        this.values = data.values
        this.resultTime = data.time
      }
      this.busy = false
    }
    const base = new URL(import.meta.env.BASE_URL + 'tracking/', document.baseURI).href
    this.worker.postMessage({ detector, base })
  }

  sample(video: HTMLVideoElement, now: number) {
    if (!this.busy && video.readyState >= 2 && this.lastFrame !== video.currentTime &&
      now - this.lastTime >= this.interval) {
      this.busy = true
      this.lastFrame = video.currentTime
      this.lastTime = now
      void this.send(video, now)
    }
    return this.current(now)
  }

  current(now: number) {
    return now - this.resultTime < 500 ? this.values : null
  }

  private async send(video: HTMLVideoElement, time: number) {
    let frame: ImageBitmap | undefined
    try {
      frame = await createImageBitmap(video)
      if (!this.stopped) this.worker.postMessage({ frame, time }, [frame])
    } catch (error) {
      if (!this.stopped) this.fail(error instanceof Error ? error.message : String(error))
    } finally {
      // A transferred frame is already detached. Close any untransferred frame.
      frame?.close()
    }
  }

  stop() {
    this.stopped = true
    this.worker.terminate()
    this.finish()
  }
}
