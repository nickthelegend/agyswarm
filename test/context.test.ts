import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileContext, searchFiles } from '../src/context.js'

function git(root: string, ...args: string[]) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

function fixture(t: TestContext) {
  const temp = mkdtempSync(join(tmpdir(), 'Agy context & test-'))
  t.after(() => rmSync(temp, { recursive: true, force: true, maxRetries: 5 }))
  const root = join(temp, 'repo')
  mkdirSync(root)
  git(root, 'init', '-q', '-b', 'main')
  git(root, 'config', 'user.name', 'Test')
  git(root, 'config', 'user.email', 'test@example.test')
  git(root, 'config', 'commit.gpgSign', 'false')
  git(root, 'config', 'core.autocrlf', 'false')
  const write = (path: string, value: string | Buffer) => {
    const file = join(root, path)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, value)
  }
  const commit = () => {
    git(root, 'add', '-f', '-A')
    git(root, 'commit', '-qm', 'Test snapshot')
    return git(root, 'rev-parse', 'HEAD')
  }
  return { temp, root, write, commit }
}

test('context is ordered, pinned and independent of staged, working and untracked files', async (t) => {
  const { root, write, commit } = fixture(t)
  write('src/first file.ts', 'v1 first\n')
  write('src/second.ts', 'v1 second\n')
  const first = commit()
  write('src/first file.ts', 'v2 first\n')
  write('src/second.ts', 'v2 second\n')
  const second = commit()
  write('src/first file.ts', 'staged edit')
  git(root, 'add', '-A')
  write('src/second.ts', 'working copy edit')
  write('src/new.ts', 'untracked edit')
  const files = ['src/second.ts', 'src/first file.ts']
  const now = await fileContext(root, files)
  assert.ok(now.includes(second) && now.includes('v2 first') && now.includes('v2 second'))
  assert.ok(now.indexOf('v2 second') < now.indexOf('v2 first'))
  assert.doesNotMatch(now, /edit/)
  const earlier = await fileContext(root, files, first)
  assert.ok(earlier.includes(first) && earlier.includes('v1 first') && earlier.includes('v1 second'))
  assert.doesNotMatch(earlier, /v2/)
  await assert.rejects(fileContext(root, ['src/new.ts']), /not tracked/)
  assert.deepEqual(await searchFiles(root, 'SRC/'), ['src/first file.ts', 'src/second.ts'])
  assert.equal(await fileContext(root, []), '')
})

test('search matches case-insensitive paths, handles literal filenames and caps results', async (t) => {
  const { root, write, commit } = fixture(t)
  for (let i = 0; i < 64; i++) write(`docs/Page ${i}.md`, 'body')
  write('src/[item].tsx', 'component')
  write('src/i.tsx', 'other')
  write('-file.txt', 'flag-shaped filename')
  commit()
  assert.equal((await searchFiles(root, '')).length, 60)
  assert.deepEqual(await searchFiles(root, 'page 61'), ['docs/Page 61.md'])
  const context = await fileContext(root, ['src/[item].tsx', '-file.txt'])
  assert.match(context, /component/)
  assert.doesNotMatch(context, /other/)
  assert.match(context, /flag-shaped/)
  await assert.rejects(fileContext(root, ['src/*.tsx']), /not tracked/)
})

test('rejects traversal, Git metadata, incorrect roots, invalid revisions and excessive paths', async (t) => {
  const { root, write, commit } = fixture(t)
  write('src/main.ts', 'first')
  commit()
  for (const path of [
    '../outside',
    '/etc/file',
    'C:\\folder\\file',
    'src/../../other',
    'src//main.ts',
    './src/main.ts',
    '.Git/config',
    'src/.git/config',
    ':(glob)**',
    'a\0b',
    '',
  ]) {
    await assert.rejects(fileContext(root, [path]), /relative file path/)
  }
  for (const rev of ['--help', 'HEAD~1', 'main', 'abcde']) {
    await assert.rejects(fileContext(root, ['src/main.ts'], rev), /full Git commit/)
  }
  await assert.rejects(fileContext(root, ['src/main.ts', 'src/main.ts']), /distinct/)
  await assert.rejects(fileContext(root, ['a', 'b', 'c', 'd', 'e', 'f']), /up to 5/)
  await assert.rejects(searchFiles(join(root, 'src'), ''), /root folder/)
})

test('sensitive names, symlinks, binary data and oversized files stay out of both APIs', async (t) => {
  const { root, write, commit } = fixture(t)
  const restricted = [
    '.env',
    '.env.local',
    '.ssh/config',
    '.npmrc',
    'id_ed25519',
    'secrets.json',
    'config/Credentials.yml',
    'service-account.json',
    'certs/private.pem',
    'server.key',
    'keys/test.json',
  ]
  for (const file of restricted) write(file, 'fixture')
  write('src/ok.ts', 'x'.repeat(16 * 1024))
  write('big.txt', 'x'.repeat(16 * 1024 + 1))
  write('contains-nul.txt', Buffer.from([1, 0, 2]))
  write('invalid.txt', Buffer.from([0xff]))
  write('media.png', 'file')
  write('stub.txt', 'version https://git-lfs.github.com/spec/v1\n')
  write('marker.txt', '-----BEGIN PRIVATE KEY-----')
  commit()
  // Store a symlink directly in the temporary index even on Windows without Developer Mode.
  const target = git(root, 'rev-parse', 'HEAD:media.png')
  git(root, 'update-index', '--add', '--cacheinfo', `120000,${target},link`)
  git(root, 'commit', '-qm', 'Add a symlink')
  assert.deepEqual(await searchFiles(root, ''), ['src/ok.ts'])
  for (const path of restricted) await assert.rejects(fileContext(root, [path]), /Secret/)
  for (const path of ['contains-nul.txt', 'invalid.txt', 'media.png', 'stub.txt', 'marker.txt']) {
    await assert.rejects(fileContext(root, [path]), /Binary/)
  }
  await assert.rejects(fileContext(root, ['link']), /Symbolic links/)
  await assert.rejects(fileContext(root, ['big.txt']), /16 KiB/)
})

test('partial clone references never fetch missing blobs from the remote', async (t) => {
  const { temp, root, write, commit } = fixture(t)
  write('local.txt', 'local')
  commit()
  git(root, 'config', 'uploadpack.allowFilter', 'true')
  const partial = join(temp, 'partial')
  git(temp, 'clone', '-q', '--no-local', '--no-checkout', '--filter=blob:none', '--', root, partial)
  const objects = () => git(partial, 'rev-list', '--objects', '--missing=print', 'HEAD')
  const before = objects()
  assert.match(before, /^\?/m)
  await assert.rejects(fileContext(partial, ['local.txt']), /local Git snapshot/)
  assert.equal(objects(), before)
})
