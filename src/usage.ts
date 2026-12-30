import type { State, Usage } from './model.js'

type Counts = { turns: number; reported: number; usage: Usage }
export type UsageRow = Counts & { id: string; name: string }
export type UsageReport = Counts & { workers: UsageRow[]; models: UsageRow[]; csv: string }
export type UsageRange = 'all' | '24h' | '7d'
const fields = ['input', 'output', 'cached', 'reasoning', 'total'] as const

function counts(): Counts {
  return { turns: 0, reported: 0, usage: {} }
}

function row(rows: Map<string, UsageRow>, id: string, name: string) {
  let item = rows.get(id)
  if (!item) {
    item = { id, name, ...counts() }
    rows.set(id, item)
  }
  return item
}

function ordered(rows: Map<string, UsageRow>) {
  return [...rows.values()].sort(
    (a, b) => (b.usage.total ?? -1) - (a.usage.total ?? -1) || a.name.localeCompare(b.name),
  )
}

function reading(raw?: Usage): Usage {
  const result: Usage = {}
  for (const key of fields) {
    const n = raw?.[key]
    if (n != null && Number.isSafeInteger(n) && n >= 0) result[key] = n
  }
  // Cached and reasoning counts overlap the other categories.
  if (result.total == null && result.input != null && result.output != null) {
    const sum = result.input + result.output
    if (Number.isSafeInteger(sum)) result.total = sum
  }
  return result
}

function add(item: Counts, usage: Usage) {
  item.turns++
  if (usage.total != null) item.reported++
  for (const key of fields) {
    const n = usage[key]
    if (n != null) item.usage[key] = (item.usage[key] ?? 0) + n
  }
}

function quoted(value: string) {
  // The names are user-controlled. Keep spreadsheet formulas inert even after whitespace trimming.
  const text = value.replace(/[\x00-\x1f]+/g, ' ').replace(/"/g, '""')
  return '"' + (/^\s*[=+@-]/.test(text) ? "'" : '') + text + '"'
}

export function usageReport(
  state: State,
  projectId: string | undefined,
  range: UsageRange,
  now = Date.now(),
): UsageReport {
  const since = range === 'all' ? -Infinity : now - (range === '24h' ? 1 : 7) * 86400000
  const projects = new Map(state.projects.map((p) => [p.id, p.name]))
  const profiles = new Map(state.profiles.map((p) => [p.id, p.name]))
  const workers = new Map<string, UsageRow>()
  const models = new Map<string, UsageRow>()
  const groups = new Map<string, Counts & { labels: string[] }>()
  const summary = counts()
  for (const task of state.tasks) {
    if (projectId !== undefined && projectId !== task.project) continue
    const worker = profiles.get(task.agent) ?? 'Unknown worker'
    for (const turn of task.turns) {
      const at = turn.startedAt
      if (at == null || !Number.isFinite(at) || at < since || at > now) continue
      const usage = reading(turn.usage)
      const model = turn.model || 'CLI default'
      add(summary, usage)
      add(row(workers, task.agent, worker), usage)
      add(row(models, turn.model, model), usage)
      const key = JSON.stringify([task.project, task.agent, turn.model])
      let group = groups.get(key)
      if (!group) {
        group = { labels: [projects.get(task.project) ?? 'Unknown project', worker, model], ...counts() }
        groups.set(key, group)
      }
      add(group, usage)
    }
  }
  const lines = ['Project,Worker,Model,Turns,Reported,Input,Output,Cached,Reasoning,Total']
  for (const { labels, turns, reported, usage } of groups.values())
    lines.push([...labels.map(quoted), turns, reported, ...fields.map((k) => usage[k])].join(','))
  return { ...summary, workers: ordered(workers), models: ordered(models), csv: lines.join('\r\n') + '\r\n' }
}
