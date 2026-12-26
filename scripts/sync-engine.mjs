// The check path intentionally has no npm dependencies and never starts Cargo.
import { execFileSync } from 'node:child_process'
import { appendFileSync, cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { buildEngine, engineEnvironment } from './build-engine.mjs'

export const upstream = 'https://github.com/Ayatsuri2D/ayatsuri_2d'
const core = ['ayatsuri-core', 'ayatsuri-format']
const crates = { engine: [...core, 'ayatsuri-import', 'openmoc3'], puppet: core }
const outputs = [
  'engine/Cargo.toml',
  'engine/Cargo.lock',
  'puppet/Cargo.toml',
  'puppet/Cargo.lock',
  'public/engine/ayatrender.wasm',
  'engine/NOTICE',
  'engine/README.md',
  'README.md',
]
const text = (root, file) => readFileSync(join(root, file), 'utf8')
const valid = (value) => /^[0-9a-f]{40}$/.test(value)

function pinnedLines(manifest) {
  return manifest.split(/\r?\n/).filter((line) => line.includes(upstream))
}

export function inspect(root, target) {
  if (!valid(target)) throw Error('Expected a full 40-character upstream commit ID.')
  const pins = new Set()
  for (const [dir, names] of Object.entries(crates)) {
    const manifest = pinnedLines(text(root, dir + '/Cargo.toml'))
    const locked = text(root, dir + '/Cargo.lock').split('[[package]]')
    for (const name of names) {
      if (name !== 'openmoc3') {
        const lines = manifest.filter((line) => line.split('=')[0].trim() === name)
        const hash = lines[0]?.match(/\brev\s*=\s*"([a-f0-9]{40})"/)?.[1]
        if (lines.length !== 1 || !valid(hash))
          throw Error('Expected a pinned ' + name + ' in ' + dir + '/Cargo.toml')
        pins.add(hash)
      }
      const block = locked.find((entry) => entry.includes('name = "' + name + '"'))
      const source = block?.match(/^source = "(.+)"\r?$/m)?.[1]
      const sha = source?.split('#')[1]
      if (!valid(sha) || source !== 'git+' + upstream + '?rev=' + sha + '#' + sha)
        throw Error('Invalid source for ' + name + ' in ' + dir + '/Cargo.lock')
      pins.add(sha)
    }
    if (manifest.length !== names.filter((name) => name !== 'openmoc3').length)
      throw Error('Review unexpected Ayatsuri dependencies in ' + dir)
  }
  return { target, pins: [...pins], changed: pins.size !== 1 || !pins.has(target) }
}

function registryLocks(lock) {
  // An automatic update may change the four reviewed upstream crates only.
  return lock
    .split('[[package]]')
    .filter((block) => block.includes('source = "registry+'))
    .map((block) => block.split('dependencies =')[0].replaceAll('\r', '').trim())
    .sort()
}

export function review(root, dir, target, packages, oldLock) {
  const expected = 'git+' + upstream + '?rev=' + target + '#' + target
  const found = packages.filter((pkg) => pkg.source?.startsWith('git+'))
  if (found.length !== crates[dir].length || !crates[dir].every((name) => found.some((p) => p.name === name)))
    throw Error('Review upstream crate membership in ' + dir)
  const normalized = (s) => s.replaceAll('\r\n', '\n')
  for (const pkg of found) {
    const path = dirname(pkg.manifest_path)
    if (
      pkg.source !== expected ||
      pkg.license !== 'MIT' ||
      normalized(text(path, 'LICENSE')) !== normalized(text(root, 'public/engine/Ayatsuri2D-LICENSE.txt'))
    )
      throw Error(
        'Source or license changed for ' + pkg.name + '. Review the upstream terms and notices manually.',
      )
    if (
      pkg.name === 'openmoc3' &&
      !normalized(text(root, 'engine/NOTICE')).endsWith(normalized(text(path, 'NOTICE')))
    )
      throw Error('Review the changed openmoc3 NOTICE manually.')
  }
  if (
    JSON.stringify(registryLocks(oldLock)) !== JSON.stringify(registryLocks(text(root, dir + '/Cargo.lock')))
  )
    throw Error(
      'Review changed dependencies in ' + dir + ' and refresh the applicable third-party notices manually.',
    )
}

export function reviseReferences(file, contents, plan, version) {
  const prefixes = file === 'engine/NOTICE' ? [' at '] : ['/tree/', '/blob/']
  for (const prefix of prefixes) {
    const url = upstream + prefix
    for (const old of plan.pins) contents = contents.replaceAll(url + old, url + plan.target)
  }
  if (!prefixes.some((prefix) => contents.includes(upstream + prefix + plan.target)))
    throw Error('Check the revision reference in ' + file)
  if (file === 'engine/README.md') {
    const link = '(' + upstream + '/tree/' + plan.target + ')'
    const label = '[Ayatsuri2D ' + version + ']'
    contents = contents.replace(/\[Ayatsuri2D \d[^\]]*\]/g, (match, index) =>
      contents.startsWith(link, index + match.length) ? label : match,
    )
    if (!contents.includes(label + link)) throw Error('Check the runtime version in ' + file)
  }
  return contents
}

function update(stage, plan) {
  const env = engineEnvironment(stage)
  const cargo = (dir, args, read = false) =>
    execFileSync('cargo', args, {
      cwd: join(stage, dir),
      env,
      stdio: read ? ['ignore', 'pipe', 'inherit'] : 'inherit',
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
    })
  function replace(file, fn) {
    const path = join(stage, file)
    writeFileSync(path, fn(readFileSync(path, 'utf8')))
  }
  let version
  for (const dir of Object.keys(crates)) {
    const lock = text(stage, dir + '/Cargo.lock')
    replace(dir + '/Cargo.toml', (manifest) =>
      manifest.replace(/^[^\r\n]+/gm, (line) =>
        line.includes(upstream)
          ? line.replace(/(\brev\s*=\s*")[0-9a-f]{40}"/, (_, prefix) => prefix + plan.target + '"')
          : line,
      ),
    )
    // Cargo resolves the new git revision while retaining compatible locked packages.
    const metadata = JSON.parse(cargo(dir, ['metadata', '--format-version', '1'], true))
    review(stage, dir, plan.target, metadata.packages, lock)
    if (dir === 'engine') version = metadata.packages.find((p) => p.name === 'ayatsuri-core').version
  }
  if (inspect(stage, plan.target).changed) throw Error('Incomplete pin update.')
  for (const file of ['engine/NOTICE', 'engine/README.md', 'README.md']) {
    replace(file, (contents) => reviseReferences(file, contents, plan, version))
  }
  buildEngine(stage)
  cargo('puppet', ['test', '--locked'])
  cargo('engine', ['run', '--locked', '--example', 'fixture'])
  for (const software of ['', '1']) {
    execFileSync(process.execPath, ['test.mjs'], {
      cwd: join(stage, 'engine'),
      stdio: 'inherit',
      env: { ...env, AYAT_SOFTWARE: software },
    })
  }
}

export function sync(root, plan, prepare = update) {
  if (!plan.changed) return
  const original = new Map(outputs.map((file) => [file, readFileSync(join(root, file))]))
  // Keep staged files beneath the checkout so the fixture test resolves the
  // existing Playwright installation. Do not touch the working pins on failure.
  const stage = mkdtempSync(join(root, '.engine-sync-'))
  try {
    for (const file of ['engine', 'puppet', 'src/engine', 'public/engine', 'public/puppets', 'README.md']) {
      cpSync(join(root, file), join(stage, file), {
        recursive: true,
        filter: (path) => basename(path) !== 'target',
      })
    }
    prepare(stage, plan)
    const results = new Map(outputs.map((file) => [file, readFileSync(join(stage, file))]))
    for (const [file, bytes] of original) {
      if (!bytes.equals(readFileSync(join(root, file))))
        throw Error(file + ' changed during the build. Retry after reviewing your edits.')
    }
    const changed = []
    try {
      for (const [file, bytes] of results) {
        if (original.get(file).equals(bytes)) continue
        changed.push(file)
        writeFileSync(join(root, file), bytes)
      }
    } catch (error) {
      for (const file of changed) writeFileSync(join(root, file), original.get(file))
      throw error
    }
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
}

function main(args) {
  const root = resolve(import.meta.dirname, '..')
  const check = args.includes('--check') || args.includes('--dry-run')
  const explicit = args.filter((a) => a.startsWith('--rev='))
  if (
    explicit.length > 1 ||
    args.some((a) => !['--check', '--dry-run'].includes(a) && !a.startsWith('--rev='))
  )
    throw Error('Usage: npm run sync:engine -- [--check | --dry-run] [--rev=<full SHA>]')
  const rev = explicit.length
    ? explicit[0].slice(6)
    : execFileSync('git', ['ls-remote', '--exit-code', upstream, 'HEAD'], {
        encoding: 'utf8',
        timeout: 30000,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      }).split(/\s/)[0]
  const plan = inspect(root, rev)
  console.log('Engine and puppet revisions:', plan.pins.join(', '))
  console.log('Upstream:', plan.target)
  if (process.env.GITHUB_OUTPUT && check)
    appendFileSync(process.env.GITHUB_OUTPUT, 'changed=' + plan.changed + '\nrevision=' + plan.target + '\n')
  if (!plan.changed) return console.log('Already current. No installs, builds or edits.')
  if (check) return console.log('An update is available. No files changed.')
  sync(root, plan)
  console.log('Updated the local files. Review the changes and notices before opening a pull request.')
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) main(process.argv.slice(2))
