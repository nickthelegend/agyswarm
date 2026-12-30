import { useEffect, useId, useState } from 'react'
import { ArrowUp, Code, Plus, Telescope, Waypoints } from 'lucide-react'
import type { Profile, Project, State, Task, Worker } from '../src/model.js'
import { efforts } from '../src/model.js'
import { describeModel } from '../src/catalog.js'
import { call, useAction } from './api.js'
import { isReady } from './lib.js'
import { Avatar, ModelField, Problem, Select, Spinner } from './ui.js'

type Strategy = 'task' | 'plan' | 'swarm'
const strategies = [
  { id: 'task', label: 'Code', icon: Code, note: 'One session, in its own checkout.', action: 'Start task' },
  {
    id: 'plan',
    label: 'Research',
    icon: Telescope,
    note: 'One session, no code changes.',
    action: 'Start research',
  },
  {
    id: 'swarm',
    label: 'Swarm',
    icon: Waypoints,
    note: 'The lead splits the work. You approve it.',
    action: 'Draft plan',
  },
] as const

type Choice = { model: string; effort: string }
export type WorkerOptions = Record<string, Choice | undefined>

const labelFor = (option: string) =>
  option ? option[0].toUpperCase() + option.slice(1) + ' effort' : 'Default effort'

/**
 * What the effort selector may offer for a model. `fixed` means the slug
 * already encodes effort (sent effort is always ''); `options === null` means
 * the model is unknown/custom and keeps the full set of effort choices.
 */
function effortChoices(model: string): { fixed?: string; options: string[] | null } {
  const info = describeModel(model.trim())
  if (info?.fixed) return { fixed: info.fixed, options: [''] }
  if (info?.efforts) {
    const allowed = info.efforts
    return { options: allowed.includes('') ? allowed : ['', ...allowed] }
  }
  return { options: null }
}

/** Drop an effort the chosen model can't honour, keeping valid ones intact. */
function normalizeEffort(model: string, effort: string): string {
  const { fixed, options } = effortChoices(model)
  if (fixed) return ''
  if (options === null) return effort
  return options.includes(effort) ? effort : ''
}

/** Each account starts on its preferred model until someone picks another. */
export const workersFor = (profiles: Profile[], ids: string[], options: WorkerOptions): Worker[] =>
  ids.flatMap((id) => {
    const profile = profiles.find((item) => item.id === id)
    if (!profile) return []
    const base = { agent: id, model: profile.model, effort: '', ...options[id] }
    return [{ ...base, effort: normalizeEffort(base.model, base.effort) }]
  })

export function WorkerRows(props: {
  profiles: Profile[]
  workers: Worker[]
  named: boolean
  onChange: (agent: string, value: Choice) => void
}) {
  const { profiles, workers, named, onChange } = props

  // Workers may arrive from the queue editor with efforts left stale by a model
  // (agent) change; nudge the parent back to a valid choice. Idempotent: once
  // normalized the value is stable, so this can't loop.
  useEffect(() => {
    for (const { agent, model, effort } of workers) {
      const next = normalizeEffort(model, effort)
      if (next !== effort) onChange(agent, { model, effort: next })
    }
  }, [workers, onChange])

  return (
    <div className="workers">
      {workers.map(({ agent, model, effort }) => {
        const profile = profiles.find((item) => item.id === agent)
        if (!profile) return null
        const { fixed, options } = effortChoices(model)
        return (
          <div key={agent} className="worker">
            {named && <span className="worker-name">{profile.name}</span>}
            <ModelField
              label={'Model for ' + profile.name}
              models={profile.models}
              value={model}
              onChange={(next) => onChange(agent, { model: next, effort: normalizeEffort(next, effort) })}
            />
            <Select
              aria-label={'Effort for ' + profile.name}
              value={fixed ? '' : effort}
              disabled={!!fixed || options?.length === 1}
              onChange={(event) => onChange(agent, { model, effort: event.target.value })}
            >
              {fixed ? (
                <option value="">{fixed[0].toUpperCase() + fixed.slice(1) + ' (fixed)'}</option>
              ) : (
                (options ?? efforts).map((option) => (
                  <option key={option} value={option}>
                    {labelFor(option)}
                  </option>
                ))
              )}
            </Select>
          </div>
        )
      })}
    </div>
  )
}

// Closing the dialog shouldn't cost anyone a half-written prompt.
let draft = ''

export function Launch(props: {
  state: State
  project: Project
  agent?: string
  onAddAccount: () => void
  onDone: (task: Task) => void
}) {
  const { state, project, agent, onAddAccount, onDone } = props
  const { profiles, tasks } = state
  const [prompt, setPrompt] = useState(draft)
  const [title, setTitle] = useState('')
  const [strategy, setStrategy] = useState<Strategy>('task')
  const [chosen, setChosen] = useState<string[]>(() => {
    const busy = new Set(tasks.filter((task) => task.status === 'running').map((task) => task.agent))
    const best =
      profiles.find((profile) => profile.id === agent) ??
      profiles.find((profile) => isReady(profile) && !busy.has(profile.id)) ??
      profiles.find(isReady) ??
      profiles[0]
    return best ? [best.id] : []
  })
  const [options, setOptions] = useState<WorkerOptions>({})
  const { busy, error, run } = useAction()
  const id = useId()

  const swarm = strategy === 'swarm'
  const current = strategies.find((item) => item.id === strategy) ?? strategies[0]
  const workers = workersFor(profiles, swarm ? chosen : chosen.slice(0, 1), options)
  const valid = prompt.trim() !== '' && (swarm ? workers.length > 1 : workers.length === 1)

  const choose = (agentId: string) =>
    setChosen((list) => {
      if (!swarm) return [agentId]
      return list.includes(agentId) ? list.filter((item) => item !== agentId) : [...list, agentId]
    })
  const submit = () => {
    if (!valid) return
    void run('launch', async () => {
      const task = await call<Task>('launch', {
        project: project.id,
        prompt: prompt.trim(),
        ...(title.trim() ? { title: title.trim() } : {}),
        workers: workers.map((worker) => ({ ...worker, model: worker.model.trim() })),
        strategy,
      })
      draft = ''
      setPrompt('')
      setTitle('')
      onDone(task)
    })
  }

  return (
    <form
      className="launch"
      onSubmit={(event) => {
        event.preventDefault()
        submit()
      }}
    >
      <div className="prompt">
        <label className="sr" htmlFor={id + 'prompt'}>
          What should be done
        </label>
        <textarea
          id={id + 'prompt'}
          autoFocus
          rows={4}
          maxLength={16000}
          placeholder={
            swarm
              ? 'Describe the goal'
              : strategy === 'plan'
                ? 'Ask about this codebase'
                : 'Describe the change'
          }
          value={prompt}
          onChange={(event) => {
            draft = event.target.value
            setPrompt(event.target.value)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
              event.preventDefault()
              submit()
            }
          }}
        />
        <input
          className="title-input"
          aria-label="Title, optional"
          placeholder="Title (optional)"
          maxLength={120}
          value={title}
          onChange={(event) => setTitle(event.target.value)}
        />
      </div>

      <div className="strategy">
        <div className="segments" role="group" aria-label="Kind of work">
          {strategies.map(({ id: value, label, icon: Icon }) => (
            <button
              key={value}
              type="button"
              aria-pressed={strategy === value}
              onClick={() => setStrategy(value)}
            >
              <Icon size={16} aria-hidden="true" />
              {label}
            </button>
          ))}
        </div>
        <p>{current.note}</p>
      </div>

      <div className="crew" role="group" aria-label={swarm ? 'Accounts in this swarm' : 'Account'}>
        {profiles.map((profile) => {
          const position = workers.findIndex((worker) => worker.agent === profile.id)
          return (
            <button
              key={profile.id}
              type="button"
              aria-pressed={position >= 0}
              onClick={() => choose(profile.id)}
            >
              <Avatar profiles={profiles} id={profile.id} />
              {profile.name}
              {swarm && position === 0 && <small>Lead</small>}
              {!isReady(profile) && <small className="warn">Not signed in</small>}
            </button>
          )
        })}
        <button type="button" className="add" onClick={onAddAccount}>
          <Plus size={16} aria-hidden="true" />
          Account
        </button>
      </div>

      {workers.length > 0 && (
        <WorkerRows
          profiles={profiles}
          workers={workers}
          named={swarm}
          onChange={(agentId, value) => setOptions((all) => ({ ...all, [agentId]: value }))}
        />
      )}

      <Problem>{error}</Problem>
      <footer>
        <p>
          {swarm && workers.length < 2
            ? 'Choose at least two accounts.'
            : state.paused
              ? 'The queue is paused. This will wait.'
              : ''}
        </p>
        <button className="button primary big" disabled={!valid || !!busy}>
          {busy ? <Spinner /> : <ArrowUp size={17} aria-hidden="true" />}
          {current.action}
        </button>
      </footer>
    </form>
  )
}
