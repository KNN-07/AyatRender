// Build from either the checkout or the sync command's temporary copy.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export function engineEnvironment(root) {
  const toolchain = readFileSync(join(root, 'engine/toolchain.txt'), 'utf8').trim()
  if (!/^(nightly-\d{4}-\d{2}-\d{2}|\d+\.\d+\.\d+)$/.test(toolchain))
    throw Error('Set an exact Rust version in engine/toolchain.txt.')
  const env = { ...process.env, RUSTUP_TOOLCHAIN: toolchain, CARGO_INCREMENTAL: '0' }
  // Do not leak workstation paths through panic locations or inherit CPU flags.
  const cargo = resolve(env.CARGO_HOME || join(homedir(), '.cargo'))
  delete env.RUSTFLAGS
  delete env.CARGO_TARGET_DIR
  env.CARGO_ENCODED_RUSTFLAGS = [
    '--remap-path-prefix=' + cargo + '=/cargo',
    '--remap-path-prefix=' + root + '=/ayatrender',
  ].join('\x1f')
  return env
}

export function buildEngine(root) {
  const cwd = join(root, 'engine')
  const env = engineEnvironment(root)
  const target = join(cwd, 'target')
  execFileSync(
    'cargo',
    ['build', '--locked', '--target-dir', target, '--target', 'wasm32-unknown-unknown', '--release'],
    { cwd, env, stdio: 'inherit' },
  )
  const output = join(root, 'public/engine')
  mkdirSync(output, { recursive: true })
  // Cargo marks its build output executable. Keep web assets as regular data files.
  writeFileSync(
    join(output, 'ayatrender.wasm'),
    readFileSync(join(target, 'wasm32-unknown-unknown/release/ayatrender.wasm')),
    { mode: 0o644 },
  )
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  buildEngine(resolve(import.meta.dirname, '..'))
