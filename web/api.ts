import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { State } from '../src/model.js'

/* The session key arrives once in the URL hash. It lives in sessionStorage and
   leaves the address bar before anything renders. */
const KEY = 'agyswarm.key'
let key = ''

function captureKey(): boolean {
  const found = new URLSearchParams(location.hash.slice(1)).get('key')
  if (found !== null) history.replaceState(null, '', location.pathname + location.search)
  if (found && /^[0-9a-f]+$/i.test(found)) {
    key = found
    try {
      sessionStorage.setItem(KEY, found)
    } catch {
      /* private mode: the key simply lasts until reload */
    }
    return true
  }
  if (!key) {
    try {
      key = sessionStorage.getItem(KEY) ?? ''
    } catch {
      key = ''
    }
  }
  return false
}

export type Link = 'connecting' | 'live' | 'offline' | 'denied' | 'ended'
type Snapshot = { state?: State; link: Link; notice?: { id: number; text: string } }

let snapshot: Snapshot = { link: 'connecting' }
const listeners = new Set<() => void>()

function update(next: Partial<Snapshot>) {
  snapshot = { ...snapshot, ...next }
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
const read = () => snapshot

export const useSwarm = (): Snapshot => useSyncExternalStore(subscribe, read)

let noticeId = 0
export function notify(text: string) {
  const id = ++noticeId
  update({ notice: { id, text } })
  setTimeout(() => {
    if (snapshot.notice?.id === id) update({ notice: undefined })
  }, 6000)
}

const POLL = 1500
let timer: ReturnType<typeof setTimeout> | undefined
let inflight: Promise<void> | undefined
let stale = false
let misses = 0
let lastBody = ''
/** Set once the person quits. Nothing polls a server that was asked to stop. */
let ended = false

function end() {
  ended = true
  clearTimeout(timer)
  update({ link: 'ended', notice: undefined })
}

async function pull() {
  if (ended) return
  if (!key) {
    update({ link: 'denied' })
    return
  }
  try {
    const response = await fetch('/api/state', {
      headers: { Authorization: 'Bearer ' + key },
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    })
    if (ended) return
    if (response.status === 401 || response.status === 403) {
      update({ link: 'denied' })
      return
    }
    if (!response.ok) throw new Error('State unavailable')
    const body = await response.text()
    if (ended) return
    misses = 0
    // Identical polls don't re-render the board.
    if (body !== lastBody) {
      const state = JSON.parse(body) as State
      lastBody = body
      update({ state, link: 'live' })
    } else if (snapshot.link !== 'live') update({ link: 'live' })
  } catch {
    if (ended) return
    misses++
    // One dropped poll is noise. Two is an outage.
    if (misses > 1 || !snapshot.state) update({ link: 'offline' })
  }
}

/** One request at a time. A command that lands mid-poll asks for one more pass. */
export function sync(fresh = false): Promise<void> {
  if (ended) return Promise.resolve()
  if (inflight) {
    if (fresh) stale = true
    return inflight
  }
  clearTimeout(timer)
  inflight = (async () => {
    do {
      stale = false
      await pull()
    } while (stale)
  })().finally(() => {
    inflight = undefined
    if (ended || snapshot.link === 'denied') return
    const delay = misses ? Math.min(POLL * 2 ** (misses - 1), 12_000) : document.hidden ? 5000 : POLL
    timer = setTimeout(() => void sync(), delay)
  })
  return inflight
}

export function start() {
  captureKey()
  addEventListener('hashchange', () => {
    if (!captureKey()) return
    // A new key means AgySwarm was opened again.
    ended = false
    void sync(true)
  })
  addEventListener('online', () => void sync())
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void sync()
  })
  void sync()
}

export async function call<T>(action: string, body: object = {}): Promise<T> {
  let response: Response
  try {
    response = await fetch('/api/' + action, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  } catch {
    void sync(true)
    throw new Error(
      snapshot.state?.desktop
        ? 'AgySwarm isn’t responding. If it closed, open the AgySwarm app again.'
        : 'AgySwarm isn’t responding. Check that it’s still running, then try again.',
    )
  }
  const data: unknown = await response.json().catch(() => null)
  if (action === 'quit' && response.ok) end()
  else if (action !== 'private-progress') await sync(true)
  if (!response.ok) {
    const message = data && typeof data === 'object' && 'error' in data ? data.error : undefined
    throw new Error(typeof message === 'string' && message ? message : 'That didn’t work. Try again.')
  }
  return data as T
}

/** Runs one command at a time for a control and keeps its error beside it. */
export function useAction() {
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const running = useRef(false)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const run = useCallback(async (name: string, work: () => Promise<unknown>) => {
    if (running.current) return
    running.current = true
    setBusy(name)
    setError('')
    try {
      await work()
    } catch (cause) {
      const text = cause instanceof Error ? cause.message : 'That didn’t work. Try again.'
      if (mounted.current) setError(text)
      else notify(text)
    } finally {
      running.current = false
      if (mounted.current) setBusy('')
    }
  }, [])
  return { busy, error, run }
}
