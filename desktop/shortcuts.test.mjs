import test from 'node:test'
import assert from 'node:assert/strict'
import { accelerator, registerShortcuts, validBindings } from './shortcuts.mjs'

test('only supported modified keys outside common OS shortcuts are eligible', () => {
  for (const key of ['M', 'Shift+1', 'Space', 'Ctrl', 'Alt+Shift', 'Ctrl+Alt+',
    'Ctrl+C', 'Meta+V', 'Alt+F4', 'Ctrl+W', 'Ctrl+Alt+Delete', 'Alt+Tab', 'Meta+L',
    'Ctrl+Ctrl+1', 'Ctrl+Shift+Escape', 'Ctrl+F25', 'Ctrl+1+R', 'Alt+F4\n']) {
    assert.equal(accelerator(key), undefined, key)
  }
  assert.equal(accelerator('Ctrl+Alt+M'), 'Ctrl+Alt+M')
  assert.equal(accelerator('Shift+Meta+F8'), 'Shift+Super+F8')
  assert.equal(accelerator('Alt+9'), 'Alt+9')
  assert.equal(accelerator('Ctrl+Shift+ArrowLeft'), 'Ctrl+Shift+Left')
})

test('denied, duplicate, reserved and failed registrations are reported, bare keys are local', () => {
  const pressed = []
  const calls = []
  const api = { register(key, fn) {
    calls.push(key)
    if (key === 'Alt+1') return false
    if (key === 'Alt+2') throw Error('not supported')
    fn()
    return true
  } }
  const result = registerShortcuts(api, {
    reset: 'M', quit: 'Meta+Q', motion: 'Shift+1', a: 'Alt+1', b: 'Alt+2',
    wink: 'Ctrl+Alt+3', duplicate: 'Ctrl+Alt+3',
  }, id => pressed.push(id))
  assert.deepEqual(calls, ['Alt+1', 'Alt+2', 'Ctrl+Alt+3'])
  assert.deepEqual(pressed, ['wink'])
  assert.deepEqual(result, { active: ['Ctrl+Alt+3'], skipped: ['Meta+Q', 'Alt+1', 'Alt+2', 'Ctrl+Alt+3'] })
})

test('rejects malformed or excessive shortcut IPC', () => {
  for (const data of [[], 'Ctrl+M', null, { a: [] }, { a: 'X'.repeat(41) },
    Object.fromEntries(Array.from({ length: 513 }, (_, i) => [i, '']))]) {
    assert.equal(validBindings(data), false)
  }
  assert.ok(validBindings({ 'expression:Wink': 'Ctrl+Alt+2', mic: '' }))
})
