import test from 'node:test'
import assert from 'node:assert/strict'
import { PhoneInputs } from '../src/lab/phone.ts'

const pose = (angle) => ({
  type: 'frame',
  face: true,
  blendShapes: { jawOpen: 0.7 },
  rotation: [angle, 0, 0],
  position: [0, 0, 0],
})

test('a fresh USB stream overrides Wi-Fi, including during face loss; stale frames never win', () => {
  const inputs = new PhoneInputs()
  const select = (now, mode = 'auto') => inputs.current(mode, true, now)
  inputs.push('wifi', pose(-11), 0)
  assert.equal(select(5).transport, 'wifi')
  inputs.push('usb', { face: true }, 10)
  assert.equal(select(10).transport, 'wifi')
  inputs.push('usb', pose(22), 15)
  inputs.push('wifi', pose(-12), 20)
  assert.equal(select(25).face.FaceAngleX, 22)
  assert.equal(select(25, 'wifi').face.FaceAngleX, -12)
  inputs.push('usb', { face: false }, 40)
  assert.deepEqual(select(50), { transport: 'usb', face: undefined })
  inputs.push('wifi', pose(-13), 450)
  assert.equal(select(541).face.FaceAngleX, -13)
  assert.equal(select(541, 'usb').transport, null)
  assert.equal(select(951).transport, null)
})

test('manual modes ignore the other route and third-party tracking uses its own stream', () => {
  const inputs = new PhoneInputs()
  inputs.push('usb', pose(12), 10)
  inputs.push('external', pose(8), 12)
  assert.equal(inputs.current('wifi', true, 15).transport, null)
  assert.equal(inputs.current('usb', false, 15).face.FaceAngleX, 8)
  inputs.push('wifi', pose(21), 20)
  inputs.clear('usb')
  assert.equal(inputs.current('auto', true, 21).face.FaceAngleX, 21)
  assert.equal(inputs.current('usb', true, 21).face, undefined)
})

test('automatic USB ignores late status and frames after an override and persists the choice', async (t) => {
  let emit, enabled
  const prefs = new Map()
  const bridge = {
    onUsb(callback) {
      emit = callback
      return () => {
        emit = null
      }
    },
    watchUsb(value) {
      enabled = value
    },
  }
  const globals = {
    window: { ayatDesktop: bridge },
    localStorage: { getItem: (key) => prefs.get(key), setItem: (key, value) => prefs.set(key, value) },
  }
  for (const [key, value] of Object.entries(globals)) {
    const prior = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, value })
    t.after(() => (prior ? Object.defineProperty(globalThis, key, prior) : delete globalThis[key]))
  }
  const { lab, startDesktopUsb, getLabState, processLab } = await import('../src/lab/index.ts?usb-test')
  const sample = () => processLab({}, performance.now())
  const stop = startDesktopUsb()
  assert.equal(enabled, true)
  assert.equal(getLabState().settings.link, false)
  emit({ type: 'usb', status: 'connected' })
  emit({ ...pose(14), transport: 'usb' })
  assert.equal(sample().values.FaceAngleX, 14)
  assert.equal(getLabState().activeTransport, 'usb')
  lab.configure({ transport: 'wifi' })
  assert.equal(enabled, false)
  emit({ ...pose(20), transport: 'usb' })
  assert.equal(sample().tracking, false)
  assert.equal(getLabState().usb, 'off')
  const restored = await import('../src/lab/index.ts?usb-reload')
  assert.equal(restored.getLabState().settings.transport, 'wifi')
  lab.configure({ transport: 'auto' })
  assert.equal(enabled, true)
  assert.equal(sample().tracking, false)
  stop()
  assert.equal(enabled, false)
  assert.equal(emit, null)
})
