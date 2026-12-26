export type Pose = { x: number; y: number; scale: number; rotation: number; mirror: boolean; locked: boolean } // center in % of canvas (0-100), scale 1 = 100% height, degrees
export type Asset = { id: string; name: string; thumb?: string; builtin?: boolean }
export type Item = Asset &
  Pose & { assetId?: string; pinned: boolean; behind: boolean; hidden: boolean; opacity: number } // scale 0.02..2 relative to stage height, opacity 0..1
export type Mapping = { input: string; low: number; high: number; manual?: number } // output range, '' = unassigned. manual overrides
export type Parameter = { id: string; min: number; max: number; default: number }
export type Effect =
  'brightness' | 'contrast' | 'saturation' | 'hue' | 'blur' | 'vignette' | 'bloom' | 'grain'
export type Settings = {
  cameraId: string
  micId: string
  hands: boolean
  mirrorTracking: boolean
  smoothing: number
  sensitivity: number
  micGain: number
  idle: boolean
  autoBlink: boolean
  followMouse: boolean
  physics: boolean
  width: number
  height: number
  fps: number
  recordAudio: boolean
  api: boolean
} // smoothing 0..1, sensitivity and micGain 0..3, fps 24|30|60. Defaults 1920x1080
export type Scene = {
  model: string
  pose: Pose
  background: string
  color: string
  items: Item[]
  effects: Record<Effect, number>
  expression: string
  motion: string
  loop: boolean
} // background = asset ID or 'color' or 'transparent', expression '' = neutral. motion '' stopped
export type OutputKind = 'camera' | 'spout' | 'ndi'
export type OutputState = {
  name: string
  status: 'off' | 'starting' | 'live' | 'stopping' | 'error'
  error: string
  fps: number
}
export type StudioState = {
  platform: string
  outputs: Record<OutputKind, OutputState>
  info?: import('./engine').RigInfo
  phoneTracking: boolean
  labOpen: boolean
  ready: boolean
  loading: string
  error: string
  notice: string
  scene: Scene
  settings: Settings
  models: Asset[]
  backgrounds: Asset[]
  props: Asset[]
  selected: string // model if '', else item id
  scenes: Asset[]
  sceneName: string
  parameters: Parameter[]
  mappings: Record<string, Mapping>
  inputs: string[]
  expressions: string[]
  motions: string[]
  actions: { id: string; name: string }[]
  shortcuts: Record<string, string> // action id => key combo like 'Shift+1', 'A'
  devices: { id: string; label: string; kind: 'camera' | 'mic' }[]
  camera: 'off' | 'starting' | 'on'
  mic: 'off' | 'starting' | 'on'
  face: boolean
  hand: boolean
  level: number
  fps: number
  values: Record<string, number>
  recording: boolean
  seconds: number
  output: boolean
  apiConnected: boolean
}
export interface Studio {
  startOutput(kind: OutputKind, name: string): void
  stopOutput(kind: OutputKind): void
  openLab(): void
  closeLab(): void
  attach(canvas: HTMLCanvasElement | null): void // ref callback, handles drag, wheel, touch, double click reset
  patch(settings: Partial<Settings>): void
  scene(patch: Partial<Scene>): void
  pose(patch: Partial<Pose>): void
  resetPose(): void
  effect(name: Effect, value: number): void
  resetEffects(): void
  camera(on: boolean): void
  mic(on: boolean): void
  calibrate(): void
  refreshDevices(): void
  preview(video: HTMLVideoElement | null): void // ref for optional webcam preview
  model(id: string): void
  importModel(files: File[]): void // zip, aom or folder
  importBackground(file: File): void // images or video
  importProp(file: File): void // images including gif
  deleteAsset(kind: 'model' | 'background' | 'prop' | 'scene', id: string): void
  select(id: string): void
  addItem(propId: string): void
  item(id: string, patch: Partial<Item>): void
  moveItem(id: string, direction: -1 | 1): void // +1 moves forward
  removeItem(id: string): void
  expression(name: string): void
  motion(name: string, loop?: boolean): void
  map(id: string, patch: Partial<Mapping>): void
  autoMap(): void
  shortcut(id: string, combo: string): void
  run(id: string): void
  saveScene(name: string): void
  loadScene(id: string): void
  exportScene(): void
  importScene(file: File): void
  photo(): void
  record(): void // toggle
  output(): void // toggle clean popup
  dismiss(): void
}
