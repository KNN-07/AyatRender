import { readFrame } from './processing.ts'
import type { Signals, Transport } from './types.ts'

type Route = 'usb' | 'wifi' | 'external'
type Sample = { received: number; face?: Signals }
const maxAge = 500

// Keep the newest sample from each path. A fresh "face lost" frame still
// proves the connection is alive, so a blink or occlusion cannot switch devices.
export class PhoneInputs {
  private samples = new Map<Route, Sample>()

  push(route: Route, data: Record<string, unknown>, now: number) {
    const face = readFrame(data)
    if (!face && data.face !== false) return
    this.samples.set(route, { received: now, face })
  }
  clear(route?: Route) {
    if (route) this.samples.delete(route)
    else this.samples.clear()
  }
  current(mode: Transport, ayatLink: boolean, now: number) {
    for (const [key, sample] of this.samples) {
      if (now - sample.received > maxAge) this.samples.delete(key)
    }
    const route: Route = !ayatLink
      ? 'external'
      : mode === 'auto'
        ? this.samples.has('usb')
          ? 'usb'
          : 'wifi'
        : mode
    const sample = this.samples.get(route)
    return { transport: route === 'external' || !sample ? null : route, face: sample?.face }
  }
}
