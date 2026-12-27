import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as pause } from 'node:timers/promises'
import { emptyState, load, profileDir } from '../src/storage.js'
import { Engine } from '../src/engine.js'
import type { Profile } from '../src/model.js'
import { command, runAgy, type AgyEvent } from '../src/agy.js'
import { hasPrivate, privateRuntime } from '../src/private.js'
import { listExtensions, changeMcp } from '../src/extensions.js'
import { manualLogin } from '../src/signin.js'

// A portable fixture at the Linux transport boundary. Each synthetic browser
// returns to exactly one CLI when its test file appears. No network or account.
const helper = String.raw`
const fs = require('node:fs')
const [root,action,id,nonce,binary,work,job,...args]=process.argv.slice(2)
const session=root+'/'+nonce
const signed = ()=>fs.existsSync(session+'.signed')
const stop = ()=>fs.existsSync(session+'.stop-'+job)
const print = console.log
if(action==='start'){
  fs.writeFileSync(session+'.live','')
  process.stdin.resume()
  process.stdin.on('end',()=>{fs.unlinkSync(session+'.live');process.exit()})
  setInterval(()=>{if(fs.existsSync(session+'.die'))process.exit(1)},50)
  print('AGYSWARM_READY')
} else if(!fs.existsSync(session+'.live'))process.exit(5)
else if(action==='cancel')fs.writeFileSync(session+'.stop-'+job,'')
else if(action==='skills')print('0\ttool-'+id+'\t'+Buffer.from('description: Test tool').toString('base64'))
else if(action!=='cli')process.exit(6)
else if(args[0]==='login' && args.length===1){
  print('https://accounts.google.com/o/oauth2/v2/auth?code=forbidden')
  print('https://accounts.google.com/o/oauth2/v2/auth?redirect_uri=https://example.invalid/')
  process.stdout.write('AGYSWARM_OPEN https://accounts.google.com/o/')
  setTimeout(()=>print('oauth2/v2/auth?state='+nonce+'&redirect_uri=http://localhost:4000/callback'),20)
  setInterval(()=>{if(stop())process.exit(1);if(signed())process.exit(0)},30)
} else if(args[0]==='--help')print(' login  Login\n usage  Usage')
else if(!signed())process.exit(7)
else if(args.join(' ')==='login --status')process.exit(0)
else if(args[0]==='models')print('model-'+id+'  Worker')
else if(args[0]==='usage')print('Quota '+id)
else if(args.join(' ')==='mcp list')print('server-'+id+' stdio enabled private')
else if(args.join(' ')==='mcp disable server-'+id)process.exit(0)
else if(args.includes('--no-server')&&args.includes('--input-format')&&work!=='-'){
  const input=JSON.parse(fs.readFileSync(0,'utf8'))
  if(!input.message.content.startsWith('hello '+id))process.exit(8)
  print(JSON.stringify({event:'result',result:{status:'SUCCESS',response:'reply '+id,usage:{total_tokens:22}}}))
} else process.exit(9)
`

async function until(check: () => Promise<boolean>) {
  for (let i = 0; i < 300; i++) {
    if (await check()) return
    await pause(50)
  }
  assert.fail('Worker state did not settle')
}

test('two browser-only workers isolate login, status, tools, quota and simultaneous turns, then fail closed on exit', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'private workers '))
  const fixture = join(root, 'guest.cjs')
  writeFileSync(fixture, helper)
  const app = new Engine(root, emptyState(), undefined, {
    async dockerStatus() {
      throw Error('must not use Docker')
    },
    async startDockerDesktop() {
      throw Error('must not start Docker')
    },
    async loginTerminal() {
      throw Error('must not launch a terminal')
    },
  })
  t.after(async () => {
    await app.close()
    rmSync(root, { recursive: true, force: true })
  })
  let setup = false
  const starts: string[][] = []
  t.mock.method(privateRuntime, 'prepare', async (base: string, install: boolean) => {
    assert.equal(base, root)
    if (install) setup = true
    if (!setup) throw Error('Setup required')
    return '/verified/agy'
  })
  t.mock.method(privateRuntime, 'command', (_: string, args: string[]) => {
    if (args[0] === 'start') starts.push(args)
    return {
      bin: process.execPath,
      args: [fixture, root, ...args],
      env: { SystemRoot: process.env.SystemRoot },
    }
  })
  const add = async (name: string) => (await app.action('profile', { runner: 'private', name })) as Profile
  const a = await add('First'),
    b = await add('Second')
  const home = (p: Profile) => profileDir(root, p.id)
  const status = async (p: Profile) =>
    (await app.action('login-link', { id: p.id })) as {
      url?: string
      checked?: boolean
      waiting: boolean
      error?: string
    }
  assert.deepEqual(await app.action('private-status', { id: a.id }), {
    platform: process.platform,
    ready: false,
    error: 'Setup required',
  })
  await assert.rejects(app.action('private-setup', { id: a.id }), /Confirm/)
  assert.equal(setup, false)
  await app.action('private-setup', { id: b.id, confirmed: true })
  await assert.rejects(app.action('login', { id: a.id, manual: true }), /browser/)
  await assert.rejects(
    manualLogin(home(a), 'private', () => assert.fail()),
    /AgySwarm/,
  )
  assert.throws(() => command(home(a), 'private'), /ended/)
  const signIn = async (p: Profile) => {
    assert.deepEqual(await app.action('login', { id: p.id }), { mode: 'browser' })
    await until(async () => !!(await status(p)).url)
    const url = new URL((await status(p)).url!)
    const nonce = url.searchParams.get('state')!
    assert.match(nonce, /^[a-f0-9]{32}$/)
    assert.ok(!readFileSync(join(root, 'state.json'), 'utf8').includes(nonce))
    return nonce
  }
  const [first, second] = await Promise.all([a, b].map(signIn))
  assert.notEqual(first, second)
  assert.notEqual(starts[0][1], starts[1][1])
  await app.action('cancel-login', { id: a.id })
  assert.ok(!hasPrivate(home(a)) && !a.checkedAt)
  assert.ok((await status(b)).waiting)
  const fresh = await signIn(a)
  assert.notEqual(fresh, first)
  const complete = async (p: Profile, nonce: string) => {
    const worker = starts.find((args) => args[2] === nonce)![1]
    writeFileSync(join(root, nonce + '.signed'), '')
    await until(async () => !(await status(p)).waiting)
    assert.deepEqual(await status(p), { mode: 'browser', waiting: false, checked: true, error: undefined })
    assert.deepEqual(p.models, ['model-' + worker])
    assert.equal(p.quota, 'Quota ' + worker)
    const catalog = await listExtensions(home(p), 'private', root)
    assert.equal(catalog.servers[0].name, 'server-' + worker)
    assert.equal(catalog.skills[0].name, 'tool-' + worker)
    await changeMcp(home(p), 'private', { op: 'disable', name: 'server-' + worker })
    const cwd = join(home(p), 'worktrees', '1234567890abcdef')
    mkdirSync(cwd, { recursive: true })
    assert.throws(() => command(home(p), 'private', join(root, 'worktrees', '1234567890abcdef')), /checkout/)
    const events: AgyEvent[] = []
    await runAgy({
      home: home(p),
      runner: 'private',
      cwd,
      prompt: 'hello ' + worker,
      mode: 'plan',
      signal: AbortSignal.timeout(10000),
      onEvent: (e) => events.push(e),
    })
    assert.deepEqual(events, [
      { type: 'usage', total: 22 },
      { type: 'text', text: 'reply ' + worker },
    ])
  }
  await Promise.all([complete(a, fresh), complete(b, second)])
  const saved = load(root)
  await app.action('stop', { id: a.id })
  assert.ok(!a.checkedAt && !a.quota && !hasPrivate(home(a)))
  assert.ok(b.checkedAt && hasPrivate(home(b)))
  writeFileSync(join(root, second + '.die'), '')
  await until(async () => !b.checkedAt)
  assert.match(b.error!, /ended/)
  assert.throws(() => command(home(b), 'private'), /ended/)
  await app.close()
  const reopened = new Engine(root, saved)
  assert.ok(saved.profiles.every((p) => !p.checkedAt && !p.models.length && !p.quota))
  await reopened.close()
  assert.ok(!existsSync(join(home(b), 'agent.lock')))
})
