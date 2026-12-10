import type { Message } from '../session/reducer'

import type { Attachment, ContentBlock } from '../protocol/types'

interface HistoryMessage {
  messageAt?: string
  model?: string
  provider?: string
  blocks?: Exclude<ContentBlock, { kind: 'thinking' }>[]
  attachments?: Attachment[]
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
      while (cursor < history.length) {
        const row = history[cursor]
        if (row.role === 'compact') break
        if (row.role === 'user' && (row.text || row.attachments?.length || !row.blocks?.length)) break
        if (row.blocks?.some(block => !live.some(message => message.kind === 'block' && message.requestId === input.requestId &&
          message.block.kind === block.kind && message.block.toolUseId === block.toolUseId))) break
        if (row.text) replies.push(row.text)
        cursor++
      }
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
  let turn = history[0]?.id ?? ''
  const earlier: Message[] = []
  for (const message of history.slice(0, end)) {
    if (message.role === 'compact') {
      turn = message.id
      earlier.push({ kind: 'compact', requestId: turn })
      continue
    }
    if (message.role === 'user' && (message.text || message.attachments?.length || !message.blocks?.length)) {
      turn = message.id
      earlier.push({ kind: 'input', messageAt: message.messageAt, requestId: turn, source: 'terminal', text: message.text, attachments: message.attachments, status: null })
    }
    for (const block of message.blocks ?? []) earlier.push({ kind: 'block', requestId: turn, block })
    if (message.role === 'assistant' && message.text) earlier.push({ kind: 'claude', messageAt: message.messageAt, model: message.model, provider: message.provider, requestId: turn, source: 'terminal', text: message.text, status: 'done', error: null })
  }
  const storedInputs = history.slice(end).filter(message => message.role === 'user' && (message.text || message.attachments?.length || !message.blocks?.length))
  let index = 0
  return earlier.concat(live.map(message => {
    if (message.kind !== 'input') return message
    const stored = storedInputs[index++]
    return stored?.attachments?.length && !message.attachments?.length
      ? { ...message, attachments: stored.attachments } : message
  }))
}
