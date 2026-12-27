import assert from 'node:assert/strict'
import cp, { type SpawnOptions } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { test, type TestContext } from 'node:test'
import { isGoogleSignInUrl, manualLogin } from '../src/signin.js'

const signIn =
  'https://accounts.google.com/o/oauth2/v2/auth?response_type=code&state=example&code_challenge=test'

test('only outbound sign-in links on approved Google domains can be relayed', () => {
  for (const url of [
    signIn,
    'https://accounts.google.com/o/oauth2/auth?client_id=test',
    'https://antigravity.google/cli/login?state=test',
    'https://antigravity.google.com/auth/authorize?state=test',
  ])
    assert.ok(isGoogleSignInUrl(url))
  for (const url of [
    'https://antigravity.google/docs/install/',
    'http://accounts.google.com/o/oauth2/v2/auth',
    'https://accounts.google.com.example.org/o/oauth2/v2/auth',
    'https://accounts.google.com@elsewhere.example.org/o/oauth2/v2/auth',
    'https://user:password@accounts.google.com/o/oauth2/v2/auth',
    'https://accounts.google.com:8443/o/oauth2/v2/auth',
    'https://antigravity.google/auth/login?access_token=example',
    signIn + '#id_token=example',
    signIn + '&code=example',
    signIn + '&c%6fde=example',
    signIn + '&code_verifier=example',
    signIn + '&client_secret=example',
    signIn + '\nextra',
    signIn + 'x'.repeat(17_000),
  ])
    assert.equal(isGoogleSignInUrl(url), false)
})

// Exercise both pipe readers without connecting a CLI, browser or actual terminal.
function fixture(t: TestContext, help = '  login    Sign in\n') {
  const home = mkdtempSync(join(tmpdir(), 'agy sign in '))
  const original = process.env.AGYSWARM_AGY_BIN
  process.env.AGYSWARM_AGY_BIN = process.execPath
  const calls: { bin: string; args: string[]; options: SpawnOptions }[] = []
  const terminal = { stdout: '', stderr: '' }
  const mock = t.mock.method(cp, 'spawn', (bin: string, args: string[], options: SpawnOptions) => {
    calls.push({ bin, args, options })
    function stream(name: 'stdout' | 'stderr') {
      const source = new PassThrough()
      t.mock.method(source, 'pipe', (destination: NodeJS.WritableStream) => {
        assert.equal(destination, process[name])
        source.on('data', (text) => {
          terminal[name] += text
        })
        return destination
      })
      return source
    }
    const child = Object.assign(new EventEmitter(), { stdout: stream('stdout'), stderr: stream('stderr') })
    queueMicrotask(() => {
      if (args.includes('--help')) {
        child.stderr.write(help)
      } else {
        child.stdout.write('Instructions at https://antigravity.google/docs/install/\n')
        child.stderr.write('Open \x1b[3')
        child.stderr.write('1m' + signIn.slice(0, 32))
        child.stdout.write('Waiting for the browser\n')
        child.stderr.write(signIn.slice(32) + '\x1b[0m\r')
        child.stdout.write('Again ' + signIn + '&extra=ignored\n')
        child.stderr.write('Paste code in this terminal: ')
      }
      child.stdout.end()
      child.stderr.end()
      setImmediate(() => child.emit('close', 0))
    })
    return child
  })
  syncBuiltinESMExports()
  t.after(() => {
    mock.mock.restore()
    syncBuiltinESMExports()
    if (original === undefined) delete process.env.AGYSWARM_AGY_BIN
    else process.env.AGYSWARM_AGY_BIN = original
    rmSync(home, { force: true, recursive: true })
  })
  return { home, calls, terminal }
}

test('native manual login keeps stdin in the terminal and reports exactly one complete URL', async (t) => {
  const { home, calls, terminal } = fixture(t)
  const links: string[] = []
  assert.equal(await manualLogin(home, 'native', (url) => links.push(url)), 0)
  assert.deepEqual(links, [signIn])
  assert.deepEqual(
    calls.map((c) => c.args),
    [['--help'], ['login', '--no-browser']],
  )
  assert.deepEqual(calls[1].options.stdio, ['inherit', 'pipe', 'pipe'])
  assert.equal(calls[1].options.env?.HOME, home)
  assert.equal(calls[1].options.cwd, home)
  assert.equal(terminal.stdout.includes('Waiting for the browser'), true)
  assert.equal(terminal.stderr.includes(signIn), true)
  assert.equal(terminal.stderr.endsWith('Paste code in this terminal: '), true)
})

test('an old native installation prompts for an update and never starts a login', async (t) => {
  const { home, calls } = fixture(t, '  models    List models\n')
  await assert.rejects(
    manualLogin(home, 'native', () => assert.fail()),
    /agy update/,
  )
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0].args, ['--help'])
})

test('Docker login uses the selected profile with stdin attached and no pseudo-terminal', async (t) => {
  const { home, calls } = fixture(t)
  const links: string[] = []
  assert.equal(await manualLogin(home, 'docker', (url) => links.push(url)), 0)
  assert.deepEqual(links, [signIn])
  assert.equal(calls.length, 1)
  const [{ bin, args, options }] = calls
  assert.equal(bin, 'docker')
  assert.deepEqual(args.slice(0, 2), ['exec', '-i'])
  assert.equal(args.includes('-t'), false)
  assert.deepEqual(args.slice(-3), ['agy', 'login', '--no-browser'])
  assert.deepEqual(options.stdio, ['inherit', 'pipe', 'pipe'])
})

test('native browser login launches only the CLI login command without terminal, stdin or captured output', async (t) => {
  const { browserLogin } = await import('../src/signin.js')
  const { home, calls, terminal } = fixture(t)
  await browserLogin(home, new AbortController().signal)
  assert.deepEqual(
    calls.map((c) => c.args),
    [['--help'], ['login']],
  )
  assert.equal(calls[1].options.stdio, 'ignore')
  assert.equal(calls[1].options.windowsHide, true)
  assert.equal(calls[1].options.env?.HOME, home)
  assert.equal(calls[1].options.cwd, home)
  assert.equal(terminal.stdout + terminal.stderr, '')
})
