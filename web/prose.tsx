import { useMemo } from 'react'
import type { ReactNode } from 'react'

/* The small part of Markdown agents actually use. It builds React nodes, so
   nothing an agent writes is ever treated as HTML. */
type Block =
  | { kind: 'text' | 'heading' | 'code'; text: string }
  | { kind: 'list'; ordered: boolean; start: number; items: string[] }

function parse(source: string): Block[] {
  const blocks: Block[] = []
  let code: string[] | undefined
  let open = false
  for (const line of source.replace(/\r\n/g, '\n').split('\n')) {
    if (/^\s*```/.test(line)) {
      if (code) {
        blocks.push({ kind: 'code', text: code.join('\n') })
        code = undefined
      } else code = []
      open = false
      continue
    }
    if (code) {
      code.push(line)
      continue
    }
    if (!line.trim()) {
      open = false
      continue
    }
    const heading = line.match(/^#{1,6}\s+(.+)/)
    if (heading) {
      blocks.push({ kind: 'heading', text: heading[1] })
      open = false
      continue
    }
    const last = blocks.at(-1)
    const item = line.match(/^\s*(?:[-*]|(\d+)[.)])\s+(.+)/)
    if (item) {
      const ordered = item[1] !== undefined
      if (last?.kind === 'list' && last.ordered === ordered) last.items.push(item[2])
      else blocks.push({ kind: 'list', ordered, start: Number(item[1] ?? 1), items: [item[2]] })
      open = true
      continue
    }
    if (open && last?.kind === 'text') last.text += '\n' + line
    else if (open && last?.kind === 'list') last.items[last.items.length - 1] += ' ' + line.trim()
    else blocks.push({ kind: 'text', text: line })
    open = true
  }
  // A fence still open means the reply is still arriving.
  if (code) blocks.push({ kind: 'code', text: code.join('\n') })
  return blocks
}

const marks = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\))/

function inline(text: string): ReactNode[] {
  return text.split(marks).map((part, index) => {
    if (index % 2 === 0) return part
    if (part.startsWith('`')) return <code key={index}>{part.slice(1, -1)}</code>
    if (part.startsWith('**')) return <strong key={index}>{part.slice(2, -2)}</strong>
    const split = part.lastIndexOf('](')
    return (
      <a key={index} href={part.slice(split + 2, -1)} target="_blank" rel="noreferrer noopener">
        {part.slice(1, split)}
      </a>
    )
  })
}

export function Prose({ text }: { text: string }) {
  const blocks = useMemo(() => parse(text), [text])
  return (
    <div className="prose">
      {blocks.map((block, index) => {
        if (block.kind === 'code')
          return (
            <pre key={index} tabIndex={0}>
              <code>{block.text}</code>
            </pre>
          )
        if (block.kind === 'heading')
          return (
            <p key={index} className="prose-heading">
              {inline(block.text)}
            </p>
          )
        if (block.kind === 'text') return <p key={index}>{inline(block.text)}</p>
        if (block.kind !== 'list') return null
        const items = block.items.map((item, row) => <li key={row}>{inline(item)}</li>)
        return block.ordered ? (
          <ol key={index} start={block.start}>
            {items}
          </ol>
        ) : (
          <ul key={index}>{items}</ul>
        )
      })}
    </div>
  )
}
