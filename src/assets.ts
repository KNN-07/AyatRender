import { unzipSync } from 'fflate'
import { get, set, del } from 'idb-keyval'
import type { Asset } from './contract.ts'

export const builtins: Asset[] = [
  { id: 'kiko', name: 'Kiko', builtin: true, thumb: '/puppets/kiko.png' },
  { id: 'kiko-mint', name: 'Kiko Mint', builtin: true, thumb: '/puppets/kiko-mint.png' },
]
export const scenery: Asset[] = ['Apricot', 'Midnight', 'Lagoon'].map((name) => ({
  id: name.toLowerCase(),
  name,
  builtin: true,
  thumb: '/art/' + name.toLowerCase() + '.svg',
}))

const art: Record<string, string> = {
  Crown:
    '<path fill="#ffbb2e" d="M27 86 9 19l47 24L91 7l32 36 47-24-19 67z"/><path fill="#ffed94" d="M26 78h128v15H26z"/><path fill="#fc6a7f" d="m89 37 13 16-13 16-13-16z"/><path stroke="#fff6ce" d="M36 63 29 43l24 12m62 7 27-16-4 14"/>',
  Shades:
    '<path fill="#27233c" d="M9 32q29-11 71 1l20 1q34-12 71-2v14h-5q-7 36-36 33-23 0-30-32-10-4-19 0-7 34-37 32-23-2-30-33H9Z"/><path fill="none" stroke="#948fc6" d="M34 56l14-14M51 64l19-20m48 12 14-14m3 22 19-20"/>',
  Hearts:
    '<path fill="#ff667f" d="M61 92C-18 53 24-4 60 32c32-40 81 9 1 60Z"/><path fill="#ffa6c6" d="M143 59c-52-6-45-50-14-38 14-29 51-4 14 38Z"/><path stroke="white" d="M30 46q0-8 10-9m80-4h3"/>',
  Sparkles:
    '<path fill="#ffcd3e" d="M59 7Q65 46 104 51 64 56 59 95 54 55 14 51 54 45 59 7ZM138 9q4 20 25 24-21 3-25 23-4-20-24-23 21-4 24-24Zm-18 55 7 10 10 7-10 4-7 10-4-10-10-4 10-7Z"/>',
  Bow: '<path fill="#ec557d" d="M91 50Q0-43 18 51 4 139 91 50q95 85 70 0Q183-42 91 50Z"/><path stroke="#943557" d="m90 50-42-7m42 7-31 14m31-14 44-10m-44 10 34 15"/><rect x="71" y="30" width="39" height="41" rx="12" fill="#ffb1b5"/><path stroke="white" d="m36 25 10 1"/>',
  Speech:
    '<path fill="white" d="M81 6Q6 5 6 42q0 31 40 37l-8 17 33-13q98 9 103-39Q174 4 81 6Z"/><path stroke-width="11" d="M53 46h1m35 0h1m35 0h1"/>',
}
export const props = Object.entries(art).map(([name, paths]) => ({
  name,
  id: name.toLowerCase(),
  builtin: true,
  thumb:
    'data:image/svg+xml;charset=utf-8,' +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="720" height="400" viewBox="0 0 180 100"><g stroke="#35233c" stroke-width="5" stroke-linecap="round" stroke-linejoin="round">' +
        paths +
        '</g></svg>',
    ),
}))
type Kind = 'model' | 'background' | 'prop'
export type LibraryEntry = { kind: Kind; id: string; name: string; files: File[]; thumb?: string }
export const library = new Map<string, LibraryEntry>()
const prefix = 'ayat:asset:'
export async function readLibrary(ids: string[]) {
  const entries = await Promise.all(ids.map((id) => get<LibraryEntry>(prefix + id)))
  for (const entry of entries) if (entry) library.set(entry.id, entry)
}
export async function store(entry: LibraryEntry) {
  await set(prefix + entry.id, entry)
  library.set(entry.id, entry)
}
export async function remove(id: string) {
  await del(prefix + id)
  library.delete(id)
  const url = urls.get(id)
  if (url) URL.revokeObjectURL(url)
  urls.delete(id)
}
const urls = new Map<string, string>()
export function source(id: string) {
  const file = library.get(id)?.files[0]
  if (file && !urls.has(id)) urls.set(id, URL.createObjectURL(file))
  return urls.get(id)
}
export function assets(kind: Kind): Asset[] {
  const bundled = kind === 'model' ? builtins : kind === 'background' ? scenery : props
  const imported = Array.from(library.values())
    .filter((a) => a.kind === kind)
    .map(({ name, id, thumb }) => ({ id, name, thumb: thumb || source(id) }))
  const puppets =
    kind === 'prop'
      ? assets('model').map((asset) => ({ ...asset, id: 'rig:' + asset.id, builtin: true }))
      : []
  return [...bundled, ...imported, ...puppets]
}
export async function filesFor(id: string) {
  const entry = library.get(id)
  if (entry?.kind === 'model') return entry.files
  if (!builtins.some((a) => a.id === id)) throw Error('The model is missing from your library.')
  const response = await fetch('/puppets/' + id + '.aom')
  if (!response.ok) throw Error('Could not open the bundled puppet.')
  return [new File([await response.blob()], id + '.aom')]
}

const bytes = 384 * 1024 * 1024
const tooLarge = 'Models must contain at most 2,048 files and fit within 384 MB uncompressed.'
export async function importFiles(incoming: File[]) {
  let files = incoming
  if (!files.length) throw Error('Select a model bundle.')
  if (files.length > 2048 || files.reduce((n, f) => n + f.size, 0) > bytes) throw Error(tooLarge)
  if (files.length === 1 && /\.zip$/i.test(files[0].name)) {
    let size = 0,
      count = 0
    const pack = unzipSync(new Uint8Array(await files[0].arrayBuffer()), {
      filter(entry) {
        size += entry.originalSize
        if (++count > 2048 || size > bytes) throw Error(tooLarge)
        return (
          !entry.name.endsWith('/') &&
          !entry.name.split(/[\\/]/).some((p) => p === '..' || p === '__MACOSX' || p.startsWith('._'))
        )
      },
    })
    files = Object.entries(pack).map(([path, data]) => new File([data.slice().buffer], path))
  }
  // Preserve relative paths across IndexedDB, which doesn't store webkitRelativePath.
  files = files
    .filter((f) => /\.(aom|json|moc3|png|webp|jpe?g)$/i.test(f.name))
    .map((f) => (f.webkitRelativePath ? new File([f], f.webkitRelativePath, { type: f.type }) : f))
  const root = files.find((f) => /\.(aom|model3\.json)$/i.test(f.name))
  if (!root)
    throw Error('Import an .aom or the entire folder or ZIP containing .model3.json, .moc3 and textures.')
  const name = root.name
    .split('/')
    .pop()!
    .replace(/\.(aom|model3\.json)$/i, '')
  return { name, files }
}

export function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}

export type Picture = HTMLImageElement | HTMLVideoElement | HTMLCanvasElement
export async function loadPicture(src: string, video = false): Promise<Picture> {
  if (video) {
    const el = document.createElement('video')
    el.muted = true
    el.loop = true
    el.playsInline = true
    el.src = src
    await el.play()
    return el
  }
  const img = new Image()
  img.src = src
  await img.decode()
  return img
}
export function dimensions(image: Picture) {
  if (image instanceof HTMLCanvasElement) return [image.width, image.height]
  return image instanceof HTMLVideoElement
    ? [image.videoWidth, image.videoHeight]
    : [image.naturalWidth, image.naturalHeight]
}
export function thumbnail(image: CanvasImageSource, w: number, h: number) {
  const c = document.createElement('canvas')
  c.width = 256
  c.height = Math.max(1, Math.min(480, Math.round((h * 256) / w)))
  c.getContext('2d')!.drawImage(image, 0, 0, c.width, c.height)
  return c.toDataURL('image/webp', 0.85)
}
