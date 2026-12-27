// Each live worker owns one guest supervisor. Only this process knows which
// private bus to use. A failed lookup must never become a native invocation.
import { execFile, spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { createInterface } from 'node:readline'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'
import { realpathSync } from 'node:fs'
import { bundleCommand, guestFlags } from './bundle-vm.js'
import { privateHost, preparePrivate, prepareStandalone } from './private-host.js'
import { localLock } from './local-lock.js'
import { privateScript } from './private-script.js'

const exec = promisify(execFile)
export const jobId = () => randomBytes(16).toString('hex')
const sessions = new Map<string, Session>()
const ended = 'This private session has ended. Sign in to this worker again.'
export const hasPrivate = (home: string) => sessions.get(home)?.ready === true

type Host = { prepare: typeof preparePrivate; command: typeof privateHost; unlock: typeof localLock }
export const privateRuntime: Host = { prepare: preparePrivate, command: privateHost, unlock: localLock }

export const standaloneRuntime: Host = {
  prepare: prepareStandalone,
  command: bundleCommand,
  unlock: localLock,
}
export const runtimeFor = (runner: 'private' | 'standalone') =>
  runner === 'standalone' ? standaloneRuntime : privateRuntime
function sessionSpec(home: string, binary: string, command: Host['command']) {
  const worker = createHash('sha256').update(realpathSync.native(home)).digest('hex').slice(0, 32)
  const nonce = jobId()
  return (action: 'start' | 'restore' | 'remember' | 'cli' | 'cancel' | 'skills', cwd?: string, id = '-') => {
    if (
      cwd !== undefined &&
      command !== bundleCommand &&
      (!/^[a-f0-9]{16}$/.test(basename(cwd)) || cwd !== join(home, 'worktrees', basename(cwd)))
    )
      throw new Error('Expected a private worker checkout.')
    return command(privateScript, [action, worker, nonce, binary, cwd ?? '-', id])
  }
}
interface Session {
  ready: boolean
  spec: ReturnType<typeof sessionSpec>
  standalone: boolean
  stop(): Promise<void>
}

export async function startPrivate(
  home: string,
  signal: AbortSignal,
  lost: () => void,
  host = privateRuntime,
  mode: 'start' | 'remember' | 'restore' = 'start',
) {
  if (!isAbsolute(home)) throw new Error('Expected an absolute profile folder.')
  signal.throwIfAborted()
  if (sessions.has(home)) throw new Error('Disconnect this worker before signing in again.')
  const binary = await host.prepare(dirname(dirname(home)), false)
  signal.throwIfAborted()
  if (sessions.has(home)) throw new Error('This worker is already starting.')
  const spec = sessionSpec(home, binary, host.command)
  const { bin, args, env } = spec(mode)
  const key = mode === 'start' ? undefined : await host.unlock(home, mode === 'remember')
  const child = (() => {
    try {
      signal.throwIfAborted()
      if (sessions.has(home)) throw new Error('This worker is already starting.')
      const worker = spawn(bin, args, { cwd: home, env, windowsHide: true })
      worker.stdin.on('error', () => {})
      if (key) {
        worker.stdin.write(key, () => key.fill(0))
        worker.stdin.write('\n')
      }
      return worker
    } catch (error) {
      key?.fill(0)
      throw error
    }
  })()
  child.stderr.resume()
  let closed!: () => void
  const done = new Promise<void>((resolve) => {
    closed = resolve
  })
  const session: Session = {
    ready: false,
    standalone: host === standaloneRuntime,
    spec,
    stop: async () => {
      session.ready = false
      child.stdin.end()
      const force = setTimeout(() => child.kill('SIGKILL'), 6000)
      try {
        await done
      } finally {
        clearTimeout(force)
      }
    },
  }
  sessions.set(home, session)
  await new Promise<void>((resolve, reject) => {
    const abort = () => {
      void session.stop()
    }
    const timer = setTimeout(abort, session.standalone ? 90000 : 30000)
    function reset() {
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
    }
    const output = createInterface({ input: child.stdout, crlfDelay: Infinity })
    output.on('line', (line) => {
      if (line !== 'AGYSWARM_READY' || child.stdin.writableEnded || session.ready) return
      reset()
      session.ready = true
      resolve()
    })
    signal.addEventListener('abort', abort, { once: true })
    child.once('error', () => reject(new Error('Unable to start the private worker. Check its setup.')))
    child.once('close', () => {
      reset()
      const wasReady = session.ready
      session.ready = false
      if (sessions.get(home) === session) sessions.delete(home)
      closed()
      if (wasReady) lost()
      reject(
        new Error(
          'Could not start a private keyring. Check Linux setup and close other copies of this worker.',
        ),
      )
    })
  })
}

export async function stopPrivate(home: string) {
  await sessions.get(home)?.stop()
}

export function privateCommand(home: string, cwd?: string, id?: string) {
  const session = sessions.get(home)
  if (!session?.ready) throw new Error(ended)
  return { ...session.spec('cli', cwd, id), cwd: home }
}

export async function cancelPrivate(home: string, id: string) {
  const session = sessions.get(home)
  if (!session?.ready) return
  const { bin, args, env } = session.spec('cancel', undefined, id)
  const pending = exec(bin, args, {
    cwd: home,
    env,
    windowsHide: true,
    timeout: session.standalone ? 30000 : 6500,
  })
  pending.child.stdin?.end()
  try {
    await pending
  } catch {
    throw new Error('Could not confirm that the private command stopped. Disconnect the worker.')
  }
}

// A guest need not have Node installed. Only emit short, public SKILL.md
// metadata from fixed folders within this session's own Linux profile.
const skillScan = String.raw`
set -euo pipefail
shopt -s nullglob
seen=0
scan() {
  local rank=$1 base=$2 dir file name
  [[ -d "$base" && "$(realpath -e -- "$base")" = "$HOME/$base" ]] || return 0
  for dir in "$base"/*; do
    [[ -d "$dir" && ! -L "$dir" ]] || continue
    name=$(basename -- "$dir")
    [[ $name =~ ^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$ ]] || continue
    for file in "$dir"/SKILL.md "$dir"/stable/SKILL.md "$dir"/v[0-9]*.[0-9]*.[0-9]*/SKILL.md; do
      [[ -f "$file" && "$(realpath -e -- "$file")" = "$HOME/$file" && "$(stat -c %h -- "$file")" = 1 ]] || continue
      printf '%s\t%s\t' "$rank" "$name"
      head -c 8192 -- "$file" | awk '/^---[ \r\t]*$/ { if (++n == 2) exit; next } n == 1 && /^(name|description|disable-slash-command):/ {print}' | base64 -w 0
      printf '\n'
      ((++seen < 256)) || exit 0
      break
    done
  done
}
scan 0 .gemini/antigravity-cli/skills
scan 1 .gemini/skills
scan 4 .gemini/config/skills
scan 5 .agents/skills
`

export async function privateSkills(home: string) {
  const session = sessions.get(home)
  if (!session?.ready) throw new Error(ended)
  const { bin, args, env } = session.spec('skills')
  const task = exec(bin, [...args, ...(session.standalone ? guestFlags([skillScan]) : [skillScan])], {
    cwd: home,
    env,
    windowsHide: true,
    timeout: 15000,
    maxBuffer: 3 * 1024 * 1024,
    encoding: 'utf8',
  })
  task.child.stdin?.end()
  const { stdout } = await task
  return stdout.split(/\r?\n/).flatMap((row) => {
    const [rank, folder, encoded] = row.split('\t')
    if (!/^[0145]$/.test(rank) || !folder || !encoded) return []
    const text = Buffer.from(encoded, 'base64').toString('utf8')
    if (/^disable-slash-command:\s*true\b/im.test(text)) return []
    const name = /^name:[ \t]*["']?([^"'\r\n]+)/m.exec(text)?.[1]?.trim() || folder
    const description = /^description:[ \t]*["']?([^\r\n]+)/m.exec(text)?.[1]?.trim().replace(/["']$/, '')
    return description ? [{ rank: Number(rank), name, description, source: 'Profile' }] : []
  })
}
