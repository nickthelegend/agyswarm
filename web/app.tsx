import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ChartColumn,
  ChevronDown,
  FolderPlus,
  MessageSquare,
  Moon,
  Pause,
  Play,
  Plus,
  Search,
  SquareKanban,
  Sun,
  WifiOff,
  X,
} from 'lucide-react'
import type { Profile, Project, State } from '../src/model.js'
import { call, notify, sync, useAction, useSwarm } from './api.js'
import { Board } from './board.js'
import { AccountForm, ProjectForm } from './forms.js'
import { SystemCheck } from './health.js'
import { Inspector } from './inspector.js'
import { Launch } from './launch.js'
import type { Focus } from './lib.js'
import { laneOf, onBoard, remember, remembered, shortPath } from './lib.js'
import { Setup } from './setup.js'
import { SwarmSettings } from './swarm-settings.js'
import { Thread } from './thread.js'
import { Dialog, Mark, Spinner } from './ui.js'
import { UsageView } from './usage.js'

type View = 'board' | 'thread' | 'usage'
type Modal =
  | { kind: 'task' }
  | { kind: 'project' }
  | { kind: 'account'; profile?: Profile; local?: boolean; withoutDocker?: boolean }

const views = [
  { id: 'board', label: 'Board', icon: SquareKanban },
  { id: 'thread', label: 'Chat', icon: MessageSquare },
  { id: 'usage', label: 'Usage', icon: ChartColumn },
] as const

function ThemeButton() {
  const [light, setLight] = useState(() => document.documentElement.dataset.theme === 'light')
  return (
    <button
      type="button"
      className="icon-button"
      aria-label={light ? 'Use dark theme' : 'Use light theme'}
      onClick={() => {
        const next = light ? 'dark' : 'light'
        document.documentElement.dataset.theme = next
        remember('theme', next)
        setLight(!light)
      }}
    >
      {light ? <Moon size={17} /> : <Sun size={17} />}
    </button>
  )
}

const Brand = () => (
  <span className="brand">
    <Mark />
    AgySwarm
  </span>
)

export function App() {
  const { state, link, notice } = useSwarm()
  if (link === 'ended')
    return (
      <main className="gate" role="status">
        <Mark size={44} />
        <h1>AgySwarm has quit</h1>
        <p>Open the AgySwarm app to start again. You can close this tab.</p>
      </main>
    )
  if (link === 'denied')
    return (
      <main className="gate">
        <Mark size={44} />
        <h1>This session has ended</h1>
        <p>
          {state?.desktop
            ? 'Open the AgySwarm app again.'
            : 'Open the AgySwarm app again, or start it from your terminal.'}
        </p>
      </main>
    )
  if (!state)
    return (
      <main className="gate">
        <span className={link === 'connecting' ? 'waiting' : ''}>
          <Mark size={44} />
        </span>
        <h1>{link === 'connecting' ? 'Connecting' : 'AgySwarm isn’t running'}</h1>
        {link === 'offline' && (
          <>
            <p>Open the AgySwarm app, or start it from your terminal, then retry.</p>
            <button type="button" className="button primary big" onClick={() => void sync(true)}>
              Retry
            </button>
          </>
        )}
      </main>
    )
  return (
    <>
      <Workspace state={state} offline={link === 'offline'} />
      <div className="toast-area" role="status">
        {notice && (
          <p className="toast" key={notice.id}>
            {notice.text}
          </p>
        )}
      </div>
    </>
  )
}

function Workspace({ state, offline }: { state: State; offline: boolean }) {
  const [selected, setSelected] = useState(() => remembered('project'))
  const [picked, setPicked] = useState<Record<string, View | undefined>>({})
  const [modal, setModal] = useState<Modal>()
  const [focus, setFocus] = useState<Focus>()
  const [account, setAccount] = useState<string>()
  const [query, setQuery] = useState('')
  const [drawer, setDrawer] = useState(false)
  // Decided once, so finishing sign-in never pulls the page away.
  const [welcome, setWelcome] = useState(() => {
    const initial = state.projects.find((item) => item.id === selected) ?? state.projects[0]
    return !state.demo && !state.tasks.length && (!initial || !remembered('view.' + initial.id))
  })
  const search = useRef<HTMLInputElement>(null)
  const opener = useRef<HTMLElement | null>(null)

  const project = state.projects.find((item) => item.id === selected) ?? state.projects[0]
  const filter = state.profiles.some((profile) => profile.id === account) ? account : undefined
  const setup = !project || !state.profiles.length || (welcome && !state.tasks.length)
  const stored = project ? remembered('view.' + project.id) : undefined
  const view: View =
    (project && picked[project.id]) ||
    (stored === 'thread' || stored === 'usage' || stored === 'board' ? stored : 'board')
  const waiting = project ? onBoard(state, project.id).filter((task) => laneOf(task) === 'needs').length : 0

  const choose = useCallback((next: Project) => {
    setSelected(next.id)
    remember('project', next.id)
    setFocus(undefined)
    setQuery('')
    setDrawer(false)
  }, [])
  const open = useCallback((next: Focus) => {
    // Remember the card that opened the panel, not a control inside it.
    const from = document.activeElement
    if (from instanceof HTMLElement && !from.closest('.inspector')) opener.current = from
    setFocus(next)
  }, [])
  const close = useCallback(() => {
    setFocus(undefined)
    if (opener.current?.isConnected) opener.current.focus({ preventScroll: true })
    opener.current = null
  }, [])

  const show = (next: View) => {
    if (!project) return
    if (next !== view) setFocus(undefined)
    setPicked((all) => ({ ...all, [project.id]: next }))
    remember('view.' + project.id, next)
  }
  const replying = state.tasks.some(
    (task) => task.project === project?.id && task.message && task.status === 'running',
  )

  const projectId = project?.id
  useEffect(() => {
    if (projectId && !state.demo) void call('inspect', { id: projectId }).catch(() => undefined)
  }, [projectId, state.demo])

  useEffect(() => {
    document.title = (waiting ? `(${waiting}) ` : '') + (project ? project.name + ' · ' : '') + 'AgySwarm'
  }, [waiting, project])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || document.querySelector('dialog[open]')) return
      if (event.key === 'Escape') {
        if (drawer) setDrawer(false)
        else if (focus) close()
        return
      }
      if (setup || event.metaKey || event.ctrlKey || event.altKey) return
      if (event.target instanceof Element && event.target.closest('input, textarea, select')) return
      const key = event.key.toLowerCase()
      if (key === 'n') setModal({ kind: 'task' })
      else if (key === 'p') setModal({ kind: 'project' })
      else if (key === '/' && search.current) search.current.focus()
      else return
      event.preventDefault()
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [drawer, focus, setup, close])

  const banner = offline && (
    <div className="offline" role="alert">
      <WifiOff size={16} aria-hidden="true" />
      <span>
        Connection lost. This is the last update.
        {state.desktop && ' If AgySwarm closed, open the app again.'}
      </span>
      <button type="button" className="text-button" onClick={() => void sync(true)}>
        Retry
      </button>
    </div>
  )

  if (setup || !project)
    return (
      <div className="setup-shell">
        <header>
          <Brand />
          {state.demo && <span className="demo">Demo</span>}
          <ThemeButton />
        </header>
        {banner}
        <Setup
          state={state}
          project={project}
          onProject={choose}
          onEnter={(next) => {
            setWelcome(false)
            show(next)
          }}
        />
      </div>
    )

  return (
    <div className={'shell' + (focus ? ' inspecting' : '')}>
      {drawer && <div className="scrim drawer-scrim" onClick={() => setDrawer(false)} />}
      <nav className={'sidebar' + (drawer ? ' open' : '')} aria-label="Projects">
        <header>
          <Brand />
          {state.demo && <span className="demo">Demo</span>}
          <button
            type="button"
            className="icon-button drawer-close"
            aria-label="Close menu"
            onClick={() => setDrawer(false)}
          >
            <X size={18} />
          </button>
        </header>
        <div className="sidebar-actions">
          <button type="button" className="new-task" onClick={() => setModal({ kind: 'task' })}>
            <Plus size={17} aria-hidden="true" />
            New task <kbd>N</kbd>
          </button>
          <button type="button" onClick={() => setModal({ kind: 'project' })}>
            <FolderPlus size={17} aria-hidden="true" />
            Open project <kbd>P</kbd>
          </button>
        </div>
        <h2>Projects</h2>
        <ul className="projects">
          {state.projects.map((item) => (
            <ProjectRow
              key={item.id}
              state={state}
              project={item}
              current={item.id === project.id}
              onChoose={choose}
            />
          ))}
        </ul>
        <SystemCheck
          className="health-row"
          profiles={state.profiles}
          demo={state.demo}
          desktop={state.desktop}
          edition={state.edition}
        />
        <footer>
          <span className={'link' + (offline ? ' lost' : '')}>
            <i aria-hidden="true" />
            {offline ? 'Offline' : 'Server online'}
          </span>
          <ThemeButton />
        </footer>
      </nav>

      <div className="stage">
        <header className="topbar">
          <button
            type="button"
            className="project-switch"
            aria-label={'Switch project, ' + project.name}
            onClick={() => setDrawer(true)}
          >
            <Mark size={24} />
            <span>{project.name}</span>
            <ChevronDown size={16} aria-hidden="true" />
          </button>
          {state.demo && <span className="demo phone-only">Demo</span>}
          <div className="tabs" role="group" aria-label="View">
            {views.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                aria-current={view === id ? 'page' : undefined}
                onClick={() => show(id)}
              >
                <Icon size={16} aria-hidden="true" />
                {label}
                {id === 'thread' && replying && (
                  <i className="tab-live" role="img" aria-label="Replies in progress" />
                )}
              </button>
            ))}
          </div>
          {view === 'board' && (
            <label className="search">
              <Search size={16} aria-hidden="true" />
              <input
                ref={search}
                type="search"
                aria-label="Search tasks"
                placeholder="Search tasks"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== 'Escape') return
                  event.preventDefault()
                  setQuery('')
                  event.currentTarget.blur()
                }}
              />
            </label>
          )}
          <SwarmSettings state={state} project={project} />
          <QueueButton paused={state.paused} />
        </header>
        {banner}
        {view === 'board' ? (
          <Board
            key={project.id}
            state={state}
            project={project}
            query={query}
            account={filter}
            focus={focus}
            onAccount={setAccount}
            onFocus={open}
            onAddAccount={() => setModal({ kind: 'account' })}
            onChat={() => show('thread')}
          />
        ) : view === 'thread' ? (
          <Thread key={project.id} state={state} project={project} onFocus={open} />
        ) : (
          <UsageView key={project.id} state={state} project={project} onFocus={open} />
        )}
      </div>

      {focus && (
        <Inspector
          state={state}
          project={project}
          focus={focus}
          onFocus={open}
          onAddPrivate={() => setModal({ kind: 'account', withoutDocker: true })}
          onAddLocal={() => setModal({ kind: 'account', local: true })}
          onEdit={(profile) => setModal({ kind: 'account', profile })}
          onClose={close}
        />
      )}

      <nav className="dock" aria-label="Main">
        <button
          type="button"
          aria-current={view === 'board' ? 'page' : undefined}
          onClick={() => show('board')}
        >
          <SquareKanban size={20} aria-hidden="true" />
          Board
        </button>
        <button
          type="button"
          aria-current={view === 'thread' ? 'page' : undefined}
          onClick={() => show('thread')}
        >
          <MessageSquare size={20} aria-hidden="true" />
          Chat
          {replying && <i className="tab-live" role="img" aria-label="Replies in progress" />}
        </button>
        <button
          type="button"
          aria-current={view === 'usage' ? 'page' : undefined}
          onClick={() => show('usage')}
        >
          <ChartColumn size={20} aria-hidden="true" />
          Usage
        </button>
        <button
          type="button"
          className="dock-new"
          aria-label="New task"
          onClick={() => setModal({ kind: 'task' })}
        >
          <Plus size={23} />
        </button>
      </nav>

      {modal?.kind === 'task' && (
        <Dialog key="task" title="New task" onClose={() => setModal(undefined)}>
          <Launch
            state={state}
            project={project}
            agent={filter}
            onAddAccount={() => setModal({ kind: 'account' })}
            onDone={(task) => {
              setModal(undefined)
              setDrawer(false)
              // The task lives on the board, but this isn't a change of preference.
              setPicked((all) => ({ ...all, [project.id]: 'board' }))
              setFocus({ kind: 'task', id: task.id })
              if (state.paused) notify('Task added. The queue is paused.')
            }}
          />
        </Dialog>
      )}
      {modal?.kind === 'project' && (
        <Dialog key="project" title="Open project" onClose={() => setModal(undefined)}>
          <ProjectForm
            onDone={(next) => {
              setModal(undefined)
              choose(next)
            }}
          />
        </Dialog>
      )}
      {modal?.kind === 'account' && (
        <Dialog
          key="account"
          title={modal.profile ? 'Edit ' + modal.profile.name : 'Add account'}
          onClose={() => setModal(undefined)}
        >
          <AccountForm
            profiles={state.profiles}
            profile={modal.profile}
            edition={state.edition}
            local={modal.local}
            withoutDocker={modal.withoutDocker}
            demo={state.demo}
            onDone={(profile) => {
              setModal(undefined)
              setFocus({ kind: 'account', id: profile.id })
            }}
          />
        </Dialog>
      )}
    </div>
  )
}

function ProjectRow(props: {
  state: State
  project: Project
  current: boolean
  onChoose: (project: Project) => void
}) {
  const { state, project, current, onChoose } = props
  const tasks = onBoard(state, project.id)
  const running = tasks.filter((task) => task.status === 'running').length
  const needs = tasks.filter((task) => laneOf(task) === 'needs').length
  return (
    <li>
      <button
        type="button"
        aria-current={current ? 'true' : undefined}
        title={project.root}
        onClick={() => onChoose(project)}
      >
        <span className="project-name">{project.name}</span>
        <span className="project-counts mono">
          {running > 0 && (
            <i className="running" title="Running" aria-label={running + ' running'}>
              {running}
            </i>
          )}
          {needs > 0 && (
            <i className="needs" title="Needs you" aria-label={needs + ' need you'}>
              {needs}
            </i>
          )}
        </span>
        <span className="project-path mono">{shortPath(project.root)}</span>
      </button>
    </li>
  )
}

function QueueButton({ paused }: { paused: boolean }) {
  const { busy, error, run } = useAction()
  useEffect(() => {
    if (error) notify(error)
  }, [error])
  return (
    <button
      type="button"
      className={'button queue' + (paused ? ' paused' : '')}
      disabled={!!busy}
      aria-label={paused ? 'Resume queue' : 'Pause queue'}
      title={paused ? 'Start queued tasks again' : 'Running tasks continue'}
      onClick={() => void run('pause', () => call('pause', { paused: !paused }))}
    >
      {busy ? (
        <Spinner />
      ) : paused ? (
        <Play size={15} aria-hidden="true" />
      ) : (
        <Pause size={15} aria-hidden="true" />
      )}
      <span>{paused ? 'Resume queue' : 'Pause queue'}</span>
    </button>
  )
}
