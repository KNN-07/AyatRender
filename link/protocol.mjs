// Only these ARKit coefficients cross the input boundary, even if a tracker
// adds its own expressions, hotkeys or other metadata to a frame.
const shapes = new Set(`
  browDownLeft browDownRight browInnerUp browOuterUpLeft browOuterUpRight
  cheekPuff cheekSquintLeft cheekSquintRight
  eyeBlinkLeft eyeBlinkRight eyeLookDownLeft eyeLookDownRight
  eyeLookInLeft eyeLookInRight eyeLookOutLeft eyeLookOutRight
  eyeLookUpLeft eyeLookUpRight eyeSquintLeft eyeSquintRight eyeWideLeft eyeWideRight
  jawForward jawLeft jawOpen jawRight
  mouthClose mouthDimpleLeft mouthDimpleRight mouthFrownLeft mouthFrownRight
  mouthFunnel mouthLeft mouthLowerDownLeft mouthLowerDownRight
  mouthPressLeft mouthPressRight mouthPucker mouthRight mouthRollLower mouthRollUpper
  mouthShrugLower mouthShrugUpper mouthSmileLeft mouthSmileRight
  mouthStretchLeft mouthStretchRight mouthUpperUpLeft mouthUpperUpRight
  noseSneerLeft noseSneerRight tongueOut
`.trim().split(/\s+/))

const record = x => x !== null && typeof x === 'object' && !Array.isArray(x)
const coefficient = x => Number.isFinite(x) && x >= 0 && x <= 1
const vector = (v, max) => Array.isArray(v) && v.length === 3 &&
  v.every(n => Number.isFinite(n) && Math.abs(n) <= max)

export function frame(data) {
  if (!record(data) || typeof data.face !== 'boolean') return
  if (!data.face) {
    return { type: 'frame', face: false, blendShapes: {}, rotation: [0, 0, 0], position: [0, 0, 0] }
  }
  const { blendShapes, rotation, position } = data
  if (!record(blendShapes) || !vector(rotation, 360) || !vector(position, 10)) return
  const entries = Object.entries(blendShapes)
  if (!entries.length || !entries.every(([key, n]) => shapes.has(key) && coefficient(n))) return
  return { type: 'frame', face: true, blendShapes, rotation, position }
}

function addShape(values, name, n) {
  // iFacialMocap's _L/_R and VTS's capitalized names both occur in the wild.
  const key = name.replace(/^./, c => c.toLowerCase()).replace(/_L$/, 'Left').replace(/_R$/, 'Right')
  if (shapes.has(key)) values[key] = Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : NaN
}

function parseDelimited(text) {
  const blendShapes = {}
  let head
  for (const entry of text.split('|')) {
    if (entry.startsWith('=head#')) {
      const parts = entry.slice(6).split(',')
      if (parts.length !== 6 || parts.some(part => !part.trim())) return
      head = parts.map(Number)
      break
    }
    const match = /^([A-Za-z_]+)[&-](.+)$/.exec(entry)
    if (match) addShape(blendShapes, match[1], Number(match[2]) / 100)
  }
  if (!head) return
  const [pitch, yaw, roll, ...position] = head
  return frame({ face: true, blendShapes, rotation: [yaw, pitch, roll], position })
}

function parseJson(text, meow) {
  let data
  try { data = JSON.parse(text) } catch { return }
  if (!record(data)) return
  const { FaceFound = meow ? true : undefined, BlendShapes, Rotation, Position } = data
  if (FaceFound === false) return frame({ face: false })
  if (!Array.isArray(BlendShapes) || BlendShapes.length > 128) return
  const blendShapes = {}
  for (const entry of BlendShapes) {
    if (!record(entry) || typeof entry.k !== 'string' || !Number.isFinite(entry.v)) return
    addShape(blendShapes, entry.k, entry.v)
  }
  return frame({
    face: FaceFound, blendShapes,
    rotation: Rotation ? [Rotation.y, Rotation.x, Rotation.z] : meow ? [0, 0, 0] : undefined,
    position: Position ? [Position.x, Position.y, Position.z] : meow ? [0, 0, 0] : undefined,
  })
}

export function trackerFrame(source, buffer) {
  if (buffer.length > 16384) return
  const text = buffer.toString('utf8')
  return source === 'ifacial' || source === 'facemotion'
    ? parseDelimited(text) : parseJson(text, source === 'meow')
}

// An OSC string includes a NUL terminator and padding to the next 4-byte boundary.
function oscString(text) {
  const buffer = Buffer.alloc((text.length + 4) & ~3)
  buffer.write(text, 'ascii')
  return buffer
}

function element(...args) {
  const length = Buffer.alloc(4)
  length.writeInt32BE(args.reduce((total, arg) => total + arg.length, 0))
  return Buffer.concat([length, ...args])
}

const immediate = Buffer.from('#bundle\0\0\0\0\0\0\0\0\x01')
const val = oscString('/VMC/Ext/Blend/Val')
const tags = oscString(',sf')
const apply = element(oscString('/VMC/Ext/Blend/Apply'), oscString(','))

export function vmcBundle(values) {
  if (!record(values)) return
  const entries = Object.entries(values)
  if (!entries.length || entries.length > shapes.size + 128) return
  const messages = [immediate]
  for (const [key, value] of entries) {
    if (!/^[A-Za-z0-9_.-]{1,64}$/.test(key) || !coefficient(value)) return
    const n = Buffer.alloc(4)
    n.writeFloatBE(value)
    messages.push(element(val, tags, oscString(key), n))
  }
  return Buffer.concat([...messages, apply])
}
