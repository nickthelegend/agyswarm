import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as sleep } from 'node:timers/promises'
import { Engine } from '../src/engine.js'
import { emptyState, load, profileDir } from '../src/storage.js'
import type { Profile } from '../src/model.js'

// Exercise the real subprocess lifecycle without logging in or launching a browser.
// Platform-independent spawn/stdio assertions live in signin.test.ts.
const posix = { skip: process.platform === 'win32' && 'POSIX CLI fixture' }
async function fixture(t: TestContext, behavior: string, modern = true) {
  const root = mkdtempSync(join(tmpdir(), 'agy login browser '))
  const previous = process.env.AGYSWARM_AGY_BIN
  const bin = join(root, 'test agy')
  writeFileSync(
    bin,
    `#!/bin/sh
echo "$*" >> "$HOME/calls"
case "$*" in
  --help) echo '  ${modern ? 'login    Google' : 'agent   List agents'}'
          echo '  usage    Show quota' ;;
  login) echo 'https://accounts.google.com/never-save-this' >&2; ${behavior} ;;
  'login --status') test -f "$HOME/signed" ;;
  models) test -f "$HOME/empty-models" || echo 'gemini-sample  Sample' ;;
  usage*) test -f "$HOME/quota" && cat "$HOME/quota" ;;
  *) exit 7 ;;
esac
`,
    { mode: 0o700 },
  )
  process.env.AGYSWARM_AGY_BIN = bin
  let app = new Engine(root, emptyState())
  const restart = async () => {
    await app.close()
    app = new Engine(root, load(root), async () => assert.fail('Unexpected model turn on restart'))
    return app
  }
  t.after(async () => {
    await app.close()
    if (previous === undefined) delete process.env.AGYSWARM_AGY_BIN
    else process.env.AGYSWARM_AGY_BIN = previous
    rmSync(root, { recursive: true, force: true })
  })
  const p = (await app.action('profile', { runner: 'native', name: 'Local' })) as Profile
  const id = p.id
  const home = profileDir(root, id)
  const status = async () =>
    (await app.action('login-link', { id })) as { waiting: boolean; error?: string; checked?: boolean }
  const calls = () => (existsSync(join(home, 'calls')) ? readFileSync(join(home, 'calls'), 'utf8') : '')
  const finish = async () => {
    for (let i = 0; i < 140 && (await status()).waiting; i++) await sleep(40)
    assert.equal((await status()).waiting, false)
    assert.ok(!existsSync(join(home, 'agent.lock')))
    assert.doesNotMatch(readFileSync(join(root, 'state.json'), 'utf8'), /never-save-this/)
    return status()
  }
  return { app, id, home, p, status, calls, finish, root, restart }
}

test(
  'native Google sign-in is exclusive and checks status and models even after the tab closes',
  posix,
  async (t) => {
    const { app, id, status, calls, finish, p } = await fixture(t, 'touch "$HOME/signed"')
    assert.deepEqual(await app.action('login', { id }), { mode: 'browser' })
    assert.equal((await status()).waiting, true)
    await assert.rejects(app.action('login', { id }), /finish/)
    const result = await finish()
    assert.ok(result.checked && !result.error)
    assert.deepEqual(p.models, ['gemini-sample'])
    assert.ok(p.checkedAt && !p.error)
    assert.match(calls(), /^--help\nlogin\n--help\nlogin --status\nmodels\n/)
    assert.ok(p.quotaError)
  },
)

test('exit zero from login cannot mark a signed-out CLI as ready', posix, async (t) => {
  const { app, id, calls, finish, p } = await fixture(t, 'exit 0')
  await app.action('login', { id })
  assert.match((await finish()).error!, /Sign in to Google/)
  assert.deepEqual(p.models, [])
  assert.doesNotMatch(calls(), /models/)
})

test('cancel and shutdown stop pending browser sign-ins and release the worker', posix, async (t) => {
  const { app, id, home, finish, calls, p } = await fixture(t, 'exec sleep 60')
  await app.action('login', { id })
  for (let i = 0; i < 100 && !calls().includes('login\n'); i++) await sleep(30)
  assert.match(calls(), /login\n/)
  await app.action('cancel-login', { id })
  await finish()
  assert.ok(!p.checkedAt)
  await app.action('login', { id })
  await app.close()
  assert.ok(!existsSync(join(home, 'agent.lock')))
})

test(
  'a legacy CLI offers an actionable fallback and never starts an interactive session in the background',
  posix,
  async (t) => {
    const { app, id, calls, finish } = await fixture(t, 'exit 1', false)
    await app.action('login', { id })
    assert.match((await finish()).error!, /System check/)
    assert.equal(calls(), '--help\n')
  },
)

test(
  'restart clears native readiness before reporting a silent check and keeps work paused',
  posix,
  async (t) => {
    const { p, root, home, id, restart, calls, status, app } = await fixture(t, 'exit 81')
    Object.assign(p, { checkedAt: 1, models: ['old'], quota: 'stale', paused: true })
    mkdirSync(home, { recursive: true })
    writeFileSync(join(home, 'signed'), '')
    writeFileSync(join(home, 'quota'), 'Fresh quota')
    app.state.tasks.push({
      agent: id,
      id: 'pending',
      title: 'Do not start',
      project: 'project',
      mode: 'plan',
      effort: '',
      createdAt: 1,
      status: 'queued',
      dependsOn: [],
      turns: [{ text: '', prompt: 'Do not send', model: '' }],
    })
    const reopened = await restart()
    const worker = reopened.state.profiles[0]
    assert.ok(!worker.checkedAt && !worker.models.length && !worker.quota)
    assert.ok(!load(root).profiles[0].checkedAt)
    assert.equal(calls(), '')
    const checking = reopened.restoreSignIns()
    assert.deepEqual(await status(), { mode: 'browser', restoring: true, waiting: true })
    await assert.rejects(reopened.action('login', { id }), /finish/)
    await Promise.all([checking, reopened.restoreSignIns()])
    await reopened.restoreSignIns()
    assert.equal(calls(), '--help\nlogin --status\nmodels\n--help\nusage\n')
    assert.deepEqual(worker.models, ['gemini-sample'])
    assert.equal(worker.quota, 'Fresh quota')
    assert.ok(worker.checkedAt && worker.checkedAt > 1 && !worker.error)
    assert.ok(worker.paused && reopened.state.paused)
    assert.equal(reopened.state.tasks[0].status, 'queued')
    assert.ok((await status()).checked)
    assert.ok(!existsSync(join(home, 'agent.lock')))
    assert.equal(load(root).profiles[0].checkedAt, worker.checkedAt)
  },
)

for (const signedIn of [false, true]) {
  test(
    'native restart rejects ' +
      (signedIn ? 'an empty model catalog' : 'an expired sign-in') +
      ' without OAuth',
    posix,
    async (t) => {
      const { p, root, home, restart, calls, status } = await fixture(t, 'exit 82')
      Object.assign(p, { checkedAt: 1, models: ['old'], quota: 'stale', quotaError: 'old error' })
      if (signedIn) {
        mkdirSync(home, { recursive: true })
        writeFileSync(join(home, 'signed'), '')
        writeFileSync(join(home, 'empty-models'), '')
      }
      const reopened = await restart()
      await reopened.restoreSignIns()
      const result = await status()
      assert.ok(!result.waiting && !result.checked)
      assert.match(result.error!, signedIn ? /No models/ : /Sign in to Google/)
      assert.equal(calls(), '--help\nlogin --status\n' + (signedIn ? 'models\n' : ''))
      const saved = load(root).profiles[0]
      assert.ok(!saved.checkedAt && !saved.models.length && !saved.quota && !saved.quotaError)
      assert.equal(saved.error, result.error)
      assert.ok(!existsSync(join(home, 'agent.lock')))
    },
  )
}

test('startup skips never-checked native workers and leaves unrelated Docker accounts alone', async (t) => {
  const { app, restart, calls, status, root } = await fixture(t, 'exit 83')
  const other = (await app.action('profile', { runner: 'docker', name: 'Unrelated' })) as Profile
  Object.assign(other, { checkedAt: 1, models: ['cached'] })
  const reopened = await restart()
  await reopened.restoreSignIns()
  assert.deepEqual(await status(), { waiting: false })
  assert.equal(calls(), '')
  assert.equal(reopened.state.profiles[1].checkedAt, 1)
  assert.deepEqual(reopened.state.profiles[1].models, ['cached'])
  assert.ok(!existsSync(profileDir(root, other.id)))
})

test('a busy native worker stays offline and keeps the other process’s lock during restart', async (t) => {
  const { p, home, restart, calls, status } = await fixture(t, 'exit 84')
  Object.assign(p, { checkedAt: 1, models: ['old'], quota: 'stale' })
  mkdirSync(home, { recursive: true })
  const lock = join(home, 'agent.lock')
  writeFileSync(lock, String(process.pid))
  const reopened = await restart()
  await reopened.restoreSignIns()
  const worker = reopened.state.profiles[0]
  assert.ok(!worker.checkedAt && !worker.quota && !worker.models.length && worker.error)
  assert.deepEqual(await status(), { waiting: false })
  assert.equal(calls(), '')
  assert.equal(readFileSync(lock, 'utf8'), String(process.pid))
})
