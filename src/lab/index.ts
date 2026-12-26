import { useSyncExternalStore } from 'react'
import { builtins, object, readProfile, validKey } from './profiles.ts'
import { PhoneInputs } from './phone.ts'
import { inputNames, processor, vmcValues } from './processing.ts'
import { connectVts } from './vts.ts'
import type { Lab, LabSettings, LabState, Profile, Signals, UsbStatus } from './types.ts'

export { blendShapes } from './profiles.ts'

const storageKey = 'ayat.faceLab.v1'
const defaults: LabSettings = {
  transport: 'auto',link: false, source: 'phone', host: '', vmc: false, vmcPort: 39539,
  vts: false, vtsPort: 8001, sendRaw: false,
}
function settingsFor(patch: Partial<LabSettings>) {
  const { transport,link, source, host, vmc, vts, vtsPort, sendRaw } = { ...defaults, ...patch }
  if (![link, vmc, vts, sendRaw].every(v => typeof v === 'boolean') ||
    !['auto','usb','wifi'].includes(transport) ||
    !['phone', 'ifacial', 'meow', 'facemotion', 'vts'].includes(source) ||
    typeof host !== 'string' || host.length > 255 || !Number.isInteger(vtsPort) || vtsPort < 1 || vtsPort > 65535)
    throw Error('Check the tracking source and VTube Studio port.')
  return { transport,link, source, host, vmc, vmcPort: 39539, vts, vtsPort, sendRaw }
}

function initial(): LabState {
  const state: LabState = {
    usb:'off',usbOnly:false,activeTransport:null,settings: defaults, profile: builtins[0], presets: [...builtins], inputs: inputNames,
    raw: {}, outputs: {}, errors: {}, hosts: [], code: '', connected: false, phone: false,
    tracking: false, fps: 0, vtsConnected: false, error: '',
  }
  if (typeof window === 'undefined') return state
  try {
    const data = JSON.parse(localStorage.getItem(storageKey) ?? 'null')
    if (object(data)) {
      if (object(data.settings)) state.settings = settingsFor({ ...data.settings, link: false, vmc: false, vts: false })
      if (Array.isArray(data.presets)) {
        const presets = data.presets.slice(0, 64).map(entry => readProfile(entry))
        for (const preset of presets) {
          if (!state.presets.some(p => p.name === preset.name)) state.presets.push(preset)
        }
      }
      state.profile = readProfile(data.profile, true)
    }
  } catch { state.error = 'Could not restore some Face Lab settings.' }
  return state
}

let state = initial()
const listeners = new Set<() => void>()
function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
export const getLabState = (): LabState => state
export const getProfile = (): Profile => state.profile
export function useLab(): LabState {
  return useSyncExternalStore(subscribe, getLabState, getLabState)
}
function publish(patch: Partial<LabState>) {
  state = { ...state, ...patch }
  listeners.forEach(listener => listener())
}
function report(error: string) {
  if (state.error !== error) publish({ error })
}
function persist() {
  if (typeof window === 'undefined') return
  try {
    const { transport,source, host, vtsPort, sendRaw } = state.settings
    localStorage.setItem(storageKey, JSON.stringify({
      profile: state.profile, presets: state.presets.slice(builtins.length),
      settings: { transport,source, host, vtsPort, sendRaw },
    }))
  } catch { report('Face Lab changes are in memory only. Check browser storage.') }
}

let process = processor(state.profile)
let latest: Signals | undefined, center: Signals | undefined
let lastStats = -Infinity, frameStart = 0, frames = 0, fps = 0
let sampled: Signals | undefined
let socket: WebSocket | undefined, vts: ReturnType<typeof connectVts> | undefined
const phoneInputs=new PhoneInputs()
const desktop=typeof window==='undefined'?undefined:window.ayatDesktop
const wantsUsb=()=>state.settings.source==='phone'&& state.settings.transport!=='wifi'
const usbStates:UsbStatus[]=['off','unavailable','searching','waiting','connected']
function setUsb(usb:UsbStatus){
  if(usb!=='connected')phoneInputs.clear('usb')
  if(usb!==state.usb)publish({usb})
}
export function startDesktopUsb(){
  if(!desktop)return ()=>{}
  const remove=desktop.onUsb(message=>{
    if(wantsUsb() && object(message))receiveUsb(message)
  })
  desktop.watchUsb(wantsUsb())
  return ()=>{remove();desktop.watchUsb(false)}
}
function receiveUsb(data:Record<string,unknown>){
  if(!wantsUsb())return
  if(data.type==='usb' && usbStates.includes(data.status as UsbStatus))setUsb(data.status as UsbStatus)
  if(data.type==='frame'&&data.transport==='usb')phoneInputs.push('usb',data,performance.now())
}

function reset() {
  process = processor(state.profile)
  lastStats = -Infinity
}
function dropFrame() {
  latest = sampled = undefined
  frames = fps = 0
  if (state.tracking) {
    reset()
    publish({ tracking: false, fps: 0 })
  }
}
function receive(data: Record<string, unknown>) {
  if (data.type === 'error' && typeof data.message === 'string') return report(data.message)
  if (data.type === 'status') {
    const { hosts, code, phone } = data
    if (Array.isArray(hosts) && hosts.every(h => typeof h === 'string') &&
      typeof code === 'string' && typeof phone === 'boolean') {
      if (!phone)phoneInputs.clear('wifi')
      publish({ hosts, code, phone, connected: true, usbOnly:data.usbOnly===true })
    }
    return
  }
  if(data.type==='usb'||data.transport==='usb'){
    if(!desktop)receiveUsb(data)
    return
  }
  if (data.type !== 'frame' || state.usbOnly) return
  const {source,transport}=state.settings
  if(source!=='phone')phoneInputs.push('external',data,performance.now())
  else if(transport!=='usb') phoneInputs.push('wifi',data,performance.now())
}

function setSource() {
  const { source, host,transport } = state.settings
  if(socket?.readyState!==WebSocket.OPEN)return
  const options=source==='phone'?{usb:!desktop&&wantsUsb(),wifi:transport!=='usb'}:{}
  socket.send(JSON.stringify({ type: 'source', source, host,...options }))
}
function disconnect() {
  const previous = socket
  socket = undefined
  previous?.close()
  phoneInputs.clear('external')
  phoneInputs.clear('wifi')
  if(!desktop)setUsb('off')
  if(!desktop||state.activeTransport!=='usb'){
    dropFrame()
    center = undefined
  }
  publish({ connected: false, phone: false, hosts: [], code: '',usbOnly:false })
}
function connect() {
  const ws = new WebSocket('ws://127.0.0.1:8123/studio')
  socket = ws
  ws.onopen = () => {
    if (ws !== socket) return
    publish({ connected: true })
    setSource()
  }
  ws.onmessage = event => {
    if (ws !== socket || typeof event.data !== 'string' || event.data.length > 65536) return
    try {
      const data = JSON.parse(event.data)
      if (object(data)) receive(data)
    } catch { report('Invalid message from Ayat Link.') }
  }
  ws.onclose = () => {
    if (ws !== socket) return
    disconnect()
    publish({ settings: { ...state.settings, link: false, vmc: false },
      error: typeof window!=='undefined' && window.ayatDesktop
        ? 'Enable the AyatLink phone relay in the AyatRender menu, then turn on Phone link again.'
        : 'AyatLink disconnected. Start npm run usb for cable only or npm run link for USB and Wi-Fi, then enable Phone link.' })
  }
}

function activate(profile: Profile) {
  publish({ profile, errors: {}, outputs: {}, error: '' })
  reset()
  persist()
}

export const lab: Lab = {
  configure(patch) {
    const previous = state.settings
    let settings
    try { settings = settingsFor({ ...previous, ...patch }) }
    catch (e) { return report((e as Error).message) }
    publish({ settings, error: '' })
    const changedSource=settings.source!==previous.source||settings.host!==previous.host
    const changedTransport=settings.transport!==previous.transport
    if(changedSource){
      phoneInputs.clear()
      center=undefined
      dropFrame()
    }
    if(changedSource||changedTransport){
      if(!wantsUsb())setUsb('off')
      if(settings.transport==='usb')phoneInputs.clear('wifi')
      desktop?.watchUsb(wantsUsb())
    }
    if (previous.link !== settings.link) {
      if (!settings.link) disconnect()
      else {
        try { connect() }
        catch { publish({ settings: { ...settings, link: false }, error: 'Could not open Ayat Link.' }) }
      }
    } else if(settings.link&&(changedSource||changedTransport)){
      setSource()
    }
    if (previous.vts !== settings.vts || previous.vtsPort !== settings.vtsPort) {
      vts?.close()
      vts = undefined
      publish({ vtsConnected: false })
      if (settings.vts) {
        const failed = (error: string) => {
          vts = undefined
          publish({ settings: { ...state.settings, vts: false }, vtsConnected: false, error })
        }
        try { vts = connectVts(settings.vtsPort, () => publish({ vtsConnected: true }), report, failed) }
        catch { failed('Could not open the VTube Studio API.') }
      }
    }
    persist()
  },
  setProfile(profile) {
    try { activate(readProfile(profile, true)) }
    catch (e) { report((e as Error).message) }
  },
  save(name) {
    try {
      const profile = readProfile({ ...state.profile, name })
      if (builtins.some(p => p.name === profile.name)) throw Error('Choose a new name for your copy of this preset.')
      const presets = new Map(state.presets.map(p => [p.name, p]))
      presets.set(profile.name, profile)
      if (presets.size > builtins.length + 64) throw Error('Remove a saved preset before adding another.')
      publish({ presets: [...presets.values()] })
      activate(profile)
    } catch (e) { report((e as Error).message) }
  },
  remove(name) {
    if (builtins.some(p => p.name === name)) return report('Built-in presets cannot be removed.')
    publish({ presets: state.presets.filter(p => p.name !== name) })
    persist()
  },
  calibrate() {
    if (!latest || !currentPhone(performance.now()).face) return report('Track a face with Ayat Link before calibrating.')
    center = latest
    reset()
    report('')
  },
  resetCalibration() {
    center = undefined
    reset()
    report('')
  },
  exportProfile() {
    try {
      const profile = readProfile(state.profile)
      const file = new Blob([JSON.stringify(profile, null, 2)], { type: 'application/json' })
      const link = document.createElement('a')
      link.download = profile.name.replace(/[^\w.-]+/g, '-') + '.json'
      link.href = URL.createObjectURL(file)
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 1000)
    } catch (e) { report((e as Error).message) }
  },
  async importProfile(file) {
    try {
      if (file.size > 2 * 1024 * 1024) throw Error('File exceeds 2 MiB')
      activate(readProfile(JSON.parse(await file.text())))
    } catch (e) { report('Could not import profile. ' + (e as Error).message) }
  },
  clearError() { report('') },
}

function currentPhone(now:number){
  return phoneInputs.current(state.settings.transport,state.settings.source==='phone',now)
}
export function processLab(inputs: Signals, now: number): { values: Signals, tracking: boolean } {
  const {transport,face}=currentPhone(now)
  if(state.activeTransport!==transport){
    center=undefined
    dropFrame()
    publish({activeTransport:transport})
  }
  if(!face && latest)dropFrame()
  if(face && !latest){
    frameStart=now
    reset()
  }
  latest=face
  // Measure frames used for rendering. A burst of queued network messages
  // represents a single new pose when it arrives between animation frames.
  if (latest && latest !== sampled) {
    sampled = latest
    frames++
    if (now - frameStart >= 500) {
      fps = Math.round(1000 * frames / (now - frameStart))
      frames = 0
      frameStart = now
    }
  }
  const tracking = !!latest
  const { values, raw, results, errors } = process(inputs, now, latest, center)
  if (now - lastStats >= 66 || tracking !== state.tracking) {
    lastStats = now
    const extra = Object.keys(inputs).filter(key => validKey(key) && !state.inputs.includes(key))
    // The preview overlays changed channels on the raw snapshot.
    for (const key of Object.keys(raw)) if (values[key] !== raw[key]) results[key] = values[key]
    publish({ raw, outputs: results, errors, tracking, fps,
      inputs: extra.length ? [...state.inputs, ...extra] : state.inputs })
  }
  const { settings, profile } = state
  if (settings.link && settings.vmc && socket?.readyState === WebSocket.OPEN && socket.bufferedAmount < 65536) {
    socket.send(JSON.stringify({ type: 'vmc', port: 39539, values: vmcValues(values, profile) }))
  }
  // Webcam frames include raw coefficients, whereas idle inputs only include VTS channels.
  const faceFound = tracking || (Object.hasOwn(inputs, 'jawOpen') && Object.hasOwn(inputs, 'eyeBlinkLeft'))
  vts?.send(values, profile, settings.sendRaw ? raw : undefined, faceFound, now)
  return { values, tracking }
}
