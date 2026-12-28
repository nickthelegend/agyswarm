import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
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
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import type { Profile, State, Task } from '../src/model.js'
import type { TurnDiff } from '../src/worktrees.js'

const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url))

// A real executable at the adapter boundary. The barrier lets the HTTP client
// inspect a live turn deterministically, even on a heavily loaded CI runner.
const fixture = String.raw`#!/usr/bin/env node
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const args = process.argv.slice(2)
const cwd = process.cwd()
const home = process.env.HOME
fs.appendFileSync(path.join(__dirname,'calls.jsonl'), JSON.stringify({args,cwd,home}) + '\n')
switch (args.join(' ')) {
  case '--help':
    console.error('  login    Sign in\n  models   List models\n  usage    Check quota')
    break
  case 'login --status':
    console.log('Signed in (test worker)')
    break
  case 'models':
    console.log('fixture-medium   Fixture Medium\nfixture-high     Fixture High')
    break
  case 'usage':
    console.log(fs.existsSync(path.join(__dirname,'finish')) ? 'Fixture group 63% remaining' : 'Fixture group 67% remaining')
    break
  default: {
    const input = JSON.parse(fs.readFileSync(0, 'utf8'))
    assert.equal(input.event, 'user')
    assert.match(input.message.content, /Change the greeting/)
    assert.match(input.message.content, /greeting-style/)
    assert.equal(path.dirname(cwd), path.join(home, 'worktrees'))
    assert.equal(fs.readFileSync('hello.txt','utf8'), 'before\n')
    fs.writeFileSync('hello.txt', 'after\n')
    const send = (event, value) => console.log(JSON.stringify({event, [event]:value}))
    console.log(JSON.stringify({event:'init',conversation_id:'fixture-conversation',init:{cwd}}))
    send('step_update',{step_index:1,step_type:'tool',tool_name:'write_to_file',state:'DONE',
      tool_info:{parameters:{TargetFile:path.join(cwd,'hello.txt')},output:'hidden tool output'}})
    send('step_update',{step_index:2,step_type:'agent_response',state:'ACTIVE',
      text_delta:'Greeting ',usage:{input_tokens:12,output_tokens:1,total_tokens:13}})
    const deadline = Date.now()+20_000
    const timer = setInterval(() => {
      if (Date.now() > deadline) process.exit(5)
      if (!fs.existsSync(path.join(__dirname, 'finish'))) return
      clearInterval(timer)
      send('step_update',{step_index:2,step_type:'agent_response',state:'DONE',text_delta:'updated.'})
      send('result',{conversation_id:'fixture-conversation',status:'SUCCESS',response:'Greeting updated.',
        usage:{input_tokens:19,output_tokens:6,cache_read_tokens:7,thinking_tokens:2,total_tokens:25}})
    }, 25)
  }
}
`

type Api = <T>(route: string, body?: object, expected?: number) => Promise<T>

async function poll<T>(read: () => Promise<T | undefined>, label: string): Promise<T> {
  const deadline = Date.now() + 15_000
  while (Date.now() < deadline) {
    const result = await read()
    if (result !== undefined) return result
    await delay(25)
  }
  throw new Error('Timed out waiting for ' + label)
}

async function withServer<T>(
  env: NodeJS.ProcessEnv,
  data: string,
  args: string[],
  work: (api: Api) => Promise<T>,
): Promise<T> {
  const child = spawn(process.execPath, [cli, '--no-open', '--home', data, '--port', '0', ...args], {
    cwd: env.HOME,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let output = '',
    errors = ''
  child.stdout.setEncoding('utf8').on('data', (text) => {
    output = (output + text).slice(-4096)
  })
  child.stderr.setEncoding('utf8').on('data', (text) => {
    errors = (errors + text).slice(-512)
  })
  child.once('error', (error) => {
    errors = error.message
  })
  const closed = new Promise<number | null>((resolve) => child.once('close', resolve))
  try {
    // Never include the CLI's private launch URL in a test assertion or log.
    const [, origin, key] = await poll(async () => {
      if (child.exitCode !== null || child.signalCode !== null)
        throw new Error('CLI exited before startup. ' + errors)
      return output.match(/(http:\/\/127\.0\.0\.1:\d+)\/#key=([a-f0-9]{64})/) ?? undefined
    }, 'the local dashboard')
    const api: Api = async <R>(route: string, body?: object, expected = 200) => {
      const response = await fetch(origin + '/api/' + route, {
        method: body ? 'POST' : 'GET',
        headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', Connection: 'close' },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(15_000),
      })
      const result = await response.json()
      assert.equal(response.status, expected, route + ' failed. ' + (result.error ?? ''))
      return result as R
    }
    return await work(api)
  } finally {
    child.kill('SIGTERM')
    const fallback = setTimeout(() => child.kill('SIGKILL'), 5000)
    const code = await closed
    clearTimeout(fallback)
    assert.equal(code, 0, 'CLI did not shut down normally. ' + errors)
    assert.equal(existsSync(join(data, 'server.lock')), false)
  }
}

test(
  'compiled CLI runs a coding chat through a native subprocess, reviews Git changes and persists on restart',
  { skip: process.platform === 'win32' && 'Uses a POSIX executable fixture and signals', timeout: 90_000 },
  async (t) => {
    const temp = realpathSync(mkdtempSync(join(tmpdir(), 'agyswarm end to end ')))
    t.after(() => rmSync(temp, { recursive: true, force: true, maxRetries: 5 }))
    const projectRoot = join(temp, 'source project')
    const data = join(temp, 'app data')
    const executable = join(temp, 'fixture agy.cjs')
    const env: NodeJS.ProcessEnv = {
      HOME: join(temp, 'local home'),
      PATH: [temp, dirname(process.execPath), process.env.PATH].join(':'),
      AGYSWARM_AGY_BIN: executable,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_TERMINAL_PROMPT: '0',
    }
    mkdirSync(env.HOME!)
    mkdirSync(projectRoot)
    writeFileSync(executable, fixture, { mode: 0o700 })
    // A regression in the binary override must never run an installed agy.
    writeFileSync(join(temp, 'agy'), '#!/bin/sh\nexit 99\n', { mode: 0o700 })
    const git = (...args: string[]) =>
      execFileSync('git', args, { cwd: projectRoot, env, encoding: 'utf8' }).trim()
    git('init', '-q', '-b', 'main')
    git('config', 'user.name', 'AgySwarm Test')
    git('config', 'user.email', 'test@example.test')
    const greeting = join(projectRoot, 'hello.txt')
    writeFileSync(greeting, 'before\n')
    git('add', 'hello.txt')
    git('commit', '-qm', 'First commit')

    const { profileId, project, id, commit, checkout } = await withServer(
      env,
      data,
      [projectRoot],
      async (api) => {
        const initial = await api<State>('state')
        assert.equal(initial.projects[0].root, projectRoot)
        const project = initial.projects[0].id
        const { id: profileId } = await api<Profile>('profile', { runner: 'native', name: 'Fixture worker' })
        const profile = await api<Profile>('refresh', { id: profileId })
        assert.equal(profile.error, undefined)
        assert.ok(profile.checkedAt)
        assert.deepEqual(profile.models, ['fixture-medium', 'fixture-high'])
        assert.equal(profile.quota, 'Fixture group 67% remaining')
        const { id: message } = await api<{ id: string }>('chat', {
          project,
          access: 'edit',
          skills: ['greeting-style'],
          text: 'Change the greeting',
          workers: [{ agent: profileId, model: 'fixture-high', effort: 'high' }],
        })
        async function readTask() {
          const state = await api<State>('state')
          const task = state.tasks.find((item) => item.message === message)!
          assert.notEqual(task.status, 'failed', task.turns[0].error)
          return { task, reply: state.messages.find((item) => item.task === task.id)! }
        }
        const live = await poll(async () => {
          const { task, reply } = await readTask()
          return reply.text === 'Greeting ' ? task : undefined
        }, 'the first streamed reply')
        assert.equal(live.status, 'running')
        assert.equal(live.turns[0].usage?.total, 13)
        assert.match(live.turns[0].events!.join(' '), /write_to_file.*hello\.txt/)
        const checkout = live.tree!.dir
        assert.notEqual(checkout, projectRoot)
        assert.equal(readFileSync(join(checkout, 'hello.txt'), 'utf8'), 'after\n')
        writeFileSync(join(temp, 'finish'), '')
        const { task, reply } = await poll(async () => {
          const state = await readTask()
          return state.task.status === 'review' ? state : undefined
        }, 'review')
        const id = task.id
        assert.equal(reply.text, 'Greeting updated.')
        assert.equal(task.conversationId, 'fixture-conversation')
        assert.deepEqual(task.turns[0].usage, { input: 19, output: 6, total: 25, cached: 7, reasoning: 2 })
        await api('apply', { id }, 400)
        assert.equal(readFileSync(greeting, 'utf8'), 'before\n')
        const diff = await api<TurnDiff>('diff', { id })
        assert.match(diff.patch, /\+after/)
        const applied = await api<Task>('apply', { id })
        assert.equal(applied.status, 'done')
        assert.equal(readFileSync(greeting, 'utf8'), 'after\n')
        assert.equal(git('status', '--porcelain'), '')
        const commit = git('rev-parse', 'HEAD')
        assert.equal(applied.commit, commit)
        return { profileId, project, id, commit, checkout }
      },
    )

    await withServer(env, data, [], async (api) => {
      // The board must fetch a new quota instead of displaying the previous launch's snapshot.
      const state = await poll(async () => {
        const fresh = await api<State>('state')
        return fresh.profiles[0].checkedAt ? fresh : undefined
      }, 'native worker verification after restart')
      assert.equal(state.projects[0].id, project)
      assert.equal(state.profiles[0].id, profileId)
      assert.equal(state.profiles[0].quota, 'Fixture group 63% remaining')
      assert.equal(state.tasks.length, 1)
      assert.equal(state.tasks[0].commit, commit)
      assert.equal(state.tasks[0].turns[0].usage?.total, 25)
      assert.equal(state.messages.find((message) => message.task === id)?.text, 'Greeting updated.')
      assert.ok(!JSON.stringify(state).includes('hidden tool output'))
      await api('cleanup', { id })
      assert.equal(existsSync(checkout), false)
      assert.equal(git('rev-parse', 'HEAD'), commit)
    })

    type Call = { args: string[]; home: string; cwd: string }
    const calls: Call[] = readFileSync(join(temp, 'calls.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
    assert.ok(calls.every((call) => call.home === join(data, 'profiles', profileId)))
    for (const command of ['--help', 'login --status', 'models', 'usage']) {
      assert.ok(
        calls.some((call) => call.args.join(' ') === command),
        'Missing CLI command ' + command,
      )
    }
    const turns = calls.filter((call) => call.args.includes('--input-format'))
    assert.equal(turns.length, 1)
    const { args, cwd } = turns[0]
    assert.equal(cwd, checkout)
    for (const [flag, value] of Object.entries({
      '--input-format': 'stream-json',
      '--output-format': 'stream-json',
      '--mode': 'accept-edits',
      '--model': 'fixture-high',
      '--effort': 'high',
    }))
      assert.equal(args[args.indexOf(flag) + 1], value)
    assert.ok(args.includes('--disable-slash-commands'))
    assert.ok(!args.includes('--dangerously-skip-permissions'))
    assert.ok(!args.join(' ').includes('Change the greeting'))
  },
)
