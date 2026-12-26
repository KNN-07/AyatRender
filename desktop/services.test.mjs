import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { Server } from 'node:http'
import { WebSocket } from 'ws'
import { origin } from './server.mjs'
import { startService } from './services.mjs'

for (const [kind, port, host] of [['link', 8123, '0.0.0.0'], ['bridge', 8001, '127.0.0.1']]) {
  test(`${kind} accepts desktop and disconnects upgraded clients on stop`, { timeout: 5000 }, async t => {
    // Keep tests off the LAN and away from the user's active services.
    const listen = Server.prototype.listen
    let server
    t.mock.method(Server.prototype, 'listen', function (requestedPort, address) {
      assert.equal(requestedPort, port)
      assert.equal(address, host)
      server = this
      return listen.call(this, 0, '127.0.0.1')
    })
    const stop = await startService(kind)
    t.after(() => { if (server.listening) stop() })
    const ws = new WebSocket(`ws://127.0.0.1:${server.address().port}/studio`, { origin })
    await once(ws, 'open')
    const closed = once(ws, 'close')
    stop()
    await closed
    assert.equal(server.listening, false)
  })
}
