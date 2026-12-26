import { createServer } from 'node:http'
import { createReadStream } from 'node:fs'
import { realpath, stat } from 'node:fs/promises'
import { extname, join, sep } from 'node:path'
import { once } from 'node:events'

const host = '127.0.0.1'
const port = 4188
export const origin = `http://${host}:${port}`
const types = new Map(Object.entries({
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript',
  '.wasm': 'application/wasm', '.json': 'application/json', '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.txt': 'text/plain; charset=utf-8',
}))

// Face Lab allows a user-configured local VTube Studio WebSocket port.
const policy = [
  "default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'", "worker-src 'self'",
  "connect-src 'self' ws://127.0.0.1:* blob:", "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:", "media-src 'self' blob:", "font-src 'self'",
  "base-uri 'none'", "frame-ancestors 'none'", "form-action 'none'",
].join('; ')

async function resolveFile(root, path) {
  const decoded = decodeURIComponent(path.split('?')[0])
  if (!decoded.startsWith('/') || /[\\:\0]/.test(decoded)) return
  const parts = decoded === '/' ? ['index.html'] : decoded.slice(1).split('/')
  if (parts.some(part => !part || part.startsWith('.'))) return
  const file = await realpath(join(root, ...parts))
  if (!file.startsWith(root + sep)) return
  const info = await stat(file)
  if (info.isFile()) return { file, size: info.size }
}

export async function serveStudio(directory, listenPort = port) {
  const root = await realpath(directory)
  if (!await resolveFile(root, '/')) throw Error('Missing dist/index.html')
  const server = createServer(async (req, res) => {
    if (req.headers.host !== `${host}:${req.socket.localPort}`) return res.writeHead(403).end()
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return res.writeHead(405, { Allow: 'GET, HEAD' }).end()
    }
    const asset = await resolveFile(root, req.url).catch(() => undefined)
    if (!asset) return res.writeHead(404).end()
    res.writeHead(200, {
      'Content-Type': types.get(extname(asset.file)) ?? 'application/octet-stream',
      'Content-Length': asset.size,
      'Content-Security-Policy': policy,
      'Cross-Origin-Resource-Policy': 'same-origin',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    })
    if (req.method === 'HEAD') return res.end()
    const stream = createReadStream(asset.file)
    res.on('close', () => stream.destroy())
    stream.on('error', () => res.destroy()).pipe(res)
  })
  server.listen(listenPort, host)
  await once(server, 'listening')
  return server
}
