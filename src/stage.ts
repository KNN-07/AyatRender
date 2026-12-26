import { animatedPicture } from './animated'
import type { Item, Pose, StudioState, Studio, Mapping } from './contract'
import { loadModel, type Rig } from './engine'
import { filesFor, dimensions, type Picture, loadPicture, library, source } from './assets'
import { applyExpression, autoMapping, drive, clamp, type Values } from './animation'

type Context = CanvasRenderingContext2D
const rad = Math.PI / 180
function transform(ctx: Context, p: Pose) {
  ctx.translate((ctx.canvas.width * p.x) / 100, (ctx.canvas.height * p.y) / 100)
  ctx.rotate(p.rotation * rad)
  ctx.scale(p.mirror ? -1 : 1, 1)
}

// Scene positions are in screen percentages. Account for the stage aspect ratio
// when rotating a pinned accessory about the model's center.
export function pinnedPose<T extends Pose>(item: T, old: Pose, next: Pose, aspect: number): T {
  const scale = next.scale / old.scale
  const mirror = old.mirror !== next.mirror
  const angle = next.rotation - (mirror ? -old.rotation : old.rotation)
  const c = Math.cos(angle * rad) * scale,
    s = Math.sin(angle * rad) * scale
  const x = (item.x - old.x) * aspect * (mirror ? -1 : 1),
    y = item.y - old.y
  return {
    ...item,
    x: next.x + (x * c - y * s) / aspect,
    y: next.y + x * s + y * c,
    scale: item.scale * scale,
    rotation: angle + (mirror ? -item.rotation : item.rotation),
    mirror: item.mirror !== mirror,
  }
}

function grainPattern() {
  const grain = document.createElement('canvas')
  grain.width = grain.height = 192
  const ctx = grain.getContext('2d')!
  const pixels = ctx.createImageData(192, 192)
  for (let i = 0; i < pixels.data.length; i += 4) {
    const gray = Math.random() * 255
    pixels.data.set([gray, gray, gray, 255], i)
  }
  ctx.putImageData(pixels, 0, 0)
  return ctx.createPattern(grain, 'repeat')!
}

export function broadcasting(state: StudioState) {
  return Object.values(state.outputs).some((output) =>
    ['starting', 'live', 'stopping'].includes(output.status),
  )
}

export class Stage {
  canvas = document.createElement('canvas')
  private scratch = document.createElement('canvas')
  private companions = new Map<
    string,
    { rig: Rig; defaults: Record<string, Mapping>; previous: Values; ctx: Context }
  >()
  private images = new Map<string, Picture>()
  private pending = new Map<string, AbortController>()
  private grain?: CanvasPattern
  view: HTMLCanvasElement | null = null
  private popup: Window | null = null
  private screen?: HTMLCanvasElement
  private hitBoxes: { id: string; x: number; y: number; w: number; h: number; angle: number }[] = []
  mouse = { x: 0, y: 0 }
  private error: (message: string) => void

  constructor(onError: (message: string) => void) {
    this.error = onError
  }

  async prepare(id: string, thumb: string | undefined) {
    if (this.pending.has(id) || this.images.has(id)) return
    const src = source(id) ?? thumb
    if (!src) return
    const load = new AbortController()
    this.pending.set(id, load)
    try {
      if (id.startsWith('rig:')) {
        const rig = await loadModel(await filesFor(id.slice(4)))
        if (load.signal.aborted) {
          rig.dispose()
          return
        }
        const buffer = document.createElement('canvas')
        buffer.height = 600
        buffer.width = clamp(Math.round(600 * rig.aspect), 1, 2048)
        this.companions.set(id, {
          rig,
          defaults: autoMapping(rig.parameters, []),
          previous: {},
          ctx: buffer.getContext('2d')!,
        })
        this.images.set(id, buffer)
        return
      }
      const file = library.get(id)?.files[0]
      const frame = file && (await animatedPicture(file, load.signal))
      const picture = frame ?? (await loadPicture(src, file?.type.startsWith('video/')))
      if (load.signal.aborted) {
        if (picture instanceof HTMLVideoElement) picture.pause()
        return
      }
      this.images.set(id, picture)
    } catch (e) {
      this.pending.delete(id)
      if (!load.signal.aborted)
        this.error(id.startsWith('rig:') ? String(e) : 'This image or video could not be decoded.')
    }
  }
  // Duplicate instances of a live item share one simulation and one texture.
  drawCompanions(
    state: StudioState,
    inputs: Values,
    maps: Record<string, Record<string, Mapping>>,
    ranges: Record<string, [number, number]>,
    dt: number,
  ) {
    for (const [id, entry] of this.companions) {
      if (!state.scene.items.some((item) => item.assetId === id && !item.hidden)) continue
      const { rig, ctx } = entry
      const bindings = maps[id.slice(4)] ?? entry.defaults
      const values = drive(
        rig.parameters,
        bindings,
        inputs,
        ranges,
        entry.previous,
        dt,
        state.settings.smoothing,
      )
      entry.previous = { ...values }
      const name = state.scene.expression
      if (!rig.expressions.includes(name)) applyExpression(name, values)
      rig.setExpression(name || null)
      const { width, height } = ctx.canvas
      ctx.clearRect(0, 0, width, height)
      ctx.save()
      try {
        ctx.translate(width / 2, height / 2)
        ctx.scale(height / 1000, height / 1000)
        rig.render(ctx, dt, values, state.settings.physics)
      } catch (e) {
        this.release(id)
        this.error('Live item failed. ' + String(e))
      } finally {
        ctx.restore()
      }
    }
  }
  release(id: string) {
    this.companions.get(id)?.rig.dispose()
    this.companions.delete(id)
    const image = this.images.get(id)
    if (image instanceof HTMLVideoElement) {
      image.pause()
      image.removeAttribute('src')
      image.load()
    }
    this.images.delete(id)
    this.pending.get(id)?.abort()
    this.pending.delete(id)
  }
  draw(state: StudioState, rig: Rig | undefined, values: Values, dt: number, rise: number, full = false) {
    const { scene, settings } = state
    // Scale only the interactive preview. Photos, recordings and output always
    // render at the selected resolution, including when the app is minimized.
    const scale =
      full || state.recording || state.output || broadcasting(state) || !this.view
        ? 1
        : Math.min(
            1,
            Math.max(360, this.view.clientHeight * Math.max(1.25, devicePixelRatio)) / settings.height,
          )
    const w = Math.round(settings.width * scale),
      h = Math.round(settings.height * scale)
    const blur = scene.effects.blur * scale
    const f = scene.effects
    const filter =
      f.brightness !== 100 || f.saturation !== 100 || f.contrast !== 100 || f.hue || f.blur || f.bloom
    const target = filter ? this.scratch : this.canvas
    if (target.width !== w || target.height !== h) {
      target.width = w
      target.height = h
    }
    const ctx = target.getContext('2d')!
    ctx.clearRect(0, 0, w, h)
    if (scene.background === 'color') {
      ctx.fillStyle = scene.color
      ctx.fillRect(0, 0, w, h)
    } else if (scene.background !== 'transparent') {
      const bg = this.images.get(scene.background)
      if (bg) {
        const [iw, ih] = dimensions(bg)
        const scale = Math.max(w / iw, h / ih)
        if (iw && ih) ctx.drawImage(bg, (w - iw * scale) / 2, (h - ih * scale) / 2, iw * scale, ih * scale)
      }
    }
    const p = scene.pose
    const moving = { ...p, y: p.y + rise * p.scale }
    const head = {
      ...moving,
      x: moving.x + ((values.ParamAngleX ?? 0) * 0.12 * p.scale * (p.mirror ? -1 : 1) * h) / w,
      y: moving.y - (values.ParamAngleY ?? 0) * 0.09 * p.scale,
      rotation: moving.rotation + (values.ParamAngleZ ?? 0) * 0.6 * (p.mirror ? -1 : 1),
    }
    this.hitBoxes = []
    const item = (it: Item) => {
      if (it.hidden) return
      const image = this.images.get(it.assetId ?? '')
      if (!image) return
      const a = it.pinned ? pinnedPose(it, p, head, w / h) : it
      const [iw, ih] = dimensions(image)
      const sh = h * a.scale,
        sw = (sh * iw) / ih
      ctx.save()
      transform(ctx, a)
      ctx.globalAlpha = a.opacity
      ctx.drawImage(image, -sw / 2, -sh / 2, sw, sh)
      ctx.restore()
      if (!it.locked)
        this.hitBoxes.push({
          id: it.id,
          x: (w * a.x) / 100,
          y: (h * a.y) / 100,
          w: sw,
          h: sh,
          angle: a.rotation * rad,
        })
    }
    for (const it of scene.items) if (it.behind) item(it)
    if (rig) {
      ctx.save()
      try {
        transform(ctx, moving)
        ctx.scale((h * p.scale) / 1000, (h * p.scale) / 1000)
        rig.render(ctx, dt, values, settings.physics)
      } finally {
        ctx.restore()
      }
    }
    for (const it of scene.items) if (!it.behind) item(it)
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w
      this.canvas.height = h
    }
    const out = this.canvas.getContext('2d')!
    out.save()
    if (filter) {
      out.clearRect(0, 0, w, h)
      out.filter =
        'brightness(' +
        f.brightness +
        '%) contrast(' +
        f.contrast +
        '%) saturate(' +
        f.saturation +
        '%) hue-rotate(' +
        f.hue +
        'deg) blur(' +
        blur +
        'px)'
      out.drawImage(target, 0, 0)
      if (f.bloom) {
        out.filter = 'brightness(1.3) blur(' + Math.round(h * 0.018) + 'px)'
        out.globalCompositeOperation = 'screen'
        out.globalAlpha = f.bloom * 0.008
        out.drawImage(target, 0, 0)
      }
      out.filter = 'none'
    }
    out.globalCompositeOperation = 'source-atop'
    if (f.vignette) {
      const gradient = out.createRadialGradient(w / 2, h / 2, h * 0.2, w / 2, h / 2, Math.hypot(w, h) * 0.5)
      gradient.addColorStop(0, 'transparent')
      gradient.addColorStop(1, '#11091c')
      out.fillStyle = gradient
      out.globalAlpha = f.vignette / 100
      out.fillRect(0, 0, w, h)
    }
    if (f.grain) {
      out.fillStyle = this.grain ??= grainPattern()
      out.globalAlpha = f.grain * 0.003
      const dx = -Math.random() * 190,
        dy = -Math.random() * 190
      out.translate(dx, dy)
      out.fillRect(0, 0, w - dx, h - dy)
    }
    out.restore()
    for (const dest of [this.view, this.screen]) {
      if (!dest) continue
      if (dest.width !== w || dest.height !== h) {
        dest.width = w
        dest.height = h
      }
      const copy = dest.getContext('2d')!
      copy.globalCompositeOperation = 'copy'
      copy.drawImage(this.canvas, 0, 0)
    }
  }

  openOutput(onClose: () => void) {
    if (this.popup && !this.popup.closed) {
      this.popup.close()
      return false
    }
    const win = window.open('', '_blank', 'popup,width=960,height=540')
    if (!win) throw Error('Allow pop-ups for this site to open the output window.')
    this.popup = win
    win.document.title = 'AyatRender Output'
    win.document.body.style.cssText =
      'margin:0;display:grid;place-items:center;width:100vw;height:100vh;overflow:hidden;background:transparent'
    const canvas = (this.screen = win.document.createElement('canvas'))
    canvas.style.cssText = 'display:block;width:100%;height:100%;object-fit:contain'
    win.document.body.appendChild(canvas)
    win.addEventListener(
      'pagehide',
      () => {
        if (win === this.popup) {
          this.popup = null
          this.screen = undefined
          onClose()
        }
      },
      { once: true },
    )
    return true
  }

  private events?: AbortController
  attach(canvas: HTMLCanvasElement | null, studio: Studio, get: () => StudioState) {
    this.events?.abort()
    this.view = canvas
    if (!canvas) return
    this.events = new AbortController()
    const options = { signal: this.events.signal }
    canvas.style.touchAction = 'none'
    canvas.dataset.ayatStage = 'true'
    const pointers = new Map<number, { x: number; y: number }>()
    let pinch: { id: string; distance: number; scale: number } | undefined
    const distance = () => {
      const [a, b] = [...pointers.values()]
      return Math.hypot(a.x - b.x, a.y - b.y)
    }
    let drag: { id: string; pointer: number; x: number; y: number; start: Pose } | undefined
    const point = (e: MouseEvent) => {
      const rect = canvas.getBoundingClientRect()
      return {
        x: (100 * (e.clientX - rect.left)) / rect.width,
        y: (100 * (e.clientY - rect.top)) / rect.height,
      }
    }
    const pick = (id: string) => get().scene.items.find((it) => it.id === id) ?? get().scene.pose
    canvas.addEventListener(
      'pointerdown',
      (e) => {
        if (e.button !== 0) return
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
        canvas.setPointerCapture(e.pointerId)
        if (pointers.size >= 2) {
          const id = get().selected
          drag = undefined
          if (!pick(id).locked) pinch = { id, distance: Math.max(1, distance()), scale: pick(id).scale }
          return
        }
        const pt = point(e)
        const hit = [...this.hitBoxes].reverse().find((box) => {
          const x = (pt.x * canvas.width) / 100 - box.x,
            y = (pt.y * canvas.height) / 100 - box.y
          const c = Math.cos(box.angle),
            s = Math.sin(box.angle)
          return Math.abs(x * c + y * s) < box.w / 2 && Math.abs(y * c - x * s) < box.h / 2
        })
        const id = hit?.id ?? ''
        studio.select(id)
        if (pick(id).locked) return
        drag = { ...pt, id, pointer: e.pointerId, start: pick(id) }
      },
      options,
    )
    canvas.addEventListener(
      'pointermove',
      (e) => {
        if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
        if (pinch && pointers.size >= 2) {
          const { id } = pinch
          const scale = clamp((pinch.scale * distance()) / pinch.distance, id ? 0.02 : 0.1, id ? 2 : 4)
          if (id) studio.item(id, { scale })
          else studio.pose({ scale })
          return
        }
        const pt = point(e)
        this.mouse = { x: clamp(pt.x / 50 - 1, -1), y: clamp(1 - pt.y / 50, -1) }
        if (!drag || e.pointerId !== drag.pointer) return
        const patch = {
          x: clamp(drag.start.x + pt.x - drag.x, 0, 100),
          y: clamp(drag.start.y + pt.y - drag.y, 0, 100),
        }
        if (drag.id) studio.item(drag.id, patch)
        else studio.pose(patch)
      },
      options,
    )
    canvas.addEventListener(
      'lostpointercapture',
      (e) => {
        drag = pinch = undefined
        pointers.delete(e.pointerId)
      },
      options,
    )
    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault()
        const id = get().selected,
          p = pick(id)
        if (p.locked) return
        const scale = clamp(p.scale * Math.exp(-0.001 * e.deltaY), id ? 0.02 : 0.1, id ? 2 : 4)
        if (id) studio.item(id, { scale })
        else studio.pose({ scale })
      },
      { ...options, passive: false },
    )
    canvas.addEventListener(
      'dblclick',
      () => {
        if (!get().selected && !get().scene.pose.locked) studio.resetPose()
      },
      options,
    )
  }
  dispose() {
    this.events?.abort()
    this.popup?.close()
    for (const id of this.pending.keys()) this.release(id)
  }
}
