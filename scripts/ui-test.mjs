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
const fixture = async (options) => {
  if (options.mode === 'accept-edits') writeFileSync(join(options.cwd, 'app.txt'), 'updated\n')
  options.onEvent({
    type: 'text',
    text: options.mode === 'plan' ? 'Here is my test response.' : 'Edited app.txt.',
  })
  options.onEvent({ type: 'usage', input: 27, output: 18, total: 45 })
}
async function visit(width, data, scenario) {
  const engine = new Engine(join(tmp, 'settings'), data, fixture)
  const app = await serve(engine)
  const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: 'reduce' })
  page.setDefaultTimeout(9000)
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
    await page.goto(app.url)
    await scenario({ page, button, capture, engine })
    assert.equal(new URL(page.url()).hash, '')
  } catch (e) {
    console.error((await page.locator('body').innerText()).slice(-850))
    throw e
  } finally {
    await page.close()
    await app.close()
  }
}
try {
  for (const width of [390, 1440]) {
    await visit(width, emptyState(), async ({ page, button, capture, engine }) => {
      await button('Choose folder').waitFor()
      await capture('setup')
      const checks = [
        { id: 'git', name: 'Git', ok: true, detail: '2.50.1' },
        { id: 'agy', name: 'Antigravity CLI', ok: true, detail: '1.6.4' },
        { id: 'docker', name: 'Docker', ok: false, detail: 'Unavailable', hint: 'Start Docker Desktop' },
      ]
      await page.route('**/api/doctor', (route) =>
        route.fulfill({ json: { checks, demo: false, installSupported: true } }),
      )
      await button('System check').click()
      await page
        .getByText(/Start Docker Desktop/)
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
      checks[1] = { id: 'agy', name: 'Antigravity CLI', ok: true, detail: '1.6.4' }
      checks[2] = { id: 'docker', name: 'Docker', ok: true, detail: 'linux 29.5.2' }
      await button('Check again').click()
      await page.getByText(/linux 29.5.2/).waitFor()
      await page.keyboard.press('Escape')
      if (width === 390) return
      await page.getByLabel('Or enter its full path').fill(repo)
      await page.route(
        '**/api/project',
        (route) => route.fulfill({ status: 400, json: { error: 'Read-only test workspace' } }),
        { times: 1 },
      )
      await button('Open').click()
      await page.getByText('Read-only test workspace').waitFor()
      await button('Open').click()
      await page.getByLabel('Worker name').fill('Isolated')
      await page.getByText('Separate worker', { exact: true }).click()
      await button('Add worker account').click()
      await button('Sign in').waitFor()
      assert.equal(engine.state.profiles[0].runner, 'docker')
      await capture('connect')
      const example = 'https://accounts.google.com/o/oauth2/v2/auth?client_id=example&state=example'
      await page.evaluate(() =>
        Object.defineProperty(navigator, 'clipboard', {
          value: {
            writeText: async (value) => {
              window.testCopied = value
            },
          },
        }),
      )
      await page.route('**/api/login', (route) => route.fulfill({ json: {} }))
      await page.route('**/api/login-link', (route) =>
        route.fulfill({ json: { waiting: true, url: example } }),
      )
      await button('Use another browser').click()
      await button('Copy Google link').click()
      await button('Link copied').waitFor()
      assert.equal(await page.evaluate(() => window.testCopied), example)
      assert.ok(!JSON.stringify(engine.state).includes(example))
      await button('Stop waiting').click()
      // Simulate a successful sign-in, keeping the same actual app and transport.
      Object.assign(engine.state.profiles[0], { checkedAt: Date.now(), models: ['test-model'] })
      await page.getByPlaceholder('Describe the change').fill('Update the sample')
      await page.getByLabel('Model for Isolated').selectOption('test-model')
      await button('Start task').click()
      await page.getByText('Edited app.txt.', { exact: true }).waitFor()
      assert.equal(engine.state.tasks[0].turns[0].model, 'test-model')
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
      await button('Thread').click()
      await page.getByLabel('Message', { exact: true }).fill('What changed?')
      await button('Send message').click()
      await page.getByText('Here is my test response.', { exact: true }).waitFor()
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
      await button('Thread').click()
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
    await button('Thread').click()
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
