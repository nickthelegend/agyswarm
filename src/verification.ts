import type { Profile, State } from './model.js'

// A process restart is insufficient. Allow a conservative clock-skew margin.
// This is an estimate from system uptime, never an assertion of Google identity.
export function restoreKind(lastReadyAt: number | undefined, now: number, uptimeSeconds: number) {
  return lastReadyAt &&
    lastReadyAt > 0 &&
    Number.isFinite(uptimeSeconds) &&
    uptimeSeconds > 0 &&
    lastReadyAt < now - uptimeSeconds * 1000 - 10000
    ? ('after-restart' as const)
    : ('startup' as const)
}

export function canVerify(p: Profile) {
  return (
    p.runner === 'windows' &&
    !!p.windowsUser &&
    p.remembered &&
    p.checkedAt &&
    !p.error &&
    !p.paused &&
    p.models.length > 0
  )
}

type Result = {
  status: 'pending' | 'parallel' | 'sequential' | 'failed' | 'unconfirmed'
  names: string[]
  project: string
  at: number
  overlapMs?: number
  afterRestart: boolean
}

export function verificationResult(state: State): Result | undefined {
  const record = state.windowsCheck
  if (!record?.message) return
  const tasks = state.tasks.filter((t) => t.message === record.message)
  if (tasks.length !== 2 || tasks[0].agent === tasks[1].agent) return
  const pair: Result = {
    names: tasks.map((t) => state.profiles.find((p) => p.id === t.agent)?.name ?? 'Removed worker'),
    project: state.projects.find((p) => p.id === tasks[0].project)?.name ?? 'Previous project',
    at: tasks[0].createdAt,
    afterRestart: record.afterRestart === true,
    status: 'unconfirmed',
  }
  // Only the two original attempts count. A retry is a separate turn.
  const turns = tasks.map((t) => t.turns[0])
  if (tasks.some((t, i) => !turns[i].endedAt && (t.status === 'queued' || t.status === 'running')))
    return { ...pair, status: 'pending' }
  if (turns.some((t) => !!t.error || !t.text.trim() || !t.endedAt)) return { ...pair, status: 'failed' }
  const [a, b] = turns
  if (
    a.cliFirstMs == null ||
    b.cliFirstMs == null ||
    a.cliResultMs == null ||
    b.cliResultMs == null ||
    a.cliFirstMs >= a.cliResultMs ||
    b.cliFirstMs >= b.cliResultMs
  )
    return pair
  const overlap = Math.min(a.cliResultMs, b.cliResultMs) - Math.max(a.cliFirstMs, b.cliFirstMs)
  return overlap > 0
    ? { ...pair, status: 'parallel', overlapMs: Math.max(1, Math.round(overlap)) }
    : { ...pair, status: 'sequential' }
}
