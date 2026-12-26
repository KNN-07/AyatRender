import test from 'node:test'
import assert from 'node:assert/strict'
import { request } from 'node:http'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { serveStudio } from './server.mjs'

async function fixture(t) {
  const temp = await mkdtemp(join(import.meta.dirname, 'dist-test-'))
  t.after(() => rm(temp, { recursive: true, force: true }))
  const root = join(temp, 'dist')
  await mkdir(root)
  await writeFile(join(root, 'index.html'), 'studio')
  await writeFile(join(root, 'file.wasm'), 'wasm')
  const server = await serveStudio(root, 0)
  t.after(() => server.close())
  const { address, port } = server.address()
  assert.equal(address, '127.0.0.1')
  function get(path, options = {}) {
    return new Promise((resolve, reject) => {
      request({ host: address, port, path, ...options }, res => {
        let body = ''
        res.on('data', chunk => { body += chunk })
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }))
      }).on('error', reject).end()
    })
  }
  return { root, temp, port, get }
}

test('loopback only, fixed port with no fallback, GET/HEAD and WASM MIME', async t => {
  const { root, port, get } = await fixture(t)
  await assert.rejects(serveStudio(root, port), { code: 'EADDRINUSE' })
  const index = await get('/?v=2')
  assert.equal(index.status, 200)
  assert.equal(index.body, 'studio')
  assert.match(index.headers['content-security-policy'], /frame-ancestors 'none'/)
  const wasm = await get('/file.wasm', { method: 'HEAD' })
  assert.equal(wasm.body, '')
  assert.equal(wasm.headers['content-type'], 'application/wasm')
  assert.equal(wasm.headers['content-length'], '4')
  assert.equal((await get('/', { method: 'POST' })).status, 405)
  assert.equal((await get('/', { headers: { Host: 'other.example:' + port } })).status, 403)
})

test('invalid paths, hidden files, directories and symlinks cannot escape dist', async t => {
  const { get, temp, root } = await fixture(t)
  await writeFile(join(temp, 'secret'), 'private')
  await writeFile(join(root, '.env'), 'private')
  await mkdir(join(root, 'assets'))
  await symlink(temp, join(root, 'link'), 'junction')
  for (const path of ['/../secret', '/%2E%2e%2fsecret', '/..%5csecret', '/%00', '/%', '/.env',
    '/assets', '//other', '/missing', '/link/secret', '/file.wasm:stream', '/index.html/']) {
    assert.equal((await get(path)).status, 404, path)
  }
})
