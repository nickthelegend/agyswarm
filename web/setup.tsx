import { useId, useState } from 'react'
import type { ReactNode } from 'react'
import { ArrowRight, Check, MessageSquare, SquareKanban } from 'lucide-react'
import type { Project, State } from '../src/model.js'
import { AccountForm, Connect, ProjectForm } from './forms.js'
import { SystemCheck } from './health.js'
import { editionLabel, isReady } from './lib.js'
import { Mark, Select } from './ui.js'

/* Loom's warp, gathered: many threads fall into one. */
const threads = Array.from({ length: 45 }, (_, i) => {
  const x = 600 + (i - 22) * 46
  return `M${x} 0C${x} 190 600 110 600 300`
})
const travelling = [5, 14, 20, 27, 33, 41]

function Threads() {
  return (
    <svg
      className="threads"
      viewBox="0 0 1200 300"
      preserveAspectRatio="xMidYMax slice"
      fill="none"
      aria-hidden="true"
    >
      {threads.map((path) => (
        <path key={path} d={path} />
      ))}
      {travelling.map((index, order) => (
        <path
          key={index}
          className="traveller"
          d={threads[index]}
          pathLength={1}
          style={{ animationDelay: order * -1.7 + 's' }}
        />
      ))}
    </svg>
  )
}

function Step(props: {
  number: number
  title: string
  titleId?: string
  done?: string
  open: boolean
  children: ReactNode
}) {
  const { number, title, titleId, done, open, children } = props
  return (
    <li
      className={'step' + (done ? ' done' : '') + (open ? ' open' : '')}
      aria-current={open ? 'step' : undefined}
    >
      <div className="step-head">
        <span className="step-number">{done ? <Check size={15} aria-label="Done" /> : number}</span>
        <h2 id={titleId}>{title}</h2>
        {done && <span className="step-value">{done}</span>}
      </div>
      {open && <div className="step-body">{children}</div>}
    </li>
  )
}

const modelCount = (count: number) =>
  count ? count + (count === 1 ? ' model' : ' models') : 'No models reported'

/* Only a worker ID is kept, so a reload resumes the same sign-in. Storage can be blocked in private browsing. */
const workerKey = (projectId: string) => 'agyswarm:setup-worker:' + projectId
const recallWorker = (projectId: string) => {
  try {
    return sessionStorage.getItem(workerKey(projectId)) ?? undefined
  } catch {
    return undefined
  }
}
const rememberWorker = (projectId: string, id: string) => {
  try {
    sessionStorage.setItem(workerKey(projectId), id)
  } catch {
    // Setup still works, it just can't resume after a reload.
  }
}

/** Signing in never leaves this page. Only a button here opens the workspace. */
export function Setup(props: {
  state: State
  project?: Project
  onProject: (project: Project) => void
  onEnter: (view: 'board' | 'thread') => void
}) {
  const { state, project, onProject, onEnter } = props
  const [adding, setAdding] = useState<'native' | 'private' | 'extra'>()
  const [selected, setSelected] = useState<string>()
  const wanted = selected ?? (state.edition && project ? recallWorker(project.id) : undefined)
  const choose = (id: string) => {
    setSelected(id)
    if (state.edition && project) rememberWorker(project.id, id)
  }
  const local = state.profiles.find((profile) => profile.runner === 'native')
  const account = adding
    ? undefined
    : (state.profiles.find((p) => p.id === wanted) ??
      state.profiles.find(isReady) ??
      local ??
      state.profiles[0])
  const connected = !!account && isReady(account)
  const connectedId = useId()
  const workerId = useId()
  const canSwitch = !!state.edition && state.profiles.length > 1
  return (
    <main className="setup">
      <Threads />
      <div className="setup-body">
        <Mark size={52} />
        <h1>Welcome to AgySwarm</h1>
        {state.edition && editionLabel[state.edition] && (
          <p className="setup-edition" data-testid="edition">
            {editionLabel[state.edition]}
          </p>
        )}
        <ol className="steps">
          <Step number={1} title="Open a Git repository" done={project?.name} open={!project}>
            <ProjectForm onDone={onProject} />
          </Step>
          <Step
            number={2}
            title={
              !account
                ? 'Add an Antigravity account'
                : connected
                  ? account.name + ' is connected'
                  : 'Sign in to ' + account.name
            }
            titleId={connectedId}
            done={connected ? modelCount(account.models.length) : undefined}
            open={!!project}
          >
            {connected ? (
              <>
                <div className="actions">
                  <button
                    type="button"
                    className="button primary big"
                    autoFocus
                    aria-describedby={connectedId}
                    onClick={() => onEnter('thread')}
                  >
                    <MessageSquare size={17} aria-hidden="true" />
                    Start chatting
                  </button>
                  <button type="button" className="button big" onClick={() => onEnter('board')}>
                    <SquareKanban size={17} aria-hidden="true" />
                    Open board
                  </button>
                </div>
                {state.edition && (
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => {
                      // Pin this worker, so Back returns to it.
                      setSelected(account.id)
                      setAdding('extra')
                    }}
                  >
                    Add another account
                  </button>
                )}
              </>
            ) : account ? (
              <>
                <Connect
                  key={account.id}
                  profile={account}
                  demo={state.demo}
                  onLocal={!local ? () => setAdding('native') : undefined}
                />
                {account.runner === 'docker' && (
                  <button type="button" className="text-button" onClick={() => setAdding('private')}>
                    Add an account without Docker
                  </button>
                )}
                <div className="setup-skip">
                  {!canSwitch && <span>Not ready to sign in?</span>}
                  <button type="button" className="text-button" onClick={() => onEnter('board')}>
                    Go to the board <ArrowRight size={15} aria-hidden="true" />
                  </button>
                </div>
              </>
            ) : (
              <>
                <AccountForm
                  profiles={state.profiles}
                  demo={state.demo}
                  edition={state.edition}
                  local={adding === 'native'}
                  withoutDocker={adding === 'private'}
                  onDone={(profile) => {
                    choose(profile.id)
                    setAdding(undefined)
                  }}
                />
                {adding && (
                  <button type="button" className="text-button" onClick={() => setAdding(undefined)}>
                    {adding === 'extra' ? 'Back' : 'Back to sign-in'}
                  </button>
                )}
              </>
            )}
            {canSwitch && account && (
              <div className="field">
                <label htmlFor={workerId}>Switch worker</label>
                <Select id={workerId} value={account.id} onChange={(event) => choose(event.target.value)}>
                  {state.profiles.map((profile) => (
                    <option key={profile.id} value={profile.id}>
                      {profile.name}
                    </option>
                  ))}
                </Select>
              </div>
            )}
          </Step>
        </ol>
        <SystemCheck
          className="text-button"
          profiles={state.profiles}
          demo={state.demo}
          desktop={state.desktop}
          edition={state.edition}
        />
      </div>
    </main>
  )
}
