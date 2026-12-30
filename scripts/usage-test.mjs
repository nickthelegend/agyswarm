import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { usageReport } from '../dist/src/usage.js'

// Run in a fresh demo visit. Exercise the actual tabs, including the mobile dock.
export async function testUsage({ page, button, capture, engine }) {
  const dashboard = page.getByTestId('usage')
  const total = page.getByTestId('usage-total')
  const download = button('Export CSV')
  const settings = button('Swarm settings')
  const checkLayout = async (name) => {
    await capture(name)
    for (const part of [dashboard, page.locator('.topbar')])
      assert.ok(await part.evaluate((node) => node.scrollWidth <= node.clientWidth), name + ' overflow')
  }
  const checkTotal = async (expected) => {
    await total.waitFor()
    assert.equal(await total.innerText(), expected)
  }

  await settings.waitFor()
  await button('Chat').click()
  await settings.waitFor()
  await button('Usage').click()
  await settings.waitFor()
  await checkTotal('87,413')
  for (const count of [
    '65,558',
    '21,855',
    '40,208',
    '6,991',
    '35,054',
    'Gemini Carbon',
    'Gemini Neon',
    'Gemini Helium',
    'Gemini Hydrogen',
  ])
    assert.ok((await dashboard.innerText()).includes(count), count)
  await checkLayout('usage')
  const theme = async (label) => {
    const drawer = button(/^Switch project,/)
    if (await drawer.isVisible()) await drawer.click()
    await button(label).click()
    if (await drawer.isVisible()) await button('Close menu').click()
  }
  await theme('Use light theme')
  await checkLayout('usage-light')
  await theme('Use dark theme')
  await dashboard.getByRole('button', { name: /Echo/ }).click()
  await page.getByText(/46% remaining/).waitFor()
  await capture('usage-account')
  await button('Close details').click()

  // Isolate mixed-age and missing reports without changing the shared demo.
  const data = structuredClone(engine.state)
  const project = data.projects[0]
  data.projects.push({ ...project, id: 'other', name: 'second-project' })
  const example = data.tasks.find((task) => task.status === 'done')
  const turn = (id, days, usage, other = false) => {
    const startedAt = Date.now() - days * 86400000 - 60000
    return {
      ...example,
      id,
      project: other ? 'other' : project.id,
      turns: [
        { prompt: 'Never export this prompt', text: '', model: id, usage, startedAt, endedAt: startedAt + 1 },
      ],
    }
  }
  data.tasks = [
    turn('recent', 0, { input: 9, output: 3 }),
    turn('older', 3, { total: 300 }),
    turn('oldest', 10, { total: 9000 }),
    turn('unreported', 0, undefined),
    turn('other-model', 2, { total: 50 }, true),
  ]
  const mock = (route) => route.fulfill({ json: data })
  await page.route('**/api/state', mock)
  try {
    await page.reload()
    await checkTotal('9,312')
    assert.match(await dashboard.innerText(), /3\/4 turns reported/)
    await checkLayout('usage-partial')
    await button('24 hours').click()
    await checkTotal('12')
    await button('7 days').click()
    await checkTotal('312')
    await button('All projects').click()
    await checkTotal('362')
    const pending = page.waitForEvent('download')
    await download.click()
    const file = await pending
    assert.match(file.suggestedFilename(), /\.csv$/i)
    const csv = readFileSync(await file.path(), 'utf8').replace(/^\uFEFF/, '')
    await file.delete()
    assert.equal(csv, usageReport(data, undefined, '7d').csv)
    assert.match(csv, /other-model/)
    assert.doesNotMatch(csv, /oldest|Never export this prompt/)

    data.tasks = [turn('unreported', 0, undefined)]
    await page.reload()
    await checkTotal('Unavailable')
    assert.match(await dashboard.innerText(), /0\/1 turn reported/)
    await checkLayout('usage-missing')
    data.tasks = [turn('zero', 0, { total: 0 })]
    await page.reload()
    await checkTotal('0')
    // The new turn starts after this view mounted. The live poll must refresh All time too.
    const live = turn('arrived', 0, { total: 17 })
    live.turns[0].startedAt = Date.now()
    delete live.turns[0].endedAt
    live.status = 'running'
    data.tasks.push(live)
    await total.filter({ hasText: /^17$/ }).waitFor()
    data.tasks = Array.from({ length: 8 }, (_, i) => turn('extra-model-' + i, 0, { total: i + 1 }))
    await page.reload()
    await checkTotal('36')
    const last = dashboard.getByText('extra-model-0', { exact: true })
    assert.equal(await last.count(), 0)
    await button('Show all 8').click()
    await last.waitFor()
    await button('Show fewer').click()
    assert.equal(await last.count(), 0)
    data.tasks = []
    await page.reload()
    await dashboard.getByText('No usage yet').waitFor()
    assert.ok(!(await download.isVisible()) || (await download.isDisabled()))
    await checkLayout('usage-empty')
  } finally {
    await page.unroute('**/api/state', mock)
  }
  await button('Board').click()
  await page.reload()
  await page.getByLabel('Search tasks').waitFor()
}
