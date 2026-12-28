// An empty GitHub runner only. Exercise installation and the signed-out check.
// Never start an OAuth flow, issue a model request or touch a developer's keyring.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Engine } from '../dist/src/engine.js'
import { emptyState, load } from '../dist/src/storage.js'
import { managedPath } from '../dist/src/runtime.js'

if (
  process.platform !== 'win32' ||
  process.env.GITHUB_ACTIONS !== 'true' ||
  process.env.RUNNER_ENVIRONMENT !== 'github-hosted' ||
  process.env.AGYSWARM_AGY_BIN
)
  throw new Error('Use a disposable GitHub-hosted Windows runner.')
const root = mkdtempSync(join(tmpdir(), 'Native install '))
let app = new Engine(root, emptyState())
try {
  const { id } = await app.action('profile', { name: 'Test', runner: 'native' })
  const initial = await app.action('native-status', { id })
  assert.equal(initial.canInstall, true)
  assert.equal(initial.ready, false)
  assert.equal(existsSync(managedPath(root)), false)
  await assert.rejects(app.action('install-cli', {}), /Confirm/)
  await app.action('install-cli', { confirmed: true })
  assert.equal(process.env.AGYSWARM_AGY_BIN, managedPath(root))
  assert.equal((await app.action('native-status', { id })).ready, true)
  console.log('Verified the downloaded CLI and detected native sign-in support.')
  app.state.profiles[0].checkedAt = 1
  app.state.profiles[0].models = ['stale']
  await app.close()
  app = new Engine(root, load(root))
  await app.restoreSignIns()
  const worker = app.state.profiles[0]
  assert.equal(worker.checkedAt, undefined)
  assert.match(worker.error || '', /Sign in to Google/)
  assert.equal(worker.models.length, 0)
  assert.equal(existsSync(join(root, 'standalone')), false)
  console.log('A fresh Windows user does not inherit a stale sign-in. No VM was created.')
} finally {
  await app.close()
  rmSync(root, { recursive: true, force: true, maxRetries: 4 })
}
