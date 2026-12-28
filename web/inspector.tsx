import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowUp,
  Check,
  CircleStop,
  FileDiff,
  GitMerge,
  ListStart,
  Pause,
  Pencil,
  Play,
  Power,
  RotateCcw,
  X,
} from 'lucide-react'
import type { Profile, Project, State, Task, Worker } from '../src/model.js'
import type { TurnDiff } from '../src/worktrees.js'
import { call, useAction } from './api.js'
import { Connect } from './forms.js'
import { WorkerRows } from './launch.js'
import type { Focus } from './lib.js'
import {
  compact,
  errorOf,
  isReady,
  isSeparate,
  lastTurn,
  modelOf,
  runnerName,
  since,
  statusLabel,
  tokensOf,
} from './lib.js'
import { Prose } from './prose.js'
import { Checkout, PlanReview, Review } from './review.js'
import {
  Avatar,
  Changes,
  Elapsed,
  Problem,
  Section,
  Select,
  Spinner,
  StatusIcon,
  UsageTable,
  useNow,
} from './ui.js'

export function Inspector(props: {
  state: State
  project: Project
  focus: Focus
  onFocus: (focus: Focus) => void
  onAddLocal: () => void
  onAddPrivate: () => void
  onEdit: (profile: Profile) => void
  onClose: () => void
}) {
  const { state, project, focus, onFocus, onEdit, onClose } = props
  const panel = useRef<HTMLElement>(null)
  const id = focus.kind === 'usage' ? 'usage' : focus.id
  useEffect(() => panel.current?.focus({ preventScroll: true }), [id])

  const task = focus.kind === 'task' ? state.tasks.find((item) => item.id === focus.id) : undefined
  const profile = focus.kind === 'account' ? state.profiles.find((item) => item.id === focus.id) : undefined
  const local = state.profiles.find((item) => item.runner === 'native')
  const heading = task
    ? statusLabel(task)
    : profile
      ? 'Account'
      : focus.kind === 'usage'
        ? 'Tokens'
        : 'Not found'

  return (
    <>
      <div className="scrim inspector-scrim" onClick={onClose} />
      <aside className="inspector" ref={panel} tabIndex={-1} aria-label={heading}>
        <header className="inspector-bar">
          {task && <StatusIcon task={task} />}
          <span>{heading}</span>
          <button type="button" className="icon-button" aria-label="Close details" onClick={onClose}>
            <X size={17} />
          </button>
        </header>
        <div className="inspector-body" key={id}>
          {task && <TaskDetails state={state} task={task} onFocus={onFocus} />}
          {profile && (
            <AccountDetails
              state={state}
              profile={profile}
              onAddPrivate={props.onAddPrivate}
              onLocal={local ? () => onFocus({ kind: 'account', id: local.id }) : props.onAddLocal}
              onEdit={() => onEdit(profile)}
            />
          )}
          {focus.kind === 'usage' && <UsageDetails state={state} project={project} onFocus={onFocus} />}
          {!task && !profile && focus.kind !== 'usage' && (
            <p className="quiet">This is no longer available.</p>
          )}
        </div>
      </aside>
    </>
  )
}

function TaskDetails({
  state,
  task,
  onFocus,
}: {
  state: State
  task: Task
  onFocus: (focus: Focus) => void
}) {
  const { busy, error, run } = useAction()
  const [confirming, setConfirming] = useState(false)
  const [reviewing, setReviewing] = useState('')
  const agent = state.profiles.find((profile) => profile.id === task.agent)
  const active = task.status === 'running' || task.status === 'queued'
  const proposal = task.status === 'review' ? task.proposal : undefined
  const prerequisite =
    task.noChanges &&
    task.status === 'review' &&
    state.tasks.some((other) => other.status === 'queued' && other.dependsOn.includes(task.id))
  const resumable =
    task.status === 'review' ||
    task.status === 'failed' ||
    task.status === 'cancelled' ||
    (task.status === 'done' &&
      task.noChanges &&
      task.tree &&
      !task.cleanup &&
      !state.tasks.some((other) => other.dependsOn.includes(task.id)))
  const planned = !!proposal?.length && !task.planError
  const reviewable =
    task.mode === 'accept-edits' &&
    !active &&
    !task.superseded &&
    !task.cleanup &&
    !!(task.tree || task.changes) &&
    task.changes?.files !== 0
  // Any new turn or status makes an open review stale, so it closes itself.
  const revision = [task.status, task.turns.length, task.turns.at(-1)?.endedAt].join(':')
  const waiting =
    task.status === 'queued'
      ? task.dependsOn.flatMap(
          (id) => state.tasks.find((item) => item.id === id && item.status !== 'done') ?? [],
        )
      : []
  const leaveReview = useCallback(() => setReviewing(''), [])

  const [editing, setEditing] = useState(false)
  const [moved, setMoved] = useState(false)
  const editButton = useRef<HTMLButtonElement>(null)
  const wasEditing = useRef(false)
  useEffect(() => {
    // The button can't take focus until the save has settled.
    if (!editing && busy) return
    if (wasEditing.current && !editing) editButton.current?.focus({ preventScroll: true })
    wasEditing.current = editing
  }, [editing, busy])
  const queued = task.status === 'queued'
  // Only untouched standalone work can change hands. Swarm and chat work is pinned.
  const editable =
    queued &&
    !task.message &&
    !task.workers &&
    task.dependsOn.length === 0 &&
    !task.tree &&
    task.turns.length === 1
  const editorOpen = editing && editable
  const holding = [state.paused && 'The queue', agent?.paused && agent.name].filter(Boolean)
  const queueNote = [
    moved && 'Moved to the front.',
    holding.length > 0 && `${holding.join(' and ')} ${holding.length > 1 ? 'are' : 'is'} paused.`,
  ]
    .filter(Boolean)
    .join(' ')

  if (reviewable && reviewing === revision)
    return (
      <Review
        key={revision}
        task={task}
        project={state.projects.find((item) => item.id === task.project)}
        demo={state.demo}
        onBack={leaveReview}
      />
    )

  return (
    <>
      <h2 className="inspector-title">{task.title}</h2>
      <button type="button" className="identity" onClick={() => onFocus({ kind: 'account', id: task.agent })}>
        <Avatar profiles={state.profiles} id={task.agent} />
        <b>{agent?.name ?? 'Removed account'}</b>
        <span>
          {modelOf(task)}
          {task.effort && ' · ' + task.effort}
          {task.access === 'full' && ' · Full access'}
        </span>
      </button>
      {task.superseded && <p className="quiet">A newer reply replaced this one.</p>}

      <Problem>{errorOf(task)}</Problem>

      {waiting.length > 0 && (
        <Section title="Waiting for">
          <ul className="waiting-for">
            {waiting.map((item) => (
              <li key={item.id}>
                <button type="button" onClick={() => onFocus({ kind: 'task', id: item.id })}>
                  <StatusIcon task={item} />
                  <span>{item.title}</span>
                </button>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {planned && proposal && <PlanReview key={revision} state={state} task={task} proposal={proposal} />}

      {(task.changes || reviewable) && (
        <Section title="Changes">
          {task.changes && (
            <p className="change-line">
              {task.changes.files > 0 ? <Changes value={task.changes} /> : <span>No file changes</span>}
              {task.changes.files > 0 && (
                <span>
                  {task.changes.files} {task.changes.files === 1 ? 'file' : 'files'}
                </span>
              )}
            </p>
          )}
          {reviewable && (
            <button
              type="button"
              className={'button big' + (task.status === 'review' ? ' primary' : '')}
              onClick={() => setReviewing(revision)}
            >
              <FileDiff size={17} aria-hidden="true" />
              {task.status === 'review' ? 'Review changes' : 'View changes'}
            </button>
          )}
          {task.commit && task.status === 'done' && (
            <p className="merged">
              <GitMerge size={16} aria-hidden="true" />
              Merged <span className="mono">{task.commit.slice(0, 7)}</span>
            </p>
          )}
        </Section>
      )}

      {editorOpen && (
        <QueuedEditor
          state={state}
          task={task}
          busy={!!busy}
          error={error}
          onCancel={() => setEditing(false)}
          onSave={(worker, prompt) =>
            void run('reassign', async () => {
              await call('reassign', { id: task.id, ...worker, prompt })
              setEditing(false)
            })
          }
        />
      )}
      {editing && !editable && !busy && !error && (
        <p className="warn" role="status">
          This task left the queue. Your edits weren’t saved.
        </p>
      )}

      {(editorOpen ? [] : task.turns).map((turn, index) => (
        <section className="turn" key={index}>
          <p className="turn-prompt">{turn.prompt}</p>
          {turn.text &&
            ((task.workers?.length ?? 0) > 1 || task.proposal?.length || task.planError ? (
              // A swarm lead answers in JSON. The proposed plan is the readable version.
              <details className="raw">
                <summary>Original reply</summary>
                <p className="output mono">{turn.text}</p>
              </details>
            ) : (
              <Prose text={turn.text} />
            ))}
          {turn.error && turn.error !== errorOf(task) && <Problem>{turn.error}</Problem>}
          {!!turn.events?.length && (
            <details className="raw">
              <summary>Activity ({turn.events.length})</summary>
              <ol className="events" tabIndex={0} aria-label="Activity">
                {turn.events.map((event, row) => (
                  <li key={row}>{event}</li>
                ))}
              </ol>
            </details>
          )}
          {turn.startedAt != null && (
            <p className="turn-meta">
              {turn.endedAt == null && task.status === 'running' ? (
                <span className="live-text">{task.activity || 'Working…'}</span>
              ) : (
                <span>{turn.model || 'CLI default'}</span>
              )}
              {(turn.endedAt != null || task.status === 'running') && <Elapsed turn={turn} />}
            </p>
          )}
        </section>
      ))}

      {resumable && !task.message && !task.superseded && (
        <FollowUp task={task} separate={!!agent && isSeparate(agent)} windows={agent?.runner === 'windows'} />
      )}
      {task.message && !task.superseded && <p className="quiet">Continue this conversation in Chat.</p>}

      {task.turns.some((turn) => turn.startedAt) && (
        <Section title="Tokens">
          <UsageTable turns={task.turns} />
        </Section>
      )}

      <Checkout state={state} task={task} />

      {!editorOpen && <Problem>{error}</Problem>}
      {queued && !editorOpen && queueNote && (
        <p className={holding.length ? 'warn' : 'quiet'} role="status">
          {queueNote}
        </p>
      )}
      {queued && !task.message && !editorOpen && (
        <div className="queue-actions">
          <button
            type="button"
            className="button"
            title="Starts before other queued tasks, once it’s ready"
            disabled={!!busy}
            onClick={() =>
              void run('prioritize', async () => {
                setMoved(false)
                await call('prioritize', { id: task.id })
                setMoved(true)
              })
            }
          >
            {busy === 'prioritize' ? <Spinner /> : <ListStart size={16} aria-hidden="true" />}
            Run next
          </button>
          {editable && (
            <button
              ref={editButton}
              type="button"
              className="button"
              disabled={!!busy}
              onClick={() => setEditing(true)}
            >
              <Pencil size={15} aria-hidden="true" />
              Edit task
            </button>
          )}
        </div>
      )}
      {active && !editorOpen && (
        <button
          type="button"
          className="button"
          disabled={!!busy}
          onClick={() => void run('cancel', () => call('cancel', { id: task.id }))}
        >
          {busy === 'cancel' ? <Spinner /> : <CircleStop size={16} aria-hidden="true" />}
          {task.status === 'running' ? 'Stop task' : 'Remove from queue'}
        </button>
      )}
      {(task.status === 'review' || task.status === 'failed') &&
        (prerequisite && !confirming ? (
          <div className="actions">
            <button
              type="button"
              className="button primary"
              disabled={!!busy}
              onClick={() =>
                void run('continue', async () => {
                  const diff = await call<TurnDiff>('diff', { id: task.id })
                  if (!diff.unchanged) throw new Error('The checkout changed. Review it before continuing.')
                  await call('apply', { id: task.id })
                })
              }
            >
              {busy === 'continue' && <Spinner />}Continue dependent tasks
            </button>
            <button
              type="button"
              className="text-button"
              disabled={!!busy}
              onClick={() => setConfirming(true)}
            >
              Cancel dependent tasks
            </button>
          </div>
        ) : confirming ? (
          <div className="confirm">
            <p>
              {prerequisite
                ? 'Close this task and cancel dependent tasks?'
                : 'Close this task without merging its changes?'}
            </p>
            <div className="actions">
              <button type="button" className="button" onClick={() => setConfirming(false)}>
                Keep open
              </button>
              <button
                type="button"
                className="button primary"
                disabled={!!busy}
                onClick={() => void run('finish', () => call('finish', { id: task.id }))}
              >
                {busy === 'finish' && <Spinner />}
                Close task
              </button>
            </div>
          </div>
        ) : reviewable ? (
          <button type="button" className="text-button" onClick={() => setConfirming(true)}>
            Close without merging
          </button>
        ) : (
          <button
            type="button"
            className="button"
            disabled={!!busy}
            onClick={() => void run('finish', () => call('finish', { id: task.id }))}
          >
            {busy === 'finish' ? <Spinner /> : <Check size={16} aria-hidden="true" />}
            {planned ? 'Dismiss plan' : 'Mark as done'}
          </button>
        ))}
    </>
  )
}

/** Hand queued work to another account, or reword it, before anything has run. */
function QueuedEditor(props: {
  state: State
  task: Task
  busy: boolean
  error: string
  onCancel: () => void
  onSave: (worker: Worker, prompt: string) => void
}) {
  const { state, task, busy, error, onCancel, onSave } = props
  const { profiles } = state
  const turn = lastTurn(task)
  const [worker, setWorker] = useState<Worker>({
    agent: task.agent,
    model: turn?.model ?? '',
    effort: task.effort,
  })
  const [prompt, setPrompt] = useState(turn?.prompt ?? '')
  const profile = profiles.find((item) => item.id === worker.agent)
  const valid = !!profile && isReady(profile) && prompt.trim() !== ''
  const save = () => {
    if (valid && !busy) onSave({ ...worker, model: worker.model.trim() }, prompt.trim())
  }
  return (
    <form
      className="queue-edit"
      aria-label="Edit queued task"
      onSubmit={(event) => {
        event.preventDefault()
        save()
      }}
      onKeyDown={(event) => {
        // Escape leaves the editor first, not the whole panel.
        if (event.key === 'Escape') {
          event.preventDefault()
          if (!busy) onCancel()
        } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
          event.preventDefault()
          save()
        }
      }}
    >
      <Select
        aria-label="Account"
        value={worker.agent}
        onChange={(event) => {
          const next = profiles.find((item) => item.id === event.target.value)
          if (!next) return
          // Model names belong to an account, so a new one starts on its own preference.
          const model = next.id === task.agent ? (turn?.model ?? '') : next.model
          setWorker({ agent: next.id, model, effort: worker.effort })
        }}
      >
        {!profile && (
          <option value={worker.agent} disabled>
            Removed account
          </option>
        )}
        {profiles.map((item) => (
          <option key={item.id} value={item.id} disabled={!isReady(item)}>
            {item.name}
            {!isReady(item) ? ' · Not ready' : item.paused ? ' · Paused' : ''}
          </option>
        ))}
      </Select>
      <WorkerRows
        profiles={profiles}
        workers={[worker]}
        named={false}
        onChange={(agent, value) => setWorker({ agent, ...value })}
      />
      <textarea
        className="input"
        autoFocus
        rows={6}
        maxLength={16000}
        aria-label="Instructions"
        value={prompt}
        onChange={(event) => setPrompt(event.target.value)}
      />
      {(!profile || !isReady(profile)) && (
        <p className="warn" role="status">
          Choose an account that’s signed in.
        </p>
      )}
      {profile?.paused && isReady(profile) && (
        <p className="warn" role="status">
          {profile.name} is paused. This will wait.
        </p>
      )}
      <Problem>{error}</Problem>
      <div className="actions">
        <button type="button" className="button" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
        <button className="button primary" disabled={!valid || busy}>
          {busy && <Spinner />}
          Save
        </button>
      </div>
    </form>
  )
}

function FollowUp({ task, separate, windows }: { task: Task; separate: boolean; windows: boolean }) {
  const [text, setText] = useState('')
  const { busy, error, run } = useAction()
  const [asking, setAsking] = useState(false)
  const full = task.access === 'full'
  const follow = () =>
    void run('follow', async () => {
      setAsking(false)
      await call('follow', {
        id: task.id,
        ...(text.trim() ? { prompt: text.trim() } : {}),
        ...(full ? { confirmedFullAccess: true } : {}),
      })
      setText('')
    })
  // Full access is granted one turn at a time, never carried over.
  const send = () => (full ? setAsking(true) : follow())
  return (
    <form
      className="follow"
      onSubmit={(event) => {
        event.preventDefault()
        if (text.trim()) send()
      }}
    >
      <textarea
        rows={2}
        maxLength={16000}
        aria-label="Follow-up instructions"
        placeholder="Ask for a change"
        value={text}
        onChange={(event) => {
          setText(event.target.value)
          setAsking(false)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && text.trim()) {
            event.preventDefault()
            send()
          }
        }}
      />
      {asking && (
        <div className="permission" role="group" aria-label="Full access">
          <p>
            Allow full access for this turn? The agent won’t ask before acting.
            {separate && ' A separate account isn’t a security sandbox.'}
            {windows &&
              ' It runs with its Windows user’s permissions and can read and write that user’s files and use the network.'}
          </p>
          <button type="button" className="button" autoFocus onClick={() => setAsking(false)}>
            Cancel
          </button>
          <button type="button" className="button primary" disabled={!!busy} onClick={follow}>
            Allow and send
          </button>
        </div>
      )}
      <div hidden={asking}>
        {((task.status !== 'review' && task.status !== 'done') || task.planError) && (
          <button type="button" className="button" disabled={!!busy} onClick={send}>
            <RotateCcw size={15} aria-hidden="true" />
            {text.trim() ? 'Retry with this' : 'Retry'}
          </button>
        )}
        <button className="send" aria-label="Send follow-up" disabled={!!busy || !text.trim()}>
          {busy ? <Spinner /> : <ArrowUp size={17} />}
        </button>
      </div>
      <Problem>{error}</Problem>
    </form>
  )
}

/** Holds back one account's queue. The switch in the top bar holds back everyone's. */
function WorkerDispatch({ state, profile }: { state: State; profile: Profile }) {
  const { busy, error, run } = useAction()
  const paused = !!profile.paused
  const running = state.tasks.some((task) => task.agent === profile.id && task.status === 'running')
  const note = paused
    ? running
      ? 'The running turn will finish.'
      : 'New tasks will wait in the queue.'
    : state.paused
      ? 'The whole queue is paused.'
      : 'Pausing lets running turns finish.'
  return (
    <>
      <div className="queue-worker">
        <div role="status">
          <b className={paused ? 'warn' : undefined}>{paused ? 'Paused' : 'Accepting tasks'}</b>
          <small>{note}</small>
        </div>
        <button
          type="button"
          className="button"
          aria-label={(paused ? 'Resume ' : 'Pause ') + profile.name}
          disabled={!!busy}
          onClick={() =>
            void run('worker-pause', () => call('worker-pause', { id: profile.id, paused: !paused }))
          }
        >
          {busy ? (
            <Spinner />
          ) : paused ? (
            <Play size={15} aria-hidden="true" />
          ) : (
            <Pause size={15} aria-hidden="true" />
          )}
          {paused ? 'Resume' : 'Pause'}
        </button>
      </div>
      <Problem>{error}</Problem>
    </>
  )
}

function AccountDetails({
  state,
  profile,
  onEdit,
  onLocal,
  onAddPrivate,
}: {
  state: State
  profile: Profile
  onEdit: () => void
  onLocal: () => void
  onAddPrivate: () => void
}) {
  const { busy, error, run } = useAction()
  const now = useNow(30_000)
  const tasks = state.tasks.filter((task) => task.agent === profile.id)
  return (
    <>
      <div className="account-head">
        <Avatar profiles={state.profiles} id={profile.id} large />
        <div>
          <h2 className="inspector-title">{profile.name}</h2>
          <p>{[profile.plan, runnerName(profile.runner, state.edition)].filter(Boolean).join(' · ')}</p>
        </div>
        <button type="button" className="icon-button" aria-label={'Edit ' + profile.name} onClick={onEdit}>
          <Pencil size={16} />
        </button>
      </div>

      <WorkerDispatch state={state} profile={profile} />

      <Connect profile={profile} demo={state.demo} onLocal={onLocal} />
      {profile.runner === 'docker' && !state.demo && (
        <button type="button" className="text-button" onClick={onAddPrivate}>
          Add an account without Docker
        </button>
      )}

      <Section
        title="Reported quota"
        aside={profile.checkedAt && 'Refreshed ' + since(profile.checkedAt, now)}
      >
        {profile.quota ? (
          <pre className="quota">{profile.quota}</pre>
        ) : (
          !profile.quotaError && <p className="quiet">Unavailable</p>
        )}
        <Problem>{profile.quotaError}</Problem>
      </Section>

      <Section title="Tokens, all projects">
        <UsageTable turns={tasks.flatMap((task) => task.turns)} />
      </Section>

      {profile.models.length > 0 && (
        <Section title="Models">
          <ul className="models">
            {profile.models.map((model) => (
              <li key={model}>
                {model}
                {model === profile.model && <small>Preferred</small>}
              </li>
            ))}
          </ul>
        </Section>
      )}

      {profile.runner === 'docker' && !state.demo && (
        <>
          <Problem>{error}</Problem>
          <button
            type="button"
            className="button"
            title="Your sign-in is kept"
            disabled={!!busy}
            onClick={() => void run('stop', () => call('stop', { id: profile.id }))}
          >
            {busy ? <Spinner /> : <Power size={16} aria-hidden="true" />}
            Stop container
          </button>
        </>
      )}
    </>
  )
}

function UsageDetails(props: { state: State; project: Project; onFocus: (focus: Focus) => void }) {
  const { state, project, onFocus } = props
  const now = useNow(30_000)
  const tasks = state.tasks.filter((task) => task.project === project.id)
  const rows = state.profiles
    .map((profile) => ({ profile, total: tokensOf(tasks.filter((task) => task.agent === profile.id)).total }))
    .sort((a, b) => (b.total ?? -1) - (a.total ?? -1))
  const most = Math.max(1, ...rows.map((row) => row.total ?? 0))
  return (
    <>
      <h2 className="inspector-title">{project.name}</h2>
      <UsageTable turns={tasks.flatMap((task) => task.turns)} />
      <Section title="By account">
        <div className="shares">
          {rows.map(({ profile, total }) => (
            <button
              key={profile.id}
              type="button"
              onClick={() => onFocus({ kind: 'account', id: profile.id })}
            >
              <Avatar profiles={state.profiles} id={profile.id} />
              <span>{profile.name}</span>
              <b className="mono">{total == null ? '—' : compact(total)}</b>
              <i aria-hidden="true">
                <u style={{ width: ((total ?? 0) / most) * 100 + '%' }} />
              </i>
            </button>
          ))}
        </div>
      </Section>
      {state.profiles.some((profile) => profile.quota) && (
        <Section title="Reported quota">
          {state.profiles.map(
            (profile) =>
              profile.quota && (
                <div key={profile.id} className="quota-row">
                  <p>
                    <b>{profile.name}</b>
                    {profile.checkedAt && <small>{since(profile.checkedAt, now)}</small>}
                  </p>
                  <pre className="quota">{profile.quota}</pre>
                </div>
              ),
          )}
        </Section>
      )}
    </>
  )
}
