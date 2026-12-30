import { useId } from 'react'
import { ChevronRight } from 'lucide-react'
import { HISTORY_LIMIT, previewHistory } from '../src/history.js'
import type { Project, State, Worker } from '../src/model.js'
import { nameOf } from './chat-actions.js'
import { exact } from './lib.js'
import { Avatar, Dialog } from './ui.js'
import './context-panel.css'

const EXCERPT = 160

function excerpt(text: string) {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > EXCERPT ? flat.slice(0, EXCERPT).trimEnd() + '…' : flat
}

function Switch(props: {
  label: string
  note: string
  checked: boolean
  autoFocus?: boolean
  onChange: (checked: boolean) => void
}) {
  const { label, note, checked, autoFocus, onChange } = props
  const noteId = useId()
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-describedby={noteId}
      aria-checked={checked}
      data-autofocus={autoFocus || undefined}
      className="chat-option chat-share"
      onClick={() => onChange(!checked)}
    >
      <span className="chat-option-name">
        {label}
        <small id={noteId}>{note}</small>
      </span>
      <i aria-hidden="true" />
    </button>
  )
}

/** What AgySwarm adds to the next message, account by account. */
export function ContextPanel(props: {
  state: State
  project: Project
  chat: string
  workers: Worker[]
  share: boolean
  fresh: boolean
  skills: string[]
  files: string[]
  onShare: (share: boolean) => void
  onFresh: (fresh: boolean) => void
  onClose: () => void
}) {
  const { state, project, chat, workers, share, fresh, skills, files, onShare, onFresh, onClose } = props
  const { profiles } = state
  const instructions = project.instructions?.length ?? 0
  return (
    <Dialog title="Context" onClose={onClose}>
      <div className="context-panel">
        <div className="context-switches">
          <Switch
            label="Share context"
            note={
              fresh
                ? 'Fresh context overrides this for one message.'
                : share
                  ? `Include up to ${HISTORY_LIMIT} recent messages from everyone.`
                  : 'Each account sees its own exchanges.'
            }
            checked={share}
            autoFocus
            onChange={onShare}
          />
          <Switch
            label="Fresh context"
            note="Next send only. Start a new conversation and keep current files."
            checked={fresh}
            onChange={onFresh}
          />
        </div>

        <section>
          <h3>Previous messages</h3>
          {workers.length ? (
            <ul className="context-accounts">
              {workers.map(({ agent }) => {
                const name = nameOf(profiles, agent)
                const history = previewHistory(state, project.id, chat, agent, share, fresh)
                const row = (
                  <>
                    <Avatar profiles={profiles} id={agent} />
                    <span className="context-name">{name}</span>
                    <span className="context-count">
                      {history.length
                        ? `${history.length} ${history.length === 1 ? 'message' : 'messages'}`
                        : 'No messages'}
                    </span>
                  </>
                )
                return (
                  <li key={agent}>
                    {history.length ? (
                      <details>
                        <summary className="context-row">
                          {row}
                          <ChevronRight size={16} aria-hidden="true" />
                        </summary>
                        <ol tabIndex={0} aria-label={'Messages added for ' + name}>
                          {history.map((message, index) => (
                            <li key={index}>
                              <b>{message.from}</b>
                              <span>{excerpt(message.text)}</span>
                            </li>
                          ))}
                        </ol>
                      </details>
                    ) : (
                      <div className="context-row">{row}</div>
                    )}
                  </li>
                )
              })}
            </ul>
          ) : (
            <p className="context-hint">Choose an account first.</p>
          )}
          {!fresh && workers.length > 0 && (
            <p className="context-hint">
              History may change while queued. The CLI may remember earlier turns.
            </p>
          )}
        </section>

        {(instructions > 0 || files.length > 0 || skills.length > 0) && (
          <section>
            <h3>Also included</h3>
            <dl className="context-included">
              {instructions > 0 && (
                <div>
                  <dt>Project instructions</dt>
                  <dd>
                    {exact(instructions)} {instructions === 1 ? 'character' : 'characters'}
                  </dd>
                </div>
              )}
              {files.length > 0 && (
                <div>
                  <dt>Files</dt>
                  <dd>{files.join(', ')}</dd>
                </div>
              )}
              {skills.length > 0 && (
                <div>
                  <dt>Skills</dt>
                  <dd>{skills.join(', ')}</dd>
                </div>
              )}
            </dl>
          </section>
        )}
      </div>
    </Dialog>
  )
}
