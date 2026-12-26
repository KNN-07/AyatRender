import type { Asset, Effect, Item, Pose, Scene, StudioState } from './contract.ts'
import { clamp, defaultEffects } from './animation.ts'

export type SavedScene = Asset & { scene: Scene }
export function packScene(scene: Scene) {
  return { ...scene, items: scene.items.map(({ thumb: _, ...item }) => item) }
}

function expect(ok: unknown, reason = 'This file is not a valid AyatRender scene.'): asserts ok {
  if (!ok) throw Error(reason)
}
function pose(p: Pose, isItem = false) {
  expect(
    p && ['x', 'y', 'rotation', 'scale'].every((k) => Number.isFinite(p[k as keyof Pose])) && p.scale > 0,
  )
  return {
    x: clamp(p.x, -200, 300),
    y: clamp(p.y, -200, 300),
    scale: clamp(p.scale, isItem ? 0.02 : 0.1, 4),
    rotation: p.rotation % 360,
    mirror: p.mirror === true,
    locked: p.locked === true,
  }
}
// Only resolve asset IDs already present on this computer. A scene cannot supply
// external URLs, change device settings, or connect to a tracking endpoint.
export function unpackScene(input: Scene, s: Pick<StudioState, 'models' | 'backgrounds' | 'props'>): Scene {
  expect(input && typeof input === 'object' && Array.isArray(input.items) && input.items.length <= 60)
  const { model, background, color, expression, motion } = input
  expect(
    s.models.some((m) => m.id === model),
    'This scene uses a model missing from the local library.',
  )
  expect(
    ['color', 'transparent'].includes(background) || s.backgrounds.some((b) => b.id === background),
    'The scene backdrop is missing from this library.',
  )
  expect(
    typeof expression === 'string' &&
      typeof motion === 'string' &&
      typeof color === 'string' &&
      /^#[a-f\d]{6}$/i.test(color),
  )
  const ids = new Set<string>()
  const puppets = new Set<string>()
  const items: Item[] = input.items.map((i) => {
    const asset = s.props.find((p) => p.id === i.assetId)
    expect(asset, 'The scene uses an item missing from this library.')
    if (asset.id.startsWith('rig:')) puppets.add(asset.id)
    expect(puppets.size <= 3, 'A scene may use up to three distinct live model items.')
    expect(typeof i.id === 'string' && !!i.id && !ids.has(i.id) && Number.isFinite(i.opacity))
    ids.add(i.id)
    return {
      ...asset,
      ...pose(i, true),
      id: i.id,
      assetId: asset.id,
      pinned: i.pinned === true,
      behind: i.behind === true,
      opacity: clamp(i.opacity),
      hidden: i.hidden === true,
    }
  })
  const effects = { ...defaultEffects }
  for (const key of Object.keys(defaultEffects) as Effect[]) {
    const value = input.effects?.[key]
    expect(Number.isFinite(value))
    effects[key] = clamp(
      value,
      key === 'hue' ? -180 : 0,
      key === 'blur' ? 20 : key === 'hue' ? 180 : defaultEffects[key] ? 200 : 100,
    )
  }
  return {
    model,
    background,
    color,
    expression,
    motion,
    loop: input.loop === true,
    items,
    effects,
    pose: pose(input.pose),
  }
}
