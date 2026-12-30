import assert from 'node:assert/strict'

export async function testSettings({ page, button, capture, engine }) {
  const open = button('Swarm settings')
  const instructions = page.getByLabel('Project instructions', { exact: true })
  const parallel = page.getByLabel('Parallel workers', { exact: true })
  const save = button('Save settings')
  const value = 'Use TypeScript for new files.\nRun npm test before handing off changes.'
  await open.click()
  assert.equal(await parallel.inputValue(), '0')
  assert.equal(await instructions.getAttribute('maxlength'), '4000')
  await instructions.fill(value)
  await parallel.selectOption('2')
  await capture('swarm-settings')
  await save.click()
  await save.waitFor({ state: 'hidden' })
  assert.equal(engine.state.projects[0].instructions, value)
  assert.equal(engine.state.maxParallel, 2)
  await page.reload()
  await open.click()
  assert.equal(await instructions.inputValue(), value)
  assert.equal(await parallel.inputValue(), '2')
  await button('Clear instructions').click()
  await page.keyboard.press('Escape')
  await instructions.waitFor({ state: 'hidden' })
  assert.equal(engine.state.projects[0].instructions, value)
  await open.click()
  await instructions.fill('Unsent draft')
  await engine.action('swarm-settings', {
    project: engine.state.projects[0].id,
    instructions: 'Newer instructions',
    maxParallel: 1,
  })
  await save.click()
  await page.getByText(/Settings changed. Reopen/).waitFor()
  assert.equal(await instructions.inputValue(), 'Unsent draft')
  assert.equal(engine.state.maxParallel, 1)
  await button('Cancel').click()
  await open.click()
  assert.equal(await instructions.inputValue(), 'Newer instructions')
  await button('Clear instructions').click()
  await parallel.selectOption('0')
  await save.click()
  await instructions.waitFor({ state: 'hidden' })
  assert.equal(engine.state.projects[0].instructions, undefined)
  assert.equal(engine.state.maxParallel, 0)
}
