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
const exec = promisify(execFile)
export const version = '1.6.4'
export const source =
  'https://storage.googleapis.com/antigravity-public/antigravity-cli/1.6.4-4620199824064512/'
export const binaries: Record<string, [string, string]> = {
  'linux-x64': [
    'linux-x64/cli_linux_x64.tar.gz',
    'ec5844c3130cd78b9ccdb10ec9bf6f6ec960933b4cc3efe7c23c6a80b4635591d2a4b3cc9d8e25c5afe0b60adddca3452cbea67112bade42f09240ad5e1d3272',
  ],
  'linux-arm64': [
    'linux-arm/cli_linux_arm64.tar.gz',
    '4ccca64dd7eb8aafcc0513350f4d7f3b46c71c2a71751eca329a0c492b4c59fe627d9e741786dcba0fb02c70143747392eb1380573ce0629690868afee409265',
  ],
  'darwin-arm64': [
    'darwin-arm/cli_mac_arm64.tar.gz',
    'e250fdfbb7203499e66f1516668378a42695ce4500808cfc2bed571579c0f567d66fd7918c60782021685642cf4ac1ccb371f8785e5b3c69b6ea97b6b43c31e9',
  ],
  'darwin-x64': [
    'darwin-x64/cli_mac_x64.tar.gz',
    '722eef2cb110c311eda0ea161cc87234d87591f52c3af3c87f4f1c64071fd4cbcf273ac4f4670f06d2f17dfc2dfaa493c0eccf3b672d58e97453da4eddc68d3e',
  ],
  'win32-x64': [
    'windows-x64/cli_windows_x64.exe',
    '23a63ac81eac53b55b62f41638b684a38c80a961a875999e71a14279e6e338582264a270c1fa09871006522839c3af8dd1e22a980f14e6e6728c90fced14bb2c',
  ],
  'win32-arm64': [
    'windows-arm/cli_windows_arm64.exe',
    '341f64047dc01d631ff023af9f739989812cd476f9d5137e1e986a286154308f57fdf298b05fe659db6fb5d92cc0cde8ef722db683bce0fc1a2c5f8f05a6ab2d',
  ],
}
export function managedPath(root: string) {
  return join(
    root,
    'runtime',
    version,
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
  const sizeMB =
    platform === 'win32' ? (arch === 'x64' ? 335 : arch === 'arm64' ? 311 : undefined) : undefined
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

export async function healthCheck(demo = false, probe: Probe = runProbe, resolveAgy = agyBin) {
  const checks: Check[] = [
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
      hint: 'Install the CLI for a native worker or choose a separate Docker worker.',
    },
    {
      id: 'docker',
      name: 'Docker',
      ok: false,
      detail: 'Unavailable',
      hint: 'Start Docker Desktop with Linux containers or select a running local Docker context.',
    },
  ]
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
          } else item.ok = Number(version[1]) > 2 || (Number(version[1]) === 2 && Number(version[2]) >= 38)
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
