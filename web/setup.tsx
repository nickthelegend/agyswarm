import type { ReactNode } from 'react'
import { ArrowRight, Check } from 'lucide-react'
import type { Project, State } from '../src/model.js'
import { AccountForm, Connect, ProjectForm } from './forms.js'
import { SystemCheck } from './health.js'
import { isReady } from './lib.js'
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

function Step(props: { number: number; title: string; done?: string; open: boolean; children: ReactNode }) {
  const { number, title, done, open, children } = props
  return (
    <li className={'step' + (done ? ' done' : open ? ' open' : '')} aria-current={open ? 'step' : undefined}>
      <div className="step-head">
        <span className="step-number">{done ? <Check size={15} aria-label="Done" /> : number}</span>
        <h2>{title}</h2>
        {done && <span className="step-value">{done}</span>}
      </div>
      {open && <div className="step-body">{children}</div>}
    </li>
  )
}

export function Setup(props: { state: State; onProject: (project: Project) => void; onSkip: () => void }) {
  const { state, onProject, onSkip } = props
  const project = state.projects[0]
  const account = state.profiles.find(isReady) ?? state.profiles[0]
  return (
    <main className="setup">
      <Threads />
      <div className="setup-body">
        <Mark size={52} />
        <h1>Welcome to AgySwarm</h1>
        <ol className="steps">
          <Step number={1} title="Open a Git repository" done={project?.name} open={!project}>
            <ProjectForm onDone={onProject} />
          </Step>
          <Step
            number={2}
            title={account ? 'Sign in to ' + account.name : 'Add an Antigravity account'}
            done={account && isReady(account) ? 'Signed in' : undefined}
            open={!!project && !(account && isReady(account))}
          >
            {account ? (
              <>
                <Connect profile={account} demo={state.demo} />
                <button type="button" className="text-button" onClick={onSkip}>
                  Go to the board <ArrowRight size={15} aria-hidden="true" />
                </button>
              </>
            ) : (
              <AccountForm profiles={state.profiles} demo={state.demo} onDone={() => undefined} />
            )}
          </Step>
        </ol>
        <SystemCheck className="text-button" profiles={state.profiles} demo={state.demo} />
      </div>
    </main>
  )
}
