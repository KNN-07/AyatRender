import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once, on } from 'node:events'
import { createSocket } from 'node:dgram'
import { WebSocket } from 'ws'
import { allowed, createLink } from './relay.mjs'
import { frame, trackerFrame, vmcBundle } from './protocol.mjs'
import { lanHosts, privateAddress } from './trackers.mjs'

const origin = 'http://localhost:4187'
const good = { face: true, blendShapes: { jawOpen: 0.25 }, rotation: [5, -2, 0], position: [0, 0, -0.5] }
const vts = {
  FaceFound: true, BlendShapes: [{ k: 'JawOpen', v: 0.25 }], Hotkey: 8,
  Rotation: { x: -2, y: 5, z: 0 }, Position: { x: 0, y: 0, z: -0.5 },
}
const options = { timeout: 4000 }

async function start(t) {
  const link = createLink()
  link.server.listen(0, '127.0.0.1')
  await once(link.server, 'listening')
  t.after(() => link.close())
  return `ws://127.0.0.1:${link.server.address().port}`
}

async function connect(base, path = '/studio') {
  const ws = new WebSocket(base + path, path === '/studio' ? { origin } : {})
  const messages = on(ws, 'message')
  await once(ws, 'open')
  return {
    ws, send: data => ws.send(JSON.stringify(data)),
    read: async () => JSON.parse((await messages.next()).value[0].toString()),
  }
}

async function receiver(t, port, host) {
  const socket = createSocket('udp4')
  socket.bind(port, host)
  await once(socket, 'listening')
  t.after(() => socket.close())
  return socket
}

test('private IPv4, origin, host and local client checks are independent', () => {
  for (const host of ['192.168.0.1', '172.16.0.1', '172.31.2.7', '10.1.2.3']) {
    assert.equal(privateAddress(host), true)
  }
  for (const host of ['172.32.1.1', '8.8.8.8', '192.168.1.999', '192.168.1.02', 'localhost',
    '127.0.0.1', '::1', '169.254.169.254', '10.1.2.3:80', '10.0.0.1.example', ['10.0.0.1']]) {
    assert.equal(privateAddress(host), false)
  }
  const headers = { host: '127.0.0.1:8123', origin }
  const socket = { remoteAddress: '127.0.0.1', localAddress: '127.0.0.1', localPort: 8123 }
  assert.ok(allowed('/studio', headers, socket))
  assert.ok(allowed('/studio', { ...headers, origin: 'http://127.0.0.1:4173' }, socket))
  assert.ok(!allowed('/studio', { ...headers, host: 'spoof.example:8123' }, socket))
  assert.ok(!allowed('/studio', headers, { ...socket, remoteAddress: '192.168.1.50' }))
  assert.ok(!allowed('/phone', {}, { ...socket, remoteAddress: '8.8.8.8' }))
  assert.ok(!allowed('/phone', {}, { ...socket, localAddress: '8.8.8.8' }))
  assert.ok(allowed('/phone', {}, { ...socket, remoteAddress: '192.168.1.50' }))
})

test('reject untrusted WebSocket upgrades before disclosing status', options, async t => {
  const base = await start(t)
  for (const [path, from] of [['/studio', undefined], ['/studio', 'http://localhost:5174'],
    ['/studio', 'http://localhost.evil:4187'], ['/phone', origin], ['/studio?extra', origin]]) {
    const ws = new WebSocket(base + path, { origin: from })
    await assert.rejects(once(ws, 'open'), /403/)
  }
})

test('pair, stream 60 frames, reject a takeover and notify Studio on disconnect', options, async t => {
  const base = await start(t)
  const studio = await connect(base)
  const status = await studio.read()
  assert.match(status.code, /^\d{6}$/)
  assert.deepEqual(status, { type: 'status', hosts: lanHosts(), code: status.code, phone: false })
  const phone = await connect(base, '/phone')
  phone.send({ pair: status.code })
  assert.deepEqual(await phone.read(), { paired: true })
  assert.deepEqual(await studio.read(), { ...status, phone: true })
  const other = await connect(base, '/phone')
  other.send({ pair: status.code })
  assert.match((await other.read()).message, /already paired/)
  phone.send({ ...good, position: ['1', 2, 3] })
  assert.equal((await phone.read()).type, 'error')
  for (let i = 0; i < 60; i++) phone.send({ ...good, type: 'status', code: 'secret', rotation: [i, 0, 0] })
  for (let i = 0; i < 60; i++) {
    assert.deepEqual(await studio.read(), { type: 'frame', ...good, rotation: [i, 0, 0] })
  }
  phone.send({ face: false })
  assert.deepEqual(await studio.read(), frame({ face: false }))
  phone.ws.close()
  assert.deepEqual(await studio.read(), status)
})

test('pair throttling survives reconnects', options, async t => {
  const base = await start(t)
  const studio = await connect(base)
  const { code } = await studio.read()
  for (let i = 0; i < 6; i++) {
    const phone = await connect(base, '/phone')
    phone.send(i === 5 ? { pair: code } : { pair: 'wrong' })
    const result = await phone.read()
    assert.equal(result.type, 'error')
    assert.match(result.message, i === 5 ? /Too many/ : /Invalid pairing/)
  }
})

test('malformed, oversized and binary WebSocket messages cannot pair', options, async t => {
  const base = await start(t)
  for (const [data, expected] of [['{', 1007], [Buffer.from('{}'), 1003], [' '.repeat(16385), 1009]]) {
    const phone = await connect(base, '/phone')
    phone.ws.send(data)
    assert.equal((await once(phone.ws, 'close'))[0], expected)
  }
})

test('unknown shapes and invalid phone values are rejected', () => {
  for (const blendShapes of [null, [], {}, { other: 0 }, { jawOpen: 1.1 }, { jawOpen: '0' },
    { jawOpen: NaN }, JSON.parse('{"__proto__":1}')]) assert.equal(frame({ ...good, blendShapes }), undefined)
  assert.equal(frame({ ...good, rotation: [2, Infinity, 0] }), undefined)
  assert.equal(frame({ ...good, position: [0, 0, 11] }), undefined)
})

test('map iFacialMocap, FaceMotion3D, VTube Studio and MeowFace packet formats', () => {
  const pose = '|=head#-2,5,0,0,0,-0.5|rightEye#0,0,0|leftEye#0,0,0|'
  const expected = { ...good, type: 'frame' }
  assert.deepEqual(trackerFrame('ifacial', Buffer.from('jawOpen-25|eyeBlink_R-62|mouthSmile_L-30' + pose)),
    { ...expected, blendShapes: { jawOpen: 0.25, eyeBlinkRight: 0.62, mouthSmileLeft: 0.3 } })
  assert.deepEqual(trackerFrame('facemotion', Buffer.from('jawOpen&25|FM_SAD&7|mouthSmileLeft&-4|eyeBlinkRight&101' + pose)),
    { ...expected, blendShapes: { jawOpen: 0.25, mouthSmileLeft: 0, eyeBlinkRight: 1 } })
  assert.deepEqual(trackerFrame('vts', Buffer.from(JSON.stringify(vts))), expected)
  assert.deepEqual(trackerFrame('meow', Buffer.from('{"BlendShapes":[{"k":"jawOpen","v":0.25}]}')),
    { ...expected, rotation: [0, 0, 0], position: [0, 0, 0] })
  for (const packet of ['{', '{}', '{"BlendShapes":[null]}', '["malformed"]']) {
    assert.equal(trackerFrame('meow', Buffer.from(packet)), undefined)
  }
  assert.equal(trackerFrame('ifacial', Buffer.from('jawOpen-5|=head#0,2,3,4,5,NaN|')), undefined)
  assert.equal(trackerFrame('facemotion', Buffer.from('jawOpen&NaN' + pose)), undefined)
})

test('reject unknown trackers, public destinations and alternate VMC ports', options, async t => {
  const studio = await connect(await start(t))
  await studio.read()
  for (const input of [
    { type: 'source', source: 'ifacial', host: '8.8.8.8' },
    { type: 'source', source: 'meow', host: '127.0.0.1' },
    { type: 'source', source: '__proto__', host: '10.2.3.4' },
    { type: 'vmc', port: 53, values: good.blendShapes },
    { type: 'vmc', host: '10.0.0.1', port: 39539, values: good.blendShapes },
    { type: 'vmc', port: 39539, values: { 'bad\0name': 0 } },
  ]) {
    studio.send(input)
    assert.equal((await studio.read()).type, 'error')
  }
})

test('VMC can carry all 52 coefficients alongside 128 custom outputs', () => {
  const values = Object.fromEntries(Array.from({ length: 180 }, (_, i) => ['shape' + i, i / 180]))
  const bundle = vmcBundle(values)
  let count = 0
  let offset = 16
  while (offset < bundle.length) {
    offset += 4 + bundle.readInt32BE(offset)
    count++
  }
  assert.equal(offset, bundle.length)
  assert.equal(count, 181)
  assert.equal(vmcBundle({ ...values, extra: 0 }), undefined)
})

test('VMC delivers one OSC bundle with a float, then Blend/Apply, on loopback', options, async t => {
  const incoming = await receiver(t, 39539, '127.0.0.1')
  const studio = await connect(await start(t))
  await studio.read()
  studio.send({ type: 'vmc', port: 39539, values: good.blendShapes })
  const [packet, peer] = await once(incoming, 'message')
  assert.equal(peer.address, '127.0.0.1')
  assert.equal(packet.toString('ascii', 0, 8), '#bundle\0')
  assert.equal(packet.readBigUInt64BE(8), 1n)
  assert.equal(packet.readInt32BE(16), 36)
  assert.equal(packet.toString('ascii', 20, 52), '/VMC/Ext/Blend/Val\0\0,sf\0jawOpen\0')
  assert.equal(packet.readFloatBE(52), 0.25)
  assert.equal(packet.readInt32BE(56), 28)
  assert.equal(packet.toString('ascii', 60), '/VMC/Ext/Blend/Apply\0\0\0\0,\0\0\0')
  assert.equal(vmcBundle({ jawOpen: -1 }), undefined)
})

test('VTS handshake, peer filtering, and switch back to paired phone', options, async t => {
  // Use the machine's own private address. No packets travel to another host.
  const [host] = lanHosts()
  if (!host) return t.skip('No local private IPv4 interface')
  const sender = await receiver(t, 21412, host)
  const base = await start(t)
  const studio = await connect(base)
  const { code } = await studio.read()
  const phone = await connect(base, '/phone')
  phone.send({ pair: code })
  await phone.read()
  await studio.read()
  studio.send({ type: 'source', source: 'vts', host })
  const [request] = await once(sender, 'message')
  assert.deepEqual(JSON.parse(request), {
    messageType: 'iOSTrackingDataRequest', sentBy: 'AyatRender', time: 5, ports: [11125],
  })
  const wrongPeer = await receiver(t, 0, '127.0.0.1')
  wrongPeer.send('{"FaceFound":false}', 11125, '127.0.0.1')
  phone.send({ face: false })
  sender.send(JSON.stringify(vts), 11125, host)
  assert.deepEqual(await studio.read(), { type: 'frame', ...good })
  studio.send({ type: 'source', source: 'phone' })
  studio.send({ type: 'unknown' })
  assert.equal((await studio.read()).type, 'error')
  phone.send({ face: false })
  assert.deepEqual(await studio.read(), frame({ face: false }))
})

test('UDP port conflicts report an error and keep the relay online', options, async t => {
  await receiver(t, 12345, '0.0.0.0')
  const studio = await connect(await start(t))
  await studio.read()
  studio.send({ type: 'source', source: 'meow', host: '192.168.1.5' })
  assert.match((await studio.read()).message, /EADDRINUSE/)
  studio.send({ type: 'source', source: 'phone' })
  studio.send({ type: 'unknown' })
  assert.equal((await studio.read()).type, 'error')
})

test('receive UDP from iFacialMocap, FaceMotion3D and MeowFace on their fixed ports', options, async t => {
  const [host] = lanHosts()
  if (!host) return t.skip('No local private IPv4 interface')
  const sender = await receiver(t, 0, host)
  const studio = await connect(await start(t))
  await studio.read()
  const pose = '|=head#-2,5,0,0,0,-0.5|'
  for (const [source, port, text] of [
    ['ifacial', 49983, 'jawOpen-25' + pose],
    ['facemotion', 49993, 'jawOpen&25' + pose],
    ['meow', 12345, JSON.stringify(vts)],
  ]) {
    studio.send({ type: 'source', source, host })
    const timer = setInterval(() => sender.send(text, port, host), 25)
    t.after(() => clearInterval(timer))
    try {
      assert.deepEqual(await studio.read(), { type: 'frame', ...good })
    } finally {
      clearInterval(timer)
    }
  }
})
