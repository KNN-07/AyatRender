import { chromium } from 'playwright'
import { preview } from 'vite'
import assert from 'node:assert/strict'
import { mkdir, stat } from 'node:fs/promises'
import { once } from 'node:events'
import { WebSocket } from 'ws'
import { createLink } from '../link/relay.mjs'
import { createRelay } from '../bridge/relay.mjs'

const link = createLink({ watch: () => () => {} }),
  api = createRelay()
const browser = await chromium.launch({
  args: [
    '--enable-unsafe-swiftshader',
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
  ],
})
const origin = 'http://127.0.0.1:4187'
const app = await preview({ preview: { host: '127.0.0.1', port: 4187, strictPort: true } })
const dir = 'test-results/'
await mkdir(dir, { recursive: true })
const errors = []
let phone, plugin
try {
  link.server.listen(0, '127.0.0.1')
  api.listen(0, '127.0.0.1')
  await Promise.all([once(link.server, 'listening'), once(api, 'listening')])
  const linkPort = link.server.address().port,
    apiPort = api.address().port
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  // Use ephemeral loopback ports, including when an artist is running their own relay.
  await page.addInitScript(
    ({ linkPort, apiPort }) => {
      const Native = window.WebSocket
      window.WebSocket = class extends Native {
        constructor(url, ...args) {
          super(
            String(url)
              .replace(':8123/studio', ':' + linkPort + '/studio')
              .replace(':8001/studio', ':' + apiPort + '/studio'),
            ...args,
          )
        }
      }
    },
    { linkPort, apiPort },
  )
  page.setDefaultTimeout(20000)
  page.on('pageerror', (error) => {
    console.error(error)
    errors.push(error.message)
  })
  page.on('console', (msg) => {
    if (msg.type() === 'error') console.log(msg.text())
  })
  await page.context().route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin !== origin) {
      errors.push(url.href)
      return route.abort()
    }
    return route.continue()
  })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const nav = (name) => page.locator('.rail').getByRole('button', { name, exact: true }).click()
  const ready = () =>
    page.waitForFunction(
      () =>
        document.querySelector('.record:not(:disabled)') &&
        document.querySelector('.stage canvas')?.width > 300,
    )
  const stage = page.locator('.stage canvas')
  const snapshot = async (name) => {
    await page.screenshot({ path: dir + name + '.png' })
  }
  await page.goto(origin)
  await ready()
  await page.evaluate(() => document.fonts.ready)
  await snapshot('studio')
  console.log('Studio started')
  if (!process.env.LINK_ONLY) {
    await page.keyboard.press('2')
    assert.equal(await page.locator('.expressions [aria-pressed="true"] span').innerText(), 'Wink')
    await nav('Items')
    await page.getByText('Crown', { exact: true }).click()
    await page.locator('.layers').getByText('Crown').waitFor()
    await snapshot('items')
    await nav('Scenes')
    await page.getByLabel('Scene name').fill('Live')
    await button('Save').click()
    await page.getByText('Saved Live', { exact: true }).waitFor()
    await page.reload()
    await ready()
    assert.equal(await page.locator('.scene-name span').innerText(), 'Live')
    await nav('Items')
    await page.locator('.layers').getByText('Crown').waitFor()
    await nav('Backdrop')
    await button('Transparent').click()
    await page.waitForFunction(
      () => document.querySelector('.stage canvas').getContext('2d').getImageData(0, 0, 1, 1).data[3] === 0,
    )
    await nav('Items')
    await page.locator('.tiles').getByText('Kiko Mint', { exact: true }).click()
    await page.waitForFunction(() => {
      const canvas = document.querySelector('.stage canvas')
      return (
        canvas.getContext('2d').getImageData(canvas.width * 0.23, canvas.height * 0.75, 1, 1).data[3] > 180
      )
    })
    await snapshot('live-items')
    await button('Remove item').click()
    await nav('Model')
    const upload = page.locator('input[accept=".zip,.aom"]')
    await upload.setInputFiles({
      name: 'broken.aom',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from('broken'),
    })
    await page.getByRole('alert').waitFor()
    await button('Dismiss').click()
    await upload.setInputFiles('public/puppets/kiko-mint.aom')
    await page.locator('.strip .selected').getByText('kiko-mint', { exact: true }).waitFor()
    await snapshot('import')
    await nav('Scenes')
    await page.locator('.tiles').getByText('Live', { exact: true }).click()
    await page.locator('.strip .selected').getByText('Kiko', { exact: true }).waitFor()
    console.log('Scene persistence, invalid file rejection, model import, hotkeys and layers passed')
    const save = async (name, action) => {
      const pending = page.waitForEvent('download')
      await action()
      const item = await pending
      await item.saveAs(dir + name)
      assert.ok((await stat(dir + name)).size > 2000)
    }
    await save('stage.png', () => button('Take a photo').click())
    await button('Record').click()
    await page.waitForTimeout(1300)
    await save('stage.webm', () => button('Stop recording').click())
    const newWindow = page.waitForEvent('popup')
    await button('Clean output window').click()
    const output = await newWindow
    await output.waitForFunction(() => document.querySelector('canvas')?.width === 1920)
    await output.close()
    await button('Camera tracking').click()
    await button('Microphone tracking').click()
    await page.waitForFunction(() =>
      Array.from(document.querySelectorAll('.source'))
        .slice(0, 2)
        .every((el) => el.dataset.state === 'on'),
    )
    await button('Camera tracking').click()
    await button('Microphone tracking').click()
    console.log('Photo, recording, clean output, simulated webcam and mic passed')
  }
  await button('iPhone tracking in Face Lab').click()
  await snapshot('face-lab')
  await page
    .locator('.fl-switch')
    .filter({ has: page.getByLabel('Phone link') })
    .click()
  await page.locator('.fl-pair').waitFor()
  phone = new WebSocket('ws://127.0.0.1:' + linkPort + '/phone')
  await once(phone, 'open')
  phone.send(JSON.stringify({ pair: link.status().code }))
  assert.equal(JSON.parse((await once(phone, 'message'))[0]).paired, true)
  const send = () =>
    phone.send(
      JSON.stringify({
        face: true,
        blendShapes: { jawOpen: 1, eyeBlinkLeft: 0.6 },
        position: [0, 0, 0],
        rotation: [15, -20, 10],
      }),
    )
  const timer = setInterval(send, 50)
  try {
    await page.getByText('Face tracking is live.', { exact: false }).waitFor()
    await page.locator('#fl-tab-inputs').click()
    await snapshot('curves')
    await page.locator('#fl-tab-outputs').click()
    await page.getByLabel('Tracking profile').selectOption('VBridger style')
    await snapshot('equations')
    await button('Close Face Lab').click()
    assert.equal(await button('iPhone tracking in Face Lab').getAttribute('data-state'), 'on')
    await snapshot('tracking')
  } finally {
    clearInterval(timer)
  }
  phone.close()
  await page.waitForFunction(() => document.querySelector('.source:last-child').dataset.state === 'off')
  console.log('Phone pairing, live ARKit frame and disconnect passed')
  await nav('Settings')
  await page.getByText('Allow local plugins').click()
  await page.getByText('Bridge connected').waitFor()
  plugin = new WebSocket('ws://127.0.0.1:' + apiPort)
  await once(plugin, 'open')
  async function request(type, data) {
    plugin.send(
      JSON.stringify({
        apiName: 'VTubeStudioPublicAPI',
        apiVersion: '1.0',
        messageType: type + 'Request',
        data,
      }),
    )
    const response = JSON.parse((await once(plugin, 'message'))[0])
    assert.equal(response.messageType, type + 'Response', JSON.stringify(response))
    return response.data
  }
  page.once('dialog', (dialog) => dialog.accept())
  const identity = { pluginName: 'AyatRender tests', pluginDeveloper: 'Local tester' }
  const token = await request('AuthenticationToken', identity)
  const auth = await request('Authentication', { ...identity, ...token })
  assert.equal(auth.authenticated, true)
  const model = await request('CurrentModel')
  assert.equal(model.hasPhysicsFile, true)
  assert.ok(model.textureResolution > 0)
  assert.equal(model.numberOfLive2DArtmeshes, 28)
  assert.equal((await request('ArtMeshList')).artMeshNames.length, 28)
  await request('ParameterCreation', { parameterName: 'JawSlide', min: -2, max: 2, defaultValue: 0 })
  await request('InjectParameterData', { parameterValues: [{ id: 'JawSlide', value: 1.2 }] })
  assert.equal((await request('ParameterValue', { name: 'JawSlide' })).value, 1.2)
  await request('HotkeyTrigger', { hotkeyID: 'expression:Happy' })
  await page.waitForFunction(
    () => document.querySelector('.expressions [aria-pressed="true"] span')?.textContent === 'Happy',
  )
  console.log('Bridge approval and plugin-triggered expression passed')
  await nav('Settings')
  await page.setViewportSize({ width: 390, height: 844 })
  await snapshot('phone')
  assert.ok((await stage.boundingBox()).width > 320)
  assert.deepEqual(errors, [])
} catch (e) {
  const page = browser.contexts()[0]?.pages()[0]
  if (page) await page.screenshot({ path: dir + 'failure.png' }).catch(() => {})
  throw e
} finally {
  phone?.terminate()
  plugin?.terminate()
  await browser.close()
  link.close()
  api.close()
  await app.close()
}
