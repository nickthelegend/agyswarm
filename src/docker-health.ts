import cp from 'node:child_process'
import { existsSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'

export type DockerStatus = {
  state: 'ready' | 'missing' | 'stopped' | 'windows' | 'unavailable'
  detail: string
  hint?: string
  canStart: boolean
}

type Probe = (bin: string, args: string[]) => Promise<string>
const run: Probe = (bin, args) =>
  new Promise((resolve, reject) => {
    const child = cp.execFile(
      bin,
      args,
      { windowsHide: true, encoding: 'utf8', timeout: 9000, maxBuffer: 65536 },
      (error, stdout, stderr) => {
        if (error) reject(Object.assign(error, { stderr }))
        else resolve(stdout.trim())
      },
    )
    child.stdin?.end()
  })

function unavailable(detail: string, hint: string): DockerStatus {
  return { state: 'unavailable', detail, hint, canStart: false }
}

export async function dockerStatus(probe: Probe = run): Promise<DockerStatus> {
  try {
    const output = await probe('docker', ['info', '--format', '{{.OSType}} {{.ServerVersion}}'])
    const version = /^(linux|windows)\s+(\d+\.\d+(?:\.\d+)?)/im.exec(output.trim())
    if (!version)
      return unavailable('Unknown Docker engine', 'Check Docker Desktop and retry with a Linux engine.')
    const os = version[1].toLowerCase()
    const detail = os + ' ' + version[2]
    if (os === 'windows')
      return {
        state: 'windows',
        detail,
        hint: 'Switch Docker Desktop to Linux containers, then check again.',
        canStart: false,
      }
    return { state: 'ready', detail, canStart: false }
  } catch (cause) {
    // Match known diagnostics locally. Paths, contexts and raw output stay out of the UI.
    const error = cause as { code?: number | string; stderr?: string; message?: string; killed?: boolean }
    const text = typeof cause === 'string' ? cause : [error?.message, error?.stderr].join(' ')
    if (
      error?.code === 'EACCES' ||
      error?.code === 'EPERM' ||
      /access (?:is )?denied|permission denied|operation not permitted/i.test(text)
    )
      return unavailable(
        'Docker access denied',
        'Check that this user has access to the Docker engine, then try again.',
      )
    if (error?.killed || error?.code === 'ETIMEDOUT' || /timed? out|deadline exceeded/i.test(text))
      return unavailable('Docker timed out', 'Wait for Docker Desktop to finish starting, then check again.')
    const linuxPipe = /dockerDesktopLinuxEngine/i.test(text)
    if (
      !linuxPipe &&
      (error?.code === 'ENOENT' || /spawn docker(?:\.exe)? ENOENT|docker: command not found/i.test(text))
    )
      return {
        state: 'missing',
        detail: 'Docker CLI not found',
        hint: 'Install Docker Desktop or add docker to PATH, then restart AgySwarm.',
        canStart: false,
      }
    if (
      linuxPipe ||
      (!/(?:tcp|ssh):\/\//i.test(text) &&
        /cannot connect to the docker daemon|is the docker daemon running|docker\.sock|pipe[/\\]docker_engine|connection refused/i.test(
          text,
        ))
    ) {
      return {
        state: 'stopped',
        canStart: true,
        detail: linuxPipe ? 'Docker Desktop Linux engine is offline' : 'Docker engine is offline',
        hint: 'Start Docker Desktop in Linux container mode. Wait for the engine to run, then check again.',
      }
    }
    return unavailable(
      'Docker unavailable',
      'Check Docker Desktop and the selected Docker context, then try again.',
    )
  }
}

async function windowsDesktop() {
  const locations: [string | undefined, string, string][] = [
    [process.env.ProgramFiles, 'Docker', 'Docker'],
    [process.env.LOCALAPPDATA, 'Programs', 'DockerDesktop'],
  ]
  for (const [base, ...parts] of locations) {
    if (!base || !isAbsolute(base)) continue
    const bin = join(base, ...parts, 'Docker Desktop.exe')
    if (!existsSync(bin)) continue
    await new Promise<void>((resolve, reject) => {
      const child = cp.spawn(bin, [], { detached: true, windowsHide: true, stdio: 'ignore' })
      child.once('error', reject)
      child.once('spawn', () => {
        child.unref()
        resolve()
      })
    })
    return true
  }
  return false
}

// Only call on a user's explicit request. A successful launch is asynchronous.
// https://docs.docker.com/reference/cli/docker/desktop/start/
export async function startDockerDesktop(): Promise<void> {
  try {
    await run('docker', ['desktop', 'start', '--detach'])
    return
  } catch {
    // Older Desktop installations may not include the desktop CLI plugin.
    try {
      if (process.platform === 'darwin') {
        await run('/usr/bin/open', ['-a', 'Docker'])
        return
      }
      if (process.platform === 'win32' && (await windowsDesktop())) return
    } catch {
      /* Return a safe instruction below. */
    }
  }
  throw new Error('Open Docker Desktop manually, wait for the Linux engine to run, then check again.')
}

export async function requireLinuxEngine(probe = dockerStatus) {
  const status = await probe()
  if (status.state !== 'ready') throw new Error([status.detail, status.hint].filter(Boolean).join('. '))
}
