import { app, BrowserWindow, dialog, globalShortcut, Menu, shell } from 'electron'
import { bindUsb } from './usb.mjs'
import { bindOutputs } from './outputs.mjs'
import { join } from 'node:path'
import { origin, serveStudio } from './server.mjs'
import { startService } from './services.mjs'
import { registerShortcuts, validBindings } from './shortcuts.mjs'

const home = origin + '/'
const preferences = {
  sandbox: true, contextIsolation: true, nodeIntegration: false,
  backgroundThrottling: false, webSecurity: true,
}
let studio, output, server, outputs, stopUsb
let bindings = {}
let globals = false
let report = { active: [], skipped: [] }
const services = new Map()

function updateShortcuts() {
  globalShortcut.unregisterAll()
  report = registerShortcuts(globalShortcut, globals ? bindings : {}, id => {
    if (studio.webContents.getURL() === home) studio.webContents.send('studio:action', id)
  })
}

function shortcutStatus() {
  const { active, skipped } = report
  dialog.showMessageBox(studio, {
    message: globals ? `${active.length} global hotkeys active` : 'Global hotkeys are off',
    detail: [
      active.join(', '),
      skipped.length ? 'Reserved, unsupported or unavailable: ' + skipped.join(', ') : '',
      'Assign Ctrl, Alt or Meta plus a letter, digit, function key, arrow, Space or Enter in Hotkeys. Unmodified and Shift-only keys stay in the studio.',
    ].filter(Boolean).join('\n\n'),
  })
}

function serviceItem(kind, label) {
  return {
    id: kind, label, type: 'checkbox',
    async click(item) {
      if (!item.checked) {
        services.get(kind)?.()
        services.delete(kind)
        return
      }
      item.enabled = false
      try {
        if (kind === 'link') {
          const { response } = await dialog.showMessageBox(studio, {
            type: 'warning', buttons: ['Cancel', 'Start AyatLink'], cancelId: 0, defaultId: 0,
            message: 'Allow phone tracking over your network?',
            detail: 'Use a trusted private LAN. Pairing codes and face data travel unencrypted on TCP port 8123.',
          })
          if (response !== 1) {
            item.checked = false
            return
          }
        }
        services.set(kind, await startService(kind))
      } catch (error) {
        item.checked = false
        dialog.showErrorBox(`Could not start ${label}`, error.message)
      } finally {
        item.enabled = true
      }
    },
  }
}

function installMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'AyatRender', submenu: [
      { id: 'globals', label: 'Enable global hotkeys', type: 'checkbox', click(item) {
        globals = item.checked
        updateShortcuts()
        if (globals && (!report.active.length || report.skipped.length)) shortcutStatus()
      } },
      { label: 'Global hotkey status…', click: shortcutStatus },
      { type: 'separator' },
      serviceItem('link', 'AyatLink phone relay (LAN)'),
      serviceItem('bridge', 'Plugin bridge (local)'),
      { type: 'separator' },
      { role: 'quit' },
    ] },
    { role: 'editMenu' },
    { label: 'Output', submenu: [
      { id: 'top', label: 'Always on top', type: 'checkbox', click: item => output?.setAlwaysOnTop(item.checked) },
      { label: 'Center output', click: () => output?.center() },
      ...[[640, 360], [960, 540], [1280, 720], [1920, 1080]].map(([w, h]) => ({
        label: `${w} × ${h}`, click: () => output?.setSize(w, h),
      })),
      { type: 'separator' },
      { label: 'Close output', accelerator: 'CmdOrCtrl+W', click: () => output?.close() },
    ] },
  ]))
}

function configureOutput(web) {
  web.setWindowOpenHandler(({ url, features }) => {
    if (web.getURL() !== home) return { action: 'deny' }
    if (url === 'https://ndi.video/') {
      void shell.openExternal(url).catch(console.error)
      return { action: 'deny' }
    }
    if (url === home + 'engine/Ayatsuri2D-LICENSE.txt') {
      const license = new BrowserWindow({ parent: studio, webPreferences: preferences })
      license.loadURL(url).catch(() => license.close())
      return { action: 'deny' }
    }
    if (output || url !== 'about:blank' ||
        features !== 'popup,width=960,height=540') return { action: 'deny' }
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        width: 960, height: 540, frame: false, transparent: true, hasShadow: false,
        backgroundColor: '#00000000', autoHideMenuBar: true,
        alwaysOnTop: Menu.getApplicationMenu().getMenuItemById('top').checked,
        webPreferences: preferences,
      },
    }
  })
  web.on('did-create-window', child => {
    output = child
    child.once('closed', () => { output = undefined })
    if (process.platform !== 'darwin') child.setMenu(null)
    child.webContents.on('before-input-event', (event, input) => {
      if (input.type === 'keyDown' && (input.key === 'Escape' ||
          (input.control || input.meta) && input.code === 'KeyW')) {
        event.preventDefault()
        child.close()
      }
    })
    child.webContents.once('dom-ready', () => {
      child.webContents.insertCSS('body, canvas { -webkit-app-region: drag }').catch(console.warn)
    })
  })
}

function configureSession(web) {
  const allowed = new Set(['media', 'clipboard-sanitized-write', 'loopback-network'])
  const trusted = (contents, permission) =>
    contents === web && web.getURL() === home && allowed.has(permission)
  web.session.setPermissionCheckHandler((contents, permission, from) =>
    trusted(contents, permission) && (from === origin || from === home))
  web.session.setPermissionRequestHandler((contents, permission, respond, details) => {
    respond(trusted(contents, permission) && details.isMainFrame && details.requestingUrl === home)
  })
  web.session.on('will-download', (event, item, contents) => {
    // Leave local exports to Electron's native Save As dialog.
    if (contents !== web || web.getURL() !== home || !item.getURL().startsWith('blob:' + home) ||
        !/\.(png|mp4|webm|json)$/i.test(item.getFilename())) event.preventDefault()
  })
}

app.enableSandbox()
app.on('web-contents-created', (_event, web) => {
  web.setWindowOpenHandler(() => ({ action: 'deny' }))
  web.on('will-frame-navigate', event => event.preventDefault())
  web.on('will-redirect', event => event.preventDefault())
  web.on('will-attach-webview', event => event.preventDefault())
})

app.whenReady().then(async () => {
  server = await serveStudio(join(import.meta.dirname, '../dist'))
  installMenu()
  studio = new BrowserWindow({
    width: 1440, height: 920, minWidth: 960, minHeight: 640,
    backgroundColor: '#19191c',
    ...(process.platform === 'darwin' ? {} : {
      icon: app.isPackaged ? join(process.resourcesPath, '../docs/brand/icon.png') : join(import.meta.dirname, '../docs/brand/icon.png'),
    }),
    webPreferences: { ...preferences, preload: join(import.meta.dirname, 'preload.cjs') },
  })
  const web = studio.webContents
  configureOutput(web)
  stopUsb = bindUsb(web, home)
  outputs = bindOutputs(web,home,app.isPackaged)
  configureSession(web)
  web.ipc.on('studio:shortcuts', (event, value) => {
    if (event.senderFrame !== web.mainFrame || web.getURL() !== home || !validBindings(value)) return
    bindings = value
    if (globals) updateShortcuts()
  })
  web.on('render-process-gone', () => {
    bindings = {}
    updateShortcuts()
    output?.close()
  })
  studio.once('closed', () => app.quit())
  await studio.loadURL(home)
}).catch(error => {
  const hint = error.code === 'EADDRINUSE' ? 'Close the other app using port 4188.' :
    'Run npm run build from the repository root first.'
  dialog.showErrorBox('Could not start AyatRender', `${hint}\n\n${error.message}`)
  app.quit()
})

app.on('will-quit', () => {
  stopUsb?.()
  outputs?.shutdown()
  globalShortcut.unregisterAll()
  for (const stop of services.values()) stop()
  server?.close()
})
