import { VideoDetector } from './detector'
import { relativeFace, voiceLevel, voiceShapes, type Inputs } from './signals'

type Source = 'camera' | 'mic' | 'hands'
type ErrorHandler = (source: Source, message: string) => void

function capture(constraints: MediaStreamConstraints) {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Media capture requires HTTPS or localhost and a supported browser.')
  }
  return navigator.mediaDevices.getUserMedia(constraints)
}

function release(stream?: MediaStream) {
  for (const track of stream?.getTracks() ?? []) {
    track.onended = null
    track.stop()
  }
}

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

export class Tracker {
  readonly video = document.createElement('video')
  private onError: ErrorHandler
  private disposed = false
  private cameraSession = 0
  private micSession = 0
  private camera?: MediaStream
  private face?: VideoDetector
  private hands?: VideoDetector
  private handsEnabled = false
  private neutral?: Inputs
  private microphone?: MediaStream
  private audio?: AudioContext
  private source?: MediaStreamAudioSourceNode
  private analyser?: AnalyserNode
  private waveform = new Float32Array(1024)
  private spectrum = new Float32Array(512)
  private lastAudio = 0
  private level = 0

  constructor(onError: ErrorHandler) {
    this.onError = onError
    this.video.muted = true
    this.video.playsInline = true
  }

  async startCamera(deviceId?: string) {
    if (this.disposed) return
    this.stopCamera()
    const session = this.cameraSession
    const fail = (reason: string) => {
      if (session !== this.cameraSession) return
      this.stopCamera()
      this.onError('camera', reason)
    }
    try {
      // MediaPipe Vision uploads frames through WebGL even with CPU inference.
      // Check before asking for camera access so failure leaves the mic and
      // independent AyatLink input available.
      const probe = typeof OffscreenCanvas !== 'undefined' && new OffscreenCanvas(1, 1)
      const gl = probe && (probe.getContext('webgl2') || probe.getContext('webgl'))
      if (!gl) return fail('Webcam tracking needs WebGL. Enable graphics acceleration or use AyatLink over USB or Wi-Fi.')
      gl.getExtension('WEBGL_lose_context')?.loseContext()
      const stream = await capture({
        video: {
          deviceId: deviceId ? { exact: deviceId } : undefined,
          width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 },
        },
      })
      if (session !== this.cameraSession) return release(stream)
      this.camera = stream
      stream.getVideoTracks()[0].onended = () => fail('The camera disconnected.')
      this.video.srcObject = stream
      this.face = new VideoDetector('face', fail)
      await Promise.all([this.video.play(), this.face.ready])
      if (session === this.cameraSession && this.handsEnabled) await this.setHands(true)
    } catch (error) {
      fail(message(error))
    }
  }

  stopCamera() {
    this.cameraSession++
    this.face?.stop()
    this.hands?.stop()
    this.face = this.hands = this.neutral = undefined
    this.video.pause()
    this.video.srcObject = null
    release(this.camera)
    this.camera = undefined
  }

  async setHands(enabled: boolean) {
    this.handsEnabled = enabled
    if (!enabled) {
      this.hands?.stop()
      this.hands = undefined
      return
    }
    if (!this.face) return
    const fail = (reason: string) => {
      this.handsEnabled = false
      this.hands?.stop()
      this.hands = undefined
      this.onError('hands', reason)
    }
    try {
      this.hands ??= new VideoDetector('hand', fail)
      await this.hands.ready
    } catch (error) {
      fail(message(error))
    }
  }

  calibrate() {
    const current = this.face?.current(performance.now())
    if (!current) return false
    this.neutral = current
    return true
  }

  // Recording can reuse this stream. The tracker retains ownership of its tracks.
  get micStream() {
    return this.microphone ?? null
  }

  async startMic(deviceId?: string) {
    if (this.disposed) return
    this.stopMic()
    const session = this.micSession
    const fail = (reason: string) => {
      if (session !== this.micSession) return
      this.stopMic()
      this.onError('mic', reason)
    }
    try {
      const context = this.audio = new AudioContext()
      // Resume during the user gesture, before a permission prompt can suspend it.
      const resumed = context.resume().catch(error => fail(message(error)))
      const stream = await capture({
        audio: { deviceId: deviceId ? { exact: deviceId } : undefined, noiseSuppression: true },
      })
      if (session !== this.micSession) return release(stream)
      this.microphone = stream
      stream.getAudioTracks()[0].onended = () => fail('The microphone disconnected.')
      await resumed
      if (session !== this.micSession) return
      this.source = context.createMediaStreamSource(stream)
      this.analyser = context.createAnalyser()
      this.analyser.fftSize = this.waveform.length
      this.analyser.smoothingTimeConstant = 0.55
      this.source.connect(this.analyser)
      this.lastAudio = performance.now()
    } catch (error) {
      fail(message(error))
    }
  }

  stopMic() {
    this.micSession++
    this.source?.disconnect()
    this.analyser?.disconnect()
    this.source = this.analyser = undefined
    release(this.microphone)
    this.microphone = undefined
    void this.audio?.close().catch(() => {})
    this.audio = undefined
    this.level = 0
    this.waveform.fill(0)
    this.spectrum.fill(0)
  }

  sample() {
    const now = performance.now()
    const face = this.face?.sample(this.video, now)
    const hands = this.hands?.sample(this.video, now)
    const values: Inputs = face ? relativeFace(face, this.neutral) : {}
    if (hands) Object.assign(values, hands)
    if (this.analyser && this.audio?.state === 'running') {
      this.analyser.getFloatTimeDomainData(this.waveform)
      this.level = voiceLevel(this.waveform, this.level, now - this.lastAudio)
      this.lastAudio = now
      this.analyser.getFloatFrequencyData(this.spectrum)
      Object.assign(values, voiceShapes(this.spectrum, this.audio.sampleRate, this.level))
      values.VoiceFrequencyPlusMouthSmile = Math.min(1, values.VoiceFrequency + (values.MouthSmile ?? 0))
      values.VoiceVolume = this.level
      values.VoiceVolumePlusMouthOpen = Math.min(1, this.level + (values.MouthOpen ?? 0))
    } else {
      this.level = 0
    }
    return {
      face: !!face, hand: !!(hands?.HandLeftFound || hands?.HandRightFound),
      level: this.level, values,
    }
  }

  dispose() {
    this.disposed = true
    this.stopCamera()
    this.stopMic()
  }
}
