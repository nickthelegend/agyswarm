#!/usr/bin/env node
import { existsSync } from 'node:fs'
import { doctor, installCli, managedPath, previousVersion } from './runtime.js'
import { parseArgs } from 'node:util'
import { resolve } from 'node:path'
import { dataDir, load, lock, profileDir } from './storage.js'
import { Engine } from './engine.js'
import { serve } from './server.js'
import { desktopError, desktopLock, listenForReopen } from './desktop.js'
import { publishLink } from './links.js'
import { manualLogin } from './signin.js'
import { login } from './agy.js'
import { requireLinuxEngine } from './docker-health.js'
import { prepareDocker } from './docker.js'
import { sampleState } from './demo.js'
import { openBrowser } from './platform.js'
const usage = `AgySwarm · Antigravity development board

  agyswarm [folder] [--port 0] [--no-open]
  agyswarm --demo               Offline, simulated workspace
  agyswarm --desktop            Open or reopen the desktop dashboard
  agyswarm doctor               Check Git, Antigravity and Docker
  agyswarm install-cli          Install Antigravity for AgySwarm only
  agyswarm login <session-id>   Sign in through the official CLI
  agyswarm login <id> --manual  Print a link for another browser
  agyswarm --home <path>        Use a separate local data directory

Create sessions on the board. Press Ctrl+C to stop.`
async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      demo: { type: 'boolean' },
      desktop: { type: 'boolean' },
      'no-open': { type: 'boolean' },
      manual: { type: 'boolean' },
      notify: { type: 'string' },
      port: { type: 'string' },
      home: { type: 'string' },
    },
  })
  if (values.help) {
    console.log(usage)
    return
  }
  const root = values.home ? resolve(values.home) : dataDir
  if (positionals[0] === 'install-cli') return installCli(root)
  if (!process.env.AGYSWARM_AGY_BIN) {
    // Keep working installations from v0.5.0 available after the version bump.
    const executable = [managedPath(root), managedPath(root, previousVersion)].find((path) =>
      existsSync(path),
    )
    if (executable) process.env.AGYSWARM_AGY_BIN = executable
  }
  if (positionals[0] === 'doctor') return doctor()
  if (positionals[0] === 'login') {
    const p = load(root).profiles.find((p) => p.id === positionals[1])
    if (!p) throw new Error('Unknown session. Create a session in the app first.')
    if (p.runner === 'windows' || p.runner === 'private' || p.runner === 'standalone')
      throw new Error('Open this private worker in AgySwarm to sign in.')
    const home = profileDir(root, p.id),
      release = lock(home, 'agent')
    try {
      console.log('AgySwarm · ' + p.name)
      if (p.runner === 'docker') {
        await requireLinuxEngine()
        await prepareDocker(home)
      } else console.log('Native sign-in uses your operating system’s shared Antigravity keyring.')
      const code = values.manual
        ? await manualLogin(home, p.runner, (url) => publishLink(values.notify, url))
        : await login(home, p.runner)
      if (code) throw new Error('Antigravity exited with status ' + code)
      console.log('Return to AgySwarm and refresh this session.')
    } catch (e) {
      publishLink(
        values.notify,
        /upgrade|update|support|version|available/i.test(String(e)) ? 'unsupported' : 'failed',
      )
      throw e
    } finally {
      release()
    }
    // Unlock before notifying the UI, which immediately checks the model catalog.
    publishLink(values.notify, 'complete')
    return
  }
  const port = Number(values.port ?? 0)
  if (
    !Number.isInteger(port) ||
    port < 0 ||
    port > 65535 ||
    positionals.length > 1 ||
    (values.demo && positionals.length)
  )
    throw new Error(usage)
  const desktop = values.desktop === true
  const open = !values['no-open']
  const release = values.demo ? () => {} : desktop ? await desktopLock(root, open) : lock(root)
  if (!release) return
  process.once('exit', release)
  const engine = new Engine(root, values.demo ? sampleState() : load(root))
  if (positionals[0]) await engine.action('project', { root: resolve(positionals[0]) })
  const app = await serve(engine, port, desktop ? stop : undefined)
  if (!desktop || !open)
    console.log(
      'AgySwarm' +
        (values.demo ? ' · simulated demo' : '') +
        '\nOpen this private link on this computer\n' +
        app.url +
        '\nPress Ctrl+C to stop.',
    )
  let stopping = false
  let stopReopen: (() => void) | undefined
  async function stop() {
    if (stopping) return
    stopping = true
    stopReopen?.()
    await app.close()
    process.exitCode = 0
  }
  const show = () => {
    void openBrowser(app.url).catch(() => {
      if (stopping) return
      if (desktop) {
        desktopError('Could not open the dashboard. Check your default browser and reopen AgySwarm.')
      } else console.log('Open the link above in your browser.')
    })
  }
  if (desktop && !values.demo) {
    try {
      stopReopen = await listenForReopen(root, show)
    } catch (error) {
      await stop()
      throw error
    }
  }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
  void engine.restoreSignIns().catch(() => console.error('Check saved sign-ins on the board.'))
  if (open) show()
}
main().catch((e) => {
  if (process.argv.includes('--desktop') && !process.argv.includes('--no-open'))
    desktopError(
      e.message?.startsWith('AgySwarm is already running')
        ? e.message
        : 'AgySwarm could not start. Run the command-line launcher to see the error.',
    )
  else console.error('AgySwarm: ' + e.message)
  process.exitCode = 1
})
