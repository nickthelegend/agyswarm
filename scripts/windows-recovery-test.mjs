import assert from 'node:assert/strict'

// All setup, status and link requests stay in this page's synthetic fixture.
// No Windows user, browser navigation or Google account is involved.
export async function testWindowsRecovery({ page, button, capture, engine }) {
  const primary = {
    id: '0000000000000001',
    name: 'First',
    runner: 'native',
    models: ['model'],
    model: 'model',
    plan: '',
    checkedAt: 1,
  }
  const second = {
    id: '0000000000000002',
    name: 'Second',
    runner: 'windows',
    models: [],
    model: '',
    plan: '',
  }
  const state = {
    ...engine.state,
    edition: 'standalone',
    desktop: true,
    projects: [{ id: 'demo', name: 'Project', root: 'X:/project', base: 'x', branch: 'main' }],
    profiles: [primary],
  }
  const valid = 'https://accounts.google.com/o/oauth2/v2/auth?client_id=example&state=example'
  const invalid = valid + '&code=invalid-test-value'
  let link
  let logins = 0
  let refreshes = 0
  let canceled = 0
  await page.route('**/api/*', (route) => {
    const req = route.request()
    const action = new URL(req.url()).pathname.split('/').pop()
    const send = (json) => route.fulfill({ json })
    if (action === 'state') return send(state)
    if (action === 'inspect') return send(state.projects[0])
    const body = req.postDataJSON()
    if (action === 'profile') {
      assert.equal(body.runner, 'windows')
      assert.equal(body.name, 'Second')
      state.profiles.push(second)
      return send(second)
    }
    assert.equal(body.id, second.id)
    if (action === 'native-status') return send({ platform: 'win32', ready: true, canInstall: false })
    if (action === 'windows-setup') {
      assert.equal(body.confirmed, true)
      second.windowsUser = 'Agy-' + second.id
      second.error = 'Previous check failed.'
      second.remembered = true
      return send({ user: second.windowsUser })
    }
    if (action === 'refresh') {
      refreshes++
      // Older servers recorded a check timestamp even after a failed probe.
      second.checkedAt = 2
      second.error = 'Saved sign-in expired.'
      return send(second)
    }
    if (action === 'login') {
      logins++
      second.error = undefined
      second.checkedAt = undefined
      link = logins === 1 ? invalid : valid
      return send({ mode: 'browser' })
    }
    if (action === 'login-link') return send({ mode: 'browser', waiting: !!link, url: link })
    if (action === 'cancel-login') {
      canceled++
      link = undefined
      return send({})
    }
    throw Error('Unexpected action ' + action)
  })
  await page.reload()
  const add = button('Add another account')
  await add.click()
  await button('Back').click()
  await page.getByRole('heading', { name: 'First is connected' }).waitFor()
  await add.click()
  assert.ok(await page.getByRole('radio', { name: /^Windows profile/ }).isChecked())
  await page.getByLabel('Worker name').fill('Second')
  await button('Add worker account').click()
  await button('Create Windows user').click()
  await button('Check sign-in').click()
  await page.getByText('Saved sign-in expired.').waitFor()
  const login = button('Sign in with Google')
  const open = page.getByRole('link', { name: 'Open Google sign-in' })
  await login.waitFor()
  assert.doesNotMatch(await page.locator('body').innerText(), /Windows remembers your Google sign-in/)
  await capture('windows-recovery')
  await Promise.all([page.waitForResponse('**/api/cancel-login'), login.click()])
  await page.getByText(/wasn’t a Google link/).waitFor()
  assert.equal(await open.count(), 0)
  assert.equal(canceled, 1)
  await login.click()
  await open.waitFor()
  assert.equal(await open.getAttribute('href'), valid)
  await page.reload()
  await page.getByRole('heading', { name: 'Sign in to Second' }).waitFor()
  await open.waitFor()
  await capture('windows-resumed')
  const select = page.getByRole('combobox', { name: 'Switch worker' })
  await select.selectOption(primary.id)
  await page.getByRole('heading', { name: 'First is connected' }).waitFor()
  assert.equal(await open.count(), 0)
  await select.selectOption(second.id)
  await open.waitFor()
  link = undefined // Canceled from a second tab, not an instruction to refresh.
  await login.waitFor()
  assert.equal(refreshes, 1)
  link = valid // Another tab started a new attempt before this click.
  await login.click()
  await open.waitFor()
  assert.equal(logins, 2)
  assert.equal(await open.getAttribute('href'), valid)
  await button('Cancel sign-in').click()
  await login.waitFor()
  assert.equal(await open.count(), 0)
  assert.equal(canceled, 2)
  assert.equal(primary.checkedAt, 1)
}
