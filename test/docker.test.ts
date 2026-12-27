import { strict as assert } from 'node:assert'
import { spawn, execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { once } from 'node:events'
import { dockerCommand, dockerLaunchArgs } from '../src/docker.js'

const host = join(tmpdir(), 'Projects, on Drive', 'test-profile')
const other = join(tmpdir(), 'other-profile')
const task = join(host, 'worktrees', 'task-f2d4')

test('Docker login, reports and tasks use the same private profile while global switches stay separate', () => {
  const signIn = dockerCommand(host, undefined, true)
  const report = dockerCommand(host, undefined, false)
  const run = dockerCommand(host, task, false)
  const name = signIn.args.find((arg) => /^agyswarm-/.test(arg))!
  assert.match(name, /^agyswarm-[a-f0-9]{24}$/)
  assert.equal(signIn.bin, 'docker')
  assert.deepEqual(signIn.args.slice(0, 3), ['exec', '-i', '-t'])
  assert.ok(report.args.includes(name) && run.args.includes(name))
  assert.ok(!dockerCommand(other, undefined, true).args.includes(name))
  assert.ok(!report.args.includes('-t') && !run.args.includes('-t'))
  assert.deepEqual(run.args.slice(-3), ['agyswarm-profile', 'task', 'agy'])
  assert.deepEqual(report.args.slice(-3), ['agyswarm-profile', 'cli', 'agy'])
  assert.equal(run.args[run.args.indexOf('--workdir') + 1], '/work/task-f2d4')
  assert.ok(!run.args.some((arg) => arg.includes(host)))
})

test('Docker tasks reject directories outside this profile, nested checkouts and untrusted IDs', () => {
  for (const invalid of [
    host,
    other,
    join(other, 'worktrees', 'id'),
    'relative',
    join(task, 'nested'),
    join(host, 'worktrees', 'task; echo'),
  ]) {
    assert.throws(() => dockerCommand(host, invalid, false), /direct child/)
  }
  assert.throws(() => dockerCommand('relative', undefined, true), /absolute home/)
})

test('Container gets a persistent home and a single task root bind, no host socket or home mount', () => {
  const args = dockerLaunchArgs(host)
  const name = args[args.indexOf('--name') + 1]
  const mounts = args.flatMap((arg, i) => (arg === '--mount' ? [args[i + 1]] : []))
  assert.deepEqual(mounts, [
    'type=volume,source=' + name + '-home,target=/home/node',
    'type=bind,"source=' + join(host, 'worktrees') + '",target=/work',
  ])
  assert.ok(!args.join(' ').includes('docker.sock'))
  assert.ok(args.includes('--read-only') && args.includes('--cap-drop=ALL'))
  assert.ok(!dockerLaunchArgs(other).includes(mounts[0]))
})

const taskScript = resolve('docker/task.mjs')

test(
  'Linux task supervisor forwards stdin, output and exit code',
  { skip: process.platform === 'win32' },
  async (t) => {
    const dir = await mkdtemp('/tmp/agyswarm-run-')
    t.after(() => rm(dir, { recursive: true, force: true }))
    const child = spawn(
      process.execPath,
      [taskScript, 'run', process.execPath, '-e', 'process.stdin.pipe(process.stdout); process.exitCode = 7'],
      { env: { ...process.env, XDG_RUNTIME_DIR: dir } },
    )
    let out = ''
    child.stdout.on('data', (chunk) => {
      out += chunk
    })
    child.stdin.end('task input')
    const [code] = await once(child, 'close')
    assert.equal(code, 7)
    assert.equal(out, 'task input')
  },
)

test(
  'Cancellation interrupts only the running profile task and releases its slot',
  {
    skip: process.platform === 'win32',
    timeout: 10_000,
  },
  async (t) => {
    const dir = await mkdtemp('/tmp/agyswarm-stop-')
    t.after(() => rm(dir, { recursive: true, force: true }))
    const opts = { env: { ...process.env, XDG_RUNTIME_DIR: dir } }
    const child = spawn(
      process.execPath,
      [
        taskScript,
        'run',
        process.execPath,
        '-e',
        'process.on("SIGINT", () => process.exit(42)); console.log("ready"); setTimeout(() => {}, 7500)',
      ],
      opts,
    )
    const closed = once(child, 'close')
    await once(child.stdout, 'data')
    const execute = promisify(execFile)
    await assert.rejects(
      execute(process.execPath, [taskScript, 'run', process.execPath, '--version'], opts),
      /active task/,
    )
    await execute(process.execPath, [taskScript, 'cancel'], opts)
    assert.equal((await closed)[0], 42)
    const next = await execute(process.execPath, [taskScript, 'run', process.execPath, '--version'], opts)
    assert.equal(next.stdout.trim(), process.version)
  },
)
