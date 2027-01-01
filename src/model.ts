import type { Worktree } from './worktrees.js'

export type Edition = 'standalone' | 'wsl' | 'docker'
export type Profile = {
  windowsUser?: string
  lastWindowsReadyAt?: number
  windowsIdentity?: 'matched' | 'reported' | 'unavailable'
  windowsRestored?: 'startup' | 'after-restart'
  remembered?: boolean
  paused?: boolean
  id: string
  name: string
  runner: 'windows' | 'native' | 'private' | 'standalone' | 'docker'
  model: string
  models: string[]
  plan: string
  checkedAt?: number
  error?: string
  quota?: string
  quotaError?: string
}
export function isIsolated(runner: unknown): runner is 'private' | 'standalone' {
  return runner === 'private' || runner === 'standalone'
}
export type Project = {
  id: string
  name: string
  root: string
  branch: string
  base: string
  dirty: boolean
  instructions?: string
}
export type Usage = { input?: number; output?: number; total?: number; cached?: number; reasoning?: number }
export type Turn = {
  cliFirstMs?: number
  cliResultMs?: number
  events?: string[]
  prompt: string
  text: string
  usage?: Usage
  model: string
  startedAt?: number
  endedAt?: number
  error?: string
}
export type Status = 'queued' | 'running' | 'failed' | 'cancelled' | 'review' | 'done'
export type Worker = { agent: string; model: string; effort: string }
export type PlanItem = Worker & { id: string; title: string; prompt: string; dependsOn: string[] }
export type Task = {
  id: string
  project: string
  title: string
  agent: string
  createdAt: number
  mode: 'plan' | 'accept-edits'
  effort: string
  status: Status
  turns: Turn[]
  activity?: string
  conversationId?: string
  resetConversation?: boolean
  tree?: Worktree
  commit?: string
  dependsOn: string[]
  workers?: Worker[]
  proposal?: PlanItem[]
  planError?: string
  changes?: { added: number; removed: number; files: number }
  noChanges?: boolean
  cleanup?: boolean
  message?: string
  thread?: string
  access?: 'plan' | 'edit' | 'full'
  shareContext?: boolean
  freshContext?: boolean
  skills?: string[]
  files?: string[]
  superseded?: boolean
}
export type Message = {
  thread?: string
  id: string
  project: string
  sender: string
  text: string
  time: number
  recipients?: string[]
  task?: string
}
export type State = {
  windowsAccountTags?: Record<string, string>
  windowsCheck?: { message: string; afterRestart: boolean; accounts?: 'manual' | 'reported' | 'matched' }
  maxParallel?: number
  cliInstall?: {
    phase: 'downloading' | 'verifying' | 'installing'
    received: number
    total?: number
    bytesPerSecond?: number
  }
  desktop?: boolean
  edition?: Edition
  threads?: { id: string; project: string; title: string }[]
  messages: Message[]
  profiles: Profile[]
  tasks: Task[]
  projects: Project[]
  paused: boolean
  demo: boolean
}
export const efforts = ['', 'low', 'medium', 'high', 'xhigh', 'max']
export function usageOf(turns: Turn[]): Usage {
  const stats: Usage = {}
  for (const { usage } of turns) {
    if (!usage) continue
    for (const key of ['input', 'output', 'total', 'cached', 'reasoning'] as const) {
      const n =
        usage[key] ??
        (key === 'total' && usage.input != null && usage.output != null
          ? usage.input + usage.output
          : undefined)
      if (n != null) stats[key] = (stats[key] ?? 0) + n
    }
  }
  return stats
}

export function isParallelLimit(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 32
}

export function field(v: unknown, label: string, max = 120, optional = false): string {
  if (optional && v == null) return ''
  if (typeof v !== 'string' || (!optional && !v.trim()) || v.length > max || v.includes('\0'))
    throw new Error('Invalid ' + label + ' (up to ' + max + ' characters).')
  return v.trim()
}

// Adapted from Loom's src/core/orchestra-r4/model.ts. Validate before enqueueing
// anything, and let the operator alone pin the account, model and effort.
export function validatePlan(input: unknown, workers: Worker[]): PlanItem[] {
  const raw = Array.isArray(input) ? input : (input as { tasks?: unknown })?.tasks
  if (!Array.isArray(raw) || !raw.length || raw.length > 32) throw new Error('A plan must have 1–32 tasks.')
  const tasks: PlanItem[] = raw.map((t) => {
    if (!t || typeof t !== 'object' || typeof t.id !== 'string' || !/^[-\w]{1,64}$/.test(t.id))
      throw new Error('Invalid task ID.')
    if (!Array.isArray(t.dependsOn) || t.dependsOn.some((d: unknown) => typeof d !== 'string'))
      throw new Error('Dependencies must be task IDs.')
    const worker = workers.find((w) => w.agent === t.agent)
    if (!worker) throw new Error('The plan references a session outside this swarm.')
    return {
      id: t.id,
      title: field(t.title, 'title'),
      prompt: field(t.prompt, 'instructions', 16000),
      ...worker,
      dependsOn: [...new Set<string>(t.dependsOn)],
    }
  })
  const ids = new Set(tasks.map((t) => t.id))
  if (ids.size !== tasks.length) throw new Error('Duplicate task ID.')
  const visiting = new Set<string>(),
    visited = new Set<string>()
  function visit(id: string) {
    if (visiting.has(id)) throw new Error('Plan dependencies contain a cycle.')
    if (visited.has(id)) return
    if (!ids.has(id)) throw new Error('Unknown dependency ' + id)
    visiting.add(id)
    for (const dep of tasks.find((t) => t.id === id)!.dependsOn) visit(dep)
    visiting.delete(id)
    visited.add(id)
  }
  tasks.forEach((t) => visit(t.id))
  return tasks
}

export function proposalFrom(text: string, workers: Worker[]): PlanItem[] {
  const json = text.match(/```(?:loom|json)?\s*([\s\S]*?)```/i)?.[1] ?? text
  try {
    return validatePlan(JSON.parse(json.trim()), workers)
  } catch (e) {
    if (e instanceof SyntaxError)
      throw new Error('The planner returned an unreadable plan. Ask it to return only JSON.')
    throw e
  }
}
