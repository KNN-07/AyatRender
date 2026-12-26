import { createSoftwareRenderer } from './software'
import { fragment, vertex } from './shaders'
import type { Material, Model, Runtime } from './runtime'

interface Surface {
  texture: WebGLTexture
  framebuffer: WebGLFramebuffer
}

function programFor(gl: WebGL2RenderingContext, extended: boolean) {
  const program = gl.createProgram()!
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment(extended)],
  ] as const) {
    const shader = gl.createShader(type)!
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
      throw new Error(`Model shader failed. ${gl.getShaderInfoLog(shader)}`)
    gl.attachShader(program, shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS))
    throw new Error(`Model shader failed. ${gl.getProgramInfoLog(program)}`)
  gl.useProgram(program)
  return program
}

export async function createRenderer(runtime: Runtime, model: Model, images: Blob[]) {
  const canvas = document.createElement('canvas')
  const c = model.canvas
  const scale = Math.min(Math.max(1080, Math.min(c.height, 1440)) / c.height, 2048 / c.width)
  canvas.width = Math.max(1, Math.round(c.width * scale))
  canvas.height = Math.max(1, Math.round(c.height * scale))
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    depth: false,
  })
  if (!gl) return createSoftwareRenderer(runtime, model, images)
  const dispose = () => gl.getExtension('WEBGL_lose_context')?.loseContext()
  try {
    let resolution = 0
    const pages: WebGLTexture[] = []
    const maxSize = gl.getParameter(gl.MAX_TEXTURE_SIZE)
    for (const [i, image] of images.entries()) {
      if (!model.meshes.some((mesh) => mesh.texture === i && mesh.count)) continue
      const bitmap = await createImageBitmap(image, { premultiplyAlpha: 'premultiply' }).catch(() => {
        const label = image instanceof File ? image.name : `#${i + 1}`
        throw new Error(`Unable to decode model texture ${label}`)
      })
      try {
        if (bitmap.width > maxSize || bitmap.height > maxSize)
          throw new Error(`Texture #${i + 1} exceeds the GPU limit of ${maxSize}px`)
        resolution = Math.max(resolution, bitmap.width, bitmap.height)
        pages[i] = makeTexture(gl, bitmap)
      } finally {
        bitmap.close()
      }
    }
    const draw = setup(gl, runtime, model, pages, canvas.width, canvas.height)
    const maxH = canvas.height
    // Offscreen layers and extended compositing sample the entire framebuffer.
    // For simple rigs render at the actual display size, retaining full-size masks.
    const canScale = model.meshes.every((m) => !m.layers.length && m.material.color <= 2 && !m.material.alpha)
    if (canScale) gl.enable(gl.SCISSOR_TEST)
    const width = (c.width / c.height) * 1000
    return {
      resolution,
      render(ctx: CanvasRenderingContext2D, count: number) {
        if (canScale) {
          const matrix = ctx.getTransform()
          const h = Math.min(
            maxH,
            Math.max(256, Math.ceil((1000 * Math.hypot(matrix.a, matrix.b)) / 64) * 64),
          )
          if (canvas.height !== h) {
            canvas.height = h
            canvas.width = Math.max(1, Math.round((width * h) / 1000))
          }
          gl.viewport(0, 0, canvas.width, h)
          gl.scissor(0, 0, canvas.width, h)
        }
        draw(count)
        ctx.drawImage(canvas, -width / 2, -500, width, 1000)
      },
      dispose,
    }
  } catch (error) {
    dispose()
    throw error
  }
}

function makeTexture(gl: WebGL2RenderingContext, bitmap?: ImageBitmap) {
  const t = gl.createTexture()!
  gl.bindTexture(gl.TEXTURE_2D, t)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, bitmap ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  if (bitmap) {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap)
    gl.generateMipmap(gl.TEXTURE_2D)
  } else {
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, gl.drawingBufferWidth, gl.drawingBufferHeight)
  }
  return t
}

function setup(
  gl: WebGL2RenderingContext,
  runtime: Runtime,
  model: Model,
  pages: WebGLTexture[],
  width: number,
  height: number,
) {
  const materials = [...model.meshes.map((m) => m.material), ...model.layers.filter((m) => m !== null)]
  const extended = materials.some((m) => m.color > 2 || (m.color === 0 && m.alpha !== 0))
  const program = programFor(gl, extended)
  const uniform = (name: string) => gl.getUniformLocation(program, name)
  const layer = uniform('layer'),
    multiply = uniform('multiply'),
    screen = uniform('screen')
  const clipping = uniform('clipping'),
    colorMode = uniform('colorMode'),
    alphaMode = uniform('alphaMode')
  gl.uniform1i(uniform('page'), 0)
  gl.uniform1i(uniform('mask'), 1)
  gl.uniform1i(uniform('backdrop'), 2)
  const c = model.canvas
  gl.uniform4f(
    uniform('projection'),
    (2 * c.pixels_per_unit) / c.width,
    (-2 * c.pixels_per_unit) / c.height,
    (2 * c.origin_x) / c.width - 1,
    1 - (2 * c.origin_y) / c.height,
  )

  // Flatten local u16 indices once. Only the positions change across frames.
  const floats = model.meshes.reduce((n, m) => n + m.floats, 0)
  const uv = new Float32Array(floats)
  const indices = new Uint32Array(model.meshes.reduce((n, m) => n + m.count, 0))
  let start = 0,
    offset = 0
  const offsets = model.meshes.map((m) => {
    uv.set(new Float32Array(runtime.memory.buffer, m.uv, m.floats), start)
    const local = new Uint16Array(runtime.memory.buffer, m.indices, m.count)
    const byteOffset = offset * 4
    for (const index of local) indices[offset++] = index + start / 2
    start += m.floats
    return byteOffset
  })
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, uv, gl.STATIC_DRAW)
  gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 0, 0)
  gl.enableVertexAttribArray(1)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, floats * 4, gl.DYNAMIC_DRAW)
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
  gl.enableVertexAttribArray(0)

  const surface = (): Surface => {
    const texture = makeTexture(gl)
    const framebuffer = gl.createFramebuffer()!
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
      throw new Error('Could not create a model rendering surface')
    return { texture, framebuffer }
  }
  const maskDepth = Math.min(
    2,
    materials.reduce((d, m) => Math.max(d, m.clips.length), 0),
  )
  const masks = Array.from({ length: maskDepth }, surface)
  const depth = model.meshes.reduce((d, m) => Math.max(d, m.layers.length), 0)
  if (depth > 16) throw new Error('Model has more than 16 nested offscreen layers')
  const layers = Array.from({ length: depth }, surface)
  const backdrop = extended ? makeTexture(gl) : null

  function bind(unit: number, texture: WebGLTexture) {
    gl.activeTexture(gl.TEXTURE0 + unit)
    gl.bindTexture(gl.TEXTURE_2D, texture)
  }
  // All sampler uniforms need complete textures, even in inactive shader branches.
  const fallback = pages.find((t) => t)!
  bind(1, fallback)
  bind(2, backdrop ?? fallback)

  function geometry(index: number) {
    const mesh = model.meshes[index]
    if (!mesh?.count) return
    bind(0, pages[mesh.texture])
    gl.drawElements(gl.TRIANGLES, mesh.count, gl.UNSIGNED_INT, offsets[index])
  }
  function blend(color: number, alpha: number) {
    if (color === 1 || color === 2) alpha = 0
    if (backdrop) {
      gl.uniform1i(colorMode, color)
      gl.uniform1i(alphaMode, alpha)
    }
    if (backdrop && (color > 2 || alpha)) {
      gl.disable(gl.BLEND)
      bind(2, backdrop)
      gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 0, 0, width, height)
    } else {
      gl.enable(gl.BLEND)
      if (color === 1) gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE)
      else if (color === 2) gl.blendFuncSeparate(gl.DST_COLOR, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE)
      else gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    }
  }
  const stack: number[] = []
  function target() {
    gl.bindFramebuffer(gl.FRAMEBUFFER, layers[stack.length - 1]?.framebuffer ?? null)
  }

  function prepare(material: Material) {
    let previous: WebGLTexture | undefined
    if (material.clips.length) {
      gl.uniform1i(layer, 0)
      gl.uniform4f(multiply, 1, 1, 1, 1)
      gl.uniform3f(screen, 0, 0, 0)
      blend(0, 0)
      // Union masks within a set and intersect successive inherited sets.
      for (const [i, set] of material.clips.entries()) {
        const current = masks[i % 2]
        gl.bindFramebuffer(gl.FRAMEBUFFER, current.framebuffer)
        gl.clear(gl.COLOR_BUFFER_BIT)
        bind(1, previous ?? fallback)
        gl.uniform1i(clipping, previous ? 1 : 0)
        for (const source of set) geometry(source)
        previous = current.texture
      }
      target()
      bind(1, previous!)
    }
    gl.uniform1i(clipping, previous ? (material.inverted ? -1 : 1) : 0)
    blend(material.color, material.alpha)
  }

  return (count: number) => {
    const memory = runtime.memory.buffer
    const commands = new Float32Array(memory, model.commands, count * 8)
    const opacity = new Float32Array(memory, model.opacity, model.layers.length)
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, new Float32Array(memory, model.positions, floats))
    target()
    gl.clear(gl.COLOR_BUFFER_BIT)

    function closeLayer() {
      const index = stack.pop()!
      target()
      prepare(model.layers[index]!)
      gl.uniform1i(layer, 1)
      gl.uniform4f(multiply, 1, 1, 1, opacity[index])
      gl.uniform3f(screen, 0, 0, 0)
      bind(0, layers[stack.length].texture)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    }
    for (let i = 0; i < commands.length; i += 8) {
      const index = commands[i]
      const mesh = model.meshes[index]
      let shared = 0
      while (shared < stack.length && stack[shared] === mesh.layers[shared]) shared++
      while (stack.length > shared) closeLayer()
      while (stack.length < mesh.layers.length) {
        stack.push(mesh.layers[stack.length])
        target()
        gl.clear(gl.COLOR_BUFFER_BIT)
      }
      prepare(mesh.material)
      gl.uniform1i(layer, 0)
      gl.uniform4f(multiply, commands[i + 2], commands[i + 3], commands[i + 4], commands[i + 1])
      gl.uniform3f(screen, commands[i + 5], commands[i + 6], commands[i + 7])
      geometry(index)
    }
    while (stack.length) closeLayer()
  }
}
