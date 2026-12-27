import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { desktopLock, listenForReopen } from '../src/desktop.js'
import { Engine } from '../src/engine.js'
import { serve } from '../src/server.js'
import { emptyState, load, save } from '../src/storage.js'

const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url))
const run = promisify(execFile)

function temp(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'agy desktop test '))
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }))
  const env = { ...process.env, HOME: root, USERPROFILE: root, AGYSWARM_HOME: root }
  return { root, env }
}

test('desktop quit requires a local authenticated POST and explicit confirmation', async (t) => {
  const { root } = temp(t)
  for (const desktop of [false, true]) {
    const engine = new Engine(root, emptyState())
    let stopped = 0
    const app = await serve(engine, 0, desktop ? () => stopped++ : undefined)
    try {
      const { origin, hash } = new URL(app.url)
      const auth = { authorization: 'Bearer ' + hash.slice(5), 'content-type': 'application/json' }
      const request = (body: unknown, extra = {}) =>
        fetch(origin + '/api/quit', {
          method: 'POST',
          headers: { ...auth, ...extra },
          body: JSON.stringify(body),
        })
      const state = await fetch(origin + '/api/state', { headers: auth }).then((r) => r.json())
      assert.equal(state.desktop, desktop || undefined)
      assert.equal(load(root).desktop, undefined)
      assert.equal((await request({ confirmed: true }, { authorization: '' })).status, 401)
      assert.equal((await request({ confirmed: true }, { origin: 'https://example.org' })).status, 403)
      assert.equal((await fetch(origin + '/api/quit', { headers: auth })).status, 405)
      assert.equal((await request({ confirmed: 'true' })).status, desktop ? 400 : 403)
      assert.equal(stopped, 0)
      const response = await request({ confirmed: true })
      assert.equal(response.status, desktop ? 200 : 403)
      if (desktop) assert.deepEqual(await response.json(), { stopping: true })
      assert.equal(stopped, desktop ? 1 : 0)
    } finally {
      await app.close()
    }
  }
})

test('concurrent launches wait for the owner and only request a browser reopen', async (t) => {
  const { root } = temp(t)
  const release = await desktopLock(root, true)
  assert.ok(release)
  let opened = 0
  const other = desktopLock(root, true)
  const close = await listenForReopen(root, () => opened++)
  try {
    assert.equal(await other, undefined)
    assert.equal(opened, 1)
    assert.equal(await desktopLock(root, false), undefined)
    assert.equal(opened, 1)
    assert.doesNotMatch(readFileSync(join(root, 'desktop.pipe'), 'utf8'), /http:|#key=/)
  } finally {
    close()
    release()
  }
  assert.equal(existsSync(join(root, 'desktop.pipe')), false)
  const fresh = await desktopLock(root, true)
  assert.ok(fresh)
  fresh()
})

test(
  'a desktop server survives its second launcher and exits cleanly from the dashboard',
  { timeout: 30000 },
  async (t) => {
    const { root, env } = temp(t)
    const args = [cli, '--desktop', '--no-open', '--home', root, '--port', '0']
    const child = spawn(process.execPath, args, { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    const done = new Promise<number | null>((resolve) => child.once('close', resolve))
    let output = ''
    child.stdout.setEncoding('utf8').on('data', (part) => {
      output += part
    })
    t.after(async () => {
      if (child.exitCode === null) child.kill('SIGKILL')
      await done
    })
    const deadline = Date.now() + 10000
    while (!output.includes('#key=') || !existsSync(join(root, 'desktop.pipe'))) {
      if (Date.now() >= deadline || child.exitCode !== null) assert.fail('Failed to launch the desktop CLI')
      await delay(25)
    }
    const match = output.match(/(http:\/\/127\.0\.0\.1:\d+)\/#key=([a-f0-9]{64})/)
    assert.ok(match)
    const [, origin, key] = match
    const second = await run(process.execPath, args, { env, windowsHide: true, timeout: 8000 })
    assert.equal(second.stdout, '')
    assert.equal(readFileSync(join(root, 'server.lock'), 'utf8'), String(child.pid))
    const response = await fetch(origin + '/api/quit', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
      body: JSON.stringify({ confirmed: true }),
    })
    assert.deepEqual(await response.json(), { stopping: true })
    assert.equal(await done, 0)
    assert.equal(existsSync(join(root, 'server.lock')), false)
    assert.equal(existsSync(join(root, 'desktop.pipe')), false)
    assert.deepEqual(load(root), emptyState())
  },
)

test('the standalone login command cannot select a private worker', async (t) => {
  const { root, env } = temp(t)
  const state = emptyState()
  state.profiles.push({
    id: 'abcdef0123456789',
    runner: 'private',
    name: 'Test',
    model: '',
    models: [],
    plan: '',
  })
  save(root, state)
  await assert.rejects(
    run(process.execPath, [cli, 'login', 'abcdef0123456789'], { env, timeout: 5000, windowsHide: true }),
    /Open this private worker in AgySwarm to sign in/,
  )
  assert.equal(existsSync(join(root, 'profiles')), false)
})
