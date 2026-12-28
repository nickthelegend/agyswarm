import type { Edition, Profile, State, Task } from '../src/model.js'
import { usageOf } from '../src/model.js'

export type Lane = 'queued' | 'running' | 'needs' | 'done'
export const lanes: { id: Lane; label: string }[] = [
  { id: 'queued', label: 'Queued' },
  { id: 'running', label: 'Running' },
  { id: 'needs', label: 'Needs you' },
  { id: 'done', label: 'Done' },
]

/** What the right-hand inspector is showing. */
export type Focus = { kind: 'task'; id: string } | { kind: 'account'; id: string } | { kind: 'usage' }

export function laneOf(task: Task): Lane {
  if (task.status === 'queued' || task.status === 'running') return task.status
  return task.status === 'review' || task.status === 'failed' ? 'needs' : 'done'
}

/** Chat replies are tasks too. Only the latest turn of a coding chat sits on the board. */
export const onBoard = (state: State, project: string) =>
  state.tasks.filter(
    (task) =>
      task.project === project && (!task.message || (task.mode === 'accept-edits' && !task.superseded)),
  )

export const isReady = (profile: Profile) =>
  Boolean(profile.checkedAt) && !profile.error && profile.models.length > 0

/** Where a worker runs, in the words used when it was added. */
export const runnerLabel: Record<Profile['runner'], string> = {
  native: 'This computer',
  windows: 'Windows profile',
  private: 'Separate Google account',
  standalone: 'Standalone VM',
  docker: 'Docker',
}

/** Only Windows installers have an edition. */
export const editionLabel: Record<Edition, string> = {
  standalone: 'Standalone edition',
  wsl: 'WSL edition',
  docker: 'Docker edition',
}

/** Windows has two kinds of separate account, so there each goes by where it runs. */
export const runnerName = (runner: Profile['runner'], edition?: Edition) =>
  runner === 'private' && edition && editionLabel[edition] ? 'WSL' : runnerLabel[runner]

/** Has its own Google account inside Linux, without Docker. */
export const isSeparate = (profile: Profile) =>
  profile.runner === 'private' || profile.runner === 'standalone'

export function statusLabel(task: Task): string {
  if (task.status === 'failed') return 'Failed'
  if (task.status === 'review') {
    if (task.noChanges) return 'Waiting for approval'
    if (task.planError) return 'Plan needs attention'
    if (task.proposal?.length) return 'Plan ready'
    return task.mode === 'plan' ? 'Research ready' : 'Ready to review'
  }
  return { queued: 'Queued', running: 'Running', cancelled: 'Cancelled', done: 'Done' }[task.status]
}

export const lastTurn = (task: Task) => task.turns.at(-1)
export const modelOf = (task: Task) => lastTurn(task)?.model || 'CLI default'

export function errorOf(task: Task): string | undefined {
  return task.planError || (task.status === 'failed' ? lastTurn(task)?.error || task.activity : undefined)
}

/** With no diff to open, the reply is the result. Returns its opening words as plain text. */
export function responseOf(task: Task): string {
  if (task.status !== 'done' && task.status !== 'review') return ''
  if (task.changes?.files !== 0 || task.commit) return ''
  // A swarm lead answers in JSON, which the plan already shows.
  if (task.planError || task.proposal?.length || (task.workers?.length ?? 0) > 1) return ''
  const text = (lastTurn(task)?.text ?? '')
    .replace(/^\s*```.*$/gm, '')
    .replace(/^\s*#{1,6}\s+/gm, '')
    .replace(/\*\*|`/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  return text.length > 240 ? text.slice(0, 240).trimEnd() + '…' : text
}

const short = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })
const full = new Intl.NumberFormat('en')
export const compact = (n: number) => short.format(n).toLowerCase().replace('m', 'M').replace('b', 'B')
export const exact = (n: number) => full.format(n)

export const tokensOf = (tasks: Task[]) => usageOf(tasks.flatMap((task) => task.turns))

export function duration(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  const pad = (n: number) => String(n).padStart(2, '0')
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor(seconds / 60) % 60
  return hours ? `${hours}:${pad(minutes)}:${pad(seconds % 60)}` : `${minutes}:${pad(seconds % 60)}`
}

export function ago(time: number, now: number): string {
  const minutes = Math.floor((now - time) / 60_000)
  if (minutes < 1) return 'now'
  if (minutes < 60) return minutes + 'm'
  if (minutes < 1440) return Math.floor(minutes / 60) + 'h'
  return Math.floor(minutes / 1440) + 'd'
}

export const since = (time: number, now: number) => {
  const age = ago(time, now)
  return age === 'now' ? 'just now' : age + ' ago'
}

const hour = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const day = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
})
export function clock(time: number): string {
  const date = new Date(time)
  return (date.toDateString() === new Date().toDateString() ? hour : day).format(date)
}

/** The end of a path is the part that tells two folders apart. */
export function shortPath(root: string): string {
  const parts = root.split(/[\\/]/).filter(Boolean)
  return parts.length > 2 ? '…/' + parts.slice(-2).join('/') : root
}

export function remembered(name: string): string {
  try {
    return localStorage.getItem('agyswarm.' + name) ?? ''
  } catch {
    return ''
  }
}
export function remember(name: string, value: string) {
  try {
    localStorage.setItem('agyswarm.' + name, value)
  } catch {
    /* preferences are optional */
  }
}
