import './PendingActionCard.css'
import SessionIcon from './SessionIcon'
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { ImageViewer, Tag, Toast } from 'antd-mobile'
import MessageMarkdown from './MessageMarkdown'
import AiNotice from './AiNotice'
import ActivityGroup, { ActivitySummary, type Activity } from './ActivityGroup'
import type { LoadToolDetail } from './ToolDetailPage'
import { inputDisplayText } from '../session/inputDisplay'
import SelectableMessage from './SelectableMessage'
import { FONT_SIZE_COMPACT } from './ui'
import { formatMessageTime } from './messageTime'
import type { BlockMessage, Message } from '../session/reducer'
import { projectSubagentBlocks, toolKey } from '../session/stepIndex'
import type { SubagentTask } from '../protocol/types'

interface MessageFeedProps {
  messages: Message[]
  liveProcessWindow?: boolean
  dynamicInputStatus?: boolean
  historyIds?: ReadonlySet<string>
  subagentTasks?: SubagentTask[]
  scrollContainerRef?: RefObject<HTMLDivElement | null>
  loadToolDetail?: LoadToolDetail
  connected?: boolean
}

// tool_result 关联工具名（B2 §6）：向前找同一 toolUseId 的 tool_use。
// 重连后 snapshot 不重放历史块，找不到时返回空串，绝不编造名称。
function resolveToolName(messages: Message[], index: number, toolUseId: string): string {
  for (let i = index - 1; i >= 0; i -= 1) {
    const candidate = messages[i]
    if (candidate === undefined) continue
    if (candidate.kind !== 'block' || candidate.requestId !== messages[index]?.requestId) continue
    const block = candidate.block
    if (block.kind === 'tool_use' && block.toolUseId === toolUseId) {
      return block.toolName
    }
  }
  return ''
}

type DisplayItem =
  | { kind: 'message'; message: Exclude<Message, { kind: 'block' }> }
  | { kind: 'activities'; requestId: string; activities: Activity[] }
type ActivityItem = Extract<DisplayItem, { kind: 'activities' }>
type ClaudeStatus = Extract<Message, { kind: 'claude' }>['status']

// 一轮 Claude 回复在 PC 端是一块气泡：过程可折叠，正文是气泡内的文本部分。
// 手机按 requestId 还原同样的结构，折叠条件与 PC 保持一致。
interface TurnView {
  requestId: string
  activities: Activity[]
  indices: number[]
  textIndices: number[]
  status: ClaudeStatus | null
  lastMessage?: Extract<Message, { kind: 'claude' }>
  finalIndex: number | null
  collapsed: boolean
  // 同一轮由多段 requestId 拼成（历史 + 实时）时走摘要布局，避免出现两行「执行过程」。
  merged: boolean
}

// turn_started 会先追加一条空文本的 Claude 占位消息，随后的文本事件因为中间夹了
// 内容块而另起一条（reducer）。占位消息没有任何可展示内容，渲染出来只是一个孤立的
// 「Claude」标记，反而把活动摘要与正文切开，因此在展示层跳过。
function hasVisibleContent(message: Exclude<Message, { kind: 'block' }>): boolean {
  if (message.kind === 'input' || message.kind === 'compact') return true
  // 答案回显只在有答案时入流（reducer），到这里必然可展示。
  if (message.kind === 'answer') return true
  if (message.text !== '') return true
  // 取消与失败即使没有正文也必须留痕（B2 §7）。
  if (message.status === 'cancelled') return true
  return message.status === 'failed' && message.error !== null
}

function buildDisplayItems(messages: Message[], subagentTasks: SubagentTask[], revised: boolean): DisplayItem[] {
  messages = projectSubagentBlocks(messages, subagentTasks)
  const tasks = new Map(subagentTasks.map(task => [toolKey(task.requestId, task.toolUseId), task]))
  const items: DisplayItem[] = []
  const pendingTools = new Map<string, Extract<Activity, { kind: 'tool' }>>()
  const parentPanels = new Map<string, Extract<Activity, { kind: 'tool' }>>()
  const calls = new Set(messages.flatMap(message => message.kind === 'block' && message.block.kind === 'tool_use'
    ? [toolKey(message.requestId, message.block.toolUseId)] : []))
  const earlyResults = new Map<string, Extract<BlockMessage['block'], { kind: 'tool_result' }>>()
  const askTools = new Map<string, Extract<Activity, { kind: 'tool' }>[]>()
  const completedTurns = new Set(messages.filter((message) => message.kind === 'claude' && message.status !== 'streaming').map((message) => message.requestId))

  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index]
    if (message === undefined) continue
    if (message.kind !== 'block') {
      if (revised && message.kind === 'answer') {
        const pendingQuestions = askTools.get(message.requestId)?.filter(tool => !tool.answers && !tool.result)
        if (pendingQuestions?.length === 1) {
          pendingQuestions[0].answers = message.answers.map(answer => `${answer.question}\n${answer.values.join('、')}`).join('\n\n')
        }
      }
      if (hasVisibleContent(message)) items.push({ kind: 'message', message })
      continue
    }
    const block = message.block
    if (block.kind === 'thinking') {
      items.push({
        kind: 'activities',
        requestId: message.requestId,
        activities: [{ kind: 'thinking', id: block.id, text: block.thinking }],
      })
      continue
    }
    const key = toolKey(message.requestId, block.toolUseId)
    const parentKey = block.parentToolUseId ? toolKey(message.requestId, block.parentToolUseId) : ''
    const parent = (revised ? parentPanels.get(parentKey) : undefined) ?? pendingTools.get(parentKey)
    if (block.kind === 'tool_use') {
      const existing = pendingTools.get(key)
      if (revised && existing) {
        existing.tool = block
        continue
      }
      const activity: Extract<Activity, { kind: 'tool' }> = {
        kind: 'tool',
        id: revised ? key : block.id,
        requestId: message.requestId,
        tool: block,
        result: earlyResults.get(key),
        subagent: tasks.get(key) ?? (message.cachedAgentStatus ? {
          requestId: message.requestId, toolUseId: block.toolUseId, status: message.cachedAgentStatus,
        } : undefined),
        turnEnded: parent?.subagent ? parent.subagent.status !== 'running' : completedTurns.has(message.requestId),
      }
      pendingTools.set(key, activity)
      if (revised && block.toolClass === 'builtin' && block.toolName === 'AskUserQuestion') {
        const awaiting = askTools.get(message.requestId)
        if (awaiting) awaiting.push(activity)
        else askTools.set(message.requestId, [activity])
      }
      if (parent) {
        parentPanels.set(key, parent)
        const children = parent.children ??= []
        children.push(activity)
      } else items.push({ kind: 'activities', requestId: message.requestId, activities: [activity] })
      continue
    }
    const pending = pendingTools.get(key)
    if (pending !== undefined) {
      pending.result = block
      continue
    }
    if (revised && calls.has(key)) {
      earlyResults.set(key, block)
      continue
    }
    const activity: Activity = { kind: 'result', id: revised ? 'result:' + key : block.id, requestId: message.requestId, toolName: resolveToolName(messages, index, block.toolUseId), result: block }
    if (parent) (parent.children ??= []).push(activity)
    else items.push({ kind: 'activities', requestId: message.requestId, activities: [activity] })
  }

  // 结果已经吸收到对应工具项；只有文本与输入消息会打断连续活动分组，
  // Thinking 不再单独占位，避免正文被零散披露行切碎。
  const grouped: DisplayItem[] = []
  for (const item of items) {
    const previous = grouped[grouped.length - 1]
    if (item.kind === 'activities' && previous?.kind === 'activities' && item.requestId === previous.requestId) {
      previous.activities.push(...item.activities)
      continue
    }
    grouped.push(item)
  }
  return grouped
}

// 易失消息流（D32）：本连接期内手机输入、来源标记、Claude 流式文本与失败反馈。
// 用户输入和 Claude 文本均使用受限 Markdown 渲染。
function MessageTime({ at, align = 'left' }: { at?: string; align?: 'left' | 'right' }) {
  const label = formatMessageTime(at)
  if (label === '') return null
  return <time dateTime={at} style={{ display: 'block', marginTop: 4, textAlign: align, fontSize: FONT_SIZE_COMPACT, color: '#68748a' }}>{label}</time>
}

function ClaudeHeader() {
  return <div style={{ fontSize: FONT_SIZE_COMPACT, color: '#68748a' }}>
    <span className="claude-avatar"><SessionIcon name="logo" size={20} /></span>Claude
  </div>
}

// 厂商、模型和时间属于回复的元数据，放在正文下方；缺少厂商时不回填当前配置。
function ClaudeMeta({ model, provider, at }: { model?: string; provider?: string; at?: string }) {
  const time = formatMessageTime(at)
  const details = [provider, model].filter(Boolean).join(' · ')
  if (details === '' && time === '') return null
  return <div style={{ marginTop: 6, fontSize: FONT_SIZE_COMPACT, color: '#8c8c8c', overflowWrap: 'anywhere' }}>
    {details}{details !== '' && time !== '' && ' · '}{time !== '' && <time dateTime={at}>{time}</time>}
  </div>
}

function ClaudeReply({ text, plain = false }: { text: string; plain?: boolean }) {
  return <div style={plain
    ? { padding: '6px 16px 14px', color: '#34435b', wordBreak: 'break-word' }
    : { marginTop: 4, background: '#fff', border: '1px solid #e0e7f1', color: '#34435b', borderRadius: 20, padding: '14px 16px', wordBreak: 'break-word' }}>
    <SelectableMessage><MessageMarkdown text={text} /></SelectableMessage>
    {!plain && <AiNotice />}
  </div>
}

// 执行过程与最终回答共用一块面板：标题行打开原步骤抽屉，面板内用分割线
// 隔开正文，与 PC 端一致。
const TURN_PANEL_STYLE = {
  background: '#fff',
  border: '1px solid #e0e7f1',
  borderRadius: 20,
  overflow: 'hidden',
} as const


export default function MessageFeed({ liveProcessWindow, messages, historyIds, subagentTasks = [], scrollContainerRef, loadToolDetail, dynamicInputStatus = Boolean(loadToolDetail), connected = true }: MessageFeedProps) {
  const feedRef = useRef<HTMLDivElement>(null)
  const historyAnchor = useRef<{ id: string; offset: number } | null>(null)
  const previousHeight = useRef<number | undefined>(undefined)
  const bottomRef = useRef<HTMLDivElement>(null)
  const nearBottomRef = useRef(true)
  const [drawer, setDrawer] = useState<{ key: number; item: ActivityItem } | null>(null)

  useEffect(() => {
    const scrollContainer = scrollContainerRef?.current
    if (scrollContainer === undefined || scrollContainer === null) return
    const updateNearBottom = () => {
      nearBottomRef.current =
        scrollContainer.scrollHeight - scrollContainer.scrollTop - scrollContainer.clientHeight <= 48
    }
    scrollContainer.addEventListener('scroll', updateNearBottom)
    return () => scrollContainer.removeEventListener('scroll', updateNearBottom)
  }, [scrollContainerRef])

  // 用户接近底部时自动滚动；向上阅读时不强制拉回（§8）。
  useLayoutEffect(() => {
    if (!scrollContainerRef) {
      if (nearBottomRef.current) bottomRef.current?.scrollIntoView?.({ block: 'end' })
      return
    }
    // On mount the ancestor ref may attach after this child's layout effect.
    const container = scrollContainerRef.current ?? feedRef.current?.closest<HTMLElement>('[data-message-scroll]')
    if (!container) return
    const rows = feedRef.current?.querySelectorAll<HTMLElement>('[data-history-id]')
    const first = rows?.[0]
    const offset = (row: HTMLElement) => row.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop
    const previous = historyAnchor.current
    if (previous && rows && first?.dataset.historyId !== previous.id && !nearBottomRef.current) {
      const anchor = Array.from(rows).find(row => row.dataset.historyId === previous.id)
      if (anchor) container.scrollTop += offset(anchor) - previous.offset
      else if (first && previousHeight.current !== undefined) {
        // Prepending the start of a turn can replace its previous leading panel.
        container.scrollTop += container.scrollHeight - previousHeight.current
      }
    } else if (nearBottomRef.current && previousHeight.current !== container.scrollHeight) {
      container.scrollTop = container.scrollHeight
    }
    previousHeight.current = container.scrollHeight
    historyAnchor.current = first ? { id: first.dataset.historyId!, offset: offset(first) } : null
  })

  const [preview, setPreview] = useState<string>()
  const displayItems = buildDisplayItems(messages, subagentTasks, loadToolDetail !== undefined)
  // 一轮回复以用户输入为界，而不是以 requestId 为界：会话详情打开时同一轮可能一半来自
  // PC 历史、一半来自实时事件，两者 requestId 不同，按 requestId 分会拆成两块面板。
  const turnViews = new Map<string, TurnView>()
  const viewByRequest = new Map<string, TurnView>()
  const itemTurn = new Map<number, string>()
  let turnSlot = 'leading'
  for (let index = 0; index < displayItems.length; index += 1) {
    const item = displayItems[index]
    if (item === undefined) continue
    if (item.kind === 'message' && (item.message.kind === 'input' || item.message.kind === 'compact')) {
      turnSlot = `slot-${index}`
      continue
    }
    const requestId = item.kind === 'activities' ? item.requestId : item.message.kind === 'claude' ? item.message.requestId : null
    if (requestId === null || requestId === '' || (item.kind === 'message' && item.message.kind !== 'claude')) continue
    const key = turnSlot
    let view = turnViews.get(key)
    if (view === undefined) {
      view = { requestId, activities: [], indices: [], textIndices: [], status: null, finalIndex: null, collapsed: false, merged: false }
      turnViews.set(key, view)
    } else if (view.requestId !== requestId) {
      view.merged = true
    }
    viewByRequest.set(requestId, view)
    view.indices.push(index)
    itemTurn.set(index, key)
    if (item.kind === 'activities') view.activities.push(...item.activities)
    else if (item.message.kind === 'claude' && item.message.text !== '') view.textIndices.push(index)
  }
  for (const message of messages) {
    if (message.kind !== 'claude' || !message.requestId) continue
    const view = viewByRequest.get(message.requestId)
    if (view === undefined) continue
    view.status = message.status
    view.lastMessage = { ...message, model: message.model || view.lastMessage?.model, provider: message.provider || view.lastMessage?.provider }
  }
  for (const view of turnViews.values()) {
    const lastText = view.textIndices[view.textIndices.length - 1]
    // PC 只在完成且成功、没有中止的轮次里标记最终回答。
    view.finalIndex = view.status === 'done' && lastText !== undefined ? lastText : null
    const parts = view.activities.length + view.textIndices.length
    const tools = view.activities.filter(activity => activity.kind === 'tool').length
    // 与 PC 的折叠条件一致：执行中只有长过程折叠，完成后有工具且有最终回答即折叠。
    view.collapsed = view.merged || (view.status === 'streaming'
      ? parts > 12
      : view.finalIndex !== null
        ? view.activities.length > 0
        : parts > 12 || tools >= 3)
  }
  const drawerItem = drawer && (viewByRequest.has(drawer.item.requestId)
    ? { kind: 'activities' as const, requestId: drawer.item.requestId, activities: viewByRequest.get(drawer.item.requestId)!.activities }
    : displayItems.find((item): item is ActivityItem =>
      item.kind === 'activities' && item.requestId === drawer.item.requestId &&
      item.activities.some(activity => drawer.item.activities.some(previous => previous.id === activity.id))
    ) ?? drawer.item)
  const steps = (item: ActivityItem, variant: 'inline' | 'card') => loadToolDetail
    ? <ActivitySummary activities={item.activities} variant={variant}
        onOpen={() => !messages.some(message => message.kind === 'block' && message.cachedSummaryOnly && message.requestId === item.requestId) ? setDrawer(current => ({ key: (current?.key ?? 0) + 1, item })) : Toast.show('连接电脑后可查看执行过程详情')} />
    : <ActivityGroup activities={item.activities} requestId={item.requestId} variant={variant} />
  const renderTurn = (view: TurnView) => {
    const turnItem: ActivityItem = { kind: 'activities', requestId: view.requestId, activities: view.activities }
    const historyId = historyIds?.has(view.requestId) ? view.requestId : undefined
    const message = view.lastMessage
    // 同一轮可能由历史与实时两段 requestId 组成；相邻的活动段合并成一个摘要，
    // 避免一块面板里出现两行「执行过程」。
    const parts: Array<{ activities: ActivityItem } | { messageIndex: number; text: string }> = []
    for (const itemIndex of view.indices) {
      const entry = displayItems[itemIndex]
      if (entry?.kind === 'activities') {
        const previous = parts[parts.length - 1]
        if (previous !== undefined && 'activities' in previous) {
          previous.activities = { kind: 'activities', requestId: previous.activities.requestId, activities: [...previous.activities.activities, ...entry.activities] }
        } else {
          parts.push({ activities: entry })
        }
      } else if (entry?.kind === 'message' && entry.message.kind === 'claude' && entry.message.text !== '') {
        parts.push({ messageIndex: itemIndex, text: entry.message.text })
      }
    }
    const liveParts: Array<{ messageIndex: number; text: string } | { activity: Activity; requestId: string }> = []
    if (liveProcessWindow && view.status === 'streaming') {
      for (const part of parts) {
        if ('messageIndex' in part) liveParts.push(part)
        else for (const activity of part.activities.activities) liveParts.push({ activity, requestId: part.activities.requestId })
      }
    }
    return (
      <div key={`turn-${view.requestId}`} data-history-id={historyId} style={{ alignSelf: 'stretch' }}>
        <ClaudeHeader />
        {liveParts.length > 0 ? (
          <div data-testid="turn-panel" style={{ ...TURN_PANEL_STYLE, padding: '12px 14px' }}>
            {liveParts.length > 12 && steps(turnItem, 'inline')}
            {liveParts.map((part, index) => {
              if ('messageIndex' in part) return <ClaudeReply key={part.messageIndex} text={part.text} plain />
              const { activity, requestId } = part
              if (liveParts.length > 12 && index < liveParts.length - 6 && !(activity.kind === 'tool' && !activity.result && !activity.turnEnded)) return null
              return <ActivityGroup key={activity.id} activities={[activity]} rows requestId={requestId} loadToolDetail={loadToolDetail} />
            })}
            {view.textIndices.length > 0 && <AiNotice />}
          </div>
        ) : view.collapsed ? (
          <div data-testid="turn-panel" style={TURN_PANEL_STYLE}>
            <div style={{ padding: '10px 14px 8px' }}>{steps(turnItem, 'inline')}</div>
            {view.textIndices.length > 0 && view.textIndices[0] !== view.finalIndex && <div style={{ height: 1, background: '#e8eef6' }} />}
            {view.textIndices.map(textIndex => {
              const entry = displayItems[textIndex]
              if (entry?.kind !== 'message' || entry.message.kind !== 'claude' || entry.message.text === '') return null
              const final = textIndex === view.finalIndex
              return <div key={`text-${textIndex}`}>
                {final && <div style={{ borderTop: '1px solid #e8eef6', padding: '10px 16px 0', fontSize: FONT_SIZE_COMPACT, color: '#8c8c8c' }}>最终回答</div>}
                <ClaudeReply text={entry.message.text} plain />
              </div>
            })}
            {view.textIndices.length > 0 && <div style={{ padding: '0 14px 12px' }}><AiNotice /></div>}
          </div>
        ) : (
          <div data-testid="turn-panel" style={{ ...TURN_PANEL_STYLE, display: 'flex', flexDirection: 'column', gap: 8, padding: '12px 14px' }}>
            {parts.map((part, partIndex) => 'activities' in part
              ? <div key={`activities-${partIndex}`}>{steps(part.activities, 'card')}</div>
              : <div key={`message-${part.messageIndex}`}>{part.messageIndex === view.finalIndex && <div style={{ borderTop: '1px solid #e8eef6', paddingTop: 8 }}>最终回答</div>}<ClaudeReply text={part.text} plain /></div>)}
            {view.textIndices.length > 0 && <AiNotice />}
          </div>
        )}
        {message !== undefined && <ClaudeMeta model={message.model} provider={message.provider} at={message.messageAt} />}
        {message?.status === 'cancelled' && <Tag color="warning">已取消</Tag>}
        {message?.status === 'failed' && message.error !== null && (
          <div style={{ fontSize: FONT_SIZE_COMPACT, color: '#e00' }}>Turn 失败：{message.error.message}</div>
        )}
      </div>
    )
  }

  return (
    <div
      ref={feedRef}
      data-testid="message-feed"
      onScroll={() => {
        if (scrollContainerRef !== undefined) return
        const feed = feedRef.current
        if (feed === null) return
        nearBottomRef.current =
          feed.scrollHeight - feed.scrollTop - feed.clientHeight <= 48
      }}
      style={{ display: 'flex', flexDirection: 'column', gap: 12, height: scrollContainerRef === undefined ? '100%' : undefined, overflowY: scrollContainerRef === undefined ? 'auto' : undefined, padding: '8px 0' }}
    >
      {displayItems.map((item, index) => {
        const turnId = itemTurn.get(index)
        const view = turnId === undefined ? undefined : turnViews.get(turnId)
        if (view && (view.collapsed || view.activities.length > 0 || view.textIndices.length > 1)) {
          return index === view.indices[0] ? renderTurn(view) : null
        }
        if (item.kind === 'activities') {
          // 结构化活动是行式摘要（参考图），占满行宽而不是气泡宽度。
          const previous = displayItems[index - 1]
          return (
            <div key={`activities-${item.requestId}-${item.activities[0]?.id}`} style={{ alignSelf: 'stretch' }}>
              {steps(item, previous?.kind === 'message' && previous.message.kind === 'claude' ? 'inline' : 'card')}
            </div>
          )
        }
        const message = item.message
        if (message.kind === 'compact') return <div key={`compact-${message.requestId}`} data-history-id={message.requestId} role="separator" className="history-compact-divider">上下文已压缩</div>
        const historyId = message.requestId && historyIds?.has(message.requestId) ? message.requestId : undefined
        if (message.kind === 'input') {
          // 输入消息（A5.1）：终端与其他手机输入无确认状态；本连接手机
          // 输入按 command_result 显示已接收/结果未知。
          const sourceLabel = message.source === 'terminal' ? '电脑端' : '手机端'
          const statusLabel =
            message.status === 'accepted'
              ? ' · 已接收'
              : message.status === 'unknown'
                ? ' · 结果未知（连接已断开）'
                : ''
          const tip = dynamicInputStatus
            ? message.status === 'unknown' ? '结果未知（连接已断开）'
              : connected && message.status === 'accepted' && !message.processingStarted ? '等待处理' : ''
            : sourceLabel + statusLabel
          return (
            <div key={historyId ? `history-${historyId}` : index} data-history-id={historyId} style={{ alignSelf: 'flex-end', maxWidth: '80%' }}>
              <SelectableMessage selectionTone="inverse" style={{ background: '#3478f6', color: '#fff', borderRadius: 20, padding: '12px 16px' }}>
                <MessageMarkdown text={inputDisplayText(message.text)} />
                {message.attachments?.map((attachment, i) => <div key={i} style={{ marginTop: 6 }}>
                  {attachment.data && /^image\/(jpeg|png|gif|webp)$/.test(attachment.mediaType) && <button type="button" aria-label={`预览 ${attachment.name}`} className="composer-attachment-image" onClick={() => setPreview(`data:${attachment.mediaType};base64,${attachment.data}`)}><img alt={attachment.name} src={`data:${attachment.mediaType};base64,${attachment.data}`} style={{ display: 'block', maxWidth: '100%', maxHeight: 240, borderRadius: 8, objectFit: 'contain' }} /></button>}
                  <span style={{ fontSize: FONT_SIZE_COMPACT }}>{attachment.name}</span>
                </div>)}
              </SelectableMessage>
              <MessageTime at={message.messageAt} align="right" />
              {tip && <div style={{ fontSize: FONT_SIZE_COMPACT, color: '#888', textAlign: 'right' }}>{tip}</div>}
            </div>
          )
        }
        if (message.kind === 'answer') {
          // 你的回答（D52）：答案由服务端回带，因此别的端答的也看得到。这里只显示
          // 问题与所选取值，不含任何工具结果。
          return (
            <div key={`answer-${index}`} data-testid="answer-echo" className="answer-echo">
              <div className="answer-echo-title"><strong><span aria-hidden="true">✓ &nbsp;</span>你的回答</strong><span>{message.answers.reduce((total, answer) => total + answer.values.length, 0)} 项已选</span></div>
              {message.answers.map((answer) => (
                <div key={answer.questionId} className="answer-echo-question">
                  {answer.header !== '' && <div className="answer-echo-header">{answer.header}</div>}
                  <div className="answer-echo-text">{answer.question}</div>
                  <div className="answer-echo-values">{answer.values.map((value) => <Tag key={value} color="primary" fill="outline">{value}</Tag>)}</div>
                </div>
              ))}
            </div>
          )
        }
        // Claude正文使用浅灰气泡，保留全宽Markdown和横向滚动空间。
        return (
          <div key={historyId ? `reply-${historyId}` : `message-${index}`} data-history-id={historyId} style={{ alignSelf: 'stretch' }}>
            <ClaudeHeader />
            {message.text !== '' && <ClaudeReply text={message.text} />}
            <ClaudeMeta model={message.model} provider={message.provider} at={message.messageAt} />
            {/* 取消生效与“已请求取消”必须可区分（B2 §7）：此标记只在终态出现。 */}
            {message.status === 'cancelled' && <Tag color="warning">已取消</Tag>}
            {message.status === 'failed' && message.error !== null && (
              <div style={{ fontSize: FONT_SIZE_COMPACT, color: '#e00' }}>Turn 失败：{message.error.message}</div>
            )}
          </div>
        )
      })}
      {drawer && drawerItem && <ActivityGroup key={drawer.key} drawerOnly
        activities={drawerItem.activities} requestId={drawerItem.requestId} loadToolDetail={loadToolDetail} />}
      {preview && <ImageViewer image={preview} visible getContainer={() => document.body} onClose={() => setPreview(undefined)} />}
      <div ref={bottomRef} />
    </div>
  )
}
