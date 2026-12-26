import { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import {
  Activity, ArrowDown, ArrowLeft, ArrowUp, Check, ChevronRight, Copy, CopyPlus, Crosshair, Download, Eye, EyeOff, FlipHorizontal2, Plus,
  Radio, Redo2, RotateCcw, Save, ScanFace, Search, Send, Sigma, SlidersHorizontal, Smartphone, Trash2,
  TriangleAlert, Undo2, Upload, Usb, Wifi, X, Layers,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { rangeOf } from '../animation'
import { compile } from './formula'
import { useStudio } from '../studio'
import { getLabState, lab, useLab } from './index'
import { builtins, validKey } from './profiles'
import type { Curve, LabSettings, LabState, Output, Profile, Signals, Source, Transport } from './types'
import './lab.css'

type Tab = 'connect' | 'inputs' | 'outputs' | 'send' | 'profiles'
type Edit = (change: (profile: Profile) => Profile, key?: string) => void

const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(high, n))
const round = (n: number, places = 3) => Number(n.toFixed(places))

function format(n: number | undefined) {
  if (n === undefined || !Number.isFinite(n)) return '–'
  const size = Math.abs(n)
  const text = n.toFixed(size >= 100 ? 0 : size >= 10 ? 1 : 2)
  return /^-0(\.0+)?$/.test(text) ? text.slice(1) : text
}

/* Signals */

const groups = ['Head', 'Eyes', 'Brows', 'Mouth', 'Cheeks and nose', 'Hands', 'Voice', 'Other'] as const
type Group = typeof groups[number]

function groupOf(name: string): Group {
  if (/^(hand|bothhands)/i.test(name)) return 'Hands'
  if (/^(voice|mic|volume)/i.test(name)) return 'Voice'
  if (/brow/i.test(name)) return 'Brows'
  if (/^(face(angle|position)|head)/i.test(name)) return 'Head'
  if (/eye/i.test(name)) return 'Eyes'
  if (/^(jaw|mouth|tongue)/i.test(name)) return 'Mouth'
  if (/^(cheek|nose)/i.test(name)) return 'Cheeks and nose'
  return 'Other'
}

const isBuiltin = (name: string) => builtins.some(preset => preset.name === name)

const identity: Curve = { points: [[0, 0], [1, 1]], delay: 0, smoothing: 0, gain: 1, offset: 0, invert: false }

const shapes: [string, [number, number][]][] = [
  ['Linear', [[0, 0], [1, 1]]],
  ['Gentle start', [[0, 0], [0.35, 0.12], [0.7, 0.48], [1, 1]]],
  ['Quick start', [[0, 0], [0.3, 0.52], [0.65, 0.88], [1, 1]]],
  ['S curve', [[0, 0], [0.25, 0.1], [0.5, 0.5], [0.75, 0.9], [1, 1]]],
  ['Dead zone', [[0, 0], [0.12, 0], [0.9, 1], [1, 1]]],
]

function interpolate(points: [number, number][], x: number) {
  if (!points.length) return x
  if (x <= points[0][0]) return points[0][1]
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1], [bx, by] = points[i]
    if (x <= bx) return bx === ax ? by : ay + (by - ay) * (x - ax) / (bx - ax)
  }
  return points[points.length - 1][1]
}

// Curves map the input's natural range. Gain and offset then apply in its own units.
function shape(curve: Curve, value: number, [min, max]: [number, number]) {
  const y = interpolate(curve.points, (value - min) / (max - min))
  return (min + (curve.invert ? 1 - y : y) * (max - min)) * curve.gain + curve.offset
}

function mirrorOf(name: string) {
  if (/Left/.test(name)) return name.replace(/Left/, 'Right')
  if (/Right/.test(name)) return name.replace(/Right/, 'Left')
  return ''
}

/* Small controls */

function useFlash(): [boolean, () => void] {
  const [on, setOn] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  return [on, () => {
    setOn(true)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setOn(false), 1800)
  }]
}

function Switch({ label, name, checked, onChange, hide }: { label: string; name?: string; checked: boolean; onChange: (on: boolean) => void; hide?: boolean }) {
  return (
    <label className="fl-switch">
      <input type="checkbox" role="switch" checked={checked} aria-label={name ?? (hide ? label : undefined)}
        onChange={event => onChange(event.target.checked)} />
      <i aria-hidden="true" />
      {!hide && <span>{label}</span>}
    </label>
  )
}

function NumberField({ value, onChange, min = -1e6, max = 1e6, step = 0.01, label, unit }: {
  value: number; onChange: (value: number) => void; min?: number; max?: number; step?: number; label: string; unit?: string
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const commit = (text: string) => {
    const next = Number(text)
    if (text.trim() && Number.isFinite(next)) onChange(clamp(next, min, max))
    setDraft(null)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') commit(event.currentTarget.value)
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    event.preventDefault()
    const base = draft === null || !Number.isFinite(Number(draft)) ? value : Number(draft)
    const direction = event.key === 'ArrowUp' ? 1 : -1
    onChange(round(clamp(base + direction * step * (event.shiftKey ? 10 : 1), min, max)))
    setDraft(null)
  }
  return (
    <span className="fl-number">
      <input type="text" inputMode="decimal" aria-label={unit ? `${label}, ${unit}` : label} value={draft ?? String(round(value))}
        onChange={event => setDraft(event.target.value)} onKeyDown={onKeyDown}
        onFocus={event => event.target.select()} onBlur={() => draft !== null && commit(draft)} />
      {unit && <span aria-hidden="true">{unit}</span>}
    </span>
  )
}

function Slider({ label, value, reset, min, max, step, unit, onChange }: {
  label: string; value: number; reset: number; min: number; max: number; step: number; unit?: string; onChange: (value: number) => void
}) {
  const fill = clamp((value - min) / (max - min), 0, 1) * 100
  const origin = clamp((reset - min) / (max - min), 0, 1) * 100
  const style = { '--from': `${Math.min(fill, origin)}%`, '--to': `${Math.max(fill, origin)}%` } as CSSProperties
  return (
    <div className="fl-slider">
      <span>{label}</span>
      <input type="range" aria-label={label} min={min} max={max} step={step} value={clamp(value, min, max)} style={style}
        title="Double-click to reset" onDoubleClick={() => onChange(reset)}
        onChange={event => onChange(Number(event.target.value))} />
      <NumberField label={`${label} value`} value={value} onChange={onChange} step={step} unit={unit}
        min={label === 'Smoothing' || label === 'Delay' ? min : undefined}
        max={label === 'Smoothing' || label === 'Delay' ? max : undefined} />
    </div>
  )
}

function Meter({ value, min, max }: { value: number | undefined; min: number; max: number }) {
  const span = max - min || 1
  const zero = clamp(-min / span, 0, 1)
  const at = clamp(((value ?? 0) - min) / span, 0, 1)
  const style = { left: `${Math.min(zero, at) * 100}%`, width: `${Math.abs(at - zero) * 100}%` }
  return <span className="fl-meter" aria-hidden="true"><i style={style} />{zero > 0 && zero < 1 && <b style={{ left: `${zero * 100}%` }} />}</span>
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, flash] = useFlash()
  const [failed, setFailed] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setFailed(false)
      flash()
    } catch {
      setFailed(true)
    }
  }
  return (
    <button type="button" className="fl-icon" onClick={copy} aria-label={failed ? 'Copy failed. Select the text to copy it.' : done ? 'Copied' : label}
      title={failed ? 'Copy failed. Select the text to copy it.' : label}>
      {failed ? <TriangleAlert size={15} /> : done ? <Check size={15} /> : <Copy size={15} />}
    </button>
  )
}

function Command({ text }: { text: string }) {
  return <span className="fl-command"><code>{text}</code><CopyButton text={text} label={`Copy ${text}`} /></span>
}

/* Rolling plot of the last six seconds. Sampled on every lab update. */

function Trace({ tick, values, min, max, label }: { tick: Signals; values: (number | undefined)[]; min: number; max: number; label: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const history = useRef<{ time: number; values: (number | undefined)[] }[]>([])
  useEffect(() => {
    const node = canvas.current
    const context = node?.getContext('2d')
    if (!node || !context) return
    const now = performance.now()
    const samples = history.current
    samples.push({ time: now, values })
    while (samples.length > 1 && samples[1].time < now - 6000) samples.shift()
    const ratio = devicePixelRatio || 1
    const width = node.clientWidth, height = node.clientHeight
    if (node.width !== Math.round(width * ratio)) node.width = Math.round(width * ratio)
    if (node.height !== Math.round(height * ratio)) node.height = Math.round(height * ratio)
    context.setTransform(ratio, 0, 0, ratio, 0, 0)
    context.clearRect(0, 0, width, height)
    const y = (value: number) => height - 5 - clamp((value - min) / (max - min || 1), 0, 1) * (height - 10)
    if (min < 0 && max > 0) {
      context.fillStyle = '#3b3b42'
      context.fillRect(0, Math.round(y(0)), width, 1)
    }
    const styles = getComputedStyle(node)
    const colors = values.length > 1 ? ['--fl-sky', '--fl-accent'] : ['--fl-accent']
    colors.forEach((color, index) => {
      context.beginPath()
      let started = false
      for (const sample of samples) {
        const value = sample.values[index]
        if (value === undefined) { started = false; continue }
        const x = width - (now - sample.time) / 6000 * width
        if (started) context.lineTo(x, y(value))
        else context.moveTo(x, y(value))
        started = true
      }
      context.strokeStyle = styles.getPropertyValue(color)
      context.lineWidth = 1.6
      context.lineJoin = 'round'
      context.stroke()
    })
  }, [tick])
  return <canvas ref={canvas} className="fl-trace" role="img" aria-label={label} />
}

/* Face preview: a depth-sensor dot field laid over a parametric face. */

type Face = {
  yaw: number; pitch: number; roll: number; x: number; y: number; z: number
  eyeL: number; eyeR: number; gazeXL: number; gazeXR: number; gazeYL: number; gazeYR: number
  browL: number; browR: number; innerL: number; innerR: number
  jaw: number; smileL: number; smileR: number; shift: number; pucker: number; funnel: number; puff: number; sneer: number; tongue: number
}
const rest: Face = {
  yaw: 0, pitch: 0, roll: 0, x: 0, y: 0, z: 0, eyeL: 1, eyeR: 1, gazeXL: 0, gazeXR: 0, gazeYL: 0, gazeYR: 0,
  browL: 0, browR: 0, innerL: 0, innerR: 0, jaw: 0, smileL: 0, smileR: 0, shift: 0, pucker: 0, funnel: 0, puff: 0, sneer: 0, tongue: 0,
}

function faceFrom(signals: Signals): Face {
  const find = (...names: string[]) => {
    for (const name of names) if (Number.isFinite(signals[name])) return signals[name]
    return undefined
  }
  const get = (...names: string[]) => find(...names) ?? 0
  const side = (name: 'Left' | 'Right') => {
    const outward = name === 'Left' ? 1 : -1
    const blink = find('eyeBlink' + name)
    const brow = find(`Brow${name}Y`, 'Brows')
    const raise = brow === undefined ? get('browOuterUp' + name) + get('browInnerUp') - get('browDown' + name) : 2 * brow - 1
    const tilt = 0.5 * (get('browInnerUp') - get('browOuterUp' + name))
    const smile = find('mouthSmile' + name)
    return {
      open: find('EyeOpen' + name) ?? (blink === undefined ? 1 : 1 - blink + 0.3 * get('eyeWide' + name)),
      gazeX: find(`Eye${name}X`) ?? outward * (get('eyeLookOut' + name) - get('eyeLookIn' + name)),
      gazeY: find(`Eye${name}Y`) ?? get('eyeLookUp' + name) - get('eyeLookDown' + name),
      brow: raise - tilt, inner: raise + tilt,
      smile: smile === undefined ? find('MouthForm') ?? get('MouthSmile') : smile - 0.8 * get('mouthFrown' + name) + 0.2 * get('mouthStretch' + name),
    }
  }
  const left = side('Left'), right = side('Right')
  return {
    yaw: get('FaceAngleX'), pitch: get('FaceAngleY'),
    roll: get('FaceAngleZ'),
    x: get('FacePositionX'), y: get('FacePositionY'), z: get('FacePositionZ'),
    eyeL: left.open, eyeR: right.open, gazeXL: left.gazeX, gazeXR: right.gazeX, gazeYL: left.gazeY, gazeYR: right.gazeY,
    browL: left.brow, browR: right.brow, innerL: left.inner, innerR: right.inner, smileL: left.smile, smileR: right.smile,
    jaw: find('MouthOpen') ?? Math.max(0, get('jawOpen') - get('mouthClose')),
    shift: find('MouthX') ?? get('mouthLeft') - get('mouthRight'),
    pucker: get('mouthPucker', 'MouthPucker'), funnel: get('mouthFunnel', 'MouthFunnel'), puff: get('cheekPuff', 'CheekPuff'),
    sneer: (get('noseSneerLeft') + get('noseSneerRight')) / 2, tongue: get('tongueOut', 'TongueOut'),
  }
}

const bump = (x: number, y: number, w: number, h: number) => Math.exp(-(x * x) / (w * w) - (y * y) / (h * h))
const halfWidth = (y: number) => y > -0.1
  ? Math.sqrt(Math.max(0, 1 - ((y + 0.1) / 1.38) ** 2.4)) * 0.98
  : Math.max(0, 1 - (Math.abs(y + 0.1) / 1.2) ** 2.1) ** 0.62 * 0.98

function depth(x: number, y: number) {
  const width = halfWidth(y)
  const dome = width > 0.01 ? Math.sqrt(Math.max(0, 1 - (x / width) ** 2)) * width : 0
  return 0.78 * dome
    + 0.3 * bump(x, y + 0.2, 0.15, 0.14) + 0.17 * bump(x, y - 0.1, 0.1, 0.3)
    - 0.13 * (bump(x - 0.38, y - 0.24, 0.2, 0.13) + bump(x + 0.38, y - 0.24, 0.2, 0.13))
    + 0.07 * bump(x, y - 0.5, 0.65, 0.13) + 0.09 * bump(x, y + 0.6, 0.3, 0.13) + 0.1 * bump(x, y + 1.02, 0.25, 0.16)
}

function regionOf(x: number, y: number): Group {
  const side = Math.abs(x)
  if (y < -0.4 && side < 0.46) return 'Mouth'
  if (y > 0.4 && y < 0.72 && side < 0.72) return 'Brows'
  if (y > 0.06 && y <= 0.4 && side > 0.14 && side < 0.66) return 'Eyes'
  if (y >= -0.4 && y < 0.1) return 'Cheeks and nose'
  return 'Head'
}

const dots = (() => {
  const list: { x: number; y: number; z: number; region: Group }[] = []
  for (let row = 0; row < 37; row++) {
    for (let column = 0; column < 30; column++) {
      const y = -1.27 + row * 0.07
      const x = -1 + (column + (row % 2) / 2) * 0.0685
      if (Math.abs(x) < halfWidth(y) - 0.02) list.push({ x, y, z: depth(x, y), region: regionOf(x, y) })
    }
  }
  return list
})()

function drawFace(context: CanvasRenderingContext2D, width: number, height: number, face: Face, live: boolean, region: Group | null, tint: string, accent: string) {
  const yaw = clamp(face.yaw, -75, 75) * Math.PI / 180
  const pitch = clamp(face.pitch, -60, 60) * Math.PI / 180
  const roll = clamp(face.roll, -90, 90) * Math.PI / 180
  const jaw = clamp(face.jaw, 0, 1.2)
  const unit = Math.min(width / 2.35, height / 3) * (1 + clamp(face.z, -1, 1) * 0.12)
  const originX = width / 2 + clamp(face.x, -1, 1) * width * 0.1
  const originY = height / 2 - clamp(face.y, -1, 1) * height * 0.08
  const pivot = 0.35

  const project = (x: number, y: number, z: number) => {
    z -= pivot
    const x1 = x * Math.cos(yaw) + z * Math.sin(yaw), z1 = z * Math.cos(yaw) - x * Math.sin(yaw)
    const y2 = y * Math.cos(pitch) + z1 * Math.sin(pitch), z2 = z1 * Math.cos(pitch) - y * Math.sin(pitch)
    const x3 = x1 * Math.cos(roll) + y2 * Math.sin(roll), y3 = y2 * Math.cos(roll) - x1 * Math.sin(roll)
    const scale = 5 / (5 - z2)
    return { x: originX + x3 * scale * unit, y: originY - y3 * scale * unit, z: z2 }
  }
  const drop = (y: number) => y < -0.5 ? jaw * 0.3 * clamp((-0.5 - y) / 0.2, 0, 1) : 0
  const surface = (x: number, y: number, lift = 0.012) => project(x, y, depth(x, y) + lift)

  const mouthY = -0.6
  const half = clamp(0.29 + 0.05 * (face.smileL + face.smileR) - 0.15 * face.pucker - 0.09 * face.funnel, 0.08, 0.44)
  const gap = jaw * 0.31 + clamp(face.funnel, 0, 1) * 0.07

  context.clearRect(0, 0, width, height)
  for (const dot of dots) {
    let { x, y, z } = dot
    if (Math.abs(y - (mouthY - gap / 2)) < gap / 2 && Math.abs(x - face.shift * 0.08) < half * 0.82) continue
    const eye = x > 0 ? face.eyeL : face.eyeR
    if (((Math.abs(x) - 0.38) / 0.19) ** 2 + ((y - 0.24) / (0.03 + 0.09 * clamp(eye, 0, 1.3))) ** 2 < 1) continue
    if (dot.region === 'Brows') y += 0.07 * (x > 0 ? face.browL : face.browR)
    if (dot.region === 'Mouth') x += face.shift * 0.06
    const cheek = bump(Math.abs(x) - 0.55, y + 0.45, 0.25, 0.25)
    x += Math.sign(x) * cheek * face.puff * 0.1
    y += cheek * 0.07 * (x > 0 ? face.smileL : face.smileR) - drop(y)
    z += cheek * (0.1 * face.puff + 0.04 * (x > 0 ? face.smileL : face.smileR))
    const point = project(x, y, z)
    const near = clamp((point.z + 0.55) / 1.05, 0, 1)
    const picked = region === dot.region
    context.globalAlpha = (picked ? 0.4 : live ? 0.14 : 0.1) + near ** 1.5 * (picked ? 0.6 : live ? 0.62 : 0.3)
    context.fillStyle = picked ? accent : '#d9d3cc'
    context.beginPath()
    context.arc(point.x, point.y, (0.55 + near * 0.95) * (picked ? 1.25 : 1) * clamp(unit / 95, 0.62, 1.5), 0, 7)
    context.fill()
  }

  const line = live ? tint : '#8b8b93'
  context.globalAlpha = 1
  context.strokeStyle = line
  context.lineWidth = clamp(unit / 55, 1.1, 2.4)
  context.lineCap = context.lineJoin = 'round'
  const trace = (points: { x: number; y: number }[], closed = false) => {
    context.beginPath()
    points.forEach((point, index) => index ? context.lineTo(point.x, point.y) : context.moveTo(point.x, point.y))
    if (closed) context.closePath()
  }
  const steps = Array.from({ length: 17 }, (_, index) => index / 8 - 1)

  for (const side of [1, -1]) {
    const open = clamp(side > 0 ? face.eyeL : face.eyeR, 0, 1.3)
    const gazeX = clamp(side > 0 ? face.gazeXL : face.gazeXR, -1, 1), gazeY = clamp(side > 0 ? face.gazeYL : face.gazeYR, -1, 1)
    const lid = (t: number, high: number) => surface(side * 0.38 + t * 0.19, 0.24 + high * (1 - t * t))
    const upper = steps.map(t => lid(t, -0.03 + 0.12 * open)), lower = steps.map(t => lid(t, -0.03 - 0.03 * open))
    if (open > 0.12) {
      context.save()
      trace([...upper, ...lower.slice().reverse()], true)
      context.clip()
      const iris = surface(side * 0.38 + gazeX * 0.1, 0.25 + gazeY * 0.055)
      context.fillStyle = line
      context.beginPath()
      context.arc(iris.x, iris.y, unit * 0.068, 0, 7)
      context.fill()
      context.fillStyle = '#19191c'
      context.beginPath()
      context.arc(iris.x, iris.y, unit * 0.03, 0, 7)
      context.fill()
      context.restore()
    }
    trace(upper); context.stroke()
    context.globalAlpha = 0.55
    trace(lower); context.stroke()
    context.globalAlpha = 1
    const brow = side > 0 ? face.browL : face.browR, inner = side > 0 ? face.innerL : face.innerR
    trace([0, 0.2, 0.4, 0.6, 0.8, 1].map(t => surface(side * (0.17 + t * 0.44),
      0.47 + 0.07 * Math.sin(t * 2.4) + 0.09 * (inner * (1 - t) + brow * t))))
    context.stroke()
  }

  context.globalAlpha = 0.6
  trace([-0.13, -0.07, 0, 0.07, 0.13].map(x => surface(x, -0.31 + Math.abs(x) * 0.35 + 0.03 * clamp(face.sneer, 0, 1))))
  context.stroke()
  context.globalAlpha = 1

  const lip = (t: number, high: number) => {
    const corner = 0.1 * (t > 0 ? face.smileL : face.smileR) * Math.abs(t) ** 1.7
    const x = face.shift * 0.08 + t * half, y = mouthY + corner + high
    return project(x, y, depth(x, mouthY) + 0.015 + 0.08 * clamp(face.pucker + face.funnel, 0, 1) * (1 - t * t))
  }
  const arch = (t: number) => Math.sqrt(Math.max(0, 1 - t * t))
  const top = steps.map(t => lip(t, 0.012 * arch(t))), bottom = steps.map(t => lip(t, -gap * arch(t)))
  if (gap > 0.02) {
    context.fillStyle = '#121214'
    trace([...top, ...bottom.slice().reverse()], true)
    context.fill()
    if (face.tongue > 0.15) {
      context.fillStyle = line
      context.globalAlpha = 0.5
      trace(steps.map(t => lip(t * 0.5, -gap * (0.55 + 0.55 * clamp(face.tongue, 0, 1) * arch(t)))), true)
      context.fill()
      context.globalAlpha = 1
    }
  }
  trace(top); context.stroke()
  trace(bottom); context.stroke()
  context.globalAlpha = 0.5
  trace(steps.map(t => lip(t, 0.065 * arch(t) - 0.018 * bump(t, 0, 0.16, 1)))); context.stroke()
  trace(steps.map(t => lip(t, -gap * arch(t) - 0.08 * arch(t)))); context.stroke()
  context.globalAlpha = 1
}

function FacePreview({ signals, live, region, tint }: { signals: Signals; live: boolean; region: Group | null; tint: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const current = useRef<Face>({ ...rest })
  const target = useRef<Face>(rest)
  const look = useRef({ live, region, tint })
  const frame = useRef(0)

  const start = useCallback(() => {
    if (frame.current) return
    const paint = () => {
      frame.current = 0
      const node = canvas.current
      const context = node?.getContext('2d')
      if (!node || !context) return
      const width = node.clientWidth, height = node.clientHeight, ratio = devicePixelRatio || 1
      if (node.width !== Math.round(width * ratio) || node.height !== Math.round(height * ratio)) {
        node.width = Math.round(width * ratio)
        node.height = Math.round(height * ratio)
      }
      context.setTransform(ratio, 0, 0, ratio, 0, 0)
      let moving = false
      for (const key of Object.keys(rest) as (keyof Face)[]) {
        const distance = target.current[key] - current.current[key]
        if (Math.abs(distance) > 0.002) moving = true
        current.current[key] += distance * 0.45
      }
      const styles = getComputedStyle(node)
      const { live, region, tint } = look.current
      drawFace(context, width, height, current.current, live, region, styles.getPropertyValue(tint), styles.getPropertyValue('--fl-accent'))
      if (moving) frame.current = requestAnimationFrame(paint)
    }
    frame.current = requestAnimationFrame(paint)
  }, [])

  useEffect(() => {
    target.current = faceFrom(signals)
    look.current = { live, region, tint }
    start()
  }, [signals, live, region, tint, start])
  useEffect(() => {
    const observer = new ResizeObserver(start)
    if (canvas.current) observer.observe(canvas.current)
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame.current)
      frame.current = 0
    }
  }, [start])
  return <canvas ref={canvas} className="fl-face" role="img" aria-label={live ? 'Live face preview' : 'Face preview. No face tracked.'} />
}

function Monitor({ state, live, region }: { state: LabState; live: boolean; region: Group | null }) {
  const [view, setView] = useState<'raw' | 'outputs'>('raw')
  const [done, flash] = useFlash()
  // Outputs replace same-named inputs. Anything they leave out still reaches the avatar.
  const signals = useMemo(() => view === 'raw' ? state.raw : { ...state.raw, ...state.outputs }, [view, state.raw, state.outputs])
  const pose = [['Yaw', 'FaceAngleX'], ['Pitch', 'FaceAngleY'], ['Roll', 'FaceAngleZ']] as const
  return (
    <aside className="fl-monitor" aria-label="Live monitor">
      <div className="fl-stage">
        <FacePreview signals={signals} live={live} region={region} tint={view === 'raw' ? '--fl-sky' : '--fl-accent'} />
        <div className="fl-segment" role="group" aria-label="Preview source">
          <button type="button" aria-pressed={view === 'raw'} onClick={() => setView('raw')}>Input</button>
          <button type="button" aria-pressed={view === 'outputs'} onClick={() => setView('outputs')}>Output</button>
        </div>
        {!live && <p className="fl-stage-note">{phonePaired(state) ? 'Phone connected. No face in view.' : 'No face tracked. Showing idle motion.'}</p>}
      </div>
      <dl className="fl-pose">
        {pose.map(([label, name]) => (
          <div key={name}>
            <dt>{label}</dt>
            <dd>{live ? format(signals[name]) + '°' : '–'}</dd>
            <Meter value={live ? signals[name] : 0} min={-30} max={30} />
          </div>
        ))}
      </dl>
      <div className="fl-calibrate">
        <button type="button" className="fl-primary" disabled={!state.tracking} onClick={() => { lab.calibrate(); flash() }}>
          {done ? <Check size={16} /> : <Crosshair size={16} />}<span aria-live="polite">{done ? 'Neutral pose set' : 'Set neutral pose'}</span>
        </button>
        <button type="button" className="fl-icon" onClick={() => lab.resetCalibration()} aria-label="Clear neutral pose" title="Clear neutral pose"><RotateCcw size={16} /></button>
      </div>
      <p className="fl-hint">{state.tracking ? 'Look straight ahead with a relaxed face, then set neutral.' : 'Neutral pose is available while a phone is tracking. Calibrate your webcam in the main Tracking panel.'}</p>
    </aside>
  )
}

/* Connect */

const sources: { id: Source; name: string; detail: string; port: number; steps: string[] }[] = [
  { id: 'phone', name: 'AyatLink', detail: 'iPhone or iPad with TrueDepth camera', port: 8123, steps: [] },
  { id: 'ifacial', name: 'iFacialMocap', detail: 'iPhone or iPad', port: 49983, steps: ['Open iFacialMocap with normal UDP streaming on.'] },
  { id: 'facemotion', name: 'FaceMotion3D', detail: 'iPhone or iPad', port: 49993, steps: ['Open FaceMotion3D with standard UDP streaming on.'] },
  { id: 'vts', name: 'VTube Studio', detail: 'iPhone or iPad', port: 11125, steps: ['In VTube Studio on your phone, turn on 3rd Party PC Clients. Keep its port at 21412.'] },
  { id: 'meow', name: 'MeowFace', detail: 'Android', port: 12345, steps: ['In MeowFace, set the destination to this computer’s address and port 12345.'] },
]

const privateAddress = (host: string) => /^(10(\.\d{1,3}){3}|192\.168(\.\d{1,3}){2}|172\.(1[6-9]|2\d|3[01])(\.\d{1,3}){2})$/.test(host)
  && host.split('.').every(part => Number(part) < 256) && !/\.(0|255)$/.test(host)

const isDesktop = () => !!window.ayatDesktop

// A phone counts only on a path the current mode is allowed to use.
const usbPaired = ({ settings, usb }: LabState) => settings.source === 'phone' && settings.transport !== 'wifi' && usb === 'connected'
const wifiPaired = ({ settings, phone }: LabState) => settings.source === 'phone' && settings.transport !== 'usb' && phone
const phonePaired = (state: LabState) => usbPaired(state) || wifiPaired(state)

type Status = { tone: 'off' | 'wait' | 'on'; text: string }

function linkStatus(state: LabState): Status {
  const { settings, usb, activeTransport } = state
  const own = settings.source === 'phone'
  if (state.tracking) {
    const path = own && activeTransport ? activeTransport === 'usb' ? ' over USB' : ' over Wi-Fi' : ''
    return { tone: 'on', text: `Tracking${path}${state.fps ? ` at ${Math.round(state.fps)} fps` : ''}` }
  }
  // The desktop app reads USB itself. In a browser every path runs through the link service.
  const direct = isDesktop() && own && settings.transport !== 'wifi'
  if (!direct && !settings.link) return { tone: 'off', text: 'Phone link off' }
  if (!direct && !state.connected) return { tone: 'wait', text: 'Connecting to link service' }
  if (!own) return { tone: 'wait', text: 'Waiting for face data' }
  if (phonePaired(state)) return { tone: 'wait', text: `${usbPaired(state) ? 'USB' : 'Wi-Fi'} connected, no face` }
  if (settings.transport === 'wifi') return { tone: 'wait', text: state.usbOnly ? 'Link service is USB only' : 'Waiting for your phone' }
  if (usb === 'waiting') return { tone: 'wait', text: 'Tap Start in AyatLink' }
  const fallback = settings.transport === 'auto' && settings.link && state.connected && !state.usbOnly
  if (fallback && (usb === 'unavailable' || usb === 'off')) return { tone: 'wait', text: 'Waiting for your phone on Wi-Fi' }
  if (usb === 'unavailable') return { tone: 'wait', text: 'USB support missing' }
  if (usb === 'off') return { tone: 'off', text: 'USB detection off' }
  // Searching runs in the background on desktop, so an empty port isn't something to fix.
  return { tone: settings.link ? 'wait' : 'off', text: fallback ? 'Waiting for USB or Wi-Fi' : 'Waiting for a USB cable' }
}

function HostField({ value, onChange }: { value: string; onChange: (host: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const [checked, setChecked] = useState(false)
  const id = useId()
  const text = (draft ?? value).trim()
  const valid = privateAddress(text)
  const problem = checked && !valid
  const commit = () => {
    setChecked(text !== '')
    if (valid) { onChange(text); setDraft(null) }
  }
  return (
    <form className="fl-host" onSubmit={event => { event.preventDefault(); commit(); setChecked(true) }}>
      <label htmlFor={id}>Phone IP address</label>
      <div>
        <input id={id} type="text" inputMode="decimal" autoComplete="off" spellCheck={false} placeholder="192.168.1.20" value={draft ?? value}
          aria-invalid={problem} aria-describedby={problem ? id + '-error' : undefined}
          onChange={event => { setDraft(event.target.value); setChecked(false) }} />
        <button type="submit" disabled={draft === null && valid}>{draft === null && valid ? <><Check size={15} />Set</> : 'Set address'}</button>
      </div>
      {problem && <p id={id + '-error'} className="fl-problem">Enter your phone’s private IPv4 address, such as 192.168.1.20.</p>}
    </form>
  )
}

function Hosts({ hosts }: { hosts: string[] }) {
  if (!hosts.length) return <p className="fl-problem">No private network address found. Connect this computer to your Wi-Fi.</p>
  return <ul className="fl-hosts">{hosts.map(host => <li key={host}><code>{host}</code><CopyButton text={host} label={`Copy ${host}`} /></li>)}</ul>
}

function PairCode({ code, paired }: { code: string; paired: boolean }) {
  const [choice, setChoice] = useState<boolean | null>(null)
  useEffect(() => setChoice(null), [paired])
  const shown = choice ?? !paired
  return (
    <div className="fl-code">
      <output aria-label={shown ? `Pairing code ${code.split('').join(' ')}` : 'Pairing code hidden'}>
        {code.split('').map((digit, index) => <b key={index}>{shown ? digit : '•'}</b>)}
      </output>
      <button type="button" className="fl-icon" onClick={() => setChoice(!shown)} aria-label={shown ? 'Hide code' : 'Show code'} title={shown ? 'Hide code' : 'Show code'}>
        {shown ? <EyeOff size={16} /> : <Eye size={16} />}</button>
    </div>
  )
}

const transports: { id: Transport; name: string; hint: string }[] = [
  { id: 'auto', name: 'Auto', hint: 'Uses USB whenever a phone is plugged in, and falls back to Wi-Fi if you set it up.' },
  { id: 'usb', name: 'USB only', hint: 'Tracks over the cable and never uses Wi-Fi.' },
  { id: 'wifi', name: 'Wi-Fi only', hint: 'Tracks over Wi-Fi, even with a cable plugged in.' },
]

function usbRoute(state: LabState): Status {
  if (!isDesktop() && !state.settings.link) return { tone: 'off', text: 'Starts with the phone link' }
  if (!isDesktop() && !state.connected) return { tone: 'wait', text: 'Connecting to the link service' }
  switch (state.usb) {
    case 'connected': return { tone: 'on', text: state.activeTransport === 'usb' && state.tracking ? 'Tracking' : 'Connected' }
    case 'waiting': return { tone: 'wait', text: 'Phone found. Waiting for Start in AyatLink' }
    case 'searching': return { tone: 'off', text: 'Waiting for a cable' }
    case 'unavailable': return { tone: 'wait', text: 'Apple USB support not found' }
    case 'off': return { tone: 'off', text: 'Not running' }
  }
}

function wifiRoute(state: LabState): Status {
  if (!state.settings.link) return { tone: 'off', text: 'Off' }
  if (!state.connected) return { tone: 'wait', text: 'Connecting to the link service' }
  if (state.usbOnly) return { tone: 'off', text: 'Off. The link service is USB only' }
  if (!state.phone) return { tone: 'off', text: 'Waiting for your phone' }
  if (state.activeTransport === 'usb') return { tone: 'on', text: 'Paired, on standby' }
  return { tone: 'on', text: state.activeTransport === 'wifi' && state.tracking ? 'Tracking' : 'Connected' }
}

function TransportPicker({ state }: { state: LabState }) {
  const { transport } = state.settings
  const id = useId()
  const routes = [
    { id: 'usb', name: 'USB', icon: Usb, status: usbRoute(state) },
    { id: 'wifi', name: 'Wi-Fi', icon: Wifi, status: wifiRoute(state) },
  ].filter(route => transport === 'auto' || transport === route.id)
  return (
    <div className="fl-transport">
      <div className="fl-modes" role="radiogroup" aria-label="Connection" aria-describedby={id}>
        {transports.map(({ id: mode, name }) => (
          <label key={mode}>
            <input type="radio" name="fl-transport" checked={transport === mode} onChange={() => lab.configure({ transport: mode })} />
            <span>{name}</span>
          </label>
        ))}
      </div>
      <p id={id} className="fl-hint">{transports.find(({ id: mode }) => mode === transport)?.hint}</p>
      <ul className="fl-routes" aria-label="Connection status">
        {routes.map(({ id: route, name, icon: Icon, status }) => (
          <li key={route} data-tone={status.tone} data-active={state.activeTransport === route || undefined}>
            <Icon size={17} /><strong>{name}</strong><span>{status.text}</span>
            {state.activeTransport === route && <em>In use</em>}
          </li>
        ))}
      </ul>
    </div>
  )
}

function UsbProblem() {
  const platform = window.ayatDesktop?.platform
  const windows = 'install Apple Devices from the Microsoft Store', linux = 'install and start usbmuxd'
  const fix = platform === 'win32' ? `To use USB, ${windows}`
    : platform === 'linux' ? `To use USB, ${linux}`
    : platform ? 'This computer’s Apple USB service isn’t responding. Restart the computer'
    : `To use USB on Windows, ${windows}. On Linux, ${linux}`
  return <p className="fl-problem">{fix}. Then reconnect the cable.</p>
}

function Pairing({ state }: { state: LabState }) {
  const { hosts, code, phone } = state
  return (
    <div className="fl-pair">
      <div><span>{hosts.length > 1 ? 'Addresses' : 'Address'}</span><Hosts hosts={hosts} /></div>
      <div><span>{phone ? 'Paired' : 'Code'}</span>{code ? <PairCode code={code} paired={phone} /> : <p>Waiting for a code</p>}</div>
    </div>
  )
}

const pairText = (hosts: string[]) => `On the same Wi-Fi, open AyatLink on your phone and enter ${hosts.length > 1 ? 'the address on your phone’s network' : 'this address'} and the code.`
const relayText = 'In the AyatRender menu, enable AyatLink phone relay (LAN).'
const wifiWarning = 'Use a trusted Wi-Fi network. Face data is sent unencrypted.'

function LinkSwitch({ state }: { state: LabState }) {
  const { link } = state.settings
  return <Switch label={!link ? 'Off' : state.connected ? 'Connected to the link service' : 'Connecting…'} name="Phone link" checked={link} onChange={next => lab.configure({ link: next })} />
}

function WifiFallback({ state }: { state: LabState }) {
  const desktop = isDesktop()
  const [open, setOpen] = useState(!desktop || state.settings.link)
  const connected = state.settings.link && state.connected
  return (
    <details className="fl-fallback" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
      <summary><ChevronRight size={16} /><strong>Wi-Fi fallback</strong><small>Optional</small></summary>
      <div>
        {desktop && <>
          <p>{relayText} Then turn on the phone link.</p>
          <LinkSwitch state={state} />
        </>}
        <p className="fl-quiet">{wifiWarning}</p>
        {connected && state.usbOnly ? <>
          <p>This link service is USB only. To add Wi-Fi, stop it and run this instead.</p>
          <Command text="npm run link" />
        </> : connected ? <>
          <p>{pairText(state.hosts)}</p>
          <Pairing state={state} />
          <p className="fl-quiet">If the phone can’t connect, allow TCP port 8123 from it in this computer’s firewall.</p>
        </> : <p className="fl-quiet">The address and code appear here once the link connects.</p>}
      </div>
    </details>
  )
}

function Connect({ state }: { state: LabState }) {
  const { settings, tracking, hosts, usb } = state
  const [picked, setPicked] = useState(settings.source)
  useEffect(() => setPicked(settings.source), [settings.source])
  const desktop = isDesktop()
  const source = sources.find(entry => entry.id === picked) ?? sources[0]
  const own = source.id === 'phone'
  const cable = own && settings.transport !== 'wifi'
  const connected = settings.link && state.connected
  // A service started for USB alone can't take a phone over the network.
  const wrongService = connected && state.usbOnly && !cable
  const serviceReady = connected && !wrongService
  const linkReady = cable && desktop || serviceReady
  const phoneReady = own ? phonePaired(state) && linkReady : privateAddress(settings.host) && settings.source === picked
  const live = tracking && settings.source === picked
  const onWifi = state.activeTransport === 'wifi'
  const usbFound = usb === 'waiting' || usb === 'connected'
  const step = (done: boolean, ready: boolean) => done ? 'done' : ready ? 'now' : 'next'
  const pick = (id: Source) => {
    setPicked(id)
    // Without an address the relay rejects an external source, so wait until one is entered.
    if (id === 'phone' || privateAddress(settings.host)) lab.configure({ source: id })
  }
  return (
    <div className="fl-page fl-connect">
      <section aria-labelledby="fl-source-title">
        <h3 id="fl-source-title">Phone app</h3>
        <div className="fl-sources" role="radiogroup" aria-labelledby="fl-source-title">
          {sources.map(entry => (
            <label key={entry.id}>
              <input type="radio" name="fl-source" checked={picked === entry.id} onChange={() => pick(entry.id)} />
              <span><strong>{entry.name}</strong><small>{entry.detail}</small></span>
              {entry.id !== 'phone' && <em>Experimental</em>}
            </label>
          ))}
        </div>
        <p className="fl-hint">Your webcam and microphone keep working. The phone takes over face tracking only while it is sending.</p>
      </section>

      <section aria-labelledby="fl-link-title">
        <h3 id="fl-link-title">Connect {source.name}</h3>
        {own && <TransportPicker state={state} />}
        <ol className="fl-steps">
          {!(cable && desktop) && <>
            <li data-state={step(serviceReady, true)}>
              <h4>Start the link service</h4>
              {wrongService && <p className="fl-problem">The running service is USB only. Stop it, then run the command below.</p>}
              <p>{desktop ? relayText : 'Run this in the AyatRender folder and leave it open.'} {cable ? 'It finds a phone on USB by itself.' : wifiWarning}</p>
              {!desktop && <Command text={cable && settings.transport === 'usb' ? 'npm run usb' : 'npm run link'} />}
              {cable && settings.transport === 'auto' && <p className="fl-quiet">Don’t need Wi-Fi? Run <code>npm run usb</code> instead to stay off your network.</p>}
            </li>
            <li data-state={step(connected, true)}>
              <h4>Turn on the phone link</h4>
              <LinkSwitch state={state} />
            </li>
          </>}
          {cable ? <>
            <li data-state={step(linkReady && usbFound, linkReady && !onWifi)}>
              <h4>Plug in your iPhone or iPad</h4>
              <p>Use a data cable. Unlock the phone, and tap Trust if it asks.</p>
              {linkReady && usb === 'unavailable' && <UsbProblem />}
              {linkReady && usb === 'searching' && !onWifi && <p className="fl-quiet">Not detected? Some cables only charge. Try another cable or port.</p>}
            </li>
            <li data-state={step(linkReady && usb === 'connected', linkReady && usb === 'waiting')}>
              <h4>Tap Start in AyatLink</h4>
              <p>Keep AyatLink open and the phone unlocked. USB needs no address or code.</p>
            </li>
          </> : <li data-state={step(phoneReady, serviceReady)}>
            {own ? <>
              <h4>Pair AyatLink</h4>
              <p>{pairText(hosts)}</p>
              {serviceReady ? <Pairing state={state} /> : <p className="fl-quiet">The address and code appear here once the link connects.</p>}
            </> : <>
              <h4>Set up {source.name}</h4>
              {source.steps.map(text => <p key={text}>{text}</p>)}
              {source.id === 'meow' && (serviceReady ? <Hosts hosts={hosts} /> : <p className="fl-quiet">This computer’s address appears here once the link is on.</p>)}
              <p>Then enter the phone’s address, shown in its Wi-Fi settings.</p>
              <HostField key={source.id} value={settings.host} onChange={host => lab.configure({ source: source.id, host })} />
            </>}
          </li>}
          <li data-state={step(live, phoneReady && linkReady)}>
            <h4>Check tracking</h4>
            {live ? <p className="fl-good" role="status"><Check size={15} />Face tracking is live. Set your neutral pose next.</p>
              : <p className="fl-quiet" role="status">{phoneReady && linkReady ? 'Waiting for your face. ' : 'The preview moves with you when tracking starts. '}
                {cable ? phoneReady && 'Look at the phone’s front camera.'
                  : `If nothing arrives, allow ${own ? 'TCP' : 'UDP'} port ${source.port} from your phone in this computer’s firewall.`}</p>}
          </li>
        </ol>
        {cable && settings.transport === 'auto' && <WifiFallback state={state} />}
      </section>
    </div>
  )
}

/* Inputs */

function CurveEditor({ curve, live, range, onChange }: { curve: Curve; live: number | undefined; range: [number, number]; onChange: (points: [number, number][]) => void }) {
  const svg = useRef<SVGSVGElement>(null)
  const [selected, setSelected] = useState(0)
  const dragging = useRef(-1)
  const { points } = curve
  const [min, max] = range
  const plot = (value: number) => clamp((value - min) / (max - min), 0, 1)
  const index = Math.min(selected, points.length - 1)
  const size = 300, x = (n: number) => n * size, y = (n: number) => (1 - n) * size

  const locate = (event: { clientX: number; clientY: number }): [number, number] => {
    const matrix = svg.current?.getScreenCTM()
    if (!matrix) return [0, 0]
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse())
    return [clamp(point.x / size, 0, 1), clamp(1 - point.y / size, 0, 1)]
  }
  const move = (at: number, nextX: number, nextY: number) => {
    const low = at ? points[at - 1][0] + 0.01 : 0
    const high = at < points.length - 1 ? points[at + 1][0] - 0.01 : 1
    onChange(points.map((point, i): [number, number] => i === at ? [round(clamp(nextX, low, high)), round(clamp(nextY, 0, 1))] : point))
  }
  const insert = (point: [number, number]) => {
    if (points.length >= 128) return -1
    const at = points.findIndex(entry => entry[0] > point[0])
    const place = at < 0 ? points.length : at
    const before = points[place - 1], after = points[place]
    if ((before && point[0] - before[0] < 0.01) || (after && after[0] - point[0] < 0.01)) return -1
    onChange([...points.slice(0, place), [round(point[0]), round(point[1])], ...points.slice(place)])
    setSelected(place)
    return place
  }
  const remove = (at: number) => {
    if (points.length <= 2) return
    onChange(points.filter((_, i) => i !== at))
    setSelected(Math.max(0, at - 1))
  }
  const addMiddle = () => {
    let best = 0
    for (let i = 1; i < points.length - 1; i++) if (points[i + 1][0] - points[i][0] > points[best + 1][0] - points[best][0]) best = i
    const middle = (points[best][0] + points[best + 1][0]) / 2
    insert([middle, interpolate(points, middle)])
  }
  const onPointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (event.button) return
    const hit = (event.target as Element).closest('[data-point]')
    dragging.current = hit ? Number(hit.getAttribute('data-point')) : insert(locate(event))
    if (dragging.current < 0) return
    setSelected(dragging.current)
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  const onKeyDown = (event: KeyboardEvent, at: number) => {
    const step = event.shiftKey ? 0.1 : 0.01
    const [px, py] = points[at]
    if (event.key === 'ArrowLeft') move(at, px - step, py)
    else if (event.key === 'ArrowRight') move(at, px + step, py)
    else if (event.key === 'ArrowUp') move(at, px, py + step)
    else if (event.key === 'ArrowDown') move(at, px, py - step)
    else if (event.key === 'Delete' || event.key === 'Backspace') remove(at)
    else return
    event.preventDefault()
  }

  const path = [[0, interpolate(points, 0)], ...points, [1, interpolate(points, 1)]].map(([px, py]) => `${x(px)},${y(py)}`).join(' ')
  const adjusted = curve.invert || curve.gain !== 1 || curve.offset !== 0
  const samples = adjusted ? Array.from({ length: 101 }, (_, i) => `${x(i / 100)},${y(plot(shape(curve, min + i / 100 * (max - min), range)))}`).join(' ') : ''
  const at = live === undefined ? undefined : plot(live)
  const [selectedX, selectedY] = points[index] ?? [0, 0]
  return (
    <div className="fl-curve">
      <div className="fl-plot">
        <span className="fl-axis-y"><small>{max}</small>Result<small>{min}</small></span>
        <svg ref={svg} viewBox="-12 -12 324 324" role="group" aria-label="Response curve. Click to add a point, drag to move it."
          onPointerDown={onPointerDown}
          onPointerMove={event => { if (dragging.current >= 0) move(dragging.current, ...locate(event)) }}
          onPointerUp={() => { dragging.current = -1 }} onPointerCancel={() => { dragging.current = -1 }}
          onDoubleClick={event => {
            const hit = (event.target as Element).closest('[data-point]')
            if (hit) remove(Number(hit.getAttribute('data-point')))
          }}>
          <rect width={size} height={size} className="fl-plot-area" />
          {[0.25, 0.5, 0.75].map(n => <g key={n} className="fl-grid"><line x1={x(n)} x2={x(n)} y1={0} y2={size} /><line y1={y(n)} y2={y(n)} x1={0} x2={size} /></g>)}
          <line className="fl-diagonal" x1={0} y1={size} x2={size} y2={0} />
          {samples && <polyline className="fl-adjusted" points={samples} />}
          <polyline className="fl-line" points={path} />
          {at !== undefined && <g className="fl-live">
            <line x1={x(at)} x2={x(at)} y1={0} y2={size} />
            <circle cx={x(at)} cy={y(plot(shape(curve, live ?? min, range)))} r={5} />
          </g>}
          {points.map(([px, py], i) => (
            <g key={i} data-point={i} className="fl-point" data-selected={i === index || undefined} transform={`translate(${x(px)} ${y(py)})`}
              tabIndex={0} role="slider" aria-label={`Curve point ${i + 1} of ${points.length}`} aria-valuemin={0} aria-valuemax={1} aria-valuenow={py}
              aria-valuetext={`Input ${px}, result ${py}`} onFocus={() => setSelected(i)} onKeyDown={event => onKeyDown(event, i)}>
              <circle r={18} fill="transparent" /><circle r={6.5} />
            </g>
          ))}
        </svg>
        <span className="fl-axis-x"><small>{min}</small>Input<small>{max}</small></span>
      </div>
      <div className="fl-point-row">
        <span>Point {index + 1}</span>
        <label>In <NumberField label="Point input" value={selectedX} min={0} max={1} onChange={value => move(index, value, selectedY)} /></label>
        <label>Out <NumberField label="Point result" value={selectedY} min={0} max={1} onChange={value => move(index, selectedX, value)} /></label>
        <button type="button" className="fl-icon" onClick={addMiddle} aria-label="Add curve point" title="Add curve point"><Plus size={16} /></button>
        <button type="button" className="fl-icon" disabled={points.length <= 2} onClick={() => remove(index)} aria-label="Remove curve point" title="Remove curve point"><Trash2 size={15} /></button>
      </div>
      {adjusted && <p className="fl-hint">The dashed line includes invert, gain and offset.</p>}
    </div>
  )
}

const InputRow = memo(function InputRow({ name, value, selected, edited, onSelect }: {
  name: string; value: number | undefined; selected: boolean; edited: boolean; onSelect: (name: string) => void
}) {
  const [min, max] = rangeOf(name)
  return (
    <button type="button" className="fl-row" aria-current={selected || undefined} onClick={() => onSelect(name)}>
      <span className="fl-name">{name}</span>
      {edited && <span className="fl-edited" title="Edited"><span className="fl-sr">Edited</span></span>}
      <Meter value={value} min={min} max={max} /><span className="fl-value">{format(value)}</span>
    </button>
  )
})

function Inputs({ state, live, edit, selected, onSelect }: { state: LabState; live: boolean; edit: Edit; selected: string; onSelect: (name: string) => void }) {
  const [query, setQuery] = useState('')
  const [only, setOnly] = useState(false)
  const [detail, setDetail] = useState(false)
  const [finding, setFinding] = useState(false)
  const movement = useRef<{ start: Signals; peak: Signals }>({ start: {}, peak: {} })
  const { profile, raw } = state
  const known = [...new Set([...state.inputs, ...Object.keys(profile.curves)])].join(' ')
  const names = useMemo(() => known.split(' ').filter(Boolean), [known])
  const sections = useMemo(() => groups.map(group => ({
    group,
    names: names.filter(name => groupOf(name) === group && name.toLowerCase().includes(query.trim().toLowerCase()) && (!only || profile.curves[name])),
  })).filter(section => section.names.length), [names, query, only, profile.curves])
  const name = names.includes(selected) ? selected : names[0] ?? ''
  const choose = useCallback((next: string) => { onSelect(next); setDetail(true) }, [onSelect])

  useEffect(() => {
    if (!finding) return
    const { start, peak } = movement.current
    for (const key of names) {
      const [min, max] = rangeOf(key)
      // Breath and mouse signals move without the user.
      if (raw[key] === undefined || groupOf(key) === 'Other') continue
      start[key] ??= raw[key]
      peak[key] = Math.max(peak[key] ?? 0, Math.abs(raw[key] - start[key]) / (max - min))
    }
  }, [finding, raw, names])
  useEffect(() => {
    if (!finding) return
    const timer = setTimeout(() => {
      setFinding(false)
      const [best] = Object.entries(movement.current.peak).sort((a, b) => b[1] - a[1])
      if (best && best[1] > 0.08) { setQuery(''); setOnly(false); choose(best[0]) }
    }, 2500)
    return () => clearTimeout(timer)
  }, [finding, choose])
  useEffect(() => {
    document.querySelector('.fl-list [aria-current]')?.scrollIntoView({ block: 'nearest' })
  }, [name])

  const curve = profile.curves[name] ?? identity
  const change = (patch: Partial<Curve>, target = name) => edit(current => ({
    ...current, curves: { ...current.curves, [target]: { ...(current.curves[target] ?? identity), ...patch } },
  }), `curve:${target}:${Object.keys(patch)}:${patch.points?.length}`)
  const mirror = mirrorOf(name)
  const value = raw[name]
  const range = rangeOf(name)
  const [min, max] = range
  const shaped = value === undefined ? undefined : shape(curve, value, range)

  if (!names.length) return (
    <div className="fl-empty"><SlidersHorizontal size={26} /><h3>No inputs yet</h3><p>Connect a phone or start your webcam. Tracked signals are listed here.</p></div>
  )
  return (
    <div className="fl-split" data-detail={detail || undefined}>
      <div className="fl-master">
        <div className="fl-tools">
          <label className="fl-search"><Search size={15} /><input type="search" aria-label="Search inputs" placeholder="Search inputs" value={query} onChange={event => setQuery(event.target.value)} /></label>
          <button type="button" aria-pressed={only} onClick={() => setOnly(!only)}>Edited</button>
          <button type="button" className="fl-find" disabled={!live || finding} title="Make one expression. The input that moves most is selected."
            onClick={() => { movement.current = { start: {}, peak: {} }; setFinding(true) }}>
            <Activity size={15} /><span aria-live="polite">{finding ? 'Move now…' : 'Find by moving'}</span>
          </button>
        </div>
        <div className="fl-list">
          {sections.map(section => (
            <section key={section.group} aria-label={section.group}>
              <h4>{section.group}<span>{section.names.length}</span></h4>
              {section.names.map(entry => <InputRow key={entry} name={entry} value={raw[entry] === undefined ? undefined : round(raw[entry], 2)}
                selected={entry === name} edited={entry in profile.curves} onSelect={choose} />)}
            </section>
          ))}
          {!sections.length && <p className="fl-none">{query ? `No inputs match “${query}”.` : 'No inputs edited in this profile.'}</p>}
        </div>
      </div>
      <section className="fl-detail" aria-label={`${name} settings`}>
        <header>
          <button type="button" className="fl-icon fl-back" onClick={() => setDetail(false)} aria-label="Back to inputs"><ArrowLeft size={18} /></button>
          <div><h3>{name}</h3><p>{groupOf(name)}</p></div>
          {mirror && names.includes(mirror) && <button type="button" onClick={() => edit(current => ({ ...current, curves: { ...current.curves, [mirror]: structuredClone(curve) } }))}
            title={`Use these settings for ${mirror}`}><FlipHorizontal2 size={15} />Copy to {/Left/.test(mirror) ? 'left' : 'right'}</button>}
          <button type="button" className="fl-icon" disabled={!(name in profile.curves)} aria-label={`Reset ${name}`} title="Reset this input"
            onClick={() => edit(current => { const curves = { ...current.curves }; delete curves[name]; return { ...current, curves } })}><RotateCcw size={16} /></button>
        </header>
        <div className="fl-shape">
          <CurveEditor key={name} curve={curve} live={value} range={range} onChange={points => change({ points })} />
          <div className="fl-controls">
            <div className="fl-presets" role="group" aria-label="Curve shapes">
              {shapes.map(([label, points]) => {
                const active = JSON.stringify(points) === JSON.stringify(curve.points)
                return (
                  <button type="button" key={label} aria-pressed={active} aria-label={label} title={label} onClick={() => change({ points: structuredClone(points) })}>
                    <svg viewBox="-2 -2 32 24" aria-hidden="true"><polyline points={points.map(([px, py]) => `${px * 28},${20 - py * 20}`).join(' ')} /></svg>
                  </button>
                )
              })}
            </div>
            <Slider label="Gain" value={curve.gain} reset={1} min={0} max={3} step={0.01} onChange={gain => change({ gain })} />
            <Slider label="Offset" value={curve.offset} reset={0} min={-max} max={max} step={max > 1 ? 0.1 : 0.01} onChange={offset => change({ offset })} />
            <Slider label="Smoothing" value={curve.smoothing} reset={0} min={0} max={1} step={0.01} onChange={smoothing => change({ smoothing })} />
            <Slider label="Delay" value={curve.delay} reset={0} min={0} max={2000} step={10} unit="ms" onChange={delay => change({ delay })} />
            <Switch label="Invert" checked={curve.invert} onChange={invert => change({ invert })} />
            <div className="fl-scope">
              <div className="fl-legend"><span data-kind="in">Tracked <b>{format(value)}</b></span><span data-kind="out">Shaped <b>{format(shaped)}</b></span></div>
              <Trace key={name} tick={raw} values={[value, shaped]} min={min} max={max} label={`Recent ${name} signal`} />
            </div>
          </div>
        </div>
      </section>
    </div>
  )
}

/* Outputs */

const functions: [string, string, string][] = [
  ['min', 'min(a, b, …)', 'Smallest value'], ['max', 'max(a, b, …)', 'Largest value'], ['clamp', 'clamp(x, low, high)', 'Keep x within a range'],
  ['lerp', 'lerp(a, b, t)', 'Blend from a to b as t goes 0 to 1'], ['smoothstep', 'smoothstep(low, high, x)', 'Ease from 0 to 1 between two values'],
  ['abs', 'abs(x)', 'Distance from zero'], ['sign', 'sign(x)', '−1, 0 or 1'], ['pow', 'pow(x, y)', 'x to the power of y'], ['sqrt', 'sqrt(x)', 'Square root'],
  ['round', 'round(x)', 'Nearest whole number'], ['floor', 'floor(x)', 'Round down'], ['ceil', 'ceil(x)', 'Round up'],
  ['exp', 'exp(x)', 'e to the power of x'], ['log', 'log(x)', 'Natural logarithm'],
  ['sin', 'sin(x)', 'Sine, in radians'], ['cos', 'cos(x)', 'Cosine, in radians'], ['tan', 'tan(x)', 'Tangent, in radians'],
  ['asin', 'asin(x)', 'Inverse sine'], ['acos', 'acos(x)', 'Inverse cosine'], ['atan', 'atan(x)', 'Inverse tangent'], ['atan2', 'atan2(y, x)', 'Angle of a point'],
]
const functionNames = functions.map(([name]) => name)
const operators: [string, string][] = [['+ − * / %', 'Arithmetic'], ['^', 'Power'], ['< <= > >= == !=', 'Compare'], ['&& || !', 'And, or, not'], ['a ? b : c', 'Use b when a is true, otherwise c'], ['pi, e', 'Constants']]

function highlight(formula: string, inputs: Set<string>, outputs: Set<string>) {
  return (formula.match(/(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?|[a-z_]\w*|\s+|[^\w\s]+?|./gi) ?? []).map((token, index) => {
    const kind = /^[A-Za-z_]/.test(token)
      ? functionNames.includes(token) ? 'fn' : token === 'pi' || token === 'e' ? 'number' : outputs.has(token) ? 'out' : inputs.has(token) ? 'in' : 'unknown'
      : /^\.?\d/.test(token) ? 'number' : 'mark'
    return <span key={index} data-kind={kind}>{token}</span>
  })
}

function FormulaEditor({ value, inputs, earlier, error, onChange }: {
  value: string; inputs: string[]; earlier: string[]; error: string; onChange: (value: string) => void
}) {
  const area = useRef<HTMLTextAreaElement>(null)
  const id = useId()
  const [word, setWord] = useState<{ text: string; start: number; end: number } | null>(null)
  const [active, setActive] = useState(0)
  const [filter, setFilter] = useState('')
  const inputSet = useMemo(() => new Set(inputs), [inputs])
  const earlierSet = useMemo(() => new Set(earlier), [earlier])
  const names = useMemo(() => [...earlier.map(name => ({ name, kind: 'out' })), ...inputs.filter(name => !earlierSet.has(name)).map(name => ({ name, kind: 'in' })),
    ...functionNames.map(name => ({ name, kind: 'fn' }))], [earlier, inputs, earlierSet])
  const matches = useMemo(() => {
    if (!word) return []
    const text = word.text.toLowerCase()
    return names.filter(entry => entry.name.toLowerCase().includes(text) && entry.name !== word.text)
      .sort((a, b) => Number(b.name.toLowerCase().startsWith(text)) - Number(a.name.toLowerCase().startsWith(text))).slice(0, 7)
  }, [word, names])

  const inspect = (node: HTMLTextAreaElement) => {
    const end = node.selectionStart
    const text = node.value.slice(0, end).match(/[A-Za-z_]\w*$/)?.[0]
    setWord(text ? { text, start: end - text.length, end } : null)
    setActive(0)
  }
  const replace = (text: string, start: number, end: number, caret = start + text.length) => {
    onChange(value.slice(0, start) + text + value.slice(end))
    setWord(null)
    requestAnimationFrame(() => {
      area.current?.focus()
      area.current?.setSelectionRange(caret, caret)
    })
  }
  const accept = (entry: { name: string; kind: string }) => {
    if (!word) return
    const text = entry.kind === 'fn' ? entry.name + '()' : entry.name
    replace(text, word.start, word.end, word.start + entry.name.length + (entry.kind === 'fn' ? 1 : 0))
  }
  const insert = (text: string, caret = text.length) => {
    const node = area.current
    const start = node?.selectionStart ?? value.length, end = node?.selectionEnd ?? value.length
    const space = start && !/[\s(]$/.test(value.slice(0, start)) ? ' ' : ''
    replace(space + text, start, end, start + space.length + caret)
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (!matches.length) return
    if (event.key === 'ArrowDown') setActive((active + 1) % matches.length)
    else if (event.key === 'ArrowUp') setActive((active + matches.length - 1) % matches.length)
    else if (event.key === 'Enter' || event.key === 'Tab') accept(matches[active])
    else if (event.key === 'Escape') setWord(null)
    else return
    event.preventDefault()
  }
  const search = filter.trim().toLowerCase()
  const available = names.filter(entry => entry.kind !== 'fn' && entry.name.toLowerCase().includes(search))
  return (
    <div className="fl-formula">
      <label htmlFor={id}>Formula</label>
      <div className="fl-code-field" data-error={error ? true : undefined}>
        <pre aria-hidden="true">{highlight(value, inputSet, earlierSet)}{'\n'}</pre>
        <textarea ref={area} id={id} value={value} rows={3} maxLength={1024} spellCheck={false} autoCapitalize="off" autoCorrect="off" autoComplete="off"
          role="combobox" aria-expanded={matches.length > 0} aria-controls={id + '-list'} aria-autocomplete="list"
          aria-activedescendant={matches.length ? `${id}-${active}` : undefined} aria-invalid={!!error} aria-describedby={id + '-status'}
          onChange={event => { onChange(event.target.value); inspect(event.target) }} onKeyDown={onKeyDown}
          onBlur={() => setWord(null)} onClick={() => setWord(null)} />
        {matches.length > 0 && <ul id={id + '-list'} role="listbox" aria-label="Suggestions" className="fl-suggest">
          {matches.map((entry, index) => (
            <li key={entry.name} id={`${id}-${index}`} role="option" aria-selected={index === active}
              onPointerDown={event => { event.preventDefault(); accept(entry) }}>
              <span data-kind={entry.kind}>{entry.name}</span><small>{entry.kind === 'fn' ? 'Function' : entry.kind === 'out' ? 'Output' : 'Input'}</small>
            </li>
          ))}
        </ul>}
      </div>
      <p id={id + '-status'} className="fl-problem" aria-live="polite">{error && <><TriangleAlert size={14} />{error}</>}</p>
      <details className="fl-reference">
        <summary>Insert a signal or function</summary>
        <div>
          <label className="fl-search"><Search size={15} /><input type="search" aria-label="Search signals" placeholder="Search signals" value={filter} onChange={event => setFilter(event.target.value)} /></label>
          <div className="fl-chips">
            {available.map(entry => <button type="button" key={entry.name} data-kind={entry.kind} onClick={() => insert(entry.name)}>{entry.name}</button>)}
            {!available.length && <p className="fl-none">No signals match.</p>}
          </div>
          <dl>
            {functions.map(([name, usage, help]) => (
              <div key={name}><dt><button type="button" data-kind="fn" onClick={() => insert(name + '()', name.length + 1)}>{usage}</button></dt><dd>{help}</dd></div>
            ))}
            {operators.map(([usage, help]) => <div key={usage}><dt><code>{usage}</code></dt><dd>{help}</dd></div>)}
          </dl>
        </div>
      </details>
    </div>
  )
}

// Disabled outputs are not evaluated, so check their syntax here.
function syntaxError(formula: string) {
  try { compile(formula); return '' } catch (e) { return (e as Error).message }
}

function NameField({ value, taken, vts, onChange }: { value: string; taken: string[]; vts: boolean; onChange: (name: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const id = useId()
  const text = (draft ?? value).trim()
  const problem = !validKey(text) ? 'Start with a letter. Use up to 64 letters, numbers and underscores.'
    : text !== value && taken.includes(text) ? 'Another output has this name.' : ''
  const commit = () => {
    if (draft === null) return
    if (!problem && text !== value) onChange(text)
    setDraft(null)
  }
  return (
    <div className="fl-field fl-name-field">
      <label htmlFor={id}>Name</label>
      <input id={id} value={draft ?? value} spellCheck={false} autoComplete="off" aria-invalid={!!problem} aria-describedby={problem ? id + '-problem' : undefined}
        onChange={event => setDraft(event.target.value)} onBlur={commit} onKeyDown={event => event.key === 'Enter' && commit()} />
      {problem ? <p id={id + '-problem'} className="fl-problem">{problem}</p>
        : vts && !/^[A-Za-z0-9]{4,32}$/.test(text) && <p className="fl-problem">VTube Studio skips this name. It needs 4 to 32 letters or numbers.</p>}
    </div>
  )
}

const OutputRow = memo(function OutputRow({ index, output, value, error, selected, onSelect, onEnable }: {
  index: number; output: Output; value: number | undefined; error: string; selected: boolean; onSelect: (index: number) => void; onEnable: (index: number, on: boolean) => void
}) {
  return (
    <div className="fl-output-row" data-off={!output.enabled || undefined}>
      <Switch hide label={`Enable ${output.name}`} checked={output.enabled} onChange={on => onEnable(index, on)} />
      <button type="button" className="fl-row" aria-current={selected || undefined} onClick={() => onSelect(index)}>
        <span className="fl-name">{output.name}</span>
        {error ? <span className="fl-row-error" title={error}><TriangleAlert size={14} />Error</span>
          : <><Meter value={output.enabled ? value : undefined} min={output.min} max={output.max} /><span className="fl-value">{output.enabled ? format(value) : 'Off'}</span></>}
        <code>{output.formula || 'No formula'}</code>
      </button>
    </div>
  )
})

function Outputs({ state, edit }: { state: LabState; edit: Edit }) {
  const [selected, setSelected] = useState(0)
  const [query, setQuery] = useState('')
  const [detail, setDetail] = useState(false)
  const { profile, errors, outputs: values } = state
  const list = profile.outputs
  const index = clamp(selected, 0, Math.max(0, list.length - 1))
  const output = list[index]
  const inputKey = state.inputs.join(' ')
  const inputs = useMemo(() => inputKey.split(' ').filter(Boolean), [inputKey])
  const earlierKey = list.slice(0, index).map(entry => entry.name).join(' ')
  const earlier = useMemo(() => earlierKey.split(' ').filter(Boolean), [earlierKey])
  const setAll = (change: (outputs: Output[]) => Output[], key?: string) => edit(current => ({ ...current, outputs: change(current.outputs) }), key)
  const change = (patch: Partial<Output>) => setAll(outputs => outputs.map((entry, i) => i === index ? { ...entry, ...patch } : entry), `output:${index}:${Object.keys(patch)}`)
  const choose = useCallback((next: number) => { setSelected(next); setDetail(true) }, [])
  const enable = useCallback((at: number, enabled: boolean) => edit(current => ({
    ...current, outputs: current.outputs.map((entry, i) => i === at ? { ...entry, enabled } : entry),
  })), [edit])
  const uniqueName = (base: string) => {
    const taken = new Set(list.map(entry => entry.name))
    let name = base
    for (let n = 2; taken.has(name); n++) name = base + n
    return name
  }
  const add = () => {
    setAll(outputs => [...outputs, { name: uniqueName('NewOutput'), formula: '0', min: 0, max: 1, default: 0, delay: 0, smoothing: 0, enabled: true }])
    setQuery('')
    choose(list.length)
  }
  const duplicate = () => {
    setAll(outputs => [...outputs.slice(0, index + 1), { ...output, name: uniqueName(output.name + 'Copy') }, ...outputs.slice(index + 1)])
    choose(index + 1)
  }
  const setRange = (min: number, max: number) => change({ min, max, default: clamp(output.default, min, max) })
  const span = output ? output.max - output.min : 1
  const full = list.length >= 128
  const shift = (by: -1 | 1) => {
    setAll(outputs => {
      const next = [...outputs]
      ;[next[index], next[index + by]] = [next[index + by], next[index]]
      return next
    })
    setSelected(index + by)
  }
  const rename = (name: string) => setAll(outputs => outputs.map((entry, i) => i === index ? { ...entry, name }
    : i > index ? { ...entry, formula: entry.formula.replace(new RegExp(`\\b${output.name}\\b`, 'g'), name) } : entry))
  const visible = list.map((entry, i) => ({ entry, i })).filter(({ entry }) => (entry.name + ' ' + entry.formula).toLowerCase().includes(query.trim().toLowerCase()))

  if (!output) return (
    <div className="fl-empty"><Sigma size={26} /><h3>No outputs in this profile</h3>
      <p>Tracking goes straight to your avatar. Add an output to combine signals with a formula, or load a ready-made set.</p>
      <div><button type="button" className="fl-primary" onClick={add}><Plus size={16} />Add output</button>
        {builtins.filter(preset => preset.outputs.length).map(preset => <button type="button" key={preset.name} onClick={() => edit(current => ({ ...current, outputs: structuredClone(preset.outputs) }))}>{preset.name}</button>)}</div></div>
  )
  const error = output.enabled ? errors[output.name] ?? '' : syntaxError(output.formula)
  return (
    <div className="fl-split" data-detail={detail || undefined}>
      <div className="fl-master">
        <div className="fl-tools">
          <label className="fl-search"><Search size={15} /><input type="search" aria-label="Search outputs" placeholder="Search outputs" value={query} onChange={event => setQuery(event.target.value)} /></label>
          <button type="button" disabled={full} title={full ? 'A profile can have 128 outputs' : undefined} onClick={add}><Plus size={15} />Add</button>
        </div>
        <div className="fl-list">
          {visible.map(({ entry, i }) => <OutputRow key={i} index={i} output={entry} value={values[entry.name] === undefined ? undefined : round(values[entry.name], 2)}
            error={errors[entry.name] ?? ''} selected={i === index} onSelect={choose} onEnable={enable} />)}
          {!visible.length && <p className="fl-none">No outputs match “{query}”.</p>}
        </div>
      </div>
      <section className="fl-detail" aria-label={`${output.name} settings`}>
        <header>
          <button type="button" className="fl-icon fl-back" onClick={() => setDetail(false)} aria-label="Back to outputs"><ArrowLeft size={18} /></button>
          <NameField key={index + output.name} value={output.name} taken={list.map(entry => entry.name)} vts={state.settings.vts} onChange={rename} />
          <div className="fl-actions">
            <button type="button" className="fl-icon" disabled={!index} onClick={() => shift(-1)} aria-label="Move output earlier" title="Move earlier"><ArrowUp size={16} /></button>
            <button type="button" className="fl-icon" disabled={index === list.length - 1} onClick={() => shift(1)} aria-label="Move output later" title="Move later"><ArrowDown size={16} /></button>
            <button type="button" className="fl-icon" disabled={full} onClick={duplicate} aria-label="Duplicate output" title="Duplicate"><CopyPlus size={16} /></button>
            <button type="button" className="fl-icon" onClick={() => { setAll(outputs => outputs.filter((_, i) => i !== index)); setDetail(false) }} aria-label="Delete output" title="Delete"><Trash2 size={16} /></button>
          </div>
        </header>
        <FormulaEditor key={index} value={output.formula} inputs={inputs} earlier={earlier} error={error} onChange={formula => change({ formula })} />
        <div className="fl-output-grid">
          <div className="fl-scope">
            <div className="fl-legend"><span data-kind="out">Value <b>{format(values[output.name])}</b></span><small>{format(output.min)} to {format(output.max)}</small></div>
            <Trace key={index} tick={values} values={[values[output.name]]} min={output.min} max={output.max} label={`Recent ${output.name} value`} />
          </div>
          <div className="fl-controls">
            <div className="fl-range">
              <label>Minimum<NumberField label="Minimum" value={output.min} onChange={min => setRange(min, min < output.max ? output.max : min + span)} step={0.1} /></label>
              <label>Maximum<NumberField label="Maximum" value={output.max} onChange={max => setRange(max > output.min ? output.min : max - span, max)} step={0.1} /></label>
              <label>Default<NumberField label="Default" value={output.default} min={output.min} max={output.max} onChange={value => change({ default: value })} step={0.1} /></label>
            </div>
            <Slider label="Smoothing" value={output.smoothing} reset={0} min={0} max={1} step={0.01} onChange={smoothing => change({ smoothing })} />
            <Slider label="Delay" value={output.delay} reset={0} min={0} max={2000} step={10} unit="ms" onChange={delay => change({ delay })} />
            <Switch label="Enabled" checked={output.enabled} onChange={enabled => change({ enabled })} />
          </div>
        </div>
        <p className="fl-hint">Outputs run from top to bottom. A formula can use any output above it.</p>
      </section>
    </div>
  )
}

/* Send */

function Destinations({ state }: { state: LabState }) {
  const { settings, connected, vtsConnected } = state
  const set = (patch: Partial<LabSettings>) => lab.configure(patch)
  return (
    <div className="fl-page fl-send">
      <section aria-labelledby="fl-vts-title">
        <header><h3 id="fl-vts-title">VTube Studio</h3><Switch hide label="Send to VTube Studio" checked={settings.vts} onChange={vts => set({ vts })} /></header>
        <p>Sends face tracking and your enabled outputs to VTube Studio on this computer. It works without the link service.</p>
        <p className="fl-status" role="status" data-tone={!settings.vts ? 'off' : vtsConnected ? 'on' : 'wait'}>
          {!settings.vts ? 'Off' : vtsConnected ? 'Connected' : 'Waiting. Choose Allow in VTube Studio when it asks.'}
        </p>
        <div className="fl-setting"><span>API port</span><NumberField label="VTube Studio API port" value={settings.vtsPort} min={1} max={65535} step={1} onChange={port => set({ vtsPort: Math.round(port) })} /></div>
        <div className="fl-option">
          <Switch label="Also send raw blendshapes" checked={settings.sendRaw} onChange={sendRaw => set({ sendRaw })} />
          <p>Adds each ARKit blendshape as a custom parameter. VTube Studio allows 100 per plugin.</p>
        </div>
        <p className="fl-hint">In VTube Studio, turn on Start API. The AyatRender plugin bridge also uses port 8001, so give one of them another port if you run both.</p>
      </section>
      <section aria-labelledby="fl-vmc-title">
        <header><h3 id="fl-vmc-title">VMC expressions</h3><Switch hide label="Send VMC expressions" checked={settings.vmc} onChange={vmc => set({ vmc })} /></header>
        <p>Sends your enabled outputs and ARKit blendshapes over OSC to a VMC receiver on this computer. Head and body movement are not included.</p>
        <p className="fl-status" role="status" data-tone={!settings.vmc ? 'off' : connected ? 'on' : 'wait'}>
          {!settings.vmc ? 'Off' : connected ? 'Sending' : 'Waiting for the link service'}
        </p>
        <div className="fl-setting"><span>Receiver address</span><span><code>127.0.0.1:{settings.vmcPort}</code><CopyButton text={String(settings.vmcPort)} label="Copy port" /></span></div>
        {!connected && <div className="fl-option">
          <p>{window.ayatDesktop ? 'In the AyatRender menu, enable AyatLink phone relay (LAN), then turn on Phone link.' : 'VMC runs through the link service. Start it in the AyatRender folder, then turn on Phone link.'}</p>
          {!window.ayatDesktop && <Command text="npm run link" />}
          <Switch label="Phone link" checked={settings.link} onChange={link => set({ link })} />
        </div>}
        <p className="fl-hint">Set the receiving app to listen on UDP port {settings.vmcPort}. Expression names must match exactly.</p>
      </section>
    </div>
  )
}

/* Profiles */

const counts = ({ curves, outputs }: Profile) => {
  const inputs = Object.keys(curves).length
  return `${inputs} edited ${inputs === 1 ? 'input' : 'inputs'}, ${outputs.length} ${outputs.length === 1 ? 'output' : 'outputs'}`
}

function Profiles({ state, edit, dirty }: { state: LabState; edit: Edit; dirty: boolean }) {
  const { profile, presets } = state
  const suggested = isBuiltin(profile.name) ? `My ${profile.name}` : profile.name
  const [name, setName] = useState(suggested)
  const [removing, setRemoving] = useState('')
  const [over, setOver] = useState(false)
  const [saved, flash] = useFlash()
  const file = useRef<HTMLInputElement>(null)
  useEffect(() => setName(suggested), [suggested])
  const clean = name.trim()
  const exists = presets.some(preset => preset.name === clean)
  const reserved = isBuiltin(clean)
  return (
    <div className="fl-page fl-profiles">
      <section aria-labelledby="fl-current-title">
        <h3 id="fl-current-title">Current profile</h3>
        <form className="fl-save" onSubmit={event => { event.preventDefault(); if (clean && !reserved) { lab.save(clean); if (!getLabState().error) flash() } }}>
          <label className="fl-field">Name<input value={name} maxLength={100} onChange={event => setName(event.target.value)} /></label>
          <button type="submit" className="fl-primary" disabled={!clean || reserved}>{saved ? <Check size={16} /> : <Save size={16} />}
            <span aria-live="polite">{saved ? 'Saved' : exists ? 'Update saved profile' : 'Save profile'}</span></button>
        </form>
        {reserved ? <p className="fl-problem">Built-in profiles can’t be replaced. Choose another name.</p>
          : <p className="fl-hint">{profile.name}: {counts(profile)}{dirty ? '. Not saved as a profile yet.' : '.'}</p>}
        <div className="fl-drop" data-over={over || undefined}
          onDragOver={event => { event.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)}
          onDrop={event => { event.preventDefault(); setOver(false); const dropped = event.dataTransfer.files[0]; if (dropped) lab.importProfile(dropped) }}>
          <button type="button" onClick={() => file.current?.click()}><Upload size={16} />Import JSON</button>
          <button type="button" onClick={() => lab.exportProfile()}><Download size={16} />Export JSON</button>
          <span>or drop a profile here</span>
          <input ref={file} type="file" accept=".json,application/json" hidden onChange={event => {
            const chosen = event.target.files?.[0]
            if (chosen) lab.importProfile(chosen)
            event.target.value = ''
          }} />
        </div>
      </section>
      <section aria-labelledby="fl-saved-title">
        <h3 id="fl-saved-title">All profiles</h3>
        <ul className="fl-saved">
          {presets.map(preset => (
            <li key={preset.name} aria-current={preset.name === profile.name || undefined}>
              <span><strong>{preset.name}</strong><small>{isBuiltin(preset.name) ? 'Built-in, ' : ''}{counts(preset)}</small></span>
              {removing === preset.name ? <>
                <button type="button" onClick={() => setRemoving('')}>Keep</button>
                <button type="button" className="fl-danger" autoFocus onClick={() => { lab.remove(preset.name); setRemoving('') }}>Delete</button>
              </> : <>
                <button type="button" disabled={preset.name === profile.name && !dirty} onClick={() => edit(() => structuredClone(preset))}>{preset.name === profile.name ? dirty ? 'Revert' : 'Loaded' : 'Load'}</button>
                {isBuiltin(preset.name) ? <i /> : <button type="button" className="fl-icon" onClick={() => setRemoving(preset.name)} aria-label={`Delete ${preset.name}`} title="Delete"><Trash2 size={15} /></button>}
              </>}
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}

/* Shell */

const tabs: { id: Tab; label: string; icon: LucideIcon }[] = [
  { id: 'connect', label: 'Connect', icon: Smartphone }, { id: 'inputs', label: 'Inputs', icon: SlidersHorizontal },
  { id: 'outputs', label: 'Outputs', icon: Sigma }, { id: 'send', label: 'Send', icon: Send }, { id: 'profiles', label: 'Profiles', icon: Layers },
]

export default function FaceLab({ onClose }: { onClose: () => void }) {
  const current = useLab()
  // Each profile edit clears results until the next frame. Hold the last ones so values don't flicker.
  const held = useRef(current)
  if (Object.keys(current.outputs).length || !current.profile.outputs.some(output => output.enabled)) held.current = current
  const state: LabState = { ...current, outputs: held.current.outputs, errors: held.current.errors }
  const live = useStudio().face || state.tracking
  const { profile, presets } = state
  const [tab, setTab] = useState<Tab>(state.settings.link || state.activeTransport ? 'inputs' : 'connect')
  const [input, setInput] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  const latest = useRef(profile)
  const past = useRef<Profile[]>([])
  const future = useRef<Profile[]>([])
  const last = useRef({ key: '', time: 0 })
  const [, setHistory] = useState(0)

  // Imports change the profile without going through edit, so record them here.
  useEffect(() => {
    if (profile === latest.current) return
    const contents = ({ curves, outputs }: Profile) => JSON.stringify([curves, outputs])
    if (contents(profile) !== contents(latest.current)) {
      past.current = [...past.current.slice(-99), latest.current]
      future.current = []
      setHistory(count => count + 1)
    }
    latest.current = profile
  }, [profile])
  useEffect(() => {
    const node = dialog.current
    node?.showModal()
    return () => node?.close()
  }, [])

  const apply = useCallback((next: Profile) => {
    const before = getLabState().profile
    lab.setProfile(next)
    latest.current = getLabState().profile
    setHistory(count => count + 1)
    return latest.current !== before
  }, [])
  const edit = useCallback<Edit>((change, key = '') => {
    const now = performance.now()
    const before = latest.current
    if (!apply(change(before))) return
    // Merge a drag or a run of typing into one undo step.
    if (!key || key !== last.current.key || now - last.current.time > 700) past.current = [...past.current.slice(-99), before]
    last.current = { key, time: now }
    future.current = []
  }, [apply])
  const travel = useCallback((from: { current: Profile[] }, to: { current: Profile[] }) => {
    const next = from.current.at(-1)
    if (!next) return
    from.current = from.current.slice(0, -1)
    to.current = [...to.current, latest.current]
    last.current = { key: '', time: 0 }
    apply(next)
  }, [apply])
  const undo = () => travel(past, future)
  const redo = () => travel(future, past)

  const dirty = useMemo(() => {
    const preset = presets.find(entry => entry.name === profile.name)
    return !preset || JSON.stringify(preset) !== JSON.stringify(profile)
  }, [presets, profile])
  const failures = profile.outputs.filter(output => output.enabled && state.errors[output.name]).length
  const status = linkStatus(state)

  const onKeyDown = (event: KeyboardEvent<HTMLDialogElement>) => {
    // Studio shortcuts listen on the window and must not fire behind the modal.
    event.stopPropagation()
    const typing = (event.target as Element).matches('textarea, input:not([type=range], [type=checkbox], [type=radio])')
    if (typing || !(event.ctrlKey || event.metaKey) || event.altKey) return
    const key = event.key.toLowerCase()
    if (key === 'z' && !event.shiftKey) undo()
    else if (key === 'y' || key === 'z') redo()
    else return
    event.preventDefault()
  }
  const onTabKey = (event: KeyboardEvent) => {
    const at = tabs.findIndex(entry => entry.id === tab)
    const next = event.key === 'ArrowRight' ? (at + 1) % tabs.length : event.key === 'ArrowLeft' ? (at + tabs.length - 1) % tabs.length
      : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : -1
    if (next < 0) return
    event.preventDefault()
    setTab(tabs[next].id)
    document.getElementById('fl-tab-' + tabs[next].id)?.focus()
  }
  const region = tab === 'inputs' ? groupOf(input || state.inputs[0] || '') : null
  let panel: ReactNode
  if (tab === 'connect') panel = <Connect state={state} />
  else if (tab === 'inputs') panel = <Inputs state={state} live={live} edit={edit} selected={input} onSelect={setInput} />
  else if (tab === 'outputs') panel = <Outputs state={state} edit={edit} />
  else if (tab === 'send') panel = <Destinations state={state} />
  else panel = <Profiles state={state} edit={edit} dirty={dirty} />

  return (
    <dialog ref={dialog} className="fl" aria-labelledby="fl-title" onKeyDown={onKeyDown} onCancel={event => { event.preventDefault(); onClose() }}>
      <header className="fl-head">
        <h2 id="fl-title"><ScanFace size={20} />Face Lab</h2>
        <button type="button" className="fl-link-state" data-tone={status.tone} onClick={() => setTab('connect')} title="Open connection settings"><Radio size={14} /><span role="status">{status.text}</span></button>
        <div className="fl-profile">
          <select aria-label="Tracking profile" value={presets.some(preset => preset.name === profile.name) ? profile.name : ''}
            onChange={event => { const preset = presets.find(entry => entry.name === event.target.value); if (preset) edit(() => structuredClone(preset)) }}>
            {!presets.some(preset => preset.name === profile.name) && <option value="" disabled>{profile.name || 'Untitled'}</option>}
            {presets.map(preset => <option key={preset.name} value={preset.name}>{preset.name}{preset.name === profile.name && dirty ? ' (edited)' : ''}</option>)}
          </select>
          <button type="button" className="fl-icon" disabled={!dirty || !profile.name.trim()} onClick={() => isBuiltin(profile.name) ? setTab('profiles') : lab.save(profile.name)} aria-label="Save profile" title={dirty ? 'Save changes' : 'All changes saved'}><Save size={16} /></button>
          <button type="button" className="fl-icon" disabled={!past.current.length} onClick={undo} aria-label="Undo" title="Undo (Ctrl+Z)"><Undo2 size={16} /></button>
          <button type="button" className="fl-icon" disabled={!future.current.length} onClick={redo} aria-label="Redo" title="Redo (Ctrl+Shift+Z)"><Redo2 size={16} /></button>
        </div>
        <button type="button" className="fl-icon fl-close" onClick={onClose} aria-label="Close Face Lab" title="Close"><X size={19} /></button>
      </header>
      {state.error && <div className="fl-alert" role="alert"><TriangleAlert size={16} /><p>{state.error}</p>
        <button type="button" className="fl-icon" onClick={() => lab.clearError()} aria-label="Dismiss error"><X size={16} /></button></div>}
      <div className="fl-body">
        <Monitor state={state} live={live} region={region} />
        <div className="fl-work">
          <div className="fl-tabs" role="tablist" aria-label="Face Lab sections" onKeyDown={onTabKey}>
            {tabs.map(({ id, label, icon: Icon }) => (
              <button type="button" role="tab" key={id} id={'fl-tab-' + id} aria-selected={tab === id} aria-controls="fl-panel" tabIndex={tab === id ? 0 : -1} onClick={() => setTab(id)}>
                <Icon size={16} />{label}
                {id === 'outputs' && failures > 0 && <b className="fl-count" aria-label={`${failures} with errors`}>{failures}</b>}
              </button>
            ))}
          </div>
          <div id="fl-panel" className="fl-panel" role="tabpanel" aria-labelledby={'fl-tab-' + tab} key={tab}>{panel}</div>
        </div>
      </div>
    </dialog>
  )
}
