import assert from 'node:assert/strict'

// Simulate a refreshed, account-specific model catalog without contacting a provider.
export async function testModels({ page, button, capture, engine }) {
  const data = structuredClone(engine.state)
  assert.ok(data.demo)
  const echo = data.profiles.find((item) => item.name === 'Echo')
  const orbit = data.profiles.find((item) => item.name === 'Orbit')
  const fixed = 'gemini-4-neon-high'
  const preset = 'gemini-pro-orchestrator-neon'
  const unknown = 'future-custom-1'
  Object.assign(echo, {
    model: unknown,
    models: [unknown, fixed, 'Gemini Neon', 'Gemini Carbon', preset, fixed],
  })
  Object.assign(orbit, { model: 'retired-model', models: ['Gemini Helium'] })
  await page.route('**/api/state', (route) => route.fulfill({ json: data }))
  await page.reload()
  await button(/^New task/)
    .first()
    .click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Echo', exact: true }).click()
  const model = page.getByLabel('Model for Echo', { exact: true })
  const effort = page.getByLabel('Effort for Echo', { exact: true })
  const values = (field) =>
    field.locator('option').evaluateAll((items) => items.map((option) => option.value))
  assert.equal(await model.inputValue(), unknown)
  assert.equal((await values(model)).filter((item) => item === fixed).length, 1)
  assert.ok(!(await values(model)).includes('Gemini Helium'))
  assert.match(
    await model.locator('option[value="' + fixed + '"]').innerText(),
    /Gemini Neon.*gemini-4-neon-high/,
  )
  await effort.selectOption('max')
  await model.selectOption('Gemini Neon')
  assert.equal(await effort.inputValue(), '')
  assert.deepEqual(await values(effort), ['', 'low', 'medium', 'high', 'xhigh'])
  await effort.selectOption('xhigh')
  await model.selectOption('Gemini Carbon')
  assert.equal(await effort.inputValue(), '')
  assert.ok(!(await values(effort)).includes('xhigh'))
  await effort.selectOption('medium')
  await model.selectOption(preset)
  assert.deepEqual(await values(effort), [''])
  assert.ok(await effort.isDisabled())
  await model.selectOption(fixed)
  assert.ok(await effort.isDisabled())
  assert.match(await dialog.innerText(), /Up to 512K context tokens/)
  await capture('model-fixed')

  await model.selectOption('::custom')
  await model.fill('custom-experiment')
  assert.ok(await effort.isEnabled())
  await effort.selectOption('max')
  await button('Choose from the model list').click()
  assert.equal(await model.inputValue(), '')
  await model.selectOption(fixed)
  await button('Swarm').click()
  await dialog.getByRole('button', { name: 'Orbit', exact: true }).click()
  assert.match(await dialog.innerText(), /not in|unavailable|no longer|not listed/i)
  await capture('model-stale')
  const other = page.getByLabel('Model for Orbit', { exact: true })
  assert.equal(await other.inputValue(), 'retired-model')
  await other.selectOption('Gemini Helium')
  await page.getByLabel('Effort for Orbit').selectOption('xhigh')
  assert.equal(await model.inputValue(), fixed)
  await page.getByPlaceholder('Describe the goal').fill('Review this project')
  await capture('model-swarm')
  await page.route('**/api/launch', (route) => route.fulfill({ json: data.tasks[0] }))
  const request = page.waitForRequest('**/api/launch')
  await button('Draft plan').click()
  assert.deepEqual((await request).postDataJSON().workers, [
    { agent: echo.id, model: fixed, effort: '' },
    { agent: orbit.id, model: 'Gemini Helium', effort: 'xhigh' },
  ])
}
