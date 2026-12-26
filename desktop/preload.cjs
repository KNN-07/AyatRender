const { contextBridge, ipcRenderer } = require('electron')

if (process.isMainFrame && location.href === 'http://127.0.0.1:4188/') {
  const listen = (channel, callback) => {
    if (typeof callback !== 'function') throw new TypeError('Expected a callback')
    const listener = (_event, ...args) => callback(...args)
    ipcRenderer.on(channel, listener)
    return () => {
      ipcRenderer.removeListener(channel, listener)
    }
  }
  contextBridge.exposeInMainWorld('ayatDesktop', {
    platform: process.platform,
    watchUsb(enabled) {
      ipcRenderer.send('usb:watch',enabled)
    },
    onUsb(callback) {
      return listen('usb:data',callback)
    },
    syncShortcuts(bindings) {
      ipcRenderer.send('studio:shortcuts', bindings)
    },
    onAction(callback) {
      return listen('studio:action', callback)
    },
    onOutput(callback) {
      return listen('video:status', callback)
    },
    startOutput(kind, name, width, height, fps) {
      ipcRenderer.send('video:start', kind, name, width, height, fps)
    },
    stopOutput(kind) {
      ipcRenderer.send('video:stop', kind)
    },
  })

  // Read only the designated stage canvas after a fresh draw. The renderer
  // never gets a generic IPC sender, an executable path or a pixel upload API.
  let requested
  listen('video:request', (id, width, height) => {
    requested = { id, width, height }
  })
  document.addEventListener('ayat:frame', () => {
    if (!requested) return
    const { id, width, height } = requested
    requested = undefined
    const canvas = document.querySelector('canvas[data-ayat-stage="true"]')
    let data = null
    if (canvas && canvas.width === width && canvas.height === height) {
      try {
        data = canvas.getContext('2d').getImageData(0, 0, width, height).data
      } catch {
        /* A blocked canvas read stops the output in the main process. */
      }
    }
    ipcRenderer.send('video:frame', id, data)
  })
}
