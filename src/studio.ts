import { useSyncExternalStore } from 'react'
import { get, set } from 'idb-keyval'
import type {
  Studio,
  StudioState,
  Scene,
  Mapping,
  Settings,
  Asset,
  Item,
  OutputKind,
  OutputState,
} from './contract'
import { Stage, pinnedPose, broadcasting } from './stage'
import { comboFromEvent } from './ui/combo'
import { Bridge } from './bridge'
import { loadModel, type Rig } from './engine'
import { Tracker } from './tracking'
import { getProfile, processLab, lab, blendShapes, startDesktopUsb } from './lab'
import {
  defaultScene,
  defaultSettings,
  neutralPose,
  defaultEffects,
  autoMapping,
  expressions,
  motions,
  duration,
  sourceNames,
  applyExpression,
  adjustInputs,
  drive,
  idleInputs,
  motionPose,
  clamp,
  type Values,
} from './animation'
import {
  assets,
  filesFor,
  importFiles,
  store,
  remove,
  readLibrary,
  library,
  thumbnail,
  loadPicture,
  dimensions,
  download,
} from './assets'
import { packScene, unpackScene, type SavedScene } from './scenes'
import { Capture } from './capture'

declare global {
  interface Window {
    ayatDesktop?: {
      platform: string
      watchUsb(enabled:boolean):void
      onUsb(listener:(message:unknown)=>void):()=>void
      startOutput(kind: OutputKind, name: string, width: number, height: number, fps: number): void
      stopOutput(kind: OutputKind): void
      onOutput(listener: (kind: OutputKind, state: OutputState) => void): () => void
      syncShortcuts(bindings: Record<string, string>): void
      onAction(listener: (id: string) => void): () => void
    }
  }
}

const systemActions: Record<string, string> = {
  neutral: 'Neutral',
  stop: 'Stop motion',
  reset: 'Reset pose',
  mirror: 'Mirror model',
  lock: 'Lock model',
  calibrate: 'Set resting pose',
  camera: 'Camera',
  mic: 'Microphone',
  record: 'Record',
  photo: 'Take photo',
  output: 'Output window',
  blink: 'Auto blink',
  idle: 'Idle movement',
}
const shortcuts: Record<string, string> = {
  neutral: '0',
  reset: 'R',
  mirror: 'M',
  lock: 'L',
  calibrate: 'C',
  photo: 'P',
  output: 'O',
  stop: 'Space',
  ...Object.fromEntries(expressions.map((name, i) => ['expression:' + name, String(i + 1)])),
  ...Object.fromEntries(motions.map((name, i) => ['motion:' + name, 'Shift+' + (i + 1)])),
}
const idleOutput = (name: string): OutputState => ({ name, status: 'off', fps: 0, error: '' })
let state: StudioState = {
  platform: window.ayatDesktop?.platform ?? 'web',
  outputs: { camera: idleOutput('auto'), spout: idleOutput('AyatRender'), ndi: idleOutput('AyatRender') },
  ready: false,
  loading: 'Loading Kiko',
  error: '',
  notice: '',
  scene: defaultScene,
  settings: defaultSettings,
  selected: '',
  scenes: [],
  sceneName: '',
  models: assets('model'),
  props: assets('prop'),
  backgrounds: assets('background'),
  parameters: [],
  mappings: {},
  inputs: [...sourceNames, ...blendShapes],
  expressions,
  motions,
  actions: [],
  shortcuts,
  devices: [],
  camera: 'off',
  mic: 'off',
  face: false,
  hand: false,
  level: 0,
  fps: 0,
  values: {},
  recording: false,
  seconds: 0,
  output: false,
  apiConnected: false,
  phoneTracking: false,
  labOpen: false,
}
const current = () => state
const listeners = new Set<() => void>()
function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
export function useStudio() {
  return useSyncExternalStore(subscribe, current)
}
function publish(patch: Partial<StudioState>) {
  state = { ...state, ...patch }
  for (const fn of listeners) fn()
}
function notify(notice: string) {
  publish({ notice, error: '' })
}
function fail(e: unknown) {
  publish({ error: e instanceof Error ? e.message : String(e), notice: '' })
}
const stage = new Stage(fail)
const capture = new Capture(fail, (recording) => publish({ recording, seconds: 0 }))
let preview: HTMLVideoElement | null = null
const tracker = new Tracker((source, msg) => {
  if (source === 'hands') change({ settings: { ...state.settings, hands: false } })
  else if (source === 'mic') publish({ mic: 'off' })
  else publish({ camera: 'off' })
  fail(msg)
})
let rig: Rig | undefined
let previous: Values = {}
let motionStart = 0
let loadingId = 0
let maps: Record<string, Record<string, Mapping>> = {}
let scenes: SavedScene[] = []
let saveTimer = 0
let initialized = false
const sessionKey = 'ayat:session:1'
type Session = {
  scene: Scene
  sceneName: string
  scenes: SavedScene[]
  settings: Settings
  shortcuts: Record<string, string>
  maps: typeof maps
  assets: string[]
}

function save() {
  if (!initialized) return
  clearTimeout(saveTimer)
  saveTimer = 0
  const session: Session = {
    scene: packScene(state.scene),
    sceneName: state.sceneName,
    scenes,
    settings: { ...state.settings, api: false },
    shortcuts: state.shortcuts,
    maps,
    assets: [...library.keys()],
  }
  return set(sessionKey, session).then(
    () => true,
    () => {
      fail('Local storage is full or unavailable. Changes may not persist.')
      return false
    },
  )
}
function change(patch: Partial<StudioState>) {
  publish(patch)
  if (!saveTimer) saveTimer = window.setTimeout(save, 180)
}
function syncKeys() {
  if (!window.ayatDesktop) return
  const active = state.actions.map((a) => a.id).filter((id) => state.shortcuts[id])
  window.ayatDesktop.syncShortcuts(Object.fromEntries(active.map((id) => [id, state.shortcuts[id]])))
}
function actions() {
  const assetsFor = (prefix: string, list: Asset[]) =>
    list.map((a) => ({ id: prefix + ':' + a.id, name: a.name }))
  publish({
    actions: [
      ...state.expressions.map((name) => ({ id: 'expression:' + name, name })),
      ...state.motions.map((name) => ({ id: 'motion:' + name, name })),
      ...Object.entries(systemActions).map(([id, name]) => ({ id, name })),
      ...assetsFor('scene', state.scenes),
      ...assetsFor('model', state.models),
      ...assetsFor('background', state.backgrounds),
      ...assetsFor('item', state.props),
    ],
  })
  syncKeys()
}
function refreshAssets() {
  change({
    models: assets('model'),
    props: assets('prop'),
    backgrounds: assets('background'),
    scenes: scenes.map(({ id, name, thumb }) => ({ id, name, thumb })),
  })
  actions()
}
function prepare(scene: Scene) {
  const bg = state.backgrounds.find((a) => a.id === scene.background)
  if (bg) void stage.prepare(bg.id, bg.thumb)
  for (const item of scene.items) if (item.assetId) void stage.prepare(item.assetId, item.thumb)
}
function setScene(scene: Scene) {
  if (scene.items !== state.scene.items) {
    for (const i of state.scene.items)
      if (i.assetId && !scene.items.some((it) => it.assetId === i.assetId)) stage.release(i.assetId)
  }
  if (scene.background !== state.scene.background) {
    stage.release(state.scene.background)
    prepare(scene)
  }
  change({ scene })
}
function activate(next: Rig, scene: Scene, sceneName: string) {
  const available = [...new Set([...expressions, ...next.expressions])]
  const moves = [...new Set([...motions, ...next.motions])]
  if (!available.includes(scene.expression)) scene = { ...scene, expression: '' }
  if (!moves.includes(scene.motion)) scene = { ...scene, motion: '' }
  const mappings = { ...autoMapping(next.parameters, state.inputs), ...maps[scene.model] }
  rig?.dispose()
  rig = next
  previous = {}
  lastPose = {}
  lastRise = 0
  next.setExpression(scene.expression || null)
  next.playMotion(scene.motion, scene.loop)
  motionStart = performance.now()
  if (scene.background !== state.scene.background) stage.release(state.scene.background)
  for (const i of state.scene.items)
    if (i.assetId && !scene.items.some((it) => it.assetId === i.assetId)) stage.release(i.assetId)
  prepare(scene)
  change({
    scene,
    sceneName,
    selected: '',
    info: next.info,
    parameters: next.parameters,
    mappings,
    values: {},
    expressions: available,
    motions: moves,
    loading: '',
    ready: true,
  })
  actions()
}
async function switchModel(id: string, saved?: Scene, name = state.sceneName) {
  const version = ++loadingId
  publish({ loading: 'Opening ' + (state.models.find((m) => m.id === id)?.name ?? 'model'), error: '' })
  try {
    const next = await loadModel(await filesFor(id))
    if (version !== loadingId) {
      next.dispose()
      return
    }
    activate(
      next,
      saved ?? { ...state.scene, model: id, pose: neutralPose, expression: '', motion: '' },
      name,
    )
  } catch (e) {
    if (version === loadingId) {
      publish({ loading: '' })
      fail(e)
    }
  }
}
async function importModel(incoming: File[]) {
  const version = ++loadingId
  publish({ loading: 'Importing model', error: '' })
  let next: Rig | undefined
  try {
    const { files, name } = await importFiles(incoming)
    next = await loadModel(files)
    if (version !== loadingId) return
    const id = crypto.randomUUID()
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 320
    const ctx = canvas.getContext('2d')!
    ctx.translate(160, 160)
    ctx.scale(0.32, 0.32)
    next.render(ctx, 1 / 60, {}, true)
    await store({ kind: 'model', name, files, id, thumb: thumbnail(canvas, 320, 320) })
    refreshAssets()
    if (version !== loadingId) return
    activate(
      next,
      { ...state.scene, model: id, pose: neutralPose, expression: '', motion: '' },
      state.sceneName,
    )
    next = undefined
    notify(name + ' added to the library')
  } catch (e) {
    if (version === loadingId) {
      publish({ loading: '' })
      fail(e)
    }
  } finally {
    next?.dispose()
  }
}
async function importMedia(kind: 'background' | 'prop', file: File) {
  const url = URL.createObjectURL(file)
  try {
    const video = file.type.startsWith('video/')
    if (
      (video && kind === 'prop') ||
      (!video && !/^image\/(png|jpeg|webp|avif|gif|bmp|apng)$/.test(file.type))
    )
      throw Error('Choose a PNG, GIF, WebP or JPEG image' + (kind === 'background' ? ' or a video.' : '.'))
    const picture = await loadPicture(url, video)
    const [w, h] = dimensions(picture)
    const thumb = thumbnail(picture, w, h)
    if (picture instanceof HTMLVideoElement) picture.pause()
    const id = crypto.randomUUID()
    await store({ id, kind, name: file.name, thumb, files: [file] })
    refreshAssets()
    if (kind === 'prop') studio.addItem(id)
    else studio.scene({ background: id })
  } catch (e) {
    fail(e)
  } finally {
    URL.revokeObjectURL(url)
  }
}
async function restore(scene: Scene, name: string) {
  try {
    const cleaned = unpackScene(scene, state)
    await switchModel(cleaned.model, cleaned, name)
  } catch (e) {
    fail(e)
  }
}
function setMappings(mappings: Record<string, Mapping>) {
  maps[state.scene.model] = mappings
  change({ mappings })
}
function updateItems(items: Item[]) {
  studio.scene({ items })
}
function onKey(e: KeyboardEvent) {
  if (state.labOpen || e.defaultPrevented || e.repeat || e.isComposing) return
  if (e.target instanceof Element && e.target.closest('input,select,textarea,[contenteditable=true]')) return
  if (e.target instanceof HTMLButtonElement && ['Space', 'Enter'].includes(e.code)) return
  const key = comboFromEvent(e)
  const action = key && state.actions.find((a) => state.shortcuts[a.id] === key)
  if (action) {
    e.preventDefault()
    studio.run(action.id)
  }
}

let camId = 0,
  micId = 0
function outputStatus(kind: OutputKind, output: OutputState) {
  const dropped = state.outputs[kind].status === 'live' && output.status === 'error'
  publish({ outputs: { ...state.outputs, [kind]: output } })
  if (dropped) fail(output.error)
}
export const studio: Studio = {
  startOutput(kind, name) {
    const desktop = window.ayatDesktop
    if (!desktop || !state.ready || !['off', 'error'].includes(state.outputs[kind].status)) return
    const { width, height, fps } = state.settings
    const outputName = name.trim() || (kind === 'camera' ? 'auto' : 'AyatRender')
    outputStatus(kind, { ...idleOutput(outputName), status: 'starting' })
    desktop.startOutput(kind, outputName, width, height, fps)
  },
  stopOutput(kind) {
    const output = state.outputs[kind]
    if (!window.ayatDesktop || output.status === 'off' || output.status === 'stopping') return
    outputStatus(kind, { ...output, status: 'stopping' })
    window.ayatDesktop.stopOutput(kind)
  },
  openLab: () => publish({ labOpen: true }),
  closeLab: () => publish({ labOpen: false }),
  attach: (canvas) => stage.attach(canvas, studio, current),
  patch(patch) {
    if (state.recording && 'recordAudio' in patch) return
    if ((state.recording || broadcasting(state)) && ('width' in patch || 'height' in patch || 'fps' in patch))
      return
    const before = state.settings
    const settings = { ...before, ...patch }
    change({ settings })
    if (settings.cameraId !== before.cameraId && state.camera !== 'off') studio.camera(true)
    if (settings.micId !== before.micId && state.mic !== 'off') studio.mic(true)
    if (settings.hands !== before.hands) void tracker.setHands(settings.hands).catch(fail)
    if (settings.api !== before.api) bridge.setEnabled(settings.api)
  },
  scene: (patch) => setScene({ ...state.scene, ...patch }),
  pose(patch) {
    const old = state.scene.pose,
      pose = { ...old, ...patch }
    const { width, height } = state.settings
    const items = state.scene.items.map((i) => (i.pinned ? pinnedPose(i, old, pose, width / height) : i))
    studio.scene({ pose, items })
  },
  resetPose: () => studio.pose(neutralPose),
  effect: (key, value) => studio.scene({ effects: { ...state.scene.effects, [key]: value } }),
  resetEffects: () => studio.scene({ effects: defaultEffects }),
  async camera(on) {
    const id = ++camId
    if (!on) {
      tracker.stopCamera()
      publish({ camera: 'off', face: false, hand: false })
      return
    }
    publish({ camera: 'starting', error: '' })
    await tracker.startCamera(state.settings.cameraId || undefined)
    if (camId !== id || state.camera === 'off') return
    publish({ camera: 'on' })
    studio.preview(preview)
    studio.refreshDevices()
  },
  async mic(on) {
    const id = ++micId
    if (state.recording && state.settings.recordAudio) capture.stop()
    if (!on) {
      tracker.stopMic()
      publish({ mic: 'off', level: 0 })
      return
    }
    publish({ mic: 'starting', error: '' })
    await tracker.startMic(state.settings.micId || undefined)
    if (micId !== id || state.mic === 'off') return
    publish({ mic: 'on' })
    studio.refreshDevices()
  },
  calibrate() {
    if (state.phoneTracking) {
      lab.calibrate()
      notify('Phone resting pose set')
    } else if (tracker.calibrate()) notify('Camera resting pose set')
    else fail('Look at the camera and wait for a face to be detected.')
  },
  async refreshDevices() {
    try {
      const devices = (await navigator.mediaDevices?.enumerateDevices()) ?? []
      publish({
        devices: devices
          .filter((d) => d.kind === 'videoinput' || d.kind === 'audioinput')
          .map((d) => ({
            kind: d.kind === 'videoinput' ? 'camera' : 'mic',
            id: d.deviceId,
            label: d.label,
          })),
      })
    } catch (e) {
      fail(e)
    }
  },
  preview(video) {
    preview = video
    if (video) video.srcObject = tracker.video.srcObject
  },
  model: (id) => void switchModel(id),
  importModel,
  importBackground: (file) => void importMedia('background', file),
  importProp: (file) => void importMedia('prop', file),
  async deleteAsset(kind, id) {
    if (kind === 'scene') {
      if (scenes.some((s) => s.id === id && s.name === state.sceneName)) change({ sceneName: '' })
      scenes = scenes.filter((s) => s.id !== id)
    } else {
      if (!library.has(id)) return
      const used = (scene: Scene) => scene.items.some((it) => it.assetId === id || it.assetId === 'rig:' + id)
      if (used(state.scene)) {
        fail('Remove this item from the stage first.')
        return
      }
      if (scenes.some((s) => used(s.scene) || s.scene.model === id || s.scene.background === id)) {
        fail('This asset is used in a saved scene. Update or remove that scene first.')
        return
      }
      if (state.scene.model === id) await switchModel('kiko')
      if (state.scene.model === id) return
      if (state.scene.background === id) studio.scene({ background: 'apricot' })
      try {
        stage.release(id)
        await remove(id)
        delete maps[id]
      } catch (e) {
        fail(e)
      }
    }
    refreshAssets()
  },
  select: (id) => publish({ selected: id }),
  addItem(assetId) {
    const asset = state.props.find((p) => p.id === assetId)
    if (!asset) return
    if (state.scene.items.length >= 60) {
      fail('The stage already has 60 items.')
      return
    }
    const live = assetId.startsWith('rig:')
    if (live) {
      const rigs = new Set(state.scene.items.map((it) => it.assetId).filter((k) => k?.startsWith('rig:')))
      if (!rigs.has(assetId) && rigs.size >= 3) {
        fail('Up to three different live model items can share the stage.')
        return
      }
    }
    const id = crypto.randomUUID()
    const placed: Record<string, number[]> = {
      crown: [50, 14, 0.17],
      shades: [50, 46, 0.216],
      bow: [63, 28, 0.12],
      sparkles: [69, 40, 0.17],
      hearts: [32, 35, 0.15],
      speech: [73, 27, 0.21],
    }
    const [x, y, scale] = placed[assetId] ?? (live ? [23, 77, 0.46] : [32, 46, 0.2])
    const pinned = ['crown', 'shades', 'bow'].includes(assetId)
    const item = {
      ...neutralPose,
      ...asset,
      assetId,
      id,
      x,
      y,
      scale,
      pinned,
      hidden: false,
      opacity: 1,
      behind: false,
    }
    void stage.prepare(assetId, asset.thumb)
    updateItems([
      ...state.scene.items,
      pinned
        ? pinnedPose(item, neutralPose, state.scene.pose, state.settings.width / state.settings.height)
        : item,
    ])
    studio.select(id)
  },
  item(id, patch) {
    updateItems(state.scene.items.map((i) => (i.id === id ? { ...i, ...patch } : i)))
  },
  moveItem(id, direction) {
    const items = [...state.scene.items],
      index = items.findIndex((i) => i.id === id)
    if (index < 0 || !items[index + direction]) return
    const [item] = items.splice(index, 1)
    items.splice(index + direction, 0, item)
    updateItems(items)
  },
  removeItem(id) {
    updateItems(state.scene.items.filter((i) => i.id !== id))
    if (state.selected === id) studio.select('')
  },
  expression(name) {
    if (name && !state.expressions.includes(name)) return
    rig?.setExpression(name || null)
    studio.scene({ expression: name })
  },
  motion(name, loop = state.scene.loop) {
    if (name && !state.motions.includes(name)) return
    motionStart = performance.now()
    rig?.playMotion(name, loop)
    studio.scene({ motion: name, loop })
  },
  map(id, patch) {
    setMappings({ ...state.mappings, [id]: { ...state.mappings[id], ...patch } })
  },
  autoMap() {
    setMappings(autoMapping(state.parameters, state.inputs))
    notify('Automatic mappings applied')
  },
  shortcut(id, combo) {
    change({ shortcuts: { ...state.shortcuts, [id]: combo } })
    syncKeys()
  },
  run(id) {
    const key = id.slice(id.indexOf(':') + 1)
    switch (id.split(':')[0]) {
      case 'expression':
        return studio.expression(state.scene.expression === key ? '' : key)
      case 'motion':
        return studio.motion(state.scene.motion === key ? '' : key)
      case 'model':
        return studio.model(key)
      case 'scene':
        return studio.loadScene(key)
      case 'item': {
        const item = state.scene.items.find((i) => i.assetId === key)
        if (item) studio.item(item.id, { hidden: !item.hidden })
        else studio.addItem(key)
        return
      }
      case 'background':
        return studio.scene({ background: key })
      case 'neutral':
        return studio.expression('')
      case 'stop':
        return studio.motion('')
      case 'reset':
        return studio.resetPose()
      case 'mirror':
        return studio.pose({ mirror: !state.scene.pose.mirror })
      case 'lock':
        return studio.pose({ locked: !state.scene.pose.locked })
      case 'camera':
        return studio.camera(state.camera === 'off')
      case 'mic':
        return studio.mic(state.mic === 'off')
      case 'calibrate':
        return studio.calibrate()
      case 'photo':
        return studio.photo()
      case 'record':
        return studio.record()
      case 'output':
        return studio.output()
      case 'blink':
        return studio.patch({ autoBlink: !state.settings.autoBlink })
      case 'idle':
        return studio.patch({ idle: !state.settings.idle })
    }
  },
  async saveScene(name) {
    name = name.trim()
    if (!name || !state.ready) return
    const id = scenes.find((s) => s.name === name)?.id ?? crypto.randomUUID()
    const { width, height } = stage.canvas
    scenes = [
      { id, name, thumb: thumbnail(stage.canvas, width, height), scene: packScene(state.scene) },
      ...scenes.filter((s) => s.id !== id),
    ]
    change({ sceneName: name })
    refreshAssets()
    if (await save()) notify('Saved ' + name)
  },
  loadScene(id) {
    const saved = scenes.find((s) => s.id === id)
    if (saved) void restore(saved.scene, saved.name)
  },
  exportScene() {
    const name = state.sceneName || 'AyatRender'
    const json = JSON.stringify({ format: 'AyatRender/1', name, scene: packScene(state.scene) }, null, 2)
    download(new Blob([json], { type: 'application/json' }), name + '.json')
  },
  async importScene(file) {
    try {
      if (file.size > 2e6) throw Error('Scene files must be under 2 MB.')
      const doc = JSON.parse(await file.text())
      if (doc?.format !== 'AyatRender/1' || typeof doc.name !== 'string')
        throw Error('Choose an AyatRender scene JSON file.')
      await restore(doc.scene, doc.name.slice(0, 100))
    } catch (e) {
      fail(e)
    }
  },
  photo() {
    if (state.ready) {
      drawFull()
      capture.photo(stage.canvas)
    }
  },
  record() {
    if (state.ready) {
      if (!state.recording) drawFull()
      capture.toggle(stage.canvas, state.settings, tracker.micStream)
    }
  },
  output() {
    try {
      publish({ output: stage.openOutput(() => publish({ output: false })) })
    } catch (e) {
      fail(e)
    }
  },
  dismiss() {
    publish({ error: '', notice: '' })
  },
}
const bridge = new Bridge(studio, current, (apiConnected) => publish({ apiConnected }), fail)

let lastPose: Values = {},
  lastRise = 0
function drawFull() {
  stage.draw(state, rig, lastPose, 0, lastRise, true)
}
let lastDraw = 0,
  nextDraw = 0,
  lastStats = 0,
  frames = 0,
  intervalStart = 0
let profile: ReturnType<typeof getProfile> | undefined
let ranges: Record<string, [number, number]> = {}
let pluginChannels: unknown[] = []
function refreshInputs() {
  const next = getProfile()
  const channels = [...bridge.channels.values()]
  if (
    profile === next &&
    channels.length === pluginChannels.length &&
    channels.every((c, i) => pluginChannels[i] === c)
  )
    return
  pluginChannels = channels
  profile = next
  const outputs = next.outputs.filter((o) => o.enabled)
  ranges = Object.fromEntries([...channels, ...outputs].map((o) => [o.name, [o.min, o.max]]))
  publish({ inputs: [...new Set([...sourceNames, ...blendShapes, ...Object.keys(ranges)])] })
}
function frame(now: number) {
  requestAnimationFrame(frame)
  if (now + 0.75 < nextDraw) return
  const { settings } = state
  const interval = 1000 / settings.fps
  nextDraw = Math.max(nextDraw + interval, now + interval * 0.5)
  const dt = clamp((now - lastDraw) / 1000, 0.001, 0.1)
  lastDraw = now
  try {
    refreshInputs()
    const sample = tracker.sample()
    const level = clamp(sample.level * settings.micGain)
    const base = idleInputs(now / 1000, settings, stage.mouse.x, stage.mouse.y)
    const result = processLab({ ...base, ...sample.values, VoiceVolume: level }, now)
    const inputs = { ...bridge.sample(result.values) }
    const elapsed = Math.max(0, (now - motionStart) / 1000)
    const { motion, loop, expression } = state.scene
    const embedded = rig?.motions.includes(motion)
    const movement = motionPose(embedded ? '' : motion, elapsed)
    if (motion && !loop && elapsed > (embedded ? rig!.duration(motion) : duration[motion])) studio.motion('')
    adjustInputs(inputs, settings, movement)
    const values = drive(state.parameters, state.mappings, inputs, ranges, previous, dt, settings.smoothing)
    previous = { ...values }
    if (!rig?.expressions.includes(expression)) applyExpression(expression, values)
    stage.drawCompanions(state, inputs, maps, ranges, dt)
    lastPose = values
    lastRise = movement.rise
    stage.draw(state, rig, values, dt, movement.rise)
    if (rig && broadcasting(state)) document.dispatchEvent(new Event('ayat:frame'))
    frames++
    if (now - lastStats >= 90) {
      lastStats = now
      let fps = state.fps
      if (now - intervalStart >= 1000) {
        fps = (frames * 1000) / (now - intervalStart)
        frames = 0
        intervalStart = now
      }
      publish({
        values: { ...inputs, ...values },
        fps,
        level,
        face: sample.face,
        hand: sample.hand,
        phoneTracking: result.tracking,
        seconds: capture.seconds,
      })
    }
  } catch (e) {
    for (const kind of Object.keys(state.outputs) as OutputKind[]) studio.stopOutput(kind)
    rig?.dispose()
    rig = undefined
    publish({ ready: false })
    fail(e)
  }
}
export async function boot() {
  const stopUsb=startDesktopUsb()
  window.ayatDesktop?.onOutput(outputStatus)
  let startScene = defaultScene
  try {
    const saved = await get<Session>(sessionKey)
    if (saved) {
      await readLibrary(saved.assets)
      scenes = saved.scenes
      maps = saved.maps
      refreshAssets()
      publish({
        settings: { ...defaultSettings, ...saved.settings, api: false },
        shortcuts: { ...shortcuts, ...saved.shortcuts },
        sceneName: saved.sceneName,
      })
      startScene = unpackScene(saved.scene, state)
    }
  } catch {
    notify('Previous session unavailable. Opening the starter scene.')
  }
  refreshInputs()
  prepare(startScene)
  await switchModel(startScene.model, startScene)
  if (!rig && startScene.model !== 'kiko') {
    const reason = state.error
    await switchModel('kiko', defaultScene, '')
    if (rig) fail(reason)
  }
  initialized = true
  void tracker.setHands(state.settings.hands).catch(fail)
  studio.refreshDevices()
  navigator.mediaDevices?.addEventListener('devicechange', studio.refreshDevices)
  window.addEventListener('keydown', onKey)
  window.ayatDesktop?.onAction((id) => {
    if (!state.labOpen && state.actions.some((action) => action.id === id)) studio.run(id)
  })
  window.addEventListener('pagehide', (e) => {
    save()
    if (e.persisted) return
    capture.stop()
    stopUsb()
    tracker.dispose()
    bridge.dispose()
    stage.dispose()
    rig?.dispose()
  })
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) save()
  })
  intervalStart = performance.now()
  requestAnimationFrame(frame)
}
