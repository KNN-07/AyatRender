// Run after the web and native builds. Optional argument overrides the release directory.
import { execFileSync } from 'node:child_process'
import {
  accessSync,
  constants,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { build, parse } from 'plist'

const repo = resolve(import.meta.dirname, '..')
const output = process.argv[2] ? resolve(process.argv[2]) : join(repo, 'release')
const host = join(output, 'host')
const root = join(host, 'AyatRender')
const manifest = join(output, 'host-executable.txt')
const mac = process.platform === 'darwin'
const windows = process.platform === 'win32'
const platform = mac ? 'macos' : windows ? 'windows' : process.platform
const target = `${platform}-${process.arch}`
if (!['linux-x64', 'windows-x64', 'macos-arm64', 'macos-x64'].includes(target))
  throw Error(`Unsupported desktop host: ${target}`)

const archive = join(output, `AyatRender-${target}.${platform === 'linux' ? 'tar.gz' : 'zip'}`)
const electron = join(repo, 'desktop/node_modules/electron/dist')
const bundle = join(root, 'AyatRender.app')
const resourceDir = mac ? 'AyatRender.app/Contents/Resources' : 'resources'
const resources = join(root, resourceDir)
const app = join(resources, 'app')
const ext = windows ? '.exe' : ''
const sender = 'ayat-output' + ext
const executable = mac ? join(bundle, 'Contents/MacOS/AyatRender') : join(root, 'AyatRender' + ext)
const { productName, version } = JSON.parse(readFileSync(join(repo, 'desktop/package.json'), 'utf8'))

function run(command, ...args) {
  execFileSync(command, args, { cwd: host, stdio: 'inherit' })
}

function copy(path, destination, name = path) {
  cpSync(join(repo, path), join(destination, name), { recursive: true, verbatimSymlinks: true })
}

function stageApp() {
  rmSync(join(resources, 'default_app.asar'))
  for (const path of [
    'dist',
    'desktop/main.mjs',
    'desktop/preload.cjs',
    'desktop/services.mjs',
    'desktop/server.mjs',
    'desktop/shortcuts.mjs',
    'desktop/outputs.mjs',
    'desktop/usb.mjs',
    'bridge/relay.mjs',
    'link/relay.mjs',
    'link/protocol.mjs',
    'link/trackers.mjs',
    'link/usb.mjs',
    'link/usbmux.mjs',
    'node_modules/ws',
    'node_modules/plist',
    'node_modules/xmlbuilder',
    'node_modules/@xmldom/xmldom',
  ])
    copy(path, app)
  copy(`native/target/release/${sender}`, app, `native/bin/${sender}`)
  const pkg = { name: 'ayatrender', productName, version, type: 'module', main: 'desktop/main.mjs' }
  writeFileSync(join(app, 'package.json'), JSON.stringify(pkg) + '\n')
}

function stageDocs() {
  copy('link/USB-LICENSES.txt', root)
  for (const path of [
    'docs',
    'README.md',
    'desktop/README.md',
    'ios/README.md',
    'bridge/README.md',
    'link/README.md',
    'native/README.md',
    'native/THIRD-PARTY.txt',
    'native/camera/README.md',
    'native/spout/README.md',
    'native/ndi/README.md',
    'engine/README.md',
    'engine/NOTICE',
    'puppet/README.md',
    'src/lab/README.md',
    'src/tracking/README.md',
    'ios/AyatLink/Assets.xcassets/AppIcon.appiconset/AppIcon.png',
  ])
    copy(path, root)
  for (const file of readdirSync(join(repo, 'native/spout'))) {
    if (/^LICENSE-.*\.txt$/.test(file)) copy('native/spout/' + file, root)
  }
  for (const path of ['README.md', 'engine/README.md', 'engine/NOTICE', 'docs/brand/README.md']) {
    const file = join(root, path)
    const links = readFileSync(file, 'utf8').replace(/(\]\(|\.\.\/)public\//g, `$1${resourceDir}/app/dist/`)
    writeFileSync(file, links)
  }
}

function macIcon() {
  const icons = join(host, 'AyatRender.iconset')
  mkdirSync(icons, { recursive: true })
  for (const size of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) {
      const pixels = String(size * scale)
      const file = `icon_${size}x${size}${scale === 2 ? '@2x' : ''}.png`
      run('sips', '-z', pixels, pixels, join(root, 'docs/brand/icon.png'), '--out', join(icons, file))
    }
  }
  run('iconutil', '-c', 'icns', icons, '-o', join(resources, 'AyatRender.icns'))
  rmSync(join(resources, 'electron.icns'))
  rmSync(icons, { recursive: true })
}

function brandBundle(path, name, id, fields = {}) {
  const plist = join(path, 'Contents/Info.plist')
  const info = parse(readFileSync(plist, 'utf8'))
  const binaries = join(path, 'Contents/MacOS')
  renameSync(join(binaries, info.CFBundleExecutable ?? info.CFBundleName), join(binaries, name))
  delete info.ElectronAsarIntegrity // Only covered the removed default_app.asar.
  writeFileSync(
    plist,
    build({
      ...info,
      CFBundleName: name,
      CFBundleDisplayName: name,
      CFBundleExecutable: name,
      CFBundleIdentifier: id,
      CFBundleShortVersionString: version,
      CFBundleVersion: version,
      ...fields,
    }),
  )
}

function prepareMac() {
  const id = 'studio.ayatrender.AyatRender'
  macIcon()
  brandBundle(bundle, productName, id, {
    CFBundleIconFile: 'AyatRender.icns',
    LSApplicationCategoryType: 'public.app-category.video',
    NSCameraUsageDescription: 'AyatRender uses your camera to track your face and animate your avatar.',
    NSMicrophoneUsageDescription:
      'AyatRender uses your microphone to animate your avatar’s mouth as you speak.',
    NSLocalNetworkUsageDescription:
      'AyatRender receives tracking data from AyatLink and sends NDI video on your local network.',
  })

  // Sign nested code first. Keep the Electron framework name and symlinks intact.
  const frameworks = join(bundle, 'Contents/Frameworks')
  const sign = (path, ...args) => run('codesign', '--force', '--sign', '-', ...args, path)
  const binary = join(app, 'native/bin', sender)
  for (const file of [executable, binary])
    run('lipo', file, '-verify_arch', process.arch === 'arm64' ? 'arm64' : 'x86_64')
  sign(binary)
  for (const file of readdirSync(frameworks)) {
    const path = join(frameworks, file)
    if (file.endsWith('.framework')) {
      for (const sub of ['Helpers', 'Libraries']) {
        const directory = join(path, 'Versions/Current', sub)
        if (!existsSync(directory)) continue
        for (const child of readdirSync(directory)) {
          if (sub === 'Helpers' || child.endsWith('.dylib')) sign(join(directory, child))
        }
      }
      sign(path)
    } else if (file.startsWith('Electron Helper') && file.endsWith('.app')) {
      const name = file.slice(0, -4).replace('Electron', productName)
      const helper = join(frameworks, name + '.app')
      const role = file.match(/\((\w+)\)/)?.[1]
      renameSync(path, helper)
      brandBundle(helper, name, id + '.helper' + (role ? '.' + role.toLowerCase() : ''))
      sign(helper)
    }
  }
  const entitlements = join(host, 'entitlements.plist')
  writeFileSync(
    entitlements,
    build({
      'com.apple.security.device.camera': true,
      'com.apple.security.device.audio-input': true,
    }),
  )
  sign(bundle, '--entitlements', entitlements)
  rmSync(entitlements)
  run('codesign', '--verify', '--deep', '--strict', '--verbose=2', bundle)
}

if (!existsSync(join(repo, 'dist/index.html'))) throw Error('Run npm run build first.')
const license = 'engine/Ayatsuri2D-LICENSE.txt'
if (!readFileSync(join(repo, 'public', license)).equals(readFileSync(join(repo, 'dist', license))))
  throw Error('The built Ayatsuri2D license differs from the original.')
accessSync(join(repo, 'native/target/release', sender), constants.X_OK)
// Electron's npm package can defer installing the host binary until first use.
if (!existsSync(join(electron, 'version')))
  execFileSync(process.execPath, [join(electron, '../install.js')], { cwd: repo, stdio: 'inherit' })

rmSync(manifest, { force: true })
rmSync(root, { recursive: true, force: true })
mkdirSync(host, { recursive: true })
if (mac) {
  run('ditto', electron, root)
  renameSync(join(root, 'Electron.app'), bundle)
} else {
  cpSync(electron, root, { recursive: true, verbatimSymlinks: true })
  renameSync(join(root, 'electron' + ext), executable)
  if (windows && existsSync(join(root, 'electron_wer.dll')))
    renameSync(join(root, 'electron_wer.dll'), join(root, 'AyatRender_wer.dll'))
}
stageApp()
stageDocs()
if (mac) prepareMac()
accessSync(executable, constants.X_OK)
rmSync(archive, { force: true })
if (mac) run('ditto', '-c', '-k', '--keepParent', root, archive)
else if (windows) run('python', join(import.meta.dirname, 'host-zip.py'), archive, 'AyatRender')
else run('tar', '-czf', archive, 'AyatRender')
writeFileSync(manifest, executable + '\n')
console.log(`Created ${archive}`)
