import type { State } from './model.js'

export const HISTORY_LIMIT = 16
// Use one selection and truncation rule for the composer and the actual CLI
// prompt. At dispatch stop before the user message that spawned this task.
export function previewHistory(
  state: State,
  project: string,
  thread: string,
  agent: string,
  share: boolean,
  fresh: boolean,
  before?: string,
): { from: string; text: string }[] {
  if (fresh) return []
  const last =
    before === undefined
      ? state.messages.length
      : state.messages.findIndex(
          (m) => m.id === before && m.project === project && (m.thread ?? 'main') === thread,
        )
  const result: { from: string; text: string }[] = []
  for (let i = last - 1; i >= 0 && result.length < HISTORY_LIMIT; i--) {
    const m = state.messages[i]
    if (m.project !== project || (m.thread ?? 'main') !== thread || !m.text) continue
    if (!share && m.sender !== agent && !(m.sender === 'user' && m.recipients?.includes(agent))) continue
    const from =
      m.sender === 'user' ? 'User' : (state.profiles.find((p) => p.id === m.sender)?.name ?? 'Worker')
    result.push({ from, text: m.text.slice(-1600) })
  }
  return result.reverse()
}
