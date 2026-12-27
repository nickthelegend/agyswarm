import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, GitMerge, Play, RefreshCw, Trash2 } from 'lucide-react'
import type { PlanItem, Project, State, Task } from '../src/model.js'
import type { TurnDiff } from '../src/worktrees.js'
import { call, useAction } from './api.js'
import { Diff } from './diff.js'
import { Avatar, CopyLine, Problem, Section, Select, Spinner } from './ui.js'

/** Merging is only offered beside the exact diff the server just returned. */
export function Review(props: { task: Task; project?: Project; demo: boolean; onBack: () => void }) {
  const { task, project, demo, onBack } = props
  const [diff, setDiff] = useState<TurnDiff>()
  const [confirming, setConfirming] = useState(false)
  const { busy, error, run } = useAction()
  const back = useRef<HTMLButtonElement>(null)
  const target = task.tree?.sourceBranch ?? project?.branch ?? 'the source branch'
  const projectId = project?.id

  const load = useCallback(
    () =>
      run('diff', async () => {
        setConfirming(false)
        setDiff(undefined)
        const next = await call<TurnDiff>('diff', { id: task.id })
        // Know whether the source is clean before offering to merge into it.
        if (projectId && !demo) await call('inspect', { id: projectId }).catch(() => undefined)
        setDiff(next)
      }),
    [run, task.id, projectId, demo],
  )
  useEffect(() => {
    back.current?.focus({ preventScroll: true })
    void load()
  }, [load])
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('dialog[open]')) return
      event.preventDefault()
      if (confirming) setConfirming(false)
      else onBack()
    }
    addEventListener('keydown', onKey, true)
    return () => removeEventListener('keydown', onKey, true)
  }, [confirming, onBack])

  const mergeable = task.status === 'review' && !task.superseded && !!diff?.files.length
  const count = diff?.files.length ?? 0

  return (
    <div className="review">
      <div className="review-head">
        <button ref={back} type="button" className="icon-button" aria-label="Back to task" onClick={onBack}>
          <ArrowLeft size={18} />
        </button>
        <h2>{task.title}</h2>
        <button
          type="button"
          className="icon-button"
          aria-label="Reload changes"
          title="Reload changes"
          disabled={!!busy}
          onClick={() => void load()}
        >
          <RefreshCw size={16} />
        </button>
      </div>

      {!diff && busy === 'diff' && (
        <p className="review-wait" role="status">
          <Spinner /> Loading changes
        </p>
      )}
      {!diff && !busy && (
        <div className="review-failed">
          <Problem>{error}</Problem>
          <button type="button" className="button" onClick={() => void load()}>
            Try again
          </button>
        </div>
      )}
      {diff && !count && <p className="review-wait">No file changes</p>}
      {diff?.truncated && (
        <div className="review-cut">
          <p className="warn">This preview is cut short. Read the rest in the checkout before merging.</p>
          {task.tree && !task.cleanup && <CopyLine text={task.tree.dir} label="checkout path" />}
        </div>
      )}
      {diff && count > 0 && <Diff diff={diff} />}

      {mergeable && (
        <footer className="review-foot">
          <Problem>{error}</Problem>
          {project?.dirty ? (
            <div className="review-ask">
              <p className="warn">Commit or stash your changes in {project.name} first.</p>
              <button
                type="button"
                className="button"
                disabled={!!busy}
                onClick={() => void run('inspect', () => call('inspect', { id: project.id }))}
              >
                {busy === 'inspect' && <Spinner />}
                Check again
              </button>
            </div>
          ) : confirming ? (
            <div className="review-ask">
              <p>
                Commit {count} {count === 1 ? 'file' : 'files'} and merge into{' '}
                <b className="mono">{target}</b>?
              </p>
              <div className="actions">
                <button
                  type="button"
                  className="button"
                  autoFocus
                  disabled={!!busy}
                  onClick={() => setConfirming(false)}
                >
                  Not yet
                </button>
                <button
                  type="button"
                  className="button primary"
                  disabled={!!busy}
                  onClick={() => void run('apply', () => call('apply', { id: task.id }))}
                >
                  {busy === 'apply' && <Spinner />}
                  Commit and merge
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className="button primary big"
              disabled={!!busy}
              onClick={() => setConfirming(true)}
            >
              <GitMerge size={17} aria-hidden="true" />
              Merge into {target}
            </button>
          )}
        </footer>
      )}
    </div>
  )
}

/** Where the work lives on disk, and the way to tidy it up afterwards. */
export function Checkout({ state, task }: { state: State; task: Task }) {
  const { busy, error, run } = useAction()
  const { tree } = task
  if (!tree || (task.message && task.mode !== 'accept-edits')) return null
  const native = state.profiles.find((profile) => profile.id === task.agent)?.runner === 'native'
  // A coding chat may still build on its checkout, so only standalone tasks offer removal.
  const removable =
    !task.message &&
    task.status === 'done' &&
    task.mode === 'accept-edits' &&
    native &&
    tree.kind !== 'clone' &&
    !task.cleanup
  return (
    <Section title="Checkout">
      {task.cleanup ? (
        <p className="quiet">Removed. The branch is kept.</p>
      ) : (
        <CopyLine text={tree.dir} label="path" />
      )}
      <CopyLine text={tree.branch} label="branch name" />
      {removable && (
        <button
          type="button"
          className="button"
          title="The branch is kept"
          disabled={!!busy}
          onClick={() => void run('cleanup', () => call('cleanup', { id: task.id }))}
        >
          {busy ? <Spinner /> : <Trash2 size={16} aria-hidden="true" />}
          Remove checkout, keep branch
        </button>
      )}
      <Problem>{error}</Problem>
    </Section>
  )
}

/** The operator can reassign work and edit instructions. Models stay pinned to each worker. */
export function PlanReview({ state, task, proposal }: { state: State; task: Task; proposal: PlanItem[] }) {
  const [items, setItems] = useState(proposal)
  const { busy, error, run } = useAction()
  const workers = task.workers ?? []
  const nameOf = (id: string) =>
    state.profiles.find((profile) => profile.id === id)?.name ?? 'Removed account'
  const change = (id: string, next: Partial<PlanItem>) =>
    setItems((list) => list.map((item) => (item.id === id ? { ...item, ...next } : item)))

  return (
    <Section title="Proposed plan">
      <ol className="plan">
        {items.map((item) => (
          <li key={item.id}>
            <details>
              <summary>
                <Avatar profiles={state.profiles} id={item.agent} />
                <span>
                  <b>{item.title}</b>
                  <small>
                    {nameOf(item.agent)} · {item.model || 'CLI default'}
                    {item.effort && ' · ' + item.effort}
                  </small>
                  {item.dependsOn.length > 0 && (
                    <small>
                      After{' '}
                      {item.dependsOn
                        .map((id) => items.find((other) => other.id === id)?.title ?? id)
                        .join(', ')}
                    </small>
                  )}
                </span>
              </summary>
              <div className="plan-edit">
                {workers.length > 1 && (
                  <Select
                    aria-label={'Account for ' + item.title}
                    value={item.agent}
                    onChange={(event) => {
                      const worker = workers.find((option) => option.agent === event.target.value)
                      if (worker) change(item.id, worker)
                    }}
                  >
                    {workers.map((worker) => (
                      <option key={worker.agent} value={worker.agent}>
                        {nameOf(worker.agent)} · {worker.model || 'CLI default'}
                      </option>
                    ))}
                  </Select>
                )}
                <textarea
                  className="input"
                  rows={6}
                  maxLength={16000}
                  aria-label={'Instructions for ' + item.title}
                  value={item.prompt}
                  onChange={(event) => change(item.id, { prompt: event.target.value })}
                />
              </div>
            </details>
          </li>
        ))}
      </ol>
      <Problem>{error}</Problem>
      <button
        type="button"
        className="button primary big"
        disabled={!!busy || items.some((item) => !item.prompt.trim())}
        onClick={() => void run('approve', () => call('approve', { id: task.id, tasks: items }))}
      >
        {busy ? <Spinner /> : <Play size={16} aria-hidden="true" />}
        Launch {items.length} {items.length === 1 ? 'task' : 'tasks'}
      </button>
    </Section>
  )
}
