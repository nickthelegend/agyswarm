import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { setTimeout as pause } from 'node:timers/promises'
import { Engine } from '../src/engine.js'
import { type Profile } from '../src/model.js'
import { hasPrivate, privateCommand, privateRuntime, standaloneRuntime } from '../src/private.js'
import { emptyState, load, profileDir } from '../src/storage.js'

// Only synthetic local markers simulate a remembered account. The guest sees
// its toy unlock value on stdin, never argv or environment. No Windows services,
// network, browser, real CLI or keyring are used even on a Windows test host.
const guest = String.raw`
const fs=require('node:fs')
const id=require('node:path').basename(process.cwd())
const [action,worker,nonce,binary,work,job,...flags]=process.argv.slice(2)
const secret=id.repeat(4)
if([...process.argv,...Object.values(process.env)].some(v=>v.includes(secret)))process.exit(90)
const has=fs.existsSync
if(action==='restore'||action==='remember'){
  const lines=require('node:readline').createInterface({input:process.stdin})
  lines.once('line',line=>{
    if(line!==secret)process.exit(91)
    fs.writeFileSync('live',nonce)
    console.log('AGYSWARM_READY')
  })
  lines.once('close',()=>{fs.rmSync('live',{force:true});process.exit(0)})
}else{
  if(!has('live')||fs.readFileSync('live','utf8')!==nonce)process.exit(92)
  if(action==='cancel'){fs.writeFileSync('cancel','');process.exit(0)}
  if(action!=='cli')process.exit(93)
  // Standalone wraps each flag for the guest's SSH shell.
  const command=flags.map(f=>f.replace(/^'(.*)'$/,'$1')).join(' ')
  fs.appendFileSync('calls',command+'\n')
  if(command==='login --status'){
    console.error('synthetic private transcript')
    process.exit(has('signed')?0:1)
  }else if(command==='login'){
    console.log('AGYSWARM_OPEN https://accounts.google.com/o/oauth2/v2/auth?state='+nonce+'&redirect_uri=http://localhost:4123/callback')
    setInterval(()=>{
      if(has('cancel'))process.exit(1)
      if(has('approve')){fs.writeFileSync('signed','');process.exit(0)}
    },15)
  }else if(!has('signed'))process.exit(94)
  else if(command==='--help')console.log(' login  Login\n usage  Usage')
  else if(command==='logout'){
    if(has('fail-logout'))process.exit(95)
    fs.unlinkSync('signed')
  }else if(command==='models'){
    if(has('fail-models'))process.exit(96)
    console.log('model-'+(has('updated')?'new':'old')+'  Worker')
  }else if(command==='usage')console.log(has('updated')?'Updated quota':'Initial quota')
  else process.exit(97)
}
`

type Status = { waiting: boolean; restoring?: boolean; checked?: boolean; url?: string; error?: string }
function fixture(t: TestContext, state = emptyState()) {
  const root = mkdtempSync(join(tmpdir(), 'synthetic saved worker '))
  const helper = join(root, 'test-guest.cjs')
  writeFileSync(helper, guest)
  const home = (id: string) => profileDir(root, id)
  const attempts: { id: string; create: boolean }[] = []
  const buffers: Buffer[] = []
  const sessions: string[] = []
  const refused = new Set<string>()
  for (const runtime of [privateRuntime, standaloneRuntime]) {
    t.mock.method(runtime, 'prepare', async (base: string, install: boolean) => {
      assert.equal(base, root)
      assert.equal(install, false)
      return '/synthetic/agy'
    })
    t.mock.method(runtime, 'command', (_: string, args: string[]) => {
      if (args[0] === 'remember' || args[0] === 'restore') sessions.push(args[2])
      return { bin: process.execPath, args: [helper, ...args], env: { SystemRoot: process.env.SystemRoot } }
    })
    t.mock.method(runtime, 'unlock', async (folder: string, create: boolean) => {
      const id = basename(folder)
      assert.equal(folder, home(id))
      attempts.push({ id, create })
      if (refused.has(id)) throw new Error('Cannot open synthetic local lock.')
      const bytes = Buffer.from(id.repeat(4))
      buffers.push(bytes)
      return bytes
    })
  }
  let app = new Engine(root, state)
  t.after(async () => {
    try {
      await app.close()
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
  const status = async (id: string) => (await app.action('login-link', { id })) as Status
  const waitFor = async (id: string, ready: (s: Status) => boolean) => {
    for (let i = 0; i < 500; i++) {
      const s = await status(id)
      if (ready(s)) return s
      if (s.error) assert.fail(s.error)
      await pause(30)
    }
    assert.fail('Synthetic session timed out')
  }
  return {
    root,
    home,
    attempts,
    buffers,
    sessions,
    refused,
    status,
    waitFor,
    get app() {
      return app
    },
    async restart() {
      await app.close()
      app = new Engine(root, load(root))
    },
    mark(id: string, name: string) {
      mkdirSync(home(id), { recursive: true })
      writeFileSync(join(home(id), name), '')
    },
    calls(id: string) {
      const file = join(home(id), 'calls')
      return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n') : []
    },
    checkPrivacy() {
      const persisted = readFileSync(join(root, 'state.json'), 'utf8')
      for (const data of [persisted, JSON.stringify(app.state)]) {
        for (const nonce of sessions) assert.ok(!data.includes(nonce))
        for (const { id } of attempts) assert.ok(!data.includes(id.repeat(4)))
        assert.doesNotMatch(data, /accounts\.google\.com|AGYSWARM_OPEN|synthetic private transcript/)
      }
      assert.ok(buffers.every((buffer) => buffer.every((value) => value === 0)))
    },
  }
}

test('remembered Windows worker verifies before becoming ready, restores silently and signs out explicitly', async (t) => {
  const f = fixture(t)
  const profile = (await f.app.action('profile', { runner: 'private', name: 'Work' })) as Profile
  const { id } = profile
  const home = f.home(id)
  await assert.rejects(f.app.action('login', { id, remember: 'yes' }), /keep this sign-in/)
  assert.equal(f.attempts.length, 0)
  assert.deepEqual(await f.app.action('login', { id, remember: true }), { mode: 'browser' })
  const pending = await f.waitFor(id, (s) => !!s.url)
  assert.equal(new URL(pending.url!).searchParams.get('state'), f.sessions[0])
  assert.ok(!profile.checkedAt && !profile.remembered && !load(f.root).profiles[0].remembered)
  f.checkPrivacy()
  f.mark(id, 'approve')
  const result = await f.waitFor(id, (s) => !s.waiting)
  assert.ok(result.checked && !result.url && profile.checkedAt && profile.remembered)
  assert.deepEqual(profile.models, ['model-old'])
  assert.equal(profile.quota, 'Initial quota')
  assert.equal(f.calls(id).filter((c) => c === 'login').length, 1)
  assert.deepEqual(f.attempts, [{ id, create: true }])
  await f.restart()
  const restored = f.app.state.profiles[0]
  assert.ok(restored.remembered && !restored.checkedAt && !restored.quota)
  assert.deepEqual(restored.models, [])
  assert.throws(() => privateCommand(home), /ended/)
  assert.ok(existsSync(join(home, 'signed')))
  const before = f.calls(id).length
  f.mark(id, 'updated')
  const restoring = f.app.restoreSignIns()
  assert.ok((await f.status(id)).restoring)
  await Promise.all([restoring, f.app.restoreSignIns()])
  assert.equal(f.sessions.length, 2)
  assert.notEqual(f.sessions[0], f.sessions[1])
  assert.deepEqual(f.attempts, [
    { id, create: true },
    { id, create: false },
  ])
  const commands = f.calls(id).slice(before)
  assert.equal(commands[0], 'login --status')
  assert.ok(commands.includes('models') && commands.includes('usage') && !commands.includes('login'))
  assert.ok(hasPrivate(home) && restored.checkedAt && restored.remembered)
  assert.deepEqual(restored.models, ['model-new'])
  assert.equal(restored.quota, 'Updated quota')
  assert.equal((await f.status(id)).url, undefined)
  f.checkPrivacy()

  f.mark(id, 'fail-logout')
  await assert.rejects(f.app.action('stop', { id }))
  assert.ok(hasPrivate(home) && restored.remembered && load(f.root).profiles[0].remembered)
  rmSync(join(home, 'fail-logout'))
  await f.app.action('stop', { id })
  assert.equal(f.calls(id).at(-1), 'logout')
  assert.ok(!existsSync(join(home, 'signed')) && !hasPrivate(home))
  assert.ok(!restored.remembered && !restored.checkedAt && !restored.quota)
  assert.equal(load(f.root).profiles[0].remembered, undefined)
  await f.restart()
  await f.app.restoreSignIns()
  assert.equal(f.attempts.length, 2)
  f.checkPrivacy()
})

test('stale login, inaccessible lock and failed model refresh stay offline while a valid Standalone worker restores', async (t) => {
  const state = emptyState()
  state.profiles = ['expired', 'locked', 'unavailable', 'good', 'temporary'].map((name, index): Profile => ({
    name,
    id: String(index + 1).repeat(16),
    runner: name === 'good' ? 'standalone' : 'private',
    remembered: name === 'temporary' ? undefined : true,
    model: '',
    models: ['stale'],
    plan: '',
    quota: 'stale',
    checkedAt: 1,
  }))
  const [expired, locked, unavailable, good, temporary] = state.profiles
  state.tasks.push({
    id: 'queued',
    agent: good.id,
    status: 'queued',
    title: 'Waiting',
    project: 'test',
    mode: 'plan',
    effort: '',
    createdAt: 1,
    dependsOn: [],
    turns: [{ model: '', prompt: 'Never send', text: '' }],
  })
  const f = fixture(t, state)
  assert.ok(state.paused)
  assert.ok(state.profiles.every((p) => !p.checkedAt && !p.models.length && !p.quota))
  f.refused.add(locked.id)
  f.mark(good.id, 'signed')
  f.mark(unavailable.id, 'signed')
  f.mark(unavailable.id, 'fail-models')
  await f.app.restoreSignIns()
  assert.equal(f.attempts.length, 4)
  assert.ok(f.attempts.every((call) => !call.create && call.id !== temporary.id))
  assert.deepEqual(f.calls(expired.id), ['login --status'])
  assert.deepEqual(f.calls(locked.id), [])
  assert.ok(f.calls(unavailable.id).includes('models') && !f.calls(unavailable.id).includes('usage'))
  for (const profile of [expired, locked, unavailable]) {
    const { id } = profile
    assert.ok(profile.error && profile.remembered && !profile.checkedAt && !profile.quota)
    assert.deepEqual(profile.models, [])
    assert.ok(!hasPrivate(f.home(id)) && !existsSync(join(f.home(id), 'agent.lock')))
    assert.ok(!f.calls(id).includes('login'))
    const result = await f.status(id)
    assert.ok(!result.waiting && !result.url && !result.checked && result.error)
  }
  assert.ok(good.checkedAt && good.remembered && hasPrivate(f.home(good.id)))
  assert.deepEqual(good.models, ['model-old'])
  assert.ok(state.paused && state.tasks[0].status === 'queued')
  await assert.rejects(f.app.action('stop', { id: expired.id }), /Reconnect/)
  await assert.rejects(f.app.action('login', { id: expired.id, remember: false }), /sign out/)
  await f.app.action('stop', { id: good.id })
  assert.equal(f.calls(good.id).at(-1), 'logout')
  assert.ok(!good.remembered && expired.remembered)
  f.checkPrivacy()
})

test('cancelling a pending remembered sign-in leaves no restart attempt or saved URL', async (t) => {
  const f = fixture(t)
  const { id } = (await f.app.action('profile', { runner: 'private', name: 'Cancel' })) as Profile
  await f.app.action('login', { id, remember: true })
  await f.waitFor(id, (s) => !!s.url)
  await f.app.action('cancel-login', { id })
  const status = await f.status(id)
  assert.ok(!status.url && !status.waiting && !status.checked)
  assert.ok(!hasPrivate(f.home(id)) && !load(f.root).profiles[0].remembered)
  await f.restart()
  await f.app.restoreSignIns()
  assert.deepEqual(f.attempts, [{ id, create: true }])
  f.checkPrivacy()
})
