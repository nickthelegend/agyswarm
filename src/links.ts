// Single-purpose temporary pipe between a sign-in terminal and its dashboard.
// No OAuth code, password, CLI transcript or link is written to the state file.
import { createConnection, createServer } from 'node:net'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmdirSync } from 'node:fs'
import { isGoogleSignInUrl } from './signin.js'

const namedPipePrefix = '\\\\.\\pipe\\agyswarm-'
export function isNotificationPipe(pipe: string) {
  return (
    /^\/tmp\/agyswarm-[a-zA-Z0-9]{6}\/login$/.test(pipe) ||
    (pipe.startsWith(namedPipePrefix) &&
      /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(pipe.slice(namedPipePrefix.length)))
  )
}
export type LoginMode = 'browser' | 'manual' | 'terminal'
type Pending = { mode?: LoginMode; waiting: boolean; url?: string; error?: string }
const outcomes = {
  complete: '',
  unsupported: 'Update agy for browser links or choose Sign in.',
  failed: 'Sign-in stopped. Check the terminal and try again.',
}
export class LoginLinks {
  private slots = new Map<string, { value: Pending; close: () => void }>()
  status(id: string): Pending {
    return this.slots.get(id)?.value ?? { waiting: false }
  }
  clear(id: string) {
    this.slots.get(id)?.close()
    this.slots.delete(id)
  }
  close() {
    for (const id of this.slots.keys()) this.clear(id)
  }
  async start(id: string, mode?: 'manual' | 'terminal') {
    this.clear(id)
    const dir = process.platform === 'win32' ? null : mkdtempSync('/tmp/agyswarm-')
    const pipe = dir ? dir + '/login' : namedPipePrefix + randomUUID()
    const value: Pending = { waiting: true, ...(mode && { mode }) }
    const server = createServer((socket) => {
      let text = ''
      socket.setTimeout(3500, () => socket.destroy())
      socket.on('error', () => {})
      socket.setEncoding('utf8')
      socket.on('data', (data) => {
        text += data
        if (text.length > 16384) socket.destroy()
      })
      socket.on('end', () => {
        if (!value.waiting || text.length > 16384) return
        if (Object.hasOwn(outcomes, text)) {
          value.waiting = false
          delete value.url
          value.error = outcomes[text as keyof typeof outcomes] || undefined
          server.close()
        } else if (!value.url && isGoogleSignInUrl(text)) value.url = text
      })
    })
    const timer = setTimeout(() => this.clear(id), 600000)
    timer.unref()
    server.on('close', () => {
      if (dir)
        try {
          rmdirSync(dir)
        } catch {}
    })
    this.slots.set(id, {
      value,
      close: () => {
        clearTimeout(timer)
        value.waiting = false
        delete value.url
        if (server.listening) server.close()
      },
    })
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(pipe, resolve)
    })
    return pipe
  }
}
export function publishLink(pipe: string | undefined, payload: string) {
  if (!pipe || !(Object.hasOwn(outcomes, payload) || isGoogleSignInUrl(payload))) return
  if (!isNotificationPipe(pipe)) return
  const connection = createConnection(pipe, () => connection.end(payload))
  connection.setTimeout(1500, () => connection.destroy())
  connection.on('error', () => connection.destroy())
}
