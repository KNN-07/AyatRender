// Mirrors engine/src/lib.rs. One instance per rig keeps imports and disposal independent.
export interface Runtime {
  memory: WebAssembly.Memory
  reserve_input(size: number): number
  import_file(kind: number, nameLength: number): number
  message_ptr(): number
  message_len(): number
  finish(): number
  release_images(): void
  frame(dt: number, physics: boolean, expression: number, motion: number, time: number, loop: boolean): number
}

export interface Material {
  color: number
  alpha: number
  clips: number[][]
  inverted: boolean
}

export interface Model {
  physics: boolean
  parameters: { id: string; min: number; max: number; default: number }[]
  expressions: string[]
  motions: [string, number, boolean][]
  canvas: { width: number; height: number; pixels_per_unit: number; origin_x: number; origin_y: number }
  meshes: {
    id: string
    material: Material
    layers: number[]
    texture: number
    uv: number
    floats: number
    indices: number
    count: number
  }[]
  layers: (Material | null)[]
  images: [number, number][]
  values: number
  positions: number
  commands: number
  opacity: number
}

let compiled: Promise<WebAssembly.Module> | undefined
async function compile() {
  const response = await fetch(`${import.meta.env.BASE_URL}engine/ayatrender.wasm`)
  if (!response.ok) throw new Error(`Failed to fetch Ayatsuri2D engine (HTTP ${response.status})`)
  return WebAssembly.compile(await response.arrayBuffer())
}

function path(raw: string) {
  const parts: string[] = []
  for (const part of raw.replaceAll('\\', '/').split('/')) {
    if (part === '..') parts.pop()
    else if (part && part !== '.') parts.push(part.normalize('NFC'))
  }
  return parts.join('/')
}

const filePath = (file: File) => path(file.webkitRelativePath || file.name)
const base = (name: string) => name.slice(name.lastIndexOf('/') + 1)
const model3 = /(?:^|[/.])model3\.json$/i
const isEntry = (name: string) => /\.aom$/i.test(name) || model3.test(name)

type Sidecar = { File: string; Name?: string }
type Group = { Target: string; Name: string; Ids: string[] }
type References = {
  Moc: string
  Textures: string[]
  Physics?: string
  Expressions?: Sidecar[]
  Motions?: Record<string, Sidecar[]>
  Groups?: Group[]
}

async function references(file: File): Promise<References> {
  let ref: References
  try {
    const doc = JSON.parse(await file.text())
    ref = { ...doc?.FileReferences, Groups: doc?.Groups }
  } catch {
    throw new Error(`Invalid JSON in ${filePath(file)}`)
  }
  const validPath = (name: unknown) => typeof name === 'string' && name.length > 0
  const validList = (list: Sidecar[]) =>
    Array.isArray(list) &&
    list.every((item) => validPath(item?.File) && (item.Name == null || typeof item.Name === 'string'))
  if (
    !validPath(ref.Moc) ||
    !Array.isArray(ref.Textures) ||
    !ref.Textures.length ||
    !ref.Textures.every(validPath)
  )
    throw new Error(`${filePath(file)} must reference a .moc3 file and texture images`)
  if (
    (ref.Physics && !validPath(ref.Physics)) ||
    !validList(ref.Expressions ?? []) ||
    !Object.values(ref.Motions ?? {}).every(validList) ||
    (ref.Groups != null && (!Array.isArray(ref.Groups) || ref.Groups.some((g) => !Array.isArray(g?.Ids))))
  )
    throw new Error(`Invalid physics, expression, motion or group references in ${filePath(file)}`)
  return ref
}

export async function openBundle(files: File[], entry?: string) {
  const paths = files
    .map((file) => ({ file, name: filePath(file) }))
    .filter(({ name }) => !name.split('/').includes('__MACOSX') && !base(name).startsWith('._'))
  function resolve(raw: string) {
    if (typeof raw !== 'string' || !raw) throw new Error('Invalid file reference in model3.json')
    const expected = path(raw)
    const key = expected.toLowerCase()
    const exact = paths.filter((p) => p.name === expected)
    if (exact.length === 1) return exact[0].file
    // A plain multi-file picker can lose folder names. Never guess between two textures.
    let matches = paths.filter((p) => p.name.toLowerCase() === key)
    if (!matches.length) matches = paths.filter((p) => base(p.name).toLowerCase() === base(key))
    if (matches.length === 1) return matches[0].file
    if (matches.length > 1)
      throw new Error(`Ambiguous model file “${expected}”. Import the containing folder.`)
    throw new Error(`Missing “${expected}”. Import the complete model folder or ZIP.`)
  }
  const root = entry ? resolve(entry) : paths.find((p) => isEntry(p.name))?.file
  if (!root || !isEntry(filePath(root)))
    throw new Error('Choose an .aom file or a folder containing a .model3.json file.')
  const rootPath = filePath(root)
  const folder = rootPath.slice(0, rootPath.lastIndexOf('/') + 1)
  const ref = /\.aom$/i.test(rootPath) ? null : await references(root)
  const relative = (name: string) => resolve(folder + name)
  const textures: Blob[] = ref ? ref.Textures.map(relative) : []

  compiled ??= compile().catch((error) => {
    compiled = undefined
    throw error
  })
  const instance = await WebAssembly.instantiate(await compiled)
  const runtime = instance.exports as unknown as Runtime
  const message = () =>
    new TextDecoder().decode(
      new Uint8Array(runtime.memory.buffer, runtime.message_ptr(), runtime.message_len()),
    )
  const included = new Set<File>()
  const add = async (kind: number, file: File, title?: string) => {
    included.add(file)
    const name = new TextEncoder().encode(
      title?.trim() || base(filePath(file)).replace(/\.(exp3|motion3)\.json$/i, ''),
    )
    const bytes = await file.arrayBuffer()
    const length = bytes.byteLength + name.length
    try {
      const offset = runtime.reserve_input(length)
      const view = new Uint8Array(runtime.memory.buffer, offset, length)
      view.set(name)
      view.set(new Uint8Array(bytes), name.length)
      if (!runtime.import_file(kind, name.length)) throw new Error(message())
    } catch (error) {
      throw new Error(`Cannot load ${filePath(file)}. ${error instanceof Error ? error.message : error}`)
    }
  }
  if (ref) {
    await add(1, relative(ref.Moc))
    if (ref.Groups?.length) {
      const groups = ref.Groups.map((group) => [group.Target, group.Name, group.Ids])
      await add(5, new File([JSON.stringify(groups)], root.name))
    }
    if (ref.Physics) await add(2, relative(ref.Physics))
    for (const item of ref.Expressions ?? []) await add(3, relative(item.File), item.Name)
    for (const group of Object.values(ref.Motions ?? {})) {
      for (const item of group) await add(4, relative(item.File), item.Name)
    }
    // Some VTube Studio bundles keep extra expressions and motions outside FileReferences.
    const singleModel = paths.filter((p) => p.name.startsWith(folder) && model3.test(p.name)).length === 1
    if (singleModel) {
      for (const { name, file } of paths) {
        if (!name.startsWith(folder) || included.has(file)) continue
        if (/\.exp3\.json$/i.test(name)) await add(3, file)
        if (/\.motion3\.json$/i.test(name)) await add(4, file)
        if (!ref.Physics && /\.physics3\.json$/i.test(name)) {
          await add(2, file)
          ref.Physics = name
        }
      }
    }
  } else await add(0, root)
  if (!runtime.finish()) throw new Error(`${rootPath} — ${message()}`)
  const model: Model = JSON.parse(message())
  for (const [ptr, len] of model.images)
    textures.push(new Blob([new Uint8Array(runtime.memory.buffer, ptr, len)]))
  runtime.release_images()
  for (const mesh of model.meshes) {
    if (mesh.count && !textures[mesh.texture]?.size)
      throw new Error(`${rootPath} is missing texture #${mesh.texture + 1}`)
  }
  return { model, runtime, textures }
}
