import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import executablePath from 'electron'
import { _electron } from 'playwright'
import { origin } from './server.mjs'

const results = join(import.meta.dirname, 'test-results')
await mkdir(results, { recursive: true })
const profile = await mkdtemp(join(results, 'smoke-'))
const desktop = await _electron.launch({
  executablePath: process.env.AYAT_BINARY || executablePath, chromiumSandbox: true,
  args: [...(process.env.AYAT_BINARY ? [] : [import.meta.dirname]), '--user-data-dir=' + profile, '--use-fake-device-for-media-stream',
    '--enable-unsafe-swiftshader'],
  timeout: 20000,
})
try {
  const page = await desktop.firstWindow()
  page.setDefaultTimeout(15000)
  page.on('console', msg => { if (msg.type() === 'error') console.error(msg.text()) })
  page.on('pageerror', console.error)
  const button = name => page.getByRole('button', { name, exact: true })
  await page.waitForFunction(() => document.querySelector('.stage canvas')?.width > 300 &&
    document.querySelector('.record:not(:disabled)'))
  assert.equal(page.url(), origin + '/')
  assert.deepEqual(await page.evaluate(() => [
    typeof window.require, typeof window.process, Object.keys(window.ayatDesktop).sort(),
    window.open('https://example.invalid') === null,
  ]), ['undefined', 'undefined', ['onAction', 'onOutput', 'onUsb', 'platform', 'startOutput', 'stopOutput', 'syncShortcuts', 'watchUsb'], true])
  assert.deepEqual(await desktop.evaluate(({ BrowserWindow, Menu }) => {
    const win = BrowserWindow.getAllWindows()[0]
    return [win.webContents.getBackgroundThrottling(),
      ...['globals', 'bridge', 'link'].map(id => Menu.getApplicationMenu().getMenuItemById(id).checked)]
  }), [false, false, false, false])
  console.log('Studio loaded, isolated preload and menu defaults passed')

  // Exercise the real IPC, menu and studio handler without reserving a host key.
  await desktop.evaluate(({ globalShortcut, dialog }) => {
    globalShortcut.register = (key, callback) => {
      globalThis.testBinding = { key, callback }
      return true
    }
    globalShortcut.unregisterAll = () => { globalThis.testBinding = undefined }
    dialog.showMessageBox = async () => ({ response: 0 })
  })
  await page.evaluate(() => {
    window.testEvents = []
    const remove = window.ayatDesktop.onAction(id => window.testEvents.push(id))
    remove()
    window.ayatDesktop.onAction(id => window.testEvents.push(id))
    window.ayatDesktop.syncShortcuts({ 'expression:Wink': 'Ctrl+Alt+9' })
  })
  assert.equal(await desktop.evaluate(({ Menu }) => {
    if (globalThis.testBinding) return 'registered before opt-in'
    Menu.getApplicationMenu().getMenuItemById('globals').click()
    globalThis.testBinding?.callback()
    return globalThis.testBinding?.key
  }), 'Ctrl+Alt+9')
  await page.waitForFunction(() => window.testEvents.length)
  assert.deepEqual(await page.evaluate(() => window.testEvents), ['expression:Wink'])
  assert.equal(await page.locator('.expressions [aria-pressed="true"] span').innerText(), 'Wink')
  assert.equal(await desktop.evaluate(({ Menu }) => {
    Menu.getApplicationMenu().getMenuItemById('globals').click()
    return !!globalThis.testBinding
  }), false)
  console.log('Opt-in shortcut and studio action passed')

  const photo = join(profile, 'stage.png')
  await desktop.evaluate(({ session }, path) => {
    session.defaultSession.once('will-download', (_event, item) => item.setSavePath(path))
  }, photo)
  await button('Take a photo').click()
  for (let i = 0; i < 100; ++i) {
    if (await stat(photo).catch(() => false)) break
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  assert.ok((await stat(photo)).size > 2000)
  console.log('PNG export passed')

  const licenseOpened = desktop.waitForEvent('window', { timeout: 8000 })
  await page.evaluate(() => { window.open('/engine/Ayatsuri2D-LICENSE.txt', '_blank', 'noreferrer') })
  const license = await licenseOpened
  await license.waitForSelector('pre', { timeout: 6000 })
  assert.equal(await license.evaluate(() => typeof window.ayatDesktop), 'undefined')
  await license.close()

  const opened = desktop.waitForEvent('window', { timeout: 10000 })
  await button('Clean output window').click()
  const child = await opened
  await child.waitForFunction(() => document.querySelector('canvas')?.width > 300, null, { timeout: 8000 })
  await child.waitForFunction(() => getComputedStyle(document.querySelector('canvas')).webkitAppRegion === 'drag', null, { timeout: 2500 })
  assert.deepEqual(await child.evaluate(() => [
    document.title, document.body.children.length, typeof window.require, typeof window.ayatDesktop,
    getComputedStyle(document.querySelector('canvas')).webkitAppRegion,
  ]), ['AyatRender Output', 1, 'undefined', 'undefined', 'drag'])
  const closed = child.waitForEvent('close', { timeout: 5000 })
  await desktop.evaluate(({ BrowserWindow }) => {
    const output = BrowserWindow.getAllWindows().find(win => win.getTitle() === 'AyatRender Output')
    output.focus()
    output.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
  })
  await closed
  await page.waitForSelector('.output[aria-pressed=false]')
  console.log('Clean canvas, drag region and Escape passed')

  for (const name of ['Camera tracking', 'Microphone tracking']) await button(name).click()
  await page.waitForFunction(() => Array.from(document.querySelectorAll('.source')).slice(0, 2)
    .every(el => el.dataset.state === 'on'))
  for (const name of ['Camera tracking', 'Microphone tracking']) await button(name).click()
  console.log('Fake camera and microphone passed')
} finally {
  await desktop.close()
  await rm(profile, { recursive: true, force: true })
}
