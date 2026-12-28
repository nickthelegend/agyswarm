import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { healthCheck, managedPath, nativeStatus } from '../src/runtime.js'
import { Engine } from '../src/engine.js'
import { emptyState, load } from '../src/storage.js'
import { sampleState } from '../src/demo.js'

test('system check verifies tool capabilities without asking for account information', async () => {
  const seen: string[] = []
  const probe = async (bin: string, args: string[]) => {
    seen.push(bin + ' ' + args[0])
    if (bin === 'git') return 'git version 2.50.1 (Apple Git-155)'
    if (bin === 'docker') return 'linux 29.5.2'
    if (args[0] === '--help') return '--input-format stream-json --output-format\n login  Sign in'
    return '1.6.4'
  }
  const report = await healthCheck(false, probe, () => 'agy')
  assert.equal(report.demo, false)
  assert.ok(report.checks.every((c) => c.ok && !c.hint))
  assert.deepEqual(
    report.checks.map((c) => c.detail),
    ['2.50.1', '1.6.4', 'linux 29.5.2'],
  )
  assert.deepEqual(seen.sort(), ['agy --help', 'agy --version', 'docker info', 'git --version'])
})
test('older Git, missing agy and Windows container mode provide individual actionable errors', async () => {
  const report = await healthCheck(
    false,
    async (bin) => (bin === 'git' ? 'git version 2.37.4.windows.1' : 'windows 28.4.1'),
    () => {
      throw Error('hidden host-specific diagnostic')
    },
  )
  assert.ok(report.checks.every((c) => !c.ok && c.hint))
  assert.ok(!JSON.stringify(report).includes('hidden'))
  const old = await healthCheck(
    false,
    async (bin, argv) => (argv[0] === '--help' ? '--input-format stream-json --output-format' : '1.5.20'),
    () => 'agy',
  )
  assert.ok(old.checks[1].ok)
  assert.match(old.checks[1].hint!, /Google links/)
})
test('demo checks make no calls and an installation always needs consent outside demo', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'agyswarm-health-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  let called = false
  const report = await healthCheck(true, async () => {
    called = true
    return ''
  })
  assert.ok(report.demo && !called)
  const demo = new Engine(root, sampleState())
  await assert.rejects(demo.action('install-cli', { confirmed: true }), /disabled/)
  await demo.close()
  const real = new Engine(root, emptyState())
  await assert.rejects(real.action('install-cli', {}), /Confirm/)
  await assert.rejects(real.action('install-cli', { confirmed: 'true' }), /Confirm/)
  assert.equal(existsSync(managedPath(root)), false)
  await real.close()
})
test('chat rename is project scoped and durable without changing history or the main chat', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'agyswarm-rename-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const state = emptyState()
  for (const id of ['one', 'two'])
    state.projects.push({ id, name: id, root, branch: 'main', base: 'demo', dirty: false })
  const app = new Engine(root, state)
  const { id } = (await app.action('thread', { project: 'one', title: 'Started' })) as { id: string }
  state.messages.push({
    id: 'sample',
    project: 'one',
    thread: id,
    sender: 'user',
    text: 'Kept',
    time: Date.now(),
  })
  const rename = (project: string, id: string, title: string) =>
    app.action('rename-thread', { project, id, title })
  await assert.rejects(rename('two', id, 'Other'))
  await assert.rejects(rename('one', 'main', 'Other'))
  await assert.rejects(rename('one', id, '  '))
  await assert.rejects(rename('one', id, 'a'.repeat(121)))
  await rename('one', id, '  Updated  ')
  await app.close()
  assert.deepEqual(load(root).threads, [{ id, project: 'one', title: 'Updated' }])
  assert.deepEqual(load(root).messages, state.messages)
})

test('native setup only checks CLI capabilities and never starts a guest or an OAuth flow', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'agy setup '))
  const before = process.env.AGYSWARM_AGY_BIN
  delete process.env.AGYSWARM_AGY_BIN
  t.after(() => {
    if (before !== undefined) process.env.AGYSWARM_AGY_BIN = before
    else delete process.env.AGYSWARM_AGY_BIN
    rmSync(root, { recursive: true, force: true })
  })
  const missing = () => {
    throw new Error('sensitive details')
  }
  const first = await nativeStatus(root, async () => assert.fail(), missing, 'win32', 'x64')
  assert.ok(!first.ready && first.canInstall)
  assert.equal(first.sizeMB, 335)
  assert.doesNotMatch(JSON.stringify(first), /sensitive/)
  const calls: string[] = []
  const ready = await nativeStatus(
    root,
    async (bin, args) => {
      calls.push([bin, ...args].join(' '))
      return ' login    Google\n--input-format stream-json --output-format'
    },
    () => 'agy',
    'win32',
    'x64',
  )
  assert.deepEqual(calls, ['agy --help'])
  assert.deepEqual(ready, { platform: 'win32', ready: true, canInstall: false })
  const older = await nativeStatus(
    root,
    async () => '--input-format stream-json --output-format',
    () => 'agy',
    'win32',
    'arm64',
  )
  assert.ok(!older.ready && older.canInstall && older.sizeMB === 311)
  process.env.AGYSWARM_AGY_BIN = join(root, 'managed-elsewhere')
  const pinned = await nativeStatus(root, async () => assert.fail(), missing, 'win32', 'arm64')
  assert.ok(!pinned.ready && !pinned.canInstall)
  const app = new Engine(root, emptyState())
  const p = (await app.action('profile', { runner: 'standalone', name: 'VM' })) as { id: string }
  await assert.rejects(app.action('native-status', { id: p.id }), /native worker/)
  await app.close()
  assert.equal(existsSync(managedPath(root)), false)
})
