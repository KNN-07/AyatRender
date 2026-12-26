import { watchUsb } from '../link/usb.mjs'

// Direct IPC keeps USB-only tracking independent of all WebSocket listeners.
export function bindUsb(web, home, watch = watchUsb) {
  let stop
  function disconnect() {
    stop?.()
    stop = undefined
  }
  web.ipc.on('usb:watch', (event, enabled) => {
    if (event.senderFrame !== web.mainFrame || web.getURL() !== home || typeof enabled !== 'boolean') return
    if (!enabled) return disconnect()
    stop ??= watch((message) => {
      if (!web.isDestroyed() && web.getURL() === home) web.send('usb:data', message)
    })
  })
  web.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) disconnect()
  })
  web.on('render-process-gone', disconnect)
  web.once('destroyed', disconnect)
  return disconnect
}
