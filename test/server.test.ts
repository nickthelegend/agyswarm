import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, existsSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Engine } from '../src/engine.js'
import { emptyState, load, lock } from '../src/storage.js'
import { sampleState } from '../src/demo.js'
import { serve } from '../src/server.js'

function temp(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'agyswarm-server-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
async function fixture(t: TestContext, demo = false) {
  const dir = temp(t)
  const engine = new Engine(dir, demo ? sampleState() : emptyState())
  const app = await serve(engine)
  t.after(() => app.close())
  const url = new URL(app.url)
  const key = new URLSearchParams(url.hash.slice(1)).get('key')!
  const headers = { authorization: 'Bearer ' + key, 'content-type': 'application/json' }
  const post = (action: string, body: unknown, extra = {}) =>
    fetch(url.origin + '/api/' + action, {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { ...headers, ...extra },
    })
  const state = () => fetch(url.origin + '/api/state', { headers }).then((r) => r.json())
  return { dir, engine, url, key, post, state }
}

test('the GUI and API stay on loopback with a private launch key', async (t) => {
  const { url, post, state, key } = await fixture(t)
  assert.equal(url.hostname, '127.0.0.1')
  assert.equal((await fetch(url.origin + '/api/state')).status, 401)
  assert.equal(
    (await post('profile', { name: 'Wrong', runner: 'docker' }, { origin: 'https://example.org' })).status,
    403,
  )
  assert.equal(
    (await post('profile', { name: 'Wrong', runner: 'docker' }, { authorization: 'Bearer wrong' })).status,
    401,
  )
  assert.equal(
    (await post('profile', { name: 'Wrong', runner: 'docker' }, { 'content-type': 'text/plain' })).status,
    400,
  )
  assert.deepEqual(await state(), emptyState())
  const home = await fetch(url.origin)
  assert.equal(home.status, 200)
  assert.match(home.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/)
  assert.ok(!(await home.text()).includes(key))
  assert.equal((await fetch(url.origin + '/state.json')).status, 404)
  assert.equal((await fetch(url.origin + '/src/cli.js')).status, 404)
})
test('profile names and plans persist, sign-in is required, and account choices are explicit', async (t) => {
  const { dir, post, state } = await fixture(t)
  const p = await (await post('profile', { runner: 'native', name: 'Local' })).json()
  assert.ok(p.id)
  assert.equal((await post('profile', { runner: 'native', name: 'Other' })).status, 400)
  assert.equal((await post('profile', { runner: 'test', name: 'Invalid' })).status, 400)
  assert.equal((await post('profile', { runner: 'docker', name: 'Personal' })).status, 200)
  assert.equal(
    (await post('profile', { id: p.id, name: 'Work', runner: 'docker', model: 'gemini', plan: 'Pro' }))
      .status,
    200,
  )
  const result = await state()
  assert.equal(result.profiles[0].name, 'Work')
  assert.equal(result.profiles[0].runner, 'native')
  assert.equal(result.profiles[0].checkedAt, undefined)
  assert.deepEqual(result, load(dir))
})
test('demo mode never signs in, launches a real worker or writes state', async (t) => {
  const { engine, dir, state, post } = await fixture(t, true)
  const { projects, profiles } = await state()
  assert.equal((await post('login', { id: profiles[0].id })).status, 200)
  const workers = profiles.slice(2).map((p: { id: string }) => ({ agent: p.id }))
  assert.equal((await post('chat', { project: projects[0].id, text: 'hello', workers })).status, 200)
  await engine.idle()
  assert.ok((await state()).messages.at(-1).text.includes('Demo response'))
  assert.equal(existsSync(join(dir, 'state.json')), false)
})
test('a second app cannot write over the first app state', (t) => {
  const root = temp(t)
  const release = lock(root)
  assert.throws(() => lock(root), /busy/)
  release()
  writeFileSync(join(root, 'state.json'), 'broken')
  assert.throws(() => load(root))
})
