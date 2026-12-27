// Adapted from Loom's src/core/worktree.ts, worktrees.ts and worktree-merge.ts (MIT).
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { copyFile, lstat, mkdir, realpath, stat, unlink, utimes } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'

export interface Worktree {
  kind?: 'clone'
  root: string
  dir: string
  branch: string
  base: string
  sourceBranch: string
}

export interface TurnDiff {
  files: { status: string; path: string }[]
  added: number
  removed: number
  patch: string
  truncated: boolean
  snapshot?: string
  unchanged?: boolean
}

const run = promisify(execFile)
const patchLimit = 64_000
const taskPattern = /^[A-Za-z0-9_-]{1,100}$/

async function git(cwd: string, args: string[], index?: string, maxBuffer = 8 * 1024 * 1024) {
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0' }
  // A launch from a hook or IDE must never redirect a task to another checkout.
  for (const name of Object.keys(env)) {
    if (
      /^GIT_(DIR|COMMON_DIR|WORK_TREE|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|PREFIX)$/i.test(
        name,
      )
    ) {
      delete env[name]
    }
  }
  if (index) env.GIT_INDEX_FILE = index
  const { stdout } = await run('git', args, {
    cwd,
    env,
    encoding: 'utf8',
    maxBuffer,
    windowsHide: true,
  })
  return stdout
}

async function exists(file: string) {
  try {
    await lstat(file)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}

async function requireRoot(dir: string) {
  let prefix: string
  try {
    prefix = await git(dir, ['rev-parse', '--show-prefix'])
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error('Check that Git is installed and the selected folder still exists.')
    }
    throw new Error('Choose a Git repository with an initial commit to run isolated tasks.', { cause: error })
  }
  if (prefix.trimEnd() || (await git(dir, ['rev-parse', '--is-inside-work-tree'])).trim() !== 'true') {
    throw new Error('Select the root folder of a Git working tree.')
  }
}

async function branchName(dir: string) {
  const branch = (await git(dir, ['branch', '--show-current'])).trim()
  if (!branch) throw new Error(`Check out a named branch in ${dir} before continuing.`)
  return branch
}

async function status(dir: string, ignored = false) {
  return git(dir, [
    'status',
    '--porcelain',
    '-z',
    '-uall',
    '--ignore-submodules=none',
    ...(ignored ? ['--ignored'] : []),
  ])
}

async function head(dir: string) {
  return (await git(dir, ['rev-parse', '--verify', 'HEAD^{commit}'])).trim()
}

export async function inspectRepo(root: string) {
  await requireRoot(root)
  const base = await head(root).catch(() => {
    throw new Error('Make an initial Git commit in the selected folder before starting a task.')
  })
  return { base, branch: await branchName(root), dirty: Boolean(await status(root)) }
}

async function prepare(root: string, dir: string, taskId: string): Promise<Worktree> {
  if (!taskPattern.test(taskId)) throw new Error('Invalid task ID.')
  root = await realpath(root)
  const { base, branch: sourceBranch } = await inspectRepo(root)
  if (!path.isAbsolute(dir) || (await exists(dir)))
    throw new Error('Use an unused absolute path for the task checkout.')
  const parent = path.dirname(dir)
  let ancestor = parent
  while (!(await exists(ancestor))) {
    if (ancestor === path.dirname(ancestor)) throw new Error('The task checkout drive is unavailable.')
    ancestor = path.dirname(ancestor)
  }
  dir = path.resolve(await realpath(ancestor), path.relative(ancestor, dir))
  const relative = path.relative(root, dir)
  if (!path.isAbsolute(relative) && !relative.startsWith(`..${path.sep}`)) {
    throw new Error('Keep the task checkout directory outside the selected repository.')
  }
  await mkdir(parent, { recursive: true, mode: 0o700 })
  const branch = `agyswarm/${taskId}`
  return { root, dir, branch, base, sourceBranch }
}

export async function createWorktree(root: string, dir: string, taskId: string): Promise<Worktree> {
  const tree = await prepare(root, dir, taskId)
  await git(tree.root, ['worktree', 'add', '-q', '-b', tree.branch, tree.dir, tree.base])
  return tree
}

/** A container cannot follow a linked checkout's host-only .git file. */
export async function createClone(root: string, dir: string, taskId: string): Promise<Worktree> {
  const tree = await prepare(root, dir, taskId)
  await git(tree.root, [
    'clone',
    '-q',
    '--no-local',
    '--depth',
    '1',
    '--single-branch',
    '--no-tags',
    '--branch',
    tree.sourceBranch,
    '--',
    tree.root,
    tree.dir,
  ])
  await git(tree.dir, ['remote', 'remove', 'origin'])
  if ((await head(tree.dir)) !== tree.base)
    throw new Error('The source branch changed during checkout. Try again.')
  await git(tree.dir, ['switch', '-q', '-c', tree.branch])
  return { ...tree, kind: 'clone' }
}

async function validateTask({ dir, branch, root, base, kind }: Worktree) {
  if (!/^agyswarm\/[A-Za-z0-9_-]{1,100}$/.test(branch) || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(base)) {
    throw new Error('Invalid task checkout metadata.')
  }
  if (kind === 'clone' && !(await lstat(path.join(dir, '.git'))).isDirectory()) {
    throw new Error("The task clone's Git directory has changed.")
  }
  await requireRoot(dir)
  const common = async (cwd: string) =>
    realpath((await git(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir'])).trimEnd())
  const expected = kind === 'clone' ? await realpath(path.join(dir, '.git')) : await common(root)
  if (
    (await common(dir)) !== expected ||
    (await branchName(dir)) !== branch ||
    (await realpath(root)) === (await realpath(dir))
  ) {
    throw new Error(`Expected task branch ${branch} in its original worktree.`)
  }
}

export async function diffWorktree(tree: Worktree): Promise<TurnDiff> {
  await validateTask(tree)
  const { dir, base } = tree
  // Keep the real index untouched. Preserve its timestamp rounded down so that
  // Git rechecks same-size writes made during the original index timestamp.
  // Every part of the preview comes from one snapshot, including binary files.
  const gitDir = (await git(dir, ['rev-parse', '--absolute-git-dir'])).trimEnd()
  const index = path.join(gitDir, `agyswarm-turn-${randomUUID()}.index`)
  const source = path.join(gitDir, 'index')
  const stamp = Math.floor((await stat(source)).mtimeMs / 1000)
  await copyFile(source, index)
  try {
    await utimes(index, stamp, stamp)
    await git(dir, ['add', '-A', '--', '.'], index)
    const snapshot = (await git(dir, ['write-tree'], index)).trim()
    const diff = (args: string[], limit?: number) =>
      git(
        dir,
        [
          'diff',
          '--no-color',
          '--no-ext-diff',
          '--no-textconv',
          '--no-renames',
          ...args,
          base,
          snapshot,
          '--',
        ],
        index,
        limit,
      )
    const names = (await diff(['--name-status', '-z'])).split('\0')
    const files: TurnDiff['files'] = []
    for (let i = 0; i + 1 < names.length; i += 2) {
      files.push({ status: names[i]!, path: names[i + 1]! })
    }
    let added = 0,
      removed = 0
    for (const line of (await diff(['--numstat', '-z'])).split('\0')) {
      const [a, r] = line.split('\t', 2)
      added += Number(a) || 0
      removed += Number(r) || 0
    }
    let patch = '',
      truncated = false
    try {
      patch = await diff([], patchLimit)
    } catch (error) {
      const err = error as NodeJS.ErrnoException & { stdout?: string }
      if (err.code !== 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' || !err.message.includes('stdout')) throw error
      patch = (err.stdout ?? '').slice(0, patchLimit)
      truncated = true
    }
    // A zero-file preview alone can hide staged work or a commit whose
    // effects were undone locally. Only an idle, clean checkout at its
    // original commit can skip review.
    let unchanged = false
    if (!files.length && (await head(dir)) === base && !(await status(dir))) {
      await requireIdle(dir)
      unchanged = true
    }
    return { files, added, removed, patch, truncated, snapshot, unchanged }
  } finally {
    await unlink(index)
  }
}

async function requireIdle(dir: string) {
  const gitDir = (await git(dir, ['rev-parse', '--absolute-git-dir'])).trimEnd()
  for (const marker of [
    'MERGE_HEAD',
    'CHERRY_PICK_HEAD',
    'REVERT_HEAD',
    'rebase-merge',
    'rebase-apply',
    'sequencer',
  ]) {
    if (await exists(path.join(gitDir, marker)))
      throw new Error(`Finish the Git operation in progress in ${dir} first.`)
  }
}

async function requireSource(tree: Worktree) {
  const info = await inspectRepo(tree.root)
  await requireIdle(tree.root)
  if (info.branch !== tree.sourceBranch)
    throw new Error(`Switch the project back to ${tree.sourceBranch} first.`)
  if (info.dirty)
    throw new Error('The project has uncommitted changes. Commit or stash them before applying.')
  await git(tree.root, ['merge-base', '--is-ancestor', tree.base, info.base]).catch(() => {
    throw new Error('The project history has changed. Review the task branch manually.')
  })
  return info.base
}

async function predictMerge(dir: string, left: string, right: string) {
  try {
    await git(dir, ['merge-tree', '--write-tree', '--name-only', left, right])
  } catch (error) {
    const err = error as { code?: number; stdout?: string; stderr?: string }
    if (err.code === 1) {
      const files = err.stdout?.split('\n\n')[0]?.split('\n').slice(1).join(', ')
      throw new Error(
        `Merge conflict in ${files || 'the task branch'}. Resolve it in the task checkout and try again.`,
      )
    }
    throw new Error(`Could not preview the merge. Use Git 2.38 or newer. ${err.stderr ?? ''}`)
  }
}

const busy = new Set<string>()

async function exclusive<T>(tree: Worktree, operation: () => Promise<T>): Promise<T> {
  const root = await realpath(tree.root)
  if (busy.has(root)) throw new Error('Wait for the current Git operation to finish.')
  busy.add(root)
  try {
    await validateTask(tree)
    await requireIdle(tree.dir)
    return await operation()
  } finally {
    busy.delete(root)
  }
}

/** Explicit review action only. Preserve the task checkout and branch on every outcome. */
export async function applyWorktree(tree: Worktree, expectedSnapshot?: string): Promise<string> {
  return exclusive(tree, async () => {
    const { root, dir, branch } = tree
    const start = await requireSource(tree)
    await git(dir, ['merge-base', '--is-ancestor', tree.base, 'HEAD']).catch(() => {
      throw new Error('Task history has changed. Review the task branch manually.')
    })
    if (await status(dir)) {
      await git(dir, ['add', '-A', '--', '.'])
      if (await git(dir, ['diff', '--cached', '--name-only', '-z'])) {
        // Source-repository identity overrides need not live inside the container.
        const identity: string[] = []
        if (tree.kind === 'clone') {
          for (const key of ['user.name', 'user.email']) {
            const value = (await git(root, ['config', '--get', key]).catch(() => '')).trim()
            if (value) identity.push('-c', `${key}=${value}`)
          }
        }
        await git(dir, [...identity, 'commit', '-qm', `AgySwarm: apply ${branch}`])
      }
      if (await status(dir)) throw new Error(`Uncommitted changes remain in ${dir}. Check the task branch.`)
    }
    const tip = await head(dir)
    if (expectedSnapshot && (await git(dir, ['rev-parse', tip + '^{tree}'])).trim() !== expectedSnapshot)
      throw new Error('Task files changed during review. Open the latest changes before merging.')
    if (tip === start || tip === tree.base) return start
    if (tree.kind === 'clone') {
      const ref = `refs/heads/${branch}`
      await git(root, [
        'fetch',
        '--no-tags',
        '--no-write-fetch-head',
        '--no-recurse-submodules',
        '--',
        dir,
        `${ref}:${ref}`,
      ])
    }
    const ffOnly = start === tree.base
    if (!ffOnly) await predictMerge(root, start, tip)
    if (start !== (await requireSource(tree)))
      throw new Error('The project changed during review. Try again.')
    await git(root, [
      'merge',
      ffOnly ? '--ff-only' : '--ff',
      '--no-autostash',
      '--no-overwrite-ignore',
      '--no-edit',
      '--no-squash',
      '--commit',
      '-m',
      `AgySwarm: merge ${branch}`,
      tip,
    ])
    return head(root)
  })
}

/** Remove only a clean checkout, retaining all commits on its task branch. */
export async function removeWorktree(tree: Worktree): Promise<void> {
  if (tree.kind === 'clone')
    throw new Error('This is an independent clone. Review it and clean it up manually.')
  await exclusive(tree, async () => {
    if (await status(tree.dir, true)) {
      throw new Error(
        'The task checkout contains changes, untracked or ignored files. Review them before removing it.',
      )
    }
    await git(tree.root, ['worktree', 'remove', tree.dir])
  })
}
