import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { WebSocket } from 'ws'
import { createRelay } from './relay.mjs'
import { Bridge } from '../src/bridge/index.ts'
import { Api } from '../src/bridge/api.ts'

const origin = 'http://localhost:4187'
const plugin = { pluginName: 'Test plugin', pluginDeveloper: 'Example' }
const envelope = (messageType, data, requestID = 'ping') => JSON.stringify({
  apiName: 'VTubeStudioPublicAPI', apiVersion: '1.0', messageType, requestID, data,
})

function fixture() {
  const state = {
    scene: { model: 'one', pose: { x:50, y:50, scale:1, rotation:0 }, items:[], expression:'', motion:'' },
    settings: { width: 1280, height: 720 }, fps: 60, face: false,
    models: [{ id: 'one', name: 'One' }, { id: 'two', name: 'Two' }],
    props: [{ id:'bow', name:'bow.png' }], inputs: ['FaceAngleX', 'EyeOpenLeft'],
    parameters: [{ id: 'ParamAngleX', min:-30, max:30, default:0 }], values: { ParamAngleX: 5 },
    motions: ['Dance'], expressions: ['Happy'],
  }
  let index = 0
  const studio = {
    model(id) { state.scene.model = id },
    pose(patch) { Object.assign(state.scene.pose, patch) },
    expression(name) { state.scene.expression = name },
    motion(name) { state.scene.motion = name },
    addItem(id) {
      const prop = state.props.find(prop => prop.id === id)
      state.scene.items.push({ ...prop, id: 'item' + ++index })
    },
    item(id, patch) { Object.assign(state.scene.items.find(item => item.id === id), patch) },
    removeItem(id) { state.scene.items = state.scene.items.filter(item => item.id !== id) },
  }
  return { state, studio }
}

async function listen(t, setting) {
  const server = createRelay(setting)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const url = 'ws://127.0.0.1:' + server.address().port
  async function open(path = '/', opts = {}) {
    const ws = new WebSocket(url + path, opts)
    t.after(() => ws.terminate())
    await once(ws, 'open')
    return ws
  }
  return { open, url }
}

test('relay restricts origin, host, path, studio count and disabled access', async t => {
  assert.throws(() => createRelay('https://example.com'))
  assert.throws(() => createRelay('http://localhost:4187/'))
  const { open } = await listen(t, 'http://127.0.0.1:9876')
  const trusted = { origin: 'http://127.0.0.1:9876' }
  await assert.rejects(open(), /403/)
  await assert.rejects(open('/studio'), /403/)
  await assert.rejects(open('/studio', { origin }), /403/)
  await open('/studio', trusted)
  await assert.rejects(open('/studio', trusted), /403/)
  await assert.rejects(open('/other'), /403/)
  await assert.rejects(open('/', { origin: 'null' }), /403/)
  await assert.rejects(open('/', { origin: 'http://localhost.evil:4187' }), /403/)
  await assert.rejects(open('/', { headers: { Host: 'remote.test' } }), /403/)
  await open('/', trusted)
  const binary = await open()
  binary.send(Buffer.from('binary'))
  assert.equal((await once(binary, 'close'))[0], 1003)
  const large = await open()
  large.send('X'.repeat(262145))
  assert.equal((await once(large, 'close'))[0], 1009)
})

function confirmDialog(t, answer = true) {
  const previous = globalThis.window
  globalThis.window = { confirm: () => answer }
  t.after(() => { globalThis.window = previous })
}

test('studio and two plugins exchange real frames with isolated authentication, denial and revocation', { timeout: 6000 }, async t => {
  const { open, url } = await listen(t)
  const previous = globalThis.WebSocket
  globalThis.WebSocket = class extends WebSocket {
    constructor(endpoint) {
      assert.equal(endpoint, 'ws://127.0.0.1:8001/studio')
      super(url + '/studio', { origin })
    }
  }
  confirmDialog(t, false)
  const { studio, state } = fixture()
  let connected
  const ready = new Promise(resolve => { connected = resolve })
  const statuses = []
  const bridge = new Bridge(studio, () => state, value => {
    statuses.push(value)
    if (value) connected()
  }, assert.fail)
  t.after(() => { bridge.dispose(); globalThis.WebSocket = previous })
  bridge.setEnabled(true)
  await ready
  const a = await open()
  const b = await open()
  async function send(ws, type, data) {
    const message = once(ws, 'message')
    ws.send(envelope(type, data))
    const result = JSON.parse((await message)[0])
    assert.equal(result.requestID, 'ping')
    assert.equal(result.apiName, 'VTubeStudioPublicAPI')
    assert.ok(result.timestamp > 0)
    return result
  }
  assert.equal((await send(a, 'APIStateRequest')).data.currentSessionAuthenticated, false)
  assert.equal((await send(a, 'CurrentModelRequest')).data.errorID, 8)
  assert.equal((await send(a, 'AuthenticationTokenRequest', plugin)).data.errorID, 50)
  let prompt
  window.confirm = message => { prompt = message; return true }
  const creds = { ...plugin, ...(await send(a, 'AuthenticationTokenRequest', plugin)).data }
  assert.match(prompt, /Test plugin/)
  assert.match(creds.authenticationToken, /^[a-f0-9]{64}$/)
  assert.equal((await send(a, 'CurrentModelRequest')).data.errorID, 8)
  assert.equal((await send(a, 'AuthenticationRequest', creds)).data.authenticated, true)
  assert.equal((await send(a, 'CurrentModelRequest')).data.modelID, 'one')
  assert.equal((await send(b, 'AuthenticationRequest', { ...creds, pluginName:'Other' })).data.authenticated, false)
  assert.equal((await send(b, 'APIStateRequest')).data.currentSessionAuthenticated, false)
  assert.equal((await send(b, 'ModelLoadRequest', { modelID:'two' })).data.errorID, 8)
  const injected = { parameterValues: [{ id:'FaceAngleX', value:24 }] }
  assert.equal((await send(a, 'InjectParameterDataRequest', injected)).messageType, 'InjectParameterDataResponse')
  assert.equal(bridge.sample({ FaceAngleX: 1 }).FaceAngleX, 24)
  const disconnected = once(a, 'close')
  bridge.setEnabled(false)
  await disconnected
  assert.equal(bridge.sample({ FaceAngleX: 1 }).FaceAngleX, 1)
  const reconnected = new Promise(resolve => { connected = resolve })
  bridge.setEnabled(true)
  await reconnected
  const c = await open()
  assert.equal((await send(c, 'AuthenticationRequest', creds)).data.authenticated, false)
  bridge.dispose()
  assert.deepEqual(statuses, [true, false, true, false])
})

function authorized(t) {
  confirmDialog(t)
  const { studio, state } = fixture()
  const api = new Api(studio, () => state)
  const send = (type, data, client = 1) => api.handle(client, envelope(type, data)).data
  const token = send('AuthenticationTokenRequest', plugin)
  for (const client of [1, 2]) {
    assert.equal(send('AuthenticationRequest', { ...plugin, ...token }, client).authenticated, true)
  }
  return { state, api, send }
}

test('injection is atomic, weighted, additive, expires and releases ownership', t => {
  const { api, send } = authorized(t)
  let now = 100
  t.mock.method(performance, 'now', () => now)
  const raw = { FaceAngleX:10, EyeOpenLeft:1 }
  const set = { id:'FaceAngleX', value:30, weight:0.5 }
  const inject = (parameterValues, client = 1, mode = 'set') =>
    send('InjectParameterDataRequest', { mode, parameterValues, faceFound:true }, client)
  assert.equal(inject([set, { id:'__proto__', value:1 }]).errorID, 453)
  assert.equal(inject([{ ...set, weight:2 }]).errorID, 452)
  assert.equal(inject([{ ...set, value:'wrong' }]).errorID, 451)
  assert.deepEqual(api.sample(raw), raw)
  assert.deepEqual(inject([set]), {})
  assert.equal(inject([set], 2).errorID, 454)
  assert.deepEqual(inject([{ ...set, value:2 }], 2, 'add'), {})
  assert.equal(api.sample(raw).FaceAngleX, 22)
  assert.equal(raw.FaceAngleX, 10)
  assert.equal(send('FaceFoundRequest').found, true)
  assert.equal(send('ParameterValueRequest', { name:'FaceAngleX' }).value, 22)
  assert.equal(send('Live2DParameterListRequest').parameters[0].value, 5)
  api.disconnect(2)
  assert.equal(api.sample(raw).FaceAngleX, 20)
  now += 1000
  assert.equal(api.sample(raw).FaceAngleX, 10)
  assert.equal(send('FaceFoundRequest').found, false)
})

test('model control, safe hotkeys, expressions, item ownership and invalid requests', t => {
  const { state, api, send } = authorized(t)
  assert.equal(api.handle(1, '{').data.errorID, 2)
  assert.equal(api.handle(1, envelope('APIStateRequest', {}, 'x'.repeat(65))).data.errorID, 5)
  assert.equal(send('PermissionRequest').errorID, 7)
  assert.equal(send('HotkeyTriggerRequest', { hotkeyID:'camera' }).errorID, 202)
  assert.equal(send('ModelLoadRequest', { modelID:'../file' }).errorID, 152)
  assert.equal(send('ModelLoadRequest', { modelID:'two' }).modelID, 'two')
  assert.equal(send('CurrentModelRequest').modelID, 'two')
  const move = { positionX:0.5, positionY:0.25, rotation:10, size:50, valuesAreRelativeToModel:false, timeInSeconds:0 }
  assert.deepEqual(send('MoveModelRequest', move), {})
  assert.equal(state.scene.pose.x, 75)
  assert.equal(state.scene.pose.y, 37.5)
  assert.equal(state.scene.pose.scale, 2)
  assert.equal(send('CurrentModelRequest').modelPosition.size, 50)
  assert.equal(send('MoveModelRequest', { ...move, size:'bad' }).errorID, 302)
  const [expression] = send('ExpressionStateRequest').expressions
  send('ExpressionActivationRequest', { expressionFile: expression.file, active:true })
  assert.equal(state.scene.expression, 'Happy')
  const motion = send('HotkeysInCurrentModelRequest').availableHotkeys.find(key => key.type === 'TriggerAnimation')
  send('HotkeyTriggerRequest', { hotkeyID:motion.hotkeyID })
  assert.equal(state.scene.motion, 'Dance')
  assert.equal(send('ItemLoadRequest', { fileName:'bow.png', customDataBase64:'AAAA' }).errorID, 9)
  assert.equal(send('ItemLoadRequest', { fileName:'../bow.png' }).errorID, 751)
  const loaded = send('ItemLoadRequest', { fileName:'bow.png', unloadWhenPluginDisconnects:true })
  const item = state.scene.items[0]
  assert.equal(loaded.instanceID, item.id)
  assert.equal(send('ItemListRequest', { includeItemInstancesInScene:true }).itemInstancesInScene[0].fileName, 'bow.png')
  send('ItemMoveRequest', { itemsToMove:[{ itemInstanceID:item.id, positionX:0.8 }] })
  assert.equal(item.x, 90)
  assert.deepEqual(send('ItemUnloadRequest', { unloadAllInScene:true }, 2).unloadedItems, [])
  assert.equal(state.scene.items.length, 1)
  api.disconnect(1)
  assert.equal(state.scene.items.length, 0)
})

test('a timed move uses frame time and stops when the plugin disconnects', t => {
  const { api, state, send } = authorized(t)
  let now = 0
  t.mock.method(performance, 'now', () => now)
  const movement = { positionX: 0.5, timeInSeconds: 1, valuesAreRelativeToModel: true }
  assert.deepEqual(send('MoveModelRequest', movement), {})
  now = 500
  api.sample({})
  assert.equal(state.scene.pose.x, 62.5)
  now = 1000
  api.sample({})
  assert.equal(state.scene.pose.x, 75)
  send('MoveModelRequest', movement)
  api.disconnect(1)
  now = 2000
  api.sample({})
  assert.equal(state.scene.pose.x, 75)
})

test('invalid identities cannot prompt, replacement tokens revoke sessions and prompts are limited', t => {
  const { send } = authorized(t)
  let prompts = 0
  window.confirm = () => { prompts++; return true }
  assert.equal(send('AuthenticationTokenRequest', { ...plugin, pluginName:'Misleading\nmessage' }).errorID, 52)
  assert.equal(prompts, 0)
  const replacement = send('AuthenticationTokenRequest', plugin)
  assert.equal(send('APIStateRequest').currentSessionAuthenticated, false)
  assert.equal(send('APIStateRequest', {}, 2).currentSessionAuthenticated, false)
  assert.equal(send('AuthenticationRequest', { ...plugin, ...replacement }).authenticated, true)
  send('AuthenticationTokenRequest', plugin)
  assert.equal(send('AuthenticationTokenRequest', plugin).errorID, 51)
  assert.equal(prompts, 2)
})

test('custom model inputs respect registered ranges, ownership and session boundaries',t=>{
  confirmDialog(t)
  const {studio,state}=fixture()
  const api=new Api(studio,()=>state)
  const call=(n,type,data)=>api.handle(n,envelope(type+'Request',data))
  for(const n of [1,2]){
    const id={...plugin,pluginName:'Client'+n}
    const auth=call(n,'AuthenticationToken',id).data
    assert.ok(call(n,'Authentication',{...id,...auth}).data.authenticated)
  }
  const channel={parameterName:'JawSlide',min:-2,max:3,defaultValue:.4}
  assert.equal(call(1,'ParameterCreation',{...channel,parameterName:'FaceAngleX'}).messageType,'APIError')
  assert.equal(call(1,'ParameterCreation',{...channel,min:8}).messageType,'APIError')
  assert.equal(call(1,'ParameterCreation',channel).data.parameterName,'JawSlide')
  assert.equal(call(2,'ParameterCreation',channel).messageType,'APIError')
  assert.equal(api.sample({}).JawSlide,.4)
  assert.equal(call(1,'InjectParameterData',{parameterValues:[{id:'JawSlide',value:-1.5}]}).messageType,'InjectParameterDataResponse')
  assert.equal(api.sample({}).JawSlide,-1.5)
  const list=call(1,'InputParameterList').data.customParameters
  assert.deepEqual(list,[{name:'JawSlide',min:-2,max:3,defaultValue:.4,value:-1.5,addedBy:'Client1'}])
  assert.equal(call(2,'ParameterDeletion',channel).messageType,'APIError')
  assert.equal(call(1,'ParameterDeletion',channel).data.parameterName,'JawSlide')
  assert.equal(api.sample({}).JawSlide,undefined)
  call(1,'ParameterCreation',channel)
  api.reset()
  assert.equal(api.channels.size,0)
})
