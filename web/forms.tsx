import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import {
  Box,
  Download,
  FolderOpen,
  Globe,
  LogIn,
  Monitor,
  RefreshCw,
  Server,
  SquareTerminal,
  UserRound,
} from 'lucide-react'
import type { Edition, Profile, Project } from '../src/model.js'
import { call, useAction, useSwarm } from './api.js'
import { BrowserLink, LINK_LIMIT, LINK_POLL, isGoogleLink } from './browser-link.js'
import { DockerReady } from './docker-ready.js'
import { RESTART, install, installState, onInstalled, useCliInstall } from './health.js'
import { InstallProgress } from './install-progress.js'
import { isReady, isSeparate } from './lib.js'
import { PrivateConnect } from './private-connect.js'
import { CopyLine, ModelField, Problem, Spinner } from './ui.js'
import { WindowsConnect } from './windows-connect.js'

export function ProjectForm({ onDone }: { onDone: (project: Project) => void }) {
  const [root, setRoot] = useState('')
  const { busy, error, run } = useAction()
  const field = useId()
  const add = async (path: string) => onDone(await call<Project>('project', { root: path }))
  return (
    <form
      className="form"
      onSubmit={(event) => {
        event.preventDefault()
        if (root.trim()) void run('path', () => add(root.trim()))
      }}
    >
      <button
        type="button"
        className="button primary big"
        data-autofocus
        disabled={!!busy}
        onClick={() =>
          void run('pick', async () => {
            const picked = await call<{ root?: string }>('pick')
            if (!picked?.root) return
            setRoot(picked.root)
            await add(picked.root)
          })
        }
      >
        {busy === 'pick' ? <Spinner /> : <FolderOpen size={17} aria-hidden="true" />}
        Choose folder
      </button>
      <div className="field">
        <label htmlFor={field}>Or enter its full path</label>
        <div className="joined">
          <input
            id={field}
            className="input mono"
            value={root}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => setRoot(event.target.value)}
          />
          <button className="button" disabled={!!busy || !root.trim()}>
            {busy === 'path' ? <Spinner /> : null}
            Open
          </button>
        </div>
      </div>
      <Problem>{error}</Problem>
    </form>
  )
}

const windowsChoices = [
  {
    runner: 'standalone',
    icon: Server,
    name: 'Standalone VM',
    about: 'Separate account in a managed Ubuntu VM. About 580 MB, plus packages.',
  },
  { runner: 'private', icon: SquareTerminal, name: 'WSL', about: 'Separate account. Needs WSL with Ubuntu.' },
  { runner: 'docker', icon: Box, name: 'Docker', about: 'Separate account. Needs Docker Desktop.' },
] as const

/** Its own Google account signed in as a standard local Windows user. No VM, Docker or WSL. */
const windowsProfileChoice = {
  runner: 'windows',
  icon: UserRound,
  name: 'Windows profile',
  about: 'Separate Google account. No VM.',
} as const

/* The check that follows adding a native worker. An install waits for it, so its older answer never lands last. */
let firstCheck: Promise<unknown> = Promise.resolve()

export function AccountForm(props: {
  profiles: Profile[]
  profile?: Profile
  demo: boolean
  edition?: Edition
  /** Opened from "Use this computer", so that choice is already made. */
  local?: boolean
  /** Opened from "Add an account without Docker". */
  withoutDocker?: boolean
  onDone: (profile: Profile) => void
}) {
  const { profiles, profile, demo, edition, local, withoutDocker, onDone } = props
  const hasNative = profiles.some((item) => item.runner === 'native')
  // Keep the edition default for the first worker. Extra Windows workers get their own user.
  const leadExtra = edition === 'wsl' ? 'private' : edition === 'docker' ? 'docker' : undefined
  const first = !profiles.length && !withoutDocker
  const preferred: Profile['runner'] =
    !hasNative && local ? 'native' : first ? (leadExtra ?? 'native') : edition ? 'windows' : 'private'
  const otherWindowsChoices = windowsChoices.filter((choice) => choice.runner !== leadExtra)
  const [name, setName] = useState(profile?.name ?? '')
  const [plan, setPlan] = useState(profile?.plan ?? '')
  const [model, setModel] = useState(profile?.model ?? '')
  const [runner, setRunner] = useState<Profile['runner']>(profile?.runner ?? preferred)
  const [advanced, setAdvanced] = useState(false)
  const { busy, error, run } = useAction()
  const id = useId()

  const submit = async () => {
    const saved = await call<Profile>('profile', {
      ...(profile ? { id: profile.id } : {}),
      name: name.trim(),
      runner,
      plan: plan.trim(),
      model: model.trim(),
    })
    onDone(saved)
    // This computer may already be signed in, so look before asking.
    if (!profile && !demo && runner === 'native') {
      firstCheck = call('refresh', { id: saved.id }).catch(() => undefined)
      await firstCheck
    }
  }

  const windowsChoice = (
    choice: (typeof windowsChoices)[number] | typeof windowsProfileChoice,
    focus = false,
  ) => (
    <label key={choice.runner}>
      <input
        type="radio"
        name={id + 'runner'}
        value={choice.runner}
        checked={runner === choice.runner}
        autoFocus={focus}
        onChange={() => setRunner(choice.runner)}
      />
      <choice.icon size={18} aria-hidden="true" />
      <span>
        <b>{choice.name}</b>
        <small>{choice.about}</small>
      </span>
    </label>
  )

  return (
    <form
      className="form"
      onSubmit={(event) => {
        event.preventDefault()
        if (name.trim()) void run('save', submit)
      }}
    >
      {!profile && (
        <fieldset className="choices">
          <legend>Each worker is one account</legend>
          <label className={hasNative ? 'disabled' : ''}>
            <input
              type="radio"
              name={id + 'runner'}
              checked={runner === 'native'}
              disabled={hasNative}
              onChange={() => setRunner('native')}
            />
            <Monitor size={18} aria-hidden="true" />
            <span>
              <b>This computer</b>
              <small>
                {hasNative
                  ? 'Already added'
                  : edition
                    ? 'Runs directly in Windows. No VM.'
                    : 'Uses your current sign-in'}
              </small>
            </span>
          </label>
          {edition ? (
            <>
              {windowsChoice(windowsProfileChoice)}
              {leadExtra &&
                windowsChoices
                  .filter((choice) => choice.runner === leadExtra)
                  .map((choice) => windowsChoice(choice))}
              {advanced ? (
                otherWindowsChoices.map((choice, index) => windowsChoice(choice, index === 0))
              ) : (
                <button type="button" className="text-button choice-more" onClick={() => setAdvanced(true)}>
                  Show other options
                </button>
              )}
              {runner === 'native' && (
                <p className="quiet choice-wide">
                  One Google sign-in per Windows user. AgySwarm checks it on startup.
                </p>
              )}
              {runner === 'windows' && (
                <p className="quiet choice-wide">
                  Creates a standard Windows user with administrator approval. No Docker or WSL required.
                </p>
              )}
              {(runner === 'private' || runner === 'standalone' || runner === 'docker') && (
                <p className="quiet choice-wide">
                  {runner === 'standalone' &&
                    'Runs in a Linux VM that AgySwarm manages. You’ll review the download before it starts. '}
                  Use one Google account you trust. You can stay signed in after AgySwarm quits. This isn’t a
                  security sandbox.
                </p>
              )}
            </>
          ) : (
            <>
              <label>
                <input
                  type="radio"
                  name={id + 'runner'}
                  checked={runner === 'private'}
                  onChange={() => setRunner('private')}
                />
                <UserRound size={18} aria-hidden="true" />
                <span>
                  <b>Separate Google account</b>
                  <small>Its own sign-in, no Docker</small>
                </span>
              </label>
              {advanced ? (
                <label className="choice-wide">
                  <input
                    type="radio"
                    name={id + 'runner'}
                    checked={runner === 'docker'}
                    autoFocus
                    onChange={() => setRunner('docker')}
                  />
                  <Box size={18} aria-hidden="true" />
                  <span>
                    <b>Docker</b>
                    <small>Older option for a separate worker. Needs Docker Desktop.</small>
                  </span>
                </label>
              ) : (
                <button type="button" className="text-button choice-more" onClick={() => setAdvanced(true)}>
                  Show Docker option
                </button>
              )}
              {runner === 'private' && (
                <p className="quiet choice-wide">
                  Accounts stay apart, but this isn’t a security sandbox. You’ll sign in again after AgySwarm
                  quits.
                </p>
              )}
            </>
          )}
        </fieldset>
      )}
      <div className="field-row">
        <div className="field">
          <label htmlFor={id + 'name'}>Worker name</label>
          <input
            id={id + 'name'}
            className="input"
            value={name}
            maxLength={120}
            required
            data-autofocus
            autoComplete="off"
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor={id + 'plan'}>
            Plan label <span>optional, set by you</span>
          </label>
          <input
            id={id + 'plan'}
            className="input"
            value={plan}
            maxLength={120}
            autoComplete="off"
            onChange={(event) => setPlan(event.target.value)}
          />
        </div>
      </div>
      {profile && (
        <div className="field">
          <label htmlFor={id + 'model'}>Preferred model</label>
          <ModelField
            id={id + 'model'}
            label="Preferred model"
            models={profile.models}
            value={model}
            onChange={setModel}
          />
        </div>
      )}
      <Problem>{error}</Problem>
      <button className="button primary big" disabled={!!busy || !name.trim()}>
        {busy ? <Spinner /> : null}
        {profile ? 'Save changes' : 'Add worker account'}
      </button>
    </form>
  )
}

/** Where the person finishes signing in: this browser, a terminal, or a copied link. */
type LoginMode = 'browser' | 'terminal' | 'manual'
/** `restoring` means a saved sign-in is being checked, so there is nothing to finish in a browser. */
type LoginLink = {
  checked?: boolean
  waiting: boolean
  restoring?: boolean
  url?: string
  error?: string
  mode?: LoginMode
}
/** `ready` means the CLI on this computer can be used, not that anyone is signed in. */
type NativeStatus = { platform: string; ready: boolean; canInstall: boolean; sizeMB?: number; error?: string }

type ConnectProps = { profile: Profile; demo: boolean; onLocal?: () => void }

/** The official CLI owns sign-in. A worker's runner never changes, so neither does its flow. */
export function Connect(props: ConnectProps) {
  if (props.profile.runner === 'windows') return <WindowsConnect {...props} />
  return isSeparate(props.profile) ? <PrivateConnect {...props} /> : <CliConnect {...props} />
}

/** Native and Docker sign-in. This starts it, waits, then checks the result. */
function CliConnect({ profile, demo, onLocal }: ConnectProps) {
  const [dockerReady, setDockerReady] = useState(false)
  const [mode, setMode] = useState<LoginMode>()
  const [polling, setPolling] = useState(false)
  const [restoring, setRestoring] = useState(false)
  // 'quiet' follows an automatic step, so "not signed in yet" isn't reported as a failure.
  const [finished, setFinished] = useState<false | 'login' | 'quiet'>(false)
  const [failed, setFailed] = useState<LoginMode>()
  const [tried, setTried] = useState(false)
  const [url, setUrl] = useState('')
  const [linkError, setLinkError] = useState('')
  const attempt = useRef(0)
  const { busy, error, run } = useAction()
  const { id } = profile
  const ready = isReady(profile)
  const native = profile.runner === 'native'
  const windows = /windows/i.test(navigator.userAgent)
  const { state } = useSwarm()
  const needsCli = native && !demo && !ready && (windows || !!state?.edition)
  const [status, setStatus] = useState<NativeStatus>()
  const [installed, setInstalled] = useState(false)
  // Separate, so a slow setup check never blocks signing in.
  const { busy: preparing, error: setupError, run: prepare } = useAction()

  const reset = useCallback(() => {
    attempt.current++
    setPolling(false)
    setRestoring(false)
    setFinished(false)
    setFailed(undefined)
    setUrl('')
    setLinkError('')
    setMode(undefined)
  }, [])
  const check = useCallback(
    (quiet = false) =>
      run('refresh', async () => {
        const checked = await call<Profile>('refresh', { id }).catch((cause) => {
          setDockerReady(false)
          throw cause
        })
        if (isReady(checked)) {
          reset()
          setTried(false)
        } else setLinkError(checked.error || (quiet ? '' : 'Sign-in isn’t finished yet. Try again.'))
      }),
    [run, id, reset],
  )
  // Without an answer the usual controls stay, so a failed look never blocks signing in.
  const inspect = useCallback(async () => {
    const next = await call<NativeStatus>('native-status', { id }).catch(() => undefined)
    setStatus(next ?? undefined)
    return next?.ready
  }, [id])
  const begin = useCallback(() => prepare('install', install), [prepare])
  const retry = () =>
    void prepare('status', async () => {
      // A sign-in already under way keeps its own result.
      if (!(await inspect()) || polling) return
      reset()
      setFinished('quiet')
    })
  const progress = useCliInstall(() => {
    if (needsCli) retry()
  }, !!preparing)
  const login = (next: LoginMode) =>
    void run(next, async () => {
      reset()
      setTried(true)
      try {
        const body =
          next === 'manual' ? { id, manual: true } : next === 'terminal' ? { id, terminal: true } : { id }
        const started = await call<{ mode?: LoginMode } | null>('login', body)
        setMode(started?.mode ?? next)
        setPolling(true)
      } catch (cause) {
        setFailed(next)
        // Docker may have stopped since the last look, so check it again.
        setDockerReady(false)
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

  useEffect(() => {
    if (!needsCli) return
    void (installState().running ? begin() : prepare('status', inspect))
    return onInstalled(() => setInstalled(true))
  }, [needsCli, begin, prepare, inspect])

  // The CLI is new, so look again and pick up a sign-in Windows already has.
  useEffect(() => {
    if (!installed || preparing || busy || polling) return
    void prepare('install', async () => {
      setInstalled(false)
      await firstCheck
      if ((await inspect()) === false) return
      reset()
      setFinished('quiet')
    })
  }, [installed, preparing, busy, polling, prepare, inspect, reset])

  // Pick up a sign-in that was already waiting, unless a newer one starts first.
  useEffect(() => {
    if (demo) return
    let stopped = false
    const seen = attempt.current
    call<LoginLink>('login-link', { id })
      .then((link) => {
        if (stopped || attempt.current !== seen || !link.waiting) return
        setTried(!link.restoring)
        setRestoring(!!link.restoring)
        setMode(link.mode ?? 'manual')
        setPolling(true)
      })
      .catch(() => undefined)
    return () => {
      stopped = true
    }
  }, [id, demo])

  useEffect(() => {
    if (!polling) return
    let stopped = false
    let failures = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const deadline = Date.now() + LINK_LIMIT
    const stop = (message = '') => {
      stopped = true
      setPolling(false)
      setRestoring(false)
      setUrl('')
      setLinkError(message)
      if (message) {
        // Nobody pressed a sign-in button for an automatic check, so skip the advice about it.
        if (!restoring) setFailed(mode)
        setDockerReady(false)
      }
    }
    // Each request waits for the last, so a slow server is never flooded.
    const poll = async () => {
      try {
        const link = await call<LoginLink>('login-link', { id })
        if (stopped) return
        failures = 0
        if (link.error) return stop(link.error)
        if (!link.waiting) {
          stop()
          if (!link.checked) setFinished(restoring ? 'quiet' : 'login')
          return
        }
        if (link.mode) setMode(link.mode)
        // A change restarts this wait, so someone who now has to sign in gets the full time.
        setRestoring(!!link.restoring)
        if ((link.mode ?? mode) === 'manual') {
          if (link.url && !isGoogleLink(link.url))
            return stop('That wasn’t a Google link. Check the terminal.')
          setUrl(link.url ?? '')
        }
      } catch (cause) {
        if (stopped) return
        if (++failures >= 3)
          return stop(cause instanceof Error ? cause.message : 'Couldn’t check on sign-in. Try again.')
      }
      if (Date.now() >= deadline)
        return stop(
          mode === 'browser'
            ? 'Sign-in took too long. Try again.'
            : 'Sign-in took too long. Close the terminal and try again.',
        )
      timer = setTimeout(() => void poll(), LINK_POLL)
    }
    void poll()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [polling, id, mode, restoring])

  // A check already in progress may predate the sign-in, so wait and look again.
  useEffect(() => {
    if (!finished || busy) return
    setFinished(false)
    void check(finished === 'quiet')
  }, [finished, busy, check])

  if (demo)
    return (
      <div className="connect">
        <div className="actions">
          <button type="button" className="button" disabled>
            <LogIn size={16} aria-hidden="true" />
            Sign in with Google
          </button>
          <button type="button" className="button" disabled>
            <Globe size={16} aria-hidden="true" />
            {native ? 'Use another browser' : 'Get Google sign-in link'}
          </button>
        </div>
        <p className="quiet">Sign-in is off in the demo.</p>
      </div>
    )

  const waiting = polling || busy === 'cancel'
  // A sign-in already under way keeps its own screen and polling.
  if (profile.runner === 'docker' && !dockerReady && !waiting)
    return (
      <div className="connect">
        <DockerReady onReady={() => setDockerReady(true)} onLocal={onLocal} />
      </div>
    )

  const commands = (
    <>
      <CopyLine text={'agyswarm login ' + id} label="sign-in command" />
      <p>With the portable download, run this in its folder.</p>
      <CopyLine
        text={(windows ? '.\\Launch.cmd' : './Launch.command') + ' login ' + id}
        label="portable sign-in command"
      />
    </>
  )

  // A CLI that already works keeps its sign-in controls while another copy installs.
  if (needsCli && !waiting && progress && !status?.ready)
    return (
      <div className="connect" data-testid="native-setup">
        <InstallProgress progress={progress} name="Antigravity CLI" />
      </div>
    )

  const installing = preparing === 'install' || installed
  const missing = needsCli && status?.ready === false ? status : undefined
  const restart = !!missing && !installing && installState().restart
  if (needsCli && !waiting && (installing || restart || missing?.canInstall))
    return (
      <div className="connect">
        <div className="browser-link" data-testid="native-setup">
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
            {!restart && (
              <button
                type="button"
                className="button primary"
                data-testid="native-install"
                aria-describedby={id + '-size'}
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
                onClick={retry}
              >
                {preparing === 'status' ? <Spinner /> : <RefreshCw size={16} aria-hidden="true" />}
                Retry
              </button>
            )}
          </div>
          {!restart && (
            <p className="quiet" id={id + '-size'}>
              {status?.sizeMB
                ? `About ${Math.ceil(status.sizeMB)} MB from Google.`
                : 'Downloads from Google.'}{' '}
              No VM.
            </p>
          )}
          <p className="sr" role="status">
            {installing ? 'Installing Antigravity CLI' : ''}
          </p>
          {!restart && !installing && (
            <TerminalHelp label="Use the terminal">
              <CopyLine text="agyswarm install-cli" label="install command" />
              <p>With the portable download, run this in its folder:</p>
              <CopyLine text={'.\\Launch.cmd install-cli'} label="portable install command" />
              <p>Then restart AgySwarm.</p>
            </TerminalHelp>
          )}
        </div>
      </div>
    )
  const cliProblem = missing && (missing.error || 'Antigravity CLI isn’t ready. Open System check for help.')

  return (
    <div className="connect">
      {!native && !ready && !polling && (
        <p className="connect-guide">
          A terminal will open. Unlock this worker’s keyring there. Your Google sign-in link will appear here.
        </p>
      )}
      {!(waiting && mode === 'browser') && (
        <div className="actions">
          {native && (
            <button
              type="button"
              className={'button' + (ready || waiting ? '' : ' primary')}
              disabled={!!busy || polling}
              onClick={() => login('browser')}
            >
              {busy === 'browser' ? <Spinner /> : <LogIn size={16} aria-hidden="true" />}
              {ready ? 'Sign in again' : 'Sign in with Google'}
            </button>
          )}
          <button
            type="button"
            className={'button' + (native || ready || waiting ? '' : ' primary')}
            disabled={!!busy || polling}
            onClick={() => login('manual')}
          >
            {busy === 'manual' ? <Spinner /> : <Globe size={16} aria-hidden="true" />}
            {native ? 'Use another browser' : 'Get Google sign-in link'}
          </button>
          <button
            type="button"
            className={'button' + (waiting && mode === 'terminal' ? ' primary' : '')}
            disabled={!!busy || (polling && mode === 'browser')}
            onClick={() => void check()}
          >
            {busy === 'refresh' ? <Spinner /> : <RefreshCw size={16} aria-hidden="true" />}
            {ready ? 'Refresh' : 'Check sign-in'}
          </button>
          {missing && !waiting && (
            <button
              type="button"
              className="button"
              data-testid="native-retry"
              disabled={!!busy || !!preparing}
              onClick={retry}
            >
              {preparing === 'status' ? <Spinner /> : <RefreshCw size={16} aria-hidden="true" />}
              Retry
            </button>
          )}
        </div>
      )}

      <Problem>
        {error || linkError || (busy || polling || finished ? '' : cliProblem || profile.error)}
      </Problem>

      {waiting && (
        <div className="browser-link">
          {mode === 'browser' ? (
            <>
              <p className="link-wait" role="status">
                <Spinner />
                {native && restoring ? 'Checking saved sign-in' : 'Waiting for Google'}
              </p>
              {!(native && restoring) && (
                <p className="quiet">Finish in your browser. No window? Cancel and use another browser.</p>
              )}
            </>
          ) : mode === 'terminal' ? (
            <p className="link-wait" role="status">
              <Spinner />
              Finish sign-in in the terminal
            </p>
          ) : url ? (
            <BrowserLink key={url} url={url} />
          ) : (
            <>
              <p className="link-wait" role="status">
                <Spinner />
                {native
                  ? 'Check the terminal. The link will appear here.'
                  : 'Check the terminal. Unlock the keyring there first.'}
              </p>
              {native && (
                <p className="quiet">No link? Update the Antigravity CLI, or use Sign in with Google.</p>
              )}
            </>
          )}
          {mode === 'browser' ? (
            <button type="button" className="button" disabled={!!busy} onClick={cancel}>
              {busy === 'cancel' && <Spinner />}
              Cancel sign-in
            </button>
          ) : (
            <>
              {!url && <TerminalHelp label="Terminal didn’t open?">{commands}</TerminalHelp>}
              <button type="button" className="text-button" onClick={reset}>
                Stop waiting
              </button>
            </>
          )}
        </div>
      )}

      {!waiting && native && failed === 'browser' && (
        <p className="quiet">
          An older Antigravity CLI may not support this. Open System check to see your version.
        </p>
      )}
      {!waiting && native && failed === 'manual' && (
        <p className="quiet">
          Older CLI versions can’t create a link. Open System check, or use Sign in with Google.
        </p>
      )}
      {!waiting && native && (tried || profile.error) && (
        <button
          type="button"
          className="text-button terminal-help"
          disabled={!!busy}
          onClick={() => login('terminal')}
        >
          {busy === 'terminal' ? <Spinner /> : <SquareTerminal size={16} aria-hidden="true" />}
          Sign in via terminal
        </button>
      )}
      {!waiting &&
        (failed && error ? (
          <div className="terminal-note">
            <p>You can also sign in from your own terminal, then check here.</p>
            {commands}
          </div>
        ) : (
          (failed || profile.error) && <TerminalHelp label="Show sign-in command">{commands}</TerminalHelp>
        ))}
    </div>
  )
}

/** Commands stay out of the page until someone asks for them. */
function TerminalHelp({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  if (open) return <div className="terminal-note">{children}</div>
  return (
    <button type="button" className="text-button terminal-help" onClick={() => setOpen(true)}>
      {label}
    </button>
  )
}
