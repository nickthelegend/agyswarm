import { useCallback, useEffect, useRef, useState } from 'react'
import { Download, LogIn, Power, RefreshCw, Trash2, UserRoundPlus } from 'lucide-react'
import type { Profile } from '../src/model.js'
import { call, notify, useAction, useSwarm } from './api.js'
import { BrowserLink } from './browser-link.js'
import { RESTART, install, installState, onInstalled, useCliInstall } from './health.js'
import { InstallProgress } from './install-progress.js'
import { isReady } from './lib.js'
import { useLoginLinkPoll } from './private-connect.js'
import { Problem, Spinner } from './ui.js'

/** `ready` means the CLI on this computer can be used, not that anyone is signed in. */
type NativeStatus = { platform: string; ready: boolean; canInstall: boolean; sizeMB?: number; error?: string }

/**
 * A worker that signs in as its own standard Windows user. It runs Google
 * Antigravity directly as that user — never a VM, Docker, WSL or terminal.
 * The CLI must be present first, then a one-time consent creates the user, and
 * sign-in reuses the private worker's browser-only flow.
 */
export function WindowsConnect({
  profile,
  demo,
  onLocal,
}: {
  profile: Profile
  demo: boolean
  onLocal?: () => void
}) {
  const { id } = profile
  const { state } = useSwarm()
  const provisioned = !!profile.windowsUser
  const signedIn = isReady(profile)
  // A remembered sign-in can expire. Keep both recovery and sign-out
  // available when a check fails without treating the account as ready.
  const canSignOut = signedIn || !!profile.remembered
  const [status, setStatus] = useState<NativeStatus>()
  const [installed, setInstalled] = useState(false)
  const [polling, setPolling] = useState(false)
  const [url, setUrl] = useState('')
  const [offered, setOffered] = useState(false)
  const [restoring, setRestoring] = useState(false)
  const [linkError, setLinkError] = useState('')
  const [leaving, setLeaving] = useState(false)
  const [removing, setRemoving] = useState(false)
  const attempt = useRef(0)
  const alive = useRef(true)
  // Separate, so a slow CLI check never blocks signing in or managing the user.
  const { busy: preparing, error: setupError, run: prepare } = useAction()
  const { busy, error, run } = useAction()

  // Let prepare show an error and retry if the CLI check fails.
  const inspect = useCallback(async () => {
    const next = await call<NativeStatus>('native-status', { id })
    setStatus(next)
    return next.ready
  }, [id])
  const begin = useCallback(() => prepare('install', install), [prepare])

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  // Preflight: a compatible CLI doesn't imply sign-in, so this only checks readiness.
  useEffect(() => {
    if (demo) return
    void (installState().running ? begin() : prepare('status', inspect))
    return onInstalled(() => setInstalled(true))
  }, [demo, begin, prepare, inspect])
  // The CLI is new, so look again once it lands. Nothing installs on its own.
  useEffect(() => {
    if (!installed || preparing || busy || polling) return
    void prepare('install', async () => {
      setInstalled(false)
      await inspect()
    })
  }, [installed, preparing, busy, polling, prepare, inspect])
  const progress = useCliInstall(() => {
    if (!demo) void prepare('status', inspect)
  }, !!preparing)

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

  // Pick up a sign-in that was already waiting, unless a newer one starts first.
  useEffect(() => {
    if (demo || !provisioned) return
    let stopped = false
    const seen = attempt.current
    call<{ waiting: boolean; restoring?: boolean }>('login-link', { id })
      .then((link) => {
        if (stopped || attempt.current !== seen || !link.waiting) return
        setRestoring(!!link.restoring)
        setPolling(true)
      })
      .catch(() => undefined)
    return () => {
      stopped = true
    }
  }, [id, demo, provisioned])
  // Windows verifies the catalog server-side. An unchecked completion is a
  // cancellation (possibly in another tab), so don't start another CLI command.
  useLoginLinkPoll(id, polling, { setPolling, setUrl, setOffered, setRestoring, setLinkError })

  // The one explicit step that creates the Windows user. Pressed once; never automatic.
  const createUser = () =>
    void run('setup', async () => {
      const result = await call<{ user: string }>('windows-setup', { id, confirmed: true })
      if (!alive.current) notify('Windows user ' + result.user + ' is ready. Open the worker to sign in.')
    })
  const login = () =>
    void run('login', async () => {
      reset()
      try {
        // The last poll can fail even when the CLI is still waiting. Rejoin
        // that specific worker's attempt instead of starting another one.
        const pending = await call<{ waiting: boolean; restoring?: boolean }>('login-link', { id })
        if (!alive.current) return
        if (pending.waiting) setRestoring(!!pending.restoring)
        else await call('login', { id })
        setPolling(true)
      } catch (cause) {
        // The CLI may have changed since the last look.
        void prepare('status', inspect)
        throw cause
      }
    })
  const cancel = () =>
    void run('cancel', async () => {
      // Stop first, so a cancelled sign-in is never read as a finished one.
      setPolling(false)
      setUrl('')
      try {
        await call('cancel-login', { id })
        reset()
      } catch (cause) {
        setPolling(true)
        throw cause
      }
    })
  const signOut = () =>
    void run('stop', async () => {
      await call('stop', { id })
      reset()
    })
  const removeUser = () =>
    void run('remove', async () => {
      await call('windows-remove', { id, confirmed: true })
      setRemoving(false)
    })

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

  const signInProblem = error || (!signedIn && linkError)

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
          {url && <BrowserLink key={url} url={url} automatic />}
          <button type="button" className="button" disabled={!!busy} onClick={cancel}>
            {busy === 'cancel' && <Spinner />}
            Cancel sign-in
          </button>
        </div>
      </div>
    )

  // A CLI that already works keeps its controls while another copy installs.
  if (!signedIn && progress && !status?.ready)
    return (
      <div className="connect" data-testid="windows-cli">
        <InstallProgress progress={progress} name="Antigravity CLI" />
      </div>
    )

  // The CLI must be present before anything else. A signed-in worker is left alone.
  const installing = preparing === 'install' || installed
  const missing = status?.ready === false ? status : undefined
  const restart = !!missing && !installing && installState().restart
  if (!signedIn && (installing || restart || missing))
    return (
      <div className="connect">
        <div className="browser-link" data-testid="windows-cli">
          {restart ? (
            <p role="status">
              {state?.desktop ? 'Installed. Quit AgySwarm from System check, then open it again.' : RESTART}
            </p>
          ) : (
            <>
              <p>
                <b className="setup-title">This worker needs Google’s Antigravity CLI</b>
              </p>
              {!installing && missing?.error && <p className="quiet">{missing.error}</p>}
              <Problem>{setupError}</Problem>
            </>
          )}
          <div className="actions">
            {!restart && (missing?.canInstall || installing) && (
              <button
                type="button"
                className="button primary"
                data-testid="native-install"
                disabled={!!preparing || installing}
                onClick={() => void begin()}
              >
                {installing ? <Spinner /> : <Download size={16} aria-hidden="true" />}
                {installing ? 'Installing' : 'Install Antigravity CLI'}
              </button>
            )}
            {!installing && (
              <button
                type="button"
                className="button"
                data-testid="native-retry"
                disabled={!!preparing}
                onClick={() => void prepare('status', inspect)}
              >
                {preparing === 'status' ? <Spinner /> : <RefreshCw size={16} aria-hidden="true" />}
                Retry
              </button>
            )}
          </div>
          {!restart && (
            <p className="quiet">
              {status?.sizeMB
                ? `About ${Math.ceil(status.sizeMB)} MB from Google.`
                : 'Downloads from Google.'}{' '}
              No VM.
            </p>
          )}
          <p className="sr" role="status">
            {installing ? 'Installing Antigravity CLI' : ''}
          </p>
        </div>
      </div>
    )

  // A signed-in worker stays usable while its CLI is being checked.
  if (!status && !signedIn)
    return (
      <div className="connect">
        <Problem>{setupError}</Problem>
        {setupError && !preparing ? (
          <div className="actions">
            <button type="button" className="button primary" onClick={() => void prepare('status', inspect)}>
              <RefreshCw size={16} aria-hidden="true" />
              Retry
            </button>
          </div>
        ) : (
          <p className="link-wait" role="status">
            <Spinner />
            Checking this worker’s setup
          </p>
        )}
      </div>
    )

  // No Windows user yet: one upfront, explicit consent before anything is created.
  if (!provisioned)
    return (
      <div className="connect">
        <div className="browser-link" data-testid="windows-consent">
          <p>
            <b className="setup-title">Create a Windows user for {profile.name}</b>
          </p>
          <Problem>{error || setupError}</Problem>
          <ul className="setup-plan">
            <li>AgySwarm names a standard local user automatically. It stays until removed.</li>
            <li>Windows asks for administrator approval (UAC).</li>
            <li>AgySwarm rechecks this Google sign-in when it opens.</li>
          </ul>
          <p className="warn">
            Code runs with that Windows user’s permissions. This isn’t a security sandbox.
          </p>
          <div className="actions">
            <button
              type="button"
              className="button primary"
              data-testid="windows-create"
              disabled={!!busy}
              onClick={createUser}
            >
              {busy === 'setup' ? <Spinner /> : <UserRoundPlus size={16} aria-hidden="true" />}
              Create Windows user
            </button>
            {onLocal && (
              <button type="button" className="text-button" disabled={!!busy} onClick={onLocal}>
                Use this computer instead
              </button>
            )}
          </div>
        </div>
      </div>
    )

  if (canSignOut && leaving)
    return (
      <div className="connect">
        <div className="confirm" role="group" aria-label={'Sign out ' + profile.name}>
          <p>
            Sign <b>{profile.name}</b> out of Google? Windows user <b>{profile.windowsUser}</b> stays.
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
            <button type="button" className="button primary" disabled={!!busy} onClick={signOut}>
              {busy === 'stop' ? <Spinner /> : <Power size={16} aria-hidden="true" />}
              Sign out
            </button>
          </div>
        </div>
      </div>
    )

  if (removing)
    return (
      <div className="connect">
        <div className="confirm" role="group" aria-label={'Remove Windows user for ' + profile.name}>
          <p>
            Remove Windows user <b>{profile.windowsUser}</b> for <b>{profile.name}</b>?
            {canSignOut && ' Sign out first.'} An administrator approves removal (UAC). Only this user is
            removed. Windows profile files stay on disk. Removal ends app access but doesn’t revoke Google
            tokens.
          </p>
          <Problem>{error}</Problem>
          <div className="actions">
            <button
              type="button"
              className="button"
              autoFocus
              disabled={!!busy}
              onClick={() => setRemoving(false)}
            >
              Keep user
            </button>
            <button
              type="button"
              className="button primary"
              data-testid="windows-remove-confirm"
              disabled={!!busy}
              onClick={removeUser}
            >
              {busy === 'remove' ? <Spinner /> : <Trash2 size={16} aria-hidden="true" />}
              Remove Windows user
            </button>
          </div>
        </div>
      </div>
    )

  return (
    <div className="connect">
      <div className="actions">
        {!signedIn && (
          <button
            type="button"
            className="button primary"
            data-testid="windows-signin"
            disabled={!!busy}
            onClick={login}
          >
            {busy === 'login' ? <Spinner /> : <LogIn size={16} aria-hidden="true" />}
            Sign in with Google
          </button>
        )}
        {(canSignOut || profile.error || linkError || busy === 'refresh') && (
          <button type="button" className="button" disabled={!!busy} onClick={() => void refresh()}>
            {busy === 'refresh' ? <Spinner /> : <RefreshCw size={16} aria-hidden="true" />}
            {signedIn ? 'Refresh' : 'Check sign-in'}
          </button>
        )}
        {canSignOut && (
          <button type="button" className="button" disabled={!!busy} onClick={() => setLeaving(true)}>
            <Power size={16} aria-hidden="true" />
            Sign out
          </button>
        )}
      </div>
      <p className="sr" role="status">
        {busy === 'refresh' ? 'Checking sign-in' : ''}
      </p>
      <Problem>{signInProblem || (busy ? '' : profile.error) || setupError}</Problem>
      <p className="quiet">
        Windows user <b>{profile.windowsUser}</b>.{' '}
        {signedIn ? 'Windows remembers your Google sign-in.' : 'Use this worker’s Google account.'}
      </p>
      <button
        type="button"
        className="text-button"
        data-testid="windows-remove"
        disabled={!!busy}
        onClick={() => setRemoving(true)}
      >
        <Trash2 size={15} aria-hidden="true" />
        Remove Windows user
      </button>
    </div>
  )
}
