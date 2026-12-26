import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { build } from 'vite'

// Exercise the production worker bundle and real local models in isolation.
// All requests are intercepted. No server, physical devices or remote assets.
const { output } = await build({
  configFile: false,
  base: '/studio/',
  build: {
    write: false,
    rolldownOptions: { input: 'src/tracking/index.ts', preserveEntrySignatures: 'strict' },
  },
})
const entry = output.find(file => file.isEntry)
const browser = await chromium.launch({
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--enable-unsafe-swiftshader'],
})
try {
  const page = await browser.newPage()
  const base = 'http://localhost/studio/'
  const unexpected = []
  await page.context().route('**/*', route => {
    const url = route.request().url()
    if (url === base) return route.fulfill({ contentType: 'text/html', body: '<html></html>' })
    const asset = output.find(file => base + file.fileName === url)
    if (asset) return route.fulfill({ contentType: 'text/javascript', body: asset.code ?? asset.source })
    if (url.startsWith(base + 'tracking/')) {
      return route.fulfill({ path: 'public/' + url.slice(base.length) })
    }
    unexpected.push(url)
    return route.abort()
  })
  await page.goto(base)
  const status = await page.evaluate(async entryPoint => {
    const { Tracker } = await import(entryPoint)
    const errors = []
    const tracker = new Tracker((...args) => errors.push(args))
    await tracker.setHands(true)
    await Promise.all([tracker.startCamera(), tracker.startMic()])
    const tracks = [
      ...(tracker.video.srcObject?.getTracks() ?? []),
      ...(tracker.micStream?.getTracks() ?? []),
    ]
    let maxLevel = 0, result
    for (let i = 0; i < 100; i++) {
      result = tracker.sample()
      maxLevel = Math.max(maxLevel, result.level)
      if (errors.length || (maxLevel > 0 && result.values.HandLeftFound === 0)) break
      await new Promise(resolve => setTimeout(resolve, 30))
    }
    tracker.stopMic()
    const stopped = tracker.sample()
    tracker.dispose()
    return {
      errors, maxLevel, result, stopped, states: tracks.map(t => t.readyState),
      final: tracker.sample(), streamReleased: !tracker.micStream && !tracker.video.srcObject,
    }
  }, base + entry.fileName)
  assert.deepEqual(unexpected, [])
  assert.deepEqual(status.errors, [])
  assert.deepEqual(status.states, ['ended', 'ended'])
  assert.equal(status.result.values.HandLeftFound, 0)
  assert.equal(status.result.face, false)
  assert.ok(!('FaceAngleX' in status.result.values))
  assert.ok(status.maxLevel > 0)
  assert.ok(Number.isFinite(status.result.values.VoiceA))
  assert.ok(!('VoiceVolume' in status.stopped.values))
  assert.ok(status.streamReleased)
  assert.deepEqual(status.final, { face: false, hand: false, level: 0, values: {} })
  const cancellation = await page.evaluate(async entryPoint => {
    const { Tracker } = await import(entryPoint)
    const errors = []
    const tracker = new Tracker((...args) => errors.push(args))
    const devices = navigator.mediaDevices
    const stream = await devices.getUserMedia({ video: true })
    let finish
    devices.getUserMedia = () => new Promise(resolve => { finish = resolve })
    const pending = tracker.startCamera()
    tracker.stopCamera()
    finish(stream)
    await pending
    devices.getUserMedia = async () => { throw new Error('Permission denied') }
    await tracker.startMic()
    tracker.dispose()
    return { state: stream.getVideoTracks()[0].readyState, errors }
  }, base + entry.fileName)
  assert.equal(cancellation.state, 'ended')
  assert.deepEqual(cancellation.errors, [['mic', 'Permission denied']])
  console.log('Production tracking smoke test passed')
} finally {
  await browser.close()
}
