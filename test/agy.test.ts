import assert from 'node:assert/strict'
import cp, { type SpawnOptions } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import {
  AgyTurn,
  type AgyEvent,
  listModels,
  login,
  parseModels,
  profileEnv,
  readQuota,
  runAgy,
} from '../src/agy.js'

function temp(t: TestContext) {
  const folder = mkdtempSync(join(tmpdir(), 'loom agy '))
  t.after(() => rmSync(folder, { force: true, recursive: true }))
  return folder
}

function env(t: TestContext, name: string, value: string) {
  const before = process.env[name]
  process.env[name] = value
  t.after(() => {
    if (before === undefined) delete process.env[name]
    else process.env[name] = before
  })
}

test('profiles separate CLI configuration, conversations and caches without inheriting credentials', (t) => {
  for (const key of ['AGY_ADC_AUTH', 'GOOGLE_APPLICATION_CREDENTIALS', 'GEMINI_API_KEY', 'LOOM_PRIVATE']) {
    env(t, key, 'test-only')
  }
  const root = temp(t)
  const a = profileEnv(join(root, 'a'))
  const b = profileEnv(join(root, 'b'))
  for (const key of [
    'HOME',
    'USERPROFILE',
    'APPDATA',
    'LOCALAPPDATA',
    'XDG_CACHE_HOME',
    'XDG_CONFIG_HOME',
    'TMPDIR',
  ]) {
    assert.ok(a[key]?.startsWith(join(root, 'a')))
    assert.ok(b[key]?.startsWith(join(root, 'b')))
  }
  assert.equal(a.GEMINI_API_KEY, undefined)
  assert.equal(a.AGY_ADC_AUTH, undefined)
  assert.equal(a.GOOGLE_APPLICATION_CREDENTIALS, undefined)
  assert.equal(a.LOOM_PRIVATE, undefined)
  assert.throws(() => profileEnv('relative/path'), /absolute/)
})

test('model slugs are read from the catalog in CLI order', () => {
  assert.deepEqual(
    parseModels(
      [
        'Available models:',
        'gemini-3.6-flash-high      Gemini Flash (High)',
        'gemini-3.6-flash-high      Gemini Flash (High)',
        'gemini-4-neon-xhigh\tGemini Neon (XHigh)',
        '  claude-sonnet-4-6 Claude Sonnet',
        'local-1',
      ].join('\r\n'),
    ),
    ['gemini-3.6-flash-high', 'gemini-4-neon-xhigh', 'claude-sonnet-4-6', 'local-1'],
  )
  assert.throws(() => parseModels('Please sign in to continue.'), /No models/)
})

test('stream separates deltas and tools, replacing provisional token usage with final counts', () => {
  const events: AgyEvent[] = []
  const turn = new AgyTurn((e) => events.push(e))
  const send = (event: string, value: object) =>
    turn.line(JSON.stringify({ event, [event]: value, conversation_id: 'turn-42' }))
  send('init', {})
  send('step_update', { step_index: 0, step_type: 'user_input', text_delta: 'private prompt' })
  send('step_update', {
    step_index: 1,
    step_type: 'tool',
    tool_name: 'run_command',
    state: 'DONE',
    tool_info: { output: 'ignored' },
  })
  send('step_update', {
    step_index: 2,
    step_type: 'agent_response',
    state: 'ACTIVE',
    text_delta: 'Hello',
    usage: { input_tokens: 11 },
  })
  send('step_update', {
    step_index: 2,
    step_type: 'agent_response',
    state: 'DONE',
    text_delta: '!',
    usage: { input_tokens: 12 },
  })
  send('step_update', {
    step_index: 3,
    step_type: 'agent_response',
    state: 'DONE',
    text_delta: 'Done.',
    usage: { input_tokens: 5 },
  })
  send('result', {
    status: 'SUCCESS',
    response: 'Done.',
    usage: {
      input_tokens: 19,
      output_tokens: 4,
      cache_read_tokens: 13,
      thinking_tokens: 2,
      total_tokens: 23,
    },
  })
  turn.finish(0, '')
  assert.deepEqual(
    events.filter((e) => e.type === 'usage'),
    [
      { type: 'usage', input: 11 },
      { type: 'usage', input: 12 },
      { type: 'usage', input: 17 },
      { type: 'usage', input: 19, output: 4, cached: 13, reasoning: 2, total: 23 },
    ],
  )
  assert.deepEqual(
    events.filter((e) => e.type !== 'usage'),
    [
      { type: 'conversation', id: 'turn-42' },
      { type: 'activity', text: 'run_command finished' },
      { type: 'text', text: 'Hello' },
      { type: 'text', text: '!' },
      { type: 'text', text: '\n\nDone.' },
    ],
  )
})

test('structured planning receives only the final response, permission denials remain visible', () => {
  const events: AgyEvent[] = []
  const turn = new AgyTurn((e) => events.push(e), true)
  turn.line('{"event":"step_update","step_update":{"step_type":"agent_response","text_delta":"Planning…"}}')
  turn.line('{"event":"result","result":{"status":"SUCCESS","response":"[]","usage":{"input_tokens":-1}}}')
  turn.finish(0, 'Permission denied: command.')
  assert.deepEqual(events, [
    { type: 'text', text: '[]' },
    { type: 'activity', text: 'Permission denied: command.' },
  ])
})

test('activity keeps tool state and safe filenames without exposing arguments, directory names or logs', () => {
  const events: AgyEvent[] = []
  const turn = new AgyTurn((e) => events.push(e))
  const send = (name: string, parameters: object, state = 'ACTIVE', error?: object) =>
    turn.line(
      JSON.stringify({
        event: 'step_update',
        step_update: {
          step_type: 'tool',
          state,
          tool_info: { name, parameters, output: 'private output', error },
        },
      }),
    )
  send('view_file', { AbsolutePath: 'C:\\Users\\Alice\\src\\layout.tsx' })
  send('write_to_file', { TargetFile: '/Users/Alice/app/package.json', CodeContent: 'private code' }, 'DONE')
  send('read_file', { file_path: '/Users/Alice/.env.local' })
  send('edit_file', { path: 'service-credentials.json' }, 'DONE', { message: 'private failure' })
  send('run_command', { CommandLine: 'echo private', path: '/Users/Alice/private.txt' })
  send('bogus tool\nprivate command', { path: 'private.txt' })
  turn.line('{"event":"result","result":{"status":"SUCCESS"}}')
  turn.finish(0, 'Permission denied: command echo private')
  assert.deepEqual(
    events.map((event) => event.type === 'activity' && event.text),
    [
      'view_file started · layout.tsx',
      'write_to_file finished · package.json',
      'read_file started',
      'edit_file failed',
      'run_command started',
      'tool started',
      'Permission denied: command.',
    ],
  )
})

test('failed, partial and malformed streams do not silently complete', () => {
  const turn = new AgyTurn(() => {})
  assert.throws(() => turn.line('invalid JSON'), /Invalid JSON/)
  assert.throws(() => turn.finish(0, ''), /without a result/)
  turn.line(
    '{"event":"result","result":{"status":"ERROR","error":"Authentication required https://example.org/?code=private"}}',
  )
  assert.throws(() => turn.finish(0, ''), { message: 'Authentication required [link]' })
  const success = new AgyTurn(() => {})
  success.line('{"event":"result","result":{"status":"SUCCESS","response":"ok"}}')
  assert.throws(() => success.finish(2, 'timeout'), /timeout/)
})

// Feed a real OS child process on Windows and macOS without installing a CLI,
// signing in or writing to the OS keyring. All arguments still pass through spawn.
function fakeTurn(t: TestContext, source: string, expected = process.execPath) {
  const original = cp.spawn
  env(t, 'AGYSWARM_AGY_BIN', process.execPath)
  const mock = t.mock.method(cp, 'spawn', (bin: string, args: string[], options: SpawnOptions) => {
    assert.equal(bin, expected)
    return original(process.execPath, ['-e', source, '--', ...args], options)
  })
  syncBuiltinESMExports()
  t.after(() => {
    mock.mock.restore()
    syncBuiltinESMExports()
  })
}

test('headless turn sends long prompts on stdin and applies account options without bypassing permissions', async (t) => {
  const dir = temp(t)
  fakeTurn(
    t,
    `
    const assert = require('node:assert/strict');
    const argv = process.argv.slice(1);
    const message = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
    assert.equal(message.event, 'user');
    assert.equal(message.message.content.startsWith('a'.repeat(60_000)), true);
    assert.equal(argv.includes('--dangerously-skip-permissions'), false);
    assert.ok(argv.includes('--disable-slash-commands'));
    for (const [key, value] of Object.entries({
      '--input-format':'stream-json', '--output-format':'stream-json', '--model':'gemini-4', '--effort':'high',
      '--mode':'plan', '--conversation':'turn-42',
    })) assert.equal(argv[argv.indexOf(key)+1], value);
    process.stdout.write(JSON.stringify({event:'result', result:{status:'SUCCESS', response:process.env.HOME}}))
  `,
  )
  const events: AgyEvent[] = []
  await runAgy({
    home: dir,
    cwd: dir,
    mode: 'plan',
    model: 'gemini-4',
    effort: 'high',
    conversationId: 'turn-42',
    prompt: 'a'.repeat(60_000),
    signal: new AbortController().signal,
    onEvent: (e) => events.push(e),
  })
  assert.deepEqual(events, [{ type: 'text', text: dir }])
})

test('explicit full access omits mode, selects named skills and keeps raw slash commands literal', async (t) => {
  const dir = temp(t)
  fakeTurn(
    t,
    `
    const assert = require('node:assert/strict');
    const argv = process.argv.slice(1);
    const message = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
    assert.ok(argv.includes('--dangerously-skip-permissions'));
    assert.ok(!argv.includes('--mode'));
    assert.ok(argv.includes('--disable-slash-commands'));
    assert.equal(argv.includes('generate-tests'), false);
    assert.match(message.message.content, /generate-tests, review-code/);
    assert.equal(message.message.content.split('generate-tests').length, 2);
    assert.ok(message.message.content.includes('/model user text'));
    console.log(JSON.stringify({event:'result', result:{status:'SUCCESS', response:'OK'}}));
  `,
  )
  await runAgy({
    home: dir,
    cwd: dir,
    mode: 'accept-edits',
    fullAccess: true,
    skills: ['generate-tests', 'review-code', 'generate-tests'],
    prompt: '/model user text',
    signal: new AbortController().signal,
    onEvent: () => {},
  })
})

test('skill selection cannot embed slash commands or arbitrary instructions', async (t) => {
  const dir = temp(t)
  env(t, 'AGYSWARM_AGY_BIN', join(dir, 'should-not-spawn'))
  for (const name of ['/usage', 'skill\n/model', 'skill name', '../secret']) {
    await assert.rejects(
      runAgy({
        home: dir,
        cwd: dir,
        mode: 'plan',
        skills: [name],
        prompt: 'Review',
        signal: new AbortController().signal,
        onEvent: () => {},
      }),
      /skill names/,
    )
  }
})

test('cancel an active process and reject an already aborted request', { timeout: 15000 }, async (t) => {
  const dir = temp(t)
  fakeTurn(
    t,
    `
    console.log(JSON.stringify({event:'init', conversation_id:'running'}));
    setInterval(() => {}, 2000)
  `,
  )
  const control = new AbortController()
  const run = () =>
    runAgy({
      home: dir,
      cwd: dir,
      mode: 'accept-edits',
      prompt: 'cancel me',
      signal: control.signal,
      onEvent: () => control.abort(),
    })
  await assert.rejects(run(), { name: 'AbortError' })
  await assert.rejects(run(), { name: 'AbortError' })
})

test('Docker sends a prompt to the selected container work directory without host paths', async (t) => {
  const home = temp(t)
  const cwd = join(home, 'worktrees', 'task-42')
  mkdirSync(cwd, { recursive: true })
  fakeTurn(
    t,
    `
    const assert = require('node:assert/strict');
    const args = process.argv.slice(1);
    assert.equal(args[0], 'exec');
    assert.ok(args.includes('-i'));
    assert.equal(args[args.indexOf('--workdir')+1], '/work/task-42');
    assert.equal(args[args.indexOf('agy')+1], '--input-format');
    assert.ok(!args.join(' ').includes(process.cwd()));
    const message = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
    assert.match(message.message.content, /^Docker prompt/);
    console.log(JSON.stringify({event:'result', result:{status:'SUCCESS', response:'OK'}}));
  `,
    'docker',
  )
  const events: AgyEvent[] = []
  await runAgy({
    home,
    runner: 'docker',
    cwd,
    mode: 'accept-edits',
    prompt: 'Docker prompt',
    signal: new AbortController().signal,
    onEvent: (e) => events.push(e),
  })
  assert.deepEqual(events, [{ type: 'text', text: 'OK' }])
})

test(
  'native probes respect subcommands advertised by the installed version',
  { skip: process.platform === 'win32' },
  async (t) => {
    const dir = temp(t)
    const executable = join(dir, 'fake agy')
    env(t, 'AGYSWARM_AGY_BIN', executable)
    writeFileSync(
      executable,
      `#!/bin/sh
case "$*" in
  --help) printf '  login    Sign in\\n  usage    Show quota\\n' >&2 ;;
  'login --status'|login) exit 0 ;;
  models) echo 'gemini-4-neon-high        Gemini Neon (High)' ;;
  usage) echo 'Model group 42% left' ;;
  *) exit 5 ;;
esac
`,
      { mode: 0o700 },
    )
    assert.equal(await login(dir), 0)
    assert.deepEqual(await listModels(dir), ['gemini-4-neon-high'])
    assert.equal(await readQuota(dir), 'Model group 42% left')
    writeFileSync(
      executable,
      `#!/bin/sh
case "$*" in
  --help) echo '  models  List available models' ;;
  '--print /usage') echo 'Model group 38% left' ;;
  *) exit 5 ;;
esac
`,
    )
    assert.equal(await readQuota(dir), 'Model group 38% left')
  },
)
