import { createSocket } from 'node:dgram'
import { isIPv4 } from 'node:net'
import { networkInterfaces } from 'node:os'
import { trackerFrame } from './protocol.mjs'

export function privateAddress(host) {
  if (typeof host !== 'string' || !isIPv4(host)) return false
  const [a, b] = host.split('.').map(Number)
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
}

export function lanHosts() {
  const addresses = Object.values(networkInterfaces()).flat().map(net => net.address)
  return [...new Set(addresses.filter(privateAddress))]
}

export const trackers = {
  ifacial: {
    port: 49983, request: 'iFacialMocap_sahuasouryya9218sauhuiayeta91555dy3719',
  },
  facemotion: { port: 49993, request: 'FACEMOTION3D_OtherStreaming' },
  meow: { port: 12345 },
  vts: {
    port: 11125, remote: 21412,
    request: JSON.stringify({
      messageType: 'iOSTrackingDataRequest', time: 5, sentBy: 'AyatRender', ports: [11125],
    }),
  },
}

// A fixed receive port belongs to a single tracker. Studios on the same
// computer can share the feed without launching competing request timers.
export function createTrackers() {
  const streams = new Map()
  return function subscribe(source, host, publish, report) {
    if (typeof source !== 'string' || !Object.hasOwn(trackers, source) ||
        !privateAddress(host) || /\.(0|255)$/.test(host)) {
      report('Choose a tracker and enter its private IPv4 address.')
      return
    }
    const { port, remote = port, request } = trackers[source]
    let stream = streams.get(source)
    if (stream && stream.host !== host) {
      report('Another Studio window is using this tracker with a different address.')
      return
    }
    if (!stream) {
      const socket = createSocket('udp4')
      const clients = new Map()
      let timer
      let lastFrame = 0
      let closed = false

      function stop() {
        if (closed) return
        closed = true
        clearInterval(timer)
        streams.delete(source)
        socket.close()
      }
      function fail(error) {
        if (closed) return
        stop()
        for (const onError of clients.values()) onError(`Tracker UDP ${port} failed (${error.code}).`)
      }
      function requestData() {
        if (!closed && request && (source === 'vts' || Date.now() - lastFrame >= 2000)) {
          socket.send(request, remote, host, error => { if (error) fail(error) })
        }
      }

      socket.on('error', fail)
      socket.on('message', (buffer, peer) => {
        if (closed || peer.address !== host) return
        const data = trackerFrame(source, buffer)
        if (!data) return
        lastFrame = Date.now()
        for (const send of clients.keys()) send(data)
      })
      stream = { host, clients, stop }
      streams.set(source, stream)
      socket.bind(port, '0.0.0.0', () => {
        if (closed || !request) return
        timer = setInterval(requestData, 2000)
        requestData()
      })
    }
    stream.clients.set(publish, report)
    return () => {
      stream.clients.delete(publish)
      if (!stream.clients.size) stream.stop()
    }
  }
}
