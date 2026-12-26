// Linux desktop integration. Load a receiver double so no frame reaches a network.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import executablePath from 'electron'
import { _electron } from 'playwright'

const results = join(import.meta.dirname, 'test-results')
await mkdir(results, { recursive: true })
const profile = await mkdtemp(join(results, 'video-'))
const library = join(profile, 'libtest.so')
const trace = join(profile, 'delivery')
execFileSync('cc', [
  '-std=c11',
  '-fPIC',
  '-shared',
  join(import.meta.dirname, 'test', 'receiver.c'),
  '-o',
  library,
])
let app
try {
  app = await _electron.launch({
    executablePath: process.env.AYAT_BINARY || executablePath,
    chromiumSandbox: true,
    args: [
      ...(process.env.AYAT_BINARY ? [] : [import.meta.dirname]),
      '--user-data-dir=' + profile,
      '--enable-unsafe-swiftshader',
    ],
    env: { ...process.env, AYAT_NDI_LIBRARY: library, AYAT_TEST_TRACE: trace },
    timeout: 20000,
  })
  const page = await app.firstWindow()
  page.setDefaultTimeout(15000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') console.error(msg.text())
  })
  const nav = (name) => page.locator('.rail').getByText(name, { exact: true }).click()
  const button = (name) => page.getByRole('button', { name, exact: true })
  await page.waitForSelector('.record:enabled')
  await nav('Output')
  await page.mouse.move(0, 0)
  await page.waitForFunction(() => !document.querySelector('.readout').innerText.includes('· 0 fps'))
  await page.waitForTimeout(1200)
  await page.screenshot({ path: join(results, 'outputs.png') })
  await nav('Backdrop')
  await button('Transparent').click()
  await nav('Output')
  await button('Start NDI®').click()
  await page.locator('.broadcast[data-state=live]').waitFor()
  assert.ok(await page.getByLabel('Canvas width').isDisabled())
  await page.locator('.broadcast .rate').waitFor()
  await page.getByLabel('Virtual camera device').fill('/dev/video999999')
  await button('Start Virtual camera').click()
  await page.locator('.broadcast[data-state=error]').waitFor()
  assert.equal(await page.locator('.broadcast[data-state=live]').count(), 1)
  await button('Stop NDI®').click()
  await button('Start NDI®').waitFor()
  assert.ok(await page.getByLabel('Canvas width').isEnabled())
  const result = await readFile(trace, 'utf8')
  assert.match(result, /^S[+]{2,}E$/)
  console.log(result.length - 2, 'RGBA frames delivered, transparency and teardown passed')
  assert.deepEqual(errors, [])
} catch (error) {
  if (app) {
    const page = await app.firstWindow()
    console.error((await page.locator('body').innerText()).slice(0, 1700))
    await page.screenshot({ path: join(results, 'outputs-error.png') })
  }
  throw error
} finally {
  if (app) await app.close()
  await rm(profile, { recursive: true, force: true })
}
