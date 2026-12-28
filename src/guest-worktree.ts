import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { lstat, realpath } from 'node:fs/promises'
import path from 'node:path'

export type ExecGuest = (
  script: string,
  argv: string[],
) => {
  bin: string
  args: string[]
  env: NodeJS.ProcessEnv
}

const MiB = 1024 * 1024
const archiveLimit = 128 * MiB
const patchLimit = 32 * MiB
const fileLimit = 40_000
const applying = new Set<string>()
const unsafe =
  'Standalone needs regular files with portable names. Remove links, submodules or conflicting paths.'
const changed =
  'The task checkout changed while the worker was running. Review the local files before retrying.'
const invalid = 'Choose an existing standalone task clone in this worker’s worktrees folder.'
const applyError = 'Cannot safely apply the worker edits. Review the task checkout for conflicts.'
const system = process.env.SystemRoot || 'C:\\Windows'
const windows = process.platform === 'win32'
const env: NodeJS.ProcessEnv = {
  ...(windows ? { SystemRoot: system, WINDIR: system, PATH: process.env.PATH } : { PATH: '/usr/bin:/bin' }),
  LANG: windows ? 'C.UTF-8' : 'en_US.UTF-8',
  COPYFILE_DISABLE: '1',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: windows ? 'NUL' : '/dev/null',
  GIT_OPTIONAL_LOCKS: '0',
  GIT_TERMINAL_PROMPT: '0',
}

// File contents, binary patches and SSH diagnostics must never reach the dashboard.
function run(cmd: ReturnType<ExecGuest>, cwd: string, message: string, limit: number, input?: Buffer) {
  return new Promise<Buffer>((resolve, reject) => {
    const child = execFile(
      cmd.bin,
      cmd.args,
      {
        cwd,
        env: cmd.env,
        windowsHide: true,
        timeout: 120_000,
        maxBuffer: limit,
        encoding: 'buffer',
      },
      (error, stdout) => {
        if (!error) resolve(stdout)
        else if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER')
          reject(new Error(message + ' Reduce the checkout or split the task into smaller edits.'))
        else reject(new Error(message))
      },
    )
    child.stdin?.on('error', () => {}).end(input)
  })
}

function git(cwd: string, args: string[], message: string, input?: Buffer) {
  return run(
    {
      bin: 'git',
      args: [
        '-C',
        cwd,
        '-c',
        'core.fsmonitor=false',
        '-c',
        'core.autocrlf=false',
        '-c',
        'core.protectNTFS=true',
        '-c',
        'core.protectHFS=true',
        ...args,
      ],
      env,
    },
    path.dirname(cwd),
    message,
    8 * MiB,
    input,
  )
}

async function checkout(home: string, cwd: string) {
  const id = path.basename(cwd)
  if (!path.isAbsolute(home) || !/^[a-f0-9]{16}$/.test(id)) throw new Error(invalid)
  const root = await realpath(home)
  const dir = path.join(root, 'worktrees', id)
  if (cwd !== dir && cwd !== path.join(home, 'worktrees', id)) throw new Error(invalid)
  const metadata = path.join(dir, '.git')
  const identity = []
  for (const item of [home, path.dirname(dir), dir, metadata]) {
    const stat = await lstat(item, { bigint: true })
    if (!stat.isDirectory()) throw new Error(invalid)
    identity.push(stat.dev, stat.ino)
  }
  const info = await git(
    dir,
    [
      'rev-parse',
      '--path-format=absolute',
      '--show-toplevel',
      '--git-common-dir',
      'HEAD',
      '--symbolic-full-name',
      'HEAD',
    ],
    invalid,
  )
  const [top, common, head, branch] = info.toString().trimEnd().split(/\r?\n/)
  if ((await realpath(top)) !== dir || (await realpath(common)) !== metadata || !head || !branch)
    throw new Error(invalid)
  return { dir, identity: identity.join(':') + ':' + head + ':' + branch }
}

function records(data: Buffer) {
  let text: string
  try {
    text = new TextDecoder('utf8', { fatal: true, ignoreBOM: true }).decode(data)
  } catch {
    throw new Error(unsafe)
  }
  if (!text) return []
  if (!text.endsWith('\0')) throw new Error(unsafe)
  const rows = text.slice(0, -1).split('\0')
  return rows
}

// Check every ancestor, including ignored directories that Git doesn't list.
// Reject Windows devices, alternate data streams, short names and Git aliases.
async function inspect(dir: string, name: string) {
  const parts = name.split('/')
  for (const part of parts) {
    if (
      !part ||
      /[ .]$|[\\:*?"<>|\x00-\x1f\x7f]|~[0-9]/.test(part) ||
      /^(?:\.git$|(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$))/i.test(part)
    )
      throw new Error(unsafe)
  }
  let target = dir
  for (let i = 0; i < parts.length; i++) {
    target = path.join(target, parts[i])
    const stat = await lstat(target, { bigint: true }).catch((err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') return undefined
      throw new Error(unsafe)
    })
    if (!stat) return undefined
    if (i + 1 < parts.length) {
      if (!stat.isDirectory()) throw new Error(unsafe)
    } else {
      if (!stat.isFile() || stat.nlink !== 1n) throw new Error(unsafe)
      return {
        size: Number(stat.size),
        stamp: [stat.dev, stat.ino, stat.mode, stat.size, stat.ctimeNs, stat.mtimeNs].join(':'),
      }
    }
  }
}

async function pack(dir: string) {
  // Keep index metadata separate so an untracked filename can never be
  // mistaken for a stage header pointing at an ignored file.
  const tracked = records(await git(dir, ['ls-files', '--stage', '-z'], invalid)).map((row) => {
    const match = /^100(?:644|755) [a-f0-9]+ 0\t(.+)$/.exec(row)
    if (!match) throw new Error(unsafe)
    return match[1]
  })
  const others = records(await git(dir, ['ls-files', '--others', '--exclude-standard', '-z'], invalid))
  if (tracked.length + others.length > fileLimit)
    throw new Error('Standalone supports up to 40,000 files per checkout.')
  const files = new Map<string, string>()
  let bytes = 0
  for (const name of [...tracked, ...others]) {
    const file = await inspect(dir, name)
    if (!file) continue // A tracked file was deleted in an earlier turn.
    bytes += file.size
    if (bytes > archiveLimit) throw new Error('Reduce the task checkout to under 128 MiB for Standalone.')
    files.set(name, file.stamp)
  }
  // --null with an explicit file list prevents option injection and recursion.
  const input = Buffer.from([...files.keys()].map((name) => './' + name + '\0').join(''))
  const archive = await run(
    {
      bin: windows ? path.join(system, 'System32', 'tar.exe') : '/usr/bin/tar',
      args: ['-cf', '-', '--no-recursion', '--null', '-T', '-'],
      env,
    },
    dir,
    'Could not archive the checkout. Check tar and the 128 MiB size limit.',
    archiveLimit,
    input,
  )
  return { archive, files }
}

// Never interpolate a host filename into shell code. Only a random turn ID
// and the guest's initial commit ID travel as positional parameters.
const setup = String.raw`
set -euo pipefail
umask 077
export PATH=/usr/bin:/bin GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_TERMINAL_PROMPT=0
[[ $HOME = /* && $1 =~ ^[a-f0-9]{32}$ ]]
root="$HOME/.agyswarm-turn-$1"
work="$root/work"
repo() {
  git --git-dir=.git --work-tree=. -c core.hooksPath=/dev/null -c core.fsmonitor=false \
    -c core.autocrlf=false -c core.filemode=true -c core.symlinks=true "$@"
}
`
const unpack =
  setup +
  String.raw`
mkdir -m 700 "$root"
mkdir "$work"
cd "$work"
tar -xf - --no-same-owner --no-same-permissions
[[ -z $(find . \( -name .git -o -type l \) -print -quit) ]]
git init -q --template=
mkdir -p .git/info
printf '%s\n' '* -text -filter -ident -working-tree-encoding !diff' > .git/info/attributes
repo add -f -A -- .
repo -c user.name=AgySwarm -c user.email=worker@localhost commit -qm baseline --allow-empty
printf '%s\n' "$work"
repo rev-parse HEAD
`
const reopen =
  setup +
  String.raw`
[[ -d $root && ! -L $root && -O $root && -d $work && ! -L $work ]]
cd "$work"
[[ -d .git && ! -L .git && $2 =~ ^[a-f0-9]{40,64}$ ]]
`
// Start from the pinned baseline even if the worker made its own commits.
const changes =
  reopen +
  String.raw`
export GIT_INDEX_FILE="$root/index"
repo read-tree "$2"
repo add -A -- .
# Bound the expanded files too. A tiny compressed patch can represent a
# very large binary addition.
repo ls-tree -lr "$(repo write-tree)" | awk '
  { bytes += $4 }
  $1 !~ /^100(644|755)$/ || NR > ${fileLimit} || bytes > ${archiveLimit} { exit 1 }
'
repo diff --cached --binary --full-index --no-color --no-renames --no-ext-diff --no-textconv \
  --src-prefix=a/ --dst-prefix=b/ "$2" --
`
const cleanup =
  reopen +
  String.raw`
cd "$HOME"
rm -rf -- "$root"
`

async function apply(dir: string, files: Map<string, string>, patch: Buffer) {
  if (!patch.length) return
  if (
    /^(?:(?:old mode|new mode|new file mode|deleted file mode) (?!100(?:644|755)$)|(?:rename|copy) (?:from|to) )/m.test(
      patch.toString('latin1'),
    )
  )
    throw new Error(unsafe)
  const args = ['apply', '--binary', '--whitespace=nowarn']
  const paths = records(await git(dir, [...args, '--numstat', '-z', '-'], applyError, patch))
  if (!paths.length || paths.length > fileLimit) throw new Error(unsafe)
  const seen = new Set<string>()
  for (const row of paths) {
    const name = row.replace(/^(?:\d+|-)\t(?:\d+|-)\t/, '')
    const key = name.normalize('NFC').toLowerCase()
    if (name === row || seen.has(key)) throw new Error(unsafe)
    seen.add(key)
    if ((await inspect(dir, name))?.stamp !== files.get(name)) throw new Error(changed)
  }
  await git(dir, [...args, '--check', '-'], applyError, patch)
  await git(dir, [...args, '-'], applyError, patch)
}

export async function stageGuest(
  exec: ExecGuest,
  home: string,
  cwd: string,
  windowsWorker = false,
): Promise<{ cwd: string; finish: () => Promise<void> }> {
  const original = await checkout(home, cwd).catch(() => {
    throw new Error(invalid)
  })
  const { dir } = original
  const id = randomBytes(16).toString('hex')
  const guest = (script: string, argv: string[], message: string, input?: Buffer) => {
    const command =
      'guestTurn() {\n' +
      script +
      '\n}\n' +
      String.raw`
exec /usr/bin/env -i HOME="$HOME" PATH=/usr/bin:/bin LANG=C.UTF-8 \
  /bin/bash --noprofile --norc -p -c "$(declare -f guestTurn)"$'\n''guestTurn "$@"' agyswarm "$@"
`
    return run(
      exec(
        windowsWorker ? (script === unpack ? 'unpack' : script === changes ? 'changes' : 'cleanup') : command,
        [id, ...argv],
      ),
      path.dirname(dir),
      message,
      script === changes ? patchLimit : 64 * 1024,
      input,
    )
  }
  const { archive, files } = await pack(dir)
  const stagingError = windowsWorker
    ? 'Could not prepare the Windows checkout. Install Git for Windows for all users and check disk space.'
    : 'Could not prepare the Standalone checkout. Check guest disk space, tar and Git.'
  const output = await guest(unpack, [], stagingError, archive)
  const [work, baseline, ...extra] = output.toString().trimEnd().split('\n')
  if (
    (windowsWorker
      ? work !== id
      : !work.startsWith('/') || !work.endsWith('/.agyswarm-turn-' + id + '/work')) ||
    /[\x00-\x1f]/.test(work) ||
    !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(baseline) ||
    extra.length
  )
    throw new Error(stagingError)
  async function finish() {
    const patch = await guest(
      changes,
      [baseline],
      'Could not retrieve edits. Remove symlinks or submodules and keep the checkout under 40,000 files, 128 MiB and the patch under 32 MiB.',
    )
    if (applying.has(dir)) throw new Error(changed)
    applying.add(dir)
    try {
      const current = await checkout(home, cwd).catch(() => {
        throw new Error(changed)
      })
      if (current.identity !== original.identity || current.dir !== dir) throw new Error(changed)
      await apply(dir, files, patch)
    } finally {
      applying.delete(dir)
    }
    await guest(
      cleanup,
      [baseline],
      'The edits were transferred but the guest checkout could not be removed.',
    )
  }
  let pending: Promise<void> | undefined
  return { cwd: work, finish: () => (pending ??= finish()) }
}
