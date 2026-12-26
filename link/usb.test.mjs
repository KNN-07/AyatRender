import test from 'node:test'
import assert from 'node:assert/strict'
import { once, on } from 'node:events'
import { createServer, createConnection } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import { WebSocket } from 'ws'
import { watchUsb } from './usb.mjs'
import { createLink } from './relay.mjs'

const options = { timeout: 5000 }
const hello = '{"hello":"AyatLink","version":1}\n'
const ack = '{"paired":true}\n'
const pose = { face: true, rotation: [-14, 1, 2], position: [0.01, 0, 0], blendShapes: { jawOpen: 0.4 } }
const line = JSON.stringify(pose) + '\n'
const expected = { type: 'frame', ...pose, transport: 'usb' }

async function until(fn) {
  for (let i = 0; i < 300; i++) {
    if (fn()) return
    await delay(5)
  }
  assert.fail('Timed out waiting for USB transition')
}

async function setup(t, connect, extra = {}) {
  const sockets = new Set(),
    states = [],
    samples = []
  const server = createServer((sock) => {
    sockets.add(sock)
    sock.on('error', () => {})
    sock.once('close', () => sockets.delete(sock))
    connect(sock)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const mux = {
    list: async () => [8],
    async connect() {
      const socket = createConnection({ port: server.address().port, host: '127.0.0.1' })
      socket.pause()
      await once(socket, 'connect')
      return socket
    },
  }
  const stop = watchUsb(
    (event) => {
      if (event.type === 'usb') states.push(event.status)
      else samples.push(event)
    },
    mux,
    { retry: 20, handshake: 150, heartbeat: 20, silence: 250, ...extra },
  )
  t.after(() => {
    stop()
    for (const s of sockets) s.destroy()
    server.close()
  })
  return { samples, states, stop, mux, sockets }
}

test(
  'a cable handshake is required, split and combined frames survive, and cable replug reconnects',
  options,
  async (t) => {
    let count = 0,
      pings = 0,
      phone
    const { samples, states, stop, sockets } = await setup(t, (s) => {
      phone = s
      count++
      s.write(hello.slice(0, 4))
      setImmediate(() => s.write(hello.slice(4)))
      s.on('data', (data) => {
        for (const command of data.toString().trim().split('\n')) {
          if (JSON.parse(command).ping) {
            pings++
            s.write('{"pong":true}\n')
            continue
          }
          assert.deepEqual(JSON.parse(command), { start: 'AyatRender', version: 1 })
          s.write(ack + line.slice(0, 10))
          s.write(line.slice(10) + '{"face":false}\n')
        }
      })
    })
    await until(() => samples.length === 2 && pings > 0)
    assert.deepEqual(samples[0], expected)
    assert.equal(samples[1].face, false)
    assert.deepEqual(states, ['searching', 'waiting', 'connected'])
    phone.destroy()
    await until(() => samples.length === 4)
    assert.equal(count, 2)
    assert.deepEqual(states.slice(-3), ['searching', 'waiting', 'connected'])
    stop()
    await until(() => sockets.size === 0)
    await delay(60)
    assert.equal(count, 2)
  },
)

test(
  'ignore unrelated services, oversized messages and stalled apps, then find an active phone',
  options,
  async (t) => {
    let attempt = 0,
      unexpected = false
    const { states, samples } = await setup(t, (s) => {
      attempt++
      if (attempt <= 2) {
        s.on('data', () => {
          unexpected = true
        })
        return s.write(attempt === 1 ? '{"hello":"other","version":1}\n' : 'x'.repeat(16385))
      }
      if (attempt === 3) return
      s.write(hello)
      s.once('data', () => s.write(ack + line))
    })
    await until(() => samples.length)
    assert.equal(unexpected, false)
    assert.equal(attempt, 4)
    assert.equal(states.at(-1), 'connected')
    assert.deepEqual(samples, [expected])
  },
)

test(
  'unavailable driver recovers, valid pongs without frames cannot keep a stale USB feed active',
  options,
  async (t) => {
    let requests = 0
    const { states, mux, samples } = await setup(
      t,
      (s) => {
        s.write(hello)
        s.on('data', (data) => s.write(data.toString().includes('start') ? ack + line : '{"pong":true}\n'))
      },
      { silence: 70 },
    )
    mux.list = async () => {
      requests++
      if (requests === 1) throw Error('offline')
      return requests === 2 ? [] : [8]
    }
    await until(() => samples.length >= 2 && states.includes('unavailable'))
    assert.ok(states.filter((s) => s === 'connected').length >= 2)
  },
)

test(
  'USB-only relay accepts only opted-in studio clients and releases the last subscription',
  options,
  async (t) => {
    let publish,
      stops = 0,
      starts = 0
    const link = createLink({
      usbOnly: true,
      watch: (fn) => {
        starts++
        publish = fn
        fn({ type: 'usb', status: 'searching' })
        return () => stops++
      },
    })
    link.server.listen(0, '127.0.0.1')
    await once(link.server, 'listening')
    t.after(() => link.close())
    const url = 'ws://127.0.0.1:' + link.server.address().port
    await assert.rejects(once(new WebSocket(url + '/phone'), 'open'), /403/)
    const studio = new WebSocket(url + '/studio', { origin: 'http://127.0.0.1:4187' })
    const messages = on(studio, 'message')
    const read = async () => JSON.parse((await messages.next()).value[0])
    assert.deepEqual(await read(), { type: 'status', hosts: [], code: '', phone: false, usbOnly: true })
    assert.equal(starts, 0)
    studio.send(JSON.stringify({ type: 'source', source: 'phone', usb: true, wifi: false }))
    assert.equal((await read()).status, 'searching')
    publish(expected)
    assert.deepEqual(await read(), expected)
    studio.send(JSON.stringify({ type: 'source', source: 'phone', usb: false }))
    await until(() => stops === 1)
    studio.send(JSON.stringify({ type: 'source', source: 'phone', usb: true }))
    await read()
    studio.close()
    await until(() => stops === 2)
    assert.equal(starts, 2)
  },
)
