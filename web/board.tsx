import { useState } from 'react'
import { GitBranch, MessageSquare, PanelRight, Pause, Plus, RefreshCw, X } from 'lucide-react'
import type { Profile, Project, State, Task } from '../src/model.js'
import { call, useAction } from './api.js'
import type { Focus, Lane } from './lib.js'
import {
  ago,
  compact,
  errorOf,
  isReady,
  laneOf,
  lanes,
  lastTurn,
  modelOf,
  onBoard,
  responseOf,
  statusLabel,
  tokensOf,
} from './lib.js'
import { Launch } from './launch.js'
import { Avatar, Changes, Elapsed, StatusIcon, useNow } from './ui.js'
import './queue.css'

type BoardProps = {
  state: State
  project: Project
  query: string
  account?: string
  focus?: Focus
  onAccount: (id?: string) => void
  onFocus: (focus: Focus) => void
  onAddAccount: () => void
  onChat: () => void
}

export function Board(props: BoardProps) {
  const { state, project, query, account, focus, onAccount, onFocus, onAddAccount, onChat } = props
  const all = onBoard(state, project.id)
  const words = query.trim().toLowerCase()
  const shown = all.filter(
    (task) =>
      (!account || task.agent === account) &&
      (!words || (task.title + ' ' + (lastTurn(task)?.prompt ?? '')).toLowerCase().includes(words)),
  )
  const filtered = shown.length !== all.length
  const accountName = state.profiles.find((profile) => profile.id === account)?.name

  return (
    <main className="board">
      <BoardHead state={state} project={project} tasks={all} onFocus={onFocus} />
      <Sessions
        state={state}
        project={project}
        account={account}
        onAccount={onAccount}
        onFocus={onFocus}
        onAddAccount={onAddAccount}
        onChat={onChat}
      />
      {filtered && (
        <p className="filter" role="status">
          {shown.length} of {all.length} tasks
          {accountName && (
            <button type="button" className="text-button" onClick={() => onAccount(undefined)}>
              {accountName} <X size={14} aria-label="Clear account filter" />
            </button>
          )}
        </p>
      )}
      {all.length ? (
        <Lanes state={state} tasks={shown} focus={focus} onFocus={onFocus} />
      ) : (
        <section className="first-task">
          <h2>What should we build?</h2>
          <Launch
            state={state}
            project={project}
            agent={account}
            onAddAccount={onAddAccount}
            onDone={(task) => onFocus({ kind: 'task', id: task.id })}
          />
        </section>
      )}
    </main>
  )
}

function BoardHead(props: {
  state: State
  project: Project
  tasks: Task[]
  onFocus: (focus: Focus) => void
}) {
  const { state, project, tasks, onFocus } = props
  const { busy, error, run } = useAction()
  const live = new Set(state.tasks.filter((task) => task.status === 'running').map((task) => task.agent)).size
  const usage = tokensOf(state.tasks.filter((task) => task.project === project.id))
  const waiting = tasks.reduce(
    (sum, task) =>
      task.status === 'review' && task.changes
        ? { added: sum.added + task.changes.added, removed: sum.removed + task.changes.removed }
        : sum,
    { added: 0, removed: 0 },
  )
  return (
    <header className="board-head">
      <div className="board-title">
        <h1 title={project.root}>{project.name}</h1>
        <div className="branch">
          <GitBranch size={15} aria-hidden="true" />
          <span className="mono">{project.branch}</span>
          {project.dirty && <span className="warn">Uncommitted changes</span>}
          <button
            type="button"
            className={'icon-button small' + (busy ? ' busy' : '')}
            aria-label="Refresh branch status"
            onClick={() => void run('inspect', () => call('inspect', { id: project.id }))}
          >
            <RefreshCw size={14} />
          </button>
          {error && (
            <span className="bad" role="alert">
              {error}
            </span>
          )}
        </div>
      </div>
      <div className="metrics">
        <div title={`${live} of ${state.profiles.length} accounts running a task`}>
          <span>Running</span>
          <strong>
            {live}
            <small>/{state.profiles.length}</small>
          </strong>
        </div>
        {(waiting.added > 0 || waiting.removed > 0) && (
          <div>
            <span>To review</span>
            <strong>
              <Changes value={waiting} />
            </strong>
          </div>
        )}
        <button type="button" onClick={() => onFocus({ kind: 'usage' })}>
          <span>Tokens</span>
          <strong>{usage.total == null ? '—' : compact(usage.total)}</strong>
        </button>
      </div>
    </header>
  )
}

function Sessions(props: {
  state: State
  project: Project
  account?: string
  onAccount: (id?: string) => void
  onFocus: (focus: Focus) => void
  onAddAccount: () => void
  onChat: () => void
}) {
  const { state, project, account, onAccount, onFocus, onAddAccount, onChat } = props
  const only = state.profiles.length === 1 ? state.profiles[0] : undefined
  return (
    <section className="sessions" aria-label="Sessions">
      <div className="session-track">
        {state.profiles.map((profile) => (
          <Session
            key={profile.id}
            state={state}
            project={project}
            profile={profile}
            selected={account === profile.id}
            onSelect={() => onAccount(account === profile.id ? undefined : profile.id)}
            onDetails={() => onFocus({ kind: 'account', id: profile.id })}
          />
        ))}
      </div>
      {only && isReady(only) && (
        <button type="button" className="session-chat" onClick={onChat}>
          <MessageSquare size={16} aria-hidden="true" />
          Open chat
        </button>
      )}
      <button
        type="button"
        className="session-add"
        aria-label="Add account"
        title="Add account"
        onClick={onAddAccount}
      >
        <Plus size={18} />
      </button>
    </section>
  )
}

function Session(props: {
  state: State
  project: Project
  profile: Profile
  selected: boolean
  onSelect: () => void
  onDetails: () => void
}) {
  const { state, project, profile, selected, onSelect, onDetails } = props
  const mine = state.tasks.filter((task) => task.agent === profile.id)
  const running = mine.find((task) => task.status === 'running')
  const queued = mine.filter((task) => task.status === 'queued').length
  const turn = running && lastTurn(running)
  const total = tokensOf(mine).total
  const elsewhere =
    running && running.project !== project.id
      ? state.projects.find((item) => item.id === running.project)?.name
      : undefined
  const ready = isReady(profile)
  const resting = profile.error ? 'Needs attention' : !profile.checkedAt ? 'Not signed in' : 'Idle'
  const waiting = queued ? ' · ' + queued + ' queued' : ''
  // Paused takes the place of "Idle". When that line is needed for something else, it takes the model's.
  const idlePause = profile.paused && !running && ready
  const hold = (text: string) => (
    <span className="session-hold warn">
      <Pause size={13} aria-hidden="true" />
      {text}
    </span>
  )

  return (
    <article className={'session' + (running ? ' live' : '') + (selected ? ' selected' : '')}>
      <button
        type="button"
        className="session-main"
        aria-pressed={selected}
        aria-label={`Show only ${profile.name}’s tasks`}
        onClick={onSelect}
      />
      <div className="session-id">
        <Avatar profiles={state.profiles} id={profile.id} />
        <b>{profile.name}</b>
        {profile.plan && <span>{profile.plan}</span>}
      </div>
      <button
        type="button"
        className="icon-button small session-details"
        aria-label={profile.name + ' details'}
        title="Account details"
        onClick={onDetails}
      >
        <PanelRight size={15} />
      </button>
      {running ? (
        <>
          <p className="session-task">{running.message ? 'Replying in Chat' : running.title}</p>
          <p className="session-now">
            <span>{elsewhere ? 'In ' + elsewhere : running.activity || 'Starting…'}</span>
            {turn && <Elapsed turn={turn} />}
          </p>
        </>
      ) : (
        <>
          <p className={'session-task resting' + (ready ? '' : ' warn')}>
            {idlePause ? hold('Paused') : resting + (ready ? '' : waiting)}
          </p>
          {ready ? (
            <p className="session-now resting">
              <span>{'Signed in' + waiting}</span>
            </p>
          ) : (
            <button
              type="button"
              className="session-signin"
              aria-label={(profile.error ? 'Check sign-in for ' : 'Sign in to ') + profile.name}
              onClick={onDetails}
            >
              {profile.error ? 'Check sign-in' : 'Sign in'}
            </button>
          )}
        </>
      )}
      <p className="session-foot">
        {profile.paused && !idlePause ? (
          hold(running ? 'Pausing after turn' : 'Paused')
        ) : (
          <span>{turn?.model || profile.model || 'CLI default'}</span>
        )}
        {total != null && <span className="mono">{compact(total)}</span>}
      </p>
    </article>
  )
}

const DONE_LIMIT = 8

function Lanes(props: { state: State; tasks: Task[]; focus?: Focus; onFocus: (focus: Focus) => void }) {
  const { state, tasks, focus, onFocus } = props
  const [everything, setEverything] = useState(false)
  const now = useNow(30_000)
  const groups: Record<Lane, Task[]> = { queued: [], running: [], needs: [], done: [] }
  for (const task of tasks) groups[laneOf(task)].push(task)
  const touched = (task: Task) => lastTurn(task)?.endedAt ?? task.createdAt
  groups.running.sort((a, b) => a.createdAt - b.createdAt)
  groups.needs.sort((a, b) => touched(b) - touched(a))
  groups.done.sort((a, b) => touched(b) - touched(a))

  // Phones show one lane. Open on whatever wants attention, then stay put.
  const [active, setActive] = useState<Lane>(() =>
    groups.needs.length
      ? 'needs'
      : groups.running.length
        ? 'running'
        : groups.queued.length
          ? 'queued'
          : 'done',
  )

  return (
    <>
      <div className="lane-tabs" role="group" aria-label="Board column">
        {lanes.map(({ id, label }) => (
          <button key={id} type="button" aria-pressed={active === id} onClick={() => setActive(id)}>
            <i className={'lane-mark ' + id} aria-hidden="true" />
            {label} <span className="mono">{groups[id].length}</span>
          </button>
        ))}
      </div>
      <div className="lanes">
        {lanes.map(({ id, label }) => {
          const list = id === 'done' && !everything ? groups.done.slice(0, DONE_LIMIT) : groups[id]
          return (
            <section key={id} className={'lane ' + id + (active === id ? ' active' : '')} aria-label={label}>
              <header>
                <i className={'lane-mark ' + id} aria-hidden="true" />
                <h2>{label}</h2>
                <span className="mono">{groups[id].length}</span>
                {id === 'queued' && state.paused && <em>Paused</em>}
              </header>
              <div className="lane-body">
                {list.map((task) => (
                  <Card
                    key={task.id}
                    state={state}
                    task={task}
                    now={now}
                    selected={focus?.kind === 'task' && focus.id === task.id}
                    onOpen={() => onFocus({ kind: 'task', id: task.id })}
                  />
                ))}
                {!list.length && <p className="lane-empty">Nothing here</p>}
                {list.length < groups[id].length && (
                  <button type="button" className="text-button" onClick={() => setEverything(true)}>
                    Show all {groups[id].length}
                  </button>
                )}
              </div>
            </section>
          )
        })}
      </div>
    </>
  )
}

function Card(props: { state: State; task: Task; now: number; selected: boolean; onOpen: () => void }) {
  const { state, task, now, selected, onOpen } = props
  const turn = lastTurn(task)
  const total = tokensOf([task]).total
  const blocker = task.dependsOn
    .map((id) => state.tasks.find((item) => item.id === id))
    .find((item) => item && item.status !== 'done')
  const failure = errorOf(task)
  const response = responseOf(task)
  const attention = laneOf(task) === 'needs'
  const agent = state.profiles.find((profile) => profile.id === task.agent)

  return (
    <button type="button" className={'card ' + task.status + (selected ? ' selected' : '')} onClick={onOpen}>
      <span className="card-top">
        <Avatar profiles={state.profiles} id={task.agent} />
        <span>{agent?.name ?? 'Removed account'}</span>
        {task.status === 'running' && turn ? (
          <Elapsed turn={turn} />
        ) : (
          <time className="mono">{ago(turn?.endedAt ?? task.createdAt, now)}</time>
        )}
      </span>
      <span className="card-title">{task.title}</span>
      {task.status === 'running' && <span className="card-activity">{task.activity || 'Starting…'}</span>}
      {(attention || task.status === 'cancelled') && (
        <span className={'card-status ' + (failure ? 'failed' : task.status)}>
          <StatusIcon task={task} />
          {statusLabel(task)}
        </span>
      )}
      {failure && <span className="card-error">{failure}</span>}
      {response && <span className="card-response">{response}</span>}
      {task.status === 'queued' && blocker && <span className="card-wait">After “{blocker.title}”</span>}
      {task.status === 'queued' && !blocker && agent?.paused && (
        <span className="card-wait">Account paused</span>
      )}
      <span className="card-foot">
        {task.changes && task.changes.files > 0 ? (
          <Changes value={task.changes} />
        ) : (
          <span>{response ? 'No file changes' : modelOf(task)}</span>
        )}
        {total != null && (
          <span className="mono" title="Tokens">
            {compact(total)}
          </span>
        )}
      </span>
    </button>
  )
}
