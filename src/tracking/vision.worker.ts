import { FilesetResolver, FaceLandmarker, HandLandmarker } from '@mediapipe/tasks-vision'
import { faceSignals, handSignals, type Inputs } from './signals'

export type Detector = 'face' | 'hand'
type Request = { detector: Detector; base: string } | { frame: ImageBitmap; time: number }
export type Reply = { ready: true } | { error: string } | { values: Inputs | null; time: number }

let detect: (frame: ImageBitmap, time: number) => Inputs | null

async function load(detector: Detector, base: string) {
  const files = await FilesetResolver.forVisionTasks(base + 'wasm', true)
  const baseOptions = { modelAssetPath: base + detector + '_landmarker.task' }
  if (detector === 'face') {
    const task = await FaceLandmarker.createFromOptions(files, {
      baseOptions, runningMode: 'VIDEO', numFaces: 1,
      outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true,
    })
    detect = (frame, time) => faceSignals(task.detectForVideo(frame, time))
  } else {
    const task = await HandLandmarker.createFromOptions(files, {
      baseOptions, runningMode: 'VIDEO', numHands: 2,
    })
    detect = (frame, time) => handSignals(task.detectForVideo(frame, time), frame.width / frame.height)
  }
}

const reply = (message: Reply) => self.postMessage(message)

self.onmessage = async ({ data }: MessageEvent<Request>) => {
  try {
    if ('detector' in data) {
      await load(data.detector, data.base)
      reply({ ready: true })
    } else {
      reply({ values: detect(data.frame, data.time), time: data.time })
    }
  } catch (error) {
    reply({ error: error instanceof Error ? error.message : String(error) })
  } finally {
    if ('frame' in data) data.frame.close()
  }
}
