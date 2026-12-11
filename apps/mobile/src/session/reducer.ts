// 单连接 UI 状态归并（D32/D33/D36）。纯函数，不依赖 React 运行时。

import type {
  Attachment,
  TurnProgress,
  TurnStatus,
  CommandKind,
  ContentBlock,
  DomainEvent,
  ErrorInfo,
  PendingAction,
  PermissionMode,
  QueuedRequest,
  ResolvedAnswer,
  SessionSnapshot,
  SubagentTask,
  UnsupportedCode,
} from '../protocol/types'

export type ConnectionState =
  | 'connecting'
  | 'authenticating'
  | 'subscribing'
  | 'connected'
  | 'disconnected'

export type Phase =
  | 'unpaired'
  | 'connecting'
  | 'connected'
  | 'disconnected'
  | 'protocolError'

export interface ClaudeMessage {
  messageAt?: string
  kind: 'claude'
  requestId: string
  source: 'terminal' | 'mobile'
  // cancelled 来自 turn_completed + turnStatus=cancelled（B2 §4.3）：
  // 服务端不为取消单独发事件，只靠 turnStatus 区分。
  status: 'streaming' | 'done' | 'failed' | 'cancelled'
  text: string
  provider?: string
  model?: string
  error: ErrorInfo | null
}

// 通用输入消息（A5.1/D37）：终端与本机手机输入都走这里。终端输入由
// turn_started 创建；本机手机输入由 command_result 创建；其他手机连接
// 的输入由 turn_started 观察创建。
export interface InputMessage {
  messageAt?: string
  kind: 'input'
  source: 'terminal' | 'mobile'
  requestId: string | null
  text: string
  attachments?: Attachment[]
  status: 'accepted' | 'unknown' | null
  processingStarted?: boolean
}

// 结构化内容块消息（B2 §4.1）：按 content_block 到达顺序追加，与 Claude
// 文本共用一条消息流，重连后不由 snapshot 补造历史块。
export interface BlockMessage {
  cachedSummaryOnly?: boolean
  kind: 'block'
  requestId: string
  block: ContentBlock
  cachedAgentStatus?: SubagentTask['status']
}

// 已回答事项的答案回显（D52）：只来自 action_resolved 携带的服务端已校验
// 答案，因此哪一端答的都能看到；重连后不由 snapshot 补造。
export interface AnswerMessage {
  messageAt?: string
  kind: 'answer'
  requestId: string
  answers: ResolvedAnswer[]
}

export type Message = { kind: 'compact'; requestId: string } | ClaudeMessage | InputMessage | BlockMessage | AnswerMessage

// 单在途命令（B2 §5）：所有 kind 共用一个槽位。targetId 按 kind 指向
// actionId 或 requestId，text 只对 send_text 有意义。
export interface PendingCommand {
  commandId: string
  kind: CommandKind
  text: string
  targetId: string
  attachments?: Attachment[]
}

// 不支持通知（B2 §4.4）：只提示，不影响连接阶段与可发送状态。
export interface Notice {
  code: UnsupportedCode
  message: string
}

export interface MobileState {
  subagentTasks?: SubagentTask[]
  canSteerQueue: boolean
 progress: TurnProgress | null
 progressRequestId: string
  cachedAt: number | null
  cachedListStatus?: SessionListStatus
  phase: Phase
  connection: ConnectionState
  sessionId: string
  projectCwd: string | null
  sessionTitle: string | null
  createdAt: string | null
  lastActivityAt: string | null
  sessionStatus: 'starting' | 'ready' | 'stopped' | 'failed' | null
  turnStatus: TurnStatus | null
  sessionError: ErrorInfo | null
  permissionMode: PermissionMode
  seqBase: number
  snapshotStartPending?: string
  queueDepthHint: number
  queuedRequests: QueuedRequest[]
  steeringRequests: QueuedRequest[]
  deferredInputs?: InputMessage[]
  messages: Message[]
  pendingAction: PendingAction | null
  pendingCommand: PendingCommand | null
  lastError: ErrorInfo | null
  lastNotice: Notice | null
  canSend: boolean
  canResolveAction: boolean
}

export type SessionListStatus = 'complete' | 'needCheck' | 'processing' | 'interrupted'

export function isSessionListStatus(value: unknown): value is SessionListStatus {
  return value === 'complete' || value === 'needCheck' || value === 'processing' || value === 'interrupted'
}

export function sessionListStatus(state: MobileState): SessionListStatus | undefined {
  const turn = state.turnStatus
  const hasConversation = state.cachedListStatus !== undefined || state.messages.some(message =>
    message.kind !== 'input' || (message.processingStarted === true && message.status !== 'unknown'))
  if (turn === null) return state.cachedListStatus ?? (hasConversation ? 'complete' : undefined)
  if (turn === 'idle' && !hasConversation) return undefined
  if (state.sessionStatus === 'failed' || turn === 'failed' || turn === 'cancelled') return 'interrupted'
  if (state.pendingAction || turn === 'waiting') return 'needCheck'
  return turn === 'running' ? 'processing' : 'complete'
}

export function createInitialState(): MobileState {
  return {
    canSteerQueue: false,
    progress: null,
    progressRequestId: '',
    cachedAt: null,
    phase: 'unpaired',
    connection: 'connecting',
    sessionId: '',
    projectCwd: null,
    sessionTitle: null,
    createdAt: null,
    lastActivityAt: null,
    sessionStatus: null,
    turnStatus: null,
    sessionError: null,
    permissionMode: 'default',
    seqBase: 0,
    queueDepthHint: 0,
    queuedRequests: [],
    steeringRequests: [],
    messages: [],
    pendingAction: null,
    pendingCommand: null,
    lastError: null,
    lastNotice: null,
    canSend: false,
    canResolveAction: false,
  }
}

// ---- Action 构造器 ----

export function pairLoaded() {
  return { type: 'pairLoaded' } as const
}

export function sessionOpened(state: MobileState | null) {
  return { type: 'sessionOpened', state } as const
}

export function snapshotReceived(snapshot: SessionSnapshot) {
  return { type: 'snapshotReceived', snapshot } as const
}

export function eventReceived(event: DomainEvent) {
  return { type: 'eventReceived', event } as const
}

export function connectionStateChanged(connection: ConnectionState) {
  return { type: 'connectionStateChanged', connection } as const
}

// 四个命令构造器共用一个 action 类型：单在途门控与结果归并只区分 kind。
interface CommandSentAction {
  type: 'commandSent'
  commandId: string
  kind: CommandKind
  text: string
  targetId: string
  attachments?: Attachment[]
}

export function commandSent(info: { commandId: string; text: string; attachments?: Attachment[] }): CommandSentAction {
  return {
    type: 'commandSent',
    commandId: info.commandId,
    kind: 'send_text',
    text: info.text,
    attachments: info.attachments,
    targetId: '',
  }
}

export function actionResolutionSent(info: {
  commandId: string
  actionId: string
}): CommandSentAction {
  return {
    type: 'commandSent',
    commandId: info.commandId,
    kind: 'resolve_action',
    text: '',
    targetId: info.actionId,
  }
}

export function turnCancelSent(info: {
  commandId: string
  requestId: string
}): CommandSentAction {
  return {
    type: 'commandSent',
    commandId: info.commandId,
    kind: 'cancel_turn',
    text: '',
    targetId: info.requestId,
  }
}

export function queuedCancelSent(info: {
  commandId: string
  requestId: string
}): CommandSentAction {
  return {
    type: 'commandSent',
    commandId: info.commandId,
    kind: 'cancel_queued',
    text: '',
    targetId: info.requestId,
  }
}

export function queuedSteerSent(info: { commandId: string; requestId: string }): CommandSentAction {
  return { type: 'commandSent', commandId: info.commandId, kind: 'steer_queued', text: '', targetId: info.requestId }
}

export function permissionModeSent(info: { commandId: string; permissionMode: PermissionMode }): CommandSentAction {
  return {
    type: 'commandSent',
    commandId: info.commandId,
    kind: 'set_permission_mode',
    text: info.permissionMode,
    targetId: '',
  }
}

export function noticeReceived(code: UnsupportedCode, seq: number) {
  return { type: 'noticeReceived', code, seq } as const
}

export function commandAccepted(info: { commandId: string; requestId: string; imageRefs?: string[] }) {
  return { type: 'commandAccepted', ...info } as const
}

export function commandRejected(info: { commandId: string; code: string; message: string }) {
  return { type: 'commandRejected', ...info } as const
}

export function commandUnknown(info: { commandId: string }) {
  return { type: 'commandUnknown', ...info } as const
}

export function connectionFailed(info: { kind: 'disconnected' | 'protocolError' }) {
  return { type: 'connectionFailed', ...info } as const
}

export function reset() {
  return { type: 'reset' } as const
}

export function imageRestored(ref: string, image: Attachment) { return { type: 'imageRestored', ref, image } as const }

export type Action =
  | ReturnType<typeof imageRestored>
  | ReturnType<typeof pairLoaded>
  | ReturnType<typeof sessionOpened>
  | ReturnType<typeof snapshotReceived>
  | ReturnType<typeof eventReceived>
  | ReturnType<typeof connectionStateChanged>
  | CommandSentAction
  | ReturnType<typeof noticeReceived>
  | ReturnType<typeof commandAccepted>
  | ReturnType<typeof commandRejected>
  | ReturnType<typeof commandUnknown>
  | ReturnType<typeof connectionFailed>
  | ReturnType<typeof reset>

// ---- 归并逻辑 ----

// 不支持通知文案（B2 §4.4）：服务端只给类别码，文案在客户端固定。
const NOTICE_MESSAGES: Record<UnsupportedCode, string> = {
  unknown_block: '本版本暂不支持展示该内容块，请在电脑端查看',
  unknown_subtype: '本版本暂不支持该待处理事项，请在电脑端处理',
  concurrent_action: '该待处理事项已由其他客户端处理',
  text_input_disabled: '当前需要先完成待处理事项，暂不接收新输入',
}

// 业务拒绝码文案（internal/transport/protocol.go）：需要引导用户下一步的
// 类别在客户端统一文案；其余类别直接用服务端描述。
const REJECTION_MESSAGES: Record<string, string> = {
  queue_full: '等待队列已满，请稍后再发送',
  session_unavailable: '会话不可用，请检查电脑端状态',
  action_not_pending: '该待处理事项已由其他客户端处理',
  action_timeout: '待处理事项已超时取消，请等待新的请求',
  invalid_answer: '回答不符合要求，请重新选择后提交',
  turn_not_cancellable: '当前 Turn 已无法取消',
  request_not_queued: '该排队输入已不在队列中',
}

function canSendNow(state: MobileState): boolean {
  return (
    state.phase === 'connected' &&
    (state.sessionStatus === 'ready' || state.sessionStatus === 'starting') &&
    // 待处理事项未完成时服务端拒收自由文本（B2 §6）。
    state.pendingAction === null &&
    state.pendingCommand === null
  )
}

function canResolveActionNow(state: MobileState): boolean {
  return (
    state.phase === 'connected' &&
    state.pendingAction !== null &&
    state.pendingCommand === null
  )
}

function applyCanSend(state: MobileState): MobileState {
  return {
    ...state,
    canSend: canSendNow(state),
    canResolveAction: canResolveActionNow(state),
  }
}

// 旧宿主按命令和 Turn 事件校正；v8 完整视图来自 queue_changed。
function withoutQueued(state: MobileState, requestId: string): MobileState {
  const queuedRequests = state.queuedRequests.filter((q) => q.requestId !== requestId)
  if (queuedRequests.length === state.queuedRequests.length) return state
  return { ...state, queuedRequests, queueDepthHint: queuedRequests.length }
}

function markPendingUnknown(state: MobileState): MobileState {
  if (state.pendingCommand === null) return state
  // 只有自由文本有正文需要回显；决议与取消不入消息流。
  if (state.pendingCommand.kind !== 'send_text') {
    return { ...state, pendingCommand: null }
  }
  const unknown: InputMessage = {
    kind: 'input',
    source: 'mobile',
    requestId: null,
    text: state.pendingCommand.text,
    attachments: state.pendingCommand.attachments,
    status: 'unknown',
  }
  return {
    ...state,
    pendingCommand: null,
    messages: [...state.messages, unknown],
  }
}

export const EARLIER_STEPS_NOTICE = '[较早的执行过程未同步]'

function isTurnOutput(message: Message, requestId: string): boolean {
  return (message.kind === 'claude' || message.kind === 'block') && message.requestId === requestId
}

function displayAnchor(message: Message): string {
  if (message.kind === 'block') {
    const block = message.block
    return JSON.stringify([block.kind, block.kind === 'thinking' ? block.id : block.toolUseId])
  }
  return message.kind === 'claude' && message.text && message.text !== EARLIER_STEPS_NOTICE
    ? JSON.stringify(['text', message.text]) : ''
}

// A truncated snapshot can omit whole step groups. Keep observed blocks where
// a matching text or tool anchor still establishes their position.
function keepObservedSteps(prior: Message[], replacement: Message[], requestId: string): Message[] {
  const anchors = new Map<string, number>()
  replacement.forEach((message, index) => {
    const key = displayAnchor(message)
    if (key) anchors.set(key, anchors.has(key) ? -1 : index)
  })
  const inserts = new Map<number, BlockMessage[]>()
  const seen = new Set<string>()
  let pending: BlockMessage[] = []
  let last = -1
  for (const message of prior) {
    if (!isTurnOutput(message, requestId)) continue
    const key = displayAnchor(message)
    const position = anchors.get(key)
    if (position === undefined && message.kind === 'block' && !seen.has(key)) {
      pending.push(message)
      seen.add(key)
    } else if (position !== undefined && position > last) {
      if (pending.length) inserts.set(position, pending)
      pending = []
      last = position
    }
  }
  if (pending.length && last >= 0) inserts.set(last + 1, pending)
  if (!inserts.size) return replacement
  return replacement.flatMap((message, index) => [...(inserts.get(index) ?? []), message]).concat(inserts.get(replacement.length) ?? [])
}

export function repairInputOrder(messages: Message[]): Message[] {
  const inputs = new Map<string, number>()
  messages.forEach((message, index) => {
    if (message.kind === 'input' && message.requestId) inputs.set(message.requestId, index)
  })
  const delayed = new Map<number, Message[]>()
  return messages.flatMap((message, index) => {
    if (message.kind !== 'input') {
      const input = inputs.get(message.requestId)
      if (input !== undefined && input > index) {
        const output = delayed.get(input) ?? []
        output.push(message)
        delayed.set(input, output)
        return []
      }
    }
    return [message, ...(delayed.get(index) ?? [])]
  })
}

// Late output stays in the turn that owns it, before the next foreground turn.
function turnOutputEnd(messages: Message[], requestId: string): number {
  const start = messages.findIndex(message => message.requestId === requestId && (message.kind === 'input' || isTurnOutput(message, requestId)))
  if (start < 0) return messages.length
  const following = messages.findIndex((message, index) => index > start && message.requestId !== requestId &&
    (message.kind === 'claude' || (message.kind === 'input' && message.requestId !== null &&
      ((message.status === 'accepted' && !message.processingStarted) ||
        messages.some(reply => reply.kind === 'claude' && reply.requestId === message.requestId)))))
  return following < 0 ? messages.length : following
}

function applySnapshot(state: MobileState, snapshot: SessionSnapshot): MobileState {
  let messages = state.sessionId === snapshot.sessionId ? repairInputOrder(state.messages) : []
  const turnActive = snapshot.turn.status === 'running' || snapshot.turn.status === 'waiting'
  const terminalStatus: ClaudeMessage['status'] = snapshot.turn.status === 'failed' ? 'failed' : snapshot.turn.status === 'cancelled' ? 'cancelled' : 'done'
  messages = messages.map(message => {
    if (message.kind !== 'claude' || message.status !== 'streaming') return message
    if (message.requestId !== snapshot.turn.requestId) return { ...message, status: 'done' }
    return turnActive ? message : { ...message, status: terminalStatus, error: snapshot.turn.error }
  })
  const next: MobileState = {
    ...state,
    cachedAt: null,
    phase: 'connected',
    connection: 'connected',
    sessionId: snapshot.sessionId,
    canSteerQueue: snapshot.canSteerQueue ?? false,
    projectCwd: snapshot.projectCwd ?? null,
    sessionTitle: snapshot.sessionTitle ?? null,
    createdAt: snapshot.createdAt ?? null,
    lastActivityAt: snapshot.lastActivityAt ?? null,
    sessionStatus: snapshot.sessionStatus,
    turnStatus: snapshot.turn.status,
    cachedListStatus: sessionListStatus(state),
    sessionError: snapshot.sessionError,
    permissionMode: snapshot.permissionMode ?? 'default',
    seqBase: snapshot.seq,
    snapshotStartPending: turnActive && snapshot.turn.inputText ? snapshot.turn.requestId : '',
    progress: snapshot.turn.progress ?? null,
    progressRequestId: turnActive ? snapshot.turn.requestId : '',
    subagentTasks: snapshot.subagentTasks?.map(task => task.status === 'running' && (snapshot.sessionStatus === 'stopped' || (snapshot.turn.status === 'cancelled' && snapshot.turn.requestId === task.requestId)) ? { ...task, status: 'cancelled' } : task),
    queueDepthHint: snapshot.queueDepth,
    queuedRequests: snapshot.queuedRequests,
    steeringRequests: snapshot.steeringRequests ?? [],
    // 同一 App 生命周期内重新进入 Session 时保留已经看到的消息；Snapshot
    // 只校正它能表达的当前 Turn，不提供离开期间的事件 replay（D64）。
    messages,
    // waiting 的 snapshot 携带待处理事项，重连后仍需禁用文本输入。
    pendingAction: snapshot.turn.pendingAction,
    pendingCommand: null,
    lastError: null,
    lastNotice: null,
  }
  if (snapshot.turn.inputAt) {
    next.messages = next.messages.map(message => message.kind === 'input' && message.requestId === snapshot.turn.requestId
      ? { ...message, messageAt: snapshot.turn.inputAt } : message)
  }
  if (snapshot.turn.inputText && snapshot.turn.source && !next.messages.some((message) => message.kind === 'input' && message.requestId === snapshot.turn.requestId)) {
    const input: InputMessage = { kind: 'input', source: snapshot.turn.source, requestId: snapshot.turn.requestId, text: snapshot.turn.inputText, status: 'accepted', processingStarted: true,
      ...(snapshot.turn.inputAt ? { messageAt: snapshot.turn.inputAt } : {}) }
    const replyIndex = next.messages.findIndex(message => isTurnOutput(message, snapshot.turn.requestId))
    if (replyIndex < 0) next.messages = [...next.messages, input]
    else next.messages = [...next.messages.slice(0, replyIndex), input, ...next.messages.slice(replyIndex)]
  }
  // 运行/等待中的 Turn 即使尚无文本也创建占位消息：用户可能在 AI 回复
  // 前配对，订阅后的 text_delta 需要归并目标（A5.1 验收回归）。
  // source 为空即首轮前尚无 Turn（A5.2），此时不创建任何消息。
  const turnSource = snapshot.turn.source
  if (snapshot.turn.requestId && (snapshot.turn.message || snapshot.turn.display?.items.length || snapshot.turn.pendingAction || !turnActive)) {
    next.messages = markInputProcessing(next.messages, snapshot.turn.requestId)
  }
  if (turnSource !== '' && (snapshot.turn.message !== '' || turnActive || snapshot.turn.display !== undefined)) {
    const cachedTimes = new Map(next.messages.flatMap(message => message.kind === 'claude' && message.requestId === snapshot.turn.requestId && message.messageAt
      ? [[message.text, message.messageAt] as const] : []))
    const replyAt = snapshot.turn.replyAt ?? cachedTimes.values().next().value
    const current = {
      kind: 'claude' as const,
      requestId: snapshot.turn.requestId,
      source: turnSource,
      text: snapshot.turn.message,
      status: snapshot.turn.status === 'failed' ? 'failed' as const : snapshot.turn.status === 'cancelled' ? 'cancelled' as const : turnActive ? 'streaming' as const : 'done' as const,
      error: snapshot.turn.error,
      ...(replyAt ? { messageAt: replyAt } : {}),
    }
    if (snapshot.turn.display !== undefined) {
      const display = snapshot.turn.display
      const replacement: Message[] = display.items.map(item => {
        if (!('text' in item)) return { kind: 'block', requestId: current.requestId, block: item.block }
        const messageAt = item.messageAt ?? cachedTimes.get(item.text)
        return { ...current, text: item.text, ...(item.model ? { model: item.model } : {}), messageAt }
      })
      const displayedText = display.items.map(item => 'text' in item ? item.text : '').join('')
      // Older hosts could evict the start of the reply while retaining the aggregate text.
      const prefix = display.truncated && current.text.endsWith(displayedText)
        ? current.text.slice(0, current.text.length - displayedText.length)
        : ''
      if (prefix) replacement.unshift({ ...current, text: prefix })
      if (!displayedText && !prefix) {
        if (current.text) replacement.unshift(current)
        else replacement.push(current)
      }
      if (display.truncated) replacement.unshift({ ...current, text: EARLIER_STEPS_NOTICE, messageAt: undefined })
      const first = next.messages.findIndex(message => isTurnOutput(message, current.requestId))
      const kept = next.messages.filter(message => !isTurnOutput(message, current.requestId))
      const inputIndex = kept.findIndex(message => message.kind === 'input' && message.requestId === current.requestId)
      const position = first < 0 ? (inputIndex < 0 ? kept.length : inputIndex + 1) : Math.max(first, inputIndex + 1)
      const output = display.truncated ? keepObservedSteps(next.messages, replacement, current.requestId) : replacement
      next.messages = [...kept.slice(0, position), ...output, ...kept.slice(position)]
      return applyCanSend(next)
    }
    const currentIndex = next.messages.findIndex(
      (message) => message.kind === 'claude' && message.requestId === current.requestId,
    )
    if (currentIndex < 0) {
      const position = turnOutputEnd(next.messages, current.requestId)
      next.messages = [...next.messages.slice(0, position), current, ...next.messages.slice(position)]
    } else if (current.text !== '' && next.messages.filter((message) => message.kind === 'claude' && message.requestId === current.requestId).map((message) => message.kind === 'claude' ? message.text : '').join('') === current.text) {
      // Keep observed text and tool blocks interleaved when the snapshot agrees.
      next.messages = next.messages.map((message, index) => message.kind === 'claude' && message.requestId === current.requestId
        ? { ...message, status: current.status, error: current.error, ...(index === currentIndex && replyAt ? { messageAt: message.messageAt ?? replyAt } : {}) }
        : message)
    } else {
      const existing = next.messages[currentIndex]
      const merged = existing?.kind === 'claude' && current.text === ''
        ? { ...current, text: existing.text }
        : current
      // Snapshot text is the whole current Turn. Keep tool/answer items, but
      // remove its other text fragments so recovery cannot duplicate them.
      next.messages = next.messages.flatMap((message, index) => {
        if (index === currentIndex) return [merged]
        return message.kind === 'claude' && message.requestId === current.requestId && current.text !== '' ? [] : [message]
      })
    }
  }
  return applyCanSend(next)
}

function markInputProcessing(messages: Message[], requestId: string): Message[] {
  const index = messages.findIndex(message => message.kind === 'input' && message.requestId === requestId && message.status === 'accepted' && !message.processingStarted)
  if (index < 0) return messages
  return messages.map((message, i) => i === index ? { ...message, processingStarted: true } : message)
}

// turn_started 归并（A5.1 §7.2）：同一 requestId 已有 Claude 回复是重复
// Turn；已有输入必须是本连接 accepted 且 source/text 一致；否则按事件
// 正文创建输入。最后只创建一个 Claude 回复。返回 null 表示协议错误。
function mergeTurnStarted(
  state: MobileState,
  event: DomainEvent,
): MobileState | null {
  const claudeIndex = state.messages.findIndex(
    (m) => m.kind === 'claude' && m.requestId === event.requestId,
  )
  if (claudeIndex >= 0) return null

  const inputIndex = state.messages.findIndex(
    (m) => m.kind === 'input' && m.requestId === event.requestId,
  )
  let messages = state.messages
  // decoder 已校验 turn_started.source 非空合法；此处收窄给消息模型。
  const source = event.source as InputMessage['source']
  if (inputIndex >= 0) {
    const existing = state.messages[inputIndex] as InputMessage
    // An accepted attachment command has a server-generated execution prompt
    // containing staged paths. Match its acknowledged request ID/source while
    // keeping the user's caption and image preview; ordinary text stays strict.
    if (existing.source !== event.source || (existing.attachments === undefined && existing.text !== event.text)) {
      return null
    }
    if (event.messageAt) messages = messages.map((message, index) => index === inputIndex ? { ...existing, messageAt: event.messageAt } : message)
  } else {
    const input: InputMessage = state.deferredInputs?.find(input => input.requestId === event.requestId) ?? {
      kind: 'input',
      source,
      requestId: event.requestId,
      text: event.text + (event.imagesOmitted ? `\n[${event.imagesOmitted} 张图片未能同步]` : ''),
      attachments: event.images,
      status: null,
    }
    messages = [...state.messages, event.messageAt ? { ...input, messageAt: event.messageAt } : input]
  }
  messages = [
    ...messages,
    {
      kind: 'claude',
      requestId: event.requestId,
      source,
      text: '',
      status: 'streaming',
      error: null,
    },
  ]
  return { ...state, messages, deferredInputs: state.deferredInputs?.filter(input => input.requestId !== event.requestId) }
}

function applyEvent(state: MobileState, event: DomainEvent): MobileState {
  if (event.seq !== state.seqBase + 1) {
    // 重复、倒退或缺口：状态不可信，按协议错误处理（§6.2）。
    return { ...markPendingUnknown(state), phase: 'protocolError', canSend: false }
  }
  const snapshotStart = event.kind !== 'subagent_task' && state.snapshotStartPending === event.requestId && event.requestId !== ''
  let next: MobileState = { ...state, seqBase: event.seq, snapshotStartPending: snapshotStart ? '' : state.snapshotStartPending }
  if (event.sessionTitle !== undefined && next.sessionTitle === null) next.sessionTitle = event.sessionTitle
  if (event.lastActivityAt !== undefined) next.lastActivityAt = event.lastActivityAt

  switch (event.kind) {
    case 'input_steer_pending':
      next = withoutQueued(next, event.requestId)
      next.steeringRequests = [
        ...next.steeringRequests.filter(item => item.requestId !== event.requestId),
        { requestId: event.requestId, source: event.source as QueuedRequest['source'], preview: event.text },
      ].slice(-32)
      break
    case 'input_steered': {
      next.steeringRequests = next.steeringRequests.filter(item => item.requestId !== event.requestId)
      if (!next.messages.some(message => message.kind === 'input' && message.requestId === event.requestId)) {
        const input = next.deferredInputs?.find(item => item.requestId === event.requestId)
        const steered: InputMessage = input ? { ...input, processingStarted: true } : { kind: 'input', source: event.source as InputMessage['source'], requestId: event.requestId, text: event.text, status: null }
        next.messages = [...next.messages, event.messageAt ? { ...steered, messageAt: event.messageAt } : steered]
      }
      next.deferredInputs = next.deferredInputs?.filter(input => input.requestId !== event.requestId)
      next = withoutQueued(next, event.requestId)
      break
    }
    case 'queue_changed':
      next.queuedRequests = event.queue ?? []
      next.queueDepthHint = next.queuedRequests.length
      next.steeringRequests = next.steeringRequests.filter(item => !next.queuedRequests.some(queued => queued.requestId === item.requestId))
      break
    case 'turn_progress':
      if (next.progressRequestId === event.requestId && next.messages.some(m => m.kind === 'claude' && m.requestId === event.requestId && m.status === 'streaming')) next.progress = event.progress ?? null
      break
    case 'subagent_task': {
      const update = event.subagentTask
      if (!update) break
      const tasks = next.subagentTasks ?? []
      const index = tasks.findIndex(task => task.requestId === update.requestId && task.toolUseId === update.toolUseId)
      const previous = tasks[index]
      if (previous && previous.status !== 'running' && update.status === 'running') break
      const recent = [...tasks.filter((_, i) => i !== index), { ...previous, ...update }]
      if (recent.length > 16) {
        const terminal = recent.findIndex(task => task.status !== 'running')
        recent.splice(terminal < 0 ? 0 : terminal, 1)
      }
      next.subagentTasks = recent
      break
    }
    case 'session_diagnostic':
      break
    // session_* 事件按协议携带非空 sessionStatus（decoder 语义校验入口）。
    case 'session_started':
      next.sessionStatus = event.sessionStatus as MobileState['sessionStatus']
      next.sessionId = event.sessionId
      break
    case 'session_failed':
      next.steeringRequests = []
      next.messages = markInputProcessing(next.messages, state.progressRequestId || event.requestId)
      next.progress = null
      next.progressRequestId = ''
      next.sessionStatus = event.sessionStatus as MobileState['sessionStatus']
      next.sessionError = event.error
      // Session 终止后待处理事项与队列都不再可操作。
      next.pendingAction = null
      next.queuedRequests = []
      next.queueDepthHint = 0
      break
    case 'session_stopped':
      next.subagentTasks = next.subagentTasks?.map(task => task.status === 'running' ? { ...task, status: 'cancelled' } : task)
      next.steeringRequests = []
      next.messages = markInputProcessing(next.messages, state.progressRequestId || event.requestId)
      if (next.turnStatus === 'running' || next.turnStatus === 'waiting') next.turnStatus = 'cancelled'
      next.progress = null
      next.progressRequestId = ''
      next.sessionStatus = event.sessionStatus as MobileState['sessionStatus']
      next.pendingAction = null
      next.queuedRequests = []
      next.queueDepthHint = 0
      break
    case 'turn_started': {
      next.steeringRequests = []
      next.turnStatus = 'running'
      next.progress = null
      next.progressRequestId = event.requestId
      if (snapshotStart && next.messages.some((message) => message.kind === 'claude' && message.requestId === event.requestId && message.source === event.source && message.status === 'streaming') && next.messages.some((message) => message.kind === 'input' && message.requestId === event.requestId && message.source === event.source)) {
        next.messages = next.messages.map(message => message.kind === 'input' && message.requestId === event.requestId
          ? { ...message, ...(event.messageAt ? { messageAt: event.messageAt } : {}), attachments: event.images ?? message.attachments, text: message.text + (event.imagesOmitted ? `\n[${event.imagesOmitted} 张图片未能同步]` : '') }
          : message)
        next = withoutQueued(next, event.requestId)
        break
      }
      const merged = mergeTurnStarted(next, event)
      if (merged === null) {
        return { ...markPendingUnknown(next), phase: 'protocolError', canSend: false }
      }
      // 排队项转为运行中 Turn 后移出列表。
      next = withoutQueued(merged, event.requestId)
      break
    }
    case 'text_delta': {
      // WhaleTerm PC UI 的 ${toolKey} 仅是内部工具卡片占位符，不是 Claude 正文。
      // 服务端已过滤；这里再做一次边界保护，避免旧 Host 把占位符显示给用户。
      if (/^\$\{[^{}]+\}$/.test(event.text.trim())) {
        return applyCanSend(next)
      }
      // 文本必须和结构化 block 共用一条有序流。若上一个条目仍是同一
      // Turn 的 Claude 文本，则继续合并流式增量；若中间已经出现 tool/
      // thinking，则新建文本片段，避免把后续文本搬到所有工具之后。
      next.messages = markInputProcessing(next.messages, event.requestId)
      const replyIndex = next.messages.findLastIndex(message => message.kind === 'claude' && message.requestId === event.requestId)
      const reply = next.messages[replyIndex]
      if (reply?.kind !== 'claude') break
      // A continuation of an ended turn stays before newer turns. Its text
      // must never become the current cancel target.
      const insertAt = next.progressRequestId === event.requestId ? next.messages.length : turnOutputEnd(next.messages, event.requestId)
      const preceding = next.messages[insertAt - 1]
      const merge = preceding?.kind === 'claude' && preceding.requestId === event.requestId && preceding.text !== EARLIER_STEPS_NOTICE &&
        (preceding.text === '' || preceding.model === event.model)
      const textMessage: ClaudeMessage = {
        ...reply,
        source: event.source as ClaudeMessage['source'],
        text: merge ? preceding.text + event.text : event.text,
        model: event.model || (merge ? preceding.model : undefined),
      }
      const messageAt = (merge ? preceding.messageAt : undefined) ?? event.messageAt
      if (messageAt) textMessage.messageAt = messageAt
      else delete textMessage.messageAt
      next.messages = [
        ...next.messages.slice(0, merge ? insertAt - 1 : insertAt),
        textMessage,
        ...next.messages.slice(insertAt),
      ]
      break
    }
    case 'turn_completed':
    case 'turn_failed': {
      if (event.turnStatus === 'cancelled') next.subagentTasks = next.subagentTasks?.map(task => task.requestId === event.requestId && task.status === 'running' ? { ...task, status: 'cancelled' } : task)
      next.steeringRequests = []
      next.messages = markInputProcessing(next.messages, event.requestId)
      next.turnStatus = event.kind === 'turn_failed' ? 'failed' : event.turnStatus === 'cancelled' ? 'cancelled' : 'completed'
      next.progress = null
      next.progressRequestId = ''
      const status: ClaudeMessage['status'] =
        event.kind === 'turn_failed'
          ? 'failed'
          : event.turnStatus === 'cancelled'
            ? 'cancelled'
            : 'done'
      next.messages = next.messages.map((message) =>
        message.kind === 'claude' && message.requestId === event.requestId
          ? { ...message, status, error: event.error }
          : message,
      )
      // Turn 结束则待处理事项已无意义（服务端不保证补发 action_resolved）。
      next.pendingAction = null
      break
    }
    case 'content_block':
      // decoder 已保证 content_block 必携 block；此处只做类型收窄。
      if (event.block !== undefined) {
        const messages = markInputProcessing(next.messages, event.requestId)
        const position = next.progressRequestId === event.requestId ? messages.length : turnOutputEnd(messages, event.requestId)
        next.messages = [...messages.slice(0, position), { kind: 'block', requestId: event.requestId, block: event.block }, ...messages.slice(position)]
      }
      break
    case 'action_required':
      next.messages = markInputProcessing(next.messages, event.requestId)
      next.turnStatus = 'waiting'
      next.pendingAction = event.pendingAction ?? null
      break
    case 'action_resolved':
      next.turnStatus = 'running'
      next.pendingAction = null
      // 回答型事项回带已校验答案（D52）；权限决议不带，不记一条空回显。
      if (event.answers !== undefined && event.answers.length > 0) {
        next.messages = [
          ...next.messages,
          { kind: 'answer', requestId: event.requestId, answers: event.answers, ...(event.messageAt ? { messageAt: event.messageAt } : {}) },
        ]
      }
      break
    case 'permission_mode_changed':
      if (event.permissionMode === undefined) {
        return { ...next, phase: 'protocolError', canSend: false }
      }
      console.info('[remote] permission mode changed', {
        sessionId: event.sessionId,
        seq: event.seq,
        permissionMode: event.permissionMode,
      })
      next.permissionMode = event.permissionMode
      break
  }
  return applyCanSend(next)
}

export function reducer(state: MobileState, action: Action): MobileState {
  switch (action.type) {
    case 'imageRestored':
      return { ...state, messages: state.messages.map(message => message.kind !== 'input' || !message.attachments ? message : { ...message, attachments: message.attachments.map(item => item.ref === action.ref ? { ...item, data: action.image.data } : item) }) }
    case 'sessionOpened':
      return applyCanSend({
        ...(action.state ?? createInitialState()),
        phase: 'connecting',
        connection: 'connecting',
        pendingCommand: null,
        lastError: null,
        lastNotice: null,
      })
    case 'pairLoaded':
      return applyCanSend({
        ...state,
        phase: 'connecting',
        connection: 'connecting',
        messages: [],
        pendingAction: null,
        queuedRequests: [],
        steeringRequests: [],
        queueDepthHint: 0,
        pendingCommand: null,
        lastError: null,
        lastNotice: null,
      })
    case 'snapshotReceived':
      return applySnapshot(state, action.snapshot)
    case 'eventReceived':
      return applyEvent(state, action.event)
    case 'connectionStateChanged':
      return { ...state, connection: action.connection }
    case 'commandSent':
      return applyCanSend({
        ...state,
        pendingCommand: {
          commandId: action.commandId,
          kind: action.kind,
          text: action.text,
          attachments: action.attachments,
          targetId: action.targetId,
        },
      })
    case 'noticeReceived':
      // 不支持通知也经服务端 publish 递增并占用一个 seq（controller.publish +
      // connection.outboundEvent 以 event.Seq 下行）：必须像普通事件一样做连续
      // 性校验并推进 seqBase，否则其后事件会在 applyEvent 处被误判为缺口而
      // 断连（真实 Claude 复测缺陷）。通知不改变连接阶段与可发送状态。
      if (action.seq !== state.seqBase + 1) {
        return { ...markPendingUnknown(state), phase: 'protocolError', canSend: false }
      }
      return {
        ...state,
        seqBase: action.seq,
        lastNotice: { code: action.code, message: NOTICE_MESSAGES[action.code] },
      }
    case 'commandAccepted': {
      const pending = state.pendingCommand
      if (pending === null || pending.commandId !== action.commandId) {
        return state
      }
      const next: MobileState = { ...state, pendingCommand: null }
      switch (pending.kind) {
        case 'send_text': {
          const accepted: InputMessage = {
            kind: 'input',
            source: 'mobile',
            requestId: action.requestId,
            text: pending.text,
            attachments: pending.attachments?.map((item, index) => action.imageRefs?.[index] ? { ...item, ref: action.imageRefs[index] } : item),
            status: 'accepted',
          }
          const running = state.turnStatus === 'running' || state.turnStatus === 'waiting' ||
            state.messages.some(message => message.kind === 'claude' && message.status === 'streaming')
          if (running) next.deferredInputs = [...(state.deferredInputs ?? []).slice(-255), accepted]
          else next.messages = [...state.messages, accepted]
          // The command result precedes buffered turn events. While another
          // turn is active, expose this accepted request for cancellation;
          // turn_started or a later snapshot reconciles the queue.
          if (!state.canSteerQueue && state.messages.some((message) => message.kind === 'claude' && message.status === 'streaming') && !state.queuedRequests.some((request) => request.requestId === action.requestId)) {
            const preview = (pending.text.trim() || pending.attachments?.map((item) => item.name).join('、') || '附件').slice(0, 200)
            next.queuedRequests = [...state.queuedRequests, { requestId: action.requestId, source: 'mobile', preview }]
            next.queueDepthHint = next.queuedRequests.length
          }
          break
        }
        case 'resolve_action':
          // 决议被接受即事项已处理，不等 action_resolved 就解除等待。
          next.pendingAction = null
          break
        case 'cancel_queued':
        case 'steer_queued':
          if (pending.kind === 'cancel_queued') next.deferredInputs = next.deferredInputs?.filter(input => input.requestId !== pending.targetId)
          // 旧宿主按结果本地移除；v8 WhaleTerm 等待随后到达的权威 queue_changed。
          if (state.canSteerQueue) break
          return applyCanSend(withoutQueued(next, pending.targetId))
        case 'cancel_turn':
          // 取消 Turn 的可见变化由 turn_completed(cancelled) 带来。
          break
      }
      return applyCanSend(next)
    }
    case 'commandRejected': {
      const pending = state.pendingCommand
      if (pending === null || pending.commandId !== action.commandId) {
        return state
      }
      const next: MobileState = {
        ...state,
        pendingCommand: null,
        lastError: {
          code: action.code,
          message:
            REJECTION_MESSAGES[action.code] ??
            (action.message !== '' ? action.message : '操作被拒绝'),
        },
      }
      switch (action.code) {
        // 事项已不在待处理（双客户端竞态或超时）：清除本地待处理事项。
        case 'action_not_pending':
        case 'action_timeout':
          next.pendingAction = null
          break
        // 回答无效：事项仍待处理，保留供用户重填。
        case 'invalid_answer':
          break
        case 'request_not_queued':
          return applyCanSend(withoutQueued(next, pending.targetId))
      }
      return applyCanSend(next)
    }
    case 'commandUnknown':
      if (
        state.pendingCommand === null ||
        state.pendingCommand.commandId !== action.commandId
      ) {
        return state
      }
      return applyCanSend(markPendingUnknown(state))
    case 'connectionFailed': {
      const marked = markPendingUnknown(state)
      if (action.kind === 'protocolError') {
        return { ...marked, phase: 'protocolError', canSend: false }
      }
      return applyCanSend({ ...marked, phase: 'disconnected', connection: 'disconnected' })
    }
    case 'reset':
      return createInitialState()
  }
}
