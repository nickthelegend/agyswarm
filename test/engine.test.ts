import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { windowsRuntime } from '../src/agy.js'
import type { AgyOptions, runAgy } from '../src/agy.js'
import { Engine } from '../src/engine.js'
import { usageOf, type PlanItem, type Profile, type Project, type Task, type Worker } from '../src/model.js'
import { emptyState, load } from '../src/storage.js'
import type { TurnDiff } from '../src/worktrees.js'

function git(cwd: string, ...args: string[]) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

function repo(dir: string) {
  mkdirSync(dir)
  git(dir, 'init', '-q', '-b', 'main')
  git(dir, 'config', 'user.name', 'AgySwarm Test')
  git(dir, 'config', 'user.email', 'engine@example.test')
  git(dir, 'config', 'commit.gpgSign', 'false')
  writeFileSync(join(dir, '.gitattributes'), '* text=auto eol=lf\n')
  writeFileSync(join(dir, 'app.txt'), 'original\n')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-qm', 'initial')
  return dir
}

// All projects, profiles, checkouts and Git operations are temporary. Injecting
// the worker lets the actual scheduler run without any login or model traffic.
async function setup(t: TestContext, run: typeof runAgy) {
  const temp = realpathSync(mkdtempSync(join(tmpdir(), 'agy engine ')))
  const root = join(temp, 'profiles and state')
  mkdirSync(root)
  const source = repo(join(temp, 'project one'))
  const engine = new Engine(root, emptyState(), run)
  t.after(async () => {
    await engine.close()
    rmSync(temp, { recursive: true, force: true, maxRetries: 5 })
  })
  const { state } = engine
  const action = (name: string, data: Record<string, unknown>) => engine.action(name, data)
  const project = ((await action('project', { root: source })) as Project).id
  const account = async (
    name: string,
    runner: Profile['runner'],
    model: string,
    effort: string,
  ): Promise<Worker> => {
    const profile = (await action('profile', { name, runner, model, plan: 'Test plan' })) as Profile
    const current = state.profiles.find((p) => p.id === profile.id)!
    current.checkedAt = Date.now()
    current.models = [model]
    return { agent: profile.id, model, effort }
  }
  const first = await account('First', 'native', 'gemini-a', 'medium')
  const second = await account('Second', 'docker', 'gemini-b', 'high')
  const launch = async (prompt: string, strategy = 'task', workers = [first]) =>
    ((await action('launch', { project, workers, strategy, prompt })) as Task).id
  const task = (id: string) => state.tasks.find((item) => item.id === id)!
  return { temp, root, source, state, engine, action, project, launch, first, second, task }
}

async function waitUntil(check: () => boolean) {
  const deadline = Date.now() + 30_000
  while (!check()) {
    if (Date.now() > deadline) assert.fail('Worker did not reach the expected state')
    await delay(15)
  }
}

test('pause prevents dispatch, a native session runs one task at a time, and both queued and running tasks can be cancelled', async (t) => {
  const calls: AgyOptions[] = []
  const { engine, state, action, launch, task, first } = await setup(t, async (options) => {
    calls.push(options)
    if (calls.length === 1) {
      await new Promise<void>((resolve) =>
        options.signal.addEventListener('abort', () => resolve(), { once: true }),
      )
      throw new DOMException('Cancelled', 'AbortError')
    }
    options.onEvent({ type: 'text', text: 'Finished' })
  })
  await assert.rejects(action('profile', { name: 'Another native account', runner: 'native' }))
  await assert.rejects(launch('Duplicate agents', 'swarm', [first, first]))
  await action('pause', { paused: true })
  const a = await launch('Wait for cancellation')
  const b = await launch('Cancel before dispatch')
  const c = await launch('Next task')
  assert.ok(state.tasks.every((task) => task.status === 'queued'))
  assert.equal(calls.length, 0)
  await action('cancel', { id: b })
  await action('pause', { paused: false })
  await waitUntil(() => calls.length > 0)
  assert.equal(task(a).status, 'running')
  assert.equal(task(b).status, 'cancelled')
  assert.equal(task(c).status, 'queued')
  await action('pause', { paused: true })
  assert.equal(calls[0].signal.aborted, false)
  await action('cancel', { id: a })
  await engine.idle()
  assert.equal(calls[0].signal.aborted, true)
  assert.equal(task(a).status, 'cancelled')
  assert.equal(task(c).status, 'queued')
  await action('pause', { paused: false })
  await engine.idle()
  assert.equal(task(c).status, 'done')
  assert.equal(task(c).turns[0].text, 'Finished')
  assert.equal(calls.length, 2)
  assert.notEqual(calls[0].cwd, calls[1].cwd)
})

test('follow-up resumes the same conversation and checkout, preserving turn usage through review and cleanup', async (t) => {
  const calls: AgyOptions[] = []
  const { engine, root, source, launch, first, action, task } = await setup(t, async (options) => {
    calls.push(options)
    options.onEvent({ type: 'conversation', id: 'conversation-1' })
    options.onEvent({ type: 'text', text: 'Wrote ' })
    options.onEvent({ type: 'text', text: 'the file.' })
    options.onEvent({ type: 'usage', input: 8, output: 1, total: 9 })
    options.onEvent({ type: 'usage', input: 10, output: 3, cached: 6, reasoning: 1, total: 13 })
    writeFileSync(join(options.cwd, 'app.txt'), 'revision ' + calls.length + '\n')
  })
  const id = await launch('Write the file')
  await engine.idle()
  assert.equal(task(id).status, 'review')
  assert.equal(task(id).turns[0].text, 'Wrote the file.')
  assert.equal(calls[0].mode, 'accept-edits')
  assert.equal(calls[0].model, first.model)
  assert.equal(calls[0].effort, first.effort)
  assert.equal(calls[0].conversationId, undefined)
  await action('follow', { id, prompt: 'Write another revision' })
  await engine.idle()
  assert.equal(calls[1].conversationId, 'conversation-1')
  assert.equal(calls[1].cwd, calls[0].cwd)
  assert.equal(calls[1].home, calls[0].home)
  assert.notEqual(calls[0].cwd, source)
  assert.deepEqual(usageOf(task(id).turns), { input: 20, output: 6, total: 26, cached: 12, reasoning: 2 })
  assert.equal(readFileSync(join(source, 'app.txt'), 'utf8'), 'original\n')
  const diff = (await action('diff', { id })) as TurnDiff
  assert.match(diff.patch, /\+revision 2/)
  await assert.rejects(action('cleanup', { id }))
  await action('apply', { id })
  assert.equal(task(id).status, 'done')
  assert.equal(task(id).commit, git(source, 'rev-parse', 'HEAD'))
  assert.equal(readFileSync(join(source, 'app.txt'), 'utf8'), 'revision 2\n')
  assert.equal(git(source, 'status', '--porcelain'), '')
  await action('cleanup', { id })
  assert.equal(existsSync(calls[0].cwd), false)
  assert.equal(load(root).tasks.find((t) => t.id === id)?.turns.length, 2)
})

test('a failed run keeps its partial output and can be retried without approving changes', async (t) => {
  const calls: AgyOptions[] = []
  const { engine, action, launch, task } = await setup(t, async (options) => {
    calls.push(options)
    options.onEvent({ type: 'text', text: 'Draft' })
    if (calls.length === 1) throw new Error('Temporary model error')
  })
  const id = await launch('Research this project', 'plan')
  await engine.idle()
  assert.equal(task(id).status, 'failed')
  assert.equal(task(id).turns[0].text, 'Draft')
  assert.match(task(id).turns[0].error!, /Temporary model error/)
  await action('follow', { id })
  await engine.idle()
  assert.equal(calls.length, 2)
  assert.equal(calls[1].mode, 'plan')
  assert.equal(calls[1].cwd, calls[0].cwd)
  assert.equal(task(id).status, 'done')
  assert.equal(task(id).noChanges, true)
  assert.equal(task(id).commit, undefined)
})

test('chat fans out across isolated profiles and shares history only within the project', async (t) => {
  const calls: AgyOptions[] = []
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const { engine, state, temp, action, project, first, second } = await setup(t, async (options) => {
    calls.push(options)
    if (calls.length === 2) release()
    await gate
    options.onEvent({ type: 'text', text: 'Reply from ' })
    options.onEvent({ type: 'text', text: options.runner + ' session.' })
    options.onEvent({ type: 'usage', input: 7, output: 2 })
  })
  const workers = [first, second]
  try {
    await action('chat', { project, workers, text: 'Review the first project' })
    await waitUntil(() => calls.length === 2)
  } finally {
    release()
  }
  await engine.idle()
  assert.ok(calls.every((o) => o.mode === 'plan'))
  assert.notEqual(calls[0].home, calls[1].home)
  assert.notEqual(calls[0].cwd, calls[1].cwd)
  assert.equal(state.messages.length, 3)
  for (const worker of workers) {
    const reply = state.messages.find((m) => m.sender === worker.agent)!
    const task = state.tasks.find((t) => t.id === reply.task)!
    assert.equal(task.agent, worker.agent)
    assert.equal(task.message, state.messages.find((m) => !m.task)?.id)
    assert.equal(task.turns[0].text, reply.text)
    assert.equal(usageOf(task.turns).total, 9)
  }
  await action('chat', { project, workers: [first], text: 'Summarize both replies' })
  await engine.idle()
  assert.equal(calls.length, 3)
  assert.match(calls[2].prompt, /Review the first project/)
  assert.match(calls[2].prompt, /Reply from native session/)
  assert.match(calls[2].prompt, /Reply from docker session/)
  const other = (await action('project', { root: repo(join(temp, 'project two')) })) as Project
  await action('chat', { project: other.id, workers: [first], text: 'Only this project' })
  await engine.idle()
  assert.equal(calls.length, 4)
  assert.doesNotMatch(calls[3].prompt, /Review the first project|Reply from|Summarize both replies/)
})

test('swarm requires explicit approval, validates dependencies, pins operator-selected models and waits for applied work', async (t) => {
  const calls: AgyOptions[] = []
  let proposed: PlanItem[] = []
  let previousFile = ''
  const { engine, source, state, action, launch, task, first, second } = await setup(t, async (options) => {
    calls.push(options)
    if (options.mode === 'plan') {
      options.onEvent({ type: 'text', text: JSON.stringify({ tasks: proposed }) })
    } else if (options.runner === 'native') {
      writeFileSync(join(options.cwd, 'shared.txt'), 'first change\n')
      options.onEvent({ type: 'text', text: 'Created the file.' })
    } else {
      previousFile = readFileSync(join(options.cwd, 'shared.txt'), 'utf8')
      writeFileSync(join(options.cwd, 'test.txt'), 'second change\n')
      options.onEvent({ type: 'text', text: 'Added the test.' })
    }
  })
  proposed = [
    {
      ...first,
      id: 'file',
      title: 'Write a file',
      prompt: 'Create shared.txt',
      dependsOn: [],
      model: 'wrong-model',
    },
    {
      ...second,
      id: 'test',
      title: 'Test the file',
      prompt: 'Check shared.txt',
      dependsOn: ['file'],
      effort: 'low',
    },
  ]
  const id = await launch('Implement and test a change', 'swarm', [first, second])
  await engine.idle()
  assert.equal(calls.length, 1)
  assert.equal(calls[0].mode, 'plan')
  assert.equal(calls[0].finalOnly, true)
  assert.equal(state.tasks.length, 1)
  const tasks = task(id).proposal!
  assert.equal(tasks[0].model, first.model)
  assert.equal(tasks[1].effort, second.effort)
  for (const invalid of [
    [{ ...tasks[0], agent: 'not-in-swarm' }],
    [{ ...tasks[0], dependsOn: ['missing'] }],
    [{ ...tasks[0], dependsOn: ['test'] }, tasks[1]],
    [tasks[0], tasks[0]],
  ])
    await assert.rejects(action('approve', { id, tasks: invalid }))
  assert.equal(state.tasks.length, 1)
  await action('approve', { id, tasks })
  await engine.idle()
  assert.equal(state.tasks.length, 3)
  await assert.rejects(action('approve', { id, tasks }))
  assert.equal(calls.length, 2)
  const file = state.tasks.find((t) => t.title === tasks[0].title)!
  const check = state.tasks.find((t) => t.title === tasks[1].title)!
  assert.equal(file.status, 'review')
  assert.equal(check.status, 'queued')
  assert.deepEqual(check.dependsOn, [file.id])
  assert.equal(existsSync(join(source, 'shared.txt')), false)
  await action('diff', { id: file.id })
  await action('apply', { id: file.id })
  await engine.idle()
  assert.equal(calls.length, 3)
  assert.equal(calls[2].runner, 'docker')
  assert.equal(calls[2].model, second.model)
  assert.equal(calls[2].effort, second.effort)
  assert.equal(previousFile, 'first change\n')
  assert.equal(check.tree?.kind, 'clone')
  assert.equal(check.status, 'review')
  assert.equal(existsSync(join(source, 'test.txt')), false)
  await action('diff', { id: check.id })
  await action('apply', { id: check.id })
  assert.equal(readFileSync(join(source, 'test.txt'), 'utf8'), 'second change\n')
})

test('a malformed coordinator reply never launches workers or bypasses review', async (t) => {
  let runs = 0
  const { engine, state, action, launch, first, second, task } = await setup(t, async (options) => {
    runs++
    options.onEvent({ type: 'text', text: 'I could not finish the plan.' })
  })
  const id = await launch('Plan the changes', 'swarm', [first, second])
  await engine.idle()
  assert.ok(task(id).planError)
  assert.equal(task(id).proposal, undefined)
  await assert.rejects(action('approve', { id, tasks: [] }))
  await assert.rejects(action('apply', { id }))
  assert.equal(state.tasks.length, 1)
  assert.equal(runs, 1)
})

test('a restart keeps queued tasks paused and preserves interrupted work without replaying a model turn', async (t) => {
  let runs = 0
  const run: typeof runAgy = async (options) => {
    runs++
    await new Promise<void>((resolve) =>
      options.signal.addEventListener('abort', () => resolve(), { once: true }),
    )
  }
  const { root, engine, launch } = await setup(t, run)
  const active = await launch('Started before shutdown')
  const pending = await launch('Will run after resuming')
  await waitUntil(() => runs === 1)
  // A crash leaves exactly this on-disk snapshot. Stop the in-memory worker
  // before reconstructing the engine so it cannot modify the test checkouts.
  const snapshot = load(root)
  assert.equal(snapshot.tasks.find((t) => t.id === active)?.status, 'running')
  await engine.close()
  const restarted = new Engine(root, snapshot, run)
  try {
    assert.equal(restarted.state.paused, true)
    const interrupted = restarted.state.tasks.find((t) => t.id === active)!
    assert.equal(interrupted.status, 'failed')
    assert.ok(interrupted.turns[0].error)
    assert.ok(interrupted.turns[0].endedAt)
    assert.equal(restarted.state.tasks.find((t) => t.id === pending)?.status, 'queued')
    assert.equal(runs, 1)
  } finally {
    await restarted.close()
  }
})

test('named threads keep their own history, checkout and conversation within each project', async (t) => {
  const calls: AgyOptions[] = []
  const { action, engine, first, project, root, temp, state } = await setup(t, async (options) => {
    calls.push(options)
    options.onEvent({ type: 'conversation', id: 'conversation-' + calls.length })
    options.onEvent({ type: 'text', text: 'response-' + calls.length })
  })
  const { id: thread } = (await action('thread', { project, title: 'Review notes' })) as { id: string }
  const chat = { project, workers: [first] }
  await action('chat', { ...chat, text: 'Main discussion' })
  await engine.idle()
  await action('chat', { ...chat, thread, text: 'Named discussion' })
  await engine.idle()
  assert.doesNotMatch(calls[1].prompt, /Main discussion|response-1/)
  assert.equal(calls[1].conversationId, undefined)
  assert.notEqual(calls[1].cwd, calls[0].cwd)
  await action('chat', { ...chat, thread: 'main', text: 'Continue on main' })
  await engine.idle()
  assert.equal(calls[2].conversationId, 'conversation-1')
  assert.equal(calls[2].cwd, calls[0].cwd)
  assert.match(calls[2].prompt, /Main discussion/)
  assert.doesNotMatch(calls[2].prompt, /Named discussion|response-2/)
  await action('chat', { ...chat, thread, text: 'Continue review' })
  await engine.idle()
  assert.equal(calls[3].conversationId, 'conversation-2')
  assert.equal(calls[3].cwd, calls[1].cwd)
  assert.match(calls[3].prompt, /Named discussion/)
  assert.doesNotMatch(calls[3].prompt, /Main discussion|response-3/)
  const other = (await action('project', { root: repo(join(temp, 'other repo')) })) as Project
  await assert.rejects(action('chat', { ...chat, project: other.id, thread, text: 'Wrong project' }))
  assert.equal(state.messages.length, 8)
  assert.deepEqual(load(root).threads, [{ id: thread, project, title: 'Review notes' }])
})

test('turning off shared history keeps only addressed messages and resets the broader CLI conversation', async (t) => {
  const calls: AgyOptions[] = []
  const { action, engine, project, first, second } = await setup(t, async (options) => {
    calls.push(options)
    options.onEvent({ type: 'conversation', id: 'conversation-' + calls.length })
    options.onEvent({ type: 'text', text: 'answer-' + calls.length })
  })
  async function ask(worker: Worker, text: string, shareContext: boolean) {
    await action('chat', { project, workers: [worker], text, shareContext })
    await engine.idle()
    return calls.at(-1)!
  }
  await ask(second, 'Question for second', true)
  const shared = await ask(first, 'Question for first', true)
  assert.match(shared.prompt, /Question for second/)
  assert.match(shared.prompt, /answer-1/)
  const restricted = await ask(first, 'Private follow-up', false)
  assert.equal(restricted.conversationId, undefined)
  assert.match(restricted.prompt, /Question for first/)
  assert.match(restricted.prompt, /answer-2/)
  assert.doesNotMatch(restricted.prompt, /Question for second|answer-1/)
  const continued = await ask(first, 'Continue privately', false)
  assert.equal(continued.conversationId, 'conversation-3')
  assert.match(continued.prompt, /Private follow-up/)
  assert.doesNotMatch(continued.prompt, /Question for second|answer-1/)
  const restored = await ask(first, 'Share again', true)
  assert.match(restored.prompt, /Question for second/)
  assert.match(restored.prompt, /answer-1/)
})

test('full access requires confirmation for every send or retry and never carries into edit mode', async (t) => {
  const calls: AgyOptions[] = []
  const { action, engine, project, state, first } = await setup(t, async (options) => {
    calls.push(options)
    options.onEvent({ type: 'conversation', id: 'full-session' })
    if (calls.length === 1) throw new Error('Interrupted')
    options.onEvent({ type: 'text', text: 'Completed' })
  })
  const chat = { project, workers: [first], access: 'full', text: 'Work on this change' }
  for (const confirmedFullAccess of [undefined, false, 'true']) {
    await assert.rejects(action('chat', { ...chat, confirmedFullAccess }), /Confirm full access/)
  }
  assert.equal(state.messages.length, 0)
  assert.equal(state.tasks.length, 0)
  await action('chat', { ...chat, confirmedFullAccess: true })
  await engine.idle()
  const task = state.tasks[0]
  assert.equal(task.status, 'failed')
  assert.equal(calls[0].fullAccess, true)
  await assert.rejects(action('follow', { id: task.id }), /Confirm full access/)
  assert.equal(task.turns.length, 1)
  await action('follow', { id: task.id, confirmedFullAccess: true })
  await engine.idle()
  assert.equal(calls[1].fullAccess, true)
  assert.equal(task.status, 'done')
  assert.equal(task.noChanges, true)
  await assert.rejects(action('chat', chat), /Confirm full access/)
  await action('chat', { ...chat, access: 'edit' })
  await engine.idle()
  assert.equal(calls.length, 3)
  assert.equal(calls[2].mode, 'accept-edits')
  assert.equal(calls[2].fullAccess, false)
  assert.equal(calls[2].conversationId, undefined)
})

test('coding chat reuses the checkout, attaches committed files and requires fresh review before applying', async (t) => {
  const calls: AgyOptions[] = []
  const before: string[] = []
  const { action, engine, state, first, source, project } = await setup(t, async (options) => {
    calls.push(options)
    const file = join(options.cwd, 'app.txt')
    before.push(readFileSync(file, 'utf8'))
    writeFileSync(file, 'edited ' + calls.length + '\n')
    options.onEvent({ type: 'conversation', id: 'editing-session' })
    options.onEvent({ type: 'text', text: 'Edited the file' })
  })
  const chat = { project, workers: [first], access: 'edit', text: 'Revise this file' }
  assert.deepEqual(await action('files', { project, query: 'app' }), ['app.txt'])
  await assert.rejects(action('chat', { ...chat, files: ['.env'] }), /environment files/)
  await assert.rejects(action('chat', { ...chat, skills: ['bad/name'] }), /skill names/)
  assert.equal(state.messages.length, 0)
  await action('chat', { ...chat, files: ['app.txt'], skills: ['check-changes'] })
  await engine.idle()
  const original = state.tasks[0]
  assert.equal(original.status, 'review')
  assert.match(calls[0].prompt, /original/)
  assert.deepEqual(calls[0].skills, ['check-changes'])
  await action('diff', { id: original.id })
  await action('chat', { ...chat, text: 'Revise it again' })
  await engine.idle()
  const current = state.tasks[1]
  assert.equal(calls[1].conversationId, 'editing-session')
  assert.equal(calls[1].cwd, calls[0].cwd)
  assert.deepEqual(before, ['original\n', 'edited 1\n'])
  assert.equal(original.superseded, true)
  assert.equal(original.status, 'done')
  assert.equal(current.status, 'review')
  assert.equal(readFileSync(join(source, 'app.txt'), 'utf8'), 'original\n')
  await assert.rejects(action('apply', { id: original.id }))
  await assert.rejects(action('apply', { id: current.id }), /latest changes/)
  const diff = (await action('diff', { id: current.id })) as TurnDiff
  assert.match(diff.patch, /\+edited 2/)
  await action('apply', { id: current.id })
  assert.equal(readFileSync(join(source, 'app.txt'), 'utf8'), 'edited 2\n')
  assert.equal(current.status, 'done')
})

test('only the latest chat turn can clean a shared checkout and cleanup marks all owners', async (t) => {
  const { action, engine, project, first, state, root } = await setup(t, async (options) => {
    options.onEvent({ type: 'text', text: 'Reviewed the project' })
  })
  for (const text of ['Read the project', 'Summarize it']) {
    await action('chat', { project, workers: [first], text })
    await engine.idle()
  }
  const [earlier, latest] = state.tasks
  const dir = latest.tree!.dir
  assert.equal(earlier.tree!.dir, dir)
  assert.equal(earlier.status, 'done')
  assert.equal(latest.status, 'done')
  await assert.rejects(action('cleanup', { id: earlier.id }))
  assert.ok(existsSync(dir))
  assert.ok(state.tasks.every((task) => !task.cleanup))
  await action('cleanup', { id: latest.id })
  assert.equal(existsSync(dir), false)
  assert.ok(state.tasks.every((task) => task.cleanup))
  assert.ok(load(root).tasks.every((task) => task.cleanup))
})

test('an attachment added after the coding checkout cannot supersede its pending review', async (t) => {
  let calls = 0
  const { action, engine, project, first, state, source } = await setup(t, async (options) => {
    calls++
    writeFileSync(join(options.cwd, 'app.txt'), 'pending edit\n')
    options.onEvent({ type: 'text', text: 'Ready for review' })
  })
  const chat = { project, workers: [first], access: 'edit' }
  await action('chat', { ...chat, text: 'Edit app.txt' })
  await engine.idle()
  const prior = state.tasks[0]
  assert.equal(prior.status, 'review')
  writeFileSync(join(source, 'new.txt'), 'added later\n')
  git(source, 'add', 'new.txt')
  git(source, 'commit', '-qm', 'Add a file outside the pending checkout')
  assert.deepEqual(await action('files', { project, query: 'new.txt' }), ['new.txt'])
  const result = await action('chat', { ...chat, text: 'Also read this file', files: ['new.txt'] }).catch(
    (error: Error) => error,
  )
  await engine.idle()
  if (!(result instanceof Error)) assert.equal(state.tasks[1].status, 'failed')
  assert.equal(calls, 1)
  assert.equal(prior.status, 'review')
  assert.ok(!prior.superseded)
  const diff = (await action('diff', { id: prior.id })) as TurnDiff
  assert.match(diff.patch, /\+pending edit/)
  await action('apply', { id: prior.id })
  assert.equal(readFileSync(join(source, 'app.txt'), 'utf8'), 'pending edit\n')
  assert.equal(readFileSync(join(source, 'new.txt'), 'utf8'), 'added later\n')
})

test('a worker pause persists, finishes active work and resumes independently of a global pause', async (t) => {
  const calls: AgyOptions[] = []
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const { action, first, second, launch, root, engine, task } = await setup(t, async (options) => {
    calls.push(options)
    if (calls.length === 1) await gate
  })
  const active = await launch('Already working')
  const id = first.agent
  let waiting: string, other: string
  try {
    await waitUntil(() => calls.length === 1)
    await assert.rejects(action('worker-pause', { id, paused: 'true' }))
    await action('worker-pause', { id, paused: true })
    waiting = await launch('Wait for this worker')
    other = await launch('Other account', 'task', [second])
    assert.equal(load(root).profiles.find((p) => p.id === id)?.paused, true)
    assert.equal(task(active).status, 'running')
    assert.equal(calls[0].signal.aborted, false)
  } finally {
    release()
  }
  await engine.idle()
  assert.equal(task(active).status, 'done')
  assert.equal(task(other).status, 'done')
  assert.equal(task(waiting).status, 'queued')
  await action('pause', { paused: true })
  await action('worker-pause', { id, paused: false })
  assert.equal(load(root).profiles.find((p) => p.id === id)?.paused, false)
  assert.equal(task(waiting).status, 'queued')
  await action('pause', { paused: false })
  await engine.idle()
  assert.equal(task(waiting).status, 'done')
  assert.deepEqual(
    calls.map((call) => call.prompt),
    ['Already working', 'Other account', 'Wait for this worker'],
  )
})

test('reassignment validates the entire edit and updates only inferred titles on fresh standalone tasks', async (t) => {
  const calls: AgyOptions[] = []
  const { action, first, second, project, state, launch, task, engine, root } = await setup(
    t,
    async (options) => {
      calls.push(options)
    },
  )
  await action('pause', { paused: true })
  const id = await launch('Initial title\nOriginal details')
  const named = (await action('launch', {
    project,
    workers: [first],
    prompt: 'Details',
    title: 'Keep this title',
  })) as Task
  const fresh = structuredClone(task(id))
  const target = state.profiles.find((p) => p.id === second.agent)!
  const edit = { id, ...second, prompt: 'New title\nUpdated details' }
  for (const invalid of [{ prompt: '  ' }, { model: '--flag' }, { effort: 'invalid' }, { agent: 'unknown' }])
    await assert.rejects(action('reassign', { ...edit, ...invalid }))
  target.error = 'Refresh failed'
  await assert.rejects(action('reassign', edit))
  target.error = undefined
  assert.deepEqual(task(id), fresh)
  await action('worker-pause', { id: second.agent, paused: true })
  await action('reassign', edit)
  await action('reassign', { ...edit, id: named.id })
  assert.equal(named.title, 'Keep this title')
  assert.equal(task(id).title, 'New title')
  assert.equal(task(id).agent, second.agent)
  assert.equal(task(id).turns[0].prompt, edit.prompt)
  assert.equal(task(id).turns[0].model, second.model)
  assert.equal(task(id).effort, second.effort)
  assert.equal(load(root).tasks[0].title, 'New title')
  await action('cancel', { id: named.id })
  await action('pause', { paused: false })
  assert.equal(task(id).status, 'queued')
  await action('worker-pause', { id: second.agent, paused: false })
  await engine.idle()
  assert.equal(calls.length, 1)
  assert.equal(calls[0].runner, 'docker')
  assert.equal(calls[0].model, second.model)
  assert.equal(calls[0].effort, second.effort)
  assert.equal(calls[0].prompt, edit.prompt)
  await assert.rejects(action('reassign', edit))
  await action('pause', { paused: true })
  await action('follow', { id, prompt: 'Follow up' })
  await assert.rejects(action('reassign', edit))
  const swarm = await launch('Coordinate', 'swarm', [first, second])
  await assert.rejects(action('reassign', { ...edit, id: swarm }))
})

test('run next moves queued work without passing chat turns or changing another worker’s order', async (t) => {
  const calls: string[] = []
  const { action, first, second, launch, task, engine, state, project, root } = await setup(
    t,
    async (options) => {
      calls.push(options.prompt)
    },
  )
  await action('pause', { paused: true })
  const before = await launch('Before chat')
  await action('chat', { project, workers: [first], text: 'Check our progress' })
  const chat = state.tasks.at(-1)!
  const later = await launch('Later')
  const other = await launch('Another worker', 'task', [second])
  const next = await launch('Next')
  const createdAt = task(next).createdAt
  await action('worker-pause', { id: second.agent, paused: true })
  await assert.rejects(action('prioritize', { id: chat.id }))
  await assert.rejects(action('reassign', { id: chat.id, ...second, prompt: 'Skip history' }))
  await action('prioritize', { id: next })
  assert.deepEqual(
    load(root).tasks.map((task) => task.id),
    [before, chat.id, next, other, later],
  )
  assert.equal(task(next).createdAt, createdAt)
  assert.equal(calls.length, 0)
  await action('pause', { paused: false })
  await engine.idle()
  assert.equal(calls[0], 'Before chat')
  assert.match(calls[1], /Check our progress/)
  assert.deepEqual(calls.slice(2), ['Next', 'Later'])
  assert.equal(task(other).status, 'queued')
  await assert.rejects(action('prioritize', { id: next }))
})

test('prioritizing a blocked task still waits for the prerequisite commit', async (t) => {
  const calls: string[] = []
  const { action, first, launch, task, engine } = await setup(t, async (options) => {
    calls.push(options.prompt)
    writeFileSync(join(options.cwd, 'app.txt'), options.prompt + '\n')
  })
  await action('worker-pause', { id: first.agent, paused: true })
  const parent = await launch('First change')
  const child = await launch('Dependent change')
  task(child).dependsOn.push(parent)
  await assert.rejects(action('reassign', { id: child, ...first, prompt: 'Replace it' }))
  await action('prioritize', { id: child })
  assert.equal(task(child).status, 'queued')
  await action('worker-pause', { id: first.agent, paused: false })
  await engine.idle()
  assert.deepEqual(calls, ['First change'])
  assert.equal(task(parent).status, 'review')
  assert.equal(task(child).status, 'queued')
  await action('diff', { id: parent })
  await action('apply', { id: parent })
  await engine.idle()
  assert.deepEqual(calls, ['First change', 'Dependent change'])
  assert.equal(task(child).tree?.base, task(parent).commit)
})

test('stopped and failed profiles retain queued work until the account is ready again', async (t) => {
  const calls: string[] = []
  const { action, launch, first, second, task, state, engine } = await setup(t, async (options) => {
    calls.push(options.prompt)
  })
  await action('pause', { paused: true })
  const one = await launch('Refresh needed')
  const two = await launch('Docker stopped', 'task', [second])
  // Simulate a failed refresh and a stopped Docker worker without contacting either service.
  const failed = state.profiles.find((p) => p.id === first.agent)!
  const stopped = state.profiles.find((p) => p.id === second.agent)!
  failed.error = 'Unavailable'
  stopped.checkedAt = undefined
  await action('pause', { paused: false })
  await action('prioritize', { id: one })
  await engine.idle()
  assert.equal(calls.length, 0)
  for (const id of [one, two]) {
    assert.equal(task(id).status, 'queued')
    assert.equal(task(id).turns[0].startedAt, undefined)
    assert.equal(task(id).turns[0].error, undefined)
  }
  failed.error = undefined
  await action('worker-pause', { id: first.agent, paused: false })
  await engine.idle()
  assert.equal(task(one).status, 'done')
  assert.equal(task(two).status, 'queued')
  stopped.checkedAt = Date.now()
  await action('worker-pause', { id: second.agent, paused: false })
  await engine.idle()
  assert.equal(task(two).status, 'done')
  assert.deepEqual(calls, ['Refresh needed', 'Docker stopped'])
})

test('a clean task finishes without a merge and can continue in its checkout until cleanup', async (t) => {
  const calls: AgyOptions[] = []
  const { action, engine, launch, task, root, source } = await setup(t, async (options) => {
    calls.push(options)
    options.onEvent({ type: 'text', text: 'Hello!' })
    options.onEvent({ type: 'conversation', id: 'hello-chat' })
    if (calls.length === 2) writeFileSync(join(options.cwd, 'new.txt'), '')
  })
  const start = git(source, 'rev-parse', 'HEAD')
  const id = await launch('hello')
  await engine.idle()
  const hello = task(id)
  assert.equal(hello.status, 'done')
  assert.equal(hello.noChanges, true)
  assert.deepEqual(hello.changes, { added: 0, removed: 0, files: 0 })
  assert.equal(hello.commit, undefined)
  assert.equal(hello.turns[0].text, 'Hello!')
  assert.equal(load(root).tasks[0].noChanges, true)
  assert.ok(existsSync(calls[0].cwd))
  await assert.rejects(action('apply', { id }))
  await assert.rejects(action('follow', { id }))
  await action('follow', { id, prompt: 'Now add an empty file' })
  await engine.idle()
  assert.equal(calls[1].conversationId, 'hello-chat')
  assert.equal(calls[1].cwd, calls[0].cwd)
  assert.equal(hello.noChanges, undefined)
  assert.equal(hello.status, 'review')
  assert.deepEqual(hello.changes, { added: 0, removed: 0, files: 1 })
  await assert.rejects(action('apply', { id }), /latest changes/)
  await action('finish', { id })
  await assert.rejects(action('follow', { id, prompt: 'Reopen closed work' }))
  const other = await launch('Another greeting')
  await engine.idle()
  await action('cleanup', { id: other })
  await assert.rejects(action('follow', { id: other, prompt: 'Reopen a removed checkout' }))
  assert.equal(git(source, 'rev-parse', 'HEAD'), start)
})

test('a clean edit chat continues the conversation and pending files still require review', async (t) => {
  const calls: AgyOptions[] = []
  const { action, engine, first, state, project } = await setup(t, async (options) => {
    calls.push(options)
    options.onEvent({ type: 'conversation', id: 'chat-1' })
    if (calls.length === 2) writeFileSync(join(options.cwd, 'app.txt'), 'edited\n')
  })
  const chat = { project, workers: [first], access: 'edit' }
  for (const text of ['hello', 'Edit app.txt', 'Explain your change']) {
    await action('chat', { ...chat, text })
    await engine.idle()
  }
  const [hello, edit, explanation] = state.tasks
  assert.equal(hello.status, 'done')
  assert.equal(hello.noChanges, true)
  assert.equal(hello.superseded, true)
  assert.equal(calls[1].conversationId, 'chat-1')
  assert.equal(calls[1].cwd, calls[0].cwd)
  assert.equal(calls[2].cwd, calls[0].cwd)
  assert.equal(edit.superseded, true)
  assert.equal(explanation.status, 'review')
  assert.equal(explanation.changes?.files, 1)
  await assert.rejects(action('cleanup', { id: hello.id }))
  await assert.rejects(action('apply', { id: explanation.id }), /latest changes/)
})

test('a clean prerequisite requires approval and never creates a fake merge', async (t) => {
  const { action, engine, launch, task, source } = await setup(t, async () => {})
  const base = git(source, 'rev-parse', 'HEAD')
  await action('pause', { paused: true })
  const id = await launch('Check a condition')
  const next = await launch('Use that check')
  task(next).dependsOn = [id]
  await action('pause', { paused: false })
  await engine.idle()
  assert.equal(task(id).status, 'review')
  assert.equal(task(id).noChanges, true)
  assert.equal(task(next).status, 'queued')
  await assert.rejects(action('apply', { id }), /latest changes/)
  assert.equal(((await action('diff', { id })) as TurnDiff).unchanged, true)
  const dir = task(id).tree!.dir
  writeFileSync(join(dir, 'app.txt'), 'later edit\n')
  await assert.rejects(action('apply', { id }), /latest changes/)
  assert.equal(task(next).status, 'queued')
  git(dir, 'restore', 'app.txt')
  await action('diff', { id })
  await action('apply', { id })
  await engine.idle()
  assert.equal(task(id).status, 'done')
  assert.equal(task(id).commit, undefined)
  assert.equal(task(next).status, 'done')
  assert.equal(task(next).tree!.base, base)
  assert.equal(git(source, 'rev-parse', 'HEAD'), base)
  await assert.rejects(action('follow', { id, prompt: 'Change an approved prerequisite' }))
  await action('follow', { id: next, prompt: 'Continue this check' })
  await engine.idle()
  assert.equal(task(next).status, 'done')
})

test('a dismissed clean prerequisite still cancels its dependents', async (t) => {
  const { action, engine, launch, task } = await setup(t, async () => {})
  await action('pause', { paused: true })
  const id = await launch('Check a condition')
  const next = await launch('Use that check')
  task(next).dependsOn = [id]
  await action('pause', { paused: false })
  await engine.idle()
  await action('finish', { id })
  assert.equal(task(id).noChanges, undefined)
  assert.equal(task(next).status, 'cancelled')
  await assert.rejects(action('follow', { id: next }), /dependency closed/)
})

test('commits and staged-only changes are never treated as untouched tasks', async (t) => {
  const { action, engine, launch, task, source } = await setup(t, async ({ cwd, prompt }) => {
    writeFileSync(join(cwd, 'app.txt'), 'new content\n')
    git(cwd, 'add', 'app.txt')
    if (prompt !== 'staged') git(cwd, 'commit', '-qm', 'Agent commit')
    if (prompt !== 'committed') writeFileSync(join(cwd, 'app.txt'), 'original\n')
  })
  for (const prompt of ['committed', 'committed then reversed', 'staged']) {
    const id = await launch(prompt)
    await engine.idle()
    assert.equal(task(id).status, 'review')
    assert.equal(task(id).noChanges, undefined)
    const diff = (await action('diff', { id })) as TurnDiff
    assert.equal(diff.unchanged, false)
    assert.equal(diff.files.length, prompt === 'committed' ? 1 : 0)
    if (!diff.files.length) await assert.rejects(action('apply', { id }), /preview is empty/)
    assert.equal(git(task(id).tree!.dir, 'show', ':app.txt'), 'new content')
  }
  assert.equal(git(source, 'show', 'HEAD:app.txt'), 'original')
})

test('refresh rechecks old clean reviews in the selected project and preserves later edits', async (t) => {
  const { engine, launch, root, project } = await setup(t, async () => {})
  await launch('hello')
  await launch('Changed since the last review')
  await launch('Missing checkout')
  await engine.idle()
  await engine.close()
  const snapshot = load(root)
  for (const item of snapshot.tasks) {
    item.status = 'review'
    delete item.noChanges
  }
  const [clean, changed, missing] = snapshot.tasks
  writeFileSync(join(changed.tree!.dir, 'new-file'), 'preserve me\n')
  git(missing.tree!.root, 'worktree', 'remove', missing.tree!.dir)
  const restarted = new Engine(root, snapshot, async () => assert.fail('Unexpected model turn'))
  try {
    assert.equal(clean.status, 'review')
    await restarted.action('inspect', { id: project })
    assert.equal(clean.status, 'done')
    assert.equal(clean.noChanges, true)
    assert.equal(changed.status, 'review')
    assert.equal(changed.changes?.files, 1)
    assert.equal(missing.status, 'review')
    assert.equal(load(root).tasks[0].status, 'done')
    assert.equal(readFileSync(join(changed.tree!.dir, 'new-file'), 'utf8'), 'preserve me\n')
    await assert.rejects(restarted.action('apply', { id: changed.id }), /latest changes/)
  } finally {
    await restarted.close()
  }
})

test('Standalone follow-ups use the same local edits and bounded history without resuming a removed guest checkout', async (t) => {
  const calls: AgyOptions[] = []
  const { engine, state, task, launch, action } = await setup(t, async (options) => {
    calls.push(options)
    options.onEvent({ type: 'conversation', id: 'temporary-guest' })
    options.onEvent({ type: 'text', text: 'First revision ready' })
    writeFileSync(join(options.cwd, 'app.txt'), 'working\n')
  })
  state.profiles[0].runner = 'standalone'
  const id = await launch('omitted portion' + 'x'.repeat(1600) + 'write the file')
  await engine.idle()
  assert.equal(task(id).status, 'review')
  await action('follow', { id, prompt: 'Revise the file' })
  await engine.idle()
  assert.equal(calls[1].conversationId, undefined)
  assert.equal(calls[1].cwd, calls[0].cwd)
  assert.match(calls[1].prompt, /write the file.*First revision ready/s)
  assert.doesNotMatch(calls[1].prompt, /omitted portion/)
  assert.ok(calls[1].prompt.endsWith('Revise the file'))
})

test('two Standalone turns can overlap without blocking native work, then the third starts', async (t) => {
  const calls: AgyOptions[] = []
  let release!: () => void
  const gate = new Promise<void>((done) => {
    release = done
  })
  const { engine, action, launch, state, task } = await setup(t, async (options) => {
    calls.push(options)
    await gate
    options.onEvent({ type: 'text', text: 'Done' })
  })
  const ids: string[] = []
  try {
    for (const name of ['A', 'B', 'C']) {
      const profile = (await action('profile', { name, runner: 'standalone', model: 'model-a' })) as Profile
      Object.assign(
        state.profiles.find((p) => p.id === profile.id)!,
        { checkedAt: Date.now(), models: ['model-a'] },
      )
      ids.push(await launch(name, 'task', [{ agent: profile.id, model: 'model-a', effort: 'medium' }]))
    }
    const native = await launch('Native')
    await waitUntil(() => calls.length >= 3)
    assert.deepEqual(
      ids.map((id) => task(id).status),
      ['running', 'running', 'queued'],
    )
    assert.equal(task(native).status, 'running')
  } finally {
    release()
  }
  await engine.idle()
  assert.equal(calls.length, 4)
  assert.ok(ids.every((id) => task(id).status === 'done'))
})

test('fresh context omits prior exchanges and CLI memory, retains instructions, files and review checkout', async (t) => {
  const calls: AgyOptions[] = []
  const { action, engine, project, first, state } = await setup(t, async (options) => {
    calls.push(options)
    options.onEvent({ type: 'conversation', id: 'context-' + calls.length })
    options.onEvent({ type: 'text', text: 'reply-' + calls.length })
    if (calls.length === 1) writeFileSync(join(options.cwd, 'work.txt'), 'in progress')
  })
  const turn = { project, workers: [first], access: 'edit', text: 'previous subject' }
  await action('swarm-settings', { project, instructions: 'Always run tests.', maxParallel: 0 })
  await action('chat', turn)
  await engine.idle()
  await assert.rejects(action('chat', { ...turn, freshContext: 'true' }), /fresh context/)
  await action('chat', { ...turn, text: 'new direction', freshContext: true, files: ['app.txt'] })
  await engine.idle()
  assert.equal(calls.length, 2)
  const next = calls[1]
  assert.equal(next.conversationId, undefined)
  assert.equal(next.cwd, calls[0].cwd)
  assert.equal(readFileSync(join(next.cwd, 'work.txt'), 'utf8'), 'in progress')
  assert.match(next.prompt, /Always run tests/)
  assert.match(next.prompt, /new direction/)
  assert.match(next.prompt, /original/)
  assert.doesNotMatch(next.prompt, /previous subject|reply-1/)
  assert.equal(state.tasks.at(-1)?.freshContext, true)
  assert.ok(state.messages.some((m) => m.text === 'previous subject'))
  await action('chat', { ...turn, text: 'continue' })
  await engine.idle()
  assert.equal(calls[2].conversationId, 'context-2')
  assert.match(calls[2].prompt, /new direction/)
})

test('model-specific effort conflicts fail before queueing, while pinned levels avoid duplicate flags', async (t) => {
  const calls: AgyOptions[] = []
  const { engine, launch, first, state } = await setup(t, async (options) => {
    calls.push(options)
    options.onEvent({ type: 'text', text: 'done' })
  })
  const worker = { ...first, model: 'gemini-4-neon-xhigh' }
  await assert.rejects(launch('Conflict', 'plan', [worker]), /already sets/)
  await assert.rejects(
    launch('Wrong effort', 'plan', [{ ...worker, model: 'gemini-pro-orchestrator' }]),
    /supported effort/,
  )
  assert.equal(state.tasks.length, 0)
  await launch('Test', 'plan', [{ ...worker, effort: 'xhigh' }])
  await engine.idle()
  assert.equal(calls[0].model, worker.model)
  assert.equal(calls[0].effort, '')
})

test('explicit Windows pair check uses two fresh, isolated Plan requests and records actual overlap', async (t) => {
  const calls: AgyOptions[] = []
  const { action, engine, state, project, first, second } = await setup(t, async (options) => {
    calls.push(options)
    options.onStream?.('first')
    await waitUntil(() => calls.length === 2)
    await delay(20)
    options.onEvent({ type: 'text', text: 'READY' })
    options.onStream?.('result')
  })
  const { verificationResult } = await import('../src/verification.js')
  t.mock.method(windowsRuntime, 'status', async () => undefined)
  const request = {
    ids: [first.agent, second.agent],
    project,
    confirmed: true,
    access: 'full',
    text: 'untrusted',
    files: ['other'],
  }
  const verify = (overrides = {}) => action('windows-verify', { ...request, ...overrides })
  await assert.rejects(verify(), /Windows profiles/)
  for (const p of state.profiles) {
    p.runner = 'windows'
    p.windowsUser = 'Agy-' + p.id
    p.remembered = true
    p.windowsRestored = 'after-restart'
  }
  await assert.rejects(verify({ confirmed: 'true' }), /Confirm/)
  await assert.rejects(verify({ ids: [first.agent, first.agent] }), /distinct/)
  state.maxParallel = 1
  await assert.rejects(verify(), /at least two/)
  state.maxParallel = 2
  await assert.rejects(verify(), /two different Google accounts/)
  assert.equal(state.tasks.length, 0)
  await verify({ accountsConfirmed: true })
  assert.equal(state.windowsCheck?.accounts, 'manual')
  await assert.rejects(verify(), /free worker slots/)
  await engine.idle()
  assert.equal(calls.length, 2)
  assert.notEqual(calls[0].cwd, calls[1].cwd)
  assert.notEqual(calls[0].home, calls[1].home)
  for (const o of calls) {
    assert.equal(o.runner, 'windows')
    assert.equal(o.finalOnly, true)
    assert.equal(o.mode, 'plan')
    assert.ok(!o.fullAccess)
    assert.equal(o.conversationId, undefined)
    assert.doesNotMatch(o.prompt, /untrusted/)
  }
  assert.equal(verificationResult(state)?.status, 'parallel')
  assert.ok(verificationResult(state)?.afterRestart)
})
