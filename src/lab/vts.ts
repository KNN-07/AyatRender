import { clamp } from './formula.ts'
import { blendShapes, object } from './profiles.ts'
import type { Profile, Signals } from './types.ts'

const plugin = { pluginName: 'AyatRender Face Lab', pluginDeveloper: 'AyatRender' }
const standard = [
  'FaceAngleX', 'FaceAngleY', 'FaceAngleZ', 'FacePositionX', 'FacePositionY', 'FacePositionZ',
  'EyeOpenLeft', 'EyeOpenRight', 'EyeLeftX', 'EyeLeftY', 'EyeRightX', 'EyeRightY',
  'BrowLeftY', 'BrowRightY', 'Brows', 'MouthOpen', 'MouthSmile', 'MouthX', 'VoiceVolume',
  'CheekPuff', 'TongueOut',
]
const builtin = new Set([...standard, 'MousePositionX', 'MousePositionY', 'FaceAngry',
  'VoiceFrequency', 'VoiceVolumePlusMouthOpen', 'VoiceFrequencyPlusMouthSmile',
  'VoiceA', 'VoiceI', 'VoiceU', 'VoiceE', 'VoiceO', 'VoiceSilence'])
type Parameter = { parameterName: string, min: number, max: number, defaultValue: number }

function parameters(profile: Profile, raw: boolean) {
  const specs = new Map<string, Parameter>()
  for (const { name, min, max, default: defaultValue, enabled } of profile.outputs) {
    if (enabled) specs.set(name, { parameterName: name, min, max, defaultValue })
  }
  if (raw) for (const name of blendShapes) {
    if (!specs.has(name)) specs.set(name, { parameterName: name, min: 0, max: 1, defaultValue: 0 })
  }
  return specs
}

export function connectVts(port: number, ready: () => void, report: (error: string) => void,
  disconnected: (error: string) => void) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid VTube Studio port')
  const ws = new WebSocket('ws://127.0.0.1:' + port)
  const tokenKey = 'ayat.vts.token.' + port
  let token = ''
  try { token = localStorage.getItem(tokenKey) ?? '' } catch { /* Session only */ }
  let requested = false, authorized = false, closed = false
  let sequence = 0, authID = '', lastSend = -Infinity
  let profile: Profile | undefined, sendRaw = false
  let names = new Set(standard)
  let rawNames = new Set<string>()
  const pending = new Map<string, Parameter>()
  const registered = new Map<string, Parameter>()
  const failed = new Set<string>()
  let queue: Parameter[] = []
  const timeout = setTimeout(() => fail('Timed out waiting for VTube Studio authorization.'), 60000)

  function close() {
    closed = true
    clearTimeout(timeout)
    ws.close()
  }
  function fail(message: string) {
    if (closed) return
    close()
    disconnected(message)
  }
  function request(messageType: string, data: object) {
    const requestID = 'ayat-' + ++sequence
    ws.send(JSON.stringify({ apiName: 'VTubeStudioPublicAPI', apiVersion: '1.0', requestID, messageType, data }))
    return requestID
  }
  function authenticate() {
    if (token) authID = request('AuthenticationRequest', { ...plugin, authenticationToken: token })
    else {
      requested = true
      authID = request('AuthenticationTokenRequest', plugin)
    }
  }
  ws.onopen = () => { if (!closed) authenticate() }
  ws.onclose = () => fail('VTube Studio disconnected. Check its API port and enable it again.')
  ws.onmessage = event => {
    if (closed || typeof event.data !== 'string' || event.data.length > 262144) return
    let response
    try { response = JSON.parse(event.data) } catch { return }
    if (!object(response) || !object(response.data) || typeof response.requestID !== 'string') return
    const { messageType, requestID, data } = response
    const spec = pending.get(requestID)
    if (messageType === 'APIError') {
      const message = 'VTube Studio · ' + String(data.message ?? 'API error')
      if (!authorized || data.errorID === 50) return fail(message)
      if (spec) {
        pending.delete(requestID)
        failed.add(spec.parameterName)
        report(spec.parameterName + ' · ' + message)
      } else fail(message)
      return
    }
    if (!authorized && requestID === authID) {
      if (messageType === 'AuthenticationTokenResponse' && !token && requested &&
        typeof data.authenticationToken === 'string' && data.authenticationToken) {
        token = data.authenticationToken
        authenticate()
      } else if (messageType === 'AuthenticationResponse' && token) {
        if (data.authenticated !== true) {
          token = ''
          try { localStorage.removeItem(tokenKey) } catch { /* Session only */ }
          if (!requested) return authenticate()
          return fail('VTube Studio rejected authorization.')
        }
        clearTimeout(timeout)
        authorized = true
        try { localStorage.setItem(tokenKey, token) } catch { /* Session only */ }
        ready()
      }
    } else if (spec && messageType === 'ParameterCreationResponse' && data.parameterName === spec.parameterName) {
      pending.delete(requestID)
      registered.set(spec.parameterName, spec)
    }
  }

  function update(next: Profile, raw: boolean) {
    profile = next
    sendRaw = raw
    names = new Set(standard)
    rawNames = new Set(raw ? blendShapes : [])
    for (const output of next.outputs) if (output.enabled) rawNames.delete(output.name)
    queue = []
    let count = 0
    for (const [name, spec] of parameters(next, raw)) {
      if (!builtin.has(name)) {
        if (!/^[A-Za-z0-9]{4,32}$/.test(name)) {
          report('VTube Studio skipped ' + name + '. Use 4–32 letters or digits.')
          continue
        }
        if (++count > 100) {
          report('VTube Studio allows 100 custom parameters per plugin.')
          continue
        }
        const previous = registered.get(name)
        if (!previous || previous.min !== spec.min || previous.max !== spec.max || previous.defaultValue !== spec.defaultValue)
          queue.push(spec)
      }
      names.add(name)
    }
  }

  function send(values: Signals, next: Profile, raw: Signals | undefined, tracking: boolean, now: number) {
    if (!authorized || closed || ws.readyState !== WebSocket.OPEN || ws.bufferedAmount > 65536 || now - lastSend < 15) return
    lastSend = now
    if (profile !== next || !!raw !== sendRaw) update(next, !!raw)
    // Pace new registrations and never inject a name before VTS confirms it.
    if (queue.length && pending.size < 4) {
      const spec = queue.shift()!
      if (!failed.has(spec.parameterName)) pending.set(request('ParameterCreationRequest', spec), spec)
    }
    const parameterValues = []
    for (const id of names) {
      if (!builtin.has(id) && !registered.has(id)) continue
      const value = raw && rawNames.has(id) ? raw[id] :
        values[id] ?? (id === 'TongueOut' ? values.tongueOut : id === 'CheekPuff' ? values.cheekPuff : undefined)
      if (Number.isFinite(value)) parameterValues.push({ id, value: clamp(value, -1e6, 1e6) })
    }
    if (parameterValues.length) request('InjectParameterDataRequest', { faceFound: tracking, mode: 'set', parameterValues })
  }
  return { close, send }
}
