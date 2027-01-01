// Only on hosted, ephemeral Windows runners. Never create test users on a developer's PC.
import assert from 'node:assert/strict'
import { readdirSync, mkdtempSync, readFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { once } from 'node:events'
import { execFileSync, spawn } from 'node:child_process'
import { setTimeout as pause } from 'node:timers/promises'
import { Engine } from '../dist/src/engine.js'
import { load, emptyState, profileDir } from '../dist/src/storage.js'
import { verificationResult } from '../dist/src/verification.js'
import { createClone } from '../dist/src/worktrees.js'
import { command, listModels, runAgy } from '../dist/src/agy.js'
import { installCli, managedPath } from '../dist/src/runtime.js'
if (
  process.platform !== 'win32' ||
  process.env.GITHUB_ACTIONS !== 'true' ||
  process.env.RUNNER_ENVIRONMENT !== 'github-hosted' ||
  process.env.AGYSWARM_AGY_BIN
)
  throw Error('Run only on a disposable GitHub Windows runner.')
const root = mkdtempSync(join(tmpdir(), 'Profile QA '))
let app = new Engine(root, emptyState())
const ids = []
process.env.AGYSWARM_TEST_HOST = 'not for workers'
const action = (name, id, extra = {}) => app.action(name, { id, ...extra })
async function checkFreshDesktop(users, project) {
  const server = spawn(
    process.execPath,
    [resolve('dist/src/cli.js'), '--desktop', '--no-open', '--home', root],
    {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    },
  )
  let output = ''
  server.stdout.on('data', (chunk) => {
    if (output.length < 4096) output += chunk
  })
  const closed = once(server, 'close')
  try {
    let url
    for (let i = 0; i < 100; i++) {
      const match = /http:\/\/127\.0\.0\.1:\d+\/#key=[a-f0-9]{64}/.exec(output)
      if (match) {
        url = new URL(match[0])
        break
      }
      if (server.exitCode !== null) break
      await pause(100)
    }
    assert.ok(url, 'Fresh desktop process failed to start')
    const headers = { Authorization: 'Bearer ' + url.hash.slice(5), 'Content-Type': 'application/json' }
    async function api(name, body) {
      const response = await fetch(new URL('/api/' + name, url), {
        headers,
        signal: AbortSignal.timeout(20000),
        ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
      })
      assert.equal(response.status, 200, 'Desktop API failed for ' + name)
      return response.json()
    }
    let restored = false
    for (let i = 0; i < 200; i++) {
      const state = await api('state')
      if (
        state.profiles.length === 2 &&
        state.profiles.every(
          (worker, i) =>
            worker.id === ids[i] &&
            worker.windowsUser === users[i] &&
            worker.windowsRestored === 'startup' &&
            worker.checkedAt &&
            !worker.error &&
            worker.quota === users[i],
        )
      ) {
        restored = true
        break
      }
      await pause(250)
    }
    assert.ok(restored, 'Fresh process could not restore both workers at app startup.')
    const { id } = await api('project', { root: project })
    // The marker-only CLI deliberately supplies no email address.
    const check = await api('windows-verify', { project: id, ids, confirmed: true, accountsConfirmed: true })
    assert.ok(check.id)
    let result
    for (let i = 0; i < 360; i++) {
      const state = await api('state')
      assert.equal(state.windowsCheck?.message, check.id)
      assert.equal(state.windowsCheck?.accounts, 'manual')
      result = verificationResult(state)
      if (result && result.status !== 'pending') break
      await pause(250)
    }
    assert.equal(result?.status, 'parallel')
    assert.equal(result.afterRestart, false)
    assert.ok(result.overlapMs > 0)
    assert.equal(readFileSync(join(project, 'original.txt'), 'utf8'), 'original')
    assert.ok(!existsSync(join(project, 'output.txt')))
    await api('quit', { confirmed: true })
    const timer = setTimeout(() => server.kill(), 10000)
    try {
      assert.equal((await closed)[0], 0)
    } finally {
      clearTimeout(timer)
    }
    console.log(
      'A new desktop process restored both profiles, verified overlapping synthetic Plan turns and quit cleanly.',
    )
  } finally {
    if (server.exitCode === null) server.kill()
  }
}

async function waitFor(id, mode) {
  for (let i = 0; i < 240; i++) {
    const status = await action('login-link', id)
    if (mode === 'link' && status.url) {
      assert.equal(new URL(status.url).protocol, 'https:')
      await action('cancel-login', id)
      return
    }
    if (!status.waiting) {
      if (status.error) throw Error(status.error)
      assert.equal(mode, 'done')
      return
    }
    await pause(250)
  }
  throw Error('Profile check timed out.')
}
try {
  const fixture = resolve('runtime/fixture.exe')
  process.env.AGYSWARM_AGY_BIN = fixture
  for (const name of ['North', 'South']) {
    const { id } = await app.action('profile', { name, runner: 'windows' })
    ids.push(id)
    await assert.rejects(action('windows-setup', id), /Confirm/)
    const { user } = await action('windows-setup', id, { confirmed: true })
    assert.match(user, /^Agy-[a-f0-9]{16}$/i)
    assert.equal((await action('windows-setup', id, { confirmed: true })).user, user)
    assert.ok(existsSync(join(profileDir(root, id), 'windows-account.dpapi')))
    console.log('Created a dedicated Windows account and checked idempotent setup.')
  }
  const users = app.state.profiles.map((p) => p.windowsUser)
  assert.notEqual(users[0], users[1])
  const report = (id, ...flags) => {
    const { bin, args, ...options } = command(profileDir(root, id), 'windows')
    return execFileSync(bin, [...args, ...flags], {
      ...options,
      timeout: 60000,
      windowsHide: true,
      encoding: 'utf8',
    }).trim()
  }
  assert.ok(report(ids[0], '--help').includes('stream-json'))
  console.log('Started a hidden process with its own logon environment.')
  await Promise.all(
    ids.map(async (id) => {
      await action('login', id)
      await waitFor(id, 'done')
    }),
  )
  for (const p of app.state.profiles) {
    assert.equal(p.quota, p.windowsUser)
    assert.equal(p.remembered, true)
  }
  assert.ok(!readFileSync(join(root, 'state.json'), 'utf8').includes('synthetic'))
  await app.close()
  const project = join(root, 'QA project')
  mkdirSync(project)
  const git = (...args) => execFileSync('git', ['-C', project, ...args], { windowsHide: true })
  git('init', '-q')
  writeFileSync(join(project, 'original.txt'), 'original')
  git('add', '.')
  git('-c', 'user.name=QA', '-c', 'user.email=qa@localhost', 'commit', '-qm', 'initial')
  await checkFreshDesktop(users, project)
  app = new Engine(root, load(root))
  assert.ok(app.state.profiles.every((p) => !p.checkedAt))
  await app.restoreSignIns()
  for (const p of app.state.profiles) {
    assert.ok(!p.error, p.error)
    assert.equal(p.quota, p.windowsUser)
    assert.deepEqual(p.models, ['qa-model'])
  }
  console.log('Restored different synthetic Credential Manager markers from two persistent Windows profiles.')
  await Promise.all(
    ids.map(async (id, i) => {
      const home = profileDir(root, id)
      const tree = await createClone(project, join(home, 'worktrees', id), id)
      const texts = []
      await runAgy({
        home,
        runner: 'windows',
        cwd: tree.dir,
        prompt: 'Test worker edit',
        model: 'qa-model',
        mode: 'accept-edits',
        signal: AbortSignal.timeout(90000),
        onEvent: (e) => {
          if (e.type === 'text') texts.push(e.text)
        },
      })
      assert.equal(texts.join(''), users[i])
      assert.equal(readFileSync(join(tree.dir, 'output.txt'), 'utf8'), users[i])
    }),
  )
  assert.ok(!existsSync(join(project, 'output.txt')))
  console.log('Parallel worker CLI input, output, per-worker checkouts and review patches passed.')
  await action('stop', ids[0])
  assert.equal(report(ids[1], 'login', '--status'), users[1])
  await action('stop', ids[1])
  console.log('Signing out of one test account left the other connected.')
  delete process.env.AGYSWARM_AGY_BIN
  await installCli(root)
  process.env.AGYSWARM_AGY_BIN = managedPath(root)
  // The real CLI writes help to stderr. Exercise AgySwarm's own probe.
  await assert.rejects(listModels(profileDir(root, ids[0]), 'windows'), /Sign in to Google/)
  await action('login', ids[0])
  await waitFor(ids[0], 'link')
  console.log('Official CLI produced a browser sign-in URL. Canceled before Google authentication.')
} finally {
  for (const id of ids) {
    await action('cancel-login', id)
    if (!app.state.profiles.find((p) => p.id === id)?.windowsUser) continue
    await assert.rejects(action('windows-remove', id), /Confirm/)
    await action('windows-remove', id, { confirmed: true })
    assert.ok(!existsSync(join(profileDir(root, id), 'windows-account.dpapi')))
    assert.equal(readdirSync(profileDir(root, id)).filter((name) => /^tools-/.test(name)).length, 0)
    console.log('Removed one generated test user and protected account record.')
  }
  await app.close()
  rmSync(root, { recursive: true, force: true, maxRetries: 5 })
}
