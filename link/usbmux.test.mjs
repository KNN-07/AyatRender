import assert from 'node:assert/strict'
import { getEventListeners, once } from 'node:events'
import net, { createServer } from 'node:net'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { build, parse } from 'plist'
import { createMux } from './usbmux.mjs'

const options = { timeout: 4000 }
const result = Number => ({ MessageType: 'Result', Number })
const attached = (DeviceID, ConnectionType = 'USB') => ({
  MessageType: 'Attached', DeviceID,
  Properties: { DeviceID, ConnectionType, SerialNumber: 'private', DeviceName: 'iPhone' },
})

function frame(value, tag = 1) {
  const body = Buffer.from(typeof value === 'string' ? value : build(value))
  const bytes = Buffer.alloc(16 + body.length)
  bytes.writeUInt32LE(bytes.length)
  bytes.writeUInt32LE(1, 4)
  bytes.writeUInt32LE(8, 8)
  bytes.writeUInt32LE(tag, 12)
  body.copy(bytes, 16)
  return bytes
}

async function stub(t, reply, endpoint = { host: '127.0.0.1', port: 0 }) {
  const clients = new Set()
  const server = createServer(socket => {
    clients.add(socket)
    socket.on('close', () => clients.delete(socket))
    socket.on('error', () => socket.destroy())
    let bytes = Buffer.alloc(0)
    function receive(chunk) {
      bytes = Buffer.concat([bytes, chunk])
      if (bytes.length < 16 || bytes.length < bytes.readUInt32LE()) return
      socket.off('data', receive)
      assert.equal(bytes.readUInt32LE(), bytes.length)
      assert.equal(bytes.readUInt32LE(4), 1)
      assert.equal(bytes.readUInt32LE(8), 8)
      assert.equal(bytes.readUInt32LE(12), 1)
      reply(socket, parse(bytes.toString('utf8', 16)))
    }
    socket.on('data', receive)
  })
  server.listen(endpoint)
  await once(server, 'listening')
  t.after(() => {
    for (const socket of clients) socket.destroy()
    if (server.listening) server.close()
  })
  const address = endpoint.path ? endpoint : { host: endpoint.host, port: server.address().port }
  return { mux: createMux(address), server }
}

test('list returns only unique physical USB IDs, even across split packets', options, async t => {
  const controller = new AbortController()
  let closed
  const { mux } = await stub(t, async (socket, message) => {
    assert.equal(message.MessageType, 'ListDevices')
    closed = once(socket, 'close')
    const bytes = frame({ DeviceList: [
      attached(16, 'Network'), attached(7), attached(7), attached(9, 'WiFi'),
      { DeviceID: 5, Properties: { DeviceName: 'USB' } }, attached(11), attached('12'),
      attached(0), attached(-1), attached(1.5), attached(2 ** 32),
      { ...attached(25), DeviceID: 16 },
    ] })
    socket.write(bytes.subarray(0, 5))
    await delay(5)
    socket.write(bytes.subarray(5, 40))
    await delay(5)
    socket.write(bytes.subarray(40))
  })
  assert.deepEqual(await mux.list(controller.signal), [7, 11])
  assert.deepEqual(getEventListeners(controller.signal, 'abort'), [])
  await closed
})

function saveEnvironment(t) {
  const original = process.env.USBMUXD_SOCKET_ADDRESS
  t.after(() => {
    if (original === undefined) delete process.env.USBMUXD_SOCKET_ADDRESS
    else process.env.USBMUXD_SOCKET_ADDRESS = original
  })
}

test('default endpoint ignores network and relative overrides and stays fixed on Windows', async t => {
  saveEnvironment(t)
  let target
  t.mock.method(net, 'createConnection', endpoint => {
    target = endpoint
    throw new Error('Stopped before opening a socket')
  })
  for (const address of ['', '127.0.0.1:1234', 'UNIX:relative', 'UNIX:/tmp/custom.sock']) {
    process.env.USBMUXD_SOCKET_ADDRESS = address
    await assert.rejects(createMux().list(t.signal), { code: 'MUX_UNAVAILABLE' })
    if (process.platform === 'win32') assert.deepEqual(target, { host: '127.0.0.1', port: 27015 })
    else assert.deepEqual(target, { path: address === 'UNIX:/tmp/custom.sock' ? '/tmp/custom.sock' : '/var/run/usbmuxd' })
  }
})

test('absolute Unix socket override can return an empty list', { ...options, skip: process.platform === 'win32' }, async t => {
  saveEnvironment(t)
  const path = `/tmp/ayat-mux-${process.pid}.sock`
  await stub(t, socket => socket.end(frame({ DeviceList: [] })), { path })
  process.env.USBMUXD_SOCKET_ADDRESS = `UNIX:${path}`
  assert.deepEqual(await createMux().list(t.signal), [])
})

test('unsupported ListDevices uses a fresh Listen socket and handles batched events', options, async t => {
  const commands = []
  const { mux } = await stub(t, (socket, message) => {
    commands.push(message.MessageType)
    if (commands.length === 1) return socket.end(frame(result(1)))
    socket.write(Buffer.concat([
      frame(result(0)), frame(attached(2), 0), frame(attached(3, 'Network'), 0),
      frame({ MessageType: 'Detached', DeviceID: 2 }, 0), frame(attached(8), 0),
      frame({ MessageType: 'Paired', DeviceID: 3 }, 0),
    ]))
  })
  assert.deepEqual(await mux.list(t.signal), [8])
  assert.deepEqual(commands, ['ListDevices', 'Listen'])
})

test('Connect uses network-order 8124 and preserves coalesced bytes on a paused raw socket', options, async t => {
  const controller = new AbortController()
  const hello = Buffer.from('{"hello":"AyatLink","version":1}\n')
  const { mux } = await stub(t, (socket, message) => {
    assert.equal(message.MessageType, 'Connect')
    assert.equal(message.DeviceID, 21)
    assert.equal(message.PortNumber, 0xbc1f)
    socket.write(Buffer.concat([frame(result(0)), hello]))
    socket.once('data', bytes => socket.end(bytes))
  })
  const socket = await mux.connect(21, controller.signal)
  t.after(() => socket.destroy())
  assert.equal(socket.isPaused(), true)
  assert.equal(socket.listenerCount('readable'), 0)
  assert.ok(socket.listenerCount('error'))
  assert.deepEqual(getEventListeners(controller.signal, 'abort'), [])
  controller.abort()
  const first = once(socket, 'data')
  socket.resume()
  assert.deepEqual((await first)[0], hello)
  const echo = once(socket, 'data')
  socket.write('start')
  assert.equal((await echo)[0].toString(), 'start')
})

test('rejects malformed headers, invalid replies, refusal, and truncated packets', options, async t => {
  const header = (offset, value) => {
    const bytes = frame(result(0)).subarray(0, 16)
    bytes.writeUInt32LE(value, offset)
    return bytes
  }
  const replies = [
    [header(0, 16), /header/], [header(0, 0xffffffff), /header/],
    [header(4, 0), /header/], [header(8, 1), /header/], [header(12, 0), /header/],
    [frame('garbage'), /property list/], [frame({ Number: 0 }), /result/],
    [frame(result('0')), /result/], [frame(result(2)), /disconnected/],
    [frame(result(3)), /refused/], [frame(result(0)).subarray(0, 42), /Truncated|closed/],
    [Buffer.alloc(0), /closed/],
  ]
  let next
  const { mux } = await stub(t, socket => socket.end(next))
  for (const [bytes, expected] of replies) {
    next = bytes
    await assert.rejects(mux.connect(7, t.signal), expected)
  }
  for (const id of [0, '7', NaN, -1, 2 ** 32]) {
    await assert.rejects(mux.connect(id, t.signal), /device ID/)
  }
})

test('list reports unavailable service separately from a successful empty list', options, async t => {
  const { mux, server } = await stub(t, socket => socket.end(frame({ DeviceList: 'bad' })))
  await assert.rejects(mux.list(t.signal), { code: 'MUX_UNAVAILABLE' })
  server.close()
  await once(server, 'close')
  await assert.rejects(mux.list(t.signal), { code: 'MUX_UNAVAILABLE' })
})

test('aborting before and during a request closes the socket and preserves the reason', options, async t => {
  const controller = new AbortController()
  let closed
  const { mux } = await stub(t, socket => {
    closed = once(socket, 'close')
    controller.abort()
  })
  await assert.rejects(mux.connect(3, controller.signal), { name: 'AbortError' })
  await closed
  await assert.rejects(mux.list(controller.signal), { name: 'AbortError' })
  assert.deepEqual(getEventListeners(controller.signal, 'abort'), [])
})

test('a stalled response times out and releases the connection', options, async t => {
  let closed
  const { mux } = await stub(t, socket => {
    closed = once(socket, 'close')
    socket.write(frame(result(0)).subarray(0, 7))
  })
  await assert.rejects(mux.connect(4, t.signal), /timed out/)
  await closed
})
