import type { Studio, StudioState } from '../contract.ts'
import { Api } from './api.ts'

export class Bridge {
  private api: Api
  get channels() {
    return this.api.channels
  }
  private onConnection: (connected: boolean) => void
  private onError: (message: string) => void
  private socket?: WebSocket
  private retry?: ReturnType<typeof setTimeout>
  private enabled = false
  private warned = false

  constructor(
    studio: Studio,
    getState: () => StudioState,
    onConnection: (connected: boolean) => void,
    onError: (message: string) => void,
  ) {
    this.api = new Api(studio, getState)
    this.onConnection = onConnection
    this.onError = onError
  }

  setEnabled(enabled: boolean) {
    if (this.enabled === enabled) return
    this.enabled = enabled
    if (enabled) return this.connect()
    clearTimeout(this.retry)
    const socket = this.socket
    this.socket = undefined
    socket?.close()
    this.api.reset()
    this.warned = false
    this.onConnection(false)
  }

  private connect() {
    let socket: WebSocket
    try {
      socket = new WebSocket('ws://127.0.0.1:8001/studio')
    } catch {
      this.reconnect()
      return
    }
    this.socket = socket
    let ready = false
    // Another program may accept WebSockets on 8001 without speaking our relay protocol.
    const handshake = setTimeout(() => socket.close(), 5000)
    socket.onmessage = (event) => {
      if (socket !== this.socket) return
      try {
        const frame = JSON.parse(event.data)
        if (frame.ready === true) {
          clearTimeout(handshake)
          ready = true
          this.warned = false
          this.onConnection(true)
          return
        }
        const { client, request, disconnected } = frame
        if (!ready || !Number.isSafeInteger(client)) return socket.close()
        if (disconnected) return this.api.disconnect(client)
        if (typeof request !== 'string' || request.length > 262144 || socket.bufferedAmount > 1048576)
          return socket.close()
        const response = this.api.handle(client, request)
        if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ client, response }))
      } catch {
        socket.close()
      }
    }
    socket.onclose = () => {
      clearTimeout(handshake)
      if (this.socket !== socket) return
      this.socket = undefined
      this.api.reset()
      this.onConnection(false)
      this.reconnect()
    }
  }

  private reconnect() {
    if (!this.enabled) return
    this.retry = setTimeout(() => this.connect(), 3000)
    if (!this.warned) {
      this.warned = true
      this.onError(
        typeof window !== 'undefined' && window.ayatDesktop
          ? 'Enable Plugin bridge (local) in the AyatRender menu. Retrying…'
          : 'Bridge unavailable. Run npm run bridge and enable the API in only one studio tab. Retrying…',
      )
    }
  }

  sample(inputs: Record<string, number>): Record<string, number> {
    return this.enabled ? this.api.sample(inputs) : inputs
  }

  dispose() {
    this.setEnabled(false)
  }
}
