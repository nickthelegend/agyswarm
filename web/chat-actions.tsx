import { useEffect, useRef, useState } from 'react'
import { Download, Pencil, Search, X } from 'lucide-react'
import type { Profile, Project } from '../src/model.js'
import { call, notify, useAction } from './api.js'
import { exact, lastTurn, tokensOf } from './lib.js'
import type { Entry } from './thread.js'
import { Problem, Spinner } from './ui.js'

export const FIND_INPUT = 'chat-find-input'

export const nameOf = (profiles: Profile[], id: string) =>
  profiles.find((profile) => profile.id === id)?.name ?? 'Removed account'

/** Case and line breaks shouldn't hide a match. */
export const searchable = (text: string) => text.normalize('NFC').toLowerCase().replace(/\s+/g, ' ')

export function FindBar(props: {
  query: string
  found: number
  total: number
  onQuery: (query: string) => void
  onClose: () => void
}) {
  const { query, found, total, onQuery, onClose } = props
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => input.current?.focus({ preventScroll: true }), [])
  return (
    <div
      className="chat-find"
      role="search"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
        event.preventDefault()
        onClose()
      }}
    >
      <Search size={16} aria-hidden="true" />
      <input
        ref={input}
        id={FIND_INPUT}
        type="search"
        aria-label="Find in chat"
        aria-describedby="chat-find-count"
        placeholder="Find in chat"
        autoComplete="off"
        spellCheck={false}
        value={query}
        onChange={(event) => onQuery(event.target.value)}
      />
      <span id="chat-find-count" className="chat-find-count" role="status">
        {query.trim() && (
          <>
            {exact(found)} of {exact(total)}
            <span className="sr"> messages match</span>
          </>
        )}
      </span>
      <button
        type="button"
        className="icon-button"
        aria-label="Close find"
        title="Close find"
        onClick={onClose}
      >
        <X size={17} />
      </button>
    </div>
  )
}

/** What the chat menu holds. Renaming takes the menu's place, so there's no second layer. */
export function ChatActions(props: {
  project: Project
  chat: { id: string; title: string }
  profiles: Profile[]
  entries: Entry[]
  renamable: boolean
  onDone: () => void
}) {
  const { project, chat, profiles, entries, renamable, onDone } = props
  const [renaming, setRenaming] = useState(false)
  if (renaming) return <Rename project={project.id} chat={chat} onDone={onDone} />
  return (
    <ul className="chat-options">
      {renamable && (
        <li>
          <button type="button" className="chat-option" data-autofocus onClick={() => setRenaming(true)}>
            <Pencil size={16} aria-hidden="true" />
            <span className="chat-option-name">Rename chat</span>
          </button>
        </li>
      )}
      {entries.length > 0 && (
        <li>
          <button
            type="button"
            className="chat-option"
            data-autofocus
            onClick={() => {
              try {
                const text = toMarkdown(project.name, chat.title, entries, profiles)
                download(fileName(project.name, chat.title), text)
                notify('Markdown export started.')
              } catch {
                notify('This browser couldn’t export the chat.')
              }
              onDone()
            }}
          >
            <Download size={16} aria-hidden="true" />
            <span className="chat-option-name">Export Markdown</span>
          </button>
        </li>
      )}
    </ul>
  )
}

function Rename(props: { project: string; chat: { id: string; title: string }; onDone: () => void }) {
  const { project, chat, onDone } = props
  const [title, setTitle] = useState(chat.title)
  const { busy, error, run } = useAction()
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    input.current?.focus({ preventScroll: true })
    input.current?.select()
  }, [])
  const next = title.trim()
  return (
    <form
      className="chat-create chat-rename"
      onSubmit={(event) => {
        event.preventDefault()
        if (!next || busy) return
        if (next === chat.title) {
          onDone()
          return
        }
        void run('rename', async () => {
          try {
            await call('rename-thread', { id: chat.id, project, title: next })
          } catch (cause) {
            input.current?.focus({ preventScroll: true })
            throw cause
          }
          // If the menu was dismissed meanwhile, leave focus where the person put it.
          if (input.current) onDone()
        })
      }}
    >
      <input
        ref={input}
        className="input"
        aria-label="Chat name"
        aria-invalid={error ? true : undefined}
        maxLength={120}
        autoComplete="off"
        readOnly={!!busy}
        value={title}
        onChange={(event) => setTitle(event.target.value)}
      />
      <button className="button primary" disabled={!next || !!busy}>
        {busy && <Spinner />}
        Save
      </button>
      <Problem>{error}</Problem>
    </form>
  )
}

/** Names go into headings, so their punctuation must stay punctuation. */
const plain = (text: string) =>
  text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\\`*_[\]<>#|~&]/g, '\\$&')

const stamp = (time: number) => new Date(time).toISOString().slice(0, 19).replace('T', ' ') + ' UTC'

/** A reply cut off inside a code block would otherwise swallow every message after it. */
function closeFence(text: string): string {
  let open = ''
  for (const line of text.split(/\r?\n/)) {
    const [, fence, rest] = line.match(/^\s*(`{3,}|~{3,})(.*)$/) ?? []
    if (!fence) continue
    if (!open) {
      if (fence[0] === '~' || !rest.includes('`')) open = fence
    } else if (fence[0] === open[0] && fence.length >= open.length && !rest.trim()) open = ''
  }
  return open ? text + '\n' + open : text
}

const unfinished: Partial<Record<string, string>> = {
  queued: 'Queued',
  running: 'In progress',
  failed: 'Failed',
  cancelled: 'Stopped',
}

/** Picks fields by name. Prompts, logged steps, raw errors, paths and IDs never reach the file. */
function toMarkdown(project: string, chat: string, entries: Entry[], profiles: Profile[]): string {
  const head = [
    '# ' + plain(chat),
    [
      '- Project: ' + plain(project),
      '- Exported: ' + stamp(Date.now()),
      '- Messages: ' + exact(entries.length),
    ].join('\n'),
  ]
  const body = entries.map(({ sender, recipients, time, text, task }) => {
    const mine = sender === 'user'
    const to = mine ? (recipients ?? []).map((id) => plain(nameOf(profiles, id))).join(', ') : ''
    const usage = tokensOf(task ? [task] : [])
    const facts = [
      stamp(time),
      task && 'Model: ' + plain(lastTurn(task)?.model || 'CLI default'),
      usage.total != null && exact(usage.total) + ' tokens',
      usage.input != null && exact(usage.input) + ' in',
      usage.output != null && exact(usage.output) + ' out',
      task && unfinished[task.status],
    ].filter(Boolean)
    return [
      '---',
      '## ' + (mine ? 'You' : plain(nameOf(profiles, sender))) + (to && ' to ' + to),
      facts.join(' · '),
      text.trim() ? closeFence(text) : '_No message text._',
    ].join('\n\n')
  })
  return [...head, ...body].join('\n\n') + '\n'
}

/** Letters, digits and hyphens only. The date also keeps it clear of Windows' reserved names. */
function fileName(project: string, chat: string): string {
  const part = (text: string) => {
    const words = text.normalize('NFC').replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')
    return [...words.replace(/^-/, '')].slice(0, 28).join('').replace(/-$/, '')
  }
  const date = new Date().toISOString().slice(0, 10)
  return [part(project), part(chat) || 'chat', date].filter(Boolean).join('-') + '.md'
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.append(link)
  link.click()
  link.remove()
  // Some browsers read the blob after the click returns.
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}
