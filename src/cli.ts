#!/usr/bin/env node
import { existsSync } from 'node:fs'
import { doctor, installCli, managedPath } from './runtime.js'
import { parseArgs } from 'node:util'
import { resolve } from 'node:path'
import { dataDir, load, lock, profileDir } from './storage.js'
import { Engine } from './engine.js'
import { serve } from './server.js'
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
  if (!process.env.AGYSWARM_AGY_BIN && existsSync(managedPath(root)))
    process.env.AGYSWARM_AGY_BIN = managedPath(root)
  if (positionals[0] === 'doctor') return doctor()
  if (positionals[0] === 'login') {
    const p = load(root).profiles.find((p) => p.id === positionals[1])
    if (!p) throw new Error('Unknown session. Create a session in the app first.')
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
  const release = values.demo ? () => {} : lock(root)
  process.once('exit', release)
  const engine = new Engine(root, values.demo ? sampleState() : load(root))
  if (positionals[0]) await engine.action('project', { root: resolve(positionals[0]) })
  const app = await serve(engine, port)
  console.log(
    'AgySwarm' +
      (values.demo ? ' · simulated demo' : '') +
      '\nOpen this private link on this computer\n' +
      app.url +
      '\nPress Ctrl+C to stop.',
  )
  let stopping = false
  async function stop() {
    if (stopping) return
    stopping = true
    await app.close()
    process.exitCode = 0
  }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
  if (!values['no-open'])
    await openBrowser(app.url).catch(() => console.log('Open the link above in your browser.'))
}
main().catch((e) => {
  console.error('AgySwarm: ' + e.message)
  process.exitCode = 1
})
