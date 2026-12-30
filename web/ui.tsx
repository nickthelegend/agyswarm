import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode, SelectHTMLAttributes } from 'react'
import {
  Check,
  ChevronDown,
  CircleAlert,
  CircleDashed,
  CircleDot,
  CircleSlash,
  Copy,
  LoaderCircle,
  X,
} from 'lucide-react'
import type { Profile, Task, Turn, Usage } from '../src/model.js'
import { usageOf } from '../src/model.js'
import { describeModel } from '../src/catalog.js'
import { notify } from './api.js'
import { duration, exact } from './lib.js'
import './model-guide.css'

/** A flight formation that reads as an A: one lead, the rest following. */
export function Mark({ size = 22 }: { size?: number }) {
  return (
    <svg className="mark" width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <g stroke="currentColor" strokeWidth="2.6" strokeLinecap="round">
        <path d="M9.5 8.9 7.9 12.3M14.5 8.9l1.6 3.4" />
        <path d="M6.2 16 4.7 19.4M17.8 16l1.5 3.4" />
      </g>
      <circle className="mark-lead" cx="12" cy="4.1" r="2.3" />
      <circle cx="12" cy="15.6" r="1.7" fill="currentColor" />
    </svg>
  )
}

/** Accounts keep the colour of their place in the list, everywhere. */
export function Avatar({ profiles, id, large }: { profiles: Profile[]; id: string; large?: boolean }) {
  const index = profiles.findIndex((profile) => profile.id === id)
  const name = profiles[index]?.name ?? '?'
  return (
    <span
      className={'avatar' + (large ? ' large' : '')}
      data-hue={index < 0 ? 'none' : index % 6}
      aria-hidden="true"
    >
      {[...name][0]?.toUpperCase()}
    </span>
  )
}

export function StatusIcon({ task }: { task: Task }) {
  const Icon = {
    queued: CircleDashed,
    running: LoaderCircle,
    review: CircleDot,
    failed: CircleAlert,
    cancelled: CircleSlash,
    done: Check,
  }[task.status]
  return <Icon className={'status ' + task.status} size={15} aria-hidden="true" />
}

export function useNow(every: number, active = true): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!active) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), every)
    return () => clearInterval(timer)
  }, [every, active])
  return now
}

export function Elapsed({ turn }: { turn: Turn }) {
  const live = turn.startedAt != null && turn.endedAt == null
  const now = useNow(1000, live)
  if (turn.startedAt == null) return null
  return <time className="mono">{duration((turn.endedAt ?? now) - turn.startedAt)}</time>
}

export function Changes({ value }: { value: { added: number; removed: number } }) {
  return (
    <span className="changes mono" aria-label={`${value.added} lines added, ${value.removed} removed`}>
      <i>+{exact(value.added)}</i> <b>−{exact(value.removed)}</b>
    </span>
  )
}

const usageRows: [keyof Usage, string][] = [
  ['input', 'Input'],
  ['output', 'Output'],
  ['reasoning', 'Reasoning'],
  ['cached', 'Cached'],
]

export function UsageTable({ turns }: { turns: Turn[] }) {
  const usage = usageOf(turns)
  if (!Object.keys(usage).length) return <p className="quiet">Unavailable</p>
  const partial = turns.some((turn) => turn.endedAt && !turn.usage)
  return (
    <>
      <dl className="usage">
        <div className="usage-total">
          <dt>Total</dt>
          <dd>{usage.total == null ? 'Unavailable' : exact(usage.total)}</dd>
        </div>
        {usageRows.map(([name, label]) => (
          <div key={name}>
            <dt>{label}</dt>
            <dd>{usage[name] == null ? 'Unavailable' : exact(usage[name])}</dd>
          </div>
        ))}
      </dl>
      {partial && <p className="quiet">Some turns didn’t report usage.</p>}
    </>
  )
}

export function Problem({ children }: { children: ReactNode }) {
  if (!children) return null
  return (
    <p className="problem" role="alert">
      <CircleAlert size={16} aria-hidden="true" />
      <span>{children}</span>
    </p>
  )
}

export function Select({ children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className="select">
      <select {...props}>{children}</select>
      <ChevronDown size={15} aria-hidden="true" />
    </span>
  )
}

const CUSTOM = '::custom'

/** Human name alongside the raw slug, for known CLI IDs only. */
function optionLabel(model: string): string {
  const known = describeModel(model)
  return known && known.name && known.name !== model ? `${known.name} · ${model}` : model
}

/** Compact guidance line: documented ceiling and effort, when known. */
function ModelGuide({ model }: { model: string }) {
  const known = model.trim() ? describeModel(model.trim()) : undefined
  if (!known) return null
  const parts: string[] = []
  if (known.window) parts.push(`Up to ${known.window} context tokens`)
  if (known.fixed) parts.push(`${known.fixed} effort`)
  else if (known.efforts && known.efforts.length) {
    const e = known.efforts
    parts.push(e.length > 1 ? `${e[0]}–${e[e.length - 1]} effort` : `${e[0]} effort`)
  }
  if (known.efforts?.length === 0) parts.push('Default effort only')
  if (!parts.length) return null
  return (
    <small className="model-guide">
      {parts.map((part, index) => (
        <span key={index}>
          {index > 0 && <span className="sep">·</span>}
          {part}
        </span>
      ))}
    </small>
  )
}

/** Discovered models when the CLI reports them, any name when it doesn't. */
export function ModelField(props: {
  models: string[]
  value: string
  label: string
  id?: string
  onChange: (model: string) => void
}) {
  const { models, value, label, id, onChange } = props
  const choices = [...new Set(models)].filter(Boolean)
  const [typing, setTyping] = useState(false)
  if (typing)
    return (
      <span className="model-field">
        <span className="custom-model">
          <input
            id={id}
            className="input mono"
            aria-label={label}
            placeholder="Model name"
            maxLength={120}
            spellCheck={false}
            value={value}
            onChange={(event) => onChange(event.target.value)}
          />
          <button
            type="button"
            className="icon-button"
            aria-label="Choose from the model list"
            onClick={() => {
              onChange('')
              setTyping(false)
            }}
          >
            <X size={16} />
          </button>
        </span>
        <ModelGuide model={value} />
      </span>
    )
  const stale = value !== '' && !choices.includes(value)
  return (
    <span className="model-field">
      <Select
        id={id}
        aria-label={label}
        value={value}
        onChange={(event) => {
          if (event.target.value === CUSTOM) {
            if (!stale) onChange('')
            setTyping(true)
          } else onChange(event.target.value)
        }}
      >
        <option value="">CLI default model</option>
        {stale && <option value={value}>{optionLabel(value)}</option>}
        {choices.map((model) => (
          <option key={model} value={model}>
            {optionLabel(model)}
          </option>
        ))}
        <option value={CUSTOM}>Enter a model…</option>
      </Select>
      {stale && (
        <small className="model-stale">
          <code>{value}</code> — not in this worker’s model list.
        </small>
      )}
      <ModelGuide model={value} />
    </span>
  )
}

export function Dialog({
  title,
  onClose,
  children,
}: {
  title: string
  onClose: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const alive = useRef(true)
  const heading = useId()
  // Layout effect, so close() runs while the node is attached and focus returns.
  useLayoutEffect(() => {
    const dialog = ref.current
    alive.current = true
    if (dialog && !dialog.open) dialog.showModal()
    dialog?.querySelector<HTMLElement>('textarea, [data-autofocus]')?.focus()
    return () => {
      alive.current = false
      dialog?.close()
    }
  }, [])
  return (
    <dialog
      ref={ref}
      className="dialog"
      aria-labelledby={heading}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onClose={() => alive.current && onClose()}
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div className="dialog-body">
        <header>
          <h2 id={heading}>{title}</h2>
          <button type="button" className="icon-button" aria-label="Close" onClick={onClose}>
            <X size={18} />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  )
}

export function Section({
  title,
  aside,
  children,
}: {
  title: string
  aside?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="detail">
      <h3>
        {title}
        {aside && <small>{aside}</small>}
      </h3>
      {children}
    </section>
  )
}

export function CopyLine({ text, label }: { text: string; label: string }) {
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
  return (
    <button
      type="button"
      className="command mono"
      title={'Copy ' + label}
      aria-label={(copied ? 'Copied ' : 'Copy ') + label + ': ' + text}
      onClick={() => void copy()}
    >
      <code>{text}</code>
      {copied ? <Check className="copied" size={16} /> : <Copy size={16} />}
    </button>
  )
}

export function Spinner() {
  return <LoaderCircle className="spin" size={16} aria-hidden="true" />
}
