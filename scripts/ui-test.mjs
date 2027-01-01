// Test the shipped UI through the loopback API. Real Git, no Google sign-in.
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { serve } from '../dist/src/server.js'
import { Engine } from '../dist/src/engine.js'
import { sampleState } from '../dist/src/demo.js'
import { emptyState } from '../dist/src/storage.js'
import { testUsage } from './usage-test.mjs'
import { version as cliVersion } from '../dist/src/cli-version.js'
import { testWindowsRecovery } from './windows-recovery-test.mjs'
import { testWindowsVerify } from './windows-verify-test.mjs'
import { testModels } from './models-test.mjs'
import { testContext } from './context-test.mjs'
import { testSettings } from './settings-test.mjs'
import { testInstall } from './install-test.mjs'
const shots = process.env.AGYSWARM_SHOTS
if (shots) mkdirSync(shots, { recursive: true })
const browser = await chromium.launch(existsSync(chromium.executablePath()) ? {} : { channel: 'chrome' })
const errors = []
const tmp = mkdtempSync(join(tmpdir(), 'agyswarm GUI '))
const repo = join(tmp, 'sample project')
mkdirSync(repo)
const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' })
git('init', '-q', '-b', 'main')
git('config', 'user.name', 'GUI Test')
git('config', 'user.email', 'gui@example.test')
git('config', 'commit.gpgsign', 'false')
writeFileSync(join(repo, 'app.txt'), 'initial\n')
git('add', '.')
git('commit', '-qm', 'initial')
const greetingReply = 'Hello! What would you like to work on?'
const fixture = async (options) => {
  let text = 'Here is my test response.'
  if (options.mode === 'accept-edits') {
    if (options.prompt === 'hello') text = greetingReply
    else {
      writeFileSync(join(options.cwd, 'app.txt'), 'updated\n')
      text = 'Edited app.txt.'
    }
  }
  options.onEvent({ type: 'text', text })
  options.onEvent({ type: 'usage', input: 27, output: 18, total: 45 })
}
const googleLink = 'https://accounts.google.com/o/oauth2/v2/auth?client_id=example&state=example'

// Intercept every sign-in action before adding an account, including the automatic
// native refresh. The UI only learns of success when it checks the worker again.
async function mockLogin(page, engine, mode) {
  let waiting = false
  let signedIn = false
  const account = (route) => {
    const profile = engine.state.profiles[0]
    assert.equal(route.request().method(), 'POST')
    assert.equal(route.request().postDataJSON().id, profile.id)
    return profile
  }
  const refresh = (profile) =>
    Object.assign(profile, {
      checkedAt: Date.now(),
      models: signedIn ? ['test-model'] : [],
      error: signedIn ? undefined : 'Not signed in.',
    })
  await page.route('**/api/login', (route) => {
    account(route)
    const body = route.request().postDataJSON()
    assert.equal(body.manual === true, mode === 'manual')
    assert.ok(!body.terminal)
    waiting = true
    return route.fulfill({ json: { mode } })
  })
  await page.route('**/api/login-link', (route) => {
    const profile = account(route)
    if (signedIn && mode === 'browser') {
      // Native sign-in checks the models in the background before reporting success.
      refresh(profile)
      return route.fulfill({ json: { mode, waiting: false, checked: true } })
    }
    const url =
      waiting && (mode === 'manual' || ['private', 'standalone'].includes(profile.runner))
        ? googleLink
        : undefined
    return route.fulfill({ json: { waiting, mode: waiting ? mode : undefined, url } })
  })
  await page.route('**/api/cancel-login', (route) => {
    account(route)
    assert.equal(mode, 'browser')
    assert.ok(waiting)
    waiting = false
    return route.fulfill({ json: {} })
  })
  await page.route('**/api/refresh', (route) => route.fulfill({ json: refresh(account(route)) }))
  return () => {
    assert.ok(waiting)
    waiting = false
    signedIn = true
  }
}

// The worker form can reach Docker before the profile exists. Install both
// routes before navigation so these checks never touch the host's Docker engine.
async function mockDocker(page, engine) {
  let started = false
  let ready = false
  const hasWorker = () => engine.state.profiles.some((profile) => profile.runner === 'docker')
  await page.route('**/api/docker-status', (route) => {
    assert.equal(route.request().method(), 'POST')
    ready = started
    const status =
      hasWorker() && !ready
        ? {
            state: 'stopped',
            detail: 'Docker Desktop Linux engine is offline',
            hint: 'Start Docker Desktop in Linux container mode. Wait for the engine to run, then check again.',
            canStart: true,
          }
        : { state: 'ready', detail: 'linux 29.5.2', canStart: false }
    return route.fulfill({ json: status })
  })
  await page.route('**/api/start-docker', (route) => {
    assert.equal(route.request().method(), 'POST')
    assert.deepEqual(route.request().postDataJSON(), { confirmed: true })
    assert.ok(hasWorker() && !started)
    started = true
    return route.fulfill({ json: { starting: true } })
  })
  page.on('request', (request) => {
    if (request.url().endsWith('/api/login') && hasWorker() && !ready)
      errors.push('Login attempted before Docker reported a ready Linux engine')
  })
}

async function addDockerWorker(page, button, engine) {
  const finishLogin = await mockLogin(page, engine, 'manual')
  await page.getByLabel('Worker name').fill('Isolated')
  await button('Show Docker option').click()
  await page.getByRole('radio', { name: /^Docker/ }).click()
  await button('Add worker account').click()
  await button('Start Docker Desktop').waitFor()
  await page.getByText('Docker Desktop Linux engine is offline', { exact: true }).waitFor()
  assert.equal(engine.state.profiles[0].runner, 'docker')
  const login = button('Get Google sign-in link')
  assert.ok(!(await login.isVisible()) || (await login.isDisabled()))
  return finishLogin
}

// Keep Windows account management, the CLI and Google fully mocked even on
// Windows CI. The board still talks to the real loopback server and test repo.
async function windowsProfiles({ page, button, capture, engine }) {
  const profiles = engine.state.profiles
  const calls = []
  let installed = false
  let denyCreation = true
  let waiting
  let finish = false
  await page.route('**/api/*', async (route) => {
    const req = route.request()
    const name = new URL(req.url()).pathname.split('/').pop()
    if (['state', 'project', 'inspect'].includes(name)) return route.fallback()
    const body = req.postDataJSON()
    const send = (json) => route.fulfill({ json })
    assert.equal(req.method(), 'POST')
    if (name === 'profile') {
      assert.equal(body.runner, 'windows')
      assert.equal(body.windowsUser, undefined)
      const worker = { ...body, id: String(profiles.length + 1).padStart(16, '0'), models: [] }
      profiles.push(worker)
      return send(worker)
    }
    if (name === 'install-cli') {
      assert.deepEqual(body, { confirmed: true })
      assert.equal(installed, false)
      installed = true
      return send({ installed: true, restart: false })
    }
    const worker = profiles.find((item) => item.id === body.id)
    assert.ok(worker, 'Unknown worker for ' + name)
    const { id } = worker
    if (name === 'native-status')
      return send({ platform: 'win32', ready: installed, canInstall: !installed, sizeMB: 312 })
    if (name === 'login-link') {
      if (waiting !== id) return send({ waiting: false })
      if (!finish) return send({ waiting: true, mode: 'browser', url: googleLink })
      waiting = undefined
      finish = false
      Object.assign(worker, { checkedAt: Date.now(), remembered: true, models: ['test-model'] })
      return send({ mode: 'browser', waiting: false, checked: true })
    }
    if (name === 'refresh') return send(worker)
    calls.push([name, worker.name])
    if (name === 'windows-setup') {
      assert.deepEqual(body, { id, confirmed: true })
      assert.ok(installed && !worker.windowsUser)
      if (denyCreation) {
        denyCreation = false
        return route.fulfill({ status: 400, json: { error: 'Administrator declined the request.' } })
      }
      worker.windowsUser = 'Agy-' + id
      return send({ user: worker.windowsUser })
    }
    assert.ok(worker.windowsUser)
    if (name === 'windows-remove') {
      assert.deepEqual(body, { id, confirmed: true })
      delete worker.windowsUser
      return send({})
    }
    assert.deepEqual(body, { id })
    if (name === 'login') {
      assert.equal(waiting, undefined)
      waiting = id
      return send({ mode: 'browser' })
    }
    if (name === 'cancel-login') {
      assert.equal(waiting, id)
      waiting = undefined
      return send({})
    }
    if (name === 'stop') {
      assert.ok(worker.checkedAt)
      delete worker.checkedAt
      delete worker.remembered
      worker.models = []
      return send(worker)
    }
    throw new Error('Unexpected Windows profile call ' + name)
  })
  await page.getByLabel('Or enter its full path').fill(repo)
  await button('Open').click()
  const windows = page.getByRole('radio', { name: /^Windows profile/ })
  const create = button('Create Windows user')
  const login = button('Sign in with Google')
  const link = page.getByRole('link', { name: 'Open Google sign-in' })
  for (const name of ['Tara', 'Robin']) {
    const first = name === 'Tara'
    if (!first) await button('Add account').first().click()
    await page.getByLabel('Worker name').fill(name)
    assert.equal(await windows.isChecked(), !first)
    assert.equal(await page.getByRole('radio', { name: /^Standalone VM/ }).count(), 0)
    if (first) await windows.check()
    await capture(first ? 'windows-profile-choice' : 'windows-profile-add')
    await button('Add worker account').click()
    if (first) {
      const install = button('Install Antigravity CLI')
      await install.waitFor()
      assert.equal(installed, false)
      assert.deepEqual(calls, [])
      assert.match(await page.locator('body').innerText(), /312 MB/)
      await install.click()
    }
    await create.waitFor()
    const panel = page.locator(first ? '.setup' : '.inspector')
    const text = await panel.innerText()
    assert.match(text, new RegExp(name))
    assert.match(text, /standard/i)
    assert.match(text, /administrator approval \(UAC\)/i)
    assert.doesNotMatch(text, /PowerShell|terminal|Docker|WSL|Ubuntu/i)
    assert.equal(profiles.at(-1).windowsUser, undefined)
    await capture(first ? 'windows-profile-setup' : 'windows-profile-second')
    if (first) {
      assert.deepEqual(calls, [])
      await create.click()
      await page.getByText('Administrator declined the request.').waitFor()
      assert.equal(profiles[0].windowsUser, undefined)
    }
    await create.click()
    await login.waitFor()
    assert.ok(profiles.at(-1).windowsUser)
    assert.match(await panel.innerText(), new RegExp(profiles.at(-1).windowsUser))
    assert.equal(await page.getByTestId('remember').count(), 0)
    await login.click()
    await link.waitFor()
    if (first) {
      await capture('windows-profile-link')
      await page.reload()
      await button('Copy Google link').waitFor()
      await button('Cancel sign-in').click()
      await login.click()
      await link.waitFor()
    }
    assert.equal(await link.getAttribute('href'), googleLink)
    assert.doesNotMatch(await panel.innerText(), /terminal|paste|PowerShell/i)
    finish = true
    if (first) await button('Open board').click()
    else await button('Sign out').waitFor()
  }
  assert.notEqual(profiles[0].windowsUser, profiles[1].windowsUser)
  const original = structuredClone(profiles[0])
  await capture('windows-profile-active')
  const remove = button('Remove Windows user')
  await remove.click()
  assert.match(await page.locator('.inspector .confirm').innerText(), /Sign out first/)
  await button('Keep user').click()
  await button('Sign out').click()
  await button('Sign out').click()
  await login.waitFor()
  assert.ok(!profiles[1].checkedAt && profiles[1].windowsUser)
  await remove.click()
  await button('Keep user').click()
  assert.ok(profiles[1].windowsUser)
  await remove.click()
  const warning = await page.locator('.inspector .confirm').innerText()
  assert.match(warning, /Robin/)
  assert.match(warning, new RegExp(profiles[1].windowsUser))
  assert.match(warning, /files/i)
  assert.match(warning, /doesn.t revoke Google tokens/i)
  await capture('windows-profile-remove')
  await remove.click()
  await create.waitFor()
  assert.equal(profiles[1].windowsUser, undefined)
  assert.deepEqual(profiles[0], original)
  await button('Close details').click()
  await button('Chat').click()
  await button('Access: Plan').click()
  await button(/^Full access/).click()
  await page.getByLabel('Message', { exact: true }).fill('Check the project')
  await button('Send message').click()
  const consent = page.getByRole('dialog', { name: 'Allow full access?' })
  await consent.waitFor()
  assert.match(await consent.innerText(), /Tara.*Windows user/i)
  await button('Cancel').click()
  assert.equal(engine.state.tasks.length, 0)
  assert.deepEqual(calls, [
    ['windows-setup', 'Tara'],
    ['windows-setup', 'Tara'],
    ['login', 'Tara'],
    ['cancel-login', 'Tara'],
    ['login', 'Tara'],
    ['windows-setup', 'Robin'],
    ['login', 'Robin'],
    ['stop', 'Robin'],
    ['windows-remove', 'Robin'],
  ])
}

async function visit(width, data, scenario) {
  const engine = new Engine(join(tmp, 'settings'), data, fixture)
  const app = await serve(engine, 0, data.desktop ? () => {} : undefined)
  const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: 'reduce' })
  page.setDefaultTimeout(30000)
  page.on('pageerror', (e) => errors.push(e.message))
  const button = (name) => page.getByRole('button', { name, exact: typeof name === 'string' })
  const capture = async (name) => {
    await page.evaluate(() => document.fonts.ready)
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      name + ' page overflow',
    )
    if (shots) await page.screenshot({ path: join(shots, name + '-' + width + '.png') })
  }
  try {
    if (!data.demo) {
      await mockDocker(page, engine)
      // No UI test may launch a real Windows administrator prompt.
      await page.route('**/api/windows-*', (route) => {
        errors.push('Unexpected Windows management call')
        return route.fulfill({ status: 400, json: { error: 'Windows management disabled in tests.' } })
      })
      // Never run an installed CLI on the computer running browser tests.
      await page.route('**/api/native-status', (route) =>
        route.fulfill({ json: { ready: true, canInstall: false, platform: 'win32' } }),
      )
    }
    if (data.edition)
      await page.route('**/api/state', async (route) => {
        const response = await route.fetch()
        await route.fulfill({ response, json: { ...(await response.json()), edition: data.edition } })
      })
    await page.goto(app.url)
    await scenario({ page, button, capture, engine })
    assert.equal(new URL(page.url()).hash, '')
  } catch (e) {
    console.error((await page.locator('body').innerText()).slice(-850))
    throw e
  } finally {
    // A state poll may still be inside its route handler when the test ends.
    await page.unrouteAll({ behavior: 'ignoreErrors' })
    await page.close()
    await app.close()
  }
}
try {
  for (const width of [390, 1440]) {
    await visit(width, { ...emptyState(), desktop: true, edition: 'standalone' }, testWindowsRecovery)
    await visit(width, { ...emptyState(), desktop: true, edition: 'standalone' }, testWindowsVerify)
    await visit(width, sampleState(), testModels)
    await visit(width, sampleState(), testContext)
    await visit(width, sampleState(), testSettings)
    await visit(width, sampleState(), testUsage)
    await visit(width, emptyState(), testInstall)
    await visit(width, { ...emptyState(), desktop: true, edition: 'standalone' }, windowsProfiles)
    await visit(
      width,
      { ...emptyState(), desktop: true, edition: 'standalone' },
      async ({ page, button, capture, engine }) => {
        const unexpected = []
        page.on('request', (req) => {
          if (/\/api\/(?:private-|start-docker|docker-status)/.test(req.url())) unexpected.push(req.url())
        })
        let installs = 0
        let restoring = false
        await mockLogin(page, engine, 'browser')
        await page.route('**/api/native-status', (route) =>
          route.fulfill({
            json: { platform: 'win32', canInstall: !installs, ready: !!installs, sizeMB: 336 },
          }),
        )
        await page.route('**/api/install-cli', (route) => {
          assert.deepEqual(route.request().postDataJSON(), { confirmed: true })
          installs++
          return route.fulfill({ json: { installed: true, restart: false } })
        })
        await page.getByLabel('Or enter its full path').fill(repo)
        await button('Open').click()
        await page.getByLabel('Worker name').fill('Native')
        assert.ok(await page.getByRole('radio', { name: /^This computer/ }).isChecked())
        await capture('windows-native-choice')
        await button('Add worker account').click()
        const install = button('Install Antigravity CLI')
        await install.waitFor()
        assert.equal(installs, 0)
        await capture('windows-native-setup')
        await install.click()
        await button('Sign in with Google').click()
        await button('Cancel sign-in').click()
        assert.equal(installs, 1)
        assert.equal(engine.state.profiles[0].runner, 'native')
        await page.route('**/api/login-link', (route) =>
          route.fulfill({ json: { mode: 'browser', waiting: restoring, restoring, checked: true } }),
        )
        restoring = true
        await page.reload()
        await page.getByText('Checking saved sign-in', { exact: true }).waitFor()
        assert.equal(await page.getByText('Waiting for Google', { exact: true }).count(), 0)
        await capture('windows-native-restore')
        restoring = false
        await button('Sign in with Google').waitFor()
        assert.equal(installs, 1)
        assert.deepEqual(unexpected, [])
      },
    )
  }
  for (const [edition, name, runner] of [
    ['standalone', 'Standalone', 'standalone'],
    ['wsl', 'WSL', 'private'],
    ['docker', 'Docker', 'docker'],
  ]) {
    await visit(
      edition === 'standalone' ? 390 : 1440,
      { ...emptyState(), desktop: true, edition },
      async ({ page, button, engine, capture }) => {
        await page.getByTestId('edition').waitFor()
        assert.equal(await page.getByTestId('edition').innerText(), name + ' edition')
        await page.getByLabel('Or enter its full path').fill(repo)
        await button('Open').click()
        await page.getByLabel('Worker name').fill('Lyra')
        await page.getByRole('radio', { name: /^Windows profile/ }).waitFor()
        if (edition === 'standalone') await button('Show other options').click()
        const radio = page.getByRole('radio', { name: new RegExp('^' + name) })
        assert.equal(await radio.isChecked(), edition !== 'standalone')
        await radio.check()
        await capture('edition-' + edition)
        if (edition !== 'standalone') await button('Show other options').click()
        assert.equal(await page.getByRole('radio').count(), 5)
        if (edition === 'docker') return
        let provisioned = false
        await page.route('**/api/private-status', (route) =>
          route.fulfill({ json: { platform: 'win32', ready: provisioned } }),
        )
        let release
        const pending = new Promise((resolve) => {
          release = resolve
        })
        await page.route('**/api/private-progress', (route) =>
          route.fulfill({ json: { stage: 'Downloading Ubuntu · 82 MB of 245 MB' } }),
        )
        await page.route('**/api/private-setup', async (route) => {
          if (edition === 'standalone') await pending
          assert.deepEqual(route.request().postDataJSON(), {
            id: engine.state.profiles[0].id,
            confirmed: true,
          })
          provisioned = true
          return route.fulfill({ json: { platform: 'win32', ready: true } })
        })
        await mockLogin(page, engine, 'browser')
        await button('Add worker account').click()
        await button('Set up').waitFor()
        assert.equal(engine.state.profiles[0].runner, runner)
        const info = await page.locator('body').innerText()
        if (edition === 'standalone') assert.match(info, /QEMU and Ubuntu/)
        else assert.match(info, /WSL with a distribution/)
        await capture('setup-' + edition)
        await button('Set up').click()
        if (edition === 'standalone') {
          try {
            await page.getByText('Downloading Ubuntu', { exact: true }).waitFor()
            await capture('standalone-installing')
          } finally {
            release()
          }
        }
        const remember = page.getByTestId('remember')
        assert.ok(await remember.isChecked())
        if (edition === 'wsl') await remember.uncheck()
        await capture('login-' + edition)
        const request = page.waitForRequest('**/api/login')
        await button('Sign in with Google').click()
        assert.deepEqual((await request).postDataJSON(), {
          id: engine.state.profiles[0].id,
          remember: edition === 'standalone',
        })
        await button('Copy Google link').waitFor()
        await button('Cancel sign-in').click()
      },
    )
  }
  for (const width of [390, 1440]) {
    await visit(width, { ...emptyState(), desktop: true }, async ({ page, button, capture, engine }) => {
      let provisioned = false
      let dockerCalls = 0
      page.on('request', (request) => {
        if (/\/api\/(docker-status|start-docker)$/.test(request.url())) dockerCalls++
      })
      const platform = width === 390 ? 'darwin' : 'win32'
      await page.route('**/api/private-status', (route) =>
        route.fulfill({
          json: {
            platform,
            ready: provisioned,
            ...(!provisioned && { error: 'Set up private workers to continue.' }),
          },
        }),
      )
      await page.route('**/api/private-setup', (route) => {
        assert.deepEqual(route.request().postDataJSON(), { id: engine.state.profiles[0].id, confirmed: true })
        provisioned = true
        return route.fulfill({ json: { ready: true, platform } })
      })
      const finish = await mockLogin(page, engine, 'browser')
      await page.getByLabel('Or enter its full path').fill(repo)
      await button('Open').click()
      await page.getByLabel('Worker name').fill('Aurora')
      await page.getByRole('radio', { name: /^Separate Google account/ }).check()
      assert.equal(await page.getByRole('radio', { name: /^Windows profile/ }).count(), 0)
      await capture('private-choice')
      await button('Add worker account').click()
      await button('Set up').waitFor()
      assert.equal(engine.state.profiles[0].runner, 'private')
      assert.equal(provisioned, false)
      await capture('private-setup')
      await button('Set up').click()
      await button('Sign in with Google').click()
      const open = page.getByRole('link', { name: 'Open Google sign-in' })
      await open.waitFor()
      assert.equal(await open.getAttribute('href'), googleLink)
      await capture('private-link')
      await page.reload()
      await open.waitFor()
      await button('Cancel sign-in').click()
      await button('Sign in with Google').click()
      await button('Copy Google link').waitFor()
      assert.doesNotMatch(await page.locator('body').innerText(), /terminal|paste|PowerShell|Docker/i)
      finish()
      await button('Open board').click()
      await button('Add account').first().click()
      assert.ok(await page.getByRole('radio', { name: /^Separate Google account/ }).isChecked())
      assert.equal(dockerCalls, 0)
      await page.keyboard.press('Escape')
      if (width === 1440) {
        await page.route('**/api/doctor', (route) =>
          route.fulfill({ json: { checks: [], demo: false, installSupported: false } }),
        )
        await button('System check').first().click()
        await button('Quit AgySwarm').click()
        await page.getByTestId('quit-confirm').click()
        await page.getByText('AgySwarm has quit', { exact: true }).waitFor()
      }
    })
    await visit(width, emptyState(), async ({ page, button, capture, engine }) => {
      await button('Choose folder').waitFor()
      await capture('setup')
      const checks = [
        { id: 'git', name: 'Git', ok: true, detail: '2.50.1' },
        { id: 'agy', name: 'Antigravity CLI', ok: true, detail: cliVersion },
        { id: 'docker', name: 'Docker', ok: false, detail: 'Unavailable', hint: 'Start Docker Desktop' },
      ]
      await page.route('**/api/doctor', (route) =>
        route.fulfill({ json: { checks, demo: false, installSupported: true } }),
      )
      await button('System check').click()
      await page
        .getByText(/Only needed if you add a Docker worker/)
        .first()
        .waitFor()
      await capture('health')
      checks[1] = { id: 'agy', name: 'Antigravity CLI', ok: false, detail: 'Unavailable' }
      await button('Check again').click()
      const installer = button('Install for AgySwarm only')
      await installer.waitFor()
      assert.ok(await installer.isEnabled())
      {
        let requests = 0
        await page.route('**/api/install-cli', (route) => {
          requests++
          assert.equal(route.request().postDataJSON().confirmed, true)
          return route.fulfill({ json: { installed: true, restart: true } })
        })
        await installer.click()
        await button('Cancel').click()
        assert.equal(requests, 0)
        await installer.click()
        await button('Download and install').click()
        await page.getByText(/Installed. Close AgySwarm/).waitFor()
        assert.equal(requests, 1)
      }
      checks[1] = { id: 'agy', name: 'Antigravity CLI', ok: true, detail: cliVersion }
      checks[2] = { id: 'docker', name: 'Docker', ok: true, detail: 'linux 29.5.2' }
      await button('Check again').click()
      await page.getByText(/linux 29.5.2/).waitFor()
      await page.keyboard.press('Escape')
      await page.getByLabel('Or enter its full path').fill(repo)
      await page.route(
        '**/api/project',
        (route) => route.fulfill({ status: 400, json: { error: 'Read-only test workspace' } }),
        { times: 1 },
      )
      await button('Open').click()
      await page.getByText('Read-only test workspace').waitFor()
      await button('Open').click()
      const finishLogin = await addDockerWorker(page, button, engine)
      await capture('docker-stopped')
      await Promise.all([
        page.waitForResponse('**/api/start-docker'),
        page.waitForResponse('**/api/docker-status'),
        button('Start Docker Desktop').click(),
      ])
      await page
        .getByRole('button', { name: 'Get Google sign-in link', exact: true, disabled: false })
        .waitFor()
      await capture('connect')
      await page.evaluate(() =>
        Object.defineProperty(navigator, 'clipboard', {
          value: {
            writeText: async (value) => {
              window.testCopied = value
            },
          },
        }),
      )
      await button('Get Google sign-in link').click()
      await button('Copy Google link').click()
      await button('Link copied').waitFor()
      assert.equal(await page.evaluate(() => window.testCopied), googleLink)
      assert.equal(
        await page.getByRole('link', { name: 'Open Google sign-in' }).getAttribute('href'),
        googleLink,
      )
      assert.ok(!JSON.stringify(engine.state).includes(googleLink))
      await button('Stop waiting').click()
      await button('Link copied').waitFor({ state: 'hidden' })
      finishLogin()
      await button('Check sign-in').click()
      await button('Start chatting').waitFor()
      await button('Open board').waitFor()
      await page.getByRole('heading', { name: 'Isolated is connected' }).waitFor()
      await page.getByText('1 model', { exact: true }).waitFor()
      await capture('connected')
      await button('Start chatting').click()
      await button('Access: Plan').waitFor()
      await page.getByLabel('Message', { exact: true }).fill('hello')
      await button('Send message').click()
      const replies = page.getByText('Here is my test response.', { exact: true })
      await replies.waitFor()
      await engine.idle()
      const greeting = engine.state.messages.find(
        (message) => message.sender === 'user' && message.text === 'hello',
      )
      assert.ok(greeting)
      const chatTask = engine.state.tasks.find((task) => task.message === greeting.id)
      assert.equal(chatTask?.mode, 'plan')
      assert.equal(chatTask.status, 'done')
      await page.reload()
      await page.getByText('hello', { exact: true }).waitFor()
      await replies.waitFor()
      await capture('first-chat')
      await button('Board').click()
      await page.getByPlaceholder('Describe the change').waitFor()
      assert.equal(await page.getByText('hello', { exact: true }).count(), 0)
      if (width === 390) return
      await page.getByPlaceholder('Describe the change').fill('Update the sample')
      await page.getByLabel('Model for Isolated').selectOption('test-model')
      await button('Start task').click()
      await page.getByText('Edited app.txt.', { exact: true }).waitFor()
      const edit = engine.state.tasks.find((task) => task.title === 'Update the sample')
      assert.equal(edit?.turns[0].model, 'test-model')
      assert.equal(readFileSync(join(repo, 'app.txt'), 'utf8'), 'initial\n')
      await capture('task')
      await button('Close details').click()
      await page.reload()
      await page.getByText('Ready to review', { exact: true }).first().waitFor()
      await page.getByText('Update the sample', { exact: true }).first().click()
      await button('Review changes').click()
      await button('Merge into main').waitFor()
      await capture('review')
      await button('Merge into main').click()
      await button('Commit and merge').click()
      await page
        .getByText(/^Merged/)
        .first()
        .waitFor()
      // Git for Windows may check the reviewed change out as CRLF.
      assert.match(readFileSync(join(repo, 'app.txt'), 'utf8'), /^updated\r?\n$/)
      await button('Close details').click()
      await button('Chat').click()
      await page.getByLabel('Message', { exact: true }).fill('What changed?')
      await button('Send message').click()
      await replies.nth(1).waitFor()
      await button('Board').click()
      await button('Pause queue').click()
      await button('Resume queue').waitFor()
      assert.ok(engine.state.paused)
      const agent = engine.state.profiles[0].id
      for (const prompt of ['Queued first', 'Queued second'])
        await engine.action('launch', { project: engine.state.projects[0].id, workers: [{ agent }], prompt })
      await page.getByText('Queued second', { exact: true }).first().click()
      await button('Edit task').click()
      await page.getByLabel('Instructions', { exact: true }).fill('Updated priority')
      await capture('queue-editor')
      await button('Save').click()
      await button('Run next').click()
      await page.waitForFunction(() =>
        document.querySelector('.card.queued')?.textContent?.includes('Updated priority'),
      )
      assert.equal(engine.state.tasks.find((t) => t.status === 'queued').title, 'Updated priority')
    })
    await visit(width, emptyState(), async ({ page, button, engine }) => {
      await page.getByLabel('Or enter its full path').fill(repo)
      await button('Open').click()
      await addDockerWorker(page, button, engine)
      const saved = structuredClone(engine.state.profiles)
      await button('Add an account without Docker').click()
      assert.ok(await page.getByRole('radio', { name: /^Separate Google account/ }).isChecked())
      await button('Back to sign-in').click()
      await button('Use this computer').click()
      await page.getByLabel('Worker name').waitFor()
      assert.ok(await page.getByRole('radio', { name: /^This computer/ }).isChecked())
      assert.deepEqual(engine.state.profiles, saved)
    })
    await visit(width, emptyState(), async ({ page, button, capture, engine }) => {
      const finishLogin = await mockLogin(page, engine, 'browser')
      await page.getByLabel('Or enter its full path').fill(repo)
      await button('Open').click()
      await page.getByLabel('Worker name').fill('Local')
      await page.getByText('This computer', { exact: true }).click()
      await button('Add worker account').click()
      const signIn = button('Sign in with Google')
      await signIn.waitFor()
      assert.equal(engine.state.profiles[0].runner, 'native')
      await signIn.click()
      const cancel = button('Cancel sign-in')
      await cancel.waitFor()
      await page.getByText('Waiting for Google', { exact: true }).waitFor()
      await capture('native-waiting')
      // Reattach on reload, then exercise cancellation and a fresh browser login.
      await page.reload()
      await Promise.all([page.waitForResponse('**/api/cancel-login'), cancel.click()])
      await signIn.waitFor()
      assert.equal(await button('Start chatting').count(), 0)
      await Promise.all([page.waitForResponse('**/api/login-link'), signIn.click()])
      await cancel.waitFor()
      finishLogin()
      await button('Start chatting').waitFor()
      assert.deepEqual(engine.state.profiles[0].models, ['test-model'])
      await button('Open board').click()
      await page.getByPlaceholder('Describe the change').waitFor()
      await capture('first-board')
      await page.reload()
      await page.getByPlaceholder('Describe the change').waitFor()
      await button('Chat').click()
      await page.getByLabel('Message', { exact: true }).waitFor()

      // Launching from the modal should open the response, even without a patch.
      await button(/^New task/)
        .first()
        .click()
      const dialog = page.getByRole('dialog')
      await dialog.getByPlaceholder('Describe the change').fill('hello')
      await dialog.getByRole('button', { name: 'Start task' }).click()
      const reply = page.locator('.inspector').getByText(greetingReply, { exact: true })
      await reply.waitFor()
      await engine.idle()
      const task = engine.state.tasks.find((item) => item.title === 'hello')
      assert.equal(task?.status, 'done')
      assert.equal(task.noChanges, true)
      assert.equal(task.changes.files, 0)
      assert.ok(!task.commit)
      await button('Close details').click()
      const preview = page.locator('.card.done').filter({ hasText: greetingReply })
      if (width === 390) await button(/^Done\s*1$/).click()
      await preview.getByText('No file changes', { exact: true }).waitFor()
      await capture('no-changes')

      // Earlier versions left these same clean checkouts in Needs you. Opening
      // the project should inspect the original worktree and recover the reply.
      task.status = 'review'
      delete task.noChanges
      await Promise.all([page.waitForResponse('**/api/inspect'), page.reload()])
      // Opening the modal did not change the user's explicit Chat preference.
      await page.getByLabel('Message', { exact: true }).waitFor()
      await button('Board').click()
      if (width === 390) await button(/^Done\s*1$/).click()
      await preview.click()
      await reply.waitFor()
      assert.equal(task.status, 'done')
      assert.equal(task.noChanges, true)
      assert.equal(await button('Review changes').count(), 0)
    })
    await visit(width, sampleState(), async ({ page, button, capture, engine }) => {
      await page.getByText('Update sidebar navigation states', { exact: true }).first().waitFor()
      await capture('board')
      await button('Echo details').click()
      await page.getByText(/46% remaining/).waitFor()
      await capture('account')
      await button('Pause Echo').click()
      await button('Resume Echo').waitFor()
      assert.equal(engine.state.profiles.find((p) => p.name === 'Echo').paused, true)
      await button('Resume Echo').click()
      await button('Pause Echo').waitFor()
      await button('Close details').click()
      await button(/^New task/)
        .first()
        .click()
      await button('Swarm').click()
      await page.locator('dialog .crew button').first().click()
      await page.getByPlaceholder('Describe the goal').fill('Split the search work between these sessions')
      assert.ok(await button('Draft plan').isEnabled())
      await capture('launch')
      await page.keyboard.press('Escape')
      await button('Chat').click()
      await page.getByText('What should we prioritize before the next release?').waitFor()
      await capture('thread')
      await button('Find in chat').click()
      await page.locator('#chat-find-input').fill('LATENCY')
      await page
        .getByText(/Search latency/)
        .first()
        .waitFor()
      assert.equal(await page.getByText(/What should we prioritize/).count(), 0)
      await capture('find')
      await button('Close find').click()
      await button('Chat actions').click()
      const downloading = page.waitForEvent('download')
      await button('Export Markdown').click()
      const file = await downloading
      assert.match(file.suggestedFilename(), /\.md$/)
      const markdown = readFileSync(await file.path(), 'utf8')
      assert.match(markdown, /What should we prioritize/)
      assert.match(markdown, /Search latency/)
      assert.ok(!markdown.includes(engine.state.projects[0].root))
      await file.delete()
      await button('New chat').click()
      await page.getByLabel('Chat name').fill('Release checks')
      await button('Create').click()
      await page.getByText('Release checks', { exact: true }).first().waitFor()
      await button('Chat actions').click()
      await button('Rename chat').click()
      await page.getByLabel('Chat name').fill('Release prep')
      await button('Save').click()
      await page.getByText('Release prep', { exact: true }).first().waitFor()
      await button('Tools').click()
      await page.getByText('README.md', { exact: true }).click()
      await page.getByRole('tab', { name: 'Skills' }).click()
      await page.getByText('review', { exact: true }).click()
      await page.getByRole('tab', { name: 'MCP' }).click()
      await page.getByText('workspace', { exact: true }).first().waitFor()
      await capture('tools')
      const control = page.getByRole('switch', { name: 'workspace' })
      await control.click()
      await page.locator('[role="switch"][aria-label="workspace"][aria-checked="false"]').waitFor()
      await control.click()
      await page.locator('[role="switch"][aria-label="workspace"][aria-checked="true"]').waitFor()
      await button('Done').click()
      await button('Access: Plan').click()
      await button(/^Full access/).click()
      await page.getByLabel('Message', { exact: true }).fill('Review the release notes together')
      await capture('compose')
      await button('Send message').click()
      await page.getByText('Allow full access?').waitFor()
      await button('Cancel').click()
      assert.equal(
        engine.state.tasks.some((t) => t.access === 'full'),
        false,
      )
      await button('Access: Full access').click()
      await button(/^EditEdits|^Edit Edits/).click()
      await button('Send message').click()
      await page.getByText('Review the release notes together', { exact: true }).first().waitFor()
      const tasks = engine.state.tasks.filter((t) => t.thread === engine.state.threads.at(-1).id)
      assert.ok(tasks.length >= 2)
      for (const task of tasks) {
        assert.deepEqual(task.files, ['README.md'])
        assert.deepEqual(task.skills, ['review'])
        assert.equal(task.access, 'edit')
      }
      await capture('sent')
      await button('Board').click()
      if (width === 1440) {
        await button('Use light theme').click()
        await capture('light')
        await page.route('**/api/state', (route) => route.abort())
        await page.getByText(/Connection lost/).waitFor({ timeout: 14000 })
        await page.unroute('**/api/state')
        await button('Retry').first().click()
        await page.getByText(/Connection lost/).waitFor({ state: 'hidden' })
      }
    })
  }
  const longChat = sampleState()
  longChat.threads = [{ id: 'other', project: 'demo', title: 'Other chat' }]
  longChat.messages.push({
    id: 'excluded',
    project: 'demo',
    sender: 'user',
    time: Date.now(),
    thread: 'other',
    text: 'Different conversation only',
  })
  for (let i = 0; i < 105; i++)
    longChat.messages.push({
      id: 'turn' + i,
      project: 'demo',
      sender: 'user',
      time: Date.now() + i,
      text: 'Message ' + i,
    })
  await visit(320, longChat, async ({ page, button, capture }) => {
    await button('Chat').click()
    await page.getByText('Message 104', { exact: true }).waitFor()
    await button('Find in chat').click()
    await page.locator('#chat-find-input').fill('prioritize')
    await page.getByText('What should we prioritize before the next release?').waitFor()
    await capture('archive-search')
    await button('Close find').click()
    await button('Chat actions').click()
    const downloading = page.waitForEvent('download')
    await button('Export Markdown').click()
    const file = await downloading
    const markdown = readFileSync(await file.path(), 'utf8')
    assert.match(markdown, /What should we prioritize/)
    assert.match(markdown, /Message 104/)
    assert.doesNotMatch(markdown, /Different conversation only/)
    await file.delete()
  })
  assert.deepEqual(errors, [])
  console.log('Desktop and mobile checks passed.')
} finally {
  await browser.close()
  rmSync(tmp, { recursive: true, force: true, maxRetries: 3 })
}
