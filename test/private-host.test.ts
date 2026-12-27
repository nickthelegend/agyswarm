import assert from 'node:assert/strict'
import cp from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { preparePrivate, privateHost } from '../src/private-host.js'
import { binaries, source, version } from '../src/runtime.js'

const target = (arch: string) => '/home/guest/.local/share/agyswarm/runtime/' + version + '/' + arch + '/agy'

type Reply = string | Buffer | number
function guest(
  t: TestContext,
  platform: NodeJS.Platform,
  reply: (args: string[], env: NodeJS.ProcessEnv) => Reply,
) {
  t.mock.method(os, 'platform', () => platform)
  const calls: string[][] = []
  const exec = (
    bin: string,
    args: string[],
    options: cp.ExecFileOptions,
    callback: (err: Error | null, out: Buffer) => void,
  ) => {
    assert.ok(options.windowsHide && options.timeout && !options.shell)
    assert.equal(bin, platform === 'linux' ? '/bin/bash' : platform === 'darwin' ? 'limactl' : joinWsl())
    calls.push(args)
    const value = reply(args, options.env!)
    if (typeof value === 'number')
      callback(Object.assign(new Error('private diagnostic'), { code: value }), Buffer.alloc(0))
    else callback(null, Buffer.from(value))
    return {} as cp.ChildProcess
  }
  t.mock.method(cp, 'execFile', exec as typeof cp.execFile)
  return calls
}
function joinWsl() {
  return (process.env.SystemRoot || 'C:\\Windows') + '\\System32\\wsl.exe'
}
async function fixture(t: TestContext) {
  const root = await mkdtemp(join(os.tmpdir(), 'private host '))
  t.after(() => rm(root, { recursive: true, force: true }))
  t.mock.method(os, 'homedir', () => root)
  return root
}

const unsafe = ["'; printf injected; #", '$(printf injected)', 'one\ntwo', 'C:\\A B\\a"b', '--tty', '', '🐝']
test('bash, WSL and Lima pass every positional argument verbatim and allow extra agy flags', (t) => {
  const platforms = ['linux', 'win32', 'darwin'] as const
  let platform: NodeJS.Platform = 'linux'
  t.mock.method(os, 'platform', () => platform)
  for (platform of platforms) {
    const { bin, args, env } = privateHost('printf "%s" "$@"', unsafe)
    assert.equal(bin, platform === 'linux' ? '/bin/bash' : platform === 'darwin' ? 'limactl' : joinWsl())
    const index = args.indexOf('-c')
    assert.deepEqual(
      args.slice(0, index),
      platform === 'linux'
        ? []
        : platform === 'win32'
          ? ['--distribution', 'Ubuntu', '--cd', '/', '--exec', '/bin/bash']
          : ['shell', '--tty=false', '--workdir=/', 'agyswarm', '/bin/bash'],
    )
    assert.match(args[index + 1], /EUID/)
    assert.doesNotMatch(args[index + 1], /injected/)
    args.push('models')
    assert.deepEqual(args.slice(index + 2), ['agyswarm', ...unsafe, 'models'])
    for (const key of ['BASH_ENV', 'WSLENV', 'DBUS_SESSION_BUS_ADDRESS', 'AGY_ADC_AUTH', 'SSH_AUTH_SOCK'])
      assert.equal(env[key], undefined)
    if (platform === 'darwin') assert.match(env.LIMA_HOME!, /\.agyswarm-lima$/)
  }
})

const noBash = process.platform === 'win32' || process.getuid?.() === 0
const noSha512 = noBash || !(existsSync('/usr/bin/sha512sum') || existsSync('/sbin/sha512sum'))
test(
  'bash command preserves stdin while treating spaces, quotes and newlines as data',
  { skip: noBash },
  (t) => {
    t.mock.method(os, 'platform', () => 'linux')
    const { bin, args, env } = privateHost('printf "%s\\0" "$0" "$@"; cat', unsafe)
    const result = cp.spawnSync(bin, args, { env, input: 'hello\nworld', encoding: 'utf8' })
    assert.equal(result.status, 0)
    assert.equal(result.stdout, ['agyswarm', ...unsafe, 'hello\nworld'].join('\0'))
  },
)

test('native Linux never installs system packages, even with setup consent', async (t) => {
  let response: Reply = 'missing'
  const calls = guest(t, 'linux', () => response)
  for (const install of [false, true])
    await assert.rejects(preparePrivate('/board', install), /gnome-keyring/)
  response = 77
  await assert.rejects(preparePrivate('/board', true), /non-root/)
  assert.equal(calls.length, 3)
  assert.doesNotMatch(JSON.stringify(calls), /apt-get|sudo|https:/)
})

test('Windows setup installs packages only in an existing Ubuntu, then verifies as the default user', async (t) => {
  const replies: Reply[] = [
    'Debian',
    'Ubuntu',
    'missing',
    Buffer.from('\ufeffDebian\r\nUbuntu\r\n', 'utf16le'),
    'missing',
    '',
    'linux-x64',
    target('linux-x64'),
  ]
  const calls = guest(t, 'win32', () => replies.shift()!)
  await assert.rejects(preparePrivate('C:\\board', true), /Ubuntu/)
  await assert.rejects(preparePrivate('C:\\board', false), /missing Ubuntu packages/)
  assert.equal(calls.length, 3)
  assert.equal(await preparePrivate('C:\\board', true), target('linux-x64'))
  const elevated = calls.filter((args) => args.includes('root'))
  assert.equal(elevated.length, 1)
  assert.deepEqual(elevated[0].slice(0, 4), ['--distribution', 'Ubuntu', '--user', 'root'])
  assert.match(elevated[0].at(-1)!, /apt-get.*install.*gnome-keyring/)
  assert.doesNotMatch(elevated[0].at(-1)!, /https:|\/agy/)
  const cmd = calls.at(-1)!
  assert.match(cmd[cmd.indexOf('-c') + 1], /curl -q/)
  assert.equal(cmd.at(-2), source + binaries['linux-x64'][0])
  assert.equal(cmd.at(-1), binaries['linux-x64'][1])
  assert.match(cmd.at(-3)!, /^[a-f0-9]{128}$/)
  assert.ok(!cmd.includes('--user'))
})

test(
  'Mac setup creates just one owned VM with only profiles mounted and no TTY',
  { skip: process.platform === 'win32' },
  async (t) => {
    const root = await fixture(t)
    let status = '',
      missing = true
    const calls = guest(t, 'darwin', (args, env) => {
      assert.equal(env.LIMA_HOME, join(root, '.agyswarm-lima'))
      switch (args[0]) {
        case '--version':
          return 'limactl version 2.2.0'
        case 'list':
          return status
        case 'create':
          mkdirSync(join(env.LIMA_HOME!, 'agyswarm'))
          return ''
        case 'start':
          status = 'agyswarm Running'
          return ''
        case 'shell':
          if (args.includes('/usr/bin/sudo')) {
            missing = false
            return ''
          }
          if (args.at(-1) === join(root, 'profiles')) return missing ? 'missing' : 'linux-arm64'
          return target('linux-arm64')
        default:
          throw new Error('Unexpected command')
      }
    })
    await assert.rejects(preparePrivate(root, false), /setup/)
    await assert.rejects(preparePrivate(root + ',another', true), /mount/)
    assert.equal(calls.length, 0)
    const jobs = await Promise.all([preparePrivate(root, true), preparePrivate(root, true)])
    assert.deepEqual(jobs, [target('linux-arm64'), target('linux-arm64')])
    assert.equal(calls.filter((args) => args[0] === 'create').length, 1)
    const create = calls.find((args) => args[0] === 'create')!
    assert.ok(create.includes('--mount-only=' + join(root, 'profiles') + ':w'))
    assert.ok(create.includes('--containerd=none') && !create.includes('--plain'))
    assert.ok(calls.filter((args) => args[0] !== '--version').every((args) => args.includes('--tty=false')))
    assert.equal(calls.filter((args) => args.includes('/usr/bin/sudo') && args.includes('-n')).length, 1)
    assert.equal(calls.at(-1)!.at(-1), binaries['linux-arm64'][1])
    assert.equal(await preparePrivate(root, false), target('linux-arm64'))
    assert.doesNotMatch(JSON.stringify(calls.at(-1)), /curl|https:|mkdir|apt-get/)
    status = 'agyswarm Stopped'
    await assert.rejects(preparePrivate(root, false), /start/)
    await assert.rejects(preparePrivate(join(root, 'other'), true), /another setup/)
    assert.equal(calls.filter((args) => args[0] === 'start').length, 1)
  },
)

test('failed guest output and diagnostics are not exposed or accepted as a path', async (t) => {
  const replies: Reply[] = ['linux-arm64', 1, 'linux-x64', 'relative private information']
  guest(t, 'linux', () => replies.shift()!)
  for (let i = 0; i < 2; i++) {
    await assert.rejects(preparePrivate('/board', false), (error) => {
      assert.match(String(error), /repair/)
      assert.doesNotMatch(String(error), /private (diagnostic|information)/)
      return true
    })
  }
})

test(
  'check mode validates a local executable without running it, writing or downloading',
  { skip: noSha512 },
  async (t) => {
    const root = await fixture(t)
    const calls = guest(t, 'linux', (args) => (args.at(-1) !== '-' ? target('linux-x64') : 'linux-x64'))
    await preparePrivate(root, false)
    const args = [...calls.at(-1)!]
    const payload = 'This file is deliberately not a program'
    args[args.length - 1] = createHash('sha512').update(payload).digest('hex')
    const dir = join(root, '.local/share/agyswarm/runtime', version, 'linux-x64')
    const binary = join(dir, 'agy')
    const run = () =>
      cp.spawnSync('/bin/bash', args, { env: { HOME: root }, encoding: 'utf8', timeout: 3000 })
    assert.notEqual(run().status, 0)
    assert.equal(existsSync(dir), false)
    await mkdir(dir, { recursive: true })
    await writeFile(binary, payload, { mode: 0o700 })
    const valid = run()
    assert.equal(valid.status, 0, valid.stderr)
    assert.equal(valid.stdout.trim(), binary)
    await writeFile(binary, payload + '!')
    assert.notEqual(run().status, 0)
  },
)

test('offline fixture requires both digests before installing the CLI', { skip: noSha512 }, async (t) => {
  const root = await fixture(t)
  const calls = guest(t, 'linux', (args) => (args.at(-1) !== '-' ? target('linux-x64') : 'linux-x64'))
  await preparePrivate(root, true)
  const args = [...calls.at(-1)!]
  const payload = 'test binary'
  const archive = join(root, 'offline.tar.gz')
  const binary = join(root, '.local/share/agyswarm/runtime', version, 'linux-x64', 'agy')
  await writeFile(join(root, 'antigravity'), payload)
  const tar = cp.spawnSync('/usr/bin/tar', ['-czf', archive, '-C', root, 'antigravity'], {
    env: { PATH: '/usr/bin:/bin' },
  })
  assert.equal(tar.status, 0)
  // A local file stands in for the network download. BSD mv lacks the GNU -T flag.
  args[1] =
    'curl() { cp "$ARCHIVE" "$tmp/cli.tar.gz"; }\n' +
    (process.platform === 'darwin' ? 'mv() { shift 2; command mv -f "$@"; }\n' : '') +
    args[1]
  args[args.length - 2] = 'file:///unused'
  const run = () =>
    cp.spawnSync('/bin/bash', args, {
      env: { HOME: root, ARCHIVE: archive },
      encoding: 'utf8',
      timeout: 3000,
    })
  assert.notEqual(run().status, 0)
  assert.equal(existsSync(binary), false)
  args[args.length - 1] = createHash('sha512')
    .update(await readFile(archive))
    .digest('hex')
  assert.notEqual(run().status, 0)
  assert.equal(existsSync(binary), false)
  args[args.length - 3] = createHash('sha512').update(payload).digest('hex')
  const result = run()
  assert.equal(result.status, 0, result.stderr)
  assert.equal(await readFile(binary, 'utf8'), payload)
})
