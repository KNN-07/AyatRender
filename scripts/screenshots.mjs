// Run after npm run build. Only local files and synthetic face samples are used.
import { chromium } from 'playwright'
import { mkdir } from 'node:fs/promises'

const dir = 'docs/media'
await mkdir(dir, { recursive: true })
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] })
let timer
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(18000)
  page.on('pageerror', (err) => console.error(err))
  const origin = 'http://localhost'
  await page.route('**/*', (route) => {
    const { origin: host, pathname } = new URL(route.request().url())
    if (host !== origin) return route.abort()
    return route.fulfill({ path: 'dist' + (pathname === '/' ? '/index.html' : pathname) })
  })
  await page.routeWebSocket('ws://127.0.0.1:8123/studio', (socket) => {
    const start = performance.now()
    timer = setInterval(() => {
      const t = (performance.now() - start) / 1000
      const wave = Math.sin(t * 4)
      socket.send(
        JSON.stringify({
          type: 'frame',
          face: true,
          rotation: [9 + Math.cos(t) * 5, -7 + wave, -8 + wave * 3],
          position: [0, 0, 0],
          blendShapes: {
            jawOpen: 0.43 + 0.22 * wave + 0.1 * Math.cos(t * 9),
            eyeBlinkLeft: 0.18,
            eyeBlinkRight: 0.04,
            browInnerUp: 0.15,
            mouthSmileLeft: 0.68,
            mouthSmileRight: 0.74,
            mouthClose: 0.04,
            cheekSquintLeft: 0.36,
            cheekSquintRight: 0.32,
          },
        }),
      )
    }, 50)
  })
  const nav = (name) => page.locator('.rail').getByRole('button', { name, exact: true }).click()
  const button = (name) => page.getByRole('button', { name, exact: true })
  async function photo(name, wait = 750) {
    await page.mouse.move(1, 1)
    await page.waitForTimeout(wait)
    if (await page.getByRole('alert').count()) throw Error(await page.getByRole('alert').first().innerText())
    await page.screenshot({ path: dir + '/' + name + '.png' })
    console.log(name)
  }
  await page.goto(origin)
  await page.evaluate(() => document.fonts.ready)
  await page.waitForFunction(
    () =>
      document.querySelector('.record:enabled') &&
      /[1-9]\d* fps/.test(document.querySelector('.readout').innerText),
  )
  await nav('Scenes')
  await page.getByLabel('Scene name').fill('Sunset')
  await button('Save').click()
  await page.getByText('Saved Sunset', { exact: true }).waitFor()
  await button('Dismiss').click()
  await nav('Model')
  await photo('studio')
  await button('Kiko Mint').click()
  await page.locator('.strip .selected').getByText('Kiko Mint', { exact: true }).waitFor()
  await nav('Backdrop')
  await button('Midnight').click()
  await nav('Scenes')
  await page.getByLabel('Scene name').fill('Moonlight')
  await button('Save').click()
  await page.getByText('Saved Moonlight', { exact: true }).waitFor()
  await button('Dismiss').click()
  await nav('Items')
  await button('Sparkles').click()
  await button('Crown').click()
  await page.keyboard.press('2')
  await photo('items')
  await page.setViewportSize({ width: 390, height: 844 })
  await nav('Perform')
  await photo('mobile-web')
  await page.setViewportSize({ width: 1440, height: 900 })
  await button('iPhone tracking in Face Lab').click()
  await page
    .locator('.fl-switch')
    .filter({ has: page.getByLabel('Phone link') })
    .click()
  await page.getByText('Face tracking is live.', { exact: false }).waitFor()
  await page.locator('#fl-tab-inputs').click()
  await page.locator('.fl-list').getByText('jawOpen', { exact: true }).click()
  await page.locator('.fl-presets button').nth(3).click()
  await photo('curves', 6200)
  await page.locator('#fl-tab-outputs').click()
  await page.getByLabel('Tracking profile').selectOption('VBridger style')
  await photo('equations', 6200)
} finally {
  clearInterval(timer)
  await browser.close()
}
