import type { FaceLandmarkerResult, HandLandmarkerResult } from '@mediapipe/tasks-vision'

export type Inputs = Record<string, number>
type Point = { x: number; y: number; z: number }

const degrees = 180 / Math.PI
const unit = (n: number) => Math.max(0, Math.min(1, n))
const signed = (n: number) => Math.max(-1, Math.min(1, n))

// MediaPipe's column-major canonical-face transform uses centimeters, +Y up,
// and +Z towards the camera. Decompose Rz * Ry * Rx without assuming unit scale.
export function faceSignals(result: FaceLandmarkerResult): Inputs | null {
  const m = result.facialTransformationMatrixes[0]?.data
  const categories = result.faceBlendshapes[0]?.categories
  if (!m || m.length !== 16 || !m.every(Number.isFinite) || !categories?.length) return null

  const scores: Inputs = {}
  for (const { categoryName, score } of categories) scores[categoryName] = score
  const get = (name: string) => scores[name] ?? 0
  const values: Inputs = {
    ...scores,
    FaceAngleX: Math.atan2(-m[2], Math.hypot(m[0], m[1])) * degrees,
    FaceAngleY: -Math.atan2(m[6], m[10]) * degrees,
    FaceAngleZ: -Math.atan2(m[1], m[0]) * degrees,
    FacePositionX: m[12] / 20,
    FacePositionY: m[13] / 20,
    FacePositionZ: (m[14] + 50) / 30,
    MouthOpen: unit((get('jawOpen') - 0.025) * 1.65),
    MouthSmile: unit((get('mouthSmileLeft') + get('mouthSmileRight')) * 0.65),
    MouthX: signed(get('mouthLeft') - get('mouthRight')),
  }
  for (const side of ['Left', 'Right']) {
    const horizontal = get('eyeLookOut' + side) - get('eyeLookIn' + side)
    values['Eye' + side + 'X'] = horizontal * (side === 'Left' ? 2 : -2)
    values['Eye' + side + 'Y'] = 2 * (get('eyeLookUp' + side) - get('eyeLookDown' + side))
    values['EyeOpen' + side] = unit(1.08 - 1.4 * get('eyeBlink' + side))
    values['Brow' + side + 'Y'] = unit(0.5 + 0.5 * (get('browOuterUp' + side)
      + get('browInnerUp')) - 0.65 * get('browDown' + side))
  }
  values.Brows = (values.BrowLeftY + values.BrowRightY) / 2
  return values
}

// Keep the raw sample for re-calibration. Clamp only after removing the offset.
export function relativeFace(raw: Inputs, neutral?: Inputs): Inputs {
  const values = { ...raw }
  for (const key of ['FaceAngleX', 'FaceAngleY', 'FaceAngleZ']) {
    const angle = raw[key] - (neutral?.[key] ?? 0)
    values[key] = (angle + 540) % 360 - 180
  }
  for (const key of ['FacePositionX', 'FacePositionY', 'FacePositionZ',
    'EyeLeftX', 'EyeLeftY', 'EyeRightX', 'EyeRightY']) {
    values[key] = signed(raw[key] - (neutral?.[key] ?? 0))
  }
  return values
}

const fingers = ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky']

// Compare the proximal and distal phalanges in 3D so foreshortening alone
// doesn't close a finger pointing towards the webcam.
function extension(points: Point[], base: number): number {
  const a = points[base], b = points[base + 1], c = points[base + 2], d = points[base + 3]
  const x = b.x - a.x, y = b.y - a.y, z = b.z - a.z
  const u = d.x - c.x, v = d.y - c.y, w = d.z - c.z
  const length = Math.hypot(x, y, z) * Math.hypot(u, v, w)
  if (!length) return 0
  const cosine = signed((x * u + y * v + z * w) / length)
  return unit(1.12 - Math.acos(cosine) * degrees / (base === 1 ? 85 : 130))
}

export function handSignals(result: HandLandmarkerResult, aspect: number): Inputs {
  const values: Inputs = { HandLeftFound: 0, HandRightFound: 0, BothHandsFound: 0 }
  const centers: Point[] = []
  result.landmarks.forEach((points, i) => {
    const side = result.handedness[i]?.[0]?.categoryName
    const world = result.worldLandmarks[i]
    if ((side !== 'Left' && side !== 'Right') || points.length < 21 || world?.length !== 21) return
    const key = 'Hand' + side
    if (values[key + 'Found']) return
    const wrist = points[0], center = points[9]
    const dx = (center.x - wrist.x) * aspect, dy = wrist.y - center.y
    const sign = side === 'Left' ? 1 : -1
    centers.push(center)
    values[key + 'Found'] = 1
    values[key + 'PositionX'] = 10 * signed(sign * (2 * center.x - 1))
    values[key + 'PositionY'] = 10 * signed(1 - 2 * center.y)
    values[key + 'PositionZ'] = 10 * signed((Math.hypot(dx, dy, center.z - wrist.z) - 0.18) / 0.15)
    values[key + 'AngleZ'] = Math.atan2(dx, dy) * degrees
    values[key + 'AngleX'] = Math.atan2(sign * (world[17].z - world[5].z),
      sign * (world[17].x - world[5].x)) * degrees
    let total = 0
    fingers.forEach((finger, index) => {
      const open = extension(world, 1 + 4 * index)
      values[key + 'Finger_' + (index + 1) + '_' + finger] = open
      total += open
    })
    values[key + 'Open'] = total / fingers.length
  })
  if (centers.length === 2) {
    const [a, b] = centers
    values.BothHandsFound = 1
    values.HandDistance = unit(Math.hypot(a.x - b.x, (a.y - b.y) / aspect))
  }
  return values
}

// Map RMS between -48 and -14 dBFS into the mouth range, with a short
// attack and slower release independent of the render frame rate.
export function voiceLevel(samples: Float32Array, previous: number, elapsedMs: number): number {
  let power = 0
  for (let i = 0; i < samples.length; i++) power += samples[i] ** 2
  const target = power ? unit((10 * Math.log10(power / samples.length) + 48) / 34) : 0
  const level = target + (previous - target) * Math.exp(-elapsedMs / (target > previous ? 22 : 85))
  return level < 0.001 ? 0 : level
}

// Approximate vowel shapes using the first two formants. Broad peaks allow
// blending between vowels and accommodate variation between speakers.
const vowels = [
  ['VoiceA', 800, 1250], ['VoiceI', 300, 2400], ['VoiceU', 320, 850],
  ['VoiceE', 550, 1950], ['VoiceO', 540, 950],
] as const

function peak(db: Float32Array, binHz: number, center: number, spread: number) {
  const start = Math.max(1, Math.floor((center - 2 * spread) / binHz))
  const end = Math.min(db.length - 1, Math.ceil((center + 2 * spread) / binHz))
  let best = -100
  for (let i = start; i <= end; i++) {
    best = Math.max(best, db[i] - 6 * ((i * binHz - center) / spread) ** 2)
  }
  return best
}

export function voiceShapes(db: Float32Array, sampleRate: number, level: number): Inputs {
  const binHz = sampleRate / (2 * db.length)
  const shapes: Inputs = {}
  let total = 0
  for (const [name, f1, f2] of vowels) {
    const low = peak(db, binHz, f1, 140)
    const high = peak(db, binHz, f2, f2 * 0.14)
    const strength = 10 ** ((low + high) / 20)
    shapes[name] = strength
    total += strength
  }
  const activity = unit(level * 1.5)
  for (const [name] of vowels) shapes[name] = activity * shapes[name] / total
  shapes.VoiceSilence = 1 - activity
  shapes.VoiceFrequency = shapes.VoiceI + shapes.VoiceE
  return shapes
}
