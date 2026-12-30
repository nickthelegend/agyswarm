import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Download, ExternalLink, LogIn, Power, RefreshCw } from 'lucide-react'
import type { Profile } from '../src/model.js'
import { call, notify, useAction } from './api.js'
import { BrowserLink, LINK_LIMIT, LINK_POLL, isGoogleLink } from './browser-link.js'
import { isReady } from './lib.js'
import { Problem, Spinner } from './ui.js'

type Platform = 'win32' | 'darwin' | 'linux'
type PrivateStatus = { platform: Platform; ready: boolean; error?: string }
/** `restoring` means a saved sign-in is being checked, so there is no link to open. */
type PrivateLink = { waiting: boolean; restoring?: boolean; checked?: boolean; url?: string; error?: string }

/* Setup outlives the panel, so closing and reopening it never starts a second one.
   It has no time limit: a first download can take minutes. */
const setups = new Map<string, Promise<PrivateStatus>>()
function setUp(id: string): Promise<PrivateStatus> {
  let work = setups.get(id)
  if (!work) {
    work = call<PrivateStatus>('private-setup', { id, confirmed: true }).finally(() => setups.delete(id))
    setups.set(id, work)
  }
  return work
}

/** Exactly what pressing Set up agrees to, and what has to be there first. */
type Plan = { steps: string[]; needs: string; link?: { label: string; href: string } }
const standalonePlan: Plan = {
  steps: [
    'Downloads and verifies QEMU and Ubuntu, about 580 MB with Google’s CLI, plus Linux packages.',
    'Creates an Ubuntu VM in AgySwarm’s data folder, with Google’s Antigravity CLI inside. AgySwarm manages it.',
    'Sends a clone of your project into the VM for each task.',
  ],
  needs:
    'Allow several GB of disk space. QEMU uses software emulation, so work can be slow. Uses Windows OpenSSH Client, tar and Git. No Docker, WSL or Lima.',
}
const plans: Record<Platform, Plan> = {
  win32: {
    steps: [
      'Downloads and verifies Google’s Antigravity CLI for Linux.',
      'Installs missing packages in WSL Ubuntu, including GNOME Keyring, D-Bus, Git and basic utilities.',
    ],
    needs: 'Needs WSL with a distribution named Ubuntu.',
    link: { label: 'Get WSL', href: 'https://learn.microsoft.com/windows/wsl/install' },
  },
  darwin: {
    steps: [
      'Creates or starts a dedicated Ubuntu guest in Lima. It can read and change AgySwarm’s worker profiles folder.',
      'Downloads and verifies Google’s Antigravity CLI for Linux.',
      'Installs missing packages there, including GNOME Keyring, D-Bus, Git and basic utilities.',
    ],
    needs: 'Requires Lima 2 or later.',
    link: { label: 'Get Lima', href: 'https://lima-vm.io/docs/installation/' },
  },
  linux: {
    steps: ['Downloads and verifies Google’s Antigravity CLI. Nothing else is installed.'],
    needs: 'Needs GNOME Keyring, D-Bus and Git already installed on this computer.',
  },
}

const STAGE_POLL = 2000

/** What Standalone is doing right now, in the server's own words. Mount it only while that work runs. */
function Stage({ id }: { id: string }) {
  const [stage, setStage] = useState('')
  useEffect(() => {
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    // Each request waits for the last. A missed one keeps the stage already shown.
    const poll = async () => {
      try {
        const next = await call<{ stage?: string }>('private-progress', { id })
        if (stopped) return
        setStage(next?.stage ?? '')
      } catch {
        if (stopped) return
      }
      timer = setTimeout(() => void poll(), STAGE_POLL)
    }
    void poll()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [id])
  // Only the step is live, so a moving byte count isn't read out every two seconds.
  const split = stage.indexOf(' · ')
  const step = split < 0 ? stage : stage.slice(0, split)
  return (
    <p className={stage ? 'quiet' : 'sr'} style={{ fontVariantNumeric: 'tabular-nums' }}>
      <span aria-live="polite">{step}</span>
      {stage.slice(step.length)}
    </p>
  )
}

/** Standalone may have to start its VM before it can check anything. */
function Waking({ id }: { id: string }) {
  return (
    <>
      <Stage key={id} id={id} />
      <p className="quiet">After a restart, this can take several minutes.</p>
    </>
  )
}

/**
 * Polls the one browser sign-in link and drives the waiting UI. The private and
 * Windows workers both sign in through a browser, so they share this exact loop.
 */
export function useLoginLinkPoll(
  id: string,
  polling: boolean,
  on: {
    setPolling: (value: boolean) => void
    setUrl: (value: string) => void
    setOffered: (value: boolean) => void
    setRestoring: (value: boolean) => void
    setLinkError: (value: string) => void
    refresh?: () => void
  },
) {
  const { setPolling, setUrl, setOffered, setRestoring, setLinkError, refresh } = on
  useEffect(() => {
    if (!polling) return
    let stopped = false
    let failures = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    let deadline = Date.now() + LINK_LIMIT
    let wasRestoring = false
    const stop = (message = '') => {
      stopped = true
      setPolling(false)
      setUrl('')
      setOffered(false)
      setRestoring(false)
      setLinkError(message)
    }
    // Giving up here must also end the CLI's own wait, or a retry would meet the old one.
    const abandon = (message: string) => {
      stop(message)
      void call('cancel-login', { id }).catch(() => undefined)
    }
    // Each request waits for the last, so a slow server is never flooded.
    const poll = async () => {
      try {
        const link = await call<PrivateLink>('login-link', { id })
        if (stopped) return
        failures = 0
        if (link.error) return stop(link.error)
        if (!link.waiting) {
          stop()
          if (!link.checked) void refresh?.()
          return
        }
        // Someone who now has to sign in gets the full time to do it.
        if (wasRestoring && !link.restoring) deadline = Date.now() + LINK_LIMIT
        wasRestoring = !!link.restoring
        setRestoring(wasRestoring)
        if (link.url && !isGoogleLink(link.url)) return abandon('That wasn’t a Google link. Try again.')
        setUrl(link.url ?? '')
        if (link.url) setOffered(true)
      } catch (cause) {
        if (stopped) return
        if (++failures >= 3)
          return stop(cause instanceof Error ? cause.message : 'Couldn’t check on sign-in. Try again.')
      }
      if (Date.now() >= deadline) return abandon('Sign-in took too long. Try again.')
      timer = setTimeout(() => void poll(), LINK_POLL)
    }
    void poll()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [polling, id, refresh])
}

/** A separate Google account: set up once, then sign in through any browser on this computer. */
export function PrivateConnect({
  profile,
  demo,
  onLocal,
}: {
  profile: Profile
  demo: boolean
  onLocal?: () => void
}) {
  const { id } = profile
  const standalone = profile.runner === 'standalone'
  const signedIn = isReady(profile)
  // A catalog refresh can fail while the session and keyring are still live.
  const connected = !!profile.checkedAt
  const [status, setStatus] = useState<PrivateStatus>()
  const [polling, setPolling] = useState(false)
  const [url, setUrl] = useState('')
  const [offered, setOffered] = useState(false)
  const [linkError, setLinkError] = useState('')
  const [leaving, setLeaving] = useState(false)
  const [restoring, setRestoring] = useState(false)
  const [remember, setRemember] = useState(true)
  const note = useId()
  // Only Windows can protect a saved sign-in. Everywhere else it ends with AgySwarm.
  const canRemember = status?.platform === 'win32'
  const saved = profile.remembered === true
  // A saved sign-in only ends by signing out, so a failed reconnect can't untick it.
  const keep = saved || remember
  const attempt = useRef(0)
  const alive = useRef(true)
  // Separate, so a slow setup check never blocks cancelling a sign-in.
  const { busy: preparing, error: setupError, run: prepare } = useAction()
  const { busy, error, run } = useAction()

  const inspect = useCallback(
    () => prepare('status', async () => setStatus(await call<PrivateStatus>('private-status', { id }))),
    [prepare, id],
  )
  const begin = useCallback(
    () =>
      prepare('setup', async () => {
        const result = await setUp(id)
        if (alive.current) setStatus(result)
        else
          notify(
            result.ready
              ? 'Worker is set up. Open it to sign in.'
              : result.error || 'Worker setup didn’t finish. Open the worker to retry.',
          )
      }),
    [prepare, id],
  )

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  useEffect(() => {
    if (demo) return
    void (setups.has(id) ? begin() : inspect())
  }, [demo, id, begin, inspect])

  // Pick up a sign-in that was already waiting, unless a newer one starts first.
  useEffect(() => {
    if (demo) return
    let stopped = false
    const seen = attempt.current
    call<PrivateLink>('login-link', { id })
      .then((link) => {
        if (stopped || attempt.current !== seen || !link.waiting) return
        setRestoring(!!link.restoring)
        setPolling(true)
      })
      .catch(() => undefined)
    return () => {
      stopped = true
    }
  }, [id, demo])

  const reset = useCallback(() => {
    attempt.current++
    setPolling(false)
    setUrl('')
    setOffered(false)
    setRestoring(false)
    setLinkError('')
    setLeaving(false)
  }, [])
  const refresh = useCallback(
    () =>
      run('refresh', async () => {
        setLinkError('')
        const checked = await call<Profile>('refresh', { id })
        if (!isReady(checked)) setLinkError(checked.error || 'Sign-in isn’t finished yet. Try again.')
      }),
    [run, id],
  )
  const login = () =>
    void run('login', async () => {
      reset()
      try {
        await call('login', canRemember ? { id, remember: keep } : { id })
        setPolling(true)
      } catch (cause) {
        // Linux may have stopped since the last look.
        void inspect()
        throw cause
      }
    })
  const cancel = () =>
    void run('cancel', async () => {
      // Stop first, so a cancelled sign-in is never read as a finished one.
      setPolling(false)
      try {
        await call('cancel-login', { id })
        reset()
      } catch (cause) {
        setPolling(true)
        throw cause
      }
    })
  const disconnect = () =>
    void run('stop', async () => {
      await call('stop', { id })
      reset()
    })

  useLoginLinkPoll(id, polling, { setPolling, setUrl, setOffered, setRestoring, setLinkError, refresh })

  if (demo)
    return (
      <div className="connect">
        <div className="actions">
          <button type="button" className="button" disabled>
            <LogIn size={16} aria-hidden="true" />
            Sign in with Google
          </button>
        </div>
        <p className="quiet">Sign-in is off in the demo.</p>
      </div>
    )

  if (polling || busy === 'cancel')
    return (
      <div className="connect">
        <Problem>{error}</Problem>
        <div className="browser-link">
          <p className="link-wait" role="status">
            <Spinner />
            {url
              ? 'Waiting for Google'
              : restoring
                ? 'Checking saved sign-in'
                : offered
                  ? 'Checking sign-in'
                  : 'Getting your sign-in link'}
          </p>
          {standalone && restoring && !url && <Waking id={id} />}
          {url && <BrowserLink key={url} url={url} automatic />}
          <button type="button" className="button" disabled={!!busy} onClick={cancel}>
            {busy === 'cancel' && <Spinner />}
            Cancel sign-in
          </button>
        </div>
      </div>
    )

  const signInProblem = error || linkError

  if (preparing === 'setup')
    return (
      <div className="connect">
        <div className="browser-link">
          <p className="link-wait" role="status">
            <Spinner />
            Setting up this worker
          </p>
          {standalone && <Stage key={id} id={id} />}
          <p className="quiet">This can take several minutes. Keep AgySwarm running.</p>
        </div>
      </div>
    )

  if (status && !status.ready) {
    const plan = standalone ? standalonePlan : plans[status.platform]
    return (
      <div className="connect">
        <Problem>{signInProblem}</Problem>
        <div className="browser-link">
          <p>
            <b className="setup-title">Set up this worker</b>
          </p>
          <Problem>
            {setupError || (status.error?.startsWith('Run private worker setup') ? '' : status.error)}
          </Problem>
          <ul className="setup-plan">
            {plan.steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ul>
          <p>{plan.needs} This can take several minutes.</p>
          <p className="warn">
            {standalone
              ? 'Use one Google account you trust per worker. This isn’t a security sandbox.'
              : 'Linux keeps accounts apart. It isn’t a security sandbox.'}
          </p>
          <div className="actions">
            <button
              type="button"
              className="button primary"
              disabled={!!preparing}
              onClick={() => void begin()}
            >
              <Download size={16} aria-hidden="true" />
              Set up
            </button>
            <button type="button" className="button" disabled={!!preparing} onClick={() => void inspect()}>
              {preparing ? <Spinner /> : <RefreshCw size={16} aria-hidden="true" />}
              Retry
            </button>
            {plan.link && (
              <a className="button" href={plan.link.href} target="_blank" rel="noopener noreferrer">
                <ExternalLink size={16} aria-hidden="true" />
                {plan.link.label}
              </a>
            )}
          </div>
          {onLocal && (
            <button type="button" className="text-button" onClick={onLocal}>
              Use this computer instead
            </button>
          )}
        </div>
      </div>
    )
  }

  // A signed-in worker stays usable while its setup is being checked.
  if (!status && !signedIn)
    return (
      <div className="connect">
        <Problem>{setupError}</Problem>
        {setupError && !preparing ? (
          <div className="actions">
            <button type="button" className="button primary" onClick={() => void inspect()}>
              <RefreshCw size={16} aria-hidden="true" />
              Retry
            </button>
          </div>
        ) : (
          <>
            <p className="link-wait" role="status">
              <Spinner />
              Checking this worker’s setup
            </p>
            {standalone && <Waking id={id} />}
          </>
        )}
      </div>
    )

  if (connected && leaving)
    return (
      <div className="connect">
        <div
          className="confirm"
          role="group"
          aria-label={(saved ? 'Sign out ' : 'Disconnect ') + profile.name}
        >
          <p>
            {saved
              ? 'Sign out of this worker? Its saved sign-in ends, and you’ll need to sign in again to use it.'
              : 'Disconnect this worker? Its sign-in ends, and you’ll need to sign in again to use it.'}
          </p>
          <Problem>{error}</Problem>
          <div className="actions">
            <button
              type="button"
              className="button"
              autoFocus
              disabled={!!busy}
              onClick={() => setLeaving(false)}
            >
              Stay signed in
            </button>
            <button type="button" className="button primary" disabled={!!busy} onClick={disconnect}>
              {busy === 'stop' ? <Spinner /> : <Power size={16} aria-hidden="true" />}
              {saved ? 'Sign out' : 'Disconnect'}
            </button>
          </div>
        </div>
      </div>
    )

  return (
    <div className="connect">
      {!connected && canRemember && (
        <label className="remember">
          <input
            type="checkbox"
            data-testid="remember"
            checked={keep}
            disabled={saved || !!busy}
            aria-describedby={note}
            onChange={(event) => setRemember(event.target.checked)}
          />
          Keep me signed in
        </label>
      )}
      <div className="actions">
        {!connected && (
          <button type="button" className="button primary" disabled={!!busy} onClick={login}>
            {busy === 'login' ? <Spinner /> : <LogIn size={16} aria-hidden="true" />}
            Sign in with Google
          </button>
        )}
        {(signedIn || profile.error || linkError || busy === 'refresh') && (
          <button type="button" className="button" disabled={!!busy} onClick={() => void refresh()}>
            {busy === 'refresh' ? <Spinner /> : <RefreshCw size={16} aria-hidden="true" />}
            {connected ? 'Refresh' : 'Check sign-in'}
          </button>
        )}
        {connected && (
          <button type="button" className="button" disabled={!!busy} onClick={() => setLeaving(true)}>
            <Power size={16} aria-hidden="true" />
            {saved ? 'Sign out' : 'Disconnect'}
          </button>
        )}
      </div>
      <p className="sr" role="status">
        {busy === 'refresh' ? 'Checking sign-in' : ''}
      </p>
      <Problem>{signInProblem || (busy ? '' : profile.error) || setupError}</Problem>
      <p className="quiet" id={note}>
        {connected
          ? saved
            ? 'Stays signed in. Reconnects when AgySwarm opens again.'
            : 'Signed in until you disconnect or quit AgySwarm.'
          : canRemember && saved
            ? 'This sign-in is saved. To turn that off, reconnect, then sign out.'
            : canRemember && remember
              ? 'Use this worker’s own Google account. It reconnects when AgySwarm opens again. Windows protects the key to its saved sign-in.'
              : 'Use this worker’s own Google account. You’ll sign in again after AgySwarm quits.'}
      </p>
    </div>
  )
}
