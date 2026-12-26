import { strict as assert } from 'node:assert'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import test from 'node:test'
import { createOutputs } from './outputs.mjs'

function fixture(t, timeout = 2000) {
  const statuses = [],
    requests = [],
    children = []
  function launch(binary, args, options) {
    assert.match(binary, /ayat-output(\.exe)?$/)
    assert.equal(options.shell, false)
    const process = new EventEmitter()
    const stdin = new PassThrough(),
      stdout = new PassThrough(),
      stderr = new PassThrough()
    const frames = []
    stdin.on('data', (chunk) => frames.push(chunk))
    const child = Object.assign(process, {
      args,
      stdin,
      stdout,
      stderr,
      frames,
      kill: () => process.emit('close', 1),
    })
    children.push(child)
    return child
  }
  const outputs = createOutputs({
    launch,
    timeout,
    report: (kind, state) => statuses.push({ kind, ...state }),
    pull: (ticket, w, h) => requests.push({ ticket, w, h }),
  })
  t.after(outputs.shutdown)
  return { outputs, statuses, children, requests }
}

test('bad dimensions, unsafe camera targets and invalid stream names do not start helpers', (t) => {
  const { outputs, statuses, children } = fixture(t)
  for (const [kind, name, w, h, fps] of [
    ['ndi', '', 1280, 720, 30],
    ['ndi', 'x\n', 1280, 720, 30],
    ['ndi', 'test', 1025, 720, 30],
    ['ndi', 'test', 1280, 8000, 30],
    ['camera', '/tmp/out', 1280, 720, 30],
    ['camera', 'auto', 1280, 720, 120],
  ]) {
    outputs.start(kind, name, w, h, fps)
    assert.equal(statuses.at(-1).status, 'error')
  }
  outputs.start('other', 'unused', 1280, 720, 30)
  assert.equal(children.length, 0)
})

test('one stage read feeds independent consumers, with no queued video backlog', (t) => {
  const { outputs, statuses, children, requests } = fixture(t)
  const frame = new Uint8ClampedArray(320 * 256 * 4).fill(45)
  outputs.start('ndi', 'Stage', 320, 256, 30)
  outputs.start('camera', 'auto', 320, 256, 30)
  const [a, b] = children
  assert.deepEqual(a.args, ['ndi', '320', '256', '30', 'Stage'])
  a.stdout.write('AYAT/1 RE')
  assert.equal(requests.length, 0)
  a.stdout.write('ADY\n')
  b.stdout.write('AYAT/1 READY\n')
  assert.equal(requests.length, 1)
  const { ticket } = requests[0]
  outputs.frame(ticket + 2, frame)
  assert.equal(a.frames.length, 0)
  outputs.frame(ticket, frame)
  outputs.frame(ticket, frame)
  for (const c of children) assert.equal(c.frames.length, 1)
  assert.equal(statuses.at(-1).status, 'starting')
  b.stdout.write('AYAT/1 SENT\n')
  assert.equal(statuses.at(-1).status, 'live')
  assert.equal(requests.length, 2)
  outputs.frame(requests.at(-1).ticket, frame)
  assert.equal(a.frames.length, 1)
  assert.equal(b.frames.length, 2)
  a.stderr.write('receiver lost')
  a.emit('close', 1)
  assert.equal(statuses.at(-1).error, 'receiver lost')
  outputs.stop('camera')
  assert.ok(b.stdin.writableEnded)
  b.emit('close', 0)
  assert.equal(statuses.at(-1).status, 'off')
})

test('closing a session invalidates frame tickets and late replies', (t) => {
  const { outputs, statuses, children, requests } = fixture(t)
  outputs.start('camera', 'auto', 320, 256, 30)
  const a = children[0]
  a.stdout.write('AYAT/1 READY\n')
  outputs.shutdown()
  outputs.start('camera', 'auto', 320, 256, 30)
  const b = children[1]
  b.stdout.write('AYAT/1 READY\n')
  assert.equal(requests.length, 2)
  outputs.frame(requests[0].ticket, new Uint8ClampedArray(320 * 256 * 4))
  assert.equal(b.frames.length, 0)
  outputs.frame(requests[1].ticket, new Uint8ClampedArray(2))
  assert.ok(b.stdin.writableEnded)
  b.emit('close', 0)
  assert.match(statuses.at(-1).error, /invalid frame/)
})

test('missing helpers and startup cancellation give accurate state', (t) => {
  const { outputs, statuses, children } = fixture(t)
  outputs.start('camera', 'auto', 256, 256, 60)
  children[0].emit('error', { code: 'ENOENT' })
  children[0].emit('close', -1)
  assert.match(statuses.at(-1).error, /build:outputs/)
  outputs.start('camera', 'auto', 256, 256, 60)
  outputs.stop('camera')
  children[1].stdout.write('AYAT/1 READY\n')
  children[1].emit('close', 0)
  assert.deepEqual(
    statuses.slice(-3).map((event) => event.status),
    ['starting', 'stopping', 'off'],
  )
})
