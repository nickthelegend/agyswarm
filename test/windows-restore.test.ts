import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { windowsRuntime, type AgyOptions } from '../src/agy.js'
import { Engine } from '../src/engine.js'
import type { Profile, Project, Task } from '../src/model.js'
import { emptyState, load, profileDir } from '../src/storage.js'

// Synthetic CLI at the Windows logon boundary. Every subprocess is Node in a
// private temporary folder. No local users, browser, credentials or model calls.
const mock = String.raw`
const fs = require('node:fs')
const command = process.argv.slice(2).join(' ')
const has = fs.existsSync
fs.appendFileSync('calls', command + '\n')
const offline = () => { console.error('dial tcp: no such host private-detail'); process.exit(1) }
switch (command) {
  case '--help': console.log(' usage  CLI quota'); break
  case 'login --status':
    if (has('offline')) offline()
    if (has('unsigned')) process.exit(1)
    if (has('alpha')) console.error('Signed in as alpha@example.test')
    else if (has('bravo')) console.log('Account: bravo@example.test')
    if (has('launcher')) { console.error('private-detail'); process.exit(125) }
    if (has('failed')) { console.error('private-detail'); process.exit(2) }
    break
  case 'models':
    if (has('warming')) { fs.unlinkSync('warming'); offline() }
    if (has('stale')) process.exit(1)
    console.log('test-model  Mock')
    break
  case 'login':
    fs.rmSync('stale', {force:true})
    fs.rmSync('unsigned',{force:true})
    break
  case 'usage': console.log('Mock quota'); break
  case 'logout': fs.writeFileSync('unsigned',''); break
  default: process.exit(4)
}
`
function setup(t: TestContext, count = 1) {
  const root = mkdtempSync(join(tmpdir(), 'agy windows restore '))
  const file = join(root, 'mock.cjs')
  writeFileSync(file, mock)
  const state = emptyState()
  for (let i = 1; i <= count; i++) {
    const id = String(i).padStart(16, '0')
    mkdirSync(profileDir(root, id), { recursive: true })
    state.profiles.push({
      id,
      name: 'User ' + i,
      runner: 'windows',
      windowsUser: 'Agy-' + id,
      checkedAt: 1,
      remembered: true,
      model: '',
      models: ['old'],
      quota: 'old',
      plan: '',
    })
  }
  const before = process.env.AGYSWARM_AGY_BIN
  process.env.AGYSWARM_AGY_BIN = process.execPath
  t.mock.method(windowsRuntime, 'command', (home: string) => ({
    bin: process.execPath,
    args: [file],
    cwd: home,
    env: { SystemRoot: process.env.SystemRoot },
  }))
  const turns: AgyOptions[] = []
  const engine = new Engine(root, state, async (options) => {
    turns.push(options)
    options.onEvent({ type: 'conversation', id: 'temporary' })
    options.onEvent({ type: 'text', text: 'first answer' })
  })
  t.after(async () => {
    await engine.close()
    if (before === undefined) delete process.env.AGYSWARM_AGY_BIN
    else process.env.AGYSWARM_AGY_BIN = before
    rmSync(root, { recursive: true, force: true, maxRetries: 4 })
  })
  const path = (p: Profile, name: string) => join(profileDir(root, p.id), name)
  const mark = (p: Profile, name: string) => writeFileSync(path(p, name), '')
  const calls = (p: Profile) =>
    existsSync(path(p, 'calls')) ? readFileSync(path(p, 'calls'), 'utf8').trim().split('\n') : []
  const action = (p: Profile, name: string) => engine.action(name, { id: p.id })
  const status = async (p: Profile) =>
    (await action(p, 'login-link')) as { waiting: boolean; checked?: boolean; error?: string }
  return { engine, root, turns, profiles: state.profiles, mark, calls, action, status }
}
async function until(check: () => boolean | Promise<boolean>) {
  const deadline = Date.now() + 15_000
  while (!(await check())) {
    assert.ok(Date.now() < deadline, 'Timed out waiting for the fixture')
    await delay(25)
  }
}

test('quiet Windows restoration retries a transient error and respects a manual check in another startup slot', async (t) => {
  const {
    engine,
    profiles: [a, b, c],
    mark,
    action,
    calls,
  } = setup(t, 3)
  mark(a, 'warming')
  mark(b, 'warming')
  engine.state.paused = true
  const startup = engine.restoreSignIns()
  await action(c, 'refresh')
  assert.ok(c.checkedAt)
  await startup
  await engine.restoreSignIns()
  assert.equal(engine.state.paused, true)
  for (const p of [a, b, c]) {
    assert.ok(p.checkedAt && !p.error && p.remembered)
    assert.equal(p.windowsRestored, p === c ? undefined : 'after-restart')
    assert.equal(p.lastWindowsReadyAt, p.checkedAt)
    assert.deepEqual(p.models, ['test-model'])
    assert.equal(p.quota, 'Mock quota')
    assert.equal(calls(p).filter((cmd) => cmd === 'login --status').length, p === c ? 1 : 2)
    assert.ok(!calls(p).includes('login') && !calls(p).includes('logout'))
  }
})

test('a failed check is not connected and explicit Windows login can repair a stale CLI status', async (t) => {
  const {
    engine,
    root,
    profiles: [a, b],
    mark,
    calls,
    action,
    status,
  } = setup(t, 2)
  mark(a, 'stale')
  mark(b, 'unsigned')
  await engine.restoreSignIns()
  assert.deepEqual(calls(b), ['login --status'])
  assert.match(b.error!, /Sign in to Google/)
  assert.deepEqual(calls(a), ['login --status', 'models'])
  await action(a, 'refresh')
  for (const p of load(root).profiles) {
    assert.equal(p.checkedAt, undefined)
    assert.deepEqual(p.models, [])
    assert.equal(p.quota, undefined)
    assert.equal(p.windowsRestored, undefined)
    assert.ok(p.error && p.remembered)
  }
  await action(a, 'login')
  await until(async () => !(await status(a)).waiting)
  assert.ok((await status(a)).checked && a.checkedAt && !a.error)
  assert.equal(a.windowsRestored, undefined)
  assert.deepEqual(calls(a).slice(-5), ['login', 'login --status', 'models', '--help', 'usage'])
  assert.deepEqual(calls(b), ['login --status'])
})

test('Windows check reports offline separately, and cancellation prevents a background retry', async (t) => {
  const {
    engine,
    profiles: [p],
    mark,
    calls,
    action,
    status,
  } = setup(t)
  mark(p, 'offline')
  await action(p, 'refresh')
  assert.match(p.error!, /connection/)
  assert.doesNotMatch(p.error!, /private-detail|Sign in to Google/)
  assert.equal(p.checkedAt, undefined)
  const startup = engine.restoreSignIns()
  await until(() => calls(p).length === 2)
  await action(p, 'cancel-login')
  await startup
  assert.deepEqual(calls(p), ['login --status', 'login --status'])
  const result = await status(p)
  assert.ok(!result.waiting && !result.checked && !result.error)
  assert.ok(!p.checkedAt && p.remembered)
})

test('Windows follow-ups carry recent task context into a new Windows checkout without a stale CLI ID', async (t) => {
  const {
    engine,
    root,
    profiles: [p],
    turns,
  } = setup(t)
  const cwd = join(root, 'project')
  mkdirSync(cwd)
  const git = (...args: string[]) => execFileSync('git', args, { cwd, stdio: 'pipe' })
  git('init', '-q', '-b', 'main')
  git(
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=test@example.test',
    'commit',
    '--no-gpg-sign',
    '--allow-empty',
    '-qm',
    'Initial',
  )
  const project = (await engine.action('project', { root: cwd })) as Project
  await engine.restoreSignIns()
  const task = (await engine.action('launch', {
    project: project.id,
    workers: [{ agent: p.id }],
    prompt: 'first request',
  })) as Task
  await engine.idle()
  await engine.action('follow', { id: task.id, prompt: 'second request' })
  await engine.idle()
  assert.equal(turns.length, 2)
  assert.equal(turns[1].conversationId, undefined)
  assert.match(turns[1].prompt, /first request.*first answer.*second request/s)
})

test('a Windows status command failure does not imply signed out or expose diagnostics', async (t) => {
  const {
    engine,
    profiles: [p],
    mark,
    calls,
  } = setup(t)
  mark(p, 'failed')
  await engine.restoreSignIns()
  assert.match(p.error!, /Check its profile/)
  assert.doesNotMatch(p.error!, /Sign in to Google|private-detail/)
  assert.deepEqual(calls(p), ['login --status'])
  assert.ok(!p.checkedAt && p.remembered)
})

test('a local Windows launch failure never requests a new Google sign-in', async (t) => {
  const {
    engine,
    profiles: [p],
    mark,
    calls,
  } = setup(t)
  mark(p, 'launcher')
  await engine.restoreSignIns()
  assert.match(p.error!, /Secondary Logon/)
  assert.doesNotMatch(p.error!, /Sign in to Google|private-detail/)
  assert.deepEqual(calls(p), ['login --status'])
  assert.ok(!p.checkedAt && !p.windowsRestored && p.remembered)
})

test('Windows remembers a reported account across relaunches without persisting the address', async (t) => {
  const {
    engine,
    profiles: [a, b],
    root,
    mark,
  } = setup(t, 2)
  mark(a, 'alpha')
  mark(b, 'bravo')
  await engine.restoreSignIns()
  assert.deepEqual([a.windowsIdentity, b.windowsIdentity], ['reported', 'reported'])
  assert.ok(!readFileSync(join(root, 'state.json'), 'utf8').includes('@example.test'))
  await engine.close()
  const next = new Engine(root, load(root))
  try {
    await next.restoreSignIns()
    const [one, two] = next.state.profiles
    assert.deepEqual([one.windowsIdentity, two.windowsIdentity], ['matched', 'matched'])
    mark(two, 'alpha')
    await next.action('refresh', { id: two.id })
    assert.ok(!two.checkedAt && !two.windowsIdentity)
    assert.match(two.error!, /different account/)
    assert.ok(one.checkedAt)
    await next.action('stop', { id: two.id })
    assert.ok(!next.state.windowsAccountTags?.[two.id])
    assert.ok(next.state.windowsAccountTags?.[one.id])
  } finally {
    await next.close()
  }
})

test('two Windows workers cannot both attach to a single reported address', async (t) => {
  const { engine, profiles, mark } = setup(t, 2)
  for (const p of profiles) mark(p, 'alpha')
  await engine.restoreSignIns()
  assert.equal(profiles.filter((p) => p.checkedAt).length, 1)
  assert.match(profiles.find((p) => !p.checkedAt)!.error!, /another worker/)
})
