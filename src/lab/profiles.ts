import { compile } from './formula.ts'
import type { Curve, Output, Profile } from './types.ts'

export const blendShapes: string[] = [
  'browDownLeft', 'browDownRight', 'browInnerUp', 'browOuterUpLeft', 'browOuterUpRight',
  'cheekPuff', 'cheekSquintLeft', 'cheekSquintRight', 'eyeBlinkLeft', 'eyeBlinkRight',
  'eyeLookDownLeft', 'eyeLookDownRight', 'eyeLookInLeft', 'eyeLookInRight',
  'eyeLookOutLeft', 'eyeLookOutRight', 'eyeLookUpLeft', 'eyeLookUpRight',
  'eyeSquintLeft', 'eyeSquintRight', 'eyeWideLeft', 'eyeWideRight',
  'jawForward', 'jawLeft', 'jawOpen', 'jawRight', 'mouthClose',
  'mouthDimpleLeft', 'mouthDimpleRight', 'mouthFrownLeft', 'mouthFrownRight',
  'mouthFunnel', 'mouthLeft', 'mouthLowerDownLeft', 'mouthLowerDownRight',
  'mouthPressLeft', 'mouthPressRight', 'mouthPucker', 'mouthRight',
  'mouthRollLower', 'mouthRollUpper', 'mouthShrugLower', 'mouthShrugUpper',
  'mouthSmileLeft', 'mouthSmileRight', 'mouthStretchLeft', 'mouthStretchRight',
  'mouthUpperUpLeft', 'mouthUpperUpRight', 'noseSneerLeft', 'noseSneerRight', 'tongueOut',
]

function output(name: string, formula: string, min = 0, max = 1, neutral = 0): Output {
  return { name, formula, min, max, default: neutral, delay: 0, smoothing: 0, enabled: true }
}

const mouth = [
  output('MouthOpen', 'max(VoiceVolume, (jawOpen - mouthClose * 0.9) * 1.35)'),
  output('MouthSmile', '(mouthSmileLeft + mouthSmileRight) * 0.6'),
  output('MouthX', 'mouthLeft - mouthRight + (jawLeft - jawRight) * 0.3', -1),
  output('MouthForm', '(mouthSmileLeft + mouthSmileRight - mouthFrownLeft - mouthFrownRight) / 2', -1),
  output('MouthPucker', 'max(mouthPucker, mouthFunnel * 0.7)'),
  output('MouthStretch', '(mouthStretchLeft + mouthStretchRight + mouthDimpleLeft + mouthDimpleRight) / 2 - MouthPucker', -1),
  output('MouthPress', 'max(mouthPressLeft, mouthPressRight, mouthClose - jawOpen)'),
  output('MouthShrug', 'mouthShrugLower - mouthShrugUpper', -1),
  output('MouthFunnel', 'mouthFunnel * (1 - MouthPress)'),
  output('MouthRoll', 'mouthRollLower - mouthRollUpper', -1),
  output('JawForward', 'jawForward'),
  output('JawX', 'jawLeft - jawRight', -1),
  output('TongueOut', 'tongueOut'),
  output('CheekPuff', 'cheekPuff'),
]

export const builtins: Profile[] = [
  { name: 'Standard', curves: {}, outputs: [] },
  { name: 'ARKit', curves: {}, outputs: blendShapes.map(key => output(key, key)) },
  { name: 'Advanced mouth', curves: {}, outputs: mouth },
  {
    name: 'VBridger style', curves: {}, outputs: [
      ...mouth,
      ...['Left', 'Right'].flatMap(side => [
        output('EyeOpen' + side, '1 - eyeBlink' + side + ' + eyeWide' + side + ' * 0.5', 0, 1.5, 1),
        output('EyeSmile' + side, 'max(eyeSquint' + side + ', cheekSquint' + side + ')'),
        output('Brow' + side + 'Form', 'browInnerUp - browOuterUp' + side, -1),
        output('NoseSneer' + side, 'noseSneer' + side),
      ]),
      output('CheekSmile', '(EyeSmileLeft + EyeSmileRight) / 2 * MouthSmile'),
    ],
  },
]

export function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw Error(message)
}

const between = (value: unknown, min = -1e6, max = 1e6): value is number =>
  typeof value === 'number' && value >= min && value <= max

export function validKey(name: unknown): name is string {
  return typeof name === 'string' && /^[A-Za-z_]\w{0,63}$/.test(name)
    && !(name in Object.prototype) && name !== 'pi' && name !== 'e' && name !== 'prototype'
}

function timing(data: Record<string, unknown>) {
  const { delay, smoothing } = data
  check(between(delay, 0, 2000) && between(smoothing, 0, 1), 'Invalid delay or smoothing')
  return { delay, smoothing }
}

// Rebuild from known fields so that imports cannot change settings or connections.
export function readProfile(value: unknown, editing = false): Profile {
  check(object(value) && typeof value.name === 'string' && value.name.trim()
    && value.name.length <= 100, 'Enter a profile name of 1–100 characters')
  check(object(value.curves) && Object.keys(value.curves).length <= 256, 'Invalid input curves')
  const curves: Record<string, Curve> = {}
  for (const [key, data] of Object.entries(value.curves)) {
    check(validKey(key) && object(data), 'Invalid curve name')
    const { points, invert, gain, offset } = data
    check(Array.isArray(points) && points.length >= 2 && points.length <= 128 &&
      points.every((p, i) => Array.isArray(p) && p.length === 2 && between(p[0], 0, 1)
        && between(p[1], 0, 1) && (!i || p[0] > points[i - 1][0])), 'Invalid curve points for ' + key)
    check(typeof invert === 'boolean' && between(gain) && between(offset), 'Invalid curve for ' + key)
    curves[key] = { ...timing(data), invert, gain, offset, points: points.map(([x, y]) => [x, y]) }
  }
  check(Array.isArray(value.outputs) && value.outputs.length <= 128, 'Expected up to 128 outputs')
  const used = new Set<string>()
  const outputs = value.outputs.map(data => {
    check(object(data), 'Invalid output')
    const { name, formula, enabled, min, max, default: neutral } = data
    check(validKey(name) && !used.has(name), 'Use unique output identifiers of 1–64 characters')
    used.add(name)
    check(typeof formula === 'string' && formula.length <= 1024 && typeof enabled === 'boolean',
      'Invalid formula or enabled flag for ' + name)
    check(between(min) && between(max) && min < max && between(neutral, min, max),
      'Check minimum, default and maximum for ' + name)
    if (!editing) compile(formula)
    return { name, formula, min, max, default: neutral, ...timing(data), enabled }
  })
  return { name: value.name.trim(), curves, outputs }
}
