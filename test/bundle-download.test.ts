import assert from 'node:assert/strict'
import cp from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { prepareBundle } from '../src/bundle-download.js'

const release = 'windows-x64-qemu-11.2.0-noble-20261211'
const bootstrap = 'https://github.com/ip7z/7zip/releases/download/26.06/7zr.exe'

async function sandbox(t: TestContext, platform: NodeJS.Platform = 'win32', arch = 'x64') {
  const root = await realpath(await mkdtemp(join(os.tmpdir(), 'bundle tests ')))
  t.after(() => rm(root, { recursive: true, force: true }))
  t.mock.method(os, 'platform', () => platform)
  t.mock.method(os, 'arch', () => arch)
  const launch = t.mock.method(cp, 'execFile', () => {
    throw new Error('Unexpected process')
  })
  const network = t.mock.method(globalThis, 'fetch', () => {
    throw new Error('Unexpected network access')
  })
  t.after(() => assert.equal(launch.mock.callCount(), 0))
  return { root, dir: join(root, 'runtime with spaces'), network }
}

test('readiness checks do not create folders or contact upstream services', async (t) => {
  const { dir, network } = await sandbox(t)
  await assert.rejects(prepareBundle(dir, false), /setup/)
  await assert.rejects(prepareBundle('relative', true), /directory/)
  assert.equal(existsSync(dir), false)
  assert.equal(network.mock.callCount(), 0)
})
for (const [platform, arch] of [
  ['darwin', 'x64'],
  ['win32', 'ia32'],
] as const) {
  test('unsupported ' + platform + ' ' + arch + ' stops before installation', async (t) => {
    const { dir, network } = await sandbox(t, platform, arch)
    await assert.rejects(prepareBundle(dir, true), /Windows x64/)
    assert.equal(existsSync(dir), false)
    assert.equal(network.mock.callCount(), 0)
  })
}
test('Windows 11 on Arm can use the same x64 bundle while Windows 10 on Arm cannot', async (t) => {
  const { dir, network } = await sandbox(t, 'win32', 'arm64')
  const version = t.mock.method(os, 'release', () => '10.0.19045')
  await assert.rejects(prepareBundle(dir, true), /Windows 11 on Arm/)
  version.mock.mockImplementation(() => '10.0.22631')
  await assert.rejects(prepareBundle(dir, false), /setup/)
  await mkdir(join(dir, release), { recursive: true })
  await assert.rejects(prepareBundle(dir, false), /verification/)
  assert.equal(network.mock.callCount(), 0)
})

test('setup rejects links and junctions in ancestors and the cached runtime', async (t) => {
  const { root, dir, network } = await sandbox(t)
  const other = join(root, 'elsewhere')
  await mkdir(other)
  const link = join(root, 'link')
  await symlink(other, link, 'junction')
  await assert.rejects(prepareBundle(join(link, 'nested'), true), /links or junctions/)
  const qemu = join(dir, release, 'qemu')
  await mkdir(qemu, { recursive: true })
  await symlink(other, join(qemu, 'share'), 'junction')
  for (const install of [false, true]) await assert.rejects(prepareBundle(dir, install), /verification/)
  assert.deepEqual(await readdir(other), [])
  assert.equal(network.mock.callCount(), 0)
})

test('an incomplete cache cannot be launched or replaced by a check', async (t) => {
  const { dir, network } = await sandbox(t)
  const qemu = join(dir, release, 'qemu')
  await mkdir(join(qemu, 'share'), { recursive: true })
  await writeFile(join(qemu, 'qemu-img.exe'), 'untrusted')
  await writeFile(join(qemu, 'qemu-system-x86_64.exe'), 'untrusted')
  await assert.rejects(prepareBundle(dir, false), /verification/)
  assert.equal(network.mock.callCount(), 0)
})

test('only GitHub release assets can redirect to the verified HTTPS CDN', async (t) => {
  const { dir, network } = await sandbox(t)
  for (const location of ['http://release-assets.githubusercontent.com/a', 'https://example.org/a']) {
    network.mock.mockImplementation(async () => new Response(null, { status: 302, headers: { location } }))
    await assert.rejects(prepareBundle(dir, true), /Unable to download/)
    assert.deepEqual(await readdir(dir), [])
  }
  assert.equal(network.mock.callCount(), 2)
})

test('same-size corrupted bootstrap is never launched, setup cleans up and can retry', async (t) => {
  const { dir, network } = await sandbox(t)
  const requests: string[] = []
  const cdn = 'https://release-assets.githubusercontent.com/fixture'
  network.mock.mockImplementation(async (url: RequestInfo | URL, options?: RequestInit) => {
    requests.push(String(url))
    assert.ok(options?.signal)
    if (String(url) === bootstrap) {
      assert.equal(options?.redirect, 'manual')
      return new Response(null, { status: 302, headers: { location: cdn } })
    }
    assert.equal(String(url), cdn)
    assert.equal(options?.redirect, 'error')
    return new Response(new Uint8Array(600064))
  })
  await assert.rejects(prepareBundle(dir, true), /verification/)
  assert.deepEqual(requests, [bootstrap, cdn])
  assert.deepEqual(await readdir(dir), [])
  network.mock.mockImplementation(async () => new Response('private server error', { status: 502 }))
  await assert.rejects(prepareBundle(dir, true), (error) => {
    assert.match(String(error), /download github.com/)
    assert.doesNotMatch(String(error), /private server error/)
    return true
  })
  assert.deepEqual(await readdir(dir), [])
})

test('oversized or truncated responses cannot leave a published cache', async (t) => {
  const { dir, network } = await sandbox(t)
  for (const size of [45, 600065]) {
    network.mock.mockImplementation(async () => new Response(new Uint8Array(size)))
    await assert.rejects(prepareBundle(dir, true), /verification/)
    assert.deepEqual(await readdir(dir), [])
  }
})

test('quitting interrupts setup and removes the partial download', async (t) => {
  const { dir, network } = await sandbox(t)
  const controller = new AbortController()
  const stages: string[] = []
  network.mock.mockImplementation(async (_url: unknown, init?: RequestInit) => {
    controller.abort()
    assert.ok(init?.signal?.aborted)
    init.signal.throwIfAborted()
    throw Error('Expected cancellation')
  })
  await assert.rejects(
    prepareBundle(dir, true, controller.signal, (stage) => stages.push(stage)),
    /download/,
  )
  assert.equal(network.mock.callCount(), 1)
  assert.deepEqual(stages, ['Downloading 7-Zip'])
  assert.deepEqual(await readdir(dir), [])
})
