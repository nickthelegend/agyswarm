import assert from 'node:assert/strict'
import { version } from '../dist/src/cli-version.js'

// Simulate one server-side download shared by the dialog and any tab that
// opens later. No network downloads or actual CLI probes in browser tests.
export async function testInstall({ page, button, capture, engine }) {
  let progress
  let setup
  let installed = false
  let attempts = 0
  let cancels = 0
  let finish
  const transfer = {
    phase: 'downloading',
    received: 126_000_000,
    total: 335_930_880,
    bytesPerSecond: 3_200_000,
  }
  await page.route('**/api/state', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...(await response.json()), ...setup, cliInstall: progress } })
  })
  await page.route('**/api/doctor', (route) =>
    route.fulfill({
      json: {
        checks: [
          { id: 'git', name: 'Git', ok: true, detail: '2.50.1' },
          { id: 'agy', name: 'Antigravity CLI', ok: installed, detail: installed ? version : 'Unavailable' },
          { id: 'docker', name: 'Docker', ok: false, detail: 'Unavailable' },
        ],
        demo: false,
        installSupported: true,
      },
    }),
  )
  await page.route('**/api/install-cli', async (route) => {
    assert.deepEqual(route.request().postDataJSON(), { confirmed: true })
    assert.equal(progress, undefined)
    attempts++
    progress = transfer
    const result = await new Promise((resolve) => {
      finish = resolve
    })
    return route.fulfill(result)
  })
  await page.route('**/api/cancel-install-cli', (route) => {
    assert.deepEqual(route.request().postDataJSON(), {})
    assert.equal(progress?.phase, 'downloading')
    progress = undefined
    cancels++
    finish({ status: 400, json: { error: 'CLI download canceled.' } })
    return route.fulfill({ json: { canceled: true } })
  })

  const bar = page.getByRole('progressbar')
  const panel = page.getByTestId('install-progress')
  const cancel = button('Cancel download')
  const open = () => button('System check').first().click()
  await open()
  await button('Install for AgySwarm only').click()
  assert.equal(attempts, 0)
  await button('Download and install').click()
  await bar.waitFor()
  assert.equal(await bar.getAttribute('aria-valuenow'), '37')
  assert.match(await panel.innerText(), /126\.0 \/ 335\.9 MB/)
  assert.match(await panel.innerText(), /3\.2 MB\/s/)
  assert.match(await panel.innerText(), /209\.9 MB left/)
  assert.match(await panel.innerText(), /About 1m 6s/)
  await capture('cli-download')
  await page.keyboard.press('Escape')
  await open()
  await cancel.click()
  await button('Try again').waitFor()
  assert.match(await page.getByRole('dialog').innerText(), /CLI download canceled\./)
  assert.deepEqual([attempts, cancels], [1, 1])
  await button('Try again').click()
  await bar.waitFor()
  assert.equal(attempts, 2)
  progress = undefined
  installed = true
  finish({ json: { installed: true, restart: false } })
  await page.getByTestId('health-agy').getByText(version).waitFor()
  await page.keyboard.press('Escape')

  // A fresh page has no in-memory install request. Unknown length means
  // no percentage or ETA, and neither final phase can be canceled.
  installed = false
  progress = { phase: 'downloading', received: 12_000_000 }
  await page.reload()
  await open()
  await bar.waitFor()
  assert.equal(await bar.getAttribute('aria-valuenow'), null)
  assert.match(await panel.innerText(), /12\.0 MB/)
  assert.doesNotMatch(await panel.innerText(), /%| left/)
  await cancel.waitFor()
  for (const phase of ['verifying', 'installing']) {
    progress = { ...progress, phase }
    await panel.getByText(new RegExp(phase, 'i')).waitFor()
    assert.equal(await cancel.count(), 0)
  }
  installed = true
  progress = undefined
  await page.getByTestId('health-agy').getByText(version).waitFor()
  // Both worker setup paths pick up another tab's download after reload.
  // No real account, CLI check, Windows user or installer can be started.
  let releaseProbe
  let initialProbe
  await page.route('**/api/native-status', async (route) => {
    const ready = installed
    const pending = initialProbe
    initialProbe = undefined
    if (pending) await pending
    await route.fulfill({ json: { platform: 'win32', ready, canInstall: !ready, sizeMB: 336 } })
  })
  await page.route('**/api/login-link', (route) => route.fulfill({ json: { waiting: false } }))
  await page.route('**/api/refresh', (route) => route.fulfill({ json: { models: [] } }))
  for (const runner of ['native', 'windows']) {
    installed = false
    progress = transfer
    setup = {
      edition: 'standalone',
      projects: [{ id: '0123456789012345', name: 'Project', root: 'X:/project', base: 'x', branch: 'main' }],
      profiles: [{ id: '0011223344556677', runner, name: 'Worker', model: '', models: [], plan: '' }],
    }
    // Make the initial "missing" result arrive after the other tab
    // finished. The installer must queue a second check in both worker flows.
    initialProbe = new Promise((resolve) => {
      releaseProbe = resolve
    })
    const request = page.waitForRequest('**/api/native-status')
    await page.reload()
    await request
    await cancel.waitFor()
    assert.equal(await bar.getAttribute('aria-valuenow'), '37')
    assert.equal(await button('Install Antigravity CLI').count(), 0)
    await capture('cli-' + runner)
    installed = true
    progress = undefined
    await bar.waitFor({ state: 'hidden' })
    releaseProbe()
    await button(runner === 'native' ? 'Sign in with Google' : 'Create Windows user').waitFor()
  }
  assert.deepEqual([attempts, cancels], [2, 1])
  assert.equal(engine.state.profiles.length, 0)
}
