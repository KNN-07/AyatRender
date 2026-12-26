// A single cable reader can serve several local clients. Discovery never opens
// a host listening port. Device identifiers stay inside the USB service.
import { setTimeout as delay } from 'node:timers/promises'
import { performance } from 'node:perf_hooks'
import { createMux } from './usbmux.mjs'
import { frame } from './protocol.mjs'

const MAX_LINE = 16384
const defaults = { retry: 900, handshake: 2200, heartbeat: 1000, silence: 4500 }

function stream(socket, signal, publish, times) {
  return new Promise((resolve) => {
    let stage = 'hello',
      pending = Buffer.alloc(0)
    let start = performance.now(),
      count = 0,
      lastFrame = start
    let interval
    const close = () => socket.destroy()
    const timeout = setTimeout(close, times.handshake)
    const write = (object) => socket.write(JSON.stringify(object) + '\n')
    function line(data) {
      if (!data || typeof data !== 'object') return close()
      if (stage === 'hello') {
        // Send nothing to an unrelated app listening on the same device port.
        if (data.hello !== 'AyatLink' || data.version !== 1) return close()
        stage = 'pair'
        write({ start: 'AyatRender', version: 1 })
        return
      }
      if (stage === 'pair') {
        if (data.paired !== true) return close()
        stage = 'frames'
        lastFrame = performance.now()
        clearTimeout(timeout)
        interval = setInterval(() => {
          if (performance.now() - lastFrame > times.silence) return close()
          write({ ping: true })
        }, times.heartbeat)
        return
      }
      if (data.pong === true) return
      const sample = frame(data)
      if (!sample) return close()
      lastFrame = performance.now()
      publish(sample)
    }
    socket.once('close', () => {
      clearTimeout(timeout)
      clearInterval(interval)
      signal.removeEventListener('abort', close)
      resolve()
    })
    socket.on('error', close)
    socket.on('end', close)
    socket.on('data', (chunk) => {
      if (signal.aborted || socket.destroyed) return
      const bytes = pending.length ? Buffer.concat([pending, chunk]) : chunk
      let offset = 0
      while (offset < bytes.length) {
        const newline = bytes.indexOf(10, offset)
        if (newline === -1) break
        const now = performance.now()
        if (now - start >= 1000) {
          start = now
          count = 0
        }
        if (++count > 180 || newline - offset > MAX_LINE) return close()
        let data
        try {
          data = JSON.parse(bytes.toString('utf8', offset, newline))
        } catch {
          return close()
        }
        line(data)
        if (socket.destroyed || signal.aborted) return
        offset = newline + 1
      }
      if (bytes.length - offset > MAX_LINE) return close()
      pending = bytes.subarray(offset)
    })
    signal.addEventListener('abort', close, { once: true })
    if (signal.aborted) close()
    else socket.resume()
  })
}

// The connection is considered usable only after a complete, validated frame.
// This prevents an unstarted app, sync-only device or dead cable from overriding Wi-Fi.
export function watchUsb(emit, mux = createMux(), options = {}) {
  const times = { ...defaults, ...options }
  const controller = new AbortController()
  const { signal } = controller
  let last
  function status(value) {
    if (last === value || signal.aborted) return
    last = value
    emit({ type: 'usb', status: value })
  }
  async function scan() {
    status('searching')
    while (!signal.aborted) {
      try {
        const devices = await mux.list(signal)
        if (signal.aborted) return
        status(devices.length ? 'waiting' : 'searching')
        for (const id of devices) {
          let socket
          try {
            socket = await mux.connect(id, signal)
          } catch {
            if (signal.aborted) return
            continue
          }
          if (signal.aborted) {
            socket.destroy()
            return
          }
          await stream(
            socket,
            signal,
            (sample) => {
              status('connected')
              if (!signal.aborted) emit({ ...sample, transport: 'usb' })
            },
            times,
          )
          if (signal.aborted) return
          if (last === 'connected') {
            status('searching')
            break
          }
        }
      } catch (err) {
        if (signal.aborted) return
        status('unavailable')
      }
      await delay(times.retry, undefined, { signal }).catch(() => {})
    }
  }
  void scan()
  return () => controller.abort()
}
