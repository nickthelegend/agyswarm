import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { binaries, installCli, managedPath } from '../src/runtime.js'
import type { State } from '../src/model.js'

type Progress = NonNullable<State['cliInstall']>

// Inert bytes in a disposable root. Never download, unpack or run a real CLI.
const payload = Buffer.from('sample download')
function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'agy-download-'))
  const key = process.platform + '-' + process.arch
  const original = binaries[key]
  binaries[key] = ['test/fixture.exe', createHash('sha512').update(payload).digest('hex')]
  t.after(() => {
    binaries[key] = original
    rmSync(root, { recursive: true, force: true })
  })
  const target = managedPath(root)
  const files = () => readdirSync(dirname(target))
  return { root, target, files }
}

test('a real streaming transfer can be canceled, cleaned up and retried with verified bytes', async (t) => {
  const { root, target, files } = fixture(t)
  let requests = 0
  const server = createServer(async (_req, res) => {
    requests++
    res.writeHead(200, { 'Content-Length': payload.length })
    res.write(payload.subarray(0, 6))
    if (requests === 1) return // Cancel a blocked read.
    await delay(300)
    res.end(payload.subarray(6))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  const network = globalThis.fetch
  t.mock.method(globalThis, 'fetch', (_: unknown, options: RequestInit) => {
    assert.equal(options.redirect, 'error')
    return network(url, options)
  })
  const cancel = new AbortController()
  const partial: Progress[] = []
  await assert.rejects(
    installCli(root, 5000, {
      signal: cancel.signal,
      onProgress(event) {
        partial.push(event)
        if (event.received) setTimeout(() => cancel.abort(), 20)
      },
    }),
    { message: 'CLI download canceled.' },
  )
  assert.equal(partial.at(-1)?.received, 6)
  assert.ok(partial.every(({ phase }) => phase === 'downloading'))
  assert.deepEqual(files(), [])

  const retry = new AbortController()
  const events: Progress[] = []
  await installCli(root, 5000, {
    signal: retry.signal,
    onProgress(event) {
      events.push(event)
      if (event.phase === 'verifying') retry.abort() // Cancellation is now closed.
    },
  })
  assert.equal(requests, 2)
  assert.deepEqual(events[0], { phase: 'downloading', received: 0 })
  const final = events.at(-3)!
  assert.equal(final.phase, 'downloading')
  assert.equal(final.total, payload.length)
  assert.equal(final.received, payload.length)
  assert.ok(final.bytesPerSecond && final.bytesPerSecond > 0)
  assert.deepEqual(
    events.slice(-2),
    ['verifying', 'installing'].map((phase) => ({ phase, received: payload.length, total: payload.length })),
  )
  assert.deepEqual(readFileSync(target), payload)
  assert.equal(files().length, 1)
})

test('cancel works before the request and while waiting for headers', async (t) => {
  const { root, files } = fixture(t)
  const controller = new AbortController()
  let calls = 0
  t.mock.method(globalThis, 'fetch', (_url: unknown, { signal }: { signal: AbortSignal }) => {
    calls++
    controller.abort('internal reason must not leak')
    signal.throwIfAborted()
    assert.fail('download did not abort')
  })
  for (const signal of [AbortSignal.abort(), controller.signal]) {
    await assert.rejects(installCli(root, 5000, { signal }), { message: 'CLI download canceled.' })
    assert.deepEqual(files(), [])
  }
  assert.equal(calls, 1)
})

test('missing and encoded lengths stay indeterminate and checksum failures leave no files', async (t) => {
  const { root, files } = fixture(t)
  let headers = new Headers()
  t.mock.method(globalThis, 'fetch', async () => new Response('wrong bytes', { headers }))
  for (headers of [new Headers(), new Headers({ 'Content-Encoding': 'gzip', 'Content-Length': '4' })]) {
    const events: Progress[] = []
    await assert.rejects(installCli(root, 5000, { onProgress: (p) => events.push(p) }), /checksum mismatch/)
    assert.ok(events.every((p) => p.total === undefined && p.phase !== 'installing'))
    assert.equal(events.at(-1)?.phase, 'verifying')
    assert.equal(events.at(-1)?.received, 11)
    assert.deepEqual(files(), [])
  }
})

test('a truncated response or HTTP error never reaches installation', async (t) => {
  const { root, files } = fixture(t)
  let reply = new Response(payload, { headers: { 'Content-Length': String(payload.length + 1) } })
  t.mock.method(globalThis, 'fetch', async () => reply)
  await assert.rejects(installCli(root), /Incomplete CLI download/)
  assert.deepEqual(files(), [])
  reply = new Response('private diagnostic', { status: 503 })
  await assert.rejects(installCli(root), { message: 'CLI download failed (HTTP 503).' })
  assert.deepEqual(files(), [])
})
