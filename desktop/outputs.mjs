import { spawn } from 'node:child_process'
import { join } from 'node:path'

const kinds = ['camera', 'spout', 'ndi']
const validSize = (n) => Number.isInteger(n) && n >= 256 && n <= 3840 && n % 2 === 0

function validate(kind, name, width, height, fps) {
  if (!validSize(width) || !validSize(height) || ![24, 30, 60].includes(fps))
    return 'Choose even canvas dimensions between 256 and 3840 and 24, 30 or 60 fps.'
  if (
    typeof name !== 'string' ||
    !name.trim() ||
    /[\x00-\x1F\x7F]/.test(name) ||
    Buffer.byteLength(name) > 96
  )
    return 'Choose an output name of 1–96 bytes without control characters.'
  if (
    kind === 'camera' &&
    name !== 'auto' &&
    !(process.platform === 'linux' && /^\/dev\/video\d+$/.test(name))
  )
    return 'Choose auto or a Linux loopback device such as /dev/video2.'
  if (kind === 'spout' && process.platform !== 'win32') return 'Spout2 requires Windows.'
}

// One child per sender. Each acknowledges a whole frame before it can request
// another. All ready senders share one readback and one IPC message per tick.
export function createOutputs({ report, pull, packaged = false, launch = spawn, timeout = 12000 }) {
  const filename = process.platform === 'win32' ? 'ayat-output.exe' : 'ayat-output'
  const binary = join(import.meta.dirname, '../native', packaged ? 'bin' : 'target/release', filename)
  const sessions = new Map()
  let ticket = 0,
    pending = null

  function request() {
    if (pending) return
    const ready = [...sessions.values()].find((s) => s.ready && !s.stopping)
    if (!ready) return
    pending = ++ticket
    pull(pending, ready.width, ready.height)
  }
  function emit(s, status, error = '', fps = 0) {
    const name =
      status === 'live' && s.kind === 'camera' && ['win32', 'darwin'].includes(process.platform)
        ? 'OBS Virtual Camera'
        : s.name
    report(s.kind, { name, status, error, fps })
  }
  function close(s, reason = '') {
    if (s.stopping) return
    s.stopping = true
    s.error = reason
    clearTimeout(s.timer)
    if (!reason) emit(s, 'stopping')
    s.child.stdin.end()
    s.timer = setTimeout(() => s.child.kill('SIGKILL'), 1500)
    if (![...sessions.values()].some((other) => other.ready && !other.stopping)) pending = null
  }
  function deadline(s, reason) {
    clearTimeout(s.timer)
    s.timer = setTimeout(() => close(s, reason), timeout)
  }
  function accept(s, line) {
    if (s.stopping || sessions.get(s.kind) !== s) return
    if (line === 'AYAT/1 READY' && !s.started) {
      s.started = true
      s.since = performance.now()
    } else if (line === 'AYAT/1 SENT' && s.busy) {
      s.busy = false
      const now = performance.now()
      s.count++
      if (!s.live || now - s.since >= 1000) {
        const elapsed = now - s.since
        const fps = elapsed >= 1000 ? (1000 * s.count) / elapsed : 0
        s.live = true
        emit(s, 'live', '', fps)
        if (elapsed >= 1000) {
          s.count = 0
          s.since = now
        }
      }
    } else return
    s.ready = true
    deadline(s, 'No new stage frame arrived. Restart the output.')
    request()
  }
  function start(kind, name, width, height, fps) {
    if (!kinds.includes(kind) || sessions.has(kind)) return
    const active = [...sessions.values()].find((s) => !s.stopping)
    const problem =
      validate(kind, name, width, height, fps) ||
      (active &&
        (active.width !== width || active.height !== height || active.fps !== fps) &&
        'All video outputs must use the same canvas settings.')
    if (problem) return emit({ kind, name: typeof name === 'string' ? name : '' }, 'error', problem)
    const args = [kind, String(width), String(height), String(fps), name]
    let child
    try {
      child = launch(binary, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, shell: false })
    } catch (e) {
      emit({ kind, name }, 'error', e.message)
      return
    }
    const s = { kind, name, width, height, fps, child, count: 0 }
    sessions.set(kind, s)
    emit(s, 'starting')
    deadline(s, 'Video output startup timed out. Check the driver or runtime.')
    let lines = '',
      errors = ''
    child.stderr.setEncoding('utf8').on('data', (text) => {
      errors = (errors + text).slice(-2048)
    })
    child.stdout.setEncoding('utf8').on('data', (text) => {
      lines += text
      const parts = lines.split(/\r?\n/)
      lines = parts.pop().slice(-256)
      for (const part of parts) accept(s, part)
    })
    child.on('error', (error) => {
      if (!s.stopping)
        s.error =
          error.code === 'ENOENT'
            ? 'Video helper missing. Build it with npm run build:outputs or reinstall AyatRender.'
            : 'Unable to launch video sender. ' + error.message
    })
    child.stdin.on('error', (error) => {
      if (!s.stopping) close(s, errors.trim() || 'Video sender disconnected. ' + error.message)
    })
    child.once('close', () => {
      clearTimeout(s.timer)
      if (sessions.get(kind) !== s) return
      sessions.delete(kind)
      if (![...sessions.values()].some((other) => other.ready && !other.stopping)) pending = null
      const error = s.error || (!s.stopping && (errors.trim() || 'Video sender exited unexpectedly.'))
      emit(s, error ? 'error' : 'off', error || '')
      request()
    })
  }
  function frame(id, data) {
    if (id !== pending || pending === null) return
    pending = null
    for (const s of sessions.values()) {
      if (!s.ready || s.stopping) continue
      if (
        !(data instanceof Uint8Array || data instanceof Uint8ClampedArray) ||
        data.byteLength !== s.width * s.height * 4
      ) {
        close(s, 'The stage returned an invalid frame. Restart the output.')
        continue
      }
      s.ready = false
      s.busy = true
      deadline(s, 'The receiver stopped accepting video. Check your destination and try again.')
      s.child.stdin.write(Buffer.from(data.buffer, data.byteOffset, data.byteLength))
    }
  }
  function stop(kind) {
    const s = sessions.get(kind)
    if (s) close(s)
    else if (kinds.includes(kind)) emit({ name: kind === 'camera' ? 'auto' : 'AyatRender', kind }, 'off')
  }
  function shutdown() {
    pending = null
    for (const s of sessions.values()) {
      close(s)
      // EOF lets the sender unregister resources. Reserve a hard kill for
      // a stalled driver without keeping the main process alive at exit.
      s.timer.unref()
    }
    sessions.clear()
  }
  return { start, stop, frame, shutdown }
}

export function bindOutputs(web, home, packaged) {
  const trusted = (event) => event.senderFrame === web.mainFrame && web.getURL() === home
  const send = (...args) => {
    if (!web.isDestroyed() && web.getURL() === home) web.send(...args)
  }
  const outputs = createOutputs({
    packaged,
    report: (...args) => send('video:status', ...args),
    pull: (...args) => send('video:request', ...args),
  })
  web.ipc.on('video:start', (e, ...args) => {
    if (trusted(e)) outputs.start(...args)
  })
  web.ipc.on('video:stop', (e, kind) => {
    if (trusted(e)) outputs.stop(kind)
  })
  web.ipc.on('video:frame', (e, id, pixels) => {
    if (trusted(e)) outputs.frame(id, pixels)
  })
  web.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) outputs.shutdown()
  })
  web.on('render-process-gone', outputs.shutdown)
  web.once('destroyed', outputs.shutdown)
  return outputs
}
