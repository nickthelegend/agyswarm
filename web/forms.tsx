import { useCallback, useEffect, useId, useState } from 'react'
import type { ReactNode } from 'react'
import {
  Box,
  Check,
  Copy,
  ExternalLink,
  FolderOpen,
  Globe,
  Monitor,
  RefreshCw,
  SquareTerminal,
} from 'lucide-react'
import type { Profile, Project } from '../src/model.js'
import { call, useAction } from './api.js'
import { isReady } from './lib.js'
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

export function AccountForm(props: {
  profiles: Profile[]
  profile?: Profile
  demo: boolean
  onDone: (profile: Profile) => void
}) {
  const { profiles, profile, demo, onDone } = props
  const hasNative = profiles.some((item) => item.runner === 'native')
  const [name, setName] = useState(profile?.name ?? '')
  const [plan, setPlan] = useState(profile?.plan ?? '')
  const [model, setModel] = useState(profile?.model ?? '')
  const [runner, setRunner] = useState<Profile['runner']>(
    profile?.runner ?? (hasNative ? 'docker' : 'native'),
  )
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
          <label>
            <input
              type="radio"
              name={id + 'runner'}
              checked={runner === 'docker'}
              onChange={() => setRunner('docker')}
            />
            <Box size={18} aria-hidden="true" />
            <span>
              <b>Separate worker</b>
              <small>Another Google account, in Docker Desktop</small>
            </span>
          </label>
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

const LINK_POLL = 1500
const LINK_LIMIT = 10 * 60_000

/** The link comes from terminal output, so only a Google address becomes clickable. */
function isGoogleLink(url: string): boolean {
  try {
    const { protocol, hostname } = new URL(url)
    return protocol === 'https:' && /(^|\.)(google\.com|google)$/.test(hostname)
  } catch {
    return false
  }
}

/** The one-time sign-in link lives in this component's memory and nowhere else. */
function BrowserLink({ url }: { url: string }) {
  const [copy, setCopy] = useState<'done' | 'failed'>()
  return (
    <>
      <div className="actions">
        <button
          type="button"
          className="button primary"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(url)
              setCopy('done')
            } catch {
              setCopy('failed')
            }
          }}
        >
          {copy === 'done' ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
          {copy === 'done' ? 'Link copied' : 'Copy Google link'}
        </button>
        <a className="button" href={url} target="_blank" rel="noopener noreferrer">
          <ExternalLink size={16} aria-hidden="true" />
          Open Google sign-in
        </a>
      </div>
      <p className="sr" role="status">
        {copy === 'done' ? 'Link copied' : ''}
      </p>
      {copy === 'failed' && (
        <Problem>Copying is blocked. Right-click Open Google sign-in to copy its link.</Problem>
      )}
      <ol className="link-steps">
        <li>Open the link in your own browser. Never share it.</li>
        <li>Paste Google’s code only into the official CLI terminal.</li>
      </ol>
    </>
  )
}

/** Sign-in happens in the CLI's own terminal. This only opens it and checks the result. */
export function Connect({ profile, demo }: { profile: Profile; demo: boolean }) {
  const [stage, setStage] = useState<'waiting' | 'browser' | 'manual'>()
  const [polling, setPolling] = useState(false)
  const [url, setUrl] = useState('')
  const [linkError, setLinkError] = useState('')
  const { busy, error, run } = useAction()
  const { id } = profile
  const ready = isReady(profile)
  const opened = stage !== undefined
  const windows = /windows/i.test(navigator.userAgent)

  const reset = () => {
    setPolling(false)
    setUrl('')
    setLinkError('')
    setStage(undefined)
  }
  const check = useCallback(
    () =>
      run('refresh', async () => {
        const checked = await call<Profile>('refresh', { id })
        if (!isReady(checked)) return
        setPolling(false)
        setUrl('')
        setLinkError('')
        setStage(undefined)
      }),
    [run, id],
  )
  const login = (manual: boolean) =>
    void run(manual ? 'browser' : 'login', async () => {
      reset()
      try {
        await call('login', manual ? { id, manual: true } : { id })
        setStage(manual ? 'browser' : 'waiting')
        setPolling(manual)
      } catch (cause) {
        setStage('manual')
        throw cause
      }
    })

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
    }
    // Each request waits for the last, so a slow server is never flooded.
    const poll = async () => {
      try {
        const link = await call<{ url?: string; error?: string; waiting: boolean }>('login-link', { id })
        if (stopped) return
        failures = 0
        if (link.error) return stop(link.error)
        if (!link.waiting) {
          stop()
          void check()
          return
        }
        if (link.url && !isGoogleLink(link.url)) return stop('That wasn’t a Google link. Check the terminal.')
        setUrl(link.url ?? '')
      } catch (cause) {
        if (stopped) return
        if (++failures >= 3)
          return stop(cause instanceof Error ? cause.message : 'Couldn’t read the sign-in link.')
      }
      if (Date.now() >= deadline) return stop('Sign-in took too long. Close the terminal and try again.')
      timer = setTimeout(() => void poll(), LINK_POLL)
    }
    void poll()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [polling, id, check])

  if (demo)
    return (
      <div className="connect">
        <div className="actions">
          <button type="button" className="button" disabled>
            <SquareTerminal size={16} aria-hidden="true" />
            Sign in
          </button>
          <button type="button" className="button" disabled>
            <Globe size={16} aria-hidden="true" />
            Use another browser
          </button>
        </div>
        <p className="quiet">Sign-in is off in the demo.</p>
      </div>
    )

  const commands = (
    <>
      <CopyLine text={'agyswarm login ' + id} label="sign-in command" />
      <p>With the portable download, run this in its folder:</p>
      <CopyLine
        text={(windows ? '.\\Launch.cmd' : './Launch.command') + ' login ' + id}
        label="portable sign-in command"
      />
    </>
  )

  return (
    <div className="connect">
      <div className="actions">
        <button
          type="button"
          className={'button' + (ready || opened ? '' : ' primary')}
          disabled={!!busy || polling}
          onClick={() => login(false)}
        >
          {busy === 'login' ? <Spinner /> : <SquareTerminal size={16} aria-hidden="true" />}
          {ready ? 'Sign in again' : 'Sign in'}
        </button>
        <button type="button" className="button" disabled={!!busy || polling} onClick={() => login(true)}>
          {busy === 'browser' ? <Spinner /> : <Globe size={16} aria-hidden="true" />}
          Use another browser
        </button>
        <button
          type="button"
          className={'button' + (stage === 'waiting' ? ' primary' : '')}
          disabled={!!busy}
          onClick={() => void check()}
        >
          {busy === 'refresh' ? <Spinner /> : <RefreshCw size={16} aria-hidden="true" />}
          {ready ? 'Refresh' : 'Check sign-in'}
        </button>
      </div>

      <Problem>{error || linkError || (busy || polling ? '' : profile.error)}</Problem>

      {polling && (
        <div className="browser-link">
          {url ? (
            <BrowserLink key={url} url={url} />
          ) : (
            <>
              <p className="link-wait" role="status">
                <Spinner />
                {profile.runner === 'docker'
                  ? 'Check the terminal. Unlock the keyring there first.'
                  : 'Check the terminal. The link will appear here.'}
              </p>
              {profile.runner === 'native' && (
                <p className="quiet">No link? Update the Antigravity CLI, or use Sign in.</p>
              )}
            </>
          )}
          <button type="button" className="text-button" onClick={reset}>
            Stop waiting
          </button>
        </div>
      )}
      {stage === 'browser' && linkError && profile.runner === 'native' && (
        <p className="quiet">Older CLI versions can’t create a link. Update it, or use Sign in.</p>
      )}

      {stage === 'manual' && (
        <div className="terminal-note">
          <p>Sign in from your own terminal, then check here:</p>
          {commands}
        </div>
      )}
      {stage === 'waiting' && (
        <div className="terminal-note">
          <p>Finish in the terminal, then check here.</p>
          <TerminalHelp>{commands}</TerminalHelp>
        </div>
      )}
      {!stage && profile.error && <TerminalHelp>{commands}</TerminalHelp>}
    </div>
  )
}

/** Commands stay out of the page until someone asks for them. */
function TerminalHelp({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  if (open) return <div className="terminal-note">{children}</div>
  return (
    <button type="button" className="text-button terminal-help" onClick={() => setOpen(true)}>
      Terminal didn’t open?
    </button>
  )
}
