// Unified view adapted from Loom's src/web/diff.js (MIT).
import { useId, useMemo, useState } from 'react'
import { ChevronDown, FileMinus, FilePen, FilePlus } from 'lucide-react'
import type { TurnDiff } from '../src/worktrees.js'
import { exact } from './lib.js'
import { Changes } from './ui.js'

type Row = { kind: 'add' | 'del' | 'same' | 'hunk' | 'meta'; text: string; old?: number; next?: number }
type Part = { rows: Row[]; added: number; removed: number; binary: boolean }

/* Git lists files and patches in the same order, so names come from diff.files
   and never from decoding quoted paths in the patch. */
function splitPatch(patch: string): Part[] {
  const parts: Part[] = []
  let part: Part | undefined
  let inHunk = false
  let old = 0
  let next = 0
  for (const line of patch.split('\n')) {
    if (line.startsWith('diff --git ')) {
      part = { rows: [], added: 0, removed: 0, binary: false }
      parts.push(part)
      inHunk = false
      continue
    }
    if (!line || !part || part.binary) continue
    const hunk = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/)
    if (hunk) {
      old = Number(hunk[1])
      next = Number(hunk[2])
      inHunk = true
      part.rows.push({ kind: 'hunk', text: line })
    } else if (!inHunk) {
      if (line.startsWith('Binary files ') || line === 'GIT binary patch') part.binary = true
      else if (!/^(index |--- |\+\+\+ |(new|deleted) file mode 100644)/.test(line))
        part.rows.push({ kind: 'meta', text: line })
    } else if (line[0] === '+') {
      part.rows.push({ kind: 'add', text: line.slice(1), next: next++ })
      part.added++
    } else if (line[0] === '-') {
      part.rows.push({ kind: 'del', text: line.slice(1), old: old++ })
      part.removed++
    } else if (line[0] === ' ')
      part.rows.push({ kind: 'same', text: line.slice(1), old: old++, next: next++ })
    else part.rows.push({ kind: 'meta', text: line.replace(/^\\ /, '') })
  }
  return parts
}

const PAGE = 200

function Lines({ rows, file }: { rows: Row[]; file: string }) {
  const [limit, setLimit] = useState(PAGE)
  return (
    <>
      <div className="diff-scroll" tabIndex={0} role="region" aria-label={'Changes in ' + file}>
        <div className="diff-code">
          {rows.slice(0, limit).map((row, index) =>
            row.kind === 'hunk' || row.kind === 'meta' ? (
              <div key={index} className="diff-line note">
                {row.text}
              </div>
            ) : (
              <div key={index} className={'diff-line ' + row.kind}>
                <span aria-hidden="true">{row.old}</span>
                <span aria-hidden="true">{row.next}</span>
                <span>{row.kind === 'add' ? '+' : row.kind === 'del' ? '−' : ''}</span>
                <code>{row.text}</code>
              </div>
            ),
          )}
        </div>
      </div>
      {rows.length > limit && (
        <button type="button" className="diff-more" onClick={() => setLimit(limit + PAGE * 2)}>
          Show more ({exact(rows.length - limit)} lines left)
        </button>
      )}
    </>
  )
}

export function Diff({ diff }: { diff: TurnDiff }) {
  const { files, patch, truncated } = diff
  const id = useId()
  const parts = useMemo(() => splitPatch(patch), [patch])
  const [closed, setClosed] = useState(() => new Set(files.slice(5).map((file) => file.path)))
  const allOpen = closed.size === 0
  const toggle = (path: string) =>
    setClosed((current) => {
      const next = new Set(current)
      if (!next.delete(path)) next.add(path)
      return next
    })

  return (
    <section className="diff" aria-label="File changes">
      <div className="diff-summary">
        <b>
          {files.length} {files.length === 1 ? 'file' : 'files'}
        </b>
        <Changes value={diff} />
        {files.length > 1 && (
          <button
            type="button"
            className="text-button"
            onClick={() => setClosed(new Set(allOpen ? files.map((file) => file.path) : []))}
          >
            {allOpen ? 'Collapse all' : 'Expand all'}
          </button>
        )}
      </div>
      {files.map(({ path, status }, index) => {
        const part = parts[index]
        const open = !closed.has(path)
        const split = path.lastIndexOf('/') + 1
        const cut = truncated && index >= parts.length - 1
        const [Icon, label, tone] = status.includes('D')
          ? ([FileMinus, 'Deleted', 'del'] as const)
          : /[A?]/.test(status)
            ? ([FilePlus, 'Added', 'add'] as const)
            : ([FilePen, 'Modified', ''] as const)
        return (
          <div key={path} className="diff-file">
            <button
              type="button"
              className="diff-title"
              aria-expanded={open}
              aria-controls={id + index}
              onClick={() => toggle(path)}
            >
              <ChevronDown className="chevron" size={15} aria-hidden="true" />
              <Icon className={tone} size={16} role="img" aria-label={label} />
              <span className="mono">
                <i>{path.slice(0, split)}</i>
                {path.slice(split)}
              </span>
              {part && !part.binary && !cut && <Changes value={part} />}
            </button>
            <div id={id + index} hidden={!open}>
              {open && part && !part.binary && part.rows.length > 0 && <Lines rows={part.rows} file={path} />}
              {open && part?.binary && <p className="diff-note">Binary file. No text preview.</p>}
              {open && cut && !part?.binary && (
                <p className="diff-note">{part ? 'Preview ends here.' : 'Not in this preview.'}</p>
              )}
              {open && !cut && !part?.binary && !part?.rows.length && (
                <p className="diff-note">No text changes.</p>
              )}
            </div>
          </div>
        )
      })}
    </section>
  )
}
