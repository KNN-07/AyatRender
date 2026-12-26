import type { Item, Pose, Studio, StudioState } from '../contract.ts'
import { between, check, object, type Data } from './protocol.ts'

const limit = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max))

export function position(pose: Pose) {
  return {
    positionX: pose.x / 50 - 1,
    positionY: 1 - pose.y / 50,
    rotation: (pose.rotation % 360 + 360) % 360,
    size: limit(50 * Math.log2(pose.scale), -100, 100),
  }
}

export function modelTarget(pose: Pose, d: Data) {
  const { positionX, positionY, rotation, size, timeInSeconds, valuesAreRelativeToModel: relative } = d
  check(typeof relative === 'boolean' && typeof timeInSeconds === 'number', 301, 'Missing move options.')
  check(between(timeInSeconds, 0, 2), 302, 'Invalid move duration.')
  const target: Partial<Pose> = {}
  if (positionX !== undefined) {
    check(between(positionX, -1000, 1000), 302, 'Invalid X.')
    target.x = limit((relative ? pose.x : 50) + positionX * 50, 0, 100)
  }
  if (positionY !== undefined) {
    check(between(positionY, -1000, 1000), 302, 'Invalid Y.')
    target.y = limit((relative ? pose.y : 50) - positionY * 50, 0, 100)
  }
  if (rotation !== undefined) {
    check(between(rotation, -360, 360), 302, 'Invalid rotation.')
    target.rotation = ((relative ? pose.rotation : 0) + rotation) % 360
  }
  if (size !== undefined) {
    check(between(size, -100, 100), 302, 'Invalid size.')
    target.scale = limit((relative ? pose.scale : 1) * 2 ** (size / 50), 0.25, 4)
  }
  return { target, duration: timeInSeconds * 1000 }
}

const file = (name: string, suffix: string) => name.endsWith(suffix) ? name : name + suffix
export const expressionFile = (name: string) => file(name, '.exp3.json')

// Never forward arbitrary action IDs to Studio.run: that would also expose
// recording, device controls and future actions to untrusted plugins.
export function hotkeys(state: StudioState, studio: Studio) {
  function hotkey(hotkeyID: string, name: string, type: string, file: string, trigger: () => void) {
    return {
      info: { hotkeyID, name, type, file, description: name, keyCombination: [], onScreenButtonID: -1 },
      trigger,
    }
  }
  return [
    ...state.expressions.map(name => hotkey('expression:' + name, name, 'ToggleExpression',
      expressionFile(name), () => studio.expression(state.scene.expression === name ? '' : name))),
    ...state.motions.map(name => hotkey('motion:' + name, name, 'TriggerAnimation',
      file(name, '.motion3.json'), () => studio.motion(name, false))),
    hotkey('reset', 'Reset pose', 'MoveModel', '', () => studio.resetPose()),
    hotkey('mirror', 'Mirror model', 'MoveModel', '', () => studio.pose({ mirror: !state.scene.pose.mirror })),
    hotkey('neutral', 'Clear expression', 'RemoveAllExpressions', '', () => studio.expression('')),
    hotkey('stop', 'Stop motion', 'Unset', '', () => studio.motion('')),
  ]
}

function itemPatch(data: Data) {
  const patch: Partial<Item> = {}
  const { positionX, positionY, size, rotation } = data
  if (positionX !== undefined && positionX !== -1000) {
    check(between(positionX, -1000, 1000), 757, 'Invalid X.')
    patch.x = limit(50 + positionX * 50, 0, 100)
  }
  if (positionY !== undefined && positionY !== -1000) {
    check(between(positionY, -1000, 1000), 757, 'Invalid Y.')
    patch.y = limit(50 - positionY * 50, 0, 100)
  }
  if (size !== undefined && size !== -1000) {
    check(between(size, 0, 1), 757, 'Invalid size.')
    patch.scale = Math.max(0.02, size)
  }
  if (rotation !== undefined && rotation !== -1000) {
    check(between(rotation, -360, 360), 757, 'Invalid rotation.')
    patch.rotation = rotation
  }
  const mirror = data.setFlip === true ? data.flip : data.flipped
  if (mirror !== undefined) {
    check(typeof mirror === 'boolean', 757, 'Invalid flip.')
    patch.mirror = mirror
  }
  return patch
}

function itemType(name: string) {
  const ext = name.split('.').pop()?.toUpperCase()
  return ext === 'PNG' || ext === 'JPG' || ext === 'GIF' ? ext : 'Unknown'
}

const capacity = 60
export class Items {
  private owners = new Map<string, { client: number; temporary: boolean }>()

  list(state: StudioState, data: Data) {
    const items = state.scene.items
    const instances = items.map((item, index) => ({
      fileName: item.name, instanceID: item.id, order: index + 1, type: itemType(item.name),
      flipped: item.mirror, locked: item.locked, pinnedToModel: item.pinned,
      pinnedModelID: item.pinned ? state.scene.model : '', pinnedArtMeshID: '',
      censored: false, smoothing: 0, framerate: 0, frameCount: -1, currentFrame: -1,
      groupName: '', sceneName: '', fromWorkshop: false,
    })).filter(item => (!data.onlyItemsWithFileName || data.onlyItemsWithFileName === item.fileName)
      && (!data.onlyItemsWithInstanceID || data.onlyItemsWithInstanceID === item.instanceID))
    return {
      itemsInSceneCount: items.length, totalItemsAllowedCount: capacity,
      canLoadItemsRightNow: items.length < capacity && !state.loading,
      itemInstancesInScene: data.includeItemInstancesInScene ? instances : [],
      availableSpots: [],
      availableItemFiles: data.includeAvailableItemFiles ? state.props.map(({ name }) => ({
        fileName: name, type: itemType(name), loadedCount: items.filter(item => item.name === name).length,
      })) : [],
    }
  }

  load(studio: Studio, getState: () => StudioState, client: number, data: Data) {
    const state = getState()
    check(!data.customDataBase64, 9, 'Custom item data is disabled.')
    check(!state.loading, 753, 'Studio is busy.')
    const prop = state.props.find(p => p.name === data.fileName)
    check(prop, 751, 'Unknown library item.')
    check(state.scene.items.length < capacity, 754, 'Item limit reached.')
    const patch = itemPatch(data)
    if (data.locked !== undefined) {
      check(typeof data.locked === 'boolean', 757, 'Invalid lock.')
      patch.locked = data.locked
    }
    const prior = new Set(state.scene.items.map(item => item.id))
    for (const id of this.owners.keys()) if (!prior.has(id)) this.owners.delete(id)
    studio.addItem(prop.id)
    const item = getState().scene.items.find(item => !prior.has(item.id))
    check(item, 753, 'Could not add item.')
    this.owners.set(item.id, { client, temporary: data.unloadWhenPluginDisconnects === true })
    studio.item(item.id, patch)
    return { instanceID: item.id, fileName: item.name }
  }

  move(studio: Studio, state: StudioState, data: Data) {
    const entries = data.itemsToMove
    check(Array.isArray(entries) && entries.length > 0 && entries.length <= 64, 757, 'Invalid moves.')
    const moves = entries.map(entry => {
      check(object(entry) && typeof entry.itemInstanceID === 'string', 900, 'Invalid ID.')
      return { itemInstanceID: entry.itemInstanceID, patch: itemPatch(entry) }
    })
    return { movedItems: moves.map(({ itemInstanceID, patch }) => {
      const item = state.scene.items.find(item => item.id === itemInstanceID)
      const success = !!item && !item.locked
      if (success) studio.item(itemInstanceID, patch)
      return { itemInstanceID, success, errorID: success ? -1 : 900 }
    }) }
  }

  unload(studio: Studio, state: StudioState, client: number, data: Data) {
    const { instanceIDs, fileNames, unloadAllInScene, unloadAllLoadedByThisPlugin } = data
    const unloadedItems = []
    for (const item of state.scene.items) {
      if (this.owners.get(item.id)?.client !== client) continue
      if (unloadAllInScene === true || unloadAllLoadedByThisPlugin === true ||
          (Array.isArray(instanceIDs) && instanceIDs.includes(item.id)) ||
          (Array.isArray(fileNames) && fileNames.includes(item.name))) {
        studio.removeItem(item.id)
        this.owners.delete(item.id)
        unloadedItems.push({ instanceID: item.id, fileName: item.name })
      }
    }
    return { unloadedItems }
  }

  disconnect(studio: Studio, client: number) {
    for (const [id, owner] of this.owners) {
      if (owner.client !== client) continue
      this.owners.delete(id)
      if (owner.temporary) studio.removeItem(id)
    }
  }
}
