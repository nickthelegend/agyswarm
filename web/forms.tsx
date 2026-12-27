import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import {
  Box,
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
import { call, useAction } from './api.js'
import { BrowserLink, LINK_LIMIT, LINK_POLL, isGoogleLink } from './browser-link.js'
import { DockerReady } from './docker-ready.js'
import { isReady, isSeparate } from './lib.js'
import { PrivateConnect } from './private-connect.js'
import { CopyLine, ModelField, Problem, Spinner } from './ui.js'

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

type Separate = Exclude<Profile['runner'], 'native'>

/** The separate worker each Windows installer is built around. */
const leads: Record<Edition, Separate> = { standalone: 'standalone', wsl: 'private', docker: 'docker' }

const windowsChoices = [
  {
    runner: 'standalone',
    icon: Server,
    name: 'Standalone',
    about: 'Separate account. No VM app to install.',
  },
  { runner: 'private', icon: SquareTerminal, name: 'WSL', about: 'Separate account. Needs WSL with Ubuntu.' },
  { runner: 'docker', icon: Box, name: 'Docker', about: 'Separate account. Needs Docker Desktop.' },
] as const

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
  // Undefined outside the Windows installers, where nothing about this form changes.
  const usual = edition && leads[edition]
  const lead = usual && withoutDocker ? 'standalone' : usual
  const nativeFirst = !profiles.length && (!usual || usual === 'standalone')
  const [name, setName] = useState(profile?.name ?? '')
  const [plan, setPlan] = useState(profile?.plan ?? '')
  const [model, setModel] = useState(profile?.model ?? '')
  const [runner, setRunner] = useState<Profile['runner']>(
    profile?.runner ?? (!hasNative && (local || nativeFirst) ? 'native' : (lead ?? 'private')),
  )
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
    if (!profile && !demo && runner === 'native')
      await call('refresh', { id: saved.id }).catch(() => undefined)
  }

  const windowsChoice = (choice: (typeof windowsChoices)[number], focus = false) => (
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
              <small>{hasNative ? 'Already added' : 'Uses your current sign-in'}</small>
            </span>
          </label>
          {lead ? (
            windowsChoices.filter((choice) => choice.runner === lead).map((choice) => windowsChoice(choice))
          ) : (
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
          )}
          {lead && advanced ? (
            windowsChoices
              .filter((choice) => choice.runner !== lead)
              .map((choice, index) => windowsChoice(choice, index === 0))
          ) : lead ? (
            <button type="button" className="text-button choice-more" onClick={() => setAdvanced(true)}>
              Show other options
            </button>
          ) : advanced ? (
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
          {runner === 'private' && !lead && (
            <p className="quiet choice-wide">
              Accounts stay apart, but this isn’t a security sandbox. You’ll sign in again after AgySwarm
              quits.
            </p>
          )}
          {lead && (runner === 'private' || runner === 'standalone') && (
            <p className="quiet choice-wide">
              {runner === 'standalone' &&
                'Runs in a Linux VM that AgySwarm manages. You’ll review the download before it starts. '}
              Use one Google account you trust. You can stay signed in after AgySwarm quits. This isn’t a
              security sandbox.
            </p>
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
type LoginLink = { checked?: boolean; waiting: boolean; url?: string; error?: string; mode?: LoginMode }

type ConnectProps = { profile: Profile; demo: boolean; onLocal?: () => void }

/** The official CLI owns sign-in. A worker's runner never changes, so neither does its flow. */
export function Connect(props: ConnectProps) {
  return isSeparate(props.profile) ? <PrivateConnect {...props} /> : <CliConnect {...props} />
}

/** Native and Docker sign-in. This starts it, waits, then checks the result. */
function CliConnect({ profile, demo, onLocal }: ConnectProps) {
  const [dockerReady, setDockerReady] = useState(false)
  const [mode, setMode] = useState<LoginMode>()
  const [polling, setPolling] = useState(false)
  const [finished, setFinished] = useState(false)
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

  const reset = useCallback(() => {
    attempt.current++
    setPolling(false)
    setFinished(false)
    setFailed(undefined)
    setUrl('')
    setLinkError('')
    setMode(undefined)
  }, [])
  const check = useCallback(
    () =>
      run('refresh', async () => {
        const checked = await call<Profile>('refresh', { id }).catch((cause) => {
          setDockerReady(false)
          throw cause
        })
        if (isReady(checked)) {
          reset()
          setTried(false)
        } else setLinkError(checked.error || 'Sign-in isn’t finished yet. Try again.')
      }),
    [run, id, reset],
  )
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

  // Pick up a sign-in that was already waiting, unless a newer one starts first.
  useEffect(() => {
    if (demo) return
    let stopped = false
    const seen = attempt.current
    call<LoginLink>('login-link', { id })
      .then((link) => {
        if (stopped || attempt.current !== seen || !link.waiting) return
        setTried(true)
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
      setUrl('')
      setLinkError(message)
      if (message) {
        setFailed(mode)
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
          if (!link.checked) setFinished(true)
          return
        }
        if (link.mode) setMode(link.mode)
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
  }, [polling, id, mode])

  // A check already in progress may predate the sign-in, so wait and look again.
  useEffect(() => {
    if (!finished || busy) return
    setFinished(false)
    void check()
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
        </div>
      )}

      <Problem>{error || linkError || (busy || polling ? '' : profile.error)}</Problem>

      {waiting && (
        <div className="browser-link">
          {mode === 'browser' ? (
            <>
              <p className="link-wait" role="status">
                <Spinner />
                Waiting for Google
              </p>
              <p className="quiet">Finish in your browser. No window? Cancel and use another browser.</p>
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
