import { createServer, type IncomingMessage } from 'node:http'
import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { readEdition } from './edition.js'
import type { Engine } from './engine.js'

async function payload(req: IncomingMessage) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json')
    throw new Error('Expected a JSON request.')
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 750000) throw new Error('Request is too large.')
    chunks.push(chunk)
  }
  const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Expected a request object.')
  return body
}
const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
}
export async function serve(engine: Engine, port = 0, quit?: () => void) {
  const edition = readEdition()
  const key = randomBytes(32).toString('hex')
  let host = ''
  const server = createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; frame-ancestors 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; object-src 'none'; form-action 'none'",
    )
    function json(status: number, value: unknown) {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(value))
    }
    if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== 'http://' + host))
      return json(403, { error: 'Local connections only.' })
    const route = req.url?.split('?')[0] ?? ''
    if (route.startsWith('/api/')) {
      if (req.headers.authorization !== 'Bearer ' + key)
        return json(401, { error: 'Reopen AgySwarm to get a fresh private link.' })
      try {
        if (route === '/api/state' && req.method === 'GET')
          return json(200, {
            ...engine.state,
            windowsAccountTags: undefined,
            cliInstall: engine.cliInstall,
            edition,
            desktop: quit ? true : undefined,
          })
        if (req.method !== 'POST') return json(405, { error: 'Expected a POST request.' })
        const data = await payload(req)
        if (route === '/api/quit') {
          if (!quit) return json(403, { error: 'Only desktop launches can quit from the board.' })
          if (data.confirmed !== true) return json(400, { error: 'Confirm quitting AgySwarm.' })
          res.setHeader('Connection', 'close')
          res.once('finish', quit)
          return json(200, { stopping: true })
        }
        const value = await engine.action(route.slice(5), data)
        return json(200, value ?? {})
      } catch (e) {
        return json(400, { error: e instanceof Error ? e.message : 'Action failed.' })
      }
    }
    const file = route === '/' ? 'index.html' : route.slice(1)
    if (req.method === 'GET' && /^[a-zA-Z0-9_.-]+$/.test(file) && mime[extname(file)]) {
      try {
        const bytes = await readFile(new URL('../public/' + file, import.meta.url))
        res.writeHead(200, { 'Content-Type': mime[extname(file)] })
        res.end(bytes)
        return
      } catch {}
    }
    res.writeHead(404, { 'Content-Type': mime['.html'] })
    res.end('<title>AgySwarm</title><h1>Page not found</h1><a href="/">Back to the board</a>')
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => {
      const addr = server.address()
      if (!addr || typeof addr === 'string') return reject(new Error('Could not start local server.'))
      host = '127.0.0.1:' + addr.port
      resolve()
    })
  })
  const url = 'http://' + host + '/#key=' + key
  return {
    server,
    url,
    close: async () => {
      const done = new Promise<void>((resolve) => server.close(() => resolve()))
      await engine.close()
      await done
    },
  }
}
