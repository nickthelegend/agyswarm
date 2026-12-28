import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Engine } from '../src/engine.js'
import { emptyState, save, load } from '../src/storage.js'
import { windowsCommand } from '../src/windows.js'
import type { Profile } from '../src/model.js'

function makeWorker(): Profile {
  return { runner: 'windows', id: '0123456789abcdef', name: 'North', plan: '', models: [], model: '' }
}
test('Windows account changes require an existing Windows worker and explicit consent, even in demo', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'AgySwarm account '))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const state = emptyState()
  const p = makeWorker()
  state.profiles.push(p)
  const app = new Engine(root, state)
  t.after(() => app.close())
  const { id } = p
  for (const action of ['windows-setup', 'windows-remove']) {
    for (const confirmed of [undefined, false, 'true', 1])
      await assert.rejects(app.action(action, { id, confirmed }), /Confirm/)
  }
  for (const action of ['login', 'refresh', 'stop'])
    await assert.rejects(app.action(action, { id }), /Set up this Windows profile/)
  await assert.rejects(app.action('windows-remove', { id, confirmed: true }), /no Windows account/)
  const { id: other } = (await app.action('profile', { runner: 'native', name: 'South' })) as Profile
  await assert.rejects(app.action('windows-setup', { id: other, confirmed: true }), /Windows profile/)
  state.demo = true
  await assert.rejects(app.action('windows-setup', { id, confirmed: true }), /demo/)
})

test('Windows worker metadata cannot select an arbitrary OS user or task path', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'AgySwarm metadata '))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const state = emptyState()
  const p = makeWorker()
  state.profiles.push(p)
  for (const windowsUser of [
    'Administrator',
    'Agy-1234',
    'Agy-' + 'a'.repeat(17),
    'Agy-1234567890abcdef\\x',
  ]) {
    p.windowsUser = windowsUser
    save(root, state)
    assert.throws(() => load(root), /Unexpected state/)
  }
  for (const arg of ['..', 'C:\\Windows', '../1234567890abcdef', '--help'])
    assert.throws(() => windowsCommand(root, 'agy.exe', arg), /task folder/)
  p.windowsUser = 'Agy-1234567890abcdef'
  save(root, state)
  assert.deepEqual(load(root), state)
  p.runner = 'native'
  save(root, state)
  assert.throws(() => load(root), /Unexpected state/)
})

test('a stale or moved Windows session never falls back to the desktop account', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'AgySwarm restore '))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const state = emptyState()
  const p = {
    ...makeWorker(),
    checkedAt: 1,
    models: ['stale'],
    quota: 'old',
    windowsUser: 'Agy-1234567890abcdef',
    remembered: true,
  }
  state.profiles.push(p)
  const app = new Engine(root, state)
  t.after(() => app.close())
  assert.equal(p.checkedAt, undefined)
  assert.deepEqual(p.models, [])
  assert.equal(p.quota, undefined)
  await app.restoreSignIns()
  assert.equal(p.checkedAt, undefined)
  assert.ok(state.profiles[0].error)
  assert.equal(p.remembered, true)
  await assert.rejects(app.action('login', { id: p.id, manual: true }), /browser sign-in/)
  await assert.rejects(app.action('login', { id: p.id, terminal: true }), /browser sign-in/)
})
