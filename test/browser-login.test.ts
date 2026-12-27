import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as sleep } from 'node:timers/promises'
import { Engine } from '../src/engine.js'
import { emptyState, profileDir } from '../src/storage.js'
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
  models) echo 'gemini-sample  Sample' ;;
  usage*) exit 1 ;;
  *) exit 7 ;;
esac
`,
    { mode: 0o700 },
  )
  process.env.AGYSWARM_AGY_BIN = bin
  const app = new Engine(root, emptyState())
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
  return { app, id, home, p, status, calls, finish }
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
