import test from 'node:test'
import assert from 'node:assert/strict'
import { compile } from './formula.ts'
import { builtins, blendShapes, readProfile } from './profiles.ts'
import { processor, vmcValues } from './processing.ts'

const profile = (outputs = [], curves = {}) => ({ name: 'Test', outputs, curves })
const output = (name, formula, overrides = {}) => ({
  name, formula, min: 0, max: 1, default: 0, delay: 0, smoothing: 0, enabled: true, ...overrides,
})
const curve = { points: [[0, 0], [0.5, 0.2], [1, 1]], gain: 1, offset: 0, delay: 0, smoothing: 0, invert: false }
const close = (value, expected) => assert.ok(Math.abs(value - expected) < 1e-9, value + ' ≠ ' + expected)

test('equations support power, precedence, numeric logic, lazy branches and functions', () => {
  const run = code => compile(code)({ a: 2, b: 3 })
  assert.equal(run('-2^2 + 2^3^2'), 508)
  assert.equal(run('a + b * 4 % 7'), 7)
  assert.equal(run('a <= b && b != 1 ? 0 ? 8 : pow(a,b) : 1/0'), 8)
  assert.equal(run('!0 || missing'), 1)
  assert.equal(run('0 && missing'), 0)
  close(run('lerp(0, 2, smoothstep(0, 1, 5e-1)) + sin(pi/2) - cos(0)'), 1)
  close(run('clamp(min(1, max(.4, abs(-.8))), 0, sqrt(.25))'), 0.5)
})

test('equations reject property traversal, arbitrary calls, malformed and unbounded input', () => {
  for (const source of ['globalThis.x', 'x = 3', 'constructor()', '1 / 0', '1e309', '1 + ',
    'Math.sin(0)', 'min(1)', 'sqrt(-1)', 'unknown', 'a[0]', '1 ? 2', '('.repeat(500), '1'.repeat(1025)]) {
    assert.throws(() => compile(source)({}), undefined, source)
  }
})

test('all starter profiles parse, run on idle and expose 52 distinct shape names', () => {
  assert.equal(blendShapes.length, 52)
  assert.equal(new Set(blendShapes).size, 52)
  for (const preset of builtins) {
    const { values, errors } = processor(readProfile(preset))({ MouthOpen: 0.3, VoiceVolume: 0.5 }, 0)
    assert.deepEqual(errors, {})
    assert.equal(values.jawOpen, 0.3)
    if (preset.outputs.some(o => o.name === 'MouthOpen')) assert.equal(values.MouthOpen, 0.5)
  }
})

test('normalized curves, signed input units, previous outputs, default values and disabled channels', () => {
  const run = processor(profile([
    output('Open', 'jawOpen'),
    output('Double', 'Open * 2'),
    output('Skip', '1', { enabled: false }),
    output('Bad', 'Skip', { default: 0.4 }),
    output('Broken', '1 +'),
    output('Recover', 'Bad + Broken'),
  ], { FaceAngleX: curve, jawOpen: { ...curve, invert: true, gain: 0.5, offset: 0.05 } }))
  const { values, results, raw, errors } = run({ FaceAngleX: 0, jawOpen: 0.5 }, 0)
  assert.equal(values.FaceAngleX, -18)
  assert.equal(raw.jawOpen, 0.5)
  close(results.Double, 0.9)
  assert.equal(results.Recover, 0.4)
  assert.equal('Skip' in values, false)
  assert.deepEqual(Object.keys(errors), ['Bad', 'Broken'])
})

test('delays interpolate and smoothing is independent of the sampling rate', () => {
  const run = processor(profile([output('Follow', 'jawOpen', { delay: 50 })], {
    jawOpen: { ...curve, delay: 50 },
  }))
  run({ jawOpen: 0 }, 0)
  close(run({ jawOpen: 1 }, 100).results.Follow, 0.25)
  close(run({ jawOpen: 1 }, 150).results.Follow, 0.5)
  function smooth(dt) {
    const run = processor(profile([output('Smooth', 'jawOpen', { smoothing: 1 })]))
    run({ jawOpen: 0 }, 0)
    for (let t = dt; t < 500; t += dt) run({ jawOpen: 1 }, t)
    return run({ jawOpen: 1 }, 500).results.Smooth
  }
  close(smooth(10), 1 - Math.exp(-1))
  close(smooth(50), smooth(10))
})

test('profile imports validate structure, timing, ranges, syntax and names', () => {
  const item = output('Smile', 'MouthSmile')
  for (const invalid of [null, {}, profile([item, item]), profile([{ ...item, min: 1 }]),
    profile([{ ...item, delay: 2001 }]), profile([{ ...item, smoothing: -1 }]),
    profile([{ ...item, formula: 'fetch(1)' }]), profile([{ ...item, name: '__proto__' }]),
    profile([], { jawOpen: { ...curve, points: [[0, 0], [0, 1]] } })]) {
    assert.throws(() => readProfile(invalid))
  }
  assert.deepEqual(readProfile({ ...profile([item]), settings: { link: true } }), profile([item]))
})

test('VMC prioritizes normalized outputs, clips shapes and respects the relay limit', () => {
  const outputs = Array.from({ length: 100 }, (_, i) => output('Param' + i, '0', { min: -1 }))
  const config = profile(outputs)
  const { values } = processor(config)({ jawOpen: 2 }, 0)
  const vmc = vmcValues(values, config)
  assert.equal(vmc.Param99, 0.5)
  assert.equal(vmc.jawOpen, 1)
  assert.equal(Object.keys(vmc).length, 128)
})

class Socket {
  static OPEN = 1
  static sockets = []
  readyState = 0
  bufferedAmount = 0
  messages = []
  constructor(url) {
    this.url = url
    Socket.sockets.push(this)
  }
  open() { this.readyState = 1; this.onopen() }
  close() { this.readyState = 3 }
  send(message) { this.messages.push(JSON.parse(message)) }
  receive(frame) { this.onmessage({ data: JSON.stringify(frame) }) }
  reply(messageType, data, request = this.messages.at(-1)) {
    this.receive({ messageType, data, requestID: request.requestID })
  }
}

test('runtime, local persistence and opt-in transports', async t => {
  const storage = new Map()
  const globals = {
    WebSocket: Socket, window: {},
    localStorage: { getItem: key => storage.get(key), setItem: (key, v) => storage.set(key, v),
      removeItem: key => storage.delete(key) },
  }
  for (const [key, value] of Object.entries(globals)) {
    const prior = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, value })
    t.after(() => prior ? Object.defineProperty(globalThis, key, prior) : delete globalThis[key])
  }
  const { lab, processLab, getLabState, getProfile } = await import('./index.ts')
  t.after(() => lab.configure({ link: false, vts: false }))
  assert.equal(Socket.sockets.length, 0)
  lab.setProfile(profile([output('CustomValue', 'jawOpen * 2')]))
  lab.save('Performance')
  assert.equal(getLabState().presets.at(-1).name, 'Performance')
  await lab.importProfile(new File(['{}'], 'bad.json'))
  assert.equal(getProfile().name, 'Performance')
  assert.match(getLabState().error, /import/)
  lab.configure({ link: true, vmc: true, vmcPort: 4000 })
  const link = Socket.sockets[0]
  assert.equal(link.url, 'ws://127.0.0.1:8123/studio')
  link.open()
  assert.deepEqual(link.messages[0], { type: 'source', source: 'phone', host: '',usb:true,wifi:true })
  link.receive({ type: 'status', phone: true, hosts: ['192.168.0.8'], code: '123456' })
  assert.equal(getLabState().code, '123456')
  const frame = { type: 'frame', face: true, rotation: [12, -3, 4], position: [0.1, 0, 0],
    blendShapes: { jawOpen: 0.4, eyeBlinkLeft: 0.5, eyeLookUpRight: 0.2 } }
  link.receive(frame)
  const sample = () => processLab({ FaceAngleX: 3, VoiceVolume: 0.3 }, performance.now())
  const { values, tracking } = sample()
  assert.equal(tracking, true)
  assert.equal(values.FaceAngleX, 12)
  assert.equal(values.FacePositionX, 0.5)
  assert.equal(values.MouthOpen, 0.4)
  assert.equal(values.VoiceVolume, 0.3)
  assert.equal(values.EyeOpenLeft, 0.5)
  assert.equal(values.EyeRightY, 0.2)
  assert.equal(link.messages.at(-1).port, 39539)
  assert.equal(link.messages.at(-1).values.CustomValue, 0.8)
  lab.calibrate()
  assert.equal(sample().values.FaceAngleX, 0)
  assert.equal(sample().values.jawOpen, 0)
  lab.resetCalibration()
  assert.equal(sample().values.jawOpen, 0.4)
  assert.equal(processLab({}, performance.now() + 501).tracking, false)
  assert.equal(sample().values.FaceAngleX, 3)
  link.receive(frame)
  link.receive({ type: 'frame', face: false })
  assert.equal(sample().tracking, false)
  lab.configure({ source: 'meow', host: '192.168.0.2' })
  assert.equal(link.messages.at(-1).source, 'meow')

  lab.configure({ vts: true, vtsPort: 8002 })
  const vts = Socket.sockets[1]
  assert.equal(vts.url, 'ws://127.0.0.1:8002')
  vts.open()
  assert.equal(vts.messages[0].messageType, 'AuthenticationTokenRequest')
  vts.reply('AuthenticationTokenResponse', { authenticationToken: 'test-token' })
  assert.equal(vts.messages.at(-1).messageType, 'AuthenticationRequest')
  vts.reply('AuthenticationResponse', { authenticated: true })
  assert.equal(getLabState().vtsConnected, true)
  sample()
  const create = vts.messages.find(m => m.messageType === 'ParameterCreationRequest')
  assert.equal(create.data.parameterName, 'CustomValue')
  assert.equal(vts.messages.at(-1).data.parameterValues.some(p => p.id === 'CustomValue'), false)
  vts.reply('ParameterCreationResponse', { parameterName: 'CustomValue' }, create)
  processLab({ jawOpen: 0.2 }, performance.now() + 20)
  assert.equal(vts.messages.at(-1).data.parameterValues.find(p => p.id === 'CustomValue').value, 0.4)

  const restored = await import('./index.ts?reload')
  assert.equal(restored.getProfile().name, 'Performance')
  assert.equal(restored.getLabState().settings.vtsPort, 8002)
  assert.equal(restored.getLabState().settings.link, false)
  assert.equal(restored.getLabState().settings.vts, false)
  assert.equal(restored.getLabState().settings.vmc, false)
  assert.equal(Socket.sockets.length, 2)
  lab.configure({ vtsPort: '8001/remote' })
  assert.equal(getLabState().settings.vtsPort, 8002)
  assert.equal(Socket.sockets.length, 2)
  const firstShape = blendShapes[0]
  lab.setProfile(profile([], { [firstShape]: curve }))
  lab.configure({ sendRaw: true })
  const webcam = { [firstShape]: 0.5, jawOpen: 0, eyeBlinkLeft: 0 }
  const now = performance.now()
  const frameWithCurve = processLab(webcam, now + 40)
  assert.equal(frameWithCurve.tracking, false)
  close(frameWithCurve.values[firstShape], 0.2)
  const rawCreate = vts.messages.find(m => m.data.parameterName === firstShape)
  vts.reply('ParameterCreationResponse', { parameterName: firstShape }, rawCreate)
  processLab(webcam, now + 60)
  assert.equal(vts.messages.at(-1).data.faceFound, true)
  assert.equal(vts.messages.at(-1).data.parameterValues.find(p => p.id === firstShape).value, 0.5)
  lab.configure({ link: false, vts: false })
  link.receive(frame)
  assert.equal(sample().tracking, false)
  assert.equal(link.readyState, 3)
  assert.equal(vts.readyState, 3)
  lab.configure({ vts: true })
  const again = Socket.sockets[2]
  again.open()
  assert.equal(again.messages[0].data.authenticationToken, 'test-token')
  again.reply('AuthenticationResponse', { authenticated: false })
  assert.equal(again.messages.at(-1).messageType, 'AuthenticationTokenRequest')
  again.reply('APIError', { errorID: 50, message: 'Denied' })
  assert.equal(getLabState().settings.vts, false)
  assert.match(getLabState().error, /Denied/)
  lab.remove('Performance')
  assert.equal(getLabState().presets.some(p => p.name === 'Performance'), false)
})

test('live AyatLink relay delivers paired device frames and releases the face on disconnect',
  { timeout: 4000 }, async t => {
    const { once } = await import('node:events')
    const { WebSocket } = await import('ws')
    const { createLink } = await import('../../link/relay.mjs')
    const relay = createLink({watch:()=>()=>{}})
    relay.server.listen(0, '127.0.0.1')
    await once(relay.server, 'listening')
    const base = 'ws://127.0.0.1:' + relay.server.address().port
    const prior = globalThis.WebSocket
    let studio
    globalThis.WebSocket = class extends WebSocket {
      constructor(url) {
        assert.equal(url, 'ws://127.0.0.1:8123/studio')
        super(base + '/studio', { origin: 'http://localhost:4187' })
        studio = this
      }
    }
    const { lab, getLabState, processLab } = await import('./index.ts?real-relay')
    t.after(() => {
      lab.configure({ link: false })
      globalThis.WebSocket = prior
      relay.close()
    })
    lab.configure({ link: true })
    await once(studio, 'message')
    const phone = new WebSocket(base + '/phone')
    await once(phone, 'open')
    phone.send(JSON.stringify({ pair: getLabState().code }))
    await Promise.all([once(phone, 'message'), once(studio, 'message')])
    assert.equal(getLabState().phone, true)
    phone.send(JSON.stringify({ face: true, rotation: [-5, 1, 9], position: [0, 0, 0], blendShapes: { jawOpen: 0.75 } }))
    await once(studio, 'message')
    const frame = processLab({}, performance.now())
    assert.equal(frame.tracking, true)
    assert.equal(frame.values.MouthOpen, 0.75)
    assert.equal(frame.values.FaceAngleZ, 9)
    phone.close()
    await once(studio, 'message')
    assert.equal(processLab({}, performance.now()).tracking, false)
  })
