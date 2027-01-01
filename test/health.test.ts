import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, existsSync, mkdirSync, writeFileSync, unlinkSync } from 'node:fs'
import { join, dirname } from 'node:path'
import os, { tmpdir } from 'node:os'
import cp from 'node:child_process'
import { createHash } from 'node:crypto'
import { preparePrivate } from '../src/private-host.js'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import {
  healthCheck,
  installCli,
  managedPath,
  nativeStatus,
  previousVersion,
  version,
} from '../src/runtime.js'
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
    return '1.6.6'
  }
  const report = await healthCheck(false, probe, () => 'agy')
  assert.equal(report.demo, false)
  assert.ok(report.checks.every((c) => c.ok && !c.hint))
  assert.deepEqual(
    report.checks.map((c) => c.detail),
    ['2.50.1', '1.6.6', 'linux 29.5.2'],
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
  assert.equal(first.sizeMB, 336)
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
  assert.ok(!older.ready && older.canInstall && older.sizeMB === 312)
  process.env.AGYSWARM_AGY_BIN = join(root, 'managed-elsewhere')
  const pinned = await nativeStatus(root, async () => assert.fail(), missing, 'win32', 'arm64')
  assert.ok(!pinned.ready && !pinned.canInstall)
  const app = new Engine(root, emptyState())
  const p = (await app.action('profile', { runner: 'standalone', name: 'VM' })) as { id: string }
  await assert.rejects(app.action('native-status', { id: p.id }), /native worker/)
  await app.close()
  assert.equal(existsSync(managedPath(root)), false)
})

test('a slow CLI download may take as long as it needs while a stalled one fails', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'agyswarm-download-'))
  // A real local response, so cancellation behaves as it does against Google.
  // '/slow' trickles to the end. '/stalled' sends one piece and then nothing.
  const server = createServer(async (req, res) => {
    res.write('x')
    if (req.url === '/stalled') return
    for (let i = 0; i < 12; i++) {
      await new Promise((resolve) => setTimeout(resolve, 100))
      res.write('x')
    }
    res.end()
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => {
    server.closeAllConnections()
    server.close()
    rmSync(root, { recursive: true, force: true })
  })
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  const network = globalThis.fetch
  let route = '/slow'
  t.mock.method(globalThis, 'fetch', (_: unknown, init?: RequestInit) => network(base + route, init))
  // The whole transfer outlasts the limit, but no single gap does. Reaching the
  // checksum proves the download was read to the end.
  await assert.rejects(installCli(root, 600), /checksum mismatch/)
  route = '/stalled'
  await assert.rejects(installCli(root, 300), /download stalled/)
  assert.ok(!existsSync(managedPath(root)))
})
test('a saved worker error is not shown again after a restart', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'agyswarm-stale-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const state = emptyState()
  const worker = { name: 'Worker', plan: '', model: '', models: [], checkedAt: 1 }
  state.profiles.push(
    { ...worker, id: '1111111111111111', runner: 'docker', error: 'failed to connect to the docker API' },
    { ...worker, id: '2222222222222222', runner: 'docker' },
  )
  const engine = new Engine(root, state)
  assert.equal(state.profiles[0].error, undefined)
  assert.equal(state.profiles[0].checkedAt, undefined)
  assert.equal(state.profiles[1].checkedAt, 1)
  await engine.close()
})

test('new local CLI installs have their own destination even with an older runtime present', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'agy releases '))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const oldPath = managedPath(root, previousVersion)
  mkdirSync(dirname(oldPath), { recursive: true })
  writeFileSync(oldPath, 'previous CLI fixture')
  assert.notEqual(managedPath(root), oldPath)
  assert.equal(managedPath(root), managedPath(root, version))
  t.mock.method(globalThis, 'fetch', async () => new Response('corrupt fixture'))
  await assert.rejects(installCli(root), /checksum mismatch/)
  assert.ok(existsSync(oldPath) && !existsSync(managedPath(root)))
})

test(
  'worker startup verifies a prior CLI only if the current version is absent',
  { skip: process.platform === 'win32' || process.getuid?.() === 0 },
  async (t) => {
    const root = mkdtempSync(join(tmpdir(), 'agy releases '))
    t.after(() => rmSync(root, { recursive: true, force: true }))
    const path = (release: string) => join(root, '.local/share/agyswarm/runtime', release, 'linux-x64', 'agy')
    const oldPath = path(previousVersion)
    const currentPath = path(version)
    t.mock.method(os, 'platform', () => 'linux')
    let args: string[] = []
    const guest = (
      _bin: string,
      argv: string[],
      _opts: cp.ExecFileOptions,
      done: (err: null, stdout: Buffer) => void,
    ) => {
      args = [...argv]
      done(null, Buffer.from(argv.at(-1) === '-' ? 'linux-x64' : oldPath))
      return {} as cp.ChildProcess
    }
    t.mock.method(cp, 'execFile', guest as typeof cp.execFile)
    assert.equal(await preparePrivate(root, false), oldPath)
    assert.doesNotMatch(args[1], /https:|curl|mkdir/)
    // Inert files replace the real executables. Use macOS's equivalent hash tool.
    if (process.platform === 'darwin') args[1] = 'sha512sum() { /usr/bin/shasum -a 512; }\n' + args[1]
    const digest = (input: string) => createHash('sha512').update(input).digest('hex')
    args[args.length - 3] = digest('old')
    args[args.length - 1] = digest('new')
    const check = () =>
      cp.spawnSync('/bin/bash', args, { env: { HOME: root }, encoding: 'utf8', timeout: 3000 })
    mkdirSync(dirname(oldPath), { recursive: true })
    writeFileSync(oldPath, 'old', { mode: 0o700 })
    assert.equal(check().stdout.trim(), oldPath)
    mkdirSync(dirname(currentPath), { recursive: true })
    writeFileSync(currentPath, 'invalid', { mode: 0o700 })
    assert.notEqual(check().status, 0)
    writeFileSync(currentPath, 'new')
    assert.equal(check().stdout.trim(), currentPath)
    unlinkSync(currentPath)
    writeFileSync(oldPath, 'invalid')
    assert.notEqual(check().status, 0)
  },
)

test('a desktop Git on PATH alone cannot certify Windows worker checkouts', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'worker Git '))
  const workerGit = join(folder, 'Git', 'cmd', 'git.exe')
  for (const name of ['ProgramFiles', 'ProgramFiles(x86)']) {
    const previous = process.env[name]
    process.env[name] = folder
    t.after(() => {
      if (previous === undefined) delete process.env[name]
      else process.env[name] = previous
    })
  }
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  let workerVersion = '2.37.1'
  const probe = async (bin: string, flags: string[]) => {
    if (bin === 'git') return 'git version 2.49.0'
    if (bin === workerGit) return 'git version ' + workerVersion
    if (bin === 'agy')
      return flags.includes('--help') ? ' login   test\n--input-format --output-format stream-json' : '1.6.6'
    throw Error('Unexpected utility')
  }
  const check = async () =>
    (await healthCheck(false, probe, () => 'agy', { windowsProfiles: true, includeDocker: false })).checks[0]
  const missing = await check()
  assert.equal(missing.ok, false)
  assert.match(missing.hint!, /all users/)
  mkdirSync(dirname(workerGit), { recursive: true })
  writeFileSync(workerGit, 'fixture')
  assert.equal((await check()).ok, false)
  workerVersion = '2.45.1'
  const good = await check()
  assert.ok(good.ok)
  assert.match(good.detail, /2\.45\.1/)
})
