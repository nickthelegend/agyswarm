import { useCallback, useEffect, useRef, useState } from 'react'
import { ExternalLink, Monitor, Play, RefreshCw } from 'lucide-react'
import type { DockerStatus } from '../src/docker-health.js'
import { call } from './api.js'
import { Problem, Spinner } from './ui.js'

const PROBE_LIMIT = 20_000
const START_POLL = 2000
const START_LIMIT = 90_000

function within<T>(work: Promise<T>, limit: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Timed out')), limit)
  })
  return Promise.race([work, late]).finally(() => clearTimeout(timer))
}

/** Shared, so a slow probe is joined rather than overlapped. */
let inflight: Promise<DockerStatus> | undefined
function probe(limit = PROBE_LIMIT): Promise<DockerStatus> {
  inflight ??= call<DockerStatus>('docker-status', {}).finally(() => {
    inflight = undefined
  })
  return within(inflight, limit)
}

/** Stands in for sign-in until Docker answers. It never starts a sign-in itself. */
export function DockerReady({ onReady, onLocal }: { onReady: () => void; onLocal?: () => void }) {
  const [status, setStatus] = useState<DockerStatus>()
  const [phase, setPhase] = useState<'checking' | 'starting' | 'idle'>('checking')
  const [problem, setProblem] = useState('')
  // Only the newest check or start may change the screen.
  const turn = useRef(0)
  const done = useRef(onReady)
  useEffect(() => {
    done.current = onReady
  })

  const check = useCallback(async () => {
    const mine = ++turn.current
    setPhase('checking')
    setProblem('')
    try {
      const next = await probe()
      if (mine !== turn.current) return
      setStatus(next)
      if (next.state === 'ready') return done.current()
    } catch {
      if (mine !== turn.current) return
      setProblem('Couldn’t check Docker. Try again.')
    }
    setPhase('idle')
  }, [])

  useEffect(() => {
    void check()
    return () => {
      turn.current++
    }
  }, [check])

  const start = async () => {
    const mine = ++turn.current
    const deadline = Date.now() + START_LIMIT
    const stop = (message = '') => {
      setProblem(message)
      setPhase('idle')
    }
    setPhase('starting')
    setProblem('')
    try {
      await within(call('start-docker', { confirmed: true }), START_LIMIT)
    } catch {
      if (mine === turn.current) stop('Couldn’t start Docker Desktop. Open it yourself, then check again.')
      return
    }
    while (mine === turn.current) {
      const left = deadline - Date.now()
      if (left <= 0)
        return stop('Docker Desktop is taking too long. Look for a prompt in its window, then check again.')
      try {
        const next = await probe(Math.min(left, PROBE_LIMIT))
        if (mine !== turn.current) return
        setStatus(next)
        if (next.state === 'ready') return done.current()
        // Waiting longer can't fix either of these.
        if (next.state === 'missing' || next.state === 'windows') return stop()
      } catch {
        // Docker may not answer while it starts. The deadline still applies.
      }
      await new Promise((resolve) => setTimeout(resolve, START_POLL))
    }
  }

  const cancel = () => {
    turn.current++
    setPhase('idle')
  }

  if (phase === 'starting')
    return (
      <div className="browser-link">
        <p className="link-wait" role="status">
          <Spinner />
          Waiting for Docker Desktop
        </p>
        <p className="quiet">This can take a minute. Finish any prompts in its window.</p>
        <button type="button" className="text-button" onClick={cancel}>
          Stop waiting
        </button>
      </div>
    )

  const checking = phase === 'checking'
  if (checking && !status && !problem)
    return (
      <p className="link-wait" role="status">
        <Spinner />
        Checking Docker
      </p>
    )

  const missing = status?.state === 'missing'
  const canStart = !!status?.canStart
  return (
    <div className="browser-link">
      {status && (
        <div role="status">
          <p>{status.detail}</p>
          {status.hint && <p className="quiet">{status.hint}</p>}
        </div>
      )}
      <Problem>{problem}</Problem>
      <div className="actions">
        {canStart && (
          <button type="button" className="button primary" disabled={checking} onClick={() => void start()}>
            <Play size={16} aria-hidden="true" />
            Start Docker Desktop
          </button>
        )}
        {missing && (
          <a
            className={'button' + (canStart ? '' : ' primary')}
            href="https://docs.docker.com/desktop/"
            target="_blank"
            rel="noreferrer"
          >
            <ExternalLink size={16} aria-hidden="true" />
            Get Docker Desktop
          </a>
        )}
        <button
          type="button"
          className={'button' + (canStart || missing ? '' : ' primary')}
          disabled={checking}
          onClick={() => void check()}
        >
          {checking ? <Spinner /> : <RefreshCw size={16} aria-hidden="true" />}
          Check again
        </button>
      </div>
      {onLocal && (
        <>
          <p className="quiet">One local worker can run without Docker.</p>
          <button type="button" className="button" onClick={onLocal}>
            <Monitor size={16} aria-hidden="true" />
            Use this computer
          </button>
        </>
      )}
    </div>
  )
}
