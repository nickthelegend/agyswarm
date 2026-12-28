// https://antigravity.google/docs/install/?tab=cli documents login --no-browser.
// Only the authorization URL travels back to the session that requested it.
// Input belongs to agy throughout the interactive exchange.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir } from 'node:fs/promises'
import type { Readable } from 'node:stream'
import { stripVTControlCharacters } from 'node:util'
import { windowsCommand } from './windows.js'
import { agyBin, profileEnv, type Runner } from './agy.js'
import { browserTunnel } from './bundle-vm.js'
import { cancelPrivate, privateCommand, jobId } from './private.js'
import { dockerCommand } from './docker.js'

const maxLength = 16384

/** Revalidate at the receiving end before presenting a link to the user. */
export function isGoogleSignInUrl(value: string): boolean {
  if (
    typeof value !== 'string' ||
    value.length > maxLength ||
    !/^https:\/\/(?:accounts\.google\.com|antigravity\.google(?:\.com)?)\//i.test(value) ||
    /[\s\p{C}\\#<>"`]/u.test(value)
  )
    return false
  const url = URL.parse(value)
  if (!url || url.username || url.password || url.port) return false
  for (const key of url.searchParams.keys()) {
    // OAuth state and PKCE challenges are part of the outbound sign-in link.
    // A returned authorization code or private verifier is never a sign-in link.
    if (
      /^(?:code|authcode|authorizationcode|codeverifier|devicecode|clientsecret|password|credential|authorization|.*token)$/i.test(
        key.replace(/[-_]/g, ''),
      )
    )
      return false
  }
  if (url.hostname === 'accounts.google.com') {
    return /^\/(?:o\/oauth2\/(?:v2\/)?auth|signin(?:\/oauth[\w/-]*)?|ServiceLogin|AccountChooser)\/?$/.test(
      url.pathname,
    )
  }
  return /^\/(?:cli\/|api\/)?(?:auth|oauth2?|authorize|sign-?in|log-?in)(?:\/[\w-]+)*\/?$/i.test(url.pathname)
}

async function requireLogin(bin: string, cwd: string, env: NodeJS.ProcessEnv) {
  const child = spawn(bin, ['--help'], {
    cwd,
    env,
    windowsHide: true,
    timeout: 10_000,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let help = ''
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding('utf8').on('data', (chunk) => {
      help = (help + chunk).slice(-64_000)
    })
  }
  const [code] = await once(child, 'close')
  if (code !== 0 || !/^\s*login(?:\s|$)/m.test(stripVTControlCharacters(help))) {
    throw new Error(
      'To copy a sign-in link, update Antigravity CLI with agy update. You can also use normal terminal sign-in.',
    )
  }
}

export async function manualLogin(
  home: string,
  runner: Runner,
  onUrl: (url: string) => void,
): Promise<number> {
  if (runner !== 'native' && runner !== 'docker') throw new Error('Use AgySwarm to sign in to this worker.')
  const { bin, args } =
    runner === 'docker' ? dockerCommand(home, undefined, false) : { bin: agyBin(), args: [] }
  const env = runner === 'native' ? profileEnv(home) : undefined
  if (env) {
    await mkdir(env.TMPDIR!, { recursive: true, mode: 0o700 })
    await requireLogin(bin, home, env)
  }
  // docker exec -i keeps stdin connected without a pseudo-terminal or local
  // echo capture. No passphrase, OAuth code or newline is sent by the app.
  const child = spawn(bin, [...args, 'login', '--no-browser'], {
    cwd: home,
    env,
    stdio: ['inherit', 'pipe', 'pipe'],
  })
  let notified = false
  function observe(stream: Readable) {
    // Never combine fragments from the two streams. Wait for the whole URL,
    // including its query string, even if a pipe read split an ANSI escape.
    let partial = ''
    function inspect(chunk: string) {
      if (notified) return
      const words = (partial + chunk).split(/\s+/)
      partial = words.pop() ?? ''
      if (partial.length > maxLength + 256) partial = ''
      for (const word of words) {
        const url = stripVTControlCharacters(word).replace(/^[<"(`]+|[>"`)]+$/g, '')
        if (!isGoogleSignInUrl(url)) continue
        notified = true
        partial = ''
        try {
          onUrl(url)
        } catch {
          // A closed dashboard must not interrupt the terminal sign-in.
          process.stderr.write('\nCould not share the link. Copy it from this terminal instead.\n')
        }
        return
      }
    }
    stream.setEncoding('utf8').on('data', inspect)
    stream.once('end', () => inspect('\n'))
  }
  observe(child.stdout)
  observe(child.stderr)
  child.stdout.pipe(process.stdout, { end: false })
  child.stderr.pipe(process.stderr, { end: false })
  const [code] = await once(child, 'close')
  return code ?? 1
}

// The official CLI owns the browser and the callback. No OAuth URL, credentials
// or terminal output are relayed in the default native flow.
export async function browserLogin(home: string, signal: AbortSignal): Promise<void> {
  const env = profileEnv(home)
  await mkdir(env.TMPDIR!, { recursive: true, mode: 0o700 })
  const bin = agyBin()
  await requireLogin(bin, home, env).catch(() => {
    throw new Error(
      'Browser sign-in needs a newer Antigravity CLI. Open System check or use terminal sign-in.',
    )
  })
  signal.throwIfAborted()
  const child = spawn(bin, ['login'], { cwd: home, env, windowsHide: true, stdio: 'ignore' })
  let force: ReturnType<typeof setTimeout> | undefined
  const stop = () => {
    child.kill('SIGTERM')
    force = setTimeout(() => child.kill('SIGKILL'), 2000)
    force.unref()
  }
  signal.addEventListener('abort', stop, { once: true })
  try {
    const [code] = await once(child, 'close')
    signal.throwIfAborted()
    if (code !== 0) throw new Error('Google sign-in didn’t finish. Try again or use another browser.')
  } finally {
    signal.removeEventListener('abort', stop)
    clearTimeout(force)
  }
}

// Run the browser flow inside the private environment. Chrome, Edge or Safari
// returns to agy's own localhost listener. Only an outbound URL goes to the
// authenticated dashboard; never relay a code or persist the CLI transcript.
export async function privateLogin(
  home: string,
  signal: AbortSignal,
  onUrl: (url: string) => void,
  standalone = false,
  windowsWorker = false,
) {
  signal.throwIfAborted()
  const id = jobId()
  const { bin, args, ...options } = windowsWorker
    ? windowsCommand(home, agyBin())
    : privateCommand(home, undefined, id)
  const child = spawn(bin, [...args, 'login'], {
    ...options,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let tunnel: Promise<void> | undefined
  let closeTunnel: (() => void) | undefined
  let tunnelError: Error | undefined
  let notified = false
  let stopping: Promise<void> | undefined
  let force: NodeJS.Timeout | undefined
  function stop() {
    stopping ??= (
      windowsWorker
        ? Promise.resolve().then(() => {
            child.kill()
          })
        : cancelPrivate(home, id)
    )
      .catch(() => {})
      .finally(() => {
        if (child.exitCode === null && child.signalCode === null) {
          force = setTimeout(() => child.kill('SIGKILL'), 2000)
          force.unref()
        }
      })
  }
  signal.addEventListener('abort', stop, { once: true })
  const timeout = setTimeout(
    () => {
      if (!notified) stop()
    },
    standalone ? 120000 : windowsWorker ? 600000 : 45000,
  )
  for (const stream of [child.stdout, child.stderr]) {
    let tail = ''
    const observe = (chunk: string) => {
      if (notified || stopping) return
      const parts = (tail + chunk).split(/\s+/)
      tail = parts.pop() ?? ''
      if (tail.length > maxLength + 256) tail = ''
      for (const part of parts) {
        const url = stripVTControlCharacters(part).replace(/^[<"(`]+|[>"`)]+$/g, '')
        if (!isGoogleSignInUrl(url)) continue
        // Manual/headless redirects cannot complete in this browser flow.
        const dest = new URL(url).searchParams.get('redirect_uri')
        if (dest) {
          const redirect = URL.parse(dest)
          if (
            !redirect ||
            redirect.protocol !== 'http:' ||
            !['localhost', '127.0.0.1', '[::1]'].includes(redirect.hostname)
          )
            continue
        }
        notified = true
        tail = ''
        if (!standalone) onUrl(url)
        else
          tunnel = browserTunnel(url)
            .then((close) => {
              closeTunnel = close
              if (!signal.aborted && child.exitCode === null) onUrl(url)
            })
            .catch((error) => {
              tunnelError = error
              stop()
            })
        return
      }
    }
    stream
      .setEncoding('utf8')
      .on('data', observe)
      .once('end', () => observe(' '))
  }
  try {
    const [code] = await once(child, 'close')
    await tunnel
    await stopping
    if (tunnelError) throw tunnelError
    signal.throwIfAborted()
    // On Windows the CLI may complete directly in a browser without
    // printing a URL. The caller always verifies login --status and models.
    if (code !== 0 || (!windowsWorker && !notified) || stopping)
      throw new Error(
        notified
          ? 'Google sign-in did not finish. Use a browser on this computer and allow localhost forwarding.'
          : windowsWorker
            ? 'Antigravity did not provide a browser link. Check the Windows worker and try again.'
            : 'Antigravity did not provide a browser link. Check the Linux worker setup and try again.',
      )
  } finally {
    closeTunnel?.()
    clearTimeout(timeout)
    clearTimeout(force)
    signal.removeEventListener('abort', stop)
  }
}
