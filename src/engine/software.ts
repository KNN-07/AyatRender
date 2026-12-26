import type { Material, Model, Runtime } from './runtime'

// CPU fallback for machines where Chromium cannot initialize a WebGL device.
// The same WASM player supplies deformed triangles, draw order and masks.
type Surface = CanvasRenderingContext2D
function surface(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw Error('This browser has no available canvas renderer.')
  return ctx
}

const modes: GlobalCompositeOperation[] = [
  'source-over',
  'lighter',
  'multiply',
  'lighter',
  'lighter',
  'darken',
  'multiply',
  'color-burn',
  'source-over',
  'lighten',
  'screen',
  'color-dodge',
  'overlay',
  'soft-light',
  'hard-light',
  'source-over',
  'color',
  'luminosity',
]

// At each pixel center, interpolate texture coordinates in the deformed triangle.
// Adjacent triangles write to the same temporary mesh, never blending a shared edge twice.
function triangle(
  output: ImageData,
  texture: ImageData,
  xy: Float32Array,
  uv: Float32Array,
  a: number,
  b: number,
  c: number,
  command?: Float32Array,
) {
  const { width: w, height: h, data: dst } = output
  const { width: tw, height: th, data: src } = texture
  const x = xy[a],
    y = xy[a + 1],
    bx = xy[b] - x,
    by = xy[b + 1] - y,
    cx = xy[c] - x,
    cy = xy[c + 1] - y
  const det = bx * cy - by * cx
  if (!Number.isFinite(det) || Math.abs(det) < 1e-7) return
  const left = Math.max(0, Math.ceil(Math.min(x, xy[b], xy[c]) - 0.5))
  const right = Math.min(w - 1, Math.floor(Math.max(x, xy[b], xy[c]) - 0.5))
  const top = Math.max(0, Math.ceil(Math.min(y, xy[b + 1], xy[c + 1]) - 0.5))
  const bottom = Math.min(h - 1, Math.floor(Math.max(y, xy[b + 1], xy[c + 1]) - 0.5))
  const u = uv[a],
    v = uv[a + 1],
    bu = uv[b] - u,
    bv = uv[b + 1] - v,
    cu = uv[c] - u,
    cv = uv[c + 1] - v
  const tint =
    command &&
    (command[2] !== 1 || command[3] !== 1 || command[4] !== 1 || command[5] || command[6] || command[7])
  for (let py = top; py <= bottom; py++) {
    const dy = py + 0.5 - y
    for (let px = left; px <= right; px++) {
      const dx = px + 0.5 - x
      const s = (dx * cy - dy * cx) / det,
        t = (dy * bx - dx * by) / det
      if (s < -1e-6 || t < -1e-6 || s + t > 1.000001) continue
      const tx = Math.max(0, Math.min(tw - 1, Math.floor((u + s * bu + t * cu) * tw)))
      const ty = Math.max(0, Math.min(th - 1, Math.floor((v + s * bv + t * cv) * th)))
      const from = (ty * tw + tx) * 4,
        to = (py * w + px) * 4
      for (let k = 0; k < 3; k++) {
        if (tint && command) {
          const channel = src[from + k] * command[2 + k]
          dst[to + k] = channel + (255 - channel) * command[5 + k]
        } else dst[to + k] = src[from + k]
      }
      dst[to + 3] = src[from + 3]
    }
  }
}

export async function createSoftwareRenderer(runtime: Runtime, model: Model, images: Blob[]) {
  const c = model.canvas,
    aspect = c.width / c.height
  const height = Math.max(1, Math.round(Math.min(640, 960 / aspect)))
  const width = Math.max(1, Math.round(height * aspect))
  const stage = surface(width, height),
    mesh = surface(width, height),
    scratch = mesh.createImageData(width, height)
  const textures: ImageData[] = []
  let resolution = 0
  for (const [i, image] of images.entries()) {
    if (!model.meshes.some((m) => m.count && m.texture === i)) continue
    const bitmap = await createImageBitmap(image)
    try {
      resolution = Math.max(resolution, bitmap.width, bitmap.height)
      const scale = Math.min(1, 4096 / Math.max(bitmap.width, bitmap.height))
      const w = Math.max(1, Math.round(bitmap.width * scale)),
        h = Math.max(1, Math.round(bitmap.height * scale))
      const page = surface(w, h)
      page.drawImage(bitmap, 0, 0, w, h)
      textures[i] = page.getImageData(0, 0, w, h)
    } finally {
      bitmap.close()
    }
  }
  const memory = runtime.memory.buffer
  let floats = 0
  const geometry = model.meshes.map((m) => {
    const start = floats
    floats += m.floats
    return {
      start,
      xy: new Float32Array(m.floats),
      uv: new Float32Array(memory, m.uv, m.floats).slice(),
      indices: new Uint16Array(memory, m.indices, m.count).slice(),
      texture: textures[m.texture],
    }
  })
  const depth = model.meshes.reduce((n, m) => Math.max(n, m.layers.length), 0)
  if (depth > 16) throw Error('Model has more than 16 nested offscreen layers')
  const buffers = [stage, ...Array.from({ length: depth }, () => surface(width, height))]
  const masked = surface(width, height)
  const masks = [surface(width, height), surface(width, height)]

  function raster(index: number, command?: Float32Array) {
    const g = geometry[index]
    scratch.data.fill(0)
    if (g?.texture)
      for (let i = 0; i < g.indices.length; i += 3) {
        triangle(
          scratch,
          g.texture,
          g.xy,
          g.uv,
          2 * g.indices[i],
          2 * g.indices[i + 1],
          2 * g.indices[i + 2],
          command,
        )
      }
    mesh.putImageData(scratch, 0, 0)
  }
  function composite(dest: Surface, src: Surface, material: Material, opacity: number) {
    let mask: Surface | undefined
    for (const group of material.clips) {
      const layer: Surface = mask === masks[0] ? masks[1] : masks[0]
      layer.clearRect(0, 0, width, height)
      for (const id of group) {
        raster(id)
        layer.drawImage(mesh.canvas, 0, 0)
      }
      if (mask) {
        layer.globalCompositeOperation = 'destination-in'
        layer.drawImage(mask.canvas, 0, 0)
        layer.globalCompositeOperation = 'source-over'
      }
      mask = layer
    }
    if (mask) {
      src.globalCompositeOperation = material.inverted ? 'destination-out' : 'destination-in'
      src.drawImage(mask.canvas, 0, 0)
      src.globalCompositeOperation = 'source-over'
    }
    dest.globalAlpha = opacity
    dest.globalCompositeOperation =
      material.alpha === 1
        ? 'source-atop'
        : material.alpha === 2
          ? 'source-out'
          : (modes[material.color] ?? 'source-over')
    dest.drawImage(src.canvas, 0, 0)
    dest.globalAlpha = 1
    dest.globalCompositeOperation = 'source-over'
  }

  return {
    resolution,
    render(ctx: Surface, count: number) {
      const memory = runtime.memory.buffer
      const positions = new Float32Array(memory, model.positions, floats)
      for (const { start, xy } of geometry)
        for (let i = 0; i < xy.length; i += 2) {
          xy[i] = ((c.origin_x + c.pixels_per_unit * positions[start + i]) * width) / c.width
          xy[i + 1] = ((c.origin_y + c.pixels_per_unit * positions[start + i + 1]) * height) / c.height
        }
      const commands = new Float32Array(memory, model.commands, count * 8)
      const opacity = new Float32Array(memory, model.opacity, model.layers.length)
      const stack: number[] = []
      const close = () => {
        const id = stack.pop()!
        composite(buffers[stack.length], buffers[stack.length + 1], model.layers[id]!, opacity[id])
      }
      stage.clearRect(0, 0, width, height)
      for (let i = 0; i < commands.length; i += 8) {
        const index = commands[i],
          m = model.meshes[index]
        let shared = 0
        while (shared < stack.length && stack[shared] === m.layers[shared]) shared++
        while (stack.length > shared) close()
        while (stack.length < m.layers.length) {
          stack.push(m.layers[stack.length])
          buffers[stack.length].clearRect(0, 0, width, height)
        }
        // Mask sources also use the scratch mesh. Preserve the current layer
        // while generating its mask, including when the mask source is hidden.
        raster(index, commands.subarray(i, i + 8))
        const source = m.material.clips.length ? masked : mesh
        if (source === masked) masked.putImageData(scratch, 0, 0)
        composite(buffers[stack.length], source, m.material, commands[i + 1])
      }
      while (stack.length) close()
      ctx.drawImage(stage.canvas, -500 * aspect, -500, 1000 * aspect, 1000)
    },
    dispose() {
      textures.length = 0
      geometry.length = 0
    },
  }
}
