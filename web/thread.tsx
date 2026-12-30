import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  CircleStop,
  Code,
  Copy,
  Cpu,
  Ellipsis,
  FileDiff,
  GitMerge,
  Layers,
  Paperclip,
  RotateCcw,
  Search,
  ShieldAlert,
  Square,
  SquarePen,
  Telescope,
  UserRound,
} from 'lucide-react'
import { HISTORY_LIMIT as SHARED } from '../src/history.js'
import type { Profile, Project, State, Task, Turn, Worker } from '../src/model.js'
import { call, notify, useAction } from './api.js'
import { ChatActions, FIND_INPUT, FindBar, nameOf, searchable } from './chat-actions.js'
import { ContextPanel } from './context-panel.js'
import { Extensions } from './extensions.js'
import type { WorkerOptions } from './launch.js'
import { WorkerRows, workersFor } from './launch.js'
import type { Focus } from './lib.js'
import { clock, compact, isReady, lastTurn, remember, remembered, tokensOf } from './lib.js'
import { Prose } from './prose.js'
import { Avatar, Changes, Dialog, Elapsed, Problem, Spinner, StatusIcon, UsageTable } from './ui.js'
import './chat.css'

const PAGE = 60
const MAIN = 'main'

type Access = NonNullable<Task['access']>
const modes: { id: Access; label: string; icon: typeof Code; note: string }[] = [
  { id: 'plan', label: 'Plan', icon: Telescope, note: 'Reads the project. No edits.' },
  { id: 'edit', label: 'Edit', icon: Code, note: 'Edits in an isolated checkout.' },
  {
    id: 'full',
    label: 'Full access',
    icon: ShieldAlert,
    note: 'Skips permission checks. Asks before every send.',
  },
]

type Chat = { id: string; title: string }
const chatOf = (item: { thread?: string }) => item.thread ?? MAIN
const isActive = (task: Task) => task.status === 'queued' || task.status === 'running'

/** Main always exists, even before the server has stored it. Newest chats follow. */
function chatsOf(state: State, project: string): Chat[] {
  const saved = (state.threads ?? []).filter((item) => item.project === project)
  const main = saved.find((item) => item.id === MAIN) ?? { id: MAIN, title: 'Main' }
  return [main, ...saved.filter((item) => item.id !== MAIN).reverse()]
}

export type Entry = {
  key: string
  sender: string
  text: string
  time: number
  recipients?: string[]
  task?: Task
}

function entriesOf(state: State, project: string, chat: string): Entry[] {
  const messages = state.messages.filter((message) => message.project === project && chatOf(message) === chat)
  const replies = state.tasks.filter(
    (task) => task.project === project && task.message && chatOf(task) === chat,
  )
  const shown = new Set<string>()
  const entries = messages.map((message): Entry => {
    const task =
      message.sender === 'user'
        ? undefined
        : replies.find((item) => item.id === message.task || item.message === message.id)
    if (task) shown.add(task.id)
    return {
      key: message.id,
      sender: message.sender,
      text: message.text || (task && lastTurn(task)?.text) || '',
      time: message.time,
      recipients: message.recipients,
      task,
    }
  })
  // A reply that hasn't produced a message yet still has a state worth showing.
  for (const task of replies)
    if (!shown.has(task.id))
      entries.push({
        key: task.id,
        sender: task.agent,
        text: lastTurn(task)?.text ?? '',
        time: task.createdAt,
        task,
      })
  return entries.sort((a, b) => a.time - b.time)
}

type ThreadProps = { state: State; project: Project; onFocus: (focus: Focus) => void }

export function Thread({ state, project, onFocus }: ThreadProps) {
  const [selected, setSelected] = useState(() => remembered('chat.' + project.id) || MAIN)
  const chats = chatsOf(state, project.id)
  const chat = chats.find((item) => item.id === selected) ?? chats[0]
  const tasks = state.tasks.filter((task) => task.project === project.id && task.message)
  const own = tasks.filter((task) => chatOf(task) === chat.id)
  const total = tokensOf(own).total
  const entries = entriesOf(state, project.id, chat.id)
  // A search belongs to one chat, so it can never filter another.
  const [find, setFind] = useState<{ chat: string; query: string }>()
  const findButton = useRef<HTMLButtonElement>(null)
  const query = find?.chat === chat.id ? find.query : undefined
  const endFind = () => setFind((current) => (current?.chat === chat.id ? undefined : current))
  const closeFind = () => {
    endFind()
    findButton.current?.focus({ preventScroll: true })
  }
  const choose = (id: string) => {
    if (id !== chat.id) setFind(undefined)
    setSelected(id)
    remember('chat.' + project.id, id)
  }

  const chatId = chat.id
  const findable = entries.length > 0
  // The same key that searches the board.
  useEffect(() => {
    if (!findable) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.defaultPrevented) return
      if (event.metaKey || event.ctrlKey || event.altKey || document.querySelector('dialog[open]')) return
      if (event.target instanceof Element && event.target.closest('input, textarea, select')) return
      event.preventDefault()
      setFind((current) => (current?.chat === chatId ? current : { chat: chatId, query: '' }))
      document.getElementById(FIND_INPUT)?.focus()
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [findable, chatId])

  return (
    <main className="thread chat">
      <h1 className="sr">
        {chat.title}, {project.name}
      </h1>
      <div className="chat-bar">
        <Popover
          label={'Switch chat, ' + chat.title}
          className="chat-switch"
          down
          trigger={
            <>
              <b>{chat.title}</b>
              <ChevronDown size={15} aria-hidden="true" />
            </>
          }
        >
          {(close) => (
            <ul className="chat-options">
              {chats.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className="chat-option"
                    aria-current={item.id === chat.id ? 'true' : undefined}
                    onClick={() => {
                      choose(item.id)
                      close()
                    }}
                  >
                    <span className="chat-option-name">{item.title}</span>
                    {tasks.some((task) => chatOf(task) === item.id && task.status === 'running') && (
                      <i className="tab-live" role="img" aria-label="Replies in progress" />
                    )}
                    {item.id === chat.id && <Check size={16} aria-hidden="true" />}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Popover>
        <span className="chat-bar-gap" />
        {own.length > 0 && (
          <Popover
            label="Tokens in this chat"
            className="chat-usage mono"
            down
            right
            trigger={total == null ? 'Tokens' : compact(total) + ' tokens'}
          >
            {() => <UsageTable turns={own.flatMap((task) => task.turns)} />}
          </Popover>
        )}
        {findable && (
          <button
            ref={findButton}
            type="button"
            className="chat-trigger chat-icon chat-find-toggle"
            aria-label="Find in chat"
            title="Find in chat"
            aria-expanded={query !== undefined}
            onClick={() => (query === undefined ? setFind({ chat: chat.id, query: '' }) : closeFind())}
          >
            <Search size={17} aria-hidden="true" />
          </button>
        )}
        {(findable || chat.id !== MAIN) && (
          <Popover
            key={'actions-' + chat.id}
            label="Chat actions"
            className="chat-icon chat-actions"
            down
            right
            trigger={<Ellipsis size={18} aria-hidden="true" />}
          >
            {(close) => (
              <ChatActions
                project={project}
                chat={chat}
                profiles={state.profiles}
                entries={entries}
                renamable={chat.id !== MAIN}
                onDone={close}
              />
            )}
          </Popover>
        )}
        <Popover
          label="New chat"
          className="chat-icon chat-new"
          down
          right
          trigger={<SquarePen size={17} aria-hidden="true" />}
        >
          {(close) => (
            <NewChat
              project={project.id}
              onCreated={(id) => {
                choose(id)
                close()
              }}
            />
          )}
        </Popover>
      </div>
      <Conversation
        key={chat.id}
        state={state}
        project={project}
        chat={chat.id}
        entries={entries}
        query={query}
        onQuery={(next) => setFind({ chat: chat.id, query: next })}
        onFindClose={closeFind}
        onFindEnd={endFind}
        onFocus={onFocus}
      />
    </main>
  )
}

function NewChat({ project, onCreated }: { project: string; onCreated: (id: string) => void }) {
  const [title, setTitle] = useState('')
  const { busy, error, run } = useAction()
  return (
    <form
      className="chat-create"
      onSubmit={(event) => {
        event.preventDefault()
        if (!title.trim()) return
        void run('thread', async () => {
          const chat = await call<Chat>('thread', { project, title: title.trim() })
          onCreated(chat.id)
        })
      }}
    >
      <input
        className="input"
        data-autofocus
        aria-label="Chat name"
        placeholder="Name this chat"
        maxLength={120}
        value={title}
        onChange={(event) => setTitle(event.target.value)}
      />
      <button className="button primary" disabled={!title.trim() || !!busy}>
        {busy && <Spinner />}
        Create
      </button>
      <Problem>{error}</Problem>
    </form>
  )
}

function Conversation(
  props: ThreadProps & {
    chat: string
    entries: Entry[]
    /** Undefined while find is closed. */
    query?: string
    onQuery: (query: string) => void
    onFindClose: () => void
    onFindEnd: () => void
  },
) {
  const { state, project, chat, entries, query, onQuery, onFindClose, onFindEnd, onFocus } = props
  const draftKey = project.id + '/' + chat
  const [limit, setLimit] = useState(PAGE)
  const [away, setAway] = useState(false)
  const [share, setShare] = useState(() => remembered('share.' + draftKey) !== 'off')
  const scroller = useRef<HTMLDivElement>(null)
  const pinned = useRef(true)
  // Matches come from the whole chat, then page like any other timeline.
  const needle = searchable(query ?? '').trim()
  const filtering = needle !== ''
  const [paged, setPaged] = useState({ needle: '', limit: PAGE })
  const found = filtering ? entries.filter((entry) => searchable(entry.text).includes(needle)) : entries
  const shownLimit = !filtering ? limit : paged.needle === needle ? paged.limit : PAGE
  const visible = found.slice(-shownLimit)
  // Where the reader was before searching, and the search now on screen.
  const place = useRef({ top: 0, pinned: true })
  const applied = useRef('')
  const messages = state.messages.filter(
    (message) => message.project === project.id && chatOf(message) === chat,
  )
  const boundary = share && messages.length > SHARED ? messages[messages.length - SHARED].id : undefined

  const toEnd = () => {
    const node = scroller.current
    if (node) node.scrollTop = node.scrollHeight
  }
  // Follow the conversation, unless someone has scrolled up to read.
  useLayoutEffect(() => {
    if (pinned.current) toEnd()
  })
  // Results start at the top. Clearing the search returns to the same spot.
  useLayoutEffect(() => {
    const node = scroller.current
    if (!node || applied.current === needle) return
    applied.current = needle
    pinned.current = !needle && place.current.pinned
    if (pinned.current) node.scrollTop = node.scrollHeight
    else node.scrollTop = needle ? 0 : place.current.top
    if (!needle) setAway(!pinned.current)
  }, [needle])
  // A growing composer takes height from the timeline without rendering it.
  useEffect(() => {
    const node = scroller.current
    if (!node) return
    const observer = new ResizeObserver(() => {
      if (pinned.current) node.scrollTop = node.scrollHeight
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  return (
    <>
      {query !== undefined && (
        <FindBar
          query={query}
          found={found.length}
          total={entries.length}
          onQuery={onQuery}
          onClose={onFindClose}
        />
      )}
      <div
        className="thread-scroll"
        ref={scroller}
        tabIndex={0}
        role="region"
        aria-label="Conversation"
        onScroll={(event) => {
          if (filtering) return
          const node = event.currentTarget
          pinned.current = node.scrollHeight - node.scrollTop - node.clientHeight < 80
          place.current = { top: node.scrollTop, pinned: pinned.current }
          setAway(!pinned.current)
        }}
      >
        {filtering && !found.length ? (
          <p className="chat-no-match">No matches</p>
        ) : entries.length ? (
          <ol className="timeline">
            {found.length > shownLimit && (
              <li className="timeline-more">
                <button
                  type="button"
                  className="text-button"
                  onClick={() =>
                    filtering ? setPaged({ needle, limit: shownLimit + PAGE }) : setLimit(limit + PAGE)
                  }
                >
                  {filtering ? 'Show earlier matches' : 'Show earlier messages'}
                </button>
              </li>
            )}
            {visible.map((entry) => (
              <EntryRow
                key={entry.key}
                state={state}
                entry={entry}
                sharedFrom={!filtering && entry.key === boundary}
                onFocus={onFocus}
              />
            ))}
          </ol>
        ) : (
          <div className="thread-empty">
            <div className="thread-crowd" aria-hidden="true">
              {state.profiles.slice(0, 6).map((profile) => (
                <Avatar key={profile.id} profiles={state.profiles} id={profile.id} large />
              ))}
            </div>
            <h2>What’s next for {project.name}?</h2>
          </div>
        )}
      </div>
      <div className="composer-wrap">
        {away && !filtering && (
          <button
            type="button"
            className="button latest"
            onClick={() => {
              pinned.current = true
              toEnd()
            }}
          >
            <ArrowDown size={15} aria-hidden="true" />
            Latest
          </button>
        )}
        <Composer
          state={state}
          project={project}
          chat={chat}
          draftKey={draftKey}
          share={share}
          onShare={(next) => {
            setShare(next)
            remember('share.' + draftKey, next ? '' : 'off')
          }}
          onFocus={onFocus}
          onSent={() => {
            place.current = { top: 0, pinned: true }
            if (!applied.current) {
              pinned.current = true
              toEnd()
            }
            // A filter would hide the new message, unless someone is typing one right now.
            if (document.activeElement?.id !== FIND_INPUT) onFindEnd()
          }}
        />
      </div>
    </>
  )
}

function EntryRow(props: {
  state: State
  entry: Entry
  sharedFrom: boolean
  onFocus: (focus: Focus) => void
}) {
  const { state, entry, sharedFrom, onFocus } = props
  const { task, text } = entry
  const { profiles } = state
  const profile = profiles.find((item) => item.id === entry.sender)
  const mine = entry.sender === 'user'
  const names = entry.recipients?.map((id) => nameOf(profiles, id))
  const everyone = !!entry.recipients && profiles.every((item) => entry.recipients?.includes(item.id))
  const turn = task && lastTurn(task)
  const attached = task ? [...(task.skills ?? []), ...(task.files ?? [])] : []

  return (
    <>
      {sharedFrom && (
        <li className="shared-from">
          <span>Accounts see from here down</span>
        </li>
      )}
      <li className={'entry' + (mine ? ' mine' : '')}>
        {mine ? (
          <span className="avatar you" aria-hidden="true">
            <UserRound size={15} />
          </span>
        ) : (
          <Avatar profiles={profiles} id={entry.sender} />
        )}
        <div className="entry-body">
          <p className="entry-head">
            {mine ? (
              <b>You</b>
            ) : profile ? (
              <button type="button" onClick={() => onFocus({ kind: 'account', id: profile.id })}>
                {profile.name}
              </button>
            ) : (
              <b>Removed account</b>
            )}
            {mine && names && names.length > 0 && <span>to {everyone ? 'everyone' : names.join(', ')}</span>}
            {!mine && turn?.model && <span>{turn.model}</span>}
            {task?.access === 'edit' && <span>Edit</span>}
            {task?.access === 'full' && <span className="chat-full">Full access</span>}
            <time dateTime={new Date(entry.time).toISOString()}>{clock(entry.time)}</time>
          </p>
          {attached.length > 0 && (
            <p className="chat-attached">
              <Paperclip size={14} aria-label="Attached" />
              <span>{attached.join(', ')}</span>
            </p>
          )}
          {task && turn && <Steps turn={turn} live={task.status === 'running'} />}
          {text && (mine ? <p className="entry-text">{text}</p> : <Prose text={text} />)}
          {task && <ReplyState task={task} profiles={profiles} paused={state.paused} onFocus={onFocus} />}
          {task && <Work task={task} onFocus={onFocus} />}
          {(text || turn?.endedAt != null) && <EntryFoot text={text} task={task} />}
        </div>
      </li>
    </>
  )
}

/** What the agent actually did, as the CLI logged it. */
function Steps({ turn, live }: { turn: Turn; live: boolean }) {
  const [open, setOpen] = useState(false)
  const events = turn.events ?? []
  if (!events.length) return null
  const from = open ? 0 : live ? Math.max(0, events.length - 3) : events.length
  return (
    <div className={'chat-steps' + (live ? ' live' : '')}>
      <button type="button" className="chat-steps-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <ChevronRight size={15} aria-hidden="true" />
        {events.length} {events.length === 1 ? 'step' : 'steps'}
      </button>
      {from < events.length && (
        <ol className="mono" tabIndex={open ? 0 : undefined} aria-label="Steps">
          {events.slice(from).map((event, index) => (
            <li key={from + index}>{event}</li>
          ))}
        </ol>
      )}
    </div>
  )
}

/** The way from a coding reply to its checkout and diff. */
function Work({ task, onFocus }: { task: Task; onFocus: (focus: Focus) => void }) {
  if (task.mode !== 'accept-edits') return null
  // A later turn carries this work on, so a review from here would be stale.
  if (task.superseded) return <p className="chat-continued">Work continues in a later reply</p>
  const { changes } = task
  const merged = task.status === 'done' && task.commit
  const changed = !!changes && changes.files > 0
  return (
    <button type="button" className="chat-work" onClick={() => onFocus({ kind: 'task', id: task.id })}>
      {merged ? <GitMerge size={17} aria-hidden="true" /> : <FileDiff size={17} aria-hidden="true" />}
      <span>
        {merged
          ? 'Merged'
          : isActive(task)
            ? 'Working in its own checkout'
            : changes
              ? changed
                ? `${changes.files} ${changes.files === 1 ? 'file' : 'files'} changed`
                : 'No file changes'
              : 'Coding task'}
      </span>
      {changes && changed && <Changes value={changes} />}
      <b>{changed && task.status === 'review' ? 'Review' : 'Details'}</b>
      <ChevronRight size={15} aria-hidden="true" />
    </button>
  )
}

function EntryFoot({ text, task }: { text: string; task?: Task }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 2000)
    return () => clearTimeout(timer)
  }, [copied])
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
    } catch {
      notify('Copying is blocked in this browser.')
    }
  }
  const turn = task && lastTurn(task)
  const usage = tokensOf(task ? [task] : [])
  const tokens = [
    usage.total != null && compact(usage.total) + ' tokens',
    usage.input != null && compact(usage.input) + ' in',
    usage.output != null && compact(usage.output) + ' out',
  ].filter(Boolean)
  return (
    <div className="chat-foot">
      {text && (
        <button
          type="button"
          className="icon-button small"
          aria-label={copied ? 'Copied' : 'Copy message'}
          title="Copy message"
          onClick={() => void copy()}
        >
          {copied ? <Check className="copied" size={15} /> : <Copy size={15} />}
        </button>
      )}
      {turn?.endedAt != null && <Elapsed turn={turn} />}
      {tokens.length > 0 && <span className="mono">{tokens.join(' · ')}</span>}
    </div>
  )
}

function ReplyState(props: {
  task: Task
  profiles: Profile[]
  paused: boolean
  onFocus: (focus: Focus) => void
}) {
  const { task, profiles, paused, onFocus } = props
  const { busy, error, run } = useAction()
  const [confirming, setConfirming] = useState(false)
  const turn = lastTurn(task)
  const active = isActive(task)
  const stopped = task.status === 'failed' || task.status === 'cancelled'
  if (!active && !stopped) return null
  const retry = (confirmed: boolean) =>
    void run('follow', () =>
      call('follow', { id: task.id, ...(confirmed ? { confirmedFullAccess: true } : {}) }),
    )
  return (
    <>
      <div className={'reply-state ' + task.status}>
        <StatusIcon task={task} />
        <span className="reply-text">
          {task.status === 'queued' && (paused ? 'Waiting. The queue is paused.' : 'Queued')}
          {task.status === 'running' && (task.activity || 'Thinking…')}
          {task.status === 'cancelled' && 'Stopped'}
          {task.status === 'failed' && (turn?.error || 'This reply failed.')}
        </span>
        {task.status === 'running' && turn && <Elapsed turn={turn} />}
        <span className="reply-actions">
          {active && (
            <button
              type="button"
              className="button"
              disabled={!!busy}
              onClick={() => void run('cancel', () => call('cancel', { id: task.id }))}
            >
              {busy ? <Spinner /> : <CircleStop size={15} aria-hidden="true" />}
              {task.status === 'running' ? 'Stop' : 'Cancel'}
            </button>
          )}
          {stopped && !task.superseded && (
            <button
              type="button"
              className="button"
              disabled={!!busy}
              onClick={() => (task.access === 'full' ? setConfirming(true) : retry(false))}
            >
              {busy ? <Spinner /> : <RotateCcw size={15} aria-hidden="true" />}
              Retry
            </button>
          )}
          {task.status === 'failed' && (
            <button
              type="button"
              className="text-button"
              onClick={() => onFocus({ kind: 'account', id: task.agent })}
            >
              Check account
            </button>
          )}
        </span>
        <Problem>{error}</Problem>
      </div>
      {confirming && stopped && (
        <FullAccess
          profiles={profiles}
          agents={[task.agent]}
          action="Allow and retry"
          onClose={() => setConfirming(false)}
          onAllow={() => {
            setConfirming(false)
            retry(true)
          }}
        />
      )}
    </>
  )
}

/** Asked on every full-access send. Nothing remembers the answer. */
function FullAccess(props: {
  profiles: Profile[]
  agents: string[]
  action: string
  onClose: () => void
  onAllow: () => void
}) {
  const { profiles, agents, action, onClose, onAllow } = props
  const chosen = profiles.filter((profile) => agents.includes(profile.id))
  const native = chosen.filter((profile) => profile.runner === 'native')
  const windows = chosen.filter((profile) => profile.runner === 'windows')
  const separate = chosen.filter((profile) => profile.runner === 'private')
  const standalone = chosen.filter((profile) => profile.runner === 'standalone')
  const docker = chosen.filter((profile) => profile.runner === 'docker')
  const list = (items: Profile[]) => items.map((profile) => profile.name).join(', ')
  return (
    <Dialog title="Allow full access?" onClose={onClose}>
      <div className="chat-consent">
        <p>This bypasses permission checks. Commands run without asking you.</p>
        <ul>
          {native.length > 0 && (
            <li>
              <ShieldAlert size={17} aria-hidden="true" />
              <span>
                <b>{list(native)}</b> can run any command on this computer as you.
              </span>
            </li>
          )}
          {windows.length > 0 && (
            <li>
              <ShieldAlert size={17} aria-hidden="true" />
              <span>
                <b>{list(windows)}</b> can run any command as its dedicated Windows user, with that user’s
                permissions. It can read and write any files that user can reach and use the network.
              </span>
            </li>
          )}
          {separate.length > 0 && (
            <li>
              <ShieldAlert size={17} aria-hidden="true" />
              <span>
                <b>{list(separate)}</b> can run any command in Linux with your permissions, including on files
                shared from this computer. A separate account isn’t a security sandbox.
              </span>
            </li>
          )}
          {standalone.length > 0 && (
            <li>
              <ShieldAlert size={17} aria-hidden="true" />
              <span>
                <b>{list(standalone)}</b> can run any command in AgySwarm’s Linux VM, including on project
                clones sent there, and can use the network. A separate account isn’t a security sandbox.
              </span>
            </li>
          )}
          {docker.length > 0 && (
            <li>
              <ShieldAlert size={17} aria-hidden="true" />
              <span>
                <b>{list(docker)}</b> can reach that account’s files and the network from its container.
              </span>
            </li>
          )}
        </ul>
        <div className="actions">
          <button type="button" className="button big" data-autofocus onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="button primary big" onClick={onAllow}>
            {action}
          </button>
        </div>
      </div>
    </Dialog>
  )
}

/** A disclosure that floats. It anchors to the nearest positioned box, so phones get its full width. */
function Popover(props: {
  label: string
  trigger: ReactNode
  className?: string
  down?: boolean
  right?: boolean
  wide?: boolean
  children: (close: () => void) => ReactNode
}) {
  const { label, trigger, className, down, right, wide, children } = props
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const close = () => {
    setOpen(false)
    button.current?.focus({ preventScroll: true })
  }
  useEffect(() => {
    if (!open) return
    root.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus({ preventScroll: true })
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])
  return (
    <div
      className="chat-pop"
      ref={root}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !open) return
        event.preventDefault()
        close()
      }}
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false)
      }}
    >
      <button
        ref={button}
        type="button"
        className={'chat-trigger ' + (className ?? '')}
        aria-label={label}
        title={label}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {trigger}
      </button>
      {open && (
        <div
          className={'chat-panel' + (down ? ' down' : '') + (right ? ' right' : '') + (wide ? ' wide' : '')}
          role="group"
          aria-label={label}
        >
          {children(close)}
        </div>
      )}
    </div>
  )
}

type Draft = {
  text: string
  targets: string[] | 'all'
  options: WorkerOptions
  access: Access
  skills: string[]
  files: string[]
  /** Applies to one message, then turns itself off. */
  fresh: boolean
}
type Outgoing = {
  project: string
  thread: string
  text: string
  workers: Worker[]
  access: Access
  shareContext: boolean
  freshContext?: boolean
  skills: string[]
  files: string[]
}
// Switching tabs, chats or projects shouldn't lose a message.
const drafts = new Map<string, Draft>()
const draftFor = (key: string): Draft =>
  drafts.get(key) ?? {
    text: '',
    targets: 'all',
    options: {},
    access: 'plan',
    skills: [],
    files: [],
    fresh: false,
  }

const effortLabel = (effort: string) => (effort ? effort[0].toUpperCase() + effort.slice(1) : '')

function Composer(props: {
  state: State
  project: Project
  chat: string
  draftKey: string
  share: boolean
  onShare: (share: boolean) => void
  onFocus: (focus: Focus) => void
  onSent: () => void
}) {
  const { state, project, chat, draftKey, share, onShare, onFocus, onSent } = props
  const { profiles } = state
  const [draft, setDraft] = useState<Draft>(() => draftFor(draftKey))
  const [pending, setPending] = useState<Outgoing>()
  const [inspecting, setInspecting] = useState(false)
  const { busy, error, run } = useAction()
  const { text, targets, options, access, skills, files, fresh } = draft
  // The map is the source, so a send that finishes after a switch still clears its draft.
  const change = (next: Partial<Draft>) => {
    const merged = { ...draftFor(draftKey), ...next }
    drafts.set(draftKey, merged)
    setDraft(merged)
  }

  const ready = profiles.filter(isReady)
  const readyIds = ready.map((profile) => profile.id)
  const all = targets === 'all'
  const workers = workersFor(ready, all ? readyIds : targets, options)
  const mode = modes.find((item) => item.id === access) ?? modes[0]
  const valid = text.trim() !== '' && workers.length > 0
  const active = state.tasks.filter(
    (task) => task.project === project.id && task.message && chatOf(task) === chat && isActive(task),
  )
  const stopping = active.length > 0 && !text.trim() && busy !== 'chat'

  const audience = !workers.length
    ? 'Choose accounts'
    : workers.length === 1
      ? nameOf(profiles, workers[0].agent)
      : all
        ? 'Everyone'
        : workers.length + ' accounts'
  const models = new Set(workers.map((worker) => worker.model.trim() + '\n' + worker.effort))
  const modelLabel =
    models.size > 1
      ? models.size + ' model setups'
      : workers.length
        ? [workers[0].model.trim() || 'CLI default', effortLabel(workers[0].effort)]
            .filter(Boolean)
            .join(' · ')
        : 'Model'
  const note = !ready.length
    ? 'No account is signed in.'
    : !workers.length
      ? 'Choose who should reply.'
      : state.paused
        ? 'The queue is paused. Replies will wait.'
        : access === 'edit' && workers.length > 1
          ? 'Each account edits its own checkout.'
          : mode.note

  const toggle = (id: string) => {
    const current = workers.map((worker) => worker.agent)
    const next = current.includes(id) ? current.filter((item) => item !== id) : [...current, id]
    change({ targets: readyIds.every((item) => next.includes(item)) ? 'all' : next })
  }
  const deliver = (outgoing: Outgoing, confirmed: boolean) =>
    void run('chat', async () => {
      await call('chat', { ...outgoing, ...(confirmed ? { confirmedFullAccess: true } : {}) })
      change({
        text: '',
        skills: [],
        files: [],
        fresh: false,
        ...(outgoing.access === 'full' ? { access: 'edit' as const } : {}),
      })
      onSent()
    })
  const send = () => {
    if (!valid || busy) return
    const outgoing: Outgoing = {
      project: project.id,
      thread: chat,
      text: text.trim(),
      workers: workers.map((worker) => ({ ...worker, model: worker.model.trim() })),
      access,
      shareContext: share,
      ...(fresh ? { freshContext: true } : {}),
      skills,
      files,
    }
    // The dialog holds exactly what will be sent, whatever changes behind it.
    if (access === 'full') setPending(outgoing)
    else deliver(outgoing, false)
  }

  const ModeIcon = mode.icon
  return (
    <>
      <form
        className="composer"
        onSubmit={(event) => {
          event.preventDefault()
          send()
        }}
      >
        <div className={'chat-box' + (access === 'full' ? ' full' : '')}>
          <textarea
            rows={2}
            maxLength={16000}
            aria-label="Message"
            aria-describedby="chat-note"
            placeholder={access === 'plan' ? 'Ask about this codebase' : 'Describe the change'}
            readOnly={busy === 'chat'}
            value={text}
            onChange={(event) => change({ text: event.target.value })}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
              // Touch keyboards use Enter for a new line.
              if (matchMedia('(pointer: coarse)').matches && !event.metaKey && !event.ctrlKey) return
              event.preventDefault()
              if (!event.repeat) send()
            }}
          />
          <div className="chat-toolbar">
            <div className="chat-tools">
              <Extensions
                state={state}
                project={project}
                agents={workers.map((worker) => worker.agent)}
                skills={skills}
                files={files}
                onSkills={(next: string[]) => change({ skills: next })}
                onFiles={(next: string[]) => change({ files: next })}
              />
              <Popover
                label={'Access: ' + mode.label}
                className={'chat-access' + (access === 'full' ? ' full' : '')}
                trigger={
                  <>
                    <ModeIcon size={16} aria-hidden="true" />
                    <span>{mode.label}</span>
                    <ChevronDown size={14} aria-hidden="true" />
                  </>
                }
              >
                {(close) => (
                  <ul className="chat-options">
                    {modes.map(({ id, label, icon: Icon, note: detail }) => (
                      <li key={id}>
                        <button
                          type="button"
                          className="chat-option"
                          aria-pressed={access === id}
                          onClick={() => {
                            change({ access: id })
                            close()
                          }}
                        >
                          <Icon size={17} aria-hidden="true" />
                          <span className="chat-option-name">
                            {label}
                            <small>{detail}</small>
                          </span>
                          {access === id && <Check size={16} aria-hidden="true" />}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </Popover>
              <Popover
                label={'Send to: ' + audience}
                className="chat-audience"
                trigger={
                  <>
                    <span className="chat-faces" aria-hidden="true">
                      {workers.slice(0, 3).map((worker) => (
                        <Avatar key={worker.agent} profiles={profiles} id={worker.agent} />
                      ))}
                      {!workers.length && <UserRound size={16} />}
                    </span>
                    <span>{audience}</span>
                    <ChevronDown size={14} aria-hidden="true" />
                  </>
                }
              >
                {() => (
                  <>
                    <ul className="chat-options">
                      {ready.length > 1 && (
                        <li>
                          <button
                            type="button"
                            className="chat-option"
                            aria-pressed={all}
                            onClick={() => change({ targets: all ? [] : 'all' })}
                          >
                            <span className="chat-option-name">Everyone</span>
                            {all && <Check size={16} aria-hidden="true" />}
                          </button>
                        </li>
                      )}
                      {profiles.map((profile) => {
                        const usable = isReady(profile)
                        const chosen = workers.some((worker) => worker.agent === profile.id)
                        return (
                          <li key={profile.id}>
                            <button
                              type="button"
                              className="chat-option"
                              aria-pressed={usable ? chosen : undefined}
                              onClick={() =>
                                usable ? toggle(profile.id) : onFocus({ kind: 'account', id: profile.id })
                              }
                            >
                              <Avatar profiles={profiles} id={profile.id} />
                              <span className="chat-option-name">{profile.name}</span>
                              {!usable && <span className="warn">Check account</span>}
                              {chosen && <Check size={16} aria-hidden="true" />}
                            </button>
                          </li>
                        )
                      })}
                    </ul>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={share}
                      className="chat-option chat-share"
                      onClick={() => onShare(!share)}
                    >
                      <span className="chat-option-name">
                        Share context
                        <small>
                          {fresh
                            ? 'Fresh context overrides this for one message.'
                            : share
                              ? `Accounts see the last ${SHARED} messages.`
                              : 'Accounts see only their own exchanges. Sharing again includes earlier messages.'}
                        </small>
                      </span>
                      <i aria-hidden="true" />
                    </button>
                  </>
                )}
              </Popover>
              <button
                type="button"
                className={'chat-trigger chat-context' + (fresh ? ' fresh' : '')}
                aria-label="Context"
                aria-haspopup="dialog"
                aria-describedby={fresh ? 'chat-fresh' : undefined}
                onClick={() => setInspecting(true)}
              >
                <Layers size={16} aria-hidden="true" />
                <span>Context</span>
                {fresh && <i aria-hidden="true" />}
              </button>
              <Popover
                label={'Model: ' + modelLabel}
                className="chat-model"
                wide
                trigger={
                  <>
                    <Cpu size={16} aria-hidden="true" />
                    <span>{modelLabel}</span>
                    <ChevronDown size={14} aria-hidden="true" />
                  </>
                }
              >
                {(close) => (
                  <div
                    className="chat-models"
                    onKeyDown={(event) => {
                      // Enter in a model name confirms the name, not the message.
                      if (event.key !== 'Enter' || !(event.target instanceof HTMLInputElement)) return
                      event.preventDefault()
                      close()
                    }}
                  >
                    {workers.length ? (
                      <WorkerRows
                        profiles={profiles}
                        workers={workers}
                        named={workers.length > 1}
                        onChange={(id, value) => change({ options: { ...options, [id]: value } })}
                      />
                    ) : (
                      <p className="quiet">Choose an account first.</p>
                    )}
                  </div>
                )}
              </Popover>
            </div>
            {stopping ? (
              <button
                key="stop"
                type="button"
                className="send"
                aria-label="Stop all replies"
                title="Stop all replies"
                disabled={!!busy}
                onClick={() =>
                  void run('cancel', () => Promise.all(active.map((task) => call('cancel', { id: task.id }))))
                }
              >
                {busy ? <Spinner /> : <Square size={14} fill="currentColor" />}
              </button>
            ) : (
              <button key="send" className="send" aria-label="Send message" disabled={!valid || !!busy}>
                {busy ? <Spinner /> : <ArrowUp size={18} />}
              </button>
            )}
          </div>
        </div>
        <p id="chat-note" className={'chat-note' + (access === 'full' ? ' full' : '')}>
          <span>{note}</span>
          {fresh ? (
            <span id="chat-fresh" className="chat-fresh">
              Fresh context for this message
            </span>
          ) : (
            !share && <span>Context not shared</span>
          )}
        </p>
        <Problem>{error}</Problem>
      </form>
      {inspecting && (
        <ContextPanel
          state={state}
          project={project}
          chat={chat}
          workers={workers}
          share={share}
          fresh={fresh}
          skills={skills}
          files={files}
          onShare={onShare}
          onFresh={(next) => change({ fresh: next })}
          onClose={() => setInspecting(false)}
        />
      )}
      {pending && (
        <FullAccess
          profiles={profiles}
          agents={pending.workers.map((worker) => worker.agent)}
          action="Allow and send"
          onClose={() => setPending(undefined)}
          onAllow={() => {
            setPending(undefined)
            deliver(pending, true)
          }}
        />
      )}
    </>
  )
}
