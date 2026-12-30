import { useMemo, useRef, useState } from 'react'
import { Download } from 'lucide-react'
import type { Project, State, Usage } from '../src/model.js'
import { usageReport } from '../src/usage.js'
import type { UsageRange, UsageReport, UsageRow } from '../src/usage.js'
import type { Focus } from './lib.js'
import { exact } from './lib.js'
import { Avatar, useNow } from './ui.js'
import './usage.css'

type Scope = 'project' | 'all'

const scopes: { id: Scope; label: string }[] = [
  { id: 'project', label: 'This project' },
  { id: 'all', label: 'All projects' },
]
const ranges: { id: UsageRange; label: string }[] = [
  { id: 'all', label: 'All time' },
  { id: '7d', label: '7 days' },
  { id: '24h', label: '24 hours' },
]

/** One exact count, or a clear "Unavailable" — a zero is a real zero, never a gap. */
function Count({ n }: { n?: number }) {
  if (n == null)
    return (
      <span className="uv-na" aria-label="Unavailable" title="Unavailable">
        —
      </span>
    )
  return <span className="uv-num mono">{exact(n)}</span>
}

function coverage(reported: number, turns: number): string {
  if (!turns) return 'No turns'
  if (reported < turns) return `${reported}/${turns} reported`
  return `${turns} turn${turns === 1 ? '' : 's'}`
}

function Row({
  row,
  kind,
  max,
  state,
  onFocus,
}: {
  row: UsageRow
  kind: 'worker' | 'model'
  max: number
  state: State
  onFocus: (focus: Focus) => void
}) {
  const total = row.usage.total
  const hasProfile = kind === 'worker' && state.profiles.some((p) => p.id === row.id)
  const pct = total != null && max > 0 ? (total / max) * 100 : 0
  const partial = row.turns > 0 && row.reported < row.turns

  const head = (
    <>
      {kind === 'worker' &&
        (hasProfile ? (
          <Avatar profiles={state.profiles} id={row.id} />
        ) : (
          <span className="uv-nodot" aria-hidden="true" />
        ))}
      <span className="uv-name" title={row.name}>
        {row.name}
      </span>
      <span className="uv-rowcount">
        <Count n={total} />
      </span>
    </>
  )

  return (
    <li className="uv-row">
      {hasProfile ? (
        <button
          type="button"
          className="uv-rowhead uv-link"
          onClick={() => onFocus({ kind: 'account', id: row.id })}
        >
          {head}
        </button>
      ) : (
        <div className="uv-rowhead">{head}</div>
      )}
      <span className="uv-track" aria-hidden="true">
        <i className={'uv-fill' + (total == null ? ' off' : '')} style={{ width: pct + '%' }} />
      </span>
      <span className={'uv-rowfoot' + (partial ? ' uv-partial' : '')}>
        {coverage(row.reported, row.turns)}
      </span>
    </li>
  )
}

function Panel({
  title,
  rows,
  kind,
  max,
  state,
  onFocus,
}: {
  title: string
  rows: UsageRow[]
  kind: 'worker' | 'model'
  max: number
  state: State
  onFocus: (focus: Focus) => void
}) {
  const [all, setAll] = useState(false)
  const shown = all ? rows : rows.slice(0, 6)
  return (
    <section className="uv-panel">
      <header className="uv-panel-head">
        <h2>{title}</h2>
        <span className="uv-muted">{rows.length}</span>
      </header>
      {rows.length === 0 ? (
        <p className="uv-none">None in range</p>
      ) : (
        <ul className="uv-list">
          {shown.map((row) => (
            <Row key={row.id} row={row} kind={kind} max={max} state={state} onFocus={onFocus} />
          ))}
        </ul>
      )}
      {rows.length > 6 && (
        <button type="button" className="uv-showall" aria-expanded={all} onClick={() => setAll((v) => !v)}>
          {all ? 'Show fewer' : `Show all ${rows.length}`}
        </button>
      )}
    </section>
  )
}

function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: T
  options: { id: T; label: string }[]
  onChange: (value: T) => void
}) {
  return (
    <div className="uv-seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} type="button" aria-pressed={value === o.id} onClick={() => onChange(o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'report'

const breakdown = (usage: Usage): [string, number | undefined][] => {
  const parts: [string, number | undefined][] = [
    ['Input', usage.input],
    ['Output', usage.output],
  ]
  if (usage.cached != null) parts.push(['Cached', usage.cached])
  if (usage.reasoning != null) parts.push(['Reasoning', usage.reasoning])
  return parts
}

export function UsageView({
  state,
  project,
  onFocus,
}: {
  state: State
  project: Project
  onFocus: (focus: Focus) => void
}) {
  const [scope, setScope] = useState<Scope>('project')
  const [range, setRange] = useState<UsageRange>('all')
  const url = useRef<string | undefined>(undefined)

  // Let rolling windows expire even when no new turns arrive.
  const tick = useNow(60_000, range !== 'all')
  const report: UsageReport = useMemo(
    () => usageReport(state, scope === 'all' ? undefined : project.id, range),
    [state, project.id, scope, range, tick],
  )

  const scopeName = scope === 'all' ? 'All projects' : project.name
  const rangeName = ranges.find((r) => r.id === range)!.label
  const empty = report.turns === 0
  const partial = report.reported < report.turns

  const download = () => {
    if (url.current) URL.revokeObjectURL(url.current)
    const blob = new Blob([report.csv], { type: 'text/csv;charset=utf-8' })
    const href = URL.createObjectURL(blob)
    url.current = href
    const date = new Date().toISOString().slice(0, 10)
    const name = `usage-${scope === 'all' ? 'all-projects' : slug(project.name)}-${range}-${date}.csv`
    const a = document.createElement('a')
    a.href = href
    a.download = name
    a.click()
    // Keep the URL alive long enough for the download to start, then release it.
    setTimeout(() => {
      URL.revokeObjectURL(href)
      if (url.current === href) url.current = undefined
    }, 4000)
  }

  return (
    <main className="uv" data-testid="usage" aria-label="Token usage">
      <div className="uv-inner">
        <header className="uv-head">
          <h1>Token usage</h1>
          <div className="uv-controls">
            <Segmented label="Scope" value={scope} options={scopes} onChange={setScope} />
            <Segmented label="Period" value={range} options={ranges} onChange={setRange} />
          </div>
          {!empty && (
            <button type="button" className="uv-export" aria-label="Export CSV" onClick={download}>
              <Download size={16} aria-hidden="true" />
              Export CSV
            </button>
          )}
        </header>

        {empty ? (
          <div className="uv-empty">
            <p className="uv-empty-title">No usage yet</p>
            <p className="uv-muted">
              No turns for {scopeName} in {rangeName.toLowerCase()}.
            </p>
          </div>
        ) : (
          <>
            <section className="uv-total">
              <div className="uv-total-main">
                <span className="uv-label">Total tokens</span>
                <strong className="uv-big" data-testid="usage-total">
                  {report.usage.total == null ? (
                    <span className="uv-na">Unavailable</span>
                  ) : (
                    exact(report.usage.total)
                  )}
                </strong>
                <span className="uv-scope">{scopeName}</span>
              </div>
              <dl className="uv-breakdown">
                {breakdown(report.usage).map(([label, n]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>
                      <Count n={n} />
                    </dd>
                  </div>
                ))}
              </dl>
            </section>

            <p className={'uv-cover' + (partial ? ' uv-partial' : '')}>
              <strong>
                {report.reported}/{report.turns}
              </strong>{' '}
              {report.turns === 1 ? 'turn' : 'turns'} reported
              {partial && ` · ${report.turns - report.reported} missing`}
            </p>

            <div className="uv-panels">
              <Panel
                title="Workers"
                rows={report.workers}
                kind="worker"
                max={report.usage.total ?? 0}
                state={state}
                onFocus={onFocus}
              />
              <Panel
                title="Models"
                rows={report.models}
                kind="model"
                max={report.usage.total ?? 0}
                state={state}
                onFocus={onFocus}
              />
            </div>
          </>
        )}
      </div>
    </main>
  )
}
