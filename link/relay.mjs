import { randomInt } from 'node:crypto'
import { createSocket } from 'node:dgram'
import { createServer } from 'node:http'
import { WebSocket, WebSocketServer } from 'ws'
import { watchUsb } from './usb.mjs'
import { frame, vmcBundle } from './protocol.mjs'
import { createTrackers, lanHosts, privateAddress } from './trackers.mjs'

const origins = new Set(['localhost', '127.0.0.1'].flatMap(host =>
  [4173, 4187, 4188].map(port => `http://${host}:${port}`)))
const local = address => address === '127.0.0.1' || privateAddress(address)

export function allowed(path, { origin, host }, { remoteAddress, localAddress, localPort }) {
  if (path === '/studio') {
    return remoteAddress === '127.0.0.1' && localAddress === '127.0.0.1' &&
      origins.has(origin) && (host === `127.0.0.1:${localPort}` || host === `localhost:${localPort}`)
  }
  return path === '/phone' && origin === undefined && local(remoteAddress) && local(localAddress)
}

function send(ws, data) {
  if (ws.readyState !== WebSocket.OPEN) return
  if (ws.bufferedAmount > 128 * 1024) return ws.terminate()
  ws.send(JSON.stringify(data))
}

function throttle(limit) {
  let start = Date.now()
  let count = 0
  return () => {
    if (Date.now() - start >= 1000) {
      start = Date.now()
      count = 0
    }
    return ++count > limit
  }
}

export function createLink({usbOnly=false,watch=watchUsb}={}) {
  const server = createServer((_req, res) => res.writeHead(404).end())
  server.on('connection', socket => {
    if (!local(socket.localAddress) || !local(socket.remoteAddress)) socket.destroy()
  })
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 16384 })
  const studios = new Map()
  const subscribe = createTrackers()
  const code = String(randomInt(1000000)).padStart(6, '0')
  let hosts = usbOnly ? [] : lanHosts()
  let phone
  let failures = []
  let vmc

  const status = () => usbOnly ? {type:'status',hosts:[],code:'',phone:false,usbOnly:true}
    : { type: 'status', hosts, code, phone: !!phone }

  // Only loopback Studio clients that explicitly subscribe receive USB frames.
  const cableClients = new Set()
  let stopUsb, usbState
  function cable(ws,wanted) {
    if(!wanted){
      cableClients.delete(ws)
      if(!cableClients.size){
        stopUsb?.()
        stopUsb=usbState=undefined
      }
      return
    }
    cableClients.add(ws)
    if(usbState)send(ws,usbState)
    stopUsb??=watch(message=>{
      if(message.type==='usb')usbState=message
      for(const client of cableClients)send(client,message)
    })
  }
  function notify() {
    for (const ws of studios.keys()) send(ws, status())
  }

  function connectPhone(ws, address, report) {
    const timeout = setTimeout(() => ws.terminate(), 5000)
    ws.on('close', () => {
      clearTimeout(timeout)
      if (phone === ws) {
        phone = undefined
        notify()
      }
    })
    return data => {
      if (phone !== ws) {
        const now = Date.now()
        failures = failures.filter(f => now - f.time < 60000)
        if (failures.length >= 20 || failures.filter(f => f.address === address).length >= 5) {
          report('Too many attempts. Wait a minute before pairing.')
        } else if (data?.pair !== code) {
          failures.push({ time: now, address })
          report('Invalid pairing code.')
        } else if (phone) {
          report('Another phone is already paired.')
        } else {
          clearTimeout(timeout)
          phone = ws
          send(ws, { paired: true })
          notify()
          return
        }
        return ws.close(1008)
      }
      const result = frame(data)
      if (!result) return report('Invalid tracking frame.')
      for (const [studio, source] of studios) {
        if (source === 'phone') send(studio, result)
      }
    }
  }

  function connectStudio(ws, report) {
    let unsubscribe
    const tooManyChanges = throttle(8)
    studios.set(ws, 'phone')
    send(ws, status())
    ws.on('close', () => {
      unsubscribe?.()
      studios.delete(ws)
      cable(ws,false)
    })
    return data => {
      if (data?.type === 'source') {
        if (tooManyChanges()) return report('Too many source changes.')
        unsubscribe?.()
        unsubscribe = undefined
        cable(ws,data.source==='phone' && data.usb===true)
        if(usbOnly && data.source!=='phone'){
          studios.set(ws,null)
          return report('The USB-only relay supports AyatLink. For other phone apps use npm run link.')
        }
        studios.set(ws, data.source==='phone' && data.wifi===false ? null : data.source)
        if (data.source !== 'phone') {
          unsubscribe = subscribe(data.source, data.host, result => send(ws, result), report)
        }
      } else if (data?.type === 'vmc') {
        if (data.port !== 39539 || data.host !== undefined) return report('VMC only supports 127.0.0.1:39539.')
        const packet = vmcBundle(data.values)
        if (!packet) return report('Invalid VMC blendshape values.')
        if (!vmc) {
          vmc = createSocket('udp4')
          vmc.on('error', error => {
            for (const studio of studios.keys()) {
              send(studio, { type: 'error', message: `VMC socket failed (${error.code}).` })
            }
          })
          vmc.bind(0, '127.0.0.1')
        }
        vmc.send(packet, 39539, '127.0.0.1', error => {
          if (error) report(`VMC send failed (${error.code}).`)
        })
      } else report('Unknown Studio command.')
    }
  }

  server.on('upgrade', (req, socket, head) => {
    if ((usbOnly && req.url!=='/studio') || !allowed(req.url, req.headers, socket) || sockets.clients.size >= 32) {
      return socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
    }
    sockets.handleUpgrade(req, socket, head, ws => {
      const report = message => send(ws, { type: 'error', message })
      const studio = req.url === '/studio'
      const handle = studio ? connectStudio(ws, report) : connectPhone(ws, socket.remoteAddress, report)
      const limited = throttle(studio ? 240 : 120)
      ws.alive = true
      ws.on('pong', () => { ws.alive = true })
      ws.on('error', () => ws.terminate())
      ws.on('message', (bytes, binary) => {
        if (ws.readyState !== WebSocket.OPEN) return
        if (limited()) return ws.close(1008, 'Message rate exceeded')
        if (binary) return ws.close(1003, 'Text only')
        let data
        try { data = JSON.parse(bytes.toString()) } catch {
          report('Invalid JSON.')
          return ws.close(1007)
        }
        handle(data)
      })
    })
  })

  const heartbeat = setInterval(() => {
    for (const ws of sockets.clients) {
      if (!ws.alive) ws.terminate()
      else {
        ws.alive = false
        ws.ping()
      }
    }
    if(usbOnly)return
    const next = lanHosts()
    if (next.join() !== hosts.join()) {
      hosts = next
      notify()
    }
  }, 10000)
  heartbeat.unref()

  function close() {
    clearInterval(heartbeat)
    stopUsb?.()
    stopUsb=undefined
    for (const ws of sockets.clients) ws.terminate()
    sockets.close()
    vmc?.close()
    server.close()
  }
  return { server, status, close }
}
