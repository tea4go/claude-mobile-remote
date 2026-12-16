import type { FeedMessage, ClaudeFeedMessage, BlockFeedMessage } from '../session/model'
import type { Attachment } from '../protocol/types'
import { toolStatusesByTurn } from '../session/stepIndex'

export interface ActivityFeedGroup { kind: 'activity'; direct?: boolean; requestId: string; blocks: Array<BlockFeedMessage>; inlineStatuses?: string[]; timeline?: Array<ClaudeFeedMessage | ActivityFeedGroup> }
export interface CollapsedTurn { kind: 'collapsed'; requestId: string; expanded: boolean }
export interface TurnPanel {
  kind: 'turn'
  requestId: string
  parts: Array<ActivityFeedGroup | ClaudeFeedMessage>
  last?: ClaudeFeedMessage
  final?: ClaudeFeedMessage
}
export type FeedRow = FeedMessage | ActivityFeedGroup | CollapsedTurn | TurnPanel

export function projectPCTurns(messages: FeedMessage[]): FeedRow[] {
  const result: FeedRow[] = []
  let statuses: Map<string, string> | undefined
  let parts: Array<ActivityFeedGroup | ClaudeFeedMessage> = []
  const flush = (): void => {
    if (!parts.length) return
    if (parts.length === 1 && parts[0].kind === 'claude') { result.push(parts[0]); parts = []; return }
    const blocks: BlockFeedMessage[] = []
    const texts: ClaudeFeedMessage[] = []
    let last: ClaudeFeedMessage | undefined
    let model: string | undefined
    let provider: string | undefined
    for (const part of parts) {
      if (part.kind === 'activity') blocks.push(...part.blocks)
      else {
        last = part
        model = part.model || model
        provider = part.provider || provider
        if (part.text) texts.push(part)
      }
    }
    if (last && (model !== last.model || provider !== last.provider)) {
      last = { kind: 'claude', source: last.source, requestId: last.requestId, text: last.text, status: last.status,
        error: last.error, messageAt: last.messageAt, model, provider }
    }
    const final = last?.status === 'done' && parts[parts.length - 1].kind === 'claude' ? texts[texts.length - 1] : undefined
    const id = parts[0].requestId
    const long = blocks.length + texts.length > 12
    const fold = parts.some(part => part.requestId !== id) || (last?.status === 'streaming' ? long :
      final ? blocks.length > 0 : long || blocks.filter(item => item.block.kind === 'tool_use').length >= 3)
    const visible: Array<ActivityFeedGroup | ClaudeFeedMessage> = []
    const timeline = parts.filter(part => part !== final)
    if (last?.status === 'streaming') {
      const all: ActivityFeedGroup = { kind: 'activity', requestId: id, blocks, timeline }
      if (long && blocks.length) visible.push(all)
      if (!statuses) statuses = toolStatusesByTurn(messages)
      let index = 0
      for (const part of parts) {
        if (part.kind === 'claude') {
          if (part.text) { visible.push(part); index++ }
          continue
        }
        const rows: ActivityFeedGroup = { kind: 'activity', requestId: part.requestId, blocks: [], inlineStatuses: [] }
        for (const item of part.blocks) {
          const block = item.block
          const status = block.kind === 'thinking' ? '' : statuses.get(JSON.stringify([item.requestId, block.toolUseId])) ?? ''
          if (!long || index >= blocks.length + texts.length - 6 || status === '进行中') {
            rows.blocks.push(item)
            rows.inlineStatuses?.push(status)
          }
          index++
        }
        if (rows.blocks.length) visible.push(rows)
      }
    } else if (fold) {
      if (blocks.length) visible.push({ kind: 'activity', requestId: id, blocks, timeline })
      if (final) visible.push(final)
      else if (!blocks.length) visible.push(...texts)
    } else visible.push(...parts)
    result.push({ kind: 'turn', requestId: id, parts: visible, final, last })
    parts = []
  }
  for (const row of projectFeed(messages)) {
    if (row.kind === 'activity' || row.kind === 'claude') parts.push(row)
    else { flush(); result.push(row) }
  }
  flush()
  return result
}

function turnId(row: FeedRow): string {
  return row.kind === 'activity' || row.kind === 'claude' ? row.requestId : ''
}
interface TurnBounds { first: number; last: number; final: number; activities: number; contiguous: boolean }
export function collapseLongTurns(rows: Array<FeedRow>, expanded: Set<string>): Array<FeedRow> {
  const bounds: Map<string, TurnBounds> = new Map()
  rows.forEach((row: FeedRow, index: number) => {
    const id = turnId(row)
    if (id.length === 0) return
    const previous = bounds.get(id)
    if (previous === undefined) bounds.set(id, { first: index, last: index, final: row.kind === 'claude' ? index : -1, activities: row.kind === 'activity' ? 1 : 0, contiguous: true })
    else {
      for (let i = previous.last + 1; i < index; i += 1) if (turnId(rows[i]) !== id) previous.contiguous = false
      previous.last = index
      if (row.kind === 'claude') previous.final = index
      if (row.kind === 'activity') previous.activities += 1
    }
  })
  const result: Array<FeedRow> = []
  rows.forEach((row: FeedRow, index: number) => {
    const id = turnId(row); const group = bounds.get(id)
    if (group !== undefined && group.activities >= 8 && group.contiguous && group.final === group.last) {
      if (index === group.first) result.push({ kind: 'collapsed', requestId: id, expanded: expanded.has(id) })
      if (index < group.final && !expanded.has(id)) return
    }
    result.push(row)
  })
  return result
}

// Only adjacent blocks in the same turn form a group; no attachment bytes in keys.
export function projectFeed(messages: Array<FeedMessage>): Array<FeedRow> {
  const rows: Array<FeedRow> = []
  const parents = new Set<string>()
  for (const message of messages) {
    if (message.kind === 'block' && message.block.kind === 'tool_use') parents.add(JSON.stringify([message.requestId, message.block.toolUseId]))
  }
  for (const message of messages) {
    if (message.kind === 'block' && message.block.kind !== 'thinking') {
      const block = message.block
      if (block.parentToolUseId !== undefined && parents.has(JSON.stringify([message.requestId, block.parentToolUseId]))) continue
      if (block.kind === 'tool_result' && parents.has(JSON.stringify([message.requestId, block.toolUseId]))) continue
    }
    const previous = rows.length > 0 ? rows[rows.length - 1] : undefined
    if (message.kind === 'block') {
      if (previous !== undefined && previous.kind === 'activity' && previous.requestId === message.requestId) previous.blocks.push(message)
      else rows.push({ kind: 'activity', requestId: message.requestId, blocks: [message] })
    } else rows.push(message)
  }
  return rows
}
export function feedRenderKey(message: FeedRow, index: number): string {
  if (message.kind === 'collapsed') return `collapsed-${message.requestId}-${message.expanded}`
  if (message.kind === 'input') return JSON.stringify([index, message.kind, message.requestId, message.text,
    message.status, message.processingStarted, message.attachments?.map((item: Attachment) => item.name + ':' + item.mediaType + ':' + (item.data.length > 0 ? 'loaded' : 'missing'))])
  return `${index}-${JSON.stringify(message)}`
}

function sameRow(left: FeedRow, right: FeedRow): boolean {
  if (left === right) return true
  if (left.kind !== 'activity' || right.kind !== 'activity' || left.requestId !== right.requestId ||
    left.blocks.length !== right.blocks.length) return false
  return left.blocks.every((block: BlockFeedMessage, index: number): boolean => block === right.blocks[index])
}

function rowSignature(row: FeedRow): string {
  return JSON.stringify(row)
}

export class FeedDataSource implements IDataSource {
  private messages: Array<FeedRow> = []
  pcTurns: boolean = false
  private rawMessages: Array<FeedMessage> = []
  private listeners: Array<DataChangeListener> = []
  private expanded: Set<string> = new Set()
  toggleTurn(requestId: string): void {
    if (this.expanded.has(requestId)) this.expanded.delete(requestId)
    else this.expanded.add(requestId)
    this.messages = collapseLongTurns(projectFeed(this.rawMessages), this.expanded)
    this.listeners.forEach((listener: DataChangeListener) => listener.onDataReloaded())
  }
  totalCount(): number { return this.messages.length }
  getData(index: number): FeedRow { return this.messages[index] }
  registerDataChangeListener(listener: DataChangeListener): void {
    if (this.listeners.indexOf(listener) < 0) this.listeners.push(listener)
  }
  unregisterDataChangeListener(listener: DataChangeListener): void {
    this.listeners = this.listeners.filter((value: DataChangeListener) => value !== listener)
  }
  replace(messages: Array<FeedMessage>): void {
    const previous = this.messages
    const raw = this.rawMessages
    this.rawMessages = messages
    // A streaming delta replaces only the last Claude message. Reuse the
    // projected prefix rather than rebuilding every activity group per chunk.
    if (messages.length > 0 && messages.length === raw.length && previous.length > 0 &&
      messages[messages.length - 1].kind === 'claude' && raw[raw.length - 1].kind === 'claude' &&
      previous[previous.length - 1].kind === 'claude' && !previous.some((row: FeedRow) => row.kind === 'collapsed')) {
      let samePrefix = true
      for (let index = 0; index < messages.length - 1; index += 1) {
        if (messages[index] !== raw[index]) { samePrefix = false; break }
      }
      if (samePrefix) {
        if (messages[messages.length - 1] !== raw[raw.length - 1]) {
          this.messages = previous.slice()
          this.messages[this.messages.length - 1] = messages[messages.length - 1]
          const changedIndex = this.messages.length - 1
          this.listeners.forEach((listener: DataChangeListener) => listener.onDataChange(changedIndex))
        }
        return
      }
    }
    const next = this.pcTurns ? projectPCTurns(messages) : collapseLongTurns(projectFeed(messages), this.expanded)
    // 补入旧历史或追加实时消息时只通知新增项，避免整个列表重建导致闪动。
    if (previous.length > 0 && next.length > previous.length) {
      const added = next.length - previous.length
      const previousSignatures = previous.map((row: FeedRow) => rowSignature(row))
      const nextSignatures = next.map((row: FeedRow) => rowSignature(row))
      const prepend = nextSignatures.slice(added).every((value: string, index: number) => value === previousSignatures[index])
      const append = nextSignatures.slice(0, previous.length).every((value: string, index: number) => value === previousSignatures[index])
      if (prepend || append) {
        this.messages = next
        this.listeners.forEach((listener: DataChangeListener) => {
          for (let index = 0; index < added; index += 1) listener.onDataAdd(prepend ? index : previous.length + index)
        })
        return
      }
    }
    this.messages = next
    if (previous.length !== next.length) {
      this.listeners.forEach((listener: DataChangeListener) => listener.onDataReloaded())
      return
    }
    for (let index = 0; index < next.length; index += 1) {
      if (!sameRow(previous[index], next[index])) {
        this.listeners.forEach((listener: DataChangeListener) => listener.onDataChange(index))
      }
    }
  }
}
