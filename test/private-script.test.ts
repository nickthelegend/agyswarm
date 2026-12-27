import assert from 'node:assert/strict'
import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import test from 'node:test'
import { promisify } from 'node:util'
import { privateScript } from '../src/private-script.js'

const id = () => randomBytes(16).toString('hex')
const execute = promisify(execFile)
const bash = '/bin/bash'
const dependencies = ['dbus-daemon', 'dbus-send', 'gnome-keyring-daemon', 'setsid', 'flock']
const path = '/usr/local/bin:/usr/bin:/bin'

test(
  'private helper parses as Bash and rejects non-opaque worker IDs',
  { skip: process.platform === 'win32' },
  () => {
    execFileSync(bash, ['-n', '-c', privateScript])
    assert.ok(privateScript.length < 16000)
    const bad = spawnSync(
      bash,
      ['-c', privateScript, 'agyswarm', 'start', '../other', id(), bash, '-', '-'],
      {
        env: { HOME: '/tmp', PATH: path },
        encoding: 'utf8',
      },
    )
    assert.notEqual(bad.status, 0)
    assert.match(bad.stderr, /Invalid private worker identifiers/)
  },
)

// Only the local fixture below ever runs as the CLI. It talks to no network,
// opens no browser and never requests stored items from a keyring.
test(
  'private Linux workers isolate sessions, route browser requests and cancel tasks',
  {
    skip: process.platform !== 'linux',
    timeout: 60000,
  },
  async (t) => {
    const missing = dependencies.filter((tool) => !path.split(':').some((dir) => existsSync(join(dir, tool))))
    if (missing.length) return t.skip('Missing Linux worker dependencies: ' + missing.join(', '))
    const home = mkdtempSync(join(tmpdir(), 'private workers '))
    const fake = join(home, 'fake agy')
    const work = mkdtempSync(join(home, 'work tree '))
    t.after(() => rmSync(home, { recursive: true, force: true }))
    writeFileSync(
      fake,
      String.raw`#!/bin/bash
set -e
case "$1" in
  inspect)
    [[ -z $SSH_CONNECTION$SSH_TTY$DISPLAY$GEMINI_API_KEY$GOOGLE_APPLICATION_CREDENTIALS$SENTINEL ]]
    [[ $DBUS_SESSION_BUS_ADDRESS = "unix:path=$XDG_RUNTIME_DIR/bus" ]]
    [[ $GNOME_KEYRING_CONTROL = "$XDG_RUNTIME_DIR/keyring" && $XDG_CONFIG_HOME = "$HOME/.config" ]]
    [[ $XDG_DATA_HOME = "$HOME/.local/share" && -d $TMPDIR ]]
    printf '%s\n' "$HOME" "$XDG_RUNTIME_DIR"
    dbus-send --session --print-reply --dest=org.freedesktop.DBus /org/freedesktop/DBus org.freedesktop.DBus.GetId
    ;;
  args)
    [[ $GIT_CONFIG_COUNT = 1 && $GIT_CONFIG_KEY_0 = safe.directory && $GIT_CONFIG_VALUE_0 = "$PWD" ]]
    printf '%s\n' "$PWD" "$2"
    cat
    ;;
  login)
    [[ $DISPLAY = :0 && $BROWSER = "$XDG_RUNTIME_DIR/open/xdg-open" && $(command -v xdg-open) = "$BROWSER" ]]
    printf -v padding '%09000d' 0
    xdg-open "https://example.invalid/?state=$padding" >/dev/null 2>&1
    "$BROWSER" 'https://example.invalid/second' >/dev/null 2>&1
    ;;
  wait)
    trap '' TERM INT
    echo WAITING
    sleep 30
    ;;
  *) exit 9 ;;
esac
`,
      { mode: 0o700 },
    )
    const env = {
      HOME: home,
      PATH: path,
      DBUS_SESSION_BUS_ADDRESS: 'unix:path=/no-ambient-bus',
      GNOME_KEYRING_CONTROL: '/no-ambient-keyring',
      XDG_RUNTIME_DIR: '/no-ambient-runtime',
      GEMINI_API_KEY: 'ignored',
      GOOGLE_APPLICATION_CREDENTIALS: 'ignored',
      SSH_CONNECTION: 'ignored',
      SSH_TTY: 'ignored',
      DISPLAY: 'ignored',
      SENTINEL: 'ignored',
    }
    const worker = (hash = id()) => {
      const nonce = id()
      const args = (action: string, flags: string[] = [], job = '-', cwd = '-') => [
        '-c',
        privateScript,
        'agyswarm',
        action,
        hash,
        nonce,
        fake,
        cwd,
        job,
        ...flags,
      ]
      async function run(action: string, flags: string[] = [], job = '-', cwd = '-', input = '') {
        const result = execute(bash, args(action, flags, job, cwd), { env, timeout: 10000, encoding: 'utf8' })
        result.child.stdin?.end(input)
        return (await result).stdout
      }
      async function live(action: string, expected: string, flags: string[] = [], job = '-') {
        const child = spawn(bash, args(action, flags, job), { env, timeout: 40000 })
        const closed = once(child, 'close')
        let error = ''
        child.stderr.on('data', (bytes) => {
          error += bytes
        })
        const first = await createInterface({ input: child.stdout })[Symbol.asyncIterator]().next()
        assert.equal(first.value, expected, error)
        return { closed, end: () => child.stdin.end() }
      }
      return { args, hash, run, live }
    }
    const a = worker()
    const b = worker()
    const start = async (session: typeof a) => {
      const running = await session.live('start', 'AGYSWARM_READY')
      const stop = async () => {
        running.end()
        await running.closed
      }
      t.after(stop)
      return stop
    }
    await assert.rejects(a.run('cli', ['inspect']), /Start this private worker first/)
    const stopA = await start(a)
    await start(b)
    await assert.rejects(worker(a.hash).run('start'), /already running/)
    const inspect = async (session: typeof a) => {
      const [dir, run, , bus] = (await session.run('cli', ['inspect'])).trim().split('\n')
      assert.equal(dir, join(home, '.local/share/agyswarm/private', session.hash))
      assert.match(bus, /string "[a-f0-9]{32}"/)
      return { dir, run, bus }
    }
    const [first, second] = await Promise.all([inspect(a), inspect(b)])
    assert.notEqual(first.run, second.run)
    assert.notEqual(first.bus, second.bus)
    assert.equal(await a.run('skills', ['printf "%s" "$PWD"']), first.dir)
    await assert.rejects(a.run('skills', ['pwd'], '-', work), /Invalid private skill scan/)
    const argument = 'a "quoted" argument $HOME; echo unexpected'
    assert.equal(
      await a.run('cli', ['args', argument], id(), work, 'stream\n'),
      work + '\n' + argument + '\nstream\n',
    )
    assert.equal(
      await a.run('cli', ['login'], id()),
      'AGYSWARM_OPEN https://example.invalid/?state=' +
        '0'.repeat(9000) +
        '\nAGYSWARM_OPEN https://example.invalid/second\n',
    )
    const job = id()
    const jobProcess = await a.live('cli', 'WAITING', ['wait'], job)
    await a.run('cancel', [], job)
    const [code] = await jobProcess.closed
    assert.notEqual(code, 0)
    assert.deepEqual(await inspect(b), second)
    writeFileSync(join(first.dir, 'history-marker'), 'conversation')
    await stopA()
    assert.equal(existsSync(first.run), false)
    await assert.rejects(a.run('cli', ['inspect']), /Start this private worker first/)
    const replacement = worker(a.hash)
    await start(replacement)
    const next = await inspect(replacement)
    assert.equal(first.dir, next.dir)
    assert.ok(existsSync(join(next.dir, 'history-marker')))
    assert.notEqual(first.run, next.run)
    assert.notEqual(first.bus, next.bus)
    assert.deepEqual(await inspect(b), second)
  },
)

// Exercise the actual D-Bus / GNOME lifecycle with an empty, disposable
// collection. The only guest executable is true. Never read keyring items.
test(
  'remembered Linux keyrings require the original lock after a clean shutdown',
  { skip: process.platform !== 'linux', timeout: 90000 },
  async (t) => {
    const missing = dependencies.filter((tool) => !path.split(':').some((dir) => existsSync(join(dir, tool))))
    if (missing.length) return t.skip('Missing Linux worker dependencies: ' + missing.join(', '))
    const home = mkdtempSync(join(tmpdir(), 'remembered worker '))
    const hash = id()
    const saved = join(home, '.local/share/agyswarm/lockers', hash, '.local/share/keyrings/login.keyring')
    const key = Buffer.from(randomBytes(32).toString('hex') + '\n', 'ascii')
    const other = Buffer.from(randomBytes(32).toString('hex') + '\n', 'ascii')
    t.after(() => {
      key.fill(0)
      other.fill(0)
      rmSync(home, { recursive: true, force: true })
    })
    const env = { HOME: home, PATH: path }
    async function session(action: 'remember' | 'restore', line: Buffer, failure?: RegExp) {
      const nonce = id()
      const args = (mode: string) => [
        '-c',
        privateScript,
        'agyswarm',
        mode,
        hash,
        nonce,
        '/bin/true',
        '-',
        '-',
      ]
      const child = spawn(bash, args(action), { env, timeout: 25000 })
      const closed = once(child, 'close')
      const output = createInterface({ input: child.stdout })
      let diagnostic = ''
      child.stderr.on('data', (chunk) => {
        diagnostic += chunk
      })
      // A missing collection can fail before the supervisor reads stdin.
      child.stdin.on('error', (error: NodeJS.ErrnoException) => assert.equal(error.code, 'EPIPE'))
      try {
        child.stdin.write(line)
        const first = await output[Symbol.asyncIterator]().next()
        if (failure) {
          assert.ok(first.done, 'The worker reported ready without a valid saved keyring')
          const [code, signal] = await closed
          assert.ok(signal === null && code !== 0 && failure.test(diagnostic), 'Expected a keyring rejection')
        } else {
          assert.ok(first.value === 'AGYSWARM_READY', 'Expected an unlocked private collection')
          // An independent cli invocation rechecks the live private collection
          // while the supervisor's input pipe is still open.
          const probe = spawnSync(bash, args('cli'), { env, timeout: 5000, stdio: 'ignore' })
          assert.equal(probe.status, 0)
        }
      } finally {
        child.stdin.end()
        await closed
      }
      if (!failure) assert.equal((await closed)[0], 0)
      const stopped = spawnSync(bash, args('cli'), { env, timeout: 5000, stdio: 'ignore' })
      assert.ok(stopped.status !== null && stopped.status !== 0, 'An ended private session was still usable')
    }

    await session('restore', key, /Saved keyring unavailable/)
    assert.equal(existsSync(saved), false)
    await session('remember', key)
    assert.ok(existsSync(saved))
    await session('restore', key)
    await session('restore', other, /Could not unlock/)
    // A rejected attempt must leave the remembered collection usable.
    await session('restore', key)
  },
)
