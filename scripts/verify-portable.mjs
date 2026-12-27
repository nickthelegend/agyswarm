// Exercise the packaged launcher and its own bundled Node runtime in a path with spaces.
// Run on a Mac with Apple silicon or a Windows x64 host after downloading both archives.
import { spawn, execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, existsSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'

const win = process.platform === 'win32'
if (!win && process.platform !== 'darwin') throw Error('The portable launcher test needs macOS or Windows.')
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const name = 'AgySwarm-' + version + (win ? '-win-x64' : '-darwin-arm64')
const archive = resolve(process.argv[2] ?? 'release', name + '.zip')
const base = mkdtempSync(join(tmpdir(), 'AgySwarm portable smoke '))
const cwd = join(base, name)
const executable = win ? 'cmd.exe' : './Launch.command'
const args = win ? ['/d', '/c', 'Launch.cmd'] : []
const env = { ...process.env, CI: '1', AGYSWARM_HOME: join(base, 'app data') }
try {
  if (win) execFileSync('tar.exe', ['-xf', archive, '-C', base])
  else execFileSync('unzip', ['-q', archive, '-d', base])
  for (const file of [
    win ? 'runtime/node.exe' : 'runtime/node',
    'docker/Dockerfile',
    'docker/agyswarm-profile',
    'dist/src/cli.js',
    'dist/public/index.html',
    'docs/thread.png',
    'LICENSE',
  ])
    assert.ok(existsSync(join(cwd, file)), file)
  const help = execFileSync(executable, [...args, '--help'], { cwd, env, encoding: 'utf8', timeout: 20000 })
  assert.match(help, /agyswarm doctor/)
  for (const demo of [true, false]) {
    const child = spawn(executable, [...args, '--no-open', ...(demo ? ['--demo'] : [])], {
      cwd,
      env,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    const closed = once(child, 'close')
    let timer
    try {
      const found = new Promise((resolve, reject) => {
        let buffer = ''
        child.stdout.setEncoding('utf8').on('data', (chunk) => {
          buffer += chunk
          const match = buffer.match(/http:\/\/127\.0\.0\.1:\d+\/#key=[a-f0-9]{64}/)
          if (match) resolve(new URL(match[0]))
        })
        timer = setTimeout(() => reject(new Error('Packaged launcher timed out.')), 20000)
      })
      const url = await Promise.race([
        found,
        closed.then(() => {
          throw Error('Launcher closed before startup.')
        }),
      ])
      const key = new URLSearchParams(url.hash.slice(1)).get('key')
      for (const asset of ['/', '/app.js', '/app.css']) {
        const response = await fetch(url.origin + asset, { signal: AbortSignal.timeout(8000) })
        assert.equal(response.status, 200)
        assert.ok((await response.arrayBuffer()).byteLength > 100)
      }
      const response = await fetch(url.origin + '/api/state', {
        headers: { authorization: 'Bearer ' + key },
        signal: AbortSignal.timeout(8000),
      })
      assert.equal(response.status, 200)
      const state = await response.json()
      assert.equal(state.demo, demo)
      assert.equal(state.profiles.length, demo ? 4 : 0)
      assert.equal(state.projects.length, demo ? 1 : 0)
      console.log('Passed', name, demo ? 'offline demo' : 'empty live workspace')
    } finally {
      clearTimeout(timer)
      if (child.pid && child.exitCode === null) {
        if (win) execFileSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
        else child.kill('SIGTERM')
      }
      await closed
    }
  }
} finally {
  rmSync(base, { recursive: true, force: true, maxRetries: 5 })
}
