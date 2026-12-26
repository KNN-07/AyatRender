export type Signals = Record<string, number>
export type Curve = {
  points: [number, number][]
  delay: number
  smoothing: number
  gain: number
  offset: number
  invert: boolean
}
export type Output = {
  name: string
  formula: string
  min: number
  max: number
  default: number
  delay: number
  smoothing: number
  enabled: boolean
}
export type Profile = { name: string; curves: Record<string, Curve>; outputs: Output[] }
export type Source = 'phone' | 'ifacial' | 'meow' | 'facemotion' | 'vts'
export type Transport = 'auto' | 'usb' | 'wifi'
export type UsbStatus = 'off' | 'unavailable' | 'searching' | 'waiting' | 'connected'
export type LabSettings = {
  transport: Transport
  link: boolean
  source: Source
  host: string
  vmc: boolean
  vmcPort: number
  vts: boolean
  vtsPort: number
  sendRaw: boolean
}
export type LabState = {
  usb: UsbStatus
  usbOnly: boolean
  activeTransport: 'usb' | 'wifi' | null
  profile: Profile
  presets: Profile[]
  inputs: string[]
  raw: Signals
  outputs: Signals
  errors: Record<string, string>
  settings: LabSettings
  hosts: string[]
  code: string
  connected: boolean
  phone: boolean
  tracking: boolean
  fps: number
  vtsConnected: boolean
  error: string
}
export interface Lab {
  configure(patch: Partial<LabSettings>): void
  setProfile(profile: Profile): void
  save(name: string): void
  remove(name: string): void
  calibrate(): void
  resetCalibration(): void
  exportProfile(): void
  importProfile(file: File): void
  clearError(): void
}
