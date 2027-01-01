import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir, uptime } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { lock } from '../src/storage.js'

function temp(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'agy lock '))
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }))
  return { root, file: join(root, 'server.lock') }
}

test('owners retain the numeric launcher format and cannot release a replacement', (t) => {
  const { root, file } = temp(t)
  const release = lock(root)
  assert.equal(readFileSync(file, 'utf8'), String(process.pid))
  assert.throws(() => lock(root), /^Error: server is busy/)
  unlinkSync(file)
  const replacement = lock(root)
  release()
  assert.equal(readFileSync(file, 'utf8'), String(process.pid))
  replacement()
  const next = lock(root)
  replacement()
  assert.throws(() => lock(root), /busy/)
  next()
  assert.ok(!existsSync(file))
})

test('a crashed agent and an interrupted stale recovery both recover', (t) => {
  const { root } = temp(t)
  const file = join(root, 'agent.lock')
  const child = spawnSync(process.execPath, ['-e', ''], { windowsHide: true })
  assert.equal(child.status, 0)
  for (const path of [file, file + '.recover']) writeFileSync(path, String(child.pid))
  const release = lock(root, 'agent')
  assert.equal(readFileSync(file, 'utf8'), String(process.pid))
  assert.ok(!existsSync(file + '.recover'))
  release()
  assert.ok(!existsSync(file))
})

test('a fresh incomplete record is busy, stale malformed records never probe a process group', (t) => {
  const { root, file } = temp(t)
  const probe = t.mock.method(process, 'kill', () => true)
  for (const text of ['', '0', '-1', 'bad pid', '4294967296']) {
    writeFileSync(file, text)
    assert.throws(() => lock(root), /busy/)
    utimesSync(file, 1, 1)
    lock(root)()
  }
  assert.equal(probe.mock.callCount(), 0)
})

test('access denied requires prior-boot evidence and positive probes always stay busy', (t) => {
  const { root, file } = temp(t)
  const pid = String(process.pid + 1)
  writeFileSync(file, pid)
  const probe = t.mock.method(process, 'kill', () => {
    throw Object.assign(new Error('denied'), { code: 'EPERM' })
  })
  assert.throws(() => lock(root), /busy/)
  utimesSync(file, 1, 1)
  assert.throws(() => lock(root), /busy/)
  const nextBoot = Date.now() + (uptime() + 120) * 1000
  t.mock.method(Date, 'now', () => nextBoot)
  probe.mock.mockImplementation(() => true as const)
  assert.throws(() => lock(root), /busy/)
  assert.equal(readFileSync(file, 'utf8'), pid)
  probe.mock.mockImplementation(() => {
    throw Object.assign(new Error('denied'), { code: 'EACCES' })
  })
  const release = lock(root)
  assert.equal(readFileSync(file, 'utf8'), String(process.pid))
  release()
})

test('simultaneous recovery contenders leave exactly one live owner', { timeout: 20000 }, async (t) => {
  const { root, file } = temp(t)
  writeFileSync(file, '')
  utimesSync(file, 1, 1)
  const module = new URL('../src/storage.js', import.meta.url).href
  const script = `
    import { lock } from ${JSON.stringify(module)}
    process.once('message', () => {
      try {
        const release = lock(process.argv[1])
        process.once('disconnect', release)
        process.send('won')
      } catch (err) {
        process.send(err.message.startsWith('server is busy') ? 'busy' : err.message)
      }
    })
    process.send('ready')
  `
  const children = Array.from({ length: 6 }, () =>
    spawn(process.execPath, ['--input-type=module', '--eval', script, root], {
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
    }),
  )
  const done = children.map((child) => once(child, 'exit'))
  try {
    await Promise.all(children.map((child) => once(child, 'message')))
    const replies = children.map((child) => once(child, 'message').then(([message]) => message))
    for (const child of children) child.send('start')
    const results = await Promise.all(replies)
    assert.deepEqual(results.slice().sort(), ['busy', 'busy', 'busy', 'busy', 'busy', 'won'])
    assert.equal(readFileSync(file, 'utf8'), String(children[results.indexOf('won')].pid))
  } finally {
    for (const child of children) if (child.connected) child.disconnect()
    await Promise.all(done)
  }
  assert.ok(!existsSync(file))
})
