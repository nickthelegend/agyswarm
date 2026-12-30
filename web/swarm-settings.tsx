import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { SlidersHorizontal } from 'lucide-react'
import type { Project, State } from '../src/model.js'
import { call, notify, useAction } from './api.js'
import { exact } from './lib.js'
import { Dialog, Problem, Select, Spinner } from './ui.js'
import './swarm-settings.css'

const MAX_INSTRUCTIONS = 4000
const MAX_WORKERS = 32

export function SwarmSettings({ state, project }: { state: State; project: Project }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const active = !!project.instructions || !!state.maxParallel
  return (
    <>
      <button
        type="button"
        className="icon-button"
        aria-label="Swarm settings"
        aria-haspopup="dialog"
        aria-describedby={active ? id : undefined}
        title="Swarm settings"
        onClick={() => setOpen(true)}
      >
        <span className="swarm-settings-icon">
          <SlidersHorizontal size={18} aria-hidden="true" />
          {active && <i aria-hidden="true" />}
        </span>
        {active && (
          <span id={id} hidden>
            Custom settings in use
          </span>
        )}
      </button>
      {open &&
        // Outside the toolbar, which lays out and restyles what it contains.
        createPortal(
          <Dialog title="Swarm settings" onClose={() => setOpen(false)}>
            <SettingsForm state={state} project={project} onClose={() => setOpen(false)} />
          </Dialog>,
          document.body,
        )}
    </>
  )
}

function SettingsForm({ state, project, onClose }: { state: State; project: Project; onClose: () => void }) {
  // Taken once on open. Polling never touches the draft, and the server can spot a stale save.
  const [opened] = useState(() => ({
    project: project.id,
    name: project.name,
    previousInstructions: project.instructions ?? '',
    previousMaxParallel: state.maxParallel ?? 0,
  }))
  const [instructions, setInstructions] = useState(opened.previousInstructions)
  const [maxParallel, setMaxParallel] = useState(opened.previousMaxParallel)
  const { busy, error, run } = useAction()
  const textarea = useRef<HTMLTextAreaElement>(null)
  const alive = useRef(true)
  const id = useId()
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const save = () =>
    run('save', async () => {
      await call('swarm-settings', {
        project: opened.project,
        instructions,
        maxParallel,
        previousInstructions: opened.previousInstructions,
        previousMaxParallel: opened.previousMaxParallel,
      })
      notify('Swarm settings saved.')
      // A save that outlives its dialog must not close one opened since.
      if (alive.current) onClose()
    })

  return (
    <form
      className="form swarm-settings"
      aria-busy={!!busy}
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      <div className="field">
        <div className="swarm-settings-head">
          <label htmlFor={id + 'instructions'}>Project instructions</label>
          <span title={opened.name}>{opened.name}</span>
        </div>
        <textarea
          ref={textarea}
          id={id + 'instructions'}
          className="input"
          aria-describedby={`${id}instructions-help ${id}count`}
          placeholder="Conventions, commands to run, things to avoid"
          maxLength={MAX_INSTRUCTIONS}
          readOnly={!!busy}
          value={instructions}
          onChange={(event) => setInstructions(event.target.value)}
        />
        <div className="swarm-settings-count">
          <span id={id + 'count'} className={instructions.length >= MAX_INSTRUCTIONS ? 'warn' : undefined}>
            {exact(instructions.length)} of {exact(MAX_INSTRUCTIONS)} characters
          </span>
          {instructions && !busy && (
            <button
              type="button"
              className="text-button"
              aria-label="Clear instructions"
              onClick={() => {
                setInstructions('')
                // The button goes away, so the field takes its focus.
                textarea.current?.focus()
              }}
            >
              Clear
            </button>
          )}
        </div>
        <p className="swarm-settings-help" id={id + 'instructions-help'}>
          Every new turn, even with Share context off. Never include secrets.
        </p>
      </div>

      <div className="field swarm-settings-workers">
        <div className="swarm-settings-head">
          <label htmlFor={id + 'workers'}>Parallel workers</label>
          <span>All projects</span>
        </div>
        <Select
          id={id + 'workers'}
          aria-describedby={id + 'workers-help'}
          disabled={!!busy}
          value={maxParallel}
          onChange={(event) => setMaxParallel(Number(event.target.value))}
        >
          <option value={0}>Automatic</option>
          {Array.from({ length: MAX_WORKERS }, (_, index) => (
            <option key={index + 1} value={index + 1}>
              {index + 1}
            </option>
          ))}
        </Select>
        <p className="swarm-settings-help" id={id + 'workers-help'}>
          Limits active workers. Running work won’t stop. Other limits still apply.
        </p>
      </div>

      <Problem>{error}</Problem>
      <div className="actions">
        <button type="button" className="button" onClick={onClose}>
          Cancel
        </button>
        {/* Stays focusable while busy, so the keyboard keeps its place. */}
        <button type="submit" className="button primary" aria-disabled={!!busy}>
          {busy && <Spinner />}
          Save settings
        </button>
      </div>
    </form>
  )
}
