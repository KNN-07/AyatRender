import { download } from './assets'
import type { Settings } from './contract'

const stamp = () => 'AyatRender-' + new Date().toISOString().replaceAll(':', '-')
export class Capture {
  private recorder?: MediaRecorder
  private started = 0
  get seconds() {
    return this.recorder ? Math.floor((performance.now() - this.started) / 1000) : 0
  }
  private onError: (error: string) => void
  private onState: (recording: boolean) => void
  constructor(onError: (error: string) => void, onState: (recording: boolean) => void) {
    this.onError = onError
    this.onState = onState
  }
  photo(canvas: HTMLCanvasElement) {
    canvas.toBlob((blob) => {
      if (blob) download(blob, stamp() + '.png')
      else this.onError('Photo capture failed.')
    })
  }
  toggle(canvas: HTMLCanvasElement, settings: Settings, mic: MediaStream | null) {
    if (this.recorder) return this.stop()
    if (typeof MediaRecorder === 'undefined' || !canvas.captureStream)
      return this.onError('This browser cannot record the stage.')
    if (settings.recordAudio && !mic?.active)
      return this.onError('Turn on your mic first, or disable Record microphone in Output.')
    const stream = canvas.captureStream(settings.fps)
    // Cloning would leave the mic recording after the user turns it off.
    if (settings.recordAudio && mic) stream.addTrack(mic.getAudioTracks()[0])
    const release = () => stream.getVideoTracks().forEach((t) => t.stop())
    try {
      const mimeType = ['video/webm;codecs=vp9', 'video/webm', 'video/mp4'].find((m) =>
        MediaRecorder.isTypeSupported(m),
      )
      const rec = (this.recorder = new MediaRecorder(stream, {
        mimeType,
        videoBitsPerSecond: Math.min(40000000, settings.width * settings.height * 6),
      }))
      const chunks: Blob[] = []
      rec.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data)
      }
      rec.onerror = () => {
        this.onError('Recording was interrupted.')
        this.stop()
      }
      rec.onstop = () => {
        release()
        if (this.recorder === rec) {
          this.recorder = undefined
          this.onState(false)
        }
        if (chunks.length) {
          const type = chunks[0].type || rec.mimeType
          download(new Blob(chunks, { type }), stamp() + (type.startsWith('video/mp4') ? '.mp4' : '.webm'))
        } else this.onError('No frames were recorded.')
      }
      rec.start(1000)
      this.started = performance.now()
      this.onState(true)
    } catch (e) {
      release()
      this.recorder = undefined
      this.onError(String(e))
    }
  }
  stop() {
    if (this.recorder?.state === 'recording') this.recorder.stop()
  }
}
