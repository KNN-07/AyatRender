import { createServer } from 'node:http'
import { WebSocket, WebSocketServer } from 'ws'

const defaults = ['localhost', '127.0.0.1'].flatMap(host =>
  [4173, 4187, 4188].map(port => `http://${host}:${port}`))

function allowedOrigins(setting) {
  if (setting === undefined) return new Set(defaults)
  const origins = setting.split(',').map(s => s.trim())
  for (const origin of origins) {
    const url = new URL(origin)
    if (!['http:', 'https:'].includes(url.protocol) ||
        !['localhost', '127.0.0.1'].includes(url.hostname) || url.origin !== origin) {
      throw new Error('AYAT_STUDIO_ORIGINS must contain exact loopback HTTP(S) origins.')
    }
  }
  return new Set(origins)
}

function send(socket, data) {
  if (socket?.readyState !== WebSocket.OPEN) return
  if (socket.bufferedAmount > 1024 * 1024) return socket.terminate()
  socket.send(JSON.stringify(data))
}

// Only the relay assigns client IDs. A plugin's entire frame is opaque text inside
// the envelope, so it cannot impersonate another connection or a control event.
export function createRelay(setting) {
  const origins = allowedOrigins(setting)
  const server = createServer((_req, res) => res.writeHead(404).end())
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 512 * 1024 })
  const plugins = new Map()
  let nextID = 0
  let studio

  server.on('upgrade', (request, socket, head) => {
    const { origin, host } = request.headers
    const isStudio = request.url === '/studio'
    const validHost = ['localhost', '127.0.0.1'].some(name => host === name + ':' + socket.localPort)
    const trusted = origins.has(origin)
    const allowed = isStudio ? trusted && !studio :
      request.url === '/' && (trusted || origin === undefined) &&
      studio?.readyState === WebSocket.OPEN && plugins.size < 32

    if (!validHost || !allowed) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
      return
    }

    sockets.handleUpgrade(request, socket, head, ws => {
      ws.on('error', () => ws.terminate())
      if (isStudio) {
        studio = ws
        ws.on('message', (data, binary) => {
          try {
            if (binary) return ws.close(1003)
            const { client, response } = JSON.parse(data.toString())
            if (response) send(plugins.get(client), response)
          } catch {
            ws.close(1007)
          }
        })
        ws.on('close', () => {
          studio = undefined
          for (const plugin of plugins.values()) plugin.terminate()
          plugins.clear()
        })
        send(ws, { ready: true })
        return
      }

      const client = ++nextID
      plugins.set(client, ws)
      let start = Date.now()
      let frames = 0
      let bytes = 0
      ws.on('message', (data, binary) => {
        if (binary) return ws.close(1003)
        if (data.length > 262144) return ws.close(1009)
        if (Date.now() - start >= 1000) {
          start = Date.now()
          frames = bytes = 0
        }
        bytes += data.length
        if (++frames > 240 || bytes > 1024 * 1024) return ws.terminate()
        if (plugins.has(client)) send(studio, { client, request: data.toString() })
      })
      ws.on('close', () => {
        if (plugins.delete(client)) send(studio, { client, disconnected: true })
      })
    })
  })
  return server
}
