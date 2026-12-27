// Optional integration smoke. Run from a built checkout with Docker running
// and the matching agyswarm-worker:1 image already built for your local UID.
// No pull, Google connection, sign-in code, model request or retained account.
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { dockerLaunchArgs } from '../dist/src/docker.js'
import { isGoogleSignInUrl, manualLogin } from '../dist/src/signin.js'
import { LoginLinks, publishLink } from '../dist/src/links.js'

const ownFile = fileURLToPath(import.meta.url)
const label = 'io.agyswarm.offline-smoke'
let stage = 'initialization'

function docker(args, input) {
  const result = spawnSync('docker', args, {
    timeout: 30_000,
    encoding: 'utf8',
    input,
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  if (result.status !== 0) throw new Error('Docker command failed')
  return result.stdout.trim()
}

function check(value) {
  // Never let an assertion include CLI output, a link or a key in an error.
  if (!value) throw new Error('Offline worker check failed')
}

function containerName(args) {
  const index = args.indexOf('--name')
  check(index > 0 && /^agyswarm-[a-f0-9]+$/.test(args[index + 1]))
  return args[index + 1]
}

function verifyOffline(home, id) {
  const name = containerName(dockerLaunchArgs(home))
  const details = docker([
    'inspect',
    '--type',
    'container',
    '--format',
    '{{.Id}} {{.HostConfig.NetworkMode}} {{index .Config.Labels "' + label + '"}}',
    name,
  ])
  check(details === id + ' none ' + name)
}

// The terminal-side child never inherits the operator's keyboard. Its stdin
// stays open until the parent has verified this profile's link, then gets EOF.
async function terminal(home, id, pipe) {
  verifyOffline(home, id)
  let sent = false
  const code = await manualLogin(home, 'docker', (url) => {
    if (sent || !isGoogleSignInUrl(url)) return
    sent = true
    publishLink(pipe, url)
  })
  check(sent && code !== 0)
  publishLink(pipe, 'failed')
}

async function until(checkStatus) {
  const deadline = Date.now() + 15_000
  while (!checkStatus()) {
    check(Date.now() < deadline)
    await wait(30)
  }
}

async function smoke() {
  check(process.platform === 'darwin' || process.platform === 'linux')
  const cache = join(homedir(), '.cache')
  mkdirSync(cache, { recursive: true, mode: 0o700 })
  const temp = mkdtempSync(join(cache, 'agyswarm-offline-'))
  const links = new LoginLinks()
  const containers = []
  const terminals = []

  function cleanup() {
    links.close()
    for (const child of terminals.splice(0)) {
      child.stdin.end()
      if (child.exitCode === null) child.kill()
    }
    let failed = false
    for (const id of containers.splice(0)) {
      // Only ever remove full container IDs returned by our own docker run.
      try {
        docker(['rm', '--force', '--volumes', id])
      } catch {
        failed = true
      }
    }
    rmSync(temp, { recursive: true, force: true, maxRetries: 3 })
    if (failed) {
      stage = 'removing disposable containers'
      throw new Error('Docker cleanup failed')
    }
  }
  const interrupt = () => {
    try {
      cleanup()
    } finally {
      process.exit(1)
    }
  }
  process.once('SIGINT', interrupt)
  process.once('SIGTERM', interrupt)

  async function start(key) {
    stage = 'creating an offline container from the existing worker image'
    const home = join(temp, key)
    mkdirSync(join(home, 'worktrees'), { recursive: true, mode: 0o700 })
    const args = dockerLaunchArgs(home)
    const name = containerName(args)
    const volume = args.findIndex((x) => x.startsWith('type=volume,') && x.endsWith('target=/home/node'))
    check(args[0] === 'run' && volume > 0 && args.includes('--rm'))
    // Use an anonymous home so Docker cannot attach any existing keyring.
    args[volume] = 'type=volume,target=/home/node'
    args.splice(
      1,
      0,
      '--pull=never',
      '--network=none',
      '--log-driver=none',
      '--label',
      label + '=' + name,
      '--env',
      'AGY_CLI_DISABLE_AUTO_UPDATE=true',
    )
    const id = docker(args)
    check(/^[0-9a-f]{64}$/.test(id))
    containers.push(id)
    verifyOffline(home, id)
    stage = 'unlocking a disposable worker keyring (check image UID and file sharing)'
    const secret = randomBytes(32).toString('hex')
    docker(['exec', '-i', id, 'agyswarm-profile', 'unlock'], secret + '\n' + secret + '\n')
    const pipe = await links.start(key)
    // The real CLI prints a temporary sign-in URL. Drop both output streams,
    // including any diagnostics. Only the validated pipe message is examined.
    stage = 'waiting for the real CLI authorization link'
    const child = spawn(process.execPath, [ownFile, '--terminal', home, id, pipe], {
      stdio: ['pipe', 'ignore', 'ignore'],
    })
    terminals.push(child)
    let failed = false
    child.on('error', () => {
      failed = true
    })
    child.stdin.on('error', () => {
      failed = true
    })
    await until(() => {
      check(!failed && child.exitCode === null && child.signalCode === null)
      return Boolean(links.status(key).url)
    })
    check(isGoogleSignInUrl(links.status(key).url))
    return async () => {
      stage = 'cancelling sign-in without submitting a code'
      child.stdin.end()
      await until(() => child.exitCode !== null && !links.status(key).waiting)
      check(!failed && child.exitCode === 0 && !links.status(key).url)
    }
  }

  try {
    const endFirst = await start('first')
    const endSecond = await start('second')
    stage = 'checking independent sign-in links'
    check(links.status('first').url !== links.status('second').url)
    await endFirst()
    check(isGoogleSignInUrl(links.status('second').url))
    await endSecond()
  } finally {
    process.removeListener('SIGINT', interrupt)
    process.removeListener('SIGTERM', interrupt)
    cleanup()
  }
}

try {
  if (process.argv[2] === '--terminal') {
    await terminal(...process.argv.slice(3))
  } else {
    await smoke()
    console.log(
      'PASS — two offline workers delivered separate sign-in links and cleared them on cancellation.',
    )
  }
} catch {
  console.error('Offline worker smoke failed during ' + stage + '.')
  process.exitCode = 1
}
