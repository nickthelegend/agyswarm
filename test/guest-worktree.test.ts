import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test, type TestContext } from 'node:test'
import { stageGuest, type ExecGuest } from '../src/guest-worktree.js'

const posix = { skip: process.platform === 'win32' }

function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'agyswarm guest ')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const home = path.join(root, 'worker')
  const cwd = path.join(home, 'worktrees', '0123456789abcdef')
  const guest = path.join(root, 'guest home')
  mkdirSync(cwd, { recursive: true })
  mkdirSync(guest)
  const env = { HOME: guest, PATH: '/usr/bin:/bin', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
  const exec: ExecGuest = (script, argv) => ({
    bin: '/bin/bash',
    args: ['--noprofile', '--norc', '-c', script, 'agyswarm', ...argv],
    env,
  })
  const git = (where: string, ...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@localhost', ...args], {
      cwd: where,
      env,
      encoding: 'utf8',
    })
  git(cwd, 'init', '-q', '--template=')
  writeFileSync(path.join(cwd, 'text file.txt'), 'original\n')
  writeFileSync(path.join(cwd, 'binary.dat'), Buffer.from([0, 1, 2, 255]))
  writeFileSync(path.join(cwd, 'remove'), 'delete\n')
  writeFileSync(path.join(cwd, '.gitignore'), 'ignored*\n')
  git(cwd, 'add', '.')
  git(cwd, 'commit', '-qm', 'start')
  return { root, home, cwd, guest, exec, git }
}

test(
  'Standalone transfers visible files and applies only guest edits, including binary additions',
  posix,
  async (t) => {
    const { home, cwd, guest, exec, git } = fixture(t)
    writeFileSync(path.join(cwd, 'text file.txt'), 'prior edit\n')
    git(cwd, 'add', 'text file.txt')
    writeFileSync(path.join(cwd, '--option'), 'untracked\n')
    writeFileSync(path.join(cwd, 'ignored.txt'), 'private\n')
    writeFileSync(path.join(cwd, '.git', 'host-only'), 'excluded')
    const index = readFileSync(path.join(cwd, '.git', 'index'))
    const turn = await stageGuest(exec, home, cwd)
    assert.equal(path.dirname(path.dirname(turn.cwd)), guest)
    assert.equal(readFileSync(path.join(turn.cwd, 'text file.txt'), 'utf8'), 'prior edit\n')
    assert.equal(readFileSync(path.join(turn.cwd, '--option'), 'utf8'), 'untracked\n')
    assert.ok(!existsSync(path.join(turn.cwd, 'ignored.txt')))
    assert.ok(!existsSync(path.join(turn.cwd, '.git', 'host-only')))
    assert.equal(git(turn.cwd, 'status', '--porcelain'), '')
    assert.equal(git(turn.cwd, 'remote'), '')
    const bytes = Buffer.from([0, 254, 255, 13, 10, 123, 1, 0])
    writeFileSync(path.join(turn.cwd, 'binary.dat'), bytes)
    writeFileSync(path.join(turn.cwd, 'text file.txt'), 'worker edit\n')
    rmSync(path.join(turn.cwd, 'remove'))
    git(turn.cwd, 'commit', '-qam', 'inside guest')
    mkdirSync(path.join(turn.cwd, 'nested dir'))
    writeFileSync(path.join(turn.cwd, 'nested dir', 'new.dat'), bytes)
    writeFileSync(path.join(turn.cwd, 'ignored.generated'), 'build output')
    await Promise.all([turn.finish(), turn.finish()])
    assert.ok(!existsSync(path.dirname(turn.cwd)))
    assert.deepEqual(readFileSync(path.join(cwd, 'binary.dat')), bytes)
    assert.deepEqual(readFileSync(path.join(cwd, 'nested dir', 'new.dat')), bytes)
    assert.equal(readFileSync(path.join(cwd, 'text file.txt'), 'utf8'), 'worker edit\n')
    assert.equal(readFileSync(path.join(cwd, 'ignored.txt'), 'utf8'), 'private\n')
    assert.ok(!existsSync(path.join(cwd, 'ignored.generated')))
    assert.ok(!existsSync(path.join(cwd, 'remove')))
    assert.deepEqual(readFileSync(path.join(cwd, '.git', 'index')), index)
    const next = await stageGuest(exec, home, cwd)
    assert.ok(!existsSync(path.join(next.cwd, 'remove')))
    assert.deepEqual(readFileSync(path.join(next.cwd, 'binary.dat')), bytes)
    await next.finish()
    assert.ok(!existsSync(path.dirname(next.cwd)))
  },
)

test(
  'Standalone rejects unrelated paths, symlinked clones, linked files and unsafe names before SSH',
  posix,
  async (t) => {
    const { root, home, cwd, exec } = fixture(t)
    let calls = 0
    const monitor: ExecGuest = (script, argv) => {
      calls++
      return exec(script, argv)
    }
    await assert.rejects(stageGuest(monitor, home, root), /task clone/)
    const linked = path.join(home, 'worktrees', 'abcdef0123456789')
    symlinkSync(cwd, linked)
    await assert.rejects(stageGuest(monitor, home, linked), /task clone/)
    const file = path.join(cwd, 'link')
    symlinkSync(path.join(cwd, 'text file.txt'), file)
    await assert.rejects(stageGuest(monitor, home, cwd), /regular files/)
    rmSync(file)
    const misleading = path.join(cwd, '100644 abcd 0\tignored.txt')
    writeFileSync(misleading, 'looks like a Git index entry')
    writeFileSync(path.join(cwd, 'ignored.txt'), 'must not transfer')
    await assert.rejects(stageGuest(monitor, home, cwd), /regular files/)
    rmSync(misleading)
    writeFileSync(file, '')
    truncateSync(file, 129 * 1024 * 1024)
    await assert.rejects(stageGuest(monitor, home, cwd), /128 MiB/)
    rmSync(file)
    writeFileSync(path.join(cwd, 'NUL.txt'), 'bad name')
    await assert.rejects(stageGuest(monitor, home, cwd), /regular files/)
    assert.equal(calls, 0)
  },
)

test(
  'Standalone preserves simultaneous guest work and refuses to overwrite newer host data',
  posix,
  async (t) => {
    const { home, cwd, exec } = fixture(t)
    const [first, second] = await Promise.all([stageGuest(exec, home, cwd), stageGuest(exec, home, cwd)])
    assert.notEqual(first.cwd, second.cwd)
    writeFileSync(path.join(first.cwd, 'text file.txt'), 'accepted\n')
    writeFileSync(path.join(second.cwd, 'text file.txt'), 'second response\n')
    writeFileSync(path.join(second.cwd, 'unrelated'), 'must stay in guest')
    await first.finish()
    await assert.rejects(second.finish(), /checkout changed/)
    assert.ok(existsSync(second.cwd))
    assert.ok(!existsSync(path.dirname(first.cwd)))
    assert.equal(readFileSync(path.join(cwd, 'text file.txt'), 'utf8'), 'accepted\n')
    assert.ok(!existsSync(path.join(cwd, 'unrelated')))
  },
)

test('Standalone rejects guest links and symlinked destination parents', posix, async (t) => {
  const { home, cwd, root, exec } = fixture(t)
  const outside = path.join(root, 'outside')
  mkdirSync(outside)
  const first = await stageGuest(exec, home, cwd)
  symlinkSync(outside, path.join(first.cwd, 'link'))
  await assert.rejects(first.finish(), /symlinks/)
  assert.ok(!existsSync(path.join(cwd, 'link')))
  const second = await stageGuest(exec, home, cwd)
  mkdirSync(path.join(second.cwd, 'added'))
  writeFileSync(path.join(second.cwd, 'added', 'escape'), 'should not be copied')
  symlinkSync(outside, path.join(cwd, 'added'))
  await assert.rejects(second.finish(), /regular files/)
  assert.ok(!existsSync(path.join(outside, 'escape')))
  assert.ok(existsSync(first.cwd))
  assert.ok(existsSync(second.cwd))
})

test('Standalone refuses a replacement checkout at the same path', posix, async (t) => {
  const { home, cwd, exec, git } = fixture(t)
  const turn = await stageGuest(exec, home, cwd)
  writeFileSync(path.join(turn.cwd, 'new-file'), 'data')
  const original = cwd + '-previous'
  renameSync(cwd, original)
  git(home, 'clone', '-q', '--no-local', original, cwd)
  await assert.rejects(turn.finish(), /checkout changed/)
  assert.ok(!existsSync(path.join(cwd, 'new-file')))
  assert.ok(!existsSync(path.join(original, 'new-file')))
  assert.ok(existsSync(turn.cwd))
})

test('Standalone hides guest stderr and patch contents from callers on failure', posix, async (t) => {
  const { home, cwd, exec } = fixture(t)
  let bad = false
  const broken: ExecGuest = (script, argv) =>
    bad ? exec("echo 'sensitive text' >&2; echo 'sensitive patch'", []) : exec(script, argv)
  const turn = await stageGuest(broken, home, cwd)
  bad = true
  await assert.rejects(turn.finish(), (err: Error) => {
    assert.match(err.message, /Cannot safely apply/)
    assert.doesNotMatch(String(err), /sensitive/)
    assert.equal(err.cause, undefined)
    return true
  })
  assert.ok(existsSync(turn.cwd))
})

test(
  'Standalone blocks patch paths outside the checkout, Git metadata and new symlinks',
  posix,
  async (t) => {
    const { home, cwd, exec } = fixture(t)
    for (const [name, mode] of [
      ['../other', '100644'],
      ['.git/injected', '100644'],
      ['link', '120000'],
    ]) {
      const patch = [
        'diff --git a/' + name + ' b/' + name,
        'new file mode ' + mode,
        '--- /dev/null',
        '+++ b/' + name,
        '@@ -0,0 +1 @@',
        '+outside',
        '',
      ].join('\n')
      let incoming = false
      const command: ExecGuest = (script, argv) =>
        incoming ? exec('printf "%s" "$1"', [patch]) : exec(script, argv)
      const turn = await stageGuest(command, home, cwd)
      incoming = true
      await assert.rejects(turn.finish(), /regular files|Cannot safely apply/)
      assert.ok(!existsSync(path.join(cwd, name)))
      assert.ok(existsSync(turn.cwd))
    }
  },
)

test('Standalone preserves ignored local files when guest edits the ignore rules', posix, async (t) => {
  const { home, cwd, exec } = fixture(t)
  writeFileSync(path.join(cwd, 'ignored.local'), 'local only')
  const turn = await stageGuest(exec, home, cwd)
  rmSync(path.join(turn.cwd, '.gitignore'))
  writeFileSync(path.join(turn.cwd, 'ignored.local'), 'replacement')
  await assert.rejects(turn.finish(), /checkout changed/)
  assert.equal(readFileSync(path.join(cwd, 'ignored.local'), 'utf8'), 'local only')
  assert.equal(readFileSync(path.join(cwd, '.gitignore'), 'utf8'), 'ignored*\n')
})
