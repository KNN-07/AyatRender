import { createRenderer } from './renderer'
import { openBundle } from './runtime'

export type RigInfo = {
  meshes: string[]
  physics: boolean
  textures: number
  resolution: number
  loaded: number
  loadTime: number
}
export interface Rig {
  info: RigInfo
  aspect: number
  parameters: { id: string; min: number; max: number; default: number }[]
  expressions: string[]
  motions: string[]
  duration(name: string): number
  render(ctx: CanvasRenderingContext2D, dt: number, values: Record<string, number>, physics: boolean): void
  setExpression(name: string | null): void
  playMotion(name: string, loop?: boolean): void
  dispose(): void
}

function uniqueNames(names: string[], fallback: string) {
  const used = new Set<string>()
  return names.map((name, index) => {
    const title = name.trim() || `${fallback} ${index + 1}`
    let result = title
    for (let n = 2; used.has(result); n++) result = `${title} (${n})`
    used.add(result)
    return result
  })
}

export async function loadModel(files: File[], entry?: string): Promise<Rig> {
  const started = performance.now()
  const { model, runtime, textures } = await openBundle(files, entry)
  const renderer = await createRenderer(runtime, model, textures)
  let active: { runtime: typeof runtime; renderer: typeof renderer } | null = { runtime, renderer }
  const parameters = model.parameters.map(({ id, min, max, default: initial }) => ({
    id,
    min,
    max,
    default: initial,
  }))
  const expressions = uniqueNames(model.expressions, 'Expression')
  const motions = uniqueNames(
    model.motions.map(([name]) => name),
    'Motion',
  )
  let expression = -1,
    motion = -1,
    time = 0,
    loop = false
  return {
    info: {
      meshes: model.meshes.map((m) => m.id),
      physics: model.physics,
      textures: textures.length,
      resolution: renderer.resolution,
      loaded: performance.now(),
      loadTime: Math.round(performance.now() - started),
    },
    aspect: model.canvas.width / model.canvas.height,
    parameters,
    expressions,
    motions,
    duration(name) {
      return model.motions[motions.indexOf(name)]?.[1] ?? 0
    },
    render(ctx, dt, values, physics) {
      if (!active) return
      const { runtime, renderer } = active
      dt = Number.isFinite(dt) ? Math.max(0, dt) : 0
      const input = new Float32Array(runtime.memory.buffer, model.values, parameters.length)
      for (let i = 0; i < parameters.length; i++) {
        const p = parameters[i]
        const value = values[p.id]
        input[i] = Number.isFinite(value) ? value : p.default
      }
      if (motion !== -1) {
        const duration = model.motions[motion][1]
        time += dt
        if (time > duration) {
          if (loop && duration > 0) time %= duration
          else motion = -1
        }
      }
      const count = runtime.frame(dt, physics, expression, motion, time, loop)
      renderer.render(ctx, count)
    },
    setExpression(name) {
      expression = name ? expressions.indexOf(name) : -1
    },
    playMotion(name, repeat) {
      motion = motions.indexOf(name)
      time = 0
      loop = repeat ?? model.motions[motion]?.[2] ?? false
    },
    dispose() {
      active?.renderer.dispose()
      active = null
    },
  }
}
