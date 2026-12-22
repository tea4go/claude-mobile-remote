import { EARLIER_STEPS_NOTICE, type Message } from '../session/reducer'

import type { Attachment, ContentBlock } from '../protocol/types'

interface HistoryMessage {
  messageAt?: string
  model?: string
  provider?: string
  blocks?: ContentBlock[]
  textBlockPositions?: [number, number][]
  attachments?: Attachment[]
  id: string
  role: string
  text: string
}

export interface HistoryPage {
  messages: HistoryMessage[] | null
  before: string
}

function sameBlock(a: ContentBlock, b: ContentBlock) {
  if (a.kind === 'thinking' || b.kind === 'thinking') return a.kind === 'thinking' && b.kind === 'thinking' && a.thinking === b.thinking
  return a.kind === b.kind && a.toolUseId === b.toolUseId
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
          sameBlock(message.block, block)))) break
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
function reconcileCurrentTurn(history: HistoryMessage[], live: Message[], baseline?: ReadonlySet<string>): Message[] | undefined {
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
  const marker = current.find(message => message.kind === 'claude' && message.text === EARLIER_STEPS_NOTICE)
  const observed = current.filter(message => message !== marker)
  const matches = (left: Message, right: Message): boolean => {
    if (left.kind === 'block' && right.kind === 'block') return sameBlock(left.block, right.block)
    return left.kind === 'claude' && right.kind === 'claude' && !!left.text && !!right.text && (right.text.startsWith(left.text) || left.text.startsWith(right.text))
  }
  const sameTime = !!input.messageAt && !!stored?.messageAt && Date.parse(input.messageAt) === Date.parse(stored.messageAt)
  const sharedTool = recorded.some(item => item.kind === 'block' && item.block.kind !== 'thinking' && observed.some(other => matches(item, other)))
  const sameReply = (!stored?.messageAt || !input.messageAt || sameTime) && history.filter(row => row.role === 'user' && row.text === input.text).length === 1 &&
    recorded.some(item => item.kind === 'claude' && observed.some(other => other.kind === 'claude' && other.text.startsWith(item.text) && matches(item, other)))
  // SDK history timestamps and the host input clock can differ on a fresh subscription.
  // 当历史末尾的同类用户输入尚未产生文本回复（例如仅执行了工具/正在等待问答），
  // 即使历史更早位置曾发过相同文案，也应与当前 streaming 轮次合并，避免出现重复用户气泡。
  const uniqueInput = history.filter(row => row.role === 'user' && row.text === input.text).length === 1
  const pendingWithoutReply = !recorded.some(item => item.kind === 'claude' && !!item.text)
  const initialTurn = !!baseline?.has(stored?.id ?? '') && nextInput < 0 &&
    observed.some(message => message.kind === 'claude' && message.status === 'streaming') &&
    (uniqueInput || pendingWithoutReply) &&
    (!stored?.messageAt || !input.messageAt || Math.abs(Date.parse(stored.messageAt) - Date.parse(input.messageAt)) <= 5000)
  if (!sameTime && !sharedTool && !sameReply && !initialTurn) return
  const merged = stored ? historyFeed(history.slice(0, boundary)) : []
  merged.push({ ...input, attachments: input.attachments?.length ? input.attachments : stored?.attachments })
  if (marker && (!stored || !recorded.length)) merged.push(marker)
  let cursor = 0
  for (const item of recorded) {
    const index = observed.findIndex((other, i) => i >= cursor && matches(item, other))
    if (index < 0) merged.push({ ...item, requestId: input.requestId })
    else {
      const liveItem = observed[index]
      merged.push(...observed.slice(cursor, index))
      merged.push(item.kind === 'claude' && liveItem.kind === 'claude'
        ? { ...liveItem, text: item.text.length > liveItem.text.length ? item.text : liveItem.text, model: liveItem.model || item.model, provider: liveItem.provider || item.provider } : liveItem)
      cursor = index + 1
    }
  }
  return merged.concat(observed.slice(cursor), live.slice(end))
}

export function mergePCHistory(history: HistoryMessage[], live: Message[], baseline?: ReadonlySet<string>): Message[] {
  const joined = reconcileCurrentTurn(history, live, baseline)
  if (joined) return joined
  const end = baseline ? historyOverlap(history, live, baseline) : history.length
  const earlier = historyFeed(history.slice(0, end))
  const storedInputs = history.slice(end).filter(message => message.role === 'user' && (message.text || message.attachments?.length || !message.blocks?.length))
  let index = 0
  return earlier.concat(live.map(message => {
    if (message.kind !== 'input') return message
    const stored = storedInputs[index++]
    return stored?.attachments?.length && !message.attachments?.length
      ? { ...message, attachments: stored.attachments } : message
  }))
}

function historyFeed(history: HistoryMessage[]): Message[] {
  let turn = history[0]?.id ?? ''
  const earlier: Message[] = []
  let turnModel: string | undefined
  for (const message of history) {
    if (message.role === 'compact') {
      turnModel = undefined
      turn = message.id
      earlier.push({ kind: 'compact', requestId: turn })
      continue
    }
    if (message.role === 'user' && (message.text || message.attachments?.length || !message.blocks?.length)) {
      turnModel = undefined
      turn = message.id
      earlier.push({ kind: 'input', messageAt: message.messageAt, requestId: turn, source: 'terminal', text: message.text, attachments: message.attachments, status: null })
    }
    const blocks = message.blocks ?? []
    let next = 0
    let offset = 0
    if (message.role === 'assistant' && message.model && message.model !== '<synthetic>') turnModel = message.model
    const emitBlocks = (end: number) => {
      while (next < end && next < blocks.length) earlier.push({ kind: 'block', requestId: turn, block: blocks[next++] })
    }
    if (message.role === 'assistant' && message.text) {
      for (const [before, length] of message.textBlockPositions ?? [[blocks.length, message.text.length]]) {
        emitBlocks(before)
        const text = message.text.slice(offset, offset + length)
        if (text) earlier.push({ kind: 'claude', messageAt: message.messageAt, model: turnModel, provider: message.provider, requestId: turn, source: 'terminal', text, status: 'done', error: null })
        offset += length + 1
      }
    }
    emitBlocks(blocks.length)
  }
  return earlier
}
