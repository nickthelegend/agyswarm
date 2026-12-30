import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { Engine } from '../src/engine.js'
import { serve } from '../src/server.js'
import { emptyState } from '../src/storage.js'
import { managedPath } from '../src/runtime.js'

test(
  'download can be observed, canceled and retried from another tab, and shutdown cleans up',
  { timeout: 20000 },
  async (t) => {
    const root = mkdtempSync(join(tmpdir(), 'agyswarm-installer-'))
    const file = createServer((_, res) => {
      res.writeHead(200, { 'Content-Length': '1000' })
      res.write('abc')
    })
    await new Promise<void>((resolve) => file.listen(0, '127.0.0.1', resolve))
    const network = globalThis.fetch
    const base = 'http://127.0.0.1:' + (file.address() as AddressInfo).port
    t.mock.method(globalThis, 'fetch', (_: unknown, init?: RequestInit) => network(base, init))
    const engine = new Engine(root, emptyState())
    const app = await serve(engine)
    let closed = false
    t.after(async () => {
      if (!closed) await app.close()
      file.closeAllConnections()
      file.close()
      rmSync(root, { recursive: true, force: true })
    })
    const { origin, hash } = new URL(app.url)
    const headers = { authorization: 'Bearer ' + hash.slice(5), 'content-type': 'application/json' }
    const post = (action: string) =>
      network(origin + '/api/' + action, {
        method: 'POST',
        headers,
        body: JSON.stringify({ confirmed: true }),
      })
    const state = async () => (await network(origin + '/api/state', { headers })).json()
    const download = async () => {
      const result = post('install-cli').then(async (r) => {
        assert.equal(r.status, 400)
        assert.deepEqual(await r.json(), { error: 'CLI download canceled.' })
      })
      for (let i = 0; i < 200; i++) {
        if (engine.cliInstall?.received === 3) break
        await wait(20)
      }
      const { cliInstall } = await state()
      assert.equal(cliInstall?.received, 3)
      assert.equal(cliInstall.total, 1000)
      assert.equal(cliInstall.phase, 'downloading')
      assert.equal(engine.state.cliInstall, undefined)
      return { result }
    }
    const first = await download()
    assert.equal((await post('install-cli')).status, 400)
    assert.equal((await network(origin + '/api/cancel-install-cli', { method: 'POST' })).status, 401)
    assert.equal((await post('cancel-install-cli')).status, 200)
    await first.result
    assert.equal((await state()).cliInstall, undefined)
    assert.deepEqual(readdirSync(dirname(managedPath(root))), [])
    assert.equal((await post('cancel-install-cli')).status, 400)
    const retry = await download()
    await app.close()
    closed = true
    await retry.result
    assert.deepEqual(readdirSync(dirname(managedPath(root))), [])
    assert.doesNotMatch(readFileSync(join(root, 'state.json'), 'utf8'), /cliInstall/)
  },
)
