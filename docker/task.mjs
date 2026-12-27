// A Docker exec client can disconnect while the agent is still running. Give
// the active task its own process group and supervise it inside the container.
import { spawn } from 'node:child_process'
import { createServer, createConnection } from 'node:net'
import { join } from 'node:path'

const socket = join(process.env.XDG_RUNTIME_DIR, 'active.sock')
const [action, bin, ...args] = process.argv.slice(2)

if (action === 'cancel') {
  const request = createConnection(socket)
  request.setTimeout(6000, () => request.destroy(new Error('Cancellation timed out')))
  let reply = ''
  request.on('data', (chunk) => {
    reply += chunk
  })
  request.on('error', () => {
    process.exitCode = 1
  })
  request.on('end', () => {
    if (reply !== 'stopped') process.exitCode = 1
  })
} else if (action === 'run') {
  let task
  let timer
  const waiting = new Set()
  const control = createServer((client) => {
    waiting.add(client)
    client.once('error', () => waiting.delete(client))
    if (timer) return
    signal('SIGINT')
    timer = setTimeout(() => signal('SIGKILL'), 2200)
  })
  function signal(name) {
    if (!task?.pid) return
    try {
      process.kill(-task.pid, name)
    } catch (err) {
      if (err.code !== 'ESRCH') throw err
    }
  }
  control.on('error', () => {
    console.error('This profile already has an active task. If interrupted, stop and unlock it again.')
    process.exitCode = 1
  })
  control.listen(socket, () => {
    task = spawn(bin, args, { detached: true, stdio: 'inherit' })
    task.on('error', (err) => console.error(err.message))
    task.on('close', (code) => {
      clearTimeout(timer)
      if (timer) signal('SIGKILL')
      process.exitCode = code ?? 1
      control.close()
      for (const client of waiting) client.end('stopped')
    })
  })
} else {
  process.exitCode = 2
}
