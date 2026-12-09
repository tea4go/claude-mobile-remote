import type { FeedMessage, InputFeedMessage, BlockFeedMessage, ClaudeFeedMessage } from './model'
import type { Attachment, ContentBlock } from '../protocol/types'

export interface PCHistoryMessage {
  id: string
  text: string
  role: string
  messageAt?: string
  model?: string
  provider?: string
  attachments?: Attachment[]
  blocks?: ContentBlock[]
}

export function historyFeed(rows: PCHistoryMessage[]): FeedMessage[] {
  const messages: FeedMessage[] = []
  let turn = rows[0]?.id ?? ''
  for (const row of rows) {
    if (row.role === 'user' && (row.text || row.attachments?.length || !row.blocks?.length)) {
      turn = row.id
      const input: InputFeedMessage = { kind: 'input', source: 'terminal', requestId: turn,
        text: row.text, attachments: row.attachments, status: '', messageAt: row.messageAt }
      messages.push(input)
    }
    for (const block of row.blocks ?? []) {
      const step: BlockFeedMessage = { kind: 'block', requestId: turn, block: block }
      messages.push(step)
    }
    if (row.role === 'assistant' && row.text) {
      const answer: ClaudeFeedMessage = { kind: 'claude', source: 'terminal', requestId: row.id,
        text: row.text, status: 'done', error: null, messageAt: row.messageAt, model: row.model, provider: row.provider }
      messages.push(answer)
    }
  }
  return messages
}

function historyOverlap(history: PCHistoryMessage[], live: FeedMessage[], baseline: Set<string>): number {
  const firstInput = live[0]
  if (firstInput?.kind !== 'input' || !firstInput.requestId) return history.length

  // Only a contiguous suffix written after the baseline can overlap live turns.
  let firstNew = history.length
  while (firstNew > 0 && !baseline.has(history[firstNew - 1].id)) firstNew--
  if (firstNew === 0 && baseline.size > 0) return history.length
  const inputs: InputFeedMessage[] = []
  for (const message of live) { if (message.kind === 'input') inputs.push(message) }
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
        if (row.role === 'user' && (row.text || row.attachments?.length || !row.blocks?.length)) break
        if (row.blocks?.some(block => !live.some(message => message.kind === 'block' && message.requestId === input.requestId &&
          message.block.kind !== 'thinking' && block.kind !== 'thinking' && message.block.kind === block.kind && message.block.toolUseId === block.toolUseId))) break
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

export function mergeHistory(rows: PCHistoryMessage[], live: FeedMessage[], baseline: Set<string>): FeedMessage[] {
  const end = historyOverlap(rows, live, baseline)
  const merged = historyFeed(rows.slice(0, end))
  const stored = rows.slice(end).filter(row => row.role === 'user' && (row.text || row.attachments?.length || !row.blocks?.length))
  let index = 0
  for (const message of live) {
    if (message.kind === 'input') {
      const attachments = stored[index++]?.attachments
      if (attachments?.length && !message.attachments?.length) {
        const copy: InputFeedMessage = { kind: 'input', text: message.text, requestId: message.requestId, source: message.source,
          status: message.status, messageAt: message.messageAt, processingStarted: message.processingStarted, attachments }
        merged.push(copy)
        continue
      }
    }
    merged.push(message)
  }
  return merged
}
