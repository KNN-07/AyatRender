import { rangeOf, sourceNames } from '../animation.ts'
import { clamp, compile } from './formula.ts'
import { blendShapes, object } from './profiles.ts'
import type { Curve, Profile, Signals } from './types.ts'

export const inputNames = [...new Set([...blendShapes, ...sourceNames])]
const neutral: Signals = Object.fromEntries(inputNames.map(name => [name,
  name.startsWith('EyeOpen') ? 1 : name.startsWith('Brow') ? 0.5 : 0]))
const shapes = new Set(blendShapes)
const signed = (x: number) => clamp(x, -1, 1)
const axes = ['X', 'Y', 'Z']
const sides = ['Left', 'Right']

export function readFrame(data: Record<string, unknown>): Signals | undefined {
  function vector(v: unknown): v is number[] {
    return Array.isArray(v) && v.length === 3 && v.every(n => Number.isFinite(n) && Math.abs(n) <= 1e4)
  }
  const { rotation, position, blendShapes: coefficients } = data
  if (data.face !== true || !vector(rotation) || !vector(position) || !object(coefficients)) return
  const sample: Signals = {}
  for (const key of blendShapes) {
    const coefficient = coefficients[key] ?? 0
    if (typeof coefficient !== 'number' || !Number.isFinite(coefficient)) return
    sample[key] = clamp(coefficient)
  }
  for (const [i, axis] of axes.entries()) {
    sample['FaceAngle' + axis] = rotation[i]
    sample['FacePosition' + axis] = position[i]
  }
  return sample
}

function phoneInputs(sample: Signals, center?: Signals) {
  const values: Signals = {}
  for (const axis of axes) {
    const angle = 'FaceAngle' + axis, position = 'FacePosition' + axis
    const delta = sample[angle] - (center?.[angle] ?? 0)
    values[angle] = delta - 360 * Math.round(delta / 360)
    // The companion sends metres. Match the webcam's 20 cm XY and 30 cm Z travel.
    values[position] = signed((sample[position] - (center?.[position] ?? 0)) / (axis === 'Z' ? 0.3 : 0.2))
  }
  for (const name of blendShapes) {
    const base = center?.[name] ?? 0
    values[name] = clamp((sample[name] - base) / Math.max(0.01, 1 - base))
  }
  return values
}

function mapFace(s: Signals) {
  s.MouthOpen = clamp(s.jawOpen - s.mouthClose)
  s.MouthSmile = clamp((s.mouthSmileLeft + s.mouthSmileRight) / 2)
  s.MouthX = signed(s.mouthLeft - s.mouthRight)
  for (const side of sides) {
    s['EyeOpen' + side] = clamp(1 - s['eyeBlink' + side] + s['eyeWide' + side] / 2)
    s['Eye' + side + 'X'] = signed((s['eyeLookOut' + side] - s['eyeLookIn' + side]) * (side === 'Left' ? 1 : -1))
    s['Eye' + side + 'Y'] = signed(s['eyeLookUp' + side] - s['eyeLookDown' + side])
    s['Brow' + side + 'Y'] = clamp(0.5 + (s.browInnerUp + s['browOuterUp' + side] - s['browDown' + side]) / 2)
  }
  s.Brows = (s.BrowLeftY + s.BrowRightY) / 2
}

function interpolate(points: Curve['points'], x: number) {
  if (x <= points[0][0]) return points[0][1]
  for (let i = 1; i < points.length; i++) {
    const [x1, y1] = points[i]
    if (x <= x1) {
      const [x0, y0] = points[i - 1]
      return y0 + (y1 - y0) * (x - x0) / (x1 - x0)
    }
  }
  return points[points.length - 1][1]
}

function curveValue(value: number, curve: Curve, [min, max]: number[]) {
  const y = interpolate(curve.points, (value - min) / (max - min))
  const mapped = min + (curve.invert ? 1 - y : y) * (max - min)
  return mapped * curve.gain + curve.offset
}

class Filter {
  private samples: [number, number][] = []
  private last = -Infinity
  private previous = 0

  apply(value: number, now: number, delay: number, smoothing: number) {
    if (delay) {
      const samples = this.samples
      const target = now - delay
      samples.push([now, value])
      // Keep one point before the target and interpolate even at irregular frame rates.
      while (samples.length > 1 && (samples[1][0] <= target || samples.length > 1024)) samples.shift()
      value = target <= samples[0][0] || samples.length === 1 ? samples[0][1]
        : interpolate(samples, target)
    }
    if (smoothing > 0) {
      const alpha = -Math.expm1(-(now - this.last) / (500 * smoothing ** 2))
      this.previous += (value - this.previous) * alpha
      this.last = now
      return this.previous
    }
    return value
  }
}

export function processor(profile: Profile) {
  const curves = Object.entries(profile.curves).map(([name, curve]) =>
    ({ name, curve, range: rangeOf(name), filter: new Filter() }))
  const outputs = profile.outputs.filter(o => o.enabled).map(output => {
    let run, error
    try { run = compile(output.formula) }
    catch (e) { error = (e as Error).message }
    return { output, run, error, filter: new Filter() }
  })

  return (inputs: Signals, now: number, phone?: Signals, center?: Signals) => {
    const raw = { ...neutral, ...inputs }
    if (phone) {
      Object.assign(raw, phoneInputs(phone, center))
      mapFace(raw)
    } else {
      // Approximate the common coefficients for sources supplying only VTS inputs.
      raw.jawOpen = inputs.jawOpen ?? clamp(raw.MouthOpen)
      for (const side of sides) {
        raw['mouthSmile' + side] = inputs['mouthSmile' + side] ?? clamp(raw.MouthSmile)
        raw['eyeBlink' + side] = inputs['eyeBlink' + side] ?? clamp(1 - raw['EyeOpen' + side])
      }
    }
    const values = { ...raw }
    for (const { name, curve, range, filter } of curves) {
      if (!shapes.has(name)) continue
      values[name] = filter.apply(curveValue(raw[name], curve, range), now, curve.delay, curve.smoothing)
    }
    if (phone && curves.length) mapFace(values)
    for (const { name, curve, range, filter } of curves) {
      if (shapes.has(name) || !Object.hasOwn(values, name)) continue
      values[name] = filter.apply(curveValue(values[name], curve, range), now, curve.delay, curve.smoothing)
    }

    const results: Signals = {}, errors: Record<string, string> = {}
    for (const { output, run, error, filter } of outputs) {
      const { name, min, max, delay, smoothing } = output
      let result = output.default
      if (run) {
        try { result = filter.apply(clamp(run(values), min, max), now, delay, smoothing) }
        catch (e) { errors[name] = (e as Error).message }
      } else errors[name] = error!
      results[name] = values[name] = result
    }
    return { values, raw, results, errors }
  }
}

export function vmcValues(values: Signals, profile: Profile) {
  const normalized: Signals = {}
  let count = 0
  for (const { enabled, name, min, max } of profile.outputs) {
    if (!enabled || !Number.isFinite(values[name])) continue
    normalized[name] = clamp((values[name] - min) / (max - min))
    count++
  }
  for (const name of blendShapes) {
    if (count >= 128) break
    if (Object.hasOwn(normalized, name) || !Number.isFinite(values[name])) continue
    normalized[name] = clamp(values[name])
    count++
  }
  return normalized
}
