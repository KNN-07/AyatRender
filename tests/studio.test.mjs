import assert from 'node:assert/strict'
import test from 'node:test'
import {
  autoMapping,
  adjustInputs,
  applyExpression,
  defaultScene,
  defaultSettings,
  drive,
  idleInputs,
  motionPose,
} from '../src/animation.ts'
import { packScene, unpackScene } from '../src/scenes.ts'
import { importFiles } from '../src/assets.ts'
import { zipSync } from 'fflate'

test('automatic mapping respects asymmetric ranges and manual overrides', () => {
  const parameters = [
    { id: 'ParamAngleX', min: -30, max: 30, default: 0 },
    { id: 'ParamEyeLOpen', min: 0, max: 1.25, default: 1 },
    { id: 'ParamMouthForm', min: -1, max: 1, default: 0 },
    { id: 'ParamClaw', min: -1, max: 1, default: 0.75 },
  ]
  const maps = autoMapping(parameters, [])
  const inputs = { FaceAngleX: -15, EyeOpenLeft: 1, MouthSmile: 0 }
  const run = () => ({ ...drive(parameters, maps, inputs, {}, {}, 0.016, 0) })
  assert.deepEqual(run(), { ParamAngleX: -15, ParamEyeLOpen: 1, ParamMouthForm: 0, ParamClaw: 0.75 })
  maps.ParamEyeLOpen.manual = -1
  maps.ParamAngleX.low = 30
  maps.ParamAngleX.high = -30
  assert.equal(run().ParamEyeLOpen, 0)
  assert.equal(run().ParamAngleX, 15)
  maps.ParamAngleX.input = 'CustomX'
  const pose = drive(parameters, maps, { CustomX: 50 }, { CustomX: [0, 100] }, {}, 0.016, 0)
  assert.equal(pose.ParamAngleX, 0)
  applyExpression('Wink', pose)
  assert.equal(pose.ParamMouthForm, 1)
})

test('side-specific inputs mirror, mic gain drives opening, and a nod returns to rest', () => {
  const inputs = {
    ...idleInputs(1, defaultSettings, 0, 0),
    VoiceVolume: 0.68,
    EyeOpenLeft: 0.1,
    FaceAngleX: 16,
  }
  adjustInputs(inputs, { ...defaultSettings, mirrorTracking: true }, motionPose('Nod', 0))
  assert.equal(inputs.MouthOpen, 0.68)
  assert.equal(inputs.EyeOpenRight, 0.1)
  assert.equal(inputs.FaceAngleX, -16)
  assert.equal(motionPose('Nod', 1.6).rise, 0)
  assert.ok(motionPose('Nod', 0.4).rise > 0)
})

test('scene import rebinds only trusted local artwork and refuses invalid settings', () => {
  const library = {
    models: [{ id: 'kiko' }],
    backgrounds: [{ id: 'apricot' }],
    props: [{ id: 'crown', name: 'Crown', thumb: 'local' }],
  }
  const item = {
    ...defaultScene.pose,
    assetId: 'crown',
    id: 'a',
    name: 'Crown',
    opacity: 0.8,
    thumb: 'foreign',
    hidden: false,
    pinned: true,
    behind: false,
  }
  const original = { ...defaultScene, items: [item] }
  const packed = packScene(original)
  assert.equal(packed.items[0].thumb, undefined)
  assert.equal(unpackScene(original, library).items[0].thumb, 'local')
  assert.throws(() => unpackScene({ ...packed, model: 'https://external' }, library))
  assert.throws(() => unpackScene({ ...packed, pose: { ...packed.pose, scale: 0 } }, library))
  assert.throws(() => unpackScene({ ...packed, items: [item, item] }, library))
})

test('archive import keeps relative paths and excludes metadata, traversal and unrelated content', async () => {
  const u8 = new Uint8Array([1, 2, 3])
  const zip = zipSync({
    'folder/Kit.model3.json': u8,
    'folder/kit.moc3': u8,
    'folder/d/tex.png': u8,
    '__MACOSX/bad.aom': u8,
    '../bad.aom': u8,
    'notes.md': u8,
  })
  const { name, files } = await importFiles([new File([zip], 'Kit.zip')])
  assert.equal(name, 'Kit')
  assert.deepEqual(
    files.map((f) => f.name),
    ['folder/Kit.model3.json', 'folder/kit.moc3', 'folder/d/tex.png'],
  )
  await assert.rejects(() => importFiles([new File([u8], 'model.moc3')]), /entire folder/)
})
