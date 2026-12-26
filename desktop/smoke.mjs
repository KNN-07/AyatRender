import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import executablePath from 'electron'
import { _electron } from 'playwright'
import { origin } from './server.mjs'

const results = join(import.meta.dirname, 'test-results')
await mkdir(results, { recursive: true })
const profile = await mkdtemp(join(results, 'smoke-'))
const desktop = await _electron.launch({
  executablePath: process.env.AYAT_BINARY || executablePath,
  chromiumSandbox: true,
  args: [
    ...(process.env.AYAT_BINARY ? [] : [import.meta.dirname]),
    '--user-data-dir=' + profile,
    '--use-fake-device-for-media-stream',
    '--enable-unsafe-swiftshader',
  ],
  timeout: 45000,
})
try {
  const page = await desktop.firstWindow()
  page.setDefaultTimeout(45000)
  page.on('console', (msg) => {
    if (msg.type() === 'error') console.error(msg.text())
  })
  page.on('pageerror', console.error)
  const button = (name) => page.getByRole('button', { name, exact: true })
  await page.waitForFunction(
    () =>
      document.querySelector('.stage canvas')?.width > 300 &&
      document.querySelector('.record:not(:disabled)'),
  )
  assert.equal(page.url(), origin + '/')
  assert.deepEqual(
    await page.evaluate(() => [
      typeof window.require,
      typeof window.process,
      Object.keys(window.ayatDesktop).sort(),
      window.open('https://example.invalid') === null,
    ]),
    [
      'undefined',
      'undefined',
      ['onAction', 'onOutput', 'onUsb', 'platform', 'startOutput', 'stopOutput', 'syncShortcuts', 'watchUsb'],
      true,
    ],
  )
  assert.deepEqual(
    await desktop.evaluate(({ BrowserWindow, Menu }) => {
      const win = BrowserWindow.getAllWindows()[0]
      return [
        win.webContents.getBackgroundThrottling(),
        ...['globals', 'bridge', 'link'].map((id) => Menu.getApplicationMenu().getMenuItemById(id).checked),
      ]
    }),
    [false, false, false, false],
  )
  console.log('Studio loaded, isolated preload and menu defaults passed')

  // Exercise the real IPC, menu and studio handler without reserving a host key.
  await desktop.evaluate(({ globalShortcut, dialog }) => {
    globalShortcut.register = (key, callback) => {
      globalThis.testBinding = { key, callback }
      return true
    }
    globalShortcut.unregisterAll = () => {
      globalThis.testBinding = undefined
    }
    dialog.showMessageBox = async () => ({ response: 0 })
  })
  await page.evaluate(() => {
    window.testEvents = []
    const remove = window.ayatDesktop.onAction((id) => window.testEvents.push(id))
    remove()
    window.ayatDesktop.onAction((id) => window.testEvents.push(id))
    window.ayatDesktop.syncShortcuts({ 'expression:Wink': 'Ctrl+Alt+9' })
  })
  assert.equal(
    await desktop.evaluate(({ Menu }) => {
      if (globalThis.testBinding) return 'registered before opt-in'
      Menu.getApplicationMenu().getMenuItemById('globals').click()
      globalThis.testBinding?.callback()
      return globalThis.testBinding?.key
    }),
    'Ctrl+Alt+9',
  )
  await page.waitForFunction(() => window.testEvents.length)
  assert.deepEqual(await page.evaluate(() => window.testEvents), ['expression:Wink'])
  assert.equal(await page.locator('.expressions [aria-pressed="true"] span').innerText(), 'Wink')
  assert.equal(
    await desktop.evaluate(({ Menu }) => {
      Menu.getApplicationMenu().getMenuItemById('globals').click()
      return !!globalThis.testBinding
    }),
    false,
  )
  console.log('Opt-in shortcut and studio action passed')

  const photo = join(profile, 'stage.png')
  // Slow software renderers can take more than five seconds to encode a
  // 1080p frame. Wait for Electron to complete the download before reading it.
  await desktop.evaluate(({ session }, path) => {
    globalThis.photoResult = new Promise((resolve) => {
      const timer = setTimeout(() => resolve('timed out'), 45000)
      session.defaultSession.once('will-download', (_event, item) => {
        item.setSavePath(path)
        item.once('done', (_event, state) => {
          clearTimeout(timer)
          resolve(state)
        })
      })
    })
  }, photo)
  await button('Take a photo').click()
  assert.equal(await desktop.evaluate(() => globalThis.photoResult), 'completed')
  const png = await readFile(photo)
  assert.equal(png.toString('hex', 0, 8), '89504e470d0a1a0a')
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1920, 1080])
  console.log('PNG export passed')

  const licenseOpened = desktop.waitForEvent('window', { timeout: 20000 })
  await page.evaluate(() => {
    window.open('/engine/Ayatsuri2D-LICENSE.txt', '_blank', 'noreferrer')
  })
  const license = await licenseOpened
  await license.waitForSelector('pre', { timeout: 20000 })
  assert.equal(await license.evaluate(() => typeof window.ayatDesktop), 'undefined')
  await license.close()

  const opened = desktop.waitForEvent('window', { timeout: 10000 })
  await button('Clean output window').click()
  const child = await opened
  await child.waitForFunction(() => document.querySelector('canvas')?.width > 300, null, { timeout: 20000 })
  await child.waitForFunction(
    () => getComputedStyle(document.querySelector('canvas')).webkitAppRegion === 'drag',
    null,
    { timeout: 12000 },
  )
  assert.deepEqual(
    await child.evaluate(() => [
      document.title,
      document.body.children.length,
      typeof window.require,
      typeof window.ayatDesktop,
      getComputedStyle(document.querySelector('canvas')).webkitAppRegion,
    ]),
    ['AyatRender Output', 1, 'undefined', 'undefined', 'drag'],
  )
  const closed = child.waitForEvent('close', { timeout: 5000 })
  await desktop.evaluate(({ BrowserWindow }) => {
    const output = BrowserWindow.getAllWindows().find((win) => win.getTitle() === 'AyatRender Output')
    output.focus()
    output.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
  })
  await closed
  await page.waitForSelector('.output[aria-pressed=false]')
  console.log('Clean canvas, drag region and Escape passed')

  const hasWebGL = await page.evaluate(() => {
    if (typeof OffscreenCanvas === 'undefined') return false
    const probe = new OffscreenCanvas(1, 1)
    return !!(probe.getContext('webgl2') || probe.getContext('webgl'))
  })
  const mic = button('Microphone tracking')
  const cam = button('Camera tracking')
  await mic.click()
  await page.waitForFunction(
    () => document.querySelector('[aria-label="Microphone tracking"]').dataset.state === 'on',
  )
  await cam.click()
  if (hasWebGL) {
    await page.waitForFunction(
      () => document.querySelector('[aria-label="Camera tracking"]').dataset.state === 'on',
    )
    await cam.click()
    console.log('Fake camera and microphone passed')
  } else {
    await page.getByRole('alert').filter({ hasText: 'Webcam tracking needs WebGL' }).waitFor()
    assert.equal(await cam.getAttribute('data-state'), 'off')
    assert.equal(await mic.getAttribute('data-state'), 'on')
    assert.equal(await button('Take a photo').isEnabled(), true)
    console.log('No WebGL device. Camera rejection, intact stage and microphone passed.')
  }
  await mic.click()
} catch (error) {
  const page = desktop.windows()[0]
  if (page && !page.isClosed()) {
    console.error(
      'Studio status',
      await page
        .locator('.stage')
        .innerText({ timeout: 3000 })
        .catch(() => 'unavailable'),
    )
    console.error(
      'GPU features',
      await desktop.evaluate(({ app }) => app.getGPUFeatureStatus()).catch(() => null),
    )
  }
  throw error
} finally {
  await desktop.close()
  await rm(profile, { recursive: true, force: true })
}
