// Exercise the packaged path from the system USB socket to the tracking display.
// The fake daemon must own its endpoint before we start the client.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build, parse } from 'plist'
import { _electron } from 'playwright'
import executablePath from 'electron'
import { WebSocket } from 'ws'
import { createLink } from '../link/relay.mjs'

const windows = process.platform === 'win32'
const profile = await mkdtemp(join(tmpdir(), 'ayat-usb-'))
const path = join(profile, 'usbmuxd')
const dir = join(import.meta.dirname, 'test-results')
await mkdir(dir, { recursive: true })
const pose = { face: true, rotation: [12, 0, 0], position: [0, 0, 0], blendShapes: { jawOpen: 0.56 } }
const hello = '{"hello":"AyatLink","version":1}\n'
let attached = false,
  starts = 0
const sockets = new Set(),
  streams = new Set()
function packet(data) {
  const message = Buffer.from(build(data))
  const header = Buffer.alloc(16)
  ;[16 + message.length, 1, 8, 1].forEach((v, i) => header.writeUInt32LE(v, i * 4))
  return Buffer.concat([header, message])
}
const mux = createServer((socket) => {
  sockets.add(socket)
  socket.on('error', () => {})
  socket.on('close', () => {
    sockets.delete(socket)
    streams.delete(socket)
  })
  let connected = false
  let pending = Buffer.alloc(0)
  socket.on('data', (bytes) => {
    pending = Buffer.concat([pending, bytes])
    if (!connected) {
      if (pending.length < 16 || pending.length < pending.readUInt32LE()) return
      const command = parse(pending.subarray(16).toString())
      pending = Buffer.alloc(0)
      if (command.MessageType === 'ListDevices') {
        const entries = [{ DeviceID: 10, Properties: { ConnectionType: 'Network' } }]
        if (attached) entries.push({ DeviceID: 24, Properties: { ConnectionType: 'USB' } })
        socket.end(packet({ DeviceList: entries }))
      } else {
        assert.equal(command.MessageType, 'Connect')
        assert.equal(command.DeviceID, 24)
        assert.equal(command.PortNumber, (8124 & 255) * 256 + (8124 >>> 8))
        connected = true
        socket.write(Buffer.concat([packet({ MessageType: 'Result', Number: 0 }), Buffer.from(hello)]))
      }
      return
    }
    while (pending.includes(10)) {
      const end = pending.indexOf(10)
      const data = JSON.parse(pending.subarray(0, end))
      pending = pending.subarray(end + 1)
      if (data.ping) {
        socket.write('{"pong":true}\n')
        continue
      }
      assert.deepEqual(data, { start: 'AyatRender', version: 1 })
      starts++
      streams.add(socket)
      socket.write('{"paired":true}\n')
    }
  })
})
let app, wifi, interval
const relay = createLink({
  watch: () => {
    throw Error('Desktop should use direct USB')
  },
})
try {
  // On Windows the device service has a fixed loopback port. If Apple Devices
  // already owns it, abort before launching or communicating with that service.
  if (windows) mux.listen(27015, '127.0.0.1')
  else mux.listen(path)
  await once(mux, 'listening')
  relay.server.listen(8123, '127.0.0.1')
  await once(relay.server, 'listening')
  const errors = []
  app = await _electron.launch({
    executablePath: process.env.AYAT_BINARY || executablePath,
    chromiumSandbox: true,
    args: [
      ...(process.env.AYAT_BINARY ? [] : [import.meta.dirname]),
      '--user-data-dir=' + profile,
      '--enable-unsafe-swiftshader',
    ],
    env: windows ? process.env : { ...process.env, USBMUXD_SOCKET_ADDRESS: 'UNIX:' + path },
    timeout: 20000,
  })
  const page = await app.firstWindow()
  page.setDefaultTimeout(15000)
  page.on('pageerror', (e) => errors.push(e.message))
  await page.waitForSelector('.record:enabled')
  const show = async () => {
    await page.getByRole('button', { name: 'iPhone tracking in Face Lab' }).click()
    await page.locator('#fl-tab-connect').click()
  }
  const mode = (name) => page.locator('.fl-modes label').filter({ hasText: name })
  const active = async (path) => {
    await page.locator('.fl-routes [data-active=true]').getByText(path, { exact: true }).waitFor()
    await page.locator('.fl-good').waitFor()
  }
  interval = setInterval(() => {
    for (const sock of streams) sock.write(JSON.stringify(pose) + '\n')
    if (wifi?.readyState === 1) wifi.send(JSON.stringify({ ...pose, rotation: [-9, 0, 0] }))
  }, 45)
  await show()
  assert.ok(await mode('Auto').locator('input').isChecked())
  assert.equal(starts, 0)
  attached = true
  await active('USB')
  await page.mouse.move(0, 0)
  await page.waitForTimeout(1000)
  await page.screenshot({ path: join(dir, 'usb.png') })
  console.log('Automatic USB acquisition passed without a network link, address or code')
  const details = page.locator('.fl-fallback')
  if (!(await details.evaluate((node) => node.open))) await details.locator('summary').click()
  await details.locator('.fl-switch').click()
  await page.locator('.fl-pair').waitFor()
  wifi = new WebSocket('ws://127.0.0.1:8123/phone')
  await once(wifi, 'open')
  wifi.send(JSON.stringify({ pair: relay.status().code }))
  assert.equal(JSON.parse((await once(wifi, 'message'))[0]).paired, true)
  await active('USB')
  attached = false
  for (const socket of streams) socket.destroy()
  await active('Wi-Fi')
  attached = true
  await active('USB')
  await mode('Wi-Fi only').click()
  await active('Wi-Fi')
  await mode('USB only').click()
  await active('USB')
  assert.ok(starts >= 3)
  console.log('Unplug, automatic Wi-Fi fallback, USB recovery and both overrides passed')
  await page.reload()
  await page.waitForSelector('.record:enabled')
  await show()
  assert.ok(await mode('USB only').locator('input').isChecked())
  await active('USB')
  assert.deepEqual(errors, [])
  console.log('Preference persistence passed')
} catch (error) {
  if (app) {
    const page = await app.firstWindow()
    await page.screenshot({ path: join(dir, 'usb-failure.png') }).catch(() => {})
    console.error((await page.locator('body').innerText()).slice(-1550))
  }
  throw error
} finally {
  clearInterval(interval)
  if (app) await app.close()
  wifi?.terminate()
  relay.close()
  for (const socket of sockets) socket.destroy()
  if (mux.listening) mux.close()
  await rm(profile, { recursive: true, force: true })
}
