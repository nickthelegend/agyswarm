import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, CircleAlert, CircleDashed, Download, MonitorCheck, Power, RefreshCw } from 'lucide-react'
import type { Edition, Profile } from '../src/model.js'
import { version } from '../src/cli-version.js'
import { call, notify, useAction, useSwarm } from './api.js'
import { InstallProgress } from './install-progress.js'
import type { CliInstall } from './install-progress.js'
import { editionLabel, isSeparate } from './lib.js'
import { CopyLine, Dialog, Problem, Spinner } from './ui.js'
import { WindowsVerify } from './windows-verify.js'
import './health.css'

type Tool = {
  id: 'git' | 'agy' | 'docker'
  name: string
  ok: boolean
  detail: string
  hint?: string
  terminalOnly?: boolean
}
type Report = { checks: Tool[]; demo: boolean; installSupported: boolean }
type Installed = { installed: true; restart: boolean }

/* An install outlives the dialog, so closing and reopening it never starts a second one. */
let installing: Promise<Installed> | undefined
let restartPending = false
const watchers = new Set<() => void>()

/** Read by the sign-in panel, which can open while an install runs or awaits a restart. */
export const installState = () => ({ running: !!installing, restart: restartPending })
/** Calls back after any successful install, wherever it was started. */
export function onInstalled(watcher: () => void) {
  watchers.add(watcher)
  return () => {
    watchers.delete(watcher)
  }
}

export function install(): Promise<Installed> {
  installing ??= call<Installed>('install-cli', { confirmed: true })
    .then((result) => {
      restartPending = result.restart
      for (const watcher of watchers) watcher()
      return result
    })
    .finally(() => {
      installing = undefined
    })
  return installing
}

/**
 * The running install, whichever tab started it. `onEnd` runs when one this page isn't waiting
 * on stops, since its result went elsewhere. It should only look again, never install.
 */
export function useCliInstall(onEnd: () => void, checking = false): CliInstall | undefined {
  const progress = useSwarm().state?.cliInstall
  const active = !!progress
  const seen = useRef(false)
  useEffect(() => {
    // A probe started during a download can still return "missing" after
    // installation. useAction drops overlapping calls. Keep this check pending
    // until that earlier probe finishes and can no longer replace our answer.
    if (active) {
      seen.current = !installing
    } else if (seen.current && !checking) {
      seen.current = false
      if (!installing) onEnd()
    }
  }, [active, checking, onEnd])
  return progress
}

export const RESTART = 'Installed. Close AgySwarm in your terminal, then open it again.'
const RESTART_DESKTOP = 'Installed. Quit AgySwarm below, then open it again.'

const fallback: Record<Tool['id'], string> = {
  git: 'Install Git, then restart AgySwarm.',
  agy: 'Install the Antigravity CLI, then restart AgySwarm.',
  docker: 'Install or open Docker Desktop, then check again.',
}

/** What the tool is for, and whether this setup can do without it. */
function need(tool: Tool, profiles: Profile[], edition?: Edition): { required: boolean; why: string } {
  if (tool.id === 'git') return { required: true, why: 'Every project needs Git on this computer.' }
  if (tool.id === 'docker') {
    if (edition === 'docker' && !profiles.length)
      return { required: true, why: 'Your first worker uses Docker unless you choose otherwise.' }
    const required = profiles.some((profile) => profile.runner === 'docker')
    return {
      required,
      why: required ? 'Your Docker workers need it.' : 'Only needed if you add a Docker worker.',
    }
  }
  if ((edition === 'wsl' || edition === 'docker') && !profiles.length)
    return { required: false, why: 'Only needed for a worker on this computer.' }
  // The first worker uses this computer unless someone chooses otherwise. Windows workers run
  // native on this computer too, so they need the CLI just like a native worker.
  const required =
    !profiles.length ||
    profiles.some((profile) => profile.runner === 'native' || profile.runner === 'windows')
  return {
    required,
    why: required ? 'The worker on this computer needs it.' : 'Your workers use their own copy.',
  }
}

export function SystemCheck({
  profiles,
  demo,
  desktop = false,
  edition,
  className,
}: {
  profiles: Profile[]
  demo: boolean
  desktop?: boolean
  edition?: Edition
  className: string
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        className={'health-open ' + className}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <MonitorCheck size={17} aria-hidden="true" />
        System check
      </button>
      {open &&
        // Outside the drawer, which hides and restyles what it contains.
        createPortal(
          <Dialog title="System check" onClose={() => setOpen(false)}>
            <Health profiles={profiles} demo={demo} desktop={desktop} edition={edition} />
            {desktop && <Quit profiles={profiles} />}
          </Dialog>,
          document.body,
        )}
    </>
  )
}

/** The desktop app has no window of its own, so this is how it stops. */
function Quit({ profiles }: { profiles: Profile[] }) {
  const separate = profiles.filter(isSeparate)
  // A signed-in Windows worker stays signed in through its own Windows user, so it counts as
  // saved and is never signed out — whether or not isSeparate currently includes windows.
  const windows = profiles.filter((profile) => profile.runner === 'windows')
  const saved =
    separate.some((profile) => profile.remembered) || windows.some((profile) => profile.remembered)
  const ending = separate.some(
    (profile) => profile.runner !== 'windows' && !profile.remembered && profile.checkedAt,
  )
  // Undefined until first used, so focus only returns to the button after a visit.
  const [asking, setAsking] = useState<boolean>()
  const { busy, error, run } = useAction()
  const id = useId()
  if (!asking)
    return (
      <div className="health-quit">
        <button
          type="button"
          className="text-button"
          data-testid="quit"
          autoFocus={asking === false}
          onClick={() => setAsking(true)}
        >
          <Power size={16} aria-hidden="true" />
          Quit AgySwarm
        </button>
      </div>
    )
  return (
    <div className="health-quit" role="group" aria-label="Quit AgySwarm">
      <p id={id}>
        <span className="warn">
          {!saved
            ? 'This stops active tasks and signs out separate Google accounts.'
            : ending
              ? 'This stops active tasks and signs out separate Google accounts that aren’t saved.'
              : 'This stops active tasks.'}
        </span>{' '}
        {saved && 'Saved accounts reconnect when AgySwarm opens again. '}
        Closing the browser alone keeps AgySwarm running.
      </p>
      <Problem>{error}</Problem>
      <div className="actions">
        <button type="button" className="button" autoFocus disabled={!!busy} onClick={() => setAsking(false)}>
          Keep running
        </button>
        <button
          type="button"
          className="button primary"
          data-testid="quit-confirm"
          aria-describedby={id}
          disabled={!!busy}
          onClick={() => void run('quit', () => call<{ stopping: true }>('quit', { confirmed: true }))}
        >
          {busy ? <Spinner /> : <Power size={16} aria-hidden="true" />}
          Quit AgySwarm
        </button>
      </div>
    </div>
  )
}

function Health(props: { profiles: Profile[]; demo: boolean; desktop: boolean; edition?: Edition }) {
  const { profiles, demo, desktop, edition } = props
  const [report, setReport] = useState<Report>()
  const { busy, error, run } = useAction()
  const check = useCallback(
    () => run('check', async () => setReport(await call<Report>('doctor', {}))),
    [run],
  )
  useEffect(() => {
    void check()
  }, [check])
  const progress = useCliInstall(() => void check(), !!busy)

  const loading = !!busy || (!report && !error)
  const checks = report?.checks ?? []
  const problems = checks.filter((tool) => !tool.ok && need(tool, profiles, edition).required).length
  const sample = demo || !!report?.demo

  return (
    <div className="health">
      {edition && editionLabel[edition] && (
        <p className="quiet" data-testid="health-edition">
          {editionLabel[edition]}
        </p>
      )}
      <Problem>{error}</Problem>
      {report && (
        <ul className={'health-list' + (loading || error ? ' stale' : '')} aria-busy={loading}>
          {checks.map((tool) => (
            <ToolRow
              key={tool.id}
              tool={tool}
              {...need(tool, profiles, edition)}
              demo={sample}
              desktop={desktop}
              installSupported={report.installSupported}
              progress={tool.id === 'agy' ? progress : undefined}
              onInstalled={check}
            />
          ))}
        </ul>
      )}
      <WindowsVerify />
      <footer className="health-foot">
        <p role="status">
          {loading
            ? 'Checking this computer'
            : error
              ? ''
              : progress
                ? 'Setup in progress'
                : problems
                  ? problems === 1
                    ? '1 thing to fix'
                    : problems + ' things to fix'
                  : 'Ready to work'}
        </p>
        {sample && <span className="demo">Demo</span>}
        {/* Stays focusable while busy, so the keyboard keeps its place. */}
        <button
          type="button"
          className="button"
          data-testid="health-recheck"
          aria-disabled={loading}
          onClick={() => !loading && void check()}
        >
          {loading ? <Spinner /> : <RefreshCw size={16} aria-hidden="true" />}
          Check again
        </button>
      </footer>
    </div>
  )
}

function ToolRow(props: {
  tool: Tool
  required: boolean
  why: string
  demo: boolean
  desktop: boolean
  installSupported: boolean
  progress?: CliInstall
  onInstalled: () => Promise<void>
}) {
  const { tool, required, why, demo, progress, onInstalled } = props
  const [done, setDone] = useState(() => (tool.id === 'agy' && restartPending ? RESTART : ''))
  const message = useRef<HTMLParagraphElement>(null)
  const restart = done === RESTART
  const tone = progress ? 'active' : restart ? 'needed' : tool.ok ? 'ready' : required ? 'needed' : 'optional'
  const Icon = { active: Download, ready: Check, needed: CircleAlert, optional: CircleDashed }[tone]

  const finish = (result: Installed) => {
    setDone(result.restart ? RESTART : 'Installed.')
    // The button that was pressed is gone, so the result takes its focus.
    requestAnimationFrame(() => message.current?.focus())
    if (!result.restart) void onInstalled()
  }

  return (
    <li className={'health-tool ' + tone} data-testid={'health-' + tool.id}>
      <Icon size={17} aria-hidden="true" />
      <div>
        <p className="health-name">
          <b>{tool.name}</b>
          {!progress && (
            <span>{restart ? 'Restart' : tool.ok ? 'Ready' : required ? 'Needed' : 'Optional'}</span>
          )}
        </p>
        {!progress && <p className="health-detail">{tool.detail}</p>}
        {!tool.ok && !done && !progress && (
          <p className="health-advice">
            {why} {required && (tool.hint || fallback[tool.id])}
          </p>
        )}
        {done && (
          <p className="health-done" ref={message} tabIndex={-1}>
            {restart && props.desktop ? RESTART_DESKTOP : done}
          </p>
        )}
        {tool.id === 'agy' && (progress || !tool.ok || tool.terminalOnly) && !restart && (
          <Install supported={props.installSupported} demo={demo} progress={progress} onDone={finish} />
        )}
      </div>
    </li>
  )
}

/** Nothing downloads until the second, explicit press. */
function Install({
  demo,
  onDone,
  progress,
  supported,
}: {
  demo: boolean
  progress?: CliInstall
  supported: boolean
  onDone: (result: Installed) => void
}) {
  // Undefined until first used, so focus only returns to the link after a visit.
  const [asking, setAsking] = useState<boolean | undefined>(() => (installing ? true : undefined))
  const [terminal, setTerminal] = useState(false)
  const { busy, error, run } = useAction()
  const alive = useRef(true)
  const id = useId()
  const windows = /windows/i.test(navigator.userAgent)
  const blocked = demo
    ? 'Installing is off in the demo.'
    : supported
      ? ''
      : 'Use a system installation of Antigravity CLI on this platform.'

  const start = () =>
    void run('install', async () => {
      const result = await install()
      if (alive.current) onDone(result)
      else
        notify(result.restart ? 'Antigravity CLI installed. Restart AgySwarm.' : 'Antigravity CLI installed.')
    })
  const resume = useRef(start)
  useEffect(() => {
    alive.current = true
    if (installing) resume.current()
    return () => {
      alive.current = false
    }
  }, [])

  if (progress) return <InstallProgress progress={progress} />

  if (asking)
    return (
      <div className="health-confirm" role="group" aria-label="Install Antigravity CLI">
        <p id={id}>
          Downloads Antigravity CLI {version} from Google. It stays in AgySwarm’s data folder and doesn’t
          change your shell.
        </p>
        <Problem>{error}</Problem>
        <div className="actions">
          <button
            type="button"
            className="button primary"
            data-testid="health-install-confirm"
            aria-describedby={id}
            aria-disabled={!!busy}
            // Only busy on mount when it replaces the progress, which may have held the focus.
            autoFocus={!!busy}
            onClick={() => !busy && start()}
          >
            {busy ? <Spinner /> : <Download size={16} aria-hidden="true" />}
            {busy ? 'Installing' : error ? 'Try again' : 'Download and install'}
          </button>
          {!busy && (
            <button
              type="button"
              className="button"
              autoFocus={!error && !installing}
              onClick={() => setAsking(false)}
            >
              Cancel
            </button>
          )}
        </div>
        <p className="sr" role="status">
          {busy ? 'Installing Antigravity CLI' : ''}
        </p>
      </div>
    )

  return (
    <>
      <div className="health-links">
        <button
          type="button"
          className="text-button health-link"
          data-testid="health-install"
          disabled={!!blocked}
          aria-describedby={blocked ? id : undefined}
          autoFocus={asking === false}
          onClick={() => setAsking(true)}
        >
          Install for AgySwarm only
        </button>
        {!blocked && (
          <button
            type="button"
            className="text-button health-link"
            aria-expanded={terminal}
            onClick={() => setTerminal(!terminal)}
          >
            Use the terminal
          </button>
        )}
      </div>
      {blocked && (
        <p className="health-detail" id={id}>
          {blocked}
        </p>
      )}
      {terminal && !blocked && (
        <div className="terminal-note">
          <CopyLine text="agyswarm install-cli" label="install command" />
          <p>With the portable download, run this in its folder:</p>
          <CopyLine
            text={(windows ? '.\\Launch.cmd' : './Launch.command') + ' install-cli'}
            label="portable install command"
          />
          <p>Then restart AgySwarm.</p>
        </div>
      )}
    </>
  )
}
