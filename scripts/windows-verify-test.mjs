import assert from 'node:assert/strict'

export async function testWindowsVerify({ page, button, capture, engine }) {
  const profiles = ['Atlas', 'Nova'].map((name, i) => ({
    id: String(i + 1).padStart(16, '0'),
    runner: 'windows',
    name,
    checkedAt: Date.now(),
    windowsUser: 'Agy-' + String(i + 1).padStart(16, '0'),
    windowsRestored: 'after-restart',
    remembered: true,
    models: ['gemini-helium-high'],
    model: '',
    plan: '',
  }))
  const state = {
    ...engine.state,
    desktop: true,
    edition: 'standalone',
    profiles,
    projects: [{ id: 'repo', name: 'sample', root: 'X:/demo', branch: 'main', base: 'x' }],
    tasks: [
      {
        id: 'existing',
        agent: profiles[0].id,
        project: 'repo',
        status: 'done',
        createdAt: Date.now(),
        title: 'Earlier work',
        mode: 'plan',
        dependsOn: [],
        turns: [{ model: '', text: '', prompt: 'done' }],
      },
    ],
  }
  let tests = 0
  await page.route('**/api/*', (route) => {
    const path = new URL(route.request().url()).pathname
    const send = (json) => route.fulfill({ json })
    if (path === '/api/state') return send(state)
    if (path === '/api/inspect') return send(state.projects[0])
    if (path === '/api/doctor')
      return send({
        checks: [
          { id: 'git', name: 'Git', ok: true, detail: 'Ready' },
          { id: 'agy', name: 'Antigravity CLI', ok: true, detail: 'Ready' },
        ],
      })
    if (path === '/api/windows-verify') {
      assert.deepEqual(route.request().postDataJSON(), {
        confirmed: true,
        accountsConfirmed: true,
        ids: profiles.map((p) => p.id),
        project: 'repo',
      })
      ++tests
      state.windowsCheck = { message: 'challenge', afterRestart: true, accounts: 'manual' }
      for (const [i, p] of profiles.entries())
        state.tasks.push({
          ...state.tasks[0],
          id: 'probe' + i,
          agent: p.id,
          message: 'challenge',
          turns: [
            {
              prompt: 'test',
              model: '',
              text: 'READY',
              endedAt: Date.now(),
              cliFirstMs: 50 + i * 100,
              cliResultMs: 1600,
            },
          ],
        })
      return send({ id: 'challenge' })
    }
    throw Error('Unexpected test request ' + path)
  })
  await page.reload()
  await page.locator('.topbar').waitFor()
  const drawer = button(/^Switch project,/)
  if (await drawer.isVisible()) await drawer.click()
  await button('System check').first().click()
  const panel = page.getByTestId('windows-verify')
  await panel.locator('summary').click()
  const run = button('Test parallel replies')
  await run.waitFor()
  assert.equal(tests, 0)
  assert.equal(await panel.getByText('Restored after restart', { exact: true }).count(), 2)
  assert.equal(await run.getAttribute('aria-disabled'), 'true')
  await panel.getByTestId('windows-verify-accounts').check()
  await run.click()
  await panel.getByText(/CLI sessions overlapped/).waitFor()
  assert.equal(tests, 1)
  await panel.getByText(/You confirmed two different accounts/).waitFor()
  assert.equal(await panel.getByTestId('windows-verify-accounts').isChecked(), false)
  await capture('windows-verify')
  await page.keyboard.press('Escape')
  assert.equal(engine.state.profiles.length, 0)
}
