import { once } from 'node:events'
import { createRelay } from '../bridge/relay.mjs'
import { createLink } from '../link/relay.mjs'
import { origin } from './server.mjs'

export async function startService(kind) {
  const link = kind === 'link' ? createLink() : null
  const server = link?.server ?? createRelay(origin)
  // HTTP closeAllConnections skips sockets upgraded to WebSockets.
  const sockets = new Set()
  server.on('connection', socket => {
    sockets.add(socket)
    socket.once('close', () => sockets.delete(socket))
  })
  function stop() {
    if (link) link.close()
    else server.close()
    for (const socket of sockets) socket.destroy()
  }
  try {
    if (link) server.listen(8123, '0.0.0.0')
    else server.listen(8001, '127.0.0.1')
    await once(server, 'listening')
    return stop
  } catch (error) {
    stop()
    throw error
  }
}
