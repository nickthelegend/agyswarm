import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import type { AgyOptions } from '../src/agy.js'
import { Engine } from '../src/engine.js'
import type { Profile, Project, Task } from '../src/model.js'
import { emptyState, load, save } from '../src/storage.js'

// Use the real scheduler and Git checkouts, but only in disposable repositories.
// Every worker is an injected function. No sign-in, containers or VM are used.
async function fixture(t: TestContext, respond?: (call: AgyOptions) => Promise<void>) {
  const temp = realpathSync(mkdtempSync(join(tmpdir(), 'agyswarm settings ')))
  const root = join(temp, 'state')
  const calls: AgyOptions[] = []
  const engine = new Engine(root, emptyState(), async (call) => {
    calls.push(call)
    call.onEvent({ type: 'conversation', id: 'session-' + calls.length })
    if (respond) await respond(call)
    else call.onEvent({ type: 'text', text: 'Worker reply' })
  })
  t.after(async () => {
    await engine.close()
    rmSync(temp, { recursive: true, force: true, maxRetries: 5 })
  })
  const { state } = engine
  const action = (name: string, data: Record<string, unknown>) => engine.action(name, data)
  const project = async (name: string) => {
    const cwd = join(temp, name)
    mkdirSync(cwd)
    const git = (...args: string[]) => execFileSync('git', args, { cwd, stdio: 'pipe' })
    git('init', '-q', '-b', 'main')
    git(
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=test@example.test',
      'commit',
      '--no-gpg-sign',
      '--allow-empty',
      '-qm',
      'Fixture',
    )
    return (await action('project', { root: cwd })) as Project
  }
  const profile = async (name: string, runner: Profile['runner'] = 'docker') => {
    const p = (await action('profile', { name, runner, model: 'Mock' })) as Profile
    p.checkedAt = 1
    p.models = [p.model]
    return { agent: p.id }
  }
  const first = await project('one')
  const second = await project('two')
  const a = await profile('A', 'native')
  const b = await profile('B')
  const set = (project: Project, instructions: string, maxParallel: number) =>
    action('swarm-settings', { project: project.id, instructions, maxParallel })
  const launch = async (project: Project, worker: typeof a, prompt: string) =>
    (await action('launch', { project: project.id, workers: [worker], prompt })) as Task
  return { root, engine, state, action, calls, first, second, profile, a, b, set, launch }
}

async function until(check: () => boolean) {
  const deadline = Date.now() + 30_000
  while (!check()) {
    assert.ok(Date.now() < deadline, 'Timed out waiting for a fixture worker')
    await delay(15)
  }
}

test('settings validate together, reject stale edits and persist only the intended scope', async (t) => {
  const { engine, action, root, first, second, state, set } = await fixture(t)
  assert.equal(state.maxParallel, undefined)
  state.cliInstall = { phase: 'downloading', received: 123 }
  const update = (data: Record<string, unknown>) =>
    action('swarm-settings', { project: first.id, instructions: '  First only  ', maxParallel: 32, ...data })
  await update({ previousInstructions: '', previousMaxParallel: 0 })
  assert.equal(first.instructions, 'First only')
  assert.equal(second.instructions, undefined)
  assert.equal(state.maxParallel, 32)
  assert.doesNotMatch(readFileSync(join(root, 'state.json'), 'utf8'), /cliInstall/)
  assert.equal(state.cliInstall.received, 123)
  const before = JSON.stringify(state)
  for (const maxParallel of [undefined, null, true, '3', -1, 1.5, 33, NaN, Infinity])
    await assert.rejects(update({ maxParallel, instructions: 'Changed' }), /parallel worker limit/)
  for (const instructions of [null, undefined, 77, false, 'a\0b', 'a'.repeat(4001)])
    await assert.rejects(update({ instructions, maxParallel: 1 }), /instructions/)
  await assert.rejects(update({ project: 'gone', maxParallel: 1 }), /no longer exists/)
  for (const stale of [{ previousInstructions: '' }, { previousMaxParallel: 0 }])
    await assert.rejects(
      update({ ...stale, instructions: 'Changed', maxParallel: 1 }),
      /Settings changed\. Reopen Swarm settings and try again\./,
    )
  assert.equal(JSON.stringify(state), before)
  await set(second, 'x'.repeat(4000), 2)
  assert.equal(load(root).projects[0].instructions, 'First only')
  assert.equal(load(root).projects[1].instructions?.length, 4000)
  await update({
    instructions: '  \n ',
    maxParallel: 0,
    previousMaxParallel: 2,
    previousInstructions: 'First only',
  })
  await engine.close()
  const saved = load(root)
  assert.equal(saved.maxParallel, 0)
  assert.equal(saved.projects[0].instructions, undefined)
  assert.equal(saved.projects[1].instructions?.length, 4000)
  assert.equal(saved.cliInstall, undefined)
  save(root, { ...saved, maxParallel: -1 })
  assert.throws(() => load(root), /Unexpected state/)
  save(root, { ...saved, projects: [{ ...first, instructions: '\0' }] })
  assert.throws(() => load(root), /Unexpected state/)
})

test('chat preferences are private to a project and independent of sharing peer messages', async (t) => {
  const { engine, action, calls, state, first, second, a, b, set } = await fixture(t)
  const chat = async (project: Project, worker: typeof a, text: string) => {
    await action('chat', { project: project.id, workers: [worker], text, shareContext: false })
    await engine.idle()
    return calls.at(-1)!
  }
  await set(first, 'Use TypeScript', 0)
  await chat(first, b, 'Private peer question')
  const original = await chat(first, a, 'Hello')
  assert.match(original.prompt, /Project instructions.*Use TypeScript.*Hello/s)
  assert.doesNotMatch(original.prompt, /Private peer question|Worker reply/)
  assert.equal(original.mode, 'plan')
  assert.equal(original.fullAccess, false)
  const unrelated = await chat(second, a, 'Different project')
  assert.doesNotMatch(unrelated.prompt, /Use TypeScript|Hello/)
  await set(first, ' Use TypeScript ', 1)
  assert.equal((await chat(first, a, 'Follow up')).conversationId, 'session-2')
  await set(first, 'Use JavaScript', 1)
  const changed = await chat(first, a, 'New preferences')
  assert.equal(changed.conversationId, undefined)
  assert.equal(changed.cwd, original.cwd)
  assert.match(changed.prompt, /Use JavaScript/)
  assert.doesNotMatch(changed.prompt, /TypeScript|Private peer question/)
  assert.equal((await chat(second, a, 'Still separate')).conversationId, 'session-3')
  await set(first, '', 0)
  const cleared = await chat(first, a, 'Cleared')
  assert.equal(cleared.conversationId, undefined)
  assert.doesNotMatch(cleared.prompt, /Project instructions|TypeScript|JavaScript/)
  assert.ok(state.messages.every((m) => !m.text.includes('Use TypeScript')))
  assert.equal(state.tasks[1].turns[0].prompt, 'Hello')
})

test('planner and approved board tasks receive current preferences without bypassing approval', async (t) => {
  const proposed: { agent: string; id: string; title: string; prompt: string; dependsOn: string[] }[] = []
  const { engine, action, calls, state, first, a, b, set } = await fixture(t, async (call) => {
    if (call.finalOnly) call.onEvent({ type: 'text', text: JSON.stringify({ tasks: proposed }) })
  })
  for (const worker of [a, b])
    proposed.push({ ...worker, id: worker.agent, title: 'Piece', prompt: 'Implement a piece', dependsOn: [] })
  await set(first, 'Read the guide', 1)
  const plan = (await action('launch', {
    project: first.id,
    workers: [a, b],
    strategy: 'swarm',
    prompt: 'Implement and test',
  })) as Task
  await engine.idle()
  assert.equal(plan.status, 'review')
  assert.match(calls[0].prompt, /Read the guide.*Plan only.*Return ONLY JSON.*Implement and test/s)
  assert.equal(calls[0].mode, 'plan')
  await set(first, 'Check formatting', 2)
  assert.equal(state.tasks.length, 1)
  assert.equal(calls.length, 1)
  await action('approve', { id: plan.id })
  await engine.idle()
  assert.equal(calls.length, 3)
  for (const call of calls.slice(1)) {
    assert.match(call.prompt, /Check formatting.*Implement a piece/s)
    assert.doesNotMatch(call.prompt, /Read the guide/)
    assert.equal(call.mode, 'accept-edits')
  }
})

test('instruction changes isolate active turns, late conversation IDs, queued follow-ups and restart recovery', async (t) => {
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const { engine, action, calls, first, set, launch, root, a } = await fixture(t, async (call) => {
    if (call.prompt.endsWith('Active')) {
      await gate
      call.onEvent({ type: 'conversation', id: 'late-session' })
    }
  })
  await set(first, 'Original preferences', 0)
  const task = await launch(first, a, 'Active')
  try {
    await until(() => calls.length === 1)
    await set(first, 'Revised preferences', 1)
    assert.equal(task.status, 'running')
    assert.equal(task.conversationId, 'session-1')
    assert.equal(calls[0].signal.aborted, false)
    assert.match(calls[0].prompt, /Original preferences.*Active/s)
    const interrupted = new Engine(join(root, 'recovery'), load(root))
    try {
      assert.equal(interrupted.state.tasks[0].status, 'failed')
      assert.equal(interrupted.state.tasks[0].conversationId, undefined)
    } finally {
      await interrupted.close()
    }
  } finally {
    release()
  }
  await engine.idle()
  assert.equal(task.status, 'done')
  assert.equal(task.conversationId, undefined)
  await action('follow', { id: task.id, prompt: 'Follow up' })
  await engine.idle()
  assert.equal(calls[1].conversationId, undefined)
  assert.match(calls[1].prompt, /Revised preferences.*Follow up/s)
  assert.doesNotMatch(calls[1].prompt, /Original preferences/)
  assert.equal(task.conversationId, 'session-2')
  await action('pause', { paused: true })
  await action('follow', { id: task.id, prompt: 'Queued' })
  await set(first, '', 0)
  assert.equal(task.status, 'queued')
  assert.equal(task.conversationId, undefined)
  assert.equal(load(root).tasks[0].conversationId, undefined)
  await action('pause', { paused: false })
  await engine.idle()
  assert.equal(calls[2].prompt, 'Queued')
  assert.equal(calls[2].conversationId, undefined)
  assert.equal(calls[2].cwd, calls[0].cwd)
})

test('global capacity spans projects, reacts to changes and respects per-worker and queue pauses', async (t) => {
  const release = new Map<string, () => void>()
  const { engine, action, state, first, second, profile, a, b, set, launch, calls } = await fixture(
    t,
    async (call) => {
      if (!['First', 'Second'].includes(call.prompt)) return
      await new Promise<void>((resolve) => {
        release.set(call.prompt, resolve)
        call.signal.addEventListener('abort', () => resolve(), { once: true })
      })
    },
  )
  const c = await profile('C')
  await action('pause', { paused: true })
  await set(first, '', 1)
  const one = await launch(first, a, 'First')
  const sameWorker = await launch(first, a, 'Also first')
  const two = await launch(second, b, 'Second')
  const three = await launch(second, c, 'Third')
  await action('worker-pause', { id: c.agent, paused: true })
  await set(first, '', 2)
  assert.ok(state.tasks.every((task) => task.status === 'queued'))
  await set(second, '', 1)
  await action('pause', { paused: false })
  try {
    await until(() => release.has('First'))
    assert.equal(one.status, 'running')
    assert.equal(two.status, 'queued')
    await set(second, '', 2)
    assert.equal(two.status, 'running')
    assert.equal(sameWorker.status, 'queued')
    await until(() => release.has('Second'))
    await set(first, '', 1)
    assert.ok(calls.every((call) => !call.signal.aborted))
    release.get('First')!()
    await until(() => one.status === 'done')
    assert.equal(two.status, 'running')
    assert.equal(sameWorker.status, 'queued')
    await set(first, '', 0)
    assert.equal(sameWorker.status, 'running')
    assert.equal(three.status, 'queued')
    await action('worker-pause', { id: c.agent, paused: false })
    assert.equal(three.status, 'running')
  } finally {
    for (const resolve of release.values()) resolve()
  }
  await engine.idle()
  assert.ok(state.tasks.every((task) => task.status === 'done'))
})

test('a higher global limit preserves the two-turn Standalone cap and lets other runners proceed', async (t) => {
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const { engine, first, second, a, calls, profile, set, launch } = await fixture(t, () => gate)
  try {
    await set(first, '', 1)
    const guests = []
    for (const name of ['One', 'Two', 'Three'])
      guests.push(await launch(first, await profile(name, 'standalone'), name))
    const native = await launch(second, a, 'Native')
    assert.equal(native.status, 'queued')
    await set(second, '', 4)
    assert.deepEqual(
      guests.map((task) => task.status),
      ['running', 'running', 'queued'],
    )
    assert.equal(native.status, 'running')
  } finally {
    release()
  }
  await engine.idle()
  assert.equal(calls.length, 4)
})
