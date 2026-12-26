const { contextBridge, ipcRenderer } = require('electron')

if (process.isMainFrame && location.href === 'http://127.0.0.1:4188/') {
  contextBridge.exposeInMainWorld('ayatDesktop', {
    syncShortcuts(bindings) {
      ipcRenderer.send('studio:shortcuts', bindings)
    },
    onAction(callback) {
      if (typeof callback !== 'function') throw new TypeError('Expected a callback')
      const listener = (_event, id) => callback(id)
      ipcRenderer.on('studio:action', listener)
      return () => { ipcRenderer.removeListener('studio:action', listener) }
    },
  })
}
