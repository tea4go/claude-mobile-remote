import type { Message } from '../session/reducer'

interface HistoryMessage {
  id: string
  role: string
  text: string
}

export interface HistoryPage {
  messages: HistoryMessage[] | null
  before: string
}

function historyOverlap(history: HistoryMessage[], live: Message[], baseline: ReadonlySet<string>): number {
  const firstInput = live[0]
  if (firstInput?.kind !== 'input' || !firstInput.requestId) return history.length

  // Only a contiguous suffix written after the baseline can overlap live turns.
  let firstNew = history.length
  while (firstNew > 0 && !baseline.has(history[firstNew - 1].id)) firstNew--
  if (firstNew === 0 && baseline.size > 0) return history.length
  const inputs = live.filter(message => message.kind === 'input')
  const matches: number[] = []

  for (let start = firstNew; start < history.length; start++) {
    if (history[start].role !== 'user' || history[start].text !== firstInput.text) continue

    let cursor = start
    for (const input of inputs) {
      const storedInput = history[cursor]
      if (storedInput?.role !== 'user' || storedInput.text !== input.text || !input.requestId) break
      cursor++
      const replies: string[] = []
      while (history[cursor]?.role === 'assistant') replies.push(history[cursor++].text)
      const visible = live.flatMap(message => message.kind === 'claude' && message.requestId === input.requestId && message.text
        ? [message.text] : []).join('\n')
      const persisted = replies.join('\n')
      if (persisted !== visible && (cursor < history.length || !visible.startsWith(persisted))) break
      if (cursor === history.length) {
        matches.push(start)
        break
      }
    }
  }
  return matches.length === 1 ? matches[0] : history.length
}

export function mergePCHistory(history: HistoryMessage[], live: Message[], baseline?: ReadonlySet<string>): Message[] {
  const end = baseline ? historyOverlap(history, live, baseline) : history.length
  const earlier = history.slice(0, end).map((message): Message => message.role === 'user'
    ? { kind: 'input', requestId: message.id, source: 'terminal', text: message.text, status: null }
    : { kind: 'claude', requestId: message.id, source: 'terminal', text: message.text, status: 'done', error: null })
  return earlier.concat(live)
}
