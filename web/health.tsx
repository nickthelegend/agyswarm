import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, CircleAlert, CircleDashed, Download, MonitorCheck, RefreshCw } from 'lucide-react'
import type { Profile } from '../src/model.js'
import { call, notify, useAction } from './api.js'
import { CopyLine, Dialog, Problem, Spinner } from './ui.js'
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

function install(): Promise<Installed> {
  installing ??= call<Installed>('install-cli', { confirmed: true })
    .then((result) => {
      restartPending = result.restart
      return result
    })
    .finally(() => {
      installing = undefined
    })
  return installing
}

const RESTART = 'Installed. Close AgySwarm in your terminal, then open it again.'

const fallback: Record<Tool['id'], string> = {
  git: 'Install Git, then restart AgySwarm.',
  agy: 'Install the Antigravity CLI, then restart AgySwarm.',
  docker: 'Install or open Docker Desktop, then check again.',
}

/** What the tool is for, and whether this setup can do without it. */
function need(tool: Tool, checks: Tool[], profiles: Profile[]): { required: boolean; why: string } {
  if (tool.id === 'git') return { required: true, why: 'Every project needs Git on this computer.' }
  if (tool.id === 'docker')
    return {
      required: profiles.some((profile) => profile.runner === 'docker'),
      why: 'Extra workers run in Docker.',
    }
  const docker = checks.some((check) => check.id === 'docker' && check.ok)
  const native = profiles.some((profile) => profile.runner === 'native')
  return {
    required: native || !docker,
    why: native || !docker ? 'The worker on this computer needs it.' : 'Docker workers don’t need it.',
  }
}

export function SystemCheck({
  profiles,
  demo,
  className,
}: {
  profiles: Profile[]
  demo: boolean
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
            <Health profiles={profiles} demo={demo} />
          </Dialog>,
          document.body,
        )}
    </>
  )
}

function Health({ profiles, demo }: { profiles: Profile[]; demo: boolean }) {
  const [report, setReport] = useState<Report>()
  const { busy, error, run } = useAction()
  const check = useCallback(
    () => run('check', async () => setReport(await call<Report>('doctor', {}))),
    [run],
  )
  useEffect(() => {
    void check()
  }, [check])

  const loading = !!busy || (!report && !error)
  const checks = report?.checks ?? []
  const problems = checks.filter((tool) => !tool.ok && need(tool, checks, profiles).required).length
  const sample = demo || !!report?.demo

  return (
    <div className="health">
      <Problem>{error}</Problem>
      {report && (
        <ul className={'health-list' + (loading || error ? ' stale' : '')} aria-busy={loading}>
          {checks.map((tool) => (
            <ToolRow
              key={tool.id}
              tool={tool}
              {...need(tool, checks, profiles)}
              demo={sample}
              installSupported={report.installSupported}
              onInstalled={check}
            />
          ))}
        </ul>
      )}
      <footer className="health-foot">
        <p role="status">
          {loading
            ? 'Checking this computer'
            : error
              ? ''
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
  installSupported: boolean
  onInstalled: () => Promise<void>
}) {
  const { tool, required, why, demo, onInstalled } = props
  const [done, setDone] = useState(() => (tool.id === 'agy' && restartPending ? RESTART : ''))
  const message = useRef<HTMLParagraphElement>(null)
  const restart = done === RESTART
  const tone = restart ? 'needed' : tool.ok ? 'ready' : required ? 'needed' : 'optional'
  const Icon = { ready: Check, needed: CircleAlert, optional: CircleDashed }[tone]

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
          <span>{restart ? 'Restart' : tool.ok ? 'Ready' : required ? 'Needed' : 'Optional'}</span>
        </p>
        <p className="health-detail">{tool.detail}</p>
        {!tool.ok && !done && (
          <p className="health-advice">
            {why} {tool.hint || fallback[tool.id]}
          </p>
        )}
        {done && (
          <p className="health-done" ref={message} tabIndex={-1}>
            {done}
          </p>
        )}
        {tool.id === 'agy' && (!tool.ok || tool.terminalOnly) && !restart && (
          <Install supported={props.installSupported} demo={demo} onDone={finish} />
        )}
      </div>
    </li>
  )
}

/** Nothing downloads until the second, explicit press. */
function Install({
  demo,
  onDone,
  supported,
}: {
  demo: boolean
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

  if (asking)
    return (
      <div className="health-confirm" role="group" aria-label="Install Antigravity CLI">
        <p id={id}>
          Downloads Antigravity CLI 1.6.4 from Google. It stays in AgySwarm’s data folder and doesn’t change
          your shell.
        </p>
        <Problem>{error}</Problem>
        <div className="actions">
          <button
            type="button"
            className="button primary"
            data-testid="health-install-confirm"
            aria-describedby={id}
            aria-disabled={!!busy}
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
