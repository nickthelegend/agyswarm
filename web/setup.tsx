import { useId, useState } from 'react'
import type { ReactNode } from 'react'
import { ArrowRight, Check, MessageSquare, SquareKanban } from 'lucide-react'
import type { Project, State } from '../src/model.js'
import { AccountForm, Connect, ProjectForm } from './forms.js'
import { SystemCheck } from './health.js'
import { editionLabel, isReady } from './lib.js'
import { Mark } from './ui.js'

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

/** Signing in never leaves this page. Only a button here opens the workspace. */
export function Setup(props: {
  state: State
  project?: Project
  onProject: (project: Project) => void
  onEnter: (view: 'board' | 'thread') => void
}) {
  const { state, project, onProject, onEnter } = props
  const [adding, setAdding] = useState<'native' | 'private'>()
  const [selected, setSelected] = useState<string>()
  const local = state.profiles.find((profile) => profile.runner === 'native')
  const account = adding
    ? undefined
    : (state.profiles.find((p) => p.id === selected) ??
      state.profiles.find(isReady) ??
      local ??
      state.profiles[0])
  const connected = !!account && isReady(account)
  const connectedId = useId()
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
                  <span>Not ready to sign in?</span>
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
                    setSelected(profile.id)
                    setAdding(undefined)
                  }}
                />
                {adding && (
                  <button type="button" className="text-button" onClick={() => setAdding(undefined)}>
                    Back to sign-in
                  </button>
                )}
              </>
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
