// The second launcher asks the first process to open its own dashboard.
// Neither the local pipe nor its discovery file carries the private HTTP URL.
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from 'node:fs'
import { createConnection, createServer } from 'node:net'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { lock } from './storage.js'

const pipePrefix = '\\\\.\\pipe\\agyswarm-desktop-'

function runningPipe(root: string) {
  try {
    const owner = readFileSync(join(root, 'server.lock'), 'utf8')
    const [pid, path] = readFileSync(join(root, 'desktop.pipe'), 'utf8').split('\n')
    if (pid !== owner || !path) return
    if (process.platform === 'win32') {
      if (path.startsWith(pipePrefix) && /^[a-f0-9-]{36}$/.test(path.slice(pipePrefix.length))) return path
    } else if (/^\/tmp\/agyswarm-[a-zA-Z0-9]{6}\/desktop$/.test(path)) return path
  } catch {
    // The first launcher may still be starting, or the CLI owns this folder.
  }
}

function requestOpen(path: string, open: boolean) {
  return new Promise<boolean>((resolve) => {
    const socket = createConnection(path, () => socket.write(open ? 'R' : '?'))
    socket.setTimeout(2000, () => socket.destroy())
    socket.on('error', () => socket.destroy())
    socket.once('data', (data) => {
      resolve(data.toString() === '1')
      socket.destroy()
    })
    socket.once('close', () => resolve(false))
  })
}

export async function desktopLock(root: string, open: boolean) {
  // Double-clicks can arrive before the first process has even bound HTTP.
  const deadline = Date.now() + 5000
  for (;;) {
    try {
      return lock(root)
    } catch (error) {
      if (!(error instanceof Error && error.message.startsWith('server is busy'))) throw error
    }
    const path = runningPipe(root)
    if (path && (await requestOpen(path, open))) return
    if (Date.now() >= deadline)
      throw new Error('AgySwarm is already running. Close the existing instance and try again.')
    await delay(100)
  }
}

export async function listenForReopen(root: string, show: () => void) {
  const dir = process.platform === 'win32' ? undefined : mkdtempSync('/tmp/agyswarm-')
  const path = dir ? dir + '/desktop' : pipePrefix + randomUUID()
  const file = join(root, 'desktop.pipe')
  const temp = file + '.' + randomUUID()
  const server = createServer((socket) => {
    socket.setTimeout(2000, () => socket.destroy())
    socket.on('error', () => socket.destroy())
    socket.once('data', (data) => {
      const command = data.toString()
      if (command === 'R') show()
      socket.end(command === 'R' || command === '?' ? '1' : '0')
    })
  })
  server.once('close', () => {
    if (dir) {
      try {
        rmdirSync(dir)
      } catch {}
    }
  })
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(path, resolve)
    })
    writeFileSync(temp, process.pid + '\n' + path, { flag: 'wx', mode: 0o600 })
    renameSync(temp, file)
  } catch (error) {
    server.close()
    rmSync(temp, { force: true })
    throw error
  }
  return () => {
    server.close()
    rmSync(file, { force: true })
  }
}

// Desktop errors need somewhere visible to go. Never put private URLs or
// arbitrary exception text in system dialogs or desktop session logs.
export function desktopError(message: string) {
  const [bin, ...args] =
    process.platform === 'win32'
      ? [
          'powershell.exe',
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          'Add-Type -AssemblyName System.Windows.Forms; [void][System.Windows.Forms.MessageBox]::Show($env:AGYSWARM_ERROR,"AgySwarm")',
        ]
      : process.platform === 'darwin'
        ? ['/usr/bin/osascript', '-e', 'display alert "AgySwarm" message (system attribute "AGYSWARM_ERROR")']
        : ['zenity', '--error', '--title=AgySwarm', '--text', message]
  execFile(bin, args, { windowsHide: true, env: { ...process.env, AGYSWARM_ERROR: message } }, () => {})
}
