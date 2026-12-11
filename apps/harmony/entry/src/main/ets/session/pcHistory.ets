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
    if (row.role === 'compact') {
      turn = row.id
      messages.push({ kind: 'compact', requestId: turn })
      continue
    }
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
      const answer: ClaudeFeedMessage = { kind: 'claude', source: 'terminal', requestId: turn,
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
        if (row.role === 'compact') break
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

// A phone can subscribe after the current input is already in the first history page.
function reconcileCurrentTurn(history: PCHistoryMessage[], live: FeedMessage[]): FeedMessage[] | undefined {
  const input = live[0]
  if (input?.kind !== 'input' || !input.requestId) return
  let boundary = history.length - 1
  for (; boundary >= 0; boundary--) {
    const row = history[boundary]
    if (row.role === 'compact' || (row.role === 'user' && (row.text || row.attachments?.length || !row.blocks?.length))) break
  }
  const stored = history[boundary]
  if (stored && (stored.role !== 'user' || stored.text !== input.text)) return
  const nextInput = live.findIndex((message, i) => i > 0 && (message.kind === 'input' || message.kind === 'compact'))
  const end = nextInput < 0 ? live.length : nextInput
  const current = live.slice(1, end)
  const recorded = stored ? historyFeed(history.slice(boundary)).slice(1) : historyFeed(history)
  const marker = current.find(message => message.kind === 'claude' && message.text === '[较早的执行过程未同步]')
  const observed = current.filter(message => message !== marker)
  const matches = (left: FeedMessage, right: FeedMessage): boolean => {
    if (left.kind === 'block' && right.kind === 'block') return left.block.kind !== 'thinking' &&
      right.block.kind !== 'thinking' && left.block.kind === right.block.kind && left.block.toolUseId === right.block.toolUseId
    return left.kind === 'claude' && right.kind === 'claude' && !!left.text && right.text.startsWith(left.text)
  }
  const sameTime = !!input.messageAt && !!stored?.messageAt && Date.parse(input.messageAt) === Date.parse(stored.messageAt)
  const sharedTool = recorded.some(item => item.kind === 'block' && observed.some(other => matches(item, other)))
  const sameReply = (!stored?.messageAt || !input.messageAt || sameTime) && history.filter(row => row.role === 'user' && row.text === input.text).length === 1 &&
    recorded.some(item => item.kind === 'claude' && observed.some(other => matches(item, other)))
  if (!sameTime && !sharedTool && !sameReply) return
  const merged = stored ? historyFeed(history.slice(0, boundary)) : new Array<FeedMessage>()
  const mergedInput: InputFeedMessage = { kind: 'input', source: input.source, requestId: input.requestId,
    text: input.text, messageAt: input.messageAt, status: input.status, processingStarted: input.processingStarted,
    attachments: input.attachments?.length ? input.attachments : stored?.attachments }
  merged.push(mergedInput)
  if (marker && (!stored || !recorded.length)) merged.push(marker)
  let cursor = 0
  for (const item of recorded) {
    const index = observed.findIndex((other, i) => i >= cursor && matches(item, other))
    if (index < 0) { item.requestId = input.requestId; merged.push(item) }
    else {
      merged.push(...observed.slice(cursor, index + 1))
      cursor = index + 1
    }
  }
  return merged.concat(observed.slice(cursor), live.slice(end))
}

export function mergeHistory(rows: PCHistoryMessage[], live: FeedMessage[], baseline: Set<string>): FeedMessage[] {
  const joined = reconcileCurrentTurn(rows, live)
  if (joined) return joined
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
