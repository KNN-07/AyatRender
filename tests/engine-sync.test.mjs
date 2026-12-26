import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, cpSync, readFileSync, writeFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { inspect, review, reviseReferences, sync, upstream } from '../scripts/sync-engine.mjs'

const repo = resolve(import.meta.dirname, '..')
const old = readFileSync(join(repo, 'engine/Cargo.toml'), 'utf8').match(/rev = "([a-f0-9]{40})"/)[1]
const next = (old[0] === '1' ? '2' : '1').repeat(40)
const paths = [
  'engine/Cargo.toml',
  'engine/Cargo.lock',
  'puppet/Cargo.toml',
  'puppet/Cargo.lock',
  'README.md',
  'engine/NOTICE',
  'engine/README.md',
  'public/engine/Ayatsuri2D-LICENSE.txt',
  'public/engine/ayatrender.wasm',
]
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'ayat-sync-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  for (const file of paths) cpSync(join(repo, file), join(dir, file))
  for (const path of ['src/engine', 'public/puppets']) mkdirSync(join(dir, path), { recursive: true })
  return dir
}

test('unchanged revisions exit before setup, dry run works without Git, Cargo or dependencies', () => {
  assert.equal(inspect(repo, old).changed, false)
  sync(repo, inspect(repo, old), () => assert.fail('should not build'))
  for (const [revision, flag] of [
    [old, 'Already current'],
    [next, 'An update is available'],
  ]) {
    const result = execFileSync(
      process.execPath,
      ['scripts/sync-engine.mjs', '--dry-run', '--rev=' + revision],
      { cwd: repo, env: { ...process.env, PATH: '', GITHUB_OUTPUT: '' }, encoding: 'utf8' },
    )
    assert.ok(result.includes(flag))
  }
  assert.throws(() => inspect(repo, 'main'), /40-character/)
})

test('a stale puppet, runtime or lock alone triggers sync', (t) => {
  const dir = fixture(t)
  for (const file of paths.slice(0, 4)) {
    const path = join(dir, file),
      original = readFileSync(path, 'utf8')
    writeFileSync(path, original.replaceAll(old, next))
    assert.equal(inspect(dir, old).changed, true)
    writeFileSync(path, original)
  }
})

test('revision changes preserve product link labels and third-party attribution', () => {
  const plan = inspect(repo, next)
  for (const file of ['README.md', 'engine/README.md', 'engine/NOTICE']) {
    const original = readFileSync(join(repo, file), 'utf8')
    const attribution = '\nHistorical reference ' + old + '\n'
    const updated = reviseReferences(file, original + attribution, plan, '9.0.0')
    let expected = original.replaceAll(old, next)
    if (file === 'engine/README.md')
      expected = expected.replace(/\[Ayatsuri2D \d[^\]]*\]/, '[Ayatsuri2D 9.0.0]')
    assert.equal(updated, expected + attribution)
  }
  assert.throws(() => reviseReferences('engine/NOTICE', old, plan, '9.0.0'), /revision reference/)
})

test('failed verification leaves the checked-out pins and WASM intact', (t) => {
  const dir = fixture(t)
  assert.throws(
    () =>
      sync(dir, inspect(dir, next), (stage) => {
        writeFileSync(join(stage, 'engine/Cargo.toml'), 'fake pin')
        writeFileSync(join(stage, 'public/engine/ayatrender.wasm'), 'incompatible')
        throw Error('MOC3 fixture failed')
      }),
    /fixture failed/,
  )
  for (const path of paths) assert.ok(readFileSync(join(dir, path)).equals(readFileSync(join(repo, path))))
  assert.ok(!readdirSync(dir).some((p) => p.startsWith('.engine-sync-')))
})

test('a license, provenance, runtime dependency or registry change needs review', (t) => {
  const dir = fixture(t)
  const packages = ['ayatsuri-core', 'ayatsuri-format', 'ayatsuri-import', 'openmoc3'].map((name) => ({
    name,
    source: 'git+' + upstream + '?rev=' + old + '#' + old,
    license: 'MIT',
    manifest_path: join(dir, 'engine/Cargo.toml'),
  }))
  const lock = readFileSync(join(dir, 'engine/Cargo.lock'), 'utf8')
  const license = join(dir, 'engine/LICENSE')
  cpSync(join(dir, 'public/engine/Ayatsuri2D-LICENSE.txt'), license)
  const check = () => review(dir, 'engine', old, packages, lock)
  check()
  packages[0].license = 'GPL-3.0'
  assert.throws(check, /license changed/)
  packages[0].license = 'MIT'
  writeFileSync(license, 'new copyright')
  assert.throws(check, /license changed/)
  cpSync(join(dir, 'public/engine/Ayatsuri2D-LICENSE.txt'), license)
  packages.push({ ...packages[0], name: 'unexpected' })
  assert.throws(check, /membership/)
  packages.pop()
  writeFileSync(join(dir, 'engine/Cargo.lock'), lock.replace('registry+', 'registry+changed'))
  assert.throws(check, /dependencies/)
  writeFileSync(join(dir, 'engine/Cargo.lock'), lock)
  writeFileSync(join(dir, 'engine/NOTICE'), 'CHANGED')
  packages[3].manifest_path = join(dir, 'engine/other/Cargo.toml')
  cpSync(license, join(dir, 'engine/other/LICENSE'))
  writeFileSync(join(dir, 'engine/other/NOTICE'), 'New upstream attribution')
  assert.throws(check, /NOTICE/)
})
