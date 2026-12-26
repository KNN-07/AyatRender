import type { Pose, Studio, StudioState } from '../contract.ts'
import { ApiError, check, object, randomID, type Data } from './protocol.ts'
import { expressionFile, hotkeys, Items, modelTarget, position } from './scene.ts'
import { Signals } from './signals.ts'

const apiName = 'VTubeStudioPublicAPI'
const apiVersion = '1.0'
const vTubeStudioVersion = '0.1.0'

function pluginLabel(label: unknown): label is string {
  return (
    typeof label === 'string' &&
    label.trim().length >= 3 &&
    label.length <= 32 &&
    !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(label)
  )
}

export class Api {
  private studio: Studio
  private getState: () => StudioState
  get channels() {
    return this.signals.channels
  }
  private started = performance.now()
  private prompts: number[] = []
  private tokens = new Map<string, string>()
  private sessions = new Map<number, string>()
  private items = new Items()
  private signals = new Signals()
  private lastLoad = -Infinity
  private move?: {
    client: number
    model: string
    start: number
    from: Pose
    target: Partial<Pose>
    duration: number
  }

  constructor(studio: Studio, getState: () => StudioState) {
    this.studio = studio
    this.getState = getState
  }

  disconnect(client: number) {
    this.sessions.delete(client)
    this.signals.disconnect(client)
    if (this.move?.client === client) this.move = undefined
    this.items.disconnect(this.studio, client)
  }

  reset() {
    for (const client of this.sessions.keys()) this.disconnect(client)
    this.tokens.clear()
    this.signals = new Signals()
  }

  sample(inputs: Record<string, number>) {
    const move = this.move
    if (move) {
      const t = Math.min(1, (performance.now() - move.start) / move.duration)
      const state = this.getState()
      if (state.scene.model !== move.model || state.scene.pose.locked || state.loading) {
        this.move = undefined
      } else {
        const patch: Partial<Pose> = {}
        for (const key of ['x', 'y', 'scale', 'rotation'] as const) {
          const end = move.target[key]
          if (end !== undefined) patch[key] = move.from[key] * (1 - t) + end * t
        }
        if (t === 1) this.move = undefined
        this.studio.pose(patch)
      }
    }
    return this.signals.sample(inputs)
  }

  handle(client: number, text: string) {
    let requestID = ''
    const response = (messageType: string, data: object) => ({
      apiName,
      apiVersion,
      requestID,
      timestamp: Date.now(),
      messageType,
      data,
    })
    try {
      const request: unknown = JSON.parse(text)
      check(object(request), 2, 'Expected a JSON object.')
      const { messageType, data = {} } = request
      const id = request.requestID === undefined ? randomID() : request.requestID
      check(typeof id === 'string' && /^[ -~]{1,64}$/.test(id), 5, 'Invalid request ID.')
      requestID = id
      check(request.apiName === apiName, 3, 'Invalid API name.')
      check(request.apiVersion === apiVersion, 4, 'Invalid API version.')
      check(typeof messageType === 'string' && messageType.endsWith('Request'), 6, 'Invalid request type.')
      check(object(data), 2, 'Expected a data object.')
      const result = this.dispatch(client, messageType, data)
      return response(messageType.slice(0, -7) + 'Response', result)
    } catch (error) {
      if (error instanceof ApiError)
        return response('APIError', { errorID: error.errorID, message: error.message })
      if (error instanceof SyntaxError) return response('APIError', { errorID: 2, message: 'Invalid JSON.' })
      return response('APIError', { errorID: 0, message: 'Studio could not process this request.' })
    }
  }

  private authenticate(client: number, issue: boolean, data: Data) {
    const { pluginName, pluginDeveloper, authenticationToken } = data
    check(pluginLabel(pluginName), 52, 'Invalid plugin name.')
    check(pluginLabel(pluginDeveloper), 53, 'Invalid developer name.')
    const key = JSON.stringify([pluginName, pluginDeveloper])
    if (issue) {
      const now = performance.now()
      this.prompts = this.prompts.filter((time) => now - time < 10000)
      check(this.prompts.length < 3 && this.tokens.size < 64, 51, 'Too many token requests.')
      this.prompts.push(now)
      const approved = window.confirm(
        'Allow this local plugin to read tracking data and control models, expressions, motions and items?\n\n' +
          'Plugin: ' +
          pluginName +
          '\nDeveloper: ' +
          pluginDeveloper +
          '\n\nThese names are unverified. Approve only a request you expected. Disable the API to revoke access.',
      )
      check(approved, 50, 'User denied plugin access.')
      const token = randomID()
      for (const [id, name] of this.sessions) if (name === key) this.disconnect(id)
      this.tokens.set(key, token)
      return { authenticationToken: token }
    }
    check(typeof authenticationToken === 'string' && authenticationToken.length, 100, 'Missing token.')
    const authenticated = this.tokens.get(key) === authenticationToken
    if (!authenticated || this.sessions.get(client) !== key) this.disconnect(client)
    if (authenticated) this.sessions.set(client, key)
    return { authenticated, reason: authenticated ? 'Authenticated.' : 'Invalid or expired token.' }
  }

  private dispatch(client: number, type: string, data: Data): object {
    if (type === 'APIStateRequest') {
      return { active: true, vTubeStudioVersion, currentSessionAuthenticated: this.sessions.has(client) }
    }
    if (type === 'AuthenticationRequest' || type === 'AuthenticationTokenRequest') {
      return this.authenticate(client, type === 'AuthenticationTokenRequest', data)
    }
    check(this.sessions.has(client), 8, 'Authenticate before using this request.')
    const s = this.getState()
    const studio = this.studio
    const { model, pose } = s.scene
    const current = !s.loading && s.ready !== false && s.models.find((asset) => asset.id === model)
    const metadata = current ? s.info : undefined
    const info = {
      modelLoaded: !!current,
      modelID: current ? current.id : '',
      modelName: current ? current.name : '',
    }
    switch (type) {
      case 'StatisticsRequest':
        return {
          uptime: Math.floor(performance.now() - this.started),
          framerate: Math.round(s.fps),
          vTubeStudioVersion,
          allowedPlugins: this.tokens.size,
          connectedPlugins: this.sessions.size,
          startedWithSteam: false,
          windowWidth: s.settings.width,
          windowHeight: s.settings.height,
          windowIsFullscreen: false,
        }
      case 'FaceFoundRequest':
        return { found: s.face || !!s.phoneTracking || this.signals.faceFound() }
      case 'ParameterCreationRequest':
        return this.signals.register(this.sessions.get(client)!, data, s.inputs)
      case 'ParameterDeletionRequest':
        return this.signals.remove(this.sessions.get(client)!, data)
      case 'InputParameterListRequest': {
        const all = this.signals.parameters(s.inputs)
        return {
          ...info,
          defaultParameters: all.filter((p) => !this.channels.has(p.name)),
          customParameters: all.filter((p) => this.channels.has(p.name)),
        }
      }
      case 'ParameterValueRequest': {
        const parameter = this.signals.parameters(s.inputs).find((p) => p.name === data.name)
        check(parameter, 500, 'Unknown input.')
        return parameter
      }
      case 'Live2DParameterListRequest':
        return {
          ...info,
          parameters: current
            ? s.parameters.map(({ id, min, max, default: defaultValue }) => ({
                name: id,
                min,
                max,
                defaultValue,
                value: s.values[id] ?? defaultValue,
              }))
            : [],
        }
      case 'InjectParameterDataRequest':
        return this.signals.inject(client, data, s.inputs)
      case 'AvailableModelsRequest':
        return {
          numberOfModels: s.models.length,
          availableModels: s.models.map(({ id, name }) => ({
            modelLoaded: info.modelID === id,
            modelID: id,
            modelName: name,
            vtsModelName: '',
            vtsModelIconName: '',
          })),
        }
      case 'ArtMeshListRequest': {
        const artMeshNames = metadata?.meshes ?? []
        return {
          modelLoaded: !!current,
          artMeshNames,
          numberOfArtMeshNames: artMeshNames.length,
          numberOfArtMeshTags: 0,
          artMeshTags: [],
          numberOfArtMeshGroups: 0,
          artMeshGroups: [],
        }
      }
      case 'CurrentModelRequest':
        return {
          ...info,
          vtsModelName: '',
          vtsModelIconName: '',
          live2DModelName: '',
          modelLoadTime: metadata?.loadTime ?? 0,
          timeSinceModelLoaded: metadata ? Math.floor(performance.now() - metadata.loaded) : 0,
          numberOfLive2DParameters: current ? s.parameters.length : 0,
          numberOfLive2DArtmeshes: metadata?.meshes.length ?? 0,
          hasPhysicsFile: metadata?.physics ?? false,
          numberOfTextures: metadata?.textures ?? 0,
          textureResolution: metadata?.resolution ?? 0,
          modelPosition: current ? position(pose) : { positionX: 0, positionY: 0, rotation: 0, size: 0 },
        }
      case 'ModelLoadRequest': {
        const target = s.models.find((asset) => asset.id === data.modelID)
        check(target, 152, 'Unknown library model.')
        check(!s.loading, 154, 'Studio is busy.')
        check(performance.now() - this.lastLoad >= 2000, 153, 'Please wait before switching models.')
        this.lastLoad = performance.now()
        this.move = undefined
        studio.model(target.id)
        return { modelID: target.id }
      }
      case 'MoveModelRequest': {
        check(current, 300, 'No model loaded.')
        check(!pose.locked, 9, 'The model is locked.')
        const movement = modelTarget(pose, data)
        this.move = undefined
        if (!movement.duration) studio.pose(movement.target)
        else this.move = { ...movement, client, model, start: performance.now(), from: { ...pose } }
        return {}
      }
      case 'HotkeysInCurrentModelRequest':
        check(!data.modelID || data.modelID === info.modelID, 152, 'Only the current model is supported.')
        check(!data.live2DItemFileName, 207, 'Live2D item hotkeys are unavailable.')
        return { ...info, availableHotkeys: current ? hotkeys(s, studio).map((key) => key.info) : [] }
      case 'HotkeyTriggerRequest': {
        check(current, 201, 'No model loaded.')
        const key = hotkeys(s, studio).find(
          (k) => k.info.hotkeyID === data.hotkeyID || k.info.name === data.hotkeyID,
        )
        check(key, 202, 'Unknown or restricted hotkey.')
        if (key.info.type === 'MoveModel') {
          check(!pose.locked, 9, 'The model is locked.')
          this.move = undefined
        }
        key.trigger()
        return { hotkeyID: key.info.hotkeyID }
      }
      case 'ExpressionStateRequest': {
        const names = current
          ? s.expressions.filter(
              (name) =>
                !data.expressionFile ||
                expressionFile(name) === data.expressionFile ||
                name === data.expressionFile,
            )
          : []
        check(!data.expressionFile || names.length, 601, 'Unknown expression.')
        return {
          ...info,
          expressions: names.map((name) => ({
            name,
            file: expressionFile(name),
            active: name === s.scene.expression,
            deactivateWhenKeyIsLetGo: false,
            autoDeactivateAfterSeconds: false,
            secondsRemaining: 0,
            usedInHotkeys: data.details ? [{ name, id: 'expression:' + name }] : [],
            parameters: [],
          })),
        }
      }
      case 'ExpressionActivationRequest': {
        check(current, 652, 'No model loaded.')
        const name = s.expressions.find(
          (name) => expressionFile(name) === data.expressionFile || name === data.expressionFile,
        )
        check(name, 651, 'Unknown expression.')
        check(typeof data.active === 'boolean', 650, 'Expected an active flag.')
        if (data.active !== (s.scene.expression === name)) studio.expression(data.active ? name : '')
        return {}
      }
      case 'ItemListRequest':
        return this.items.list(s, data)
      case 'ItemLoadRequest':
        return this.items.load(studio, this.getState, client, data)
      case 'ItemMoveRequest':
        return this.items.move(studio, s, data)
      case 'ItemUnloadRequest':
        return this.items.unload(studio, s, client, data)
      default:
        throw new ApiError(7, 'Unsupported request.')
    }
  }
}
