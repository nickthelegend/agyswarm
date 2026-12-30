// Adapted from Loom's MIT-licensed src/adapters/antigravity-cli.ts.
// https://antigravity.google/docs/cli/headless/ describes the stream protocol.
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, isAbsolute, join, parse } from 'node:path'
import { createInterface } from 'node:readline'
import { promisify, stripVTControlCharacters } from 'node:util'
import { cancelDocker, dockerCommand } from './docker.js'
import { isIsolated } from './model.js'
import { bundleCommand, guestFlags } from './bundle-vm.js'
import { reportedAddress } from './windows-identity.js'
import { windowsCommand } from './windows.js'
import { stageGuest } from './guest-worktree.js'
import { privateCommand, cancelPrivate, jobId } from './private.js'
import type { Profile, Usage as TokenUsage } from './model.js'

export type Runner = Profile['runner']
export type AgyEvent =
  | { type: 'text'; text: string }
  | { type: 'activity'; text: string }
  | { type: 'conversation'; id: string }
  | ({ type: 'usage' } & TokenUsage)

export interface AgyOptions {
  home: string
  runner?: Runner
  cwd: string
  prompt: string
  model?: string
  effort?: string
  mode: 'plan' | 'accept-edits'
  fullAccess?: boolean
  skills?: string[]
  signal: AbortSignal
  onEvent: (event: AgyEvent) => void
  conversationId?: string
  finalOnly?: boolean
  onStream?: (event: 'first' | 'result') => void
}

const windows = process.platform === 'win32'
const execute = promisify(execFile)

export function agyBin(): string {
  const override = process.env.AGYSWARM_AGY_BIN
  if (override) {
    if (!isAbsolute(override)) throw new Error('AGYSWARM_AGY_BIN must be an absolute executable path.')
    return override
  }
  const name = windows ? 'agy.exe' : 'agy'
  const dirs = [
    ...(windows ? [join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'agy', 'bin')] : []),
    join(homedir(), '.local', 'bin'),
    ...(process.env.PATH ?? '').split(delimiter).filter(isAbsolute),
  ]
  for (const dir of dirs) {
    const full = join(dir, name)
    if (existsSync(full)) return full
  }
  throw new Error('Install Antigravity CLI or set AGYSWARM_AGY_BIN to its absolute path.')
}

// Separate config, caches, temp files and conversation history. The OS keyring
// is still shared within an OS user, so only one profile can use this path.
export function profileEnv(home: string): NodeJS.ProcessEnv {
  if (!isAbsolute(home)) throw new Error('Profile directory must be an absolute path.')
  const tmp = join(home, 'tmp')
  const env: NodeJS.ProcessEnv = {}
  for (const key of [
    'PATH',
    'PATHEXT',
    'SystemRoot',
    'WINDIR',
    'ComSpec',
    'ProgramFiles',
    'ProgramFiles(x86)',
    'ProgramData',
    'USERNAME',
    'USER',
    'LOGNAME',
    'LANG',
    'LC_ALL',
    'LC_CTYPE',
    'TZ',
    'SHELL',
    'TERM',
    'COLORTERM',
    'TERM_PROGRAM',
    'DISPLAY',
    'WAYLAND_DISPLAY',
    'DBUS_SESSION_BUS_ADDRESS',
    'XDG_RUNTIME_DIR',
    'SSH_CONNECTION',
    'SSH_TTY',
    'HTTPS_PROXY',
    'HTTP_PROXY',
    'NO_PROXY',
    'https_proxy',
    'http_proxy',
    'no_proxy',
    'SSL_CERT_FILE',
    'SSL_CERT_DIR',
  ]) {
    if (process.env[key]) env[key] = process.env[key]
  }
  return {
    ...env,
    HOME: home,
    USERPROFILE: home,
    ...(windows && {
      HOMEDRIVE: parse(home).root.slice(0, -1),
      HOMEPATH: home.slice(parse(home).root.length - 1),
    }),
    APPDATA: join(home, 'AppData', 'Roaming'),
    LOCALAPPDATA: join(home, 'AppData', 'Local'),
    XDG_CONFIG_HOME: join(home, '.config'),
    XDG_DATA_HOME: join(home, '.local', 'share'),
    XDG_STATE_HOME: join(home, '.local', 'state'),
    XDG_CACHE_HOME: join(home, '.cache'),
    TMPDIR: tmp,
    TMP: tmp,
    TEMP: tmp,
    AGY_CLI_DISABLE_AUTO_UPDATE: 'true',
  }
}

// Both authentication and task commands must use the same Windows logon boundary.
export const windowsRuntime = {
  command: windowsCommand,
  async status(home: string, signal?: AbortSignal) {
    return reportedAddress(await report(home, 'windows', ['login', '--status'], signal))
  },
}

export function command(home: string, runner: Runner, cwd?: string, interactive = false, id?: string) {
  if (runner === 'windows') return windowsRuntime.command(home, agyBin(), cwd)
  if (isIsolated(runner)) return privateCommand(home, cwd, id)
  if (runner !== 'native' && runner !== 'docker') throw new Error('Unsupported worker type.')
  if (runner === 'docker') return { ...dockerCommand(home, cwd, interactive), cwd: home }
  mkdirSync(home, { recursive: true, mode: 0o700 })
  mkdirSync(join(home, 'tmp'), { recursive: true, mode: 0o700 })
  return { bin: agyBin(), args: [] as string[], env: profileEnv(home), cwd: cwd ?? home }
}

function diagnostic(message: string) {
  if (/dockerDesktopLinuxEngine|failed to connect to the docker API/i.test(message))
    return 'Docker is unavailable. Open the worker and check the Linux engine before retrying.'
  // Don't send authentication links, terminal escapes or full tool logs to the dashboard.
  return stripVTControlCharacters(message)
    .replace(/https?:\/\/\S+/gi, '[link]')
    .trim()
    .slice(-600)
}

export class WindowsCheckUnavailable extends Error {}
class WindowsSignedOut extends Error {}

async function report(home: string, runner: Runner, flags: string[], signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted()
  const { bin, args, ...options } = command(home, runner)
  const child = execute(bin, [...args, ...(runner === 'standalone' ? guestFlags(flags) : flags)], {
    ...options,
    encoding: 'utf8',
    signal,
    timeout: runner === 'standalone' ? 90000 : 25000,
    windowsHide: true,
  })
  child.child.stdin?.end()
  try {
    const { stdout, stderr } = await child
    const status = runner === 'windows' && flags[0] === 'login' && flags[1] === '--status'
    return stripVTControlCharacters(flags[0] === '--help' || status ? stdout + '\n' + stderr : stdout).trim()
  } catch (error) {
    signal?.throwIfAborted()
    const e = error as Error & { stdout?: string; stderr?: string; killed?: boolean; code?: number | string }
    if (runner === 'windows') {
      // A disconnected network or a slow profile load is not evidence that
      // Google signed this worker out. Never forward the CLI's status output.
      if (e.code === 125)
        throw new Error(
          'Could not start this Windows worker. Check its profile, Secondary Logon and Antigravity CLI.',
        )
      if (e.killed) throw new WindowsCheckUnavailable('The Windows worker timed out. Check sign-in again.')
      if (
        /ETIMEDOUT|ENETUNREACH|EAI_AGAIN|ENOTFOUND|ECONNRESET|connection (?:reset|refused)|network is unreachable|no such host|dial tcp|timed? ?out|context deadline exceeded|temporary failure in name resolution/i.test(
          (e.stderr ?? '') + '\n' + (e.stdout ?? ''),
        )
      )
        throw new WindowsCheckUnavailable('Could not reach Google. Check your connection and try again.')
      if (flags[0] === 'login' && flags[1] === '--status') {
        if (e.code === 1) throw new WindowsSignedOut('Sign in to Google, then check this worker again.')
        throw new Error('Could not check this Windows worker. Check its profile and Antigravity CLI.')
      }
      if (flags[0] === 'models')
        throw new Error('Could not load models for this Windows worker. Check its Google sign-in.')
    }
    if (e.killed)
      throw new Error(
        runner === 'standalone'
          ? 'The Standalone worker timed out.'
          : 'Antigravity did not respond in 25 seconds.',
      )
    throw new Error(
      diagnostic(e.stderr || (isIsolated(runner) ? 'Check the private Linux session.' : e.message)) ||
        'Antigravity command failed.',
    )
  }
}

// The CLI alone queries or clears the account inside its current isolated environment.
export async function privateSignedIn(home: string, runner: 'private' | 'standalone' | 'windows') {
  try {
    await report(home, runner, ['login', '--status'])
    return true
  } catch {
    return false
  }
}
export async function signOutPrivate(home: string, runner: 'private' | 'standalone' | 'windows') {
  try {
    await report(home, runner, ['logout'])
  } catch (error) {
    // An already expired session may have nothing left to log out of.
    // Do not discard its local binding on network or launcher failures.
    if (runner === 'windows') {
      try {
        await windowsRuntime.status(home)
      } catch (status) {
        if (status instanceof WindowsSignedOut) return
      }
    }
    throw error
  }
}
export async function login(home: string, runner: Runner = 'native'): Promise<number> {
  if (runner === 'windows' || isIsolated(runner))
    throw new Error('Use AgySwarm to sign in to a private worker.')
  const { bin, args, ...options } = command(home, runner, undefined, true)
  if (runner === 'docker') args.push('login', '--no-browser')
  else if (/^\s*login\s/m.test(await report(home, runner, ['--help']))) args.push('login')
  else console.log('Complete sign-in in Antigravity, then exit the interactive CLI to return to AgySwarm.')
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { ...options, stdio: 'inherit' })
    child.once('error', reject)
    child.once('close', (code) => resolve(code ?? 1))
  })
}

export async function listModels(
  home: string,
  runner: Runner = 'native',
  signal?: AbortSignal,
  onAddress?: (address?: string) => void,
): Promise<string[]> {
  // A Windows profile always requires a positive status check. Do not rely on
  // model discovery alone or skip authentication when CLI help formatting changes.
  if (runner === 'windows') {
    const address = await windowsRuntime.status(home, signal)
    onAddress?.(address)
  } else if (/^\s*login\s/m.test(await report(home, runner, ['--help'], signal))) {
    try {
      await report(home, runner, ['login', '--status'], signal)
    } catch {
      signal?.throwIfAborted()
      throw new Error('Sign in to Google, then check this worker again.')
    }
  }
  return parseModels(await report(home, runner, ['models'], signal))
}

export function parseModels(result: string) {
  // The CLI prints a slug followed by a human-readable display name.
  const models = new Set<string>()
  for (const line of result.split(/\r?\n/)) {
    const slug = /^([a-z0-9][a-z0-9._/+:-]*)(?:\s{2,}.*|\t.*| [A-Z].*)?$/.exec(line.trim())?.[1]
    if (slug && !slug.endsWith(':') && !/^(slug|model|name)$/.test(slug)) models.add(slug)
  }
  if (!models.size) throw new Error('No models reported. Check the Antigravity sign-in for this profile.')
  return [...models]
}

export async function readQuota(
  home: string,
  runner: Runner = 'native',
  signal?: AbortSignal,
): Promise<string> {
  const help = await report(home, runner, ['--help'], signal)
  // /usage is a CLI-owned report. Never send a fallback question to a model.
  const flags = /^\s*usage\s/m.test(help) ? ['usage'] : ['--print', '/usage']
  const result = await report(home, runner, flags, signal)
  if (!result) throw new Error('Antigravity did not report quota for this account.')
  return result.slice(0, 16_384)
}

const counters = {
  input: 'input_tokens',
  output: 'output_tokens',
  total: 'total_tokens',
  cached: 'cache_read_tokens',
  reasoning: 'thinking_tokens',
} as const
const keys = Object.keys(counters) as (keyof TokenUsage)[]
function usage(raw: Record<string, unknown> | undefined): TokenUsage | undefined {
  const parsed: TokenUsage = {}
  for (const key of keys) {
    const n = raw?.[counters[key]]
    if (typeof n === 'number' && Number.isSafeInteger(n) && n >= 0) parsed[key] = n
  }
  return Object.keys(parsed).length ? parsed : undefined
}

// Only show a basename for known file operations. Avoid command arguments,
// directories, tool output, error messages and any credential-like filenames.
function toolActivity(step: {
  tool_name?: unknown
  state?: unknown
  tool_info?: { name?: unknown; parameters?: Record<string, unknown>; error?: unknown }
}) {
  const raw = step.tool_name ?? step.tool_info?.name
  const tool = typeof raw === 'string' && /^[a-zA-Z][\w.:-]{0,95}$/.test(raw) ? raw : 'tool'
  const status = step.tool_info?.error ? 'failed' : step.state === 'DONE' ? 'finished' : 'started'
  const summary = tool + ' ' + status
  if (
    !/^(?:view_file|read_file|create_file|write_file|write_to_file|edit_file|(?:multi_)?replace_file_content)$/.test(
      tool,
    )
  )
    return summary
  const params = step.tool_info?.parameters
  const target = params?.TargetFile ?? params?.AbsolutePath ?? params?.file_path ?? params?.path
  if (typeof target !== 'string' || target.includes('://')) return summary
  const file = target.split(/[\\/]/).at(-1) ?? ''
  if (!/^\w[\w. -]{0,79}\.[a-z\d]{1,10}$/i.test(file)) return summary
  if (
    /credential|secret|cookie|token|password|private|api[_. -]?key|\.env/i.test(file) ||
    /\.(?:key|pem|pfx|p12|jks|crt|cer|kdbx)$/i.test(file)
  )
    return summary
  return summary + ' · ' + file
}

// Mention selected skills by name, per https://antigravity.google/docs/skills/.
// Keep slash expansion disabled: CLI-only commands cannot run in stream-json
// and user-supplied text must not become a command, even when skills are selected.
function skillInstructions(skills: string[] = []) {
  if (
    !Array.isArray(skills) ||
    skills.some((name) => typeof name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$/.test(name))
  ) {
    throw new Error('Select valid Antigravity skill names.')
  }
  if (!skills.length) return ''
  return (
    'The operator selected these Antigravity skills in this order. Use ' +
    [...new Set(skills)].join(', ') +
    '. Load their SKILL.md instructions from your available skills before working. Report any unavailable skills by name.\n\n'
  )
}

// One process, one turn. Step counters are live previews, never added to the
// authoritative result. Cached and thinking tokens are already included.
export class AgyTurn {
  private id?: string
  private lastStep?: number
  private steps = new Map<number, TokenUsage>()
  private receivedFirst = false
  private receivedResult = false
  private receivedText = false
  private error?: string

  constructor(
    private readonly emit: AgyOptions['onEvent'],
    private readonly finalOnly = false,
    private readonly onStream?: AgyOptions['onStream'],
  ) {}

  line(line: string) {
    if (!line.trim()) return
    let input
    try {
      input = JSON.parse(line)
    } catch {
      throw new Error('Invalid JSON from Antigravity CLI. Check the installed version.')
    }
    const step = input?.event === 'step_update' ? input.step_update : undefined
    const result = input?.event === 'result' ? input.result : undefined
    // A result-only stream provides no independent evidence of concurrency.
    if (!this.receivedFirst && !this.receivedResult && (input?.event === 'init' || step)) {
      this.receivedFirst = true
      this.onStream?.('first')
    }
    if (!this.receivedResult && result) this.onStream?.('result')
    const id = input?.conversation_id ?? step?.conversation_id ?? result?.conversation_id
    if (typeof id === 'string' && id && id !== this.id) {
      this.id = id
      this.emit({ type: 'conversation', id })
    }
    if (step) {
      if (
        !this.finalOnly &&
        step.step_type === 'agent_response' &&
        typeof step.text_delta === 'string' &&
        step.text_delta
      ) {
        const split = this.receivedText && step.step_index !== this.lastStep
        this.emit({ type: 'text', text: (split ? '\n\n' : '') + step.text_delta })
        this.receivedText = true
        this.lastStep = step.step_index
      }
      if (step.step_type === 'tool') {
        this.emit({ type: 'activity', text: toolActivity(step) })
      }
      const current = usage(step.usage)
      if (current && Number.isSafeInteger(step.step_index)) {
        this.steps.set(step.step_index, current)
        const summary: TokenUsage = {}
        for (const counts of this.steps.values()) {
          for (const k of keys) if (counts[k] !== undefined) summary[k] = (summary[k] ?? 0) + counts[k]
        }
        this.emit({ type: 'usage', ...summary })
      }
    }
    if (result) {
      this.receivedResult = true
      const final = usage(result.usage)
      if (final) this.emit({ type: 'usage', ...final })
      if (!this.receivedText && typeof result.response === 'string' && result.response) {
        this.emit({ type: 'text', text: result.response })
      }
      if (result.status !== 'SUCCESS' || result.error) {
        this.error = diagnostic(String(result.error || 'Antigravity ended with status ' + result.status))
      }
    }
  }

  finish(code: number | null, stderr: string) {
    const message = diagnostic(stderr)
    if (this.error || code !== 0 || !this.receivedResult) {
      throw new Error(
        this.error ||
          message ||
          (code !== 0 ? 'Antigravity exited ' + code : 'Antigravity exited without a result.'),
      )
    }
    if (message && /denied|not allowed|permission|approval/i.test(message)) {
      // Permission notices may quote a whole shell command, including secrets.
      const text = /\bcommand\b/i.test(message)
        ? 'Permission denied: command.'
        : 'Antigravity reported a permission restriction.'
      this.emit({ type: 'activity', text })
    }
  }
}

async function interrupt(child: ChildProcess, home: string, runner: Runner, id: string) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return
  const pid = child.pid
  if (runner === 'docker' || isIsolated(runner)) {
    try {
      if (isIsolated(runner)) await cancelPrivate(home, id)
      else await cancelDocker(home)
    } finally {
      // Give the worker a chance to flush and close its pipes after the supervisor
      // stops the process group. Kill a disconnected client only as a fallback.
      if (child.exitCode === null && child.signalCode === null) {
        const timer = setTimeout(() => child.kill(), 3000)
        timer.unref()
        child.once('close', () => clearTimeout(timer))
      }
    }
  } else if (windows) {
    const taskkill = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe')
    try {
      await execute(taskkill, ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 5000 })
    } catch {
      child.kill()
    }
  } else {
    try {
      process.kill(-pid, 'SIGINT')
    } catch {
      child.kill('SIGINT')
    }
    const timer = setTimeout(() => {
      try {
        process.kill(-pid, 'SIGKILL')
      } catch {
        child.kill('SIGKILL')
      }
    }, 2500)
    timer.unref()
    child.once('close', () => clearTimeout(timer))
  }
}

export async function runAgy(options: AgyOptions): Promise<void> {
  if (options.runner !== 'standalone' && options.runner !== 'windows') return executeTurn(options)
  options.signal.throwIfAborted()
  const stage =
    options.runner === 'windows'
      ? await stageGuest(
          (action, [id, ...rest]) => {
            const cmd = windowsRuntime.command(options.home, agyBin(), id, action)
            cmd.args.push(...rest)
            return cmd
          },
          options.home,
          options.cwd,
          true,
        )
      : await stageGuest(bundleCommand, options.home, options.cwd)
  try {
    await executeTurn({ ...options, cwd: stage.cwd, conversationId: undefined })
  } finally {
    await stage.finish()
  }
}

async function executeTurn(options: AgyOptions): Promise<void> {
  const {
    home,
    runner = 'native',
    cwd,
    prompt,
    mode,
    model,
    effort,
    conversationId,
    signal,
    onEvent,
  } = options
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError')
  const instructions = skillInstructions(options.skills)
  const id = jobId()
  const { bin, args, ...spawnOptions } = command(home, runner, cwd, false, id)
  const prefix = args.length
  if (runner === 'windows' || isIsolated(runner)) args.push('--no-server')
  args.push(
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    '--disable-slash-commands',
    '--print-timeout',
    '30m',
  )
  if (options.fullAccess === true) args.push('--dangerously-skip-permissions')
  else args.push('--mode', mode)
  if (conversationId) args.push('--conversation', conversationId)
  if (model) args.push('--model', model)
  if (effort) args.push('--effort', effort)
  if (runner === 'standalone') args.splice(prefix, args.length - prefix, ...guestFlags(args.slice(prefix)))

  const child = spawn(bin, args, {
    ...spawnOptions,
    windowsHide: true,
    detached: !windows && runner === 'native',
  })
  const turn = new AgyTurn(onEvent, options.finalOnly, options.onStream)
  let stderr = ''
  let failure: Error | undefined
  let stopping: Promise<void> | undefined
  const abort = () => {
    stopping ??= interrupt(child, home, runner, id).catch((err) => {
      failure = err
    })
  }
  signal.addEventListener('abort', abort, { once: true })
  try {
    const closed = new Promise<number | null>((resolve, reject) => {
      child.once('error', reject)
      child.once('close', resolve)
    })
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
    lines.on('line', (line) => {
      if (stopping) return
      try {
        turn.line(line)
      } catch (err) {
        failure = err as Error
        abort()
      }
    })
    child.stderr.setEncoding('utf8').on('data', (data) => {
      stderr = (stderr + data).slice(-2000)
    })
    // A failing CLI may exit before reading the pipe. Prefer its error report.
    child.stdin.on('error', (err) => {
      if ((err as NodeJS.ErrnoException).code !== 'EPIPE') failure = err
    })
    // Keep prompts out of the process table and below Windows command-line limits.
    const note = 'This is a headless AgySwarm turn. Wait for tests and builds to finish before replying.'
    child.stdin.end(
      JSON.stringify({ event: 'user', message: { content: instructions + prompt + '\n\n' + note } }) + '\n',
    )
    const code = await closed
    await stopping
    if (failure) throw failure
    if (signal.aborted) throw new DOMException('Cancelled', 'AbortError')
    turn.finish(code, stderr)
  } finally {
    signal.removeEventListener('abort', abort)
  }
}
