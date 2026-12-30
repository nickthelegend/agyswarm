// Optional, app-local installation of the unmodified CLI. The versioned paths
// and SHA-512 values come from the manifests used by Google's official installers
// at https://antigravity.google/cli/install.sh and /cli/install.ps1.
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { createWriteStream, existsSync } from 'node:fs'
import { mkdir, mkdtemp, chmod, rename, rm } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { promisify } from 'node:util'
import { pipeline } from 'node:stream/promises'
import { dockerStatus } from './docker-health.js'
import type { State } from './model.js'
import { agyBin } from './agy.js'
import { version } from './cli-version.js'
export { version, previousVersion } from './cli-version.js'
const exec = promisify(execFile)
export const source = `https://storage.googleapis.com/antigravity-public/antigravity-cli/${version}-5246849309868032/`
export const binaries: Record<string, [string, string]> = {
  'linux-x64': [
    'linux-x64/cli_linux_x64.tar.gz',
    'c094bc26f28e5fe1808ad9dc68362cb1e3d3baa02ddbc7431da85aee76a240887556cb34f412810cc953851b32e5cb9667013795d574b1bcfbb637c89f49c96a',
  ],
  'linux-arm64': [
    'linux-arm/cli_linux_arm64.tar.gz',
    'cadbc20a94043e7fd7d0c5441bdb98f8545171e8f9aa4f6cd68656278e12d6a9b1853928e26e334133bd6f0ecf25aaa74622f2f76960ee92f308c342e648e900',
  ],
  'darwin-arm64': [
    'darwin-arm/cli_mac_arm64.tar.gz',
    '664171a394974cad3fe068cc7bb3b3885afe2e4faf3bb65f1f3c296b9d2d764a984d763c5d7920ad107ebd30a49f9fe58761222b8d0d5bc9c38315f2eb69af4c',
  ],
  'darwin-x64': [
    'darwin-x64/cli_mac_x64.tar.gz',
    '88f5fd32f372ec3e2dff68422e1348b72e645546c633e53828d42b2741ebdd8e6d4d16bd8e2907909337c3f6345aa9b96dadc840b4796867f7d5f292e9e651ea',
  ],
  'win32-x64': [
    'windows-x64/cli_windows_x64.exe',
    'd523075eb4d32d77123586ede7f22d1d806977f969ce946b13233463a182ac24a8530e1c5e320192fb5db1845870a292454eca1788b095656fd32d7af5026f1b',
  ],
  'win32-arm64': [
    'windows-arm/cli_windows_arm64.exe',
    '6c1cf8ff0cc304cf70dab97436275a5b61cf8b1d4caca8a943780278c897633c42bf29b19435b586a0dcd821ca941d963fbb5c8d96ab89cba927047c14eb3b48',
  ],
}
export function managedPath(root: string, release: string = version) {
  return join(
    root,
    'runtime',
    release,
    process.platform + '-' + process.arch,
    process.platform === 'win32' ? 'agy.exe' : 'agy',
  )
}
type Progress = NonNullable<State['cliInstall']>
type InstallOptions = { signal?: AbortSignal; onProgress?: (progress: Progress) => void }

// Time out only an idle connection. A slow download can take as long as it
// needs, and a cancel request must interrupt both fetch and writing the file.
async function download(
  file: string,
  payload: string,
  stallMs: number,
  { signal, onProgress }: InstallOptions,
) {
  const transfer = new AbortController()
  const cancel = () => transfer.abort(new Error('CLI download canceled.'))
  const timer = setTimeout(() => {
    transfer.abort(new Error('CLI download stalled. Check your internet connection and try again.'))
  }, stallMs)
  signal?.addEventListener('abort', cancel, { once: true })
  try {
    if (signal?.aborted) cancel()
    transfer.signal.throwIfAborted()
    const reply = await fetch(source + file, { redirect: 'error', signal: transfer.signal })
    if (!reply.ok || !reply.body) {
      await reply.body?.cancel()
      throw new Error('CLI download failed (HTTP ' + reply.status + ').')
    }
    // fetch transparently expands content encodings. In that case the header
    // describes different bytes and must not drive a percentage or length check.
    const length = Number(reply.headers.get('content-length'))
    const encoding = reply.headers.get('content-encoding')
    const total =
      (!encoding || encoding === 'identity') && Number.isSafeInteger(length) && length > 0
        ? length
        : undefined
    const digest = createHash('sha512')
    let received = 0
    const started = performance.now()
    let lastUpdate = 0
    if (total) onProgress?.({ phase: 'downloading', received, total })
    transfer.signal.throwIfAborted()
    await pipeline(
      reply.body,
      async function* (stream) {
        for await (const chunk of stream) {
          if (!chunk.byteLength) continue
          timer.refresh()
          digest.update(chunk)
          received += chunk.byteLength
          if (onProgress) {
            const now = performance.now()
            if (!lastUpdate || now - lastUpdate >= 250 || received === total) {
              const elapsed = now - started
              const bytesPerSecond = elapsed >= 250 ? (received * 1000) / elapsed : undefined
              onProgress({ phase: 'downloading', received, total, bytesPerSecond })
              lastUpdate = now
            }
          }
          yield chunk
        }
      },
      createWriteStream(payload, { flags: 'wx', mode: 0o600 }),
      { signal: transfer.signal },
    )
    transfer.signal.throwIfAborted()
    if (total && received !== total) throw new Error('Incomplete CLI download. Nothing installed.')
    return { received, total, digest }
  } catch (error) {
    throw transfer.signal.aborted ? transfer.signal.reason : error
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', cancel)
  }
}

export async function installCli(root: string, stallMs = 60_000, options: InstallOptions = {}) {
  const target = managedPath(root)
  const spec = binaries[process.platform + '-' + process.arch]
  if (!spec)
    throw new Error(
      'Install Antigravity CLI for your system from https://antigravity.google/docs/install/?tab=cli',
    )
  if (existsSync(target)) {
    console.log('Already installed at ' + target)
    return
  }
  const [file, expected] = spec
  options.onProgress?.({ phase: 'downloading', received: 0 })
  await mkdir(dirname(target), { recursive: true, mode: 0o700 })
  const temp = await mkdtemp(join(dirname(target), 'install-'))
  try {
    console.log('Downloading Antigravity CLI ' + version + ' from Google for AgySwarm only.')
    const payload = join(temp, 'download')
    const { received, total, digest } = await download(file, payload, stallMs, options)
    options.onProgress?.({ phase: 'verifying', received, total })
    if (digest.digest('hex') !== expected) throw new Error('CLI checksum mismatch. Nothing installed.')
    options.onProgress?.({ phase: 'installing', received, total })
    let binary = payload
    if (file.endsWith('.tar.gz')) {
      await exec('/usr/bin/tar', ['-xzf', payload, '-C', temp, 'antigravity'])
      binary = join(temp, 'antigravity')
    }
    await chmod(binary, 0o700)
    await rename(binary, target)
    console.log('Verified and installed at ' + target)
  } finally {
    await rm(temp, { recursive: true, force: true, maxRetries: 3 })
  }
}

export type CheckId = 'git' | 'agy' | 'docker'
type Check = { id: CheckId; name: string; ok: boolean; detail: string; hint?: string; terminalOnly?: boolean }
type Probe = (bin: string, args: string[]) => Promise<string>
const runProbe: Probe = async (bin, args) => {
  const { stdout, stderr } = await exec(bin, args, { windowsHide: true, timeout: 9000, maxBuffer: 65536 })
  return (stdout || stderr).trim()
}
// A native sign-in screen should never probe Docker, wake WSL or start a
// guest. Read CLI capabilities without requesting account or model data.
export async function nativeStatus(
  root: string,
  probe: Probe = runProbe,
  resolveAgy = agyBin,
  platform = process.platform,
  arch = process.arch,
): Promise<{
  platform: NodeJS.Platform
  ready: boolean
  canInstall: boolean
  sizeMB?: number
  error?: string
}> {
  // Content-Length of the two pinned Windows executables, rounded for setup.
  const bytes = arch === 'x64' ? 335_930_880 : arch === 'arm64' ? 311_770_320 : undefined
  const sizeMB = platform === 'win32' && bytes ? Math.ceil(bytes / 1e6) : undefined
  const canInstall = Boolean(sizeMB && !process.env.AGYSWARM_AGY_BIN && !existsSync(managedPath(root)))
  const unavailable = {
    platform,
    ready: false,
    canInstall,
    sizeMB,
    error: canInstall
      ? 'Install Antigravity CLI to sign in on this PC.'
      : 'Check your Antigravity CLI installation in System check.',
  }
  try {
    const help = await probe(resolveAgy(), ['--help'])
    if (
      !/^\s*login\s/m.test(help) ||
      !help.includes('--input-format') ||
      !help.includes('--output-format') ||
      !help.includes('stream-json')
    )
      return { ...unavailable, error: 'Update Antigravity CLI for browser sign-in and streaming chat.' }
    return { platform, ready: true, canInstall: false }
  } catch {
    return unavailable
  }
}

const compatibleGit = (version: RegExpMatchArray) =>
  Number(version[1]) > 2 || (Number(version[1]) === 2 && Number(version[2]) >= 38)

export function windowsProfileGit(env = process.env) {
  return [env.ProgramFiles, env['ProgramFiles(x86)']]
    .filter(Boolean)
    .map((dir) => join(dir!, 'Git', 'cmd', 'git.exe'))
    .find((file) => existsSync(file))
}

export async function healthCheck(
  demo = false,
  probe: Probe = runProbe,
  resolveAgy = agyBin,
  options: { includeDocker?: boolean; windowsProfiles?: boolean } = {},
) {
  const tools: Check[] = [
    {
      id: 'git',
      name: 'Git',
      ok: false,
      detail: 'Unavailable',
      hint: 'Install Git 2.38 or later, then restart AgySwarm.',
    },
    {
      id: 'agy',
      name: 'Antigravity CLI',
      ok: false,
      detail: 'Unavailable',
      hint:
        options.includeDocker === false
          ? 'Install Antigravity CLI to use this worker.'
          : 'Install the CLI for a native worker or choose a separate Docker worker.',
    },
    {
      id: 'docker',
      name: 'Docker',
      ok: false,
      detail: 'Unavailable',
      hint: 'Start Docker Desktop with Linux containers or select a running local Docker context.',
    },
  ]
  const checks = tools.filter((tool) => options.includeDocker !== false || tool.id !== 'docker')
  await Promise.all(
    checks.map(async (item) => {
      if (demo) {
        item.ok = true
        item.detail = 'Simulated'
        delete item.hint
        return
      }
      try {
        if (item.id === 'docker') {
          const report = await dockerStatus(probe)
          item.ok = report.state === 'ready'
          item.detail = report.detail
          item.hint = report.hint
        } else {
          const native = item.id === 'agy'
          const bin = native ? resolveAgy() : 'git'
          const result = await probe(bin, ['--version'])
          const version = result.match(/\b(\d+)\.(\d+)(?:\.(\d+))?\b/)
          if (!version) return
          item.detail = version[0]
          if (native) {
            const help = await probe(bin, ['--help'])
            item.ok =
              help.includes('--input-format') &&
              help.includes('stream-json') &&
              help.includes('--output-format')
            if (!item.ok) item.hint = 'Update Antigravity CLI to use streaming chat.'
            else if (!/^\s*login\s/m.test(help)) {
              item.terminalOnly = true
              item.detail += ' · Terminal sign-in only'
              item.hint = 'Update Antigravity CLI to copy Google links.'
              return
            }
          } else {
            item.ok = compatibleGit(version)
            // The desktop may have a per-user Git that is invisible to the
            // worker. Check the same all-users location as windows-child.ts.
            if (item.ok && options.windowsProfiles) {
              item.ok = false
              item.hint =
                'Install Git for Windows 2.38 or later for all users in Program Files, then check again.'
              item.detail = 'Checking worker Git failed'
              const git = windowsProfileGit()
              if (!git) return
              const workerVersion = (await probe(git, ['--version'])).match(/\b(\d+)\.(\d+)(?:\.(\d+))?\b/)
              if (!workerVersion) return
              item.ok = compatibleGit(workerVersion)
              item.detail = workerVersion[0] + ' (all users)'
            }
          }
        }
        if (item.ok) delete item.hint
      } catch {
        /* Return instructions, never raw command output or environment details. */
      }
    }),
  )
  return { checks, demo, installSupported: Object.hasOwn(binaries, process.platform + '-' + process.arch) }
}

export async function doctor() {
  console.log('AgySwarm · Node ' + process.version + ' · ' + process.platform + ' ' + process.arch)
  for (const item of (await healthCheck()).checks)
    console.log(item.name + ' · ' + item.detail + (item.hint ? ' · ' + item.hint : ''))
}
