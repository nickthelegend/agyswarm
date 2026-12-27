// Disposable Windows runner only. No Google account, OAuth response or model request.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bundleCommand, closeBundle, openBundle } from '../dist/src/bundle-vm.js'
import { stageGuest } from '../dist/src/guest-worktree.js'
import { prepareStandalone } from '../dist/src/private-host.js'
import { startPrivate, stopPrivate, standaloneRuntime } from '../dist/src/private.js'
import { privateLogin } from '../dist/src/signin.js'
if (process.platform !== 'win32' || process.env.GITHUB_ACTIONS !== 'true')
  throw Error('Use a disposable Windows runner.')
const root = mkdtempSync(join(tmpdir(), 'Installer test '))
const workers = ['aaaaaaaaaaaaaaaa', 'bbbbbbbbbbbbbbbb'].map((id) => join(root, 'profiles', id))
const controller = new AbortController()
const start = (home, mode) =>
  startPrivate(home, controller.signal, () => controller.abort(), standaloneRuntime, mode)
const stop = async () => {
  await Promise.all(workers.map(stopPrivate))
  await closeBundle()
}
const progress = (message) => console.log(new Date().toISOString(), message)
let last = ''
const timer = setInterval(() => {
  try {
    const log = readFileSync(join(root, 'standalone', 'boot.log'), 'utf8')
    const stage =
      log
        .match(
          /Cloud-init v|AGYSWARM_INSTALL|AGYSWARM_READY|Failed to|NoCloud|ERROR|Linux version|Setting up|Unpacking|Get:|Err:|Reached target/g,
        )
        ?.slice(-4)
        .join(' ') || 'Firmware'
    if (stage !== last) progress((last = stage))
  } catch {}
}, 15000)
try {
  progress('Installing runtime')
  await openBundle(root, true)
  progress('Testing transfer')
  for (const home of workers) mkdirSync(home, { recursive: true })
  const cwd = join(workers[0], 'worktrees', '0123456789abcdef')
  mkdirSync(cwd, { recursive: true })
  const git = (...args) =>
    execFileSync(
      'git',
      ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'core.autocrlf=false', ...args],
      { cwd, stdio: 'pipe' },
    )
  git('init', '-q')
  writeFileSync(join(cwd, 'a file.txt'), 'initial\n')
  git('add', '.')
  git('commit', '-qm', 'test')
  const stage = await stageGuest(bundleCommand, workers[0], cwd)
  const { bin, args, env } = bundleCommand(
    'cd "$1" && grep -qx initial "a file.txt" && echo updated > "a file.txt" && printf "\\000\\001" > new.dat',
    [stage.cwd],
  )
  execFileSync(bin, args, { env, windowsHide: true, timeout: 30000, input: '' })
  await stage.finish()
  assert.equal(readFileSync(join(cwd, 'a file.txt'), 'utf8').trim(), 'updated')
  assert.deepEqual(readFileSync(join(cwd, 'new.dat')), Buffer.from([0, 1]))
  progress('Installing Google CLI')
  await prepareStandalone(root, true)
  progress('Opening two private workers')
  await Promise.all(workers.map((home) => start(home, 'remember')))
  progress('Checking for a Google link, then cancelling without authenticating')
  const cancel = new AbortController()
  let offered = false
  await privateLogin(
    workers[0],
    cancel.signal,
    () => {
      offered = true
      cancel.abort()
    },
    true,
  ).catch((e) => {
    if (!offered) throw e
  })
  assert.ok(offered)
  controller.signal.throwIfAborted()
  progress('Closing virtual machine')
  await stop()
  progress('Checking saved worker unlock after reboot')
  await openBundle(root, false)
  await Promise.all(workers.map((home) => start(home, 'restore')))
  controller.signal.throwIfAborted()
  progress('Standalone runtime check passed')
} finally {
  clearInterval(timer)
  await stop()
  rmSync(root, { recursive: true, force: true, maxRetries: 4 })
}
