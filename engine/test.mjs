// From engine/, run cargo run --locked --example fixture, then node test.mjs.
import { chromium } from 'playwright'
import { readFile } from 'node:fs/promises'
import { stripTypeScriptTypes } from 'node:module'
import assert from 'node:assert/strict'

const browser = await chromium.launch({ args: [process.env.AYAT_SOFTWARE ? '--disable-webgl' : '--enable-unsafe-swiftshader'] })
try {
  const page = await browser.newPage()
  const errors = []
  page.on('console', (msg) => {
    if (/GL_INVALID|WebGL: INVALID/.test(msg.text())) errors.push(msg.text())
  })
  await page.route('https://engine.test/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html>' })
    if (path === '/engine/ayatrender.wasm') return route.fulfill({ path: '../public' + path })
    if (path.startsWith('/fixture/')) return route.fulfill({ path: 'target' + path })
    const source = await readFile('../src/engine' + path + '.ts', 'utf8')
    await route.fulfill({
      contentType: 'text/javascript',
      body: stripTypeScriptTypes(source).replaceAll('import.meta.env.BASE_URL', "'/'"),
    })
  })
  await page.goto('https://engine.test/')
  const result = await page.evaluate(async () => {
    const { loadModel } = await import('/index')
    const file = async (name, path = name) => new File([await (await fetch('/fixture/' + name)).blob()], path)
    const bundle = [
      new File(
        [
          JSON.stringify({
            FileReferences: {
              Moc: './rig.moc3',
              Textures: ['tex/pixel.png'],
              Physics: 'rig.physics3.json',
              Expressions: [{ Name: 'Right', File: 'right.exp3.json' }],
              Motions: { Idle: [{ File: 'slide.motion3.json' }] },
            },
          }),
        ],
        'folder/rig.model3.json',
      ),
      await file('rig.moc3', 'folder/rig.moc3'),
      await file('right.exp3.json', 'folder/right.exp3.json'),
      await file('slide.motion3.json', 'folder/slide.motion3.json'),
      await file('rig.physics3.json', 'folder/rig.physics3.json'),
      await file('pixel.png', 'folder/tex/Pixel.png'),
    ]
    const aom = await file('rig.aom')
    const rigs = [await loadModel([aom]), await loadModel([aom, ...bundle], 'folder/rig.model3.json')]
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 200
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    ctx.translate(100, 100)
    ctx.scale(0.1, 0.1)
    const tests = rigs.map((rig) => {
      function frame(dt, values = {}, physics = false) {
        ctx.clearRect(-1000, -1000, 2000, 2000)
        rig.render(ctx, dt, values, physics)
        const alpha = (x, y) => ctx.getImageData(x, y, 1, 1).data[3]
        return [alpha(65, 75), alpha(100, 75), alpha(135, 75), alpha(65, 125), alpha(40, 75)]
      }
      const poses = [frame(0), frame(0, { X: 1 })]
      rig.setExpression('Right')
      poses.push(frame(0.1))
      rig.setExpression(null)
      rig.playMotion('slide', true)
      poses.push(frame(0.5), frame(0.5), frame(0.6))
      rig.playMotion('')
      poses.push(frame(0.1), frame(0.1, { Drive: 1 }, true), frame(0.1, { Drive: 1 }, false))
      rig.dispose()
      rig.dispose()
      return { poses, expressions: rig.expressions, motions: rig.motions, parameters: rig.parameters }
    })
    const failures = []
    for (const bad of [
      bundle.slice(0, -1),
      [new File(['bad'], 'bad.aom')],
      [new File(['bad'], 'bad.model3.json')],
    ]) {
      try {
        await loadModel(bad)
      } catch (e) {
        failures.push(e.message)
      }
    }
    return { tests, failures }
  })
  assert.deepEqual(errors, [])
  const left = [255, 0, 0, 0, 0],
    middle = [0, 255, 0, 0, 0],
    right = [0, 0, 255, 0, 0]
  for (const test of result.tests) {
    assert.deepEqual(test.parameters, [
      { id: 'X', min: 0, max: 1, default: 0 },
      { id: 'Drive', min: -1, max: 1, default: 0 },
    ])
    assert.deepEqual(test.expressions, ['Right'])
    assert.deepEqual(test.motions, ['slide'])
    assert.deepEqual(test.poses, [left, right, right, middle, right, middle, left, right, left])
  }
  assert.match(result.failures[0], /tex\/pixel.png/)
  assert.match(result.failures[1], /bad.aom/)
  assert.match(result.failures[2], /bad.model3.json/)
  console.log('AOM and MOC3 browser checks passed.')
} finally {
  await browser.close()
}
