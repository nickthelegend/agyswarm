// Each profile owns a Linux Secret Service session. Only this profile's task
// clones are bind-mounted. Docker Desktop runs the same Linux image on Mac/Win.
import { dockerStatus } from './docker-health.js'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, realpathSync } from 'node:fs'
import { lstat, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const image = 'agyswarm-worker:1'
const label = 'io.agyswarm.profile'
const workerUid = process.getuid?.() || 1000

function nameFor(home: string) {
  if (!path.isAbsolute(home)) throw new Error('Docker profile requires an absolute home path.')
  const normalized = process.platform === 'win32' ? path.resolve(home).toLowerCase() : path.resolve(home)
  return 'agyswarm-' + createHash('sha256').update(normalized).digest('hex').slice(0, 24)
}

function canonical(dir: string) {
  return existsSync(dir) ? realpathSync.native(dir) : path.resolve(dir)
}

export function dockerCommand(home: string, cwd: string | undefined, interactive: boolean) {
  const name = nameFor(home)
  const args = ['exec', '-i']
  if (interactive) args.push('-t')
  if (cwd !== undefined) {
    const dir = canonical(cwd)
    const id = path.basename(dir)
    if (
      !path.isAbsolute(cwd) ||
      !/^[a-zA-Z0-9_-]{1,100}$/.test(id) ||
      path.relative(canonical(path.join(home, 'worktrees')), path.dirname(dir))
    ) {
      throw new Error('Docker tasks must run in a direct child of this profile’s worktrees directory.')
    }
    // Docker Desktop may map the clone to a different UID. Trust only this clone.
    args.push(
      '--workdir',
      '/work/' + id,
      '-e',
      'GIT_CONFIG_COUNT=1',
      '-e',
      'GIT_CONFIG_KEY_0=safe.directory',
      '-e',
      'GIT_CONFIG_VALUE_0=/work/' + id,
    )
  }
  args.push(name, 'agyswarm-profile', cwd === undefined ? 'cli' : 'task', 'agy')
  return { bin: 'docker', args }
}

export function dockerLaunchArgs(home: string) {
  const name = nameFor(home)
  // Docker parses --mount as CSV even when invoked directly without a shell.
  const src = path.join(home, 'worktrees').replaceAll('"', '""')
  return [
    'run',
    '--detach',
    '--init',
    '--rm',
    '--name',
    name,
    '--label',
    label + '=' + name,
    '--user',
    'node',
    '--cap-drop=ALL',
    '--security-opt=no-new-privileges',
    '--read-only',
    '--tmpfs',
    '/tmp:rw,nosuid,nodev,size=1g',
    '--pids-limit',
    '512',
    '--mount',
    'type=volume,source=' + name + '-home,target=/home/node',
    '--mount',
    'type=bind,"source=' + src + '",target=/work',
    image,
  ]
}

async function docker(args: string[], terminal = false): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn('docker', args, {
      stdio: terminal ? 'inherit' : ['ignore', 'pipe', 'pipe'],
      windowsHide: !terminal,
      timeout: terminal ? 0 : 30_000,
    })
    let out = '',
      err = ''
    child.stdout?.on('data', (chunk) => {
      out += chunk
    })
    child.stderr?.on('data', (chunk) => {
      err = (err + chunk).slice(-1500)
    })
    child.once('error', (cause) =>
      reject(new Error('Cannot start Docker. Install Docker Desktop and use Linux containers.', { cause })),
    )
    child.once('close', (code) => {
      if (code === 0) resolve(out.trim())
      else
        reject(
          new Error(
            /dockerDesktopLinuxEngine|connect to the docker (daemon|api)/i.test(err)
              ? 'Docker’s Linux engine disconnected. Start Docker Desktop, then retry this worker.'
              : err.trim() || 'Docker ' + args[0] + ' failed. Check Docker Desktop and the terminal output.',
          ),
        )
    })
  })
}

async function running(name: string) {
  const owner = await docker([
    'ps',
    '--filter',
    'name=^/' + name + '$',
    '--format',
    '{{.Names}} {{.Label "' + label + '"}}',
  ])
  if (owner && owner !== name + ' ' + name)
    throw new Error('A different Docker container is using this profile name.')
  return Boolean(owner)
}

export async function requireLinuxEngine(probe = dockerStatus) {
  const status = await probe()
  if (status.state !== 'ready') throw new Error([status.detail, status.hint].filter(Boolean).join('. '))
}

export async function prepareDocker(home: string) {
  await requireLinuxEngine()
  if (!process.stdin.isTTY || !process.stdout.isTTY)
    throw new Error('Unlock Docker profiles in an interactive terminal.')
  const name = nameFor(home)
  const work = path.join(home, 'worktrees')
  await mkdir(work, { recursive: true, mode: 0o700 })
  if (!(await lstat(work)).isDirectory()) throw new Error('Docker worktrees must be a directory, not a link.')
  if (!(await running(name))) {
    const context = fileURLToPath(
      new URL(import.meta.url.endsWith('.ts') ? '../docker/' : '../../docker/', import.meta.url),
    )
    await docker(['build', '--tag', image, '--build-arg', 'WORKER_UID=' + workerUid, context], true)
    await docker(dockerLaunchArgs(home))
  }
  // The terminal connects directly to the keyring helper. The app never receives a passphrase.
  try {
    await docker(['exec', '-it', name, 'agyswarm-profile', 'unlock'], true)
  } catch (cause) {
    await stopDocker(home).catch(() => {})
    throw new Error('Could not unlock this profile. Retry login in an interactive terminal.', { cause })
  }
}

export async function stopDocker(home: string) {
  const name = nameFor(home)
  if (await running(name)) await docker(['stop', '--time', '5', name])
}

export async function cancelDocker(home: string) {
  // Disconnecting the host's `docker exec` process alone can leave the agent running.
  try {
    await docker(['exec', nameFor(home), 'node', '/opt/agyswarm/task.mjs', 'cancel'])
  } catch {
    // If the task supervisor is gone, stop the isolated worker and keep its volume.
    await stopDocker(home)
  }
}
