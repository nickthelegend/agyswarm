import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test, type TestContext } from 'node:test'
import {
  applyWorktree,
  createClone,
  createWorktree,
  diffWorktree,
  inspectRepo,
  removeWorktree,
} from '../src/worktrees.js'

function git(cwd: string, ...args: string[]) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trimEnd()
}

const write = (dir: string, file: string, body: string) => writeFileSync(path.join(dir, file), body)
const read = (dir: string, file: string) => readFileSync(path.join(dir, file), 'utf8')

function fixture(t: TestContext) {
  const temp = mkdtempSync(path.join(tmpdir(), 'loom trees & tests-'))
  t.after(() => rmSync(temp, { recursive: true, force: true, maxRetries: 5 }))
  const root = path.join(temp, 'source repo')
  mkdirSync(root)
  git(root, 'init', '-q', '-b', 'main')
  git(root, 'config', 'user.name', 'Loom Test')
  git(root, 'config', 'user.email', 'test@example.test')
  git(root, 'config', 'commit.gpgSign', 'false')
  git(root, 'config', 'core.autocrlf', 'false')
  write(root, '.gitattributes', '* text=auto eol=lf\n')
  write(root, '.gitignore', 'ignored\n')
  write(root, 'app.txt', 'original\n')
  git(root, 'add', '-A')
  git(root, 'commit', '-qm', 'initial')
  const dir = (id: string) => path.join(temp, 'task checkouts', id)
  const task = (id: string) => createWorktree(root, dir(id), id)
  return { temp, root, dir, task }
}

test('rejects non-repos, empty repos, nested paths and invalid task names', async (t) => {
  const { temp, root, dir, task } = fixture(t)
  await assert.rejects(inspectRepo(temp), /Git repository/)
  const empty = dir('empty')
  mkdirSync(empty, { recursive: true })
  git(empty, 'init', '-q')
  await assert.rejects(inspectRepo(empty), /initial Git commit/)
  await assert.rejects(task('../other'), /Invalid task/)
  await assert.rejects(task('empty'), /unused absolute path/)
  await assert.rejects(createWorktree(root, path.join(root, 'inside', 'new'), 'id'), /outside/)
  assert.equal(existsSync(path.join(root, 'inside')), false)
  mkdirSync(path.join(root, 'nested'))
  await assert.rejects(inspectRepo(path.join(root, 'nested')), /root folder/)
})

test('diff covers committed, staged, unstaged and new files without staging anything', async (t) => {
  const { root, task } = fixture(t)
  const tree = await task('diff')
  write(tree.dir, 'app.txt', 'committed\n')
  git(tree.dir, 'commit', '-qam', 'agent commit')
  write(tree.dir, 'staged.txt', 'first\n')
  git(tree.dir, 'add', 'staged.txt')
  write(tree.dir, 'staged.txt', 'last\n')
  write(tree.dir, 'a file.txt', 'new\n')
  write(tree.dir, 'ignored', 'unrelated\n')
  const before = git(tree.dir, 'status', '--porcelain', '-z')
  const diff = await diffWorktree(tree)
  assert.deepEqual(diff.files, [
    { status: 'A', path: 'a file.txt' },
    { status: 'M', path: 'app.txt' },
    { status: 'A', path: 'staged.txt' },
  ])
  assert.equal(diff.added, 3)
  assert.equal(diff.removed, 1)
  assert.match(diff.patch, /\+last/)
  assert.match(diff.patch, /\+new/)
  assert.equal(diff.truncated, false)
  assert.equal(git(tree.dir, 'status', '--porcelain', '-z'), before)
  assert.equal(git(tree.dir, 'show', ':staged.txt'), 'first')
  assert.equal(read(root, 'app.txt'), 'original\n')
  const result = await applyWorktree(tree)
  assert.equal(result, git(tree.dir, 'rev-parse', 'HEAD'))
  assert.equal(git(root, 'rev-parse', 'HEAD'), result)
  assert.equal(read(root, 'staged.txt'), 'last\n')
  assert.equal(read(root, 'app.txt'), 'committed\n')
  assert.equal(existsSync(path.join(root, 'ignored')), false)
  assert.equal(await applyWorktree(tree), result)
})

test('large patches are bounded without losing the file list', async (t) => {
  const tree = await fixture(t).task('big')
  write(tree.dir, 'big.txt', 'large\n'.repeat(40_000))
  const diff = await diffWorktree(tree)
  assert.equal(diff.truncated, true)
  assert.ok(diff.patch.length > 0 && diff.patch.length <= 64_000)
  assert.equal(diff.added, 40_000)
  assert.equal(diff.files[0]?.path, 'big.txt')
})

test('tasks start at committed HEAD and refuse to overwrite user edits or another branch', async (t) => {
  const { root, task } = fixture(t)
  write(root, 'app.txt', 'uncommitted\n')
  const tree = await task('protected')
  assert.equal((await inspectRepo(root)).dirty, true)
  assert.equal(read(tree.dir, 'app.txt'), 'original\n')
  write(tree.dir, 'app.txt', 'agent\n')
  await assert.rejects(applyWorktree(tree), /uncommitted/)
  assert.equal(read(root, 'app.txt'), 'uncommitted\n')
  assert.equal(git(tree.dir, 'rev-parse', 'HEAD'), tree.base)
  git(root, 'switch', '-qc', 'other')
  await assert.rejects(applyWorktree(tree), /back to main/)
  git(tree.dir, 'switch', '-qc', 'unexpected')
  await assert.rejects(applyWorktree(tree), /Expected task branch/)
})

test('parallel branches merge sequentially and conflicts leave the source unchanged', async (t) => {
  const { root, dir, task } = fixture(t)
  const [one, two, three] = await Promise.all([
    task('one'),
    createClone(root, dir('two'), 'two'),
    task('three'),
  ])
  write(one.dir, 'app.txt', 'one\n')
  write(two.dir, 'other.txt', 'two\n')
  write(three.dir, 'app.txt', 'three\n')
  await applyWorktree(one)
  const result = await applyWorktree(two)
  assert.equal(git(root, 'rev-list', '--parents', '-1', result).split(' ').length, 3)
  assert.equal(read(root, 'other.txt'), 'two\n')
  await assert.rejects(applyWorktree(three), /Merge conflict in app.txt/)
  assert.equal(git(root, 'rev-parse', 'HEAD'), result)
  assert.equal(git(root, 'status', '--porcelain'), '')
  assert.equal(read(root, 'app.txt'), 'one\n')
  assert.equal(read(three.dir, 'app.txt'), 'three\n')
  assert.ok(!existsSync(path.join(root, '.git', 'MERGE_HEAD')))
})

test('Docker task is an independent shallow clone and applies through a local branch', async (t) => {
  const { root, dir } = fixture(t)
  write(root, 'app.txt', 'another commit\n')
  git(root, 'commit', '-qam', 'second')
  const clone = await createClone(root, dir('docker'), 'docker')
  assert.equal(clone.kind, 'clone')
  assert.ok(statSync(path.join(clone.dir, '.git')).isDirectory())
  assert.equal(git(clone.dir, 'remote'), '')
  assert.equal(git(clone.dir, 'rev-list', '--count', 'HEAD'), '1')
  write(clone.dir, 'hello.txt', 'hello\n')
  assert.match((await diffWorktree(clone)).patch, /\+hello/)
  assert.ok(!existsSync(path.join(root, 'hello.txt')))
  const result = await applyWorktree(clone)
  assert.equal(git(root, 'rev-parse', clone.branch), result)
  assert.equal(read(root, 'hello.txt'), 'hello\n')
  await assert.rejects(removeWorktree(clone), /independent clone/)
})

test('explicit cleanup refuses changes and ignored files, then retains the branch', async (t) => {
  const { root, task } = fixture(t)
  const tree = await task('cleanup')
  write(tree.dir, 'ignored', 'keep this\n')
  await assert.rejects(removeWorktree(tree), /ignored/)
  assert.equal(read(tree.dir, 'ignored'), 'keep this\n')
  rmSync(path.join(tree.dir, 'ignored'))
  write(tree.dir, 'app.txt', 'updated\n')
  await assert.rejects(removeWorktree(tree), /changes/)
  await applyWorktree(tree)
  await removeWorktree(tree)
  assert.equal(existsSync(tree.dir), false)
  assert.equal(git(root, 'rev-parse', tree.branch), git(root, 'rev-parse', 'HEAD'))
})

test('a later edit past the preview limit cannot be merged under an earlier review', async (t) => {
  const { root, task } = fixture(t)
  const tree = await task('review')
  const large = 'large\n'.repeat(40000)
  write(tree.dir, 'big.txt', large + 'first\n')
  const before = await diffWorktree(tree)
  write(tree.dir, 'big.txt', large + 'other\n')
  const after = await diffWorktree(tree)
  assert.ok(before.truncated && after.truncated)
  assert.notEqual(before.snapshot, after.snapshot)
  await assert.rejects(applyWorktree(tree, before.snapshot), /changed during review/)
  assert.equal(existsSync(path.join(root, 'big.txt')), false)
})
