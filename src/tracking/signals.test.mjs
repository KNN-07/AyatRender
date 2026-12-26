import test from 'node:test'
import assert from 'node:assert/strict'
import { faceSignals, handSignals, relativeFace, voiceLevel, voiceShapes } from './signals.ts'

function face(shapes = { jawOpen: 0 }, yaw = 0) {
  const c = Math.cos(yaw), s = Math.sin(yaw)
  return faceSignals({
    facialTransformationMatrixes: [{ data: [c,0,-s,0, 0,1,0,0, s,0,c,0, 10,-5,-50,1] }],
    faceBlendshapes: [{ categories: Object.entries(shapes).map(([categoryName, score]) => ({ categoryName, score })) }],
  })
}

test('head pose uses column-major translation and signed angle degrees', () => {
  const raw = face(undefined, Math.PI / 6)
  assert.ok(Math.abs(raw.FaceAngleX - 30) < 1e-6)
  assert.equal(raw.FacePositionX, 0.5)
  assert.equal(raw.FacePositionY, -0.25)
  assert.equal(raw.FacePositionZ, 0)
  assert.equal(faceSignals({ facialTransformationMatrixes: [], faceBlendshapes: [] }), null)
})

test('raw expressions survive normalization and calibration', () => {
  const raw = face({ jawOpen: 0.85, eyeBlinkLeft: 1, eyeLookOutLeft: 0.9, eyeLookInRight: 0.9 })
  const values = relativeFace(raw)
  assert.equal(values.MouthOpen, 1)
  assert.equal(values.EyeOpenLeft, 0)
  assert.equal(values.EyeOpenRight, 1)
  assert.equal(values.EyeLeftX, 1)
  assert.equal(values.EyeRightX, 1)
  const calibrated = relativeFace(raw, raw)
  assert.equal(calibrated.EyeLeftX, 0)
  assert.equal(calibrated.FacePositionX, 0)
  assert.equal(calibrated.jawOpen, 0.85)
  assert.equal(calibrated.eyeBlinkLeft, 1)
  assert.equal(raw.EyeLeftX, 1.8)
  assert.equal(relativeFace({ ...raw, FaceAngleZ: -179 }, { ...raw, FaceAngleZ: 179 }).FaceAngleZ, 2)
})

test('hands report separate side, position, curl and distance values', () => {
  const hand = x => Array.from({ length: 21 }, (_, i) => ({ x, y: 0.6 - 0.02 * i, z: 0 }))
  const points = [hand(0.75), hand(0.25)]
  points[1][8].y = points[1][6].y
  const values = handSignals({
    landmarks: points, worldLandmarks: points,
    handedness: [[{ categoryName: 'Left' }], [{ categoryName: 'Right' }]],
  }, 1)
  assert.equal(values.BothHandsFound, 1)
  assert.equal(values.HandDistance, 0.5)
  assert.equal(values.HandLeftPositionX, 5)
  assert.equal(values.HandRightPositionX, 5)
  assert.equal(values.HandLeftOpen, 1)
  assert.equal(values.HandRightFinger_2_Index, 0)
  assert.equal(values.HandRightOpen, 0.8)
  assert.deepEqual(handSignals({ landmarks: [] }, 1), { HandLeftFound: 0, HandRightFound: 0, BothHandsFound: 0 })
})

test('voice activity gates quiet noise, attacks quickly and decays consistently across frame rates', () => {
  const wave = new Float32Array(1024)
  assert.equal(voiceLevel(wave.fill(0.002), 0, 100), 0)
  const level = voiceLevel(wave.fill(0.5), 0, 50)
  assert.ok(level > 0.8 && level <= 1)
  wave.fill(0)
  const first = voiceLevel(wave, level, 50)
  assert.ok(first > 0 && first < level)
  assert.ok(Math.abs(voiceLevel(wave, first, 50) - voiceLevel(wave, level, 100)) < 1e-6)
  assert.equal(voiceLevel(wave, level, 1000), 0)
})

test('visemes follow synthetic formants and sum to one including silence', () => {
  const db = new Float32Array(512).fill(-Infinity)
  assert.equal(voiceShapes(db, 48000, 0).VoiceSilence, 1)
  const vowels = { A: [810, 1250], E: [520, 1900], I: [290, 2400], O: [530, 940], U: [300, 870] }
  for (const [vowel, peaks] of Object.entries(vowels)) {
    db.fill(-Infinity)
    for (const hz of peaks) db[Math.round(hz * 1024 / 48000)] = -24
    const shapes = voiceShapes(db, 48000, 0.6)
    const scores = Object.keys(vowels).map(key => shapes['Voice' + key])
    assert.equal(shapes['Voice' + vowel], Math.max(...scores))
    assert.ok(Math.abs(scores.reduce((sum, v) => sum + v, shapes.VoiceSilence) - 1) < 1e-6)
  }
})
