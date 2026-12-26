import type { Mapping, Parameter, Settings, Pose, Scene } from './contract.ts'

export type Values = Record<string, number>
export const clamp = (value: number, low = 0, high = 1) => Math.min(high, Math.max(low, value))
export const neutralPose: Pose = { x: 50, y: 52, scale: 0.97, rotation: 0, mirror: false, locked: false }
export const defaultEffects = {
  brightness: 100,
  contrast: 100,
  saturation: 100,
  hue: 0,
  blur: 0,
  vignette: 0,
  bloom: 0,
  grain: 0,
}
export const defaultScene: Scene = {
  model: 'kiko',
  pose: neutralPose,
  background: 'apricot',
  color: '#00ff00',
  items: [],
  effects: defaultEffects,
  expression: '',
  motion: '',
  loop: false,
}
export const defaultSettings: Settings = {
  cameraId: '',
  micId: '',
  hands: false,
  mirrorTracking: false,
  smoothing: 0.25,
  sensitivity: 1,
  micGain: 1,
  idle: true,
  autoBlink: true,
  followMouse: false,
  physics: true,
  width: 1920,
  height: 1080,
  fps: 60,
  recordAudio: false,
  api: false,
}

export const expressions = ['Happy', 'Wink', 'Surprise', 'Sleepy', 'Angry', 'Sad', 'Blush']
export const duration: Record<string, number> = { Nod: 1.6, Shake: 1.25, Bounce: 1.45, Sway: 4 }
export const motions = Object.keys(duration)
export const sourceNames = [
  'FaceAngleX',
  'FaceAngleY',
  'FaceAngleZ',
  'FacePositionX',
  'FacePositionY',
  'FacePositionZ',
  'EyeOpenLeft',
  'EyeOpenRight',
  'EyeLeftX',
  'EyeLeftY',
  'EyeRightX',
  'EyeRightY',
  'BrowLeftY',
  'BrowRightY',
  'Brows',
  'MouthOpen',
  'MouthSmile',
  'MouthX',
  'Breath',
  'VoiceVolume',
  'VoiceFrequency',
  'VoiceA',
  'VoiceI',
  'VoiceU',
  'VoiceE',
  'VoiceO',
  'VoiceSilence',
  'MouseX',
  'MouseY',
  'HandDistance',
  'BothHandsFound',
  ...['Left', 'Right'].flatMap((side) =>
    [
      'Found',
      'PositionX',
      'PositionY',
      'PositionZ',
      'AngleX',
      'AngleZ',
      'Open',
      'Finger_1_Thumb',
      'Finger_2_Index',
      'Finger_3_Middle',
      'Finger_4_Ring',
      'Finger_5_Pinky',
    ].map((k) => 'Hand' + side + k),
  ),
]
const pairs: Record<string, string> = {
  AngleX: 'FaceAngleX',
  AngleY: 'FaceAngleY',
  AngleZ: 'FaceAngleZ',
  BodyAngleX: 'FaceAngleX',
  BodyAngleY: 'FaceAngleY',
  BodyAngleZ: 'FaceAngleZ',
  EyeLOpen: 'EyeOpenLeft',
  EyeROpen: 'EyeOpenRight',
  EyeBallX: 'EyeLeftX',
  EyeBallY: 'EyeLeftY',
  EyeLSmile: 'MouthSmile',
  EyeRSmile: 'MouthSmile',
  BrowLY: 'BrowLeftY',
  BrowRY: 'BrowRightY',
  Breath: 'Breath',
  MouthOpenY: 'MouthOpen',
  MouthForm: 'MouthSmile',
  MouthX: 'MouthX',
  Cheek: 'cheekPuff',
  TongueOut: 'tongueOut',
  JawOpen: 'jawOpen',
  MouthPucker: 'mouthPucker',
  MouthFunnel: 'mouthFunnel',
  MouthShrug: 'mouthShrugLower',
  MouthPress: 'mouthPressLeft',
  MouthStretch: 'mouthStretchLeft',
  MouthClose: 'mouthClose',
  JawForward: 'jawForward',
}
const normalize = (s: string) =>
  s
    .replace(/^param/i, '')
    .replaceAll('_', '')
    .toLowerCase()
const aliases = new Map(Object.entries(pairs).map(([id, v]) => [normalize(id), v]))
export function autoMapping(parameters: Parameter[], inputs: string[]) {
  const names = new Map(inputs.map((input) => [normalize(input), input]))
  return Object.fromEntries(
    parameters.map((p) => {
      const key = normalize(p.id)
      const input = names.get(key) || aliases.get(key) || ''
      let low = p.min,
        high = p.max
      if (input.startsWith('EyeOpen')) {
        low = 0
        high = Math.min(1, high)
      }
      if (input === 'MouthSmile' && key === 'mouthform') low = Math.max(0, low)
      if (key.startsWith('bodyangle')) {
        low *= 0.47
        high *= 0.47
      }
      if (key.startsWith('angle')) {
        low = Math.max(low, -30)
        high = Math.min(high, 30)
      }
      return [p.id, { input, low, high }]
    }),
  )
}
export function rangeOf(input: string): [number, number] {
  if (input.startsWith('FaceAngle')) return [-30, 30]
  if (/^Hand(Left|Right)Position/.test(input)) return [-10, 10]
  if (/^Hand(Left|Right)Angle/.test(input)) return [-90, 90]
  if (/^(FacePosition|Eye(Left|Right)|MouthX|Mouse)/.test(input)) return [-1, 1]
  return [0, 1]
}
export function drive(
  parameters: Parameter[],
  mappings: Record<string, Mapping>,
  inputs: Values,
  custom: Record<string, [number, number]>,
  prior: Values,
  dt: number,
  smoothing: number,
): Values {
  const values: Values = Object.create(null)
  const alpha = smoothing === 0 ? 1 : 1 - Math.exp(-dt / (0.005 + smoothing * smoothing * 0.43))
  for (const p of parameters) {
    const m = mappings[p.id]
    let target = p.default
    if (m && m.input && Number.isFinite(inputs[m.input])) {
      const [min, max] = Object.hasOwn(custom, m.input) ? custom[m.input] : rangeOf(m.input)
      const t = clamp((inputs[m.input] - min) / (max - min || 1))
      target = m.low + t * (m.high - m.low)
    }
    const prev = prior[p.id] ?? target
    values[p.id] = clamp(m?.manual ?? prev + (target - prev) * alpha, p.min, p.max)
  }
  return values
}

export function idleInputs(time: number, settings: Settings, x: number, y: number): Values {
  const breath = settings.idle ? 0.5 - 0.5 * Math.cos(time * 1.9) : 0
  const blinkCycle = time % 8.6
  const blink = settings.autoBlink
    ? clamp(Math.min(Math.abs(blinkCycle - 3.1), Math.abs(blinkCycle - 7.55)) * 8)
    : 1
  const gazeX = settings.followMouse ? x : 0,
    gazeY = settings.followMouse ? y : 0
  return {
    FaceAngleX: (settings.idle ? Math.sin(time * 0.85) * 3 : 0) + gazeX * 17,
    FaceAngleY: (settings.idle ? Math.sin(time * 1.4) * 1.8 : 0) + gazeY * 12,
    FaceAngleZ: settings.idle ? Math.sin(time * 0.92) * 2.3 : 0,
    FacePositionX: 0,
    FacePositionY: 0,
    FacePositionZ: 0,
    Breath: breath,
    EyeOpenLeft: blink,
    EyeOpenRight: blink,
    EyeLeftX: gazeX,
    EyeRightX: gazeX,
    EyeLeftY: gazeY,
    EyeRightY: gazeY,
    BrowLeftY: 0.5,
    BrowRightY: 0.5,
    Brows: 0.5,
    MouthSmile: 0.15,
    MouthOpen: 0,
    MouthX: 0,
    MouseX: x,
    MouseY: y,
  }
}

export function motionPose(name: string, elapsed: number) {
  const phase = 2 * Math.PI * ((elapsed / (duration[name] || 1)) % 1)
  const wave = Math.sin(phase)
  const t = 0.5 - 0.5 * Math.cos(phase)
  switch (name) {
    case 'Nod':
      return { pitch: -18 * wave * wave, yaw: 0, tilt: 0, rise: 1.2 * wave * wave }
    case 'Shake':
      return { pitch: 0, yaw: 26 * Math.sin(2 * phase) * Math.sin(phase / 2), tilt: 5 * wave, rise: 0 }
    case 'Bounce':
      return { pitch: 5 * wave, yaw: 0, tilt: -5 * wave, rise: -8 * wave * wave }
    case 'Sway':
      return { pitch: 3 * t, yaw: 11 * wave, tilt: 12 * wave, rise: -2 * t }
    default:
      return { pitch: 0, yaw: 0, tilt: 0, rise: 0 }
  }
}

export function adjustInputs(inputs: Values, settings: Settings, motion: ReturnType<typeof motionPose>) {
  const sign = settings.mirrorTracking ? -1 : 1
  for (const key of [
    'FaceAngleX',
    'FaceAngleY',
    'FaceAngleZ',
    'FacePositionX',
    'FacePositionY',
    'FacePositionZ',
    'EyeLeftX',
    'EyeRightX',
    'EyeLeftY',
    'EyeRightY',
  ]) {
    inputs[key] *= settings.sensitivity * (key.endsWith('Y') || key === 'FacePositionZ' ? 1 : sign)
  }
  if (settings.mirrorTracking) {
    for (const key of ['EyeOpenLeft', 'BrowLeftY', 'EyeLeftX', 'EyeLeftY']) {
      const other = key.replace('Left', 'Right')
      ;[inputs[key], inputs[other]] = [inputs[other], inputs[key]]
    }
  }
  inputs.FaceAngleX += motion.yaw
  inputs.FaceAngleY += motion.pitch
  inputs.FaceAngleZ += motion.tilt
  inputs.MouthOpen = Math.max(inputs.MouthOpen ?? 0, inputs.VoiceVolume ?? 0)
}

// Expressions layer over the tracked parameters. Unknown IDs on imported rigs are ignored.
export function applyExpression(name: string, v: Values) {
  function set(id: string, value: number) {
    if (Object.hasOwn(v, id)) v[id] = value
  }
  function eyes(left: number, right = left) {
    set('ParamEyeLOpen', left)
    set('ParamEyeROpen', right)
  }
  function brows(y: number) {
    set('ParamBrowLY', y)
    set('ParamBrowRY', y)
  }
  function mouth(form: number, open = 0) {
    set('ParamMouthForm', form)
    set('ParamMouthOpenY', Math.max(v.ParamMouthOpenY ?? 0, open))
  }
  switch (name) {
    case 'Happy':
      mouth(1, 0.22)
      brows(0.35)
      eyes(0.78)
      set('ParamCheek', 0.6)
      break
    case 'Wink':
      eyes(0, 1)
      mouth(1)
      set('ParamAngleZ', -10)
      break
    case 'Surprise':
      eyes(1.25)
      brows(1)
      mouth(-0.18, 0.95)
      break
    case 'Sleepy':
      eyes(0.16)
      brows(-0.42)
      set('ParamAngleZ', 13)
      break
    case 'Angry':
      brows(-1)
      eyes(0.7)
      mouth(-1)
      set('ParamBrowLForm', -1)
      set('ParamBrowRForm', -1)
      break
    case 'Sad':
      brows(0.65)
      eyes(0.58)
      mouth(-1)
      set('ParamAngleY', -10)
      break
    case 'Blush':
      set('ParamCheek', 1)
      mouth(0.76)
      brows(0.25)
      set('ParamAngleX', -13)
      set('ParamEyeBallX', -0.68)
      break
  }
}
