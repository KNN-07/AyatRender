import net from 'node:net'
import { build, parse } from 'plist'

function defaultEndpoint() {
  if (process.platform === 'win32') return { host: '127.0.0.1', port: 27015 }
  // Support libusbmuxd's local socket override only. Never redirect to a TCP host.
  const address = process.env.USBMUXD_SOCKET_ADDRESS
  return { path: address?.startsWith('UNIX:/') ? address.slice(5) : '/var/run/usbmuxd' }
}

const headerSize = 16
const maxPacket = 1024 * 1024
const ayatPort = 8124
const utf8 = new TextDecoder('utf-8', { fatal: true })

function packet(message) {
  const xml = Buffer.from(build({
    ClientVersionString: 'AyatRender', ProgName: 'AyatRender', kLibUSBMuxVersion: 3, ...message,
  }))
  const header = Buffer.alloc(headerSize)
  header.writeUInt32LE(headerSize + xml.length)
  header.writeUInt32LE(1, 4) // protocol version
  header.writeUInt32LE(8, 8) // plist
  header.writeUInt32LE(1, 12) // one request per socket
  return Buffer.concat([header, xml])
}

function payloadSize(header, tag) {
  if (header.length !== headerSize) throw new Error('Truncated usbmuxd packet header.')
  const size = header.readUInt32LE()
  if (size <= headerSize || size > maxPacket || header.readUInt32LE(4) !== 1 ||
    header.readUInt32LE(8) !== 8 || header.readUInt32LE(12) !== tag) {
    throw new Error('Invalid usbmuxd packet header.')
  }
  return size - headerSize
}

function decode(bytes) {
  try {
    const xml = utf8.decode(bytes).trim()
    if (xml.startsWith('<') && xml.endsWith('</plist>')) return parse(xml)
  } catch {
    // Parser diagnostics may include device metadata.
  }
  throw new Error('Invalid usbmuxd property list.')
}

const validID = id => Number.isInteger(id) && id > 0 && id <= 0xffffffff
const ignoreLateError = () => {}

function addUSB(ids, device) {
  const props = device?.Properties
  const id = device?.DeviceID ?? props?.DeviceID
  if (props?.ConnectionType === 'USB' && validID(id) &&
    (props.DeviceID === undefined || props.DeviceID === id)) ids.add(id)
}

function checkResult(reply) {
  if (reply?.MessageType !== 'Result' || !Number.isInteger(reply.Number)) {
    throw new Error('Invalid usbmuxd result.')
  }
  if (reply.Number === 2) throw new Error('USB device disconnected.')
  if (reply.Number === 3) throw new Error('AyatLink connection refused.')
  if (reply.Number !== 0) throw new Error(`usbmuxd request failed (${reply.Number}).`)
}

function request(endpoint, message, signal) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted()
    const bytes = packet(message)
    const socket = net.createConnection(endpoint)
    const deadline = setTimeout(() => fail(new Error('usbmuxd request timed out.')), 1500)
    const ids = new Set()
    let remaining = 0
    let listening = false
    let quiet

    function cleanup() {
      clearTimeout(deadline)
      clearTimeout(quiet)
      signal?.removeEventListener('abort', abort)
      socket.off('readable', read)
      socket.off('end', closed)
      socket.off('close', closed)
      socket.off('error', fail)
      // Cover late write errors and the gap before the caller installs its handlers.
      socket.on('error', ignoreLateError)
    }

    function fail(error) {
      cleanup()
      socket.destroy()
      reject(error)
    }
    function abort() { fail(signal.reason) }
    function closed() { fail(new Error('usbmuxd closed the connection before replying.')) }
    function finish(value) {
      cleanup()
      if (value !== socket) socket.destroy()
      resolve(value)
    }

    // Read exactly one frame at a time. A successful Connect may already have
    // application bytes queued behind the plist in this same socket buffer.
    function readPacket() {
      if (!remaining) {
        const header = socket.read(headerSize)
        if (!header) return
        remaining = payloadSize(header, listening ? 0 : 1)
      }
      const body = socket.read(remaining)
      if (!body) return
      if (body.length !== remaining) throw new Error('Truncated usbmuxd packet.')
      remaining = 0
      return decode(body)
    }

    function read() {
      try {
        clearTimeout(quiet)
        while (true) {
          const reply = readPacket()
          if (reply === undefined) break
          if (message.MessageType === 'ListDevices') {
            if (reply?.MessageType === 'Result' && reply.Number === 1) return finish(null)
            if (!Array.isArray(reply?.DeviceList)) throw new Error('Invalid usbmuxd device list.')
            for (const device of reply.DeviceList) addUSB(ids, device)
            return finish([...ids])
          }
          if (!listening) {
            checkResult(reply)
            if (message.MessageType === 'Connect') return finish(socket)
            listening = true
          } else if (reply?.MessageType === 'Attached') addUSB(ids, reply)
          else if (reply?.MessageType === 'Detached') ids.delete(reply.DeviceID)
          else if (reply?.MessageType !== 'Paired') throw new Error('Invalid usbmuxd event.')
        }
        // Listen has no end-of-list marker. Allow 100 ms of silence between
        // complete notifications, as in libusbmuxd's initial enumeration.
        if (listening && !remaining && !socket.readableLength) {
          quiet = setTimeout(() => finish([...ids]), 100)
        }
      } catch (error) {
        fail(error)
      }
    }

    socket.pause()
    socket.on('error', fail)
    socket.on('close', closed)
    socket.on('end', closed)
    socket.on('readable', read)
    signal?.addEventListener('abort', abort, { once: true })
    socket.write(bytes)
  })
}

// The endpoint and the device IDs returned by list() stay in the main process.
export function createMux(endpoint = defaultEndpoint()) {
  return {
    async list(signal) {
      try {
        const ids = await request(endpoint, { MessageType: 'ListDevices' }, signal)
        return ids ?? await request(endpoint, { MessageType: 'Listen' }, signal)
      } catch (cause) {
        signal?.throwIfAborted()
        throw Object.assign(new Error('usbmuxd unavailable.', { cause }), { code: 'MUX_UNAVAILABLE' })
      }
    },
    async connect(deviceID, signal) {
      if (!validID(deviceID)) throw new Error('Invalid USB device ID.')
      return request(endpoint, {
        MessageType: 'Connect', DeviceID: deviceID,
        PortNumber: ((ayatPort & 0xff) << 8) | (ayatPort >>> 8), // htons(8124)
      }, signal)
    },
  }
}
