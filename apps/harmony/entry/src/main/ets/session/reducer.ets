import type { SubagentTask } from '../protocol/types'
import type {
  ActionDecision,
  Attachment,
  AskUserQuestionPendingAction,
  CommandKind,
  ContentBlock,
  DomainEvent,
  ErrorInfo,
  PairingPayload,
  PendingAction,
  Question,
  QuestionAnswer,
  QuestionOption,
  QueuedRequest,
  ResolvedAnswer,
  SessionSnapshot,
  ToolUseContentBlock,
  UnsupportedCode,
} from '../protocol/types'
import {
  type AnswerFeedMessage,
  type BlockFeedMessage,
  type ClaudeFeedMessage,
  ConnectionStage,
  sessionListStatus,
  type FeedMessage,
  type HarmonySessionState,
  type InputFeedMessage,
  type NoticeInfo,
  type PendingCommand,
} from './model'

export interface StartConnectAction {
  type: 'startConnect'
  pairing: PairingPayload
}

export interface SocketOpenedAction {
  type: 'socketOpened'
}

export interface HelloAckAction {
  type: 'helloAck'
}

export interface SubscribedReceivedAction {
  type: 'subscribedReceived'
}

export interface SnapshotReceivedAction {
  type: 'snapshotReceived'
  snapshot: SessionSnapshot
}

export interface EventReceivedAction {
  type: 'eventReceived'
  event: DomainEvent
}

export interface CommandStartedAction {
  type: 'commandStarted'
  commandId: string
  kind: CommandKind
  text: string
  targetId: string
}

export interface CommandAcceptedAction {
  type: 'commandAccepted'
  commandId: string
  requestId: string
  attachments?: Array<Attachment>
}

export interface CommandRejectedAction {
  type: 'commandRejected'
  commandId: string
  code: string
  message: string
}

export interface CommandUnknownAction {
  type: 'commandUnknown'
  commandId: string
}

export interface UnsupportedReceivedAction {
  type: 'unsupportedReceived'
  code: UnsupportedCode
  seq: number
}

export interface SocketClosedAction {
  type: 'socketClosed'
  error: ErrorInfo | null
}

export interface PairingInvalidAction {
  type: 'pairingInvalid'
  error: ErrorInfo | null
}

export interface ProtocolErrorAction {
  type: 'protocolError'
  error: ErrorInfo | null
}

export interface LocalErrorAction {
  type: 'localError'
  error: ErrorInfo
}

export type SessionAction =
  | StartConnectAction
  | SocketOpenedAction
  | HelloAckAction
  | SubscribedReceivedAction
  | SnapshotReceivedAction
  | EventReceivedAction
  | CommandStartedAction
  | CommandAcceptedAction
  | CommandRejectedAction
  | CommandUnknownAction
  | UnsupportedReceivedAction
  | SocketClosedAction
  | PairingInvalidAction
  | ProtocolErrorAction
  | LocalErrorAction

const REJECTION_ACTION_NOT_PENDING = 'action_not_pending'
const REJECTION_ACTION_TIMEOUT = 'action_timeout'
const REJECTION_INVALID_ANSWER = 'invalid_answer'
const REJECTION_TURN_NOT_CANCELLABLE = 'turn_not_cancellable'
const REJECTION_REQUEST_NOT_QUEUED = 'request_not_queued'

function makeError(code: string, message: string): ErrorInfo {
  const error: ErrorInfo = { code, message }
  return error
}

function clonePairingPayload(pairing: PairingPayload | null): PairingPayload | null {
  if (pairing === null) {
    return null
  }
  return {
    version: pairing.version,
    wsUrl: pairing.wsUrl,
    sessionId: pairing.sessionId,
    pairToken: pairing.pairToken,
    expiresAt: pairing.expiresAt,
    capabilities: pairing.capabilities === undefined ? undefined : pairing.capabilities.slice(),
    pcId: pairing.pcId,
    pcName: pairing.pcName,
  }
}

function cloneErrorInfo(error: ErrorInfo | null): ErrorInfo | null {
  if (error === null) {
    return null
  }
  return makeError(error.code, error.message)
}

function cloneQuestionOptions(options: Array<QuestionOption>): Array<QuestionOption> {
  const next: Array<QuestionOption> = []
  for (let index = 0; index < options.length; index += 1) {
    next.push({
      label: options[index].label,
      description: options[index].description,
    })
  }
  return next
}

function cloneQuestions(questions: Array<Question>): Array<Question> {
  const next: Array<Question> = []
  for (let index = 0; index < questions.length; index += 1) {
    next.push({
      questionId: questions[index].questionId,
      header: questions[index].header,
      question: questions[index].question,
      inputType: questions[index].inputType,
      multiSelect: questions[index].multiSelect,
      options: cloneQuestionOptions(questions[index].options),
    })
  }
  return next
}

function cloneQuestionAnswers(answers: Array<QuestionAnswer>): Array<QuestionAnswer> {
  const next: Array<QuestionAnswer> = []
  for (let index = 0; index < answers.length; index += 1) {
    const values: Array<string> = []
    for (let valueIndex = 0; valueIndex < answers[index].values.length; valueIndex += 1) {
      values.push(answers[index].values[valueIndex])
    }
    next.push({
      questionId: answers[index].questionId,
      values,
    })
  }
  return next
}

function cloneResolvedAnswers(answers: Array<ResolvedAnswer>): Array<ResolvedAnswer> {
  const next: Array<ResolvedAnswer> = []
  for (let index = 0; index < answers.length; index += 1) {
    const values: Array<string> = []
    for (let valueIndex = 0; valueIndex < answers[index].values.length; valueIndex += 1) {
      values.push(answers[index].values[valueIndex])
    }
    next.push({
      questionId: answers[index].questionId,
      header: answers[index].header,
      question: answers[index].question,
      values,
    })
  }
  return next
}

function clonePendingAction(action: PendingAction | null): PendingAction | null {
  if (action === null) {
    return null
  }
  if (action.kind === 'tool_approval') {
    return {
      actionId: action.actionId,
      requestId: action.requestId,
      kind: 'tool_approval',
      toolName: action.toolName,
      preview: action.preview,
      allowSessionAvailable: action.allowSessionAvailable,
    }
  }
  const questionAction: AskUserQuestionPendingAction = {
    actionId: action.actionId,
    requestId: action.requestId,
    kind: 'ask_user_question',
    toolName: 'AskUserQuestion',
    allowSessionAvailable: action.allowSessionAvailable,
    questions: cloneQuestions(action.questions),
  }
  return questionAction
}

function cloneContentBlock(block: ContentBlock): ContentBlock {
  if (block.kind === 'thinking') {
    return {
      id: block.id,
      kind: 'thinking',
      thinking: block.thinking,
    }
  }
  if (block.kind === 'tool_use') {
    const next: ToolUseContentBlock = {
      id: block.id,
      kind: 'tool_use',
      toolUseId: block.toolUseId,
      toolClass: block.toolClass,
      toolName: block.toolName,
      mcpServer: block.mcpServer,
      parentToolUseId: block.parentToolUseId,
      titleSummary: block.titleSummary,
      detailAvailable: block.detailAvailable,
    }
    if (block.preview !== undefined) {
      next.preview = block.preview
    }
    return next
  }
  return {
    id: block.id,
    kind: 'tool_result',
    toolUseId: block.toolUseId,
    isError: block.isError,
    output: block.output,
    parentToolUseId: block.parentToolUseId,
    detailAvailable: block.detailAvailable,
    truncated: block.truncated,
  }
}

function cloneFeedMessage(message: FeedMessage): FeedMessage {
  if (message.kind === 'compact') return { kind: 'compact', requestId: message.requestId }
  if (message.kind === 'input') {
    const next: InputFeedMessage = {
      kind: 'input',
      source: message.source,
      requestId: message.requestId,
      text: message.text,
      status: message.status,
      attachments: message.attachments,
      processingStarted: message.processingStarted,
      messageAt: message.messageAt,
    }
    return next
  }
  if (message.kind === 'claude') {
    const next: ClaudeFeedMessage = {
      kind: 'claude',
      requestId: message.requestId,
      source: message.source,
      status: message.status,
      text: message.text,
      error: cloneErrorInfo(message.error),
      model: message.model,
      provider: message.provider,
      messageAt: message.messageAt,
    }
    return next
  }
  if (message.kind === 'block') {
    const next: BlockFeedMessage = {
      kind: 'block',
      requestId: message.requestId,
      block: cloneContentBlock(message.block),
      cachedAgentStatus: message.cachedAgentStatus,
    }
    return next
  }
  const answer: AnswerFeedMessage = {
    kind: 'answer',
    requestId: message.requestId,
    answers: cloneResolvedAnswers(message.answers),
    messageAt: message.messageAt,
  }
  return answer
}

function cloneMessages(messages: Array<FeedMessage>): Array<FeedMessage> {
  const next: Array<FeedMessage> = []
  for (let index = 0; index < messages.length; index += 1) {
    next.push(cloneFeedMessage(messages[index]))
  }
  return next
}

function cloneQueuedRequests(items: Array<QueuedRequest>): Array<QueuedRequest> {
  const next: Array<QueuedRequest> = []
  for (let index = 0; index < items.length; index += 1) {
    next.push({
      requestId: items[index].requestId,
      source: items[index].source,
      preview: items[index].preview,
    })
  }
  return next
}

function clonePendingCommand(command: PendingCommand | null): PendingCommand | null {
  if (command === null) {
    return null
  }
  return {
    commandId: command.commandId,
    kind: command.kind,
    text: command.text,
    targetId: command.targetId,
  }
}

function cloneNoticeInfo(notice: NoticeInfo | null): NoticeInfo | null {
  if (notice === null) {
    return null
  }
  return {
    code: notice.code,
    message: notice.message,
  }
}

export function cloneState(state: HarmonySessionState, cloneFeed: boolean = true): HarmonySessionState {
  return {
    progress: state.progress,
    subagentTasks: state.subagentTasks,
    progressRequestId: state.progressRequestId,
    permissionMode: state.permissionMode,
    pairing: clonePairingPayload(state.pairing),
    connection: state.connection,
    sessionId: state.sessionId,
    projectCwd: state.projectCwd,
    sessionTitle: state.sessionTitle,
    createdAt: state.createdAt,
    lastActivityAt: state.lastActivityAt,
    sessionStatus: state.sessionStatus,
    turnStatus: state.turnStatus,
    cachedListStatus: state.cachedListStatus,
    sessionError: cloneErrorInfo(state.sessionError),
    seqBase: state.seqBase,
    snapshotStartPending: state.snapshotStartPending,
    canSteerQueue: state.canSteerQueue,
    queueDepthHint: state.queueDepthHint,
    queuedRequests: cloneQueuedRequests(state.queuedRequests),
    steeringRequests: cloneQueuedRequests(state.steeringRequests ?? []),
    pendingAction: clonePendingAction(state.pendingAction),
    pendingCommand: clonePendingCommand(state.pendingCommand),
    deferredInputs: state.deferredInputs?.slice(),
    messages: cloneFeed ? cloneMessages(state.messages) : state.messages,
    lastError: cloneErrorInfo(state.lastError),
    lastNotice: cloneNoticeInfo(state.lastNotice),
    canSend: state.canSend,
    canResolveAction: state.canResolveAction,
  }
}

function canSendNow(state: HarmonySessionState): boolean {
  if (state.connection !== ConnectionStage.READY) {
    return false
  }
  if (state.pendingCommand !== null || state.pendingAction !== null) {
    return false
  }
  return state.sessionStatus === 'ready' || state.sessionStatus === 'starting'
}

function canResolveActionNow(state: HarmonySessionState): boolean {
  return state.connection === ConnectionStage.READY && state.pendingAction !== null && state.pendingCommand === null
}

function applyCapabilityFlags(state: HarmonySessionState): HarmonySessionState {
  // All callers pass a newly created state, so updating derived flags needs no second deep copy.
  state.canSend = canSendNow(state)
  state.canResolveAction = canResolveActionNow(state)
  return state
}

function createResetState(pairing: PairingPayload): HarmonySessionState {
  const next: HarmonySessionState = {
    permissionMode: 'default',
    pairing: clonePairingPayload(pairing),
    connection: ConnectionStage.CONNECTING,
    sessionId: '',
    sessionStatus: '',
    turnStatus: null,
    sessionError: null,
    seqBase: 0,
    queueDepthHint: 0,
    queuedRequests: [],
    pendingAction: null,
    pendingCommand: null,
    messages: [],
    lastError: null,
    lastNotice: null,
    canSend: false,
    canResolveAction: false,
  }
  return applyCapabilityFlags(next)
}

function withoutQueued(state: HarmonySessionState, requestId: string): HarmonySessionState {
  const next = cloneState(state)
  const filtered: Array<QueuedRequest> = []
  for (let index = 0; index < next.queuedRequests.length; index += 1) {
    if (next.queuedRequests[index].requestId !== requestId) {
      filtered.push(next.queuedRequests[index])
    }
  }
  next.queuedRequests = filtered
  next.queueDepthHint = filtered.length
  return next
}

function markPendingUnknown(state: HarmonySessionState): HarmonySessionState {
  const pending = state.pendingCommand
  if (pending === null) {
    return cloneState(state)
  }
  const next = cloneState(state)
  if ((pending.kind === 'send_text' || pending.kind === 'send_attachments')) {
    const message: InputFeedMessage = {
      kind: 'input',
      source: 'mobile',
      requestId: '',
      text: pending.text,
      status: 'unknown',
    }
    next.messages.push(message)
  }
  next.pendingCommand = null
  return next
}

function createNotice(code: UnsupportedCode): NoticeInfo {
  if (code === 'unknown_block') {
    return { code, message: '本版本暂不支持展示该内容块，请在电脑端查看' }
  }
  if (code === 'unknown_subtype') {
    return { code, message: '本版本暂不支持该待处理事项，请在电脑端处理' }
  }
  if (code === 'concurrent_action') {
    return { code, message: '该待处理事项已由其他客户端处理' }
  }
  return { code, message: '当前需要先完成待处理事项，暂不接收新输入' }
}

function createRejectedMessage(code: string, message: string): string {
  if (code === REJECTION_ACTION_NOT_PENDING) {
    return '该待处理事项已由其他客户端处理'
  }
  if (code === REJECTION_ACTION_TIMEOUT) {
    return '待处理事项已超时取消，请等待新的请求'
  }
  if (code === REJECTION_INVALID_ANSWER) {
    return '回答不符合要求，请重新选择后提交'
  }
  if (code === REJECTION_TURN_NOT_CANCELLABLE) {
    return '当前 Turn 已无法取消'
  }
  if (code === REJECTION_REQUEST_NOT_QUEUED) {
    return '该排队输入已不在队列中'
  }
  return message.length > 0 ? message : '操作被拒绝'
}

function createAcceptedInputMessage(requestId: string, text: string): InputFeedMessage {
  return {
    kind: 'input',
    source: 'mobile',
    requestId,
    text,
    status: 'accepted',
  }
}

function createClaudeMessage(
  requestId: string,
  source: 'terminal' | 'mobile',
  text: string,
  status: 'streaming' | 'done' | 'failed' | 'cancelled',
  error: ErrorInfo | null,
  model?: string,
  messageAt?: string,
): ClaudeFeedMessage {
  return {
    kind: 'claude',
    requestId,
    source,
    text,
    status,
    error: cloneErrorInfo(error),
    model,
    messageAt,
  }
}

function createBlockMessage(requestId: string, block: ContentBlock): BlockFeedMessage {
  return {
    kind: 'block',
    requestId,
    block: cloneContentBlock(block),
  }
}

function createAnswerMessage(requestId: string, answers: Array<ResolvedAnswer>, messageAt?: string): AnswerFeedMessage {
  return {
    kind: 'answer',
    requestId,
    answers: cloneResolvedAnswers(answers),
    messageAt,
  }
}

function findFirstMessageIndex(messages: Array<FeedMessage>, requestId: string): number {
  for (let index = 0; index < messages.length; index += 1) {
    if (messages[index].requestId === requestId) {
      return index
    }
  }
  return -1
}

function findLastClaudeIndex(messages: Array<FeedMessage>, requestId: string): number {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message.kind === 'claude' && message.requestId === requestId) {
      return index
    }
  }
  return -1
}

function hasClaudeForRequest(messages: Array<FeedMessage>, requestId: string): boolean {
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index]
    if (message.kind === 'claude' && message.requestId === requestId) {
      return true
    }
  }
  return false
}

function replaceMessage(messages: Array<FeedMessage>, index: number, replacement: FeedMessage): Array<FeedMessage> {
  const next = messages.slice()
  next[index] = replacement
  return next
}

function mergeTurnStarted(state: HarmonySessionState, event: DomainEvent): HarmonySessionState | null {
  if (event.source === '') {
    return null
  }
  if (hasClaudeForRequest(state.messages, event.requestId)) {
    return null
  }

  const next = cloneState(state)
  const inputIndex = findFirstMessageIndex(next.messages, event.requestId)
  if (inputIndex >= 0) {
    const existing = next.messages[inputIndex]
    if (existing.kind !== 'input') {
      return null
    }
    if (existing.source !== event.source || (existing.text !== event.text && existing.attachments === undefined)) {
      return null
    }
    existing.messageAt = event.messageAt ?? existing.messageAt
  } else {
    const input: InputFeedMessage = next.deferredInputs?.find((item: InputFeedMessage) => item.requestId === event.requestId) ?? {
      kind: 'input',
      source: event.source,
      requestId: event.requestId,
      text: event.text + (event.imagesOmitted !== undefined ? `\n[${event.imagesOmitted} 张图片未能同步]` : ''),
      attachments: event.images,
      status: '',
    }
    const visible: InputFeedMessage = {
      kind: 'input', requestId: input.requestId, source: input.source, text: input.text, status: input.status,
      attachments: input.attachments, processingStarted: input.processingStarted, messageAt: event.messageAt,
    }
    next.messages.push(visible)
  }

  next.deferredInputs = next.deferredInputs?.filter((item: InputFeedMessage) => item.requestId !== event.requestId)
  next.messages.push(createClaudeMessage(event.requestId, event.source, '', 'streaming', null))
  return withoutQueued(next, event.requestId)
}

function matchesToolBlock(message: FeedMessage, requestId: string, expected: ContentBlock): boolean {
  if (message.kind !== 'block' || message.requestId !== requestId ||
    message.block.kind === 'thinking' || expected.kind === 'thinking') return false
  return message.block.kind === expected.kind && message.block.toolUseId === expected.toolUseId
}

const EARLIER_STEPS_NOTICE: string = '[较早的执行过程未同步]'

function isTurnOutput(message: FeedMessage, requestId: string): boolean {
  return (message.kind === 'claude' || message.kind === 'block') && message.requestId === requestId
}

function displayAnchor(message: FeedMessage): string {
  if (message.kind === 'block') {
    const block = message.block
    return JSON.stringify([block.kind, block.kind === 'thinking' ? block.id : block.toolUseId])
  }
  return message.kind === 'claude' && message.text.length > 0 && message.text !== EARLIER_STEPS_NOTICE
    ? JSON.stringify(['text', message.text]) : ''
}

function keepObservedSteps(prior: FeedMessage[], replacement: FeedMessage[], requestId: string): FeedMessage[] {
  const anchors = new Map<string, number>()
  replacement.forEach((message: FeedMessage, index: number) => {
    const key = displayAnchor(message)
    if (key.length > 0) anchors.set(key, anchors.has(key) ? -1 : index)
  })
  const inserts = new Map<number, BlockFeedMessage[]>()
  const seen = new Set<string>()
  let pending: BlockFeedMessage[] = []
  let last = -1
  for (const message of prior) {
    if (!isTurnOutput(message, requestId)) continue
    const key = displayAnchor(message)
    const position = anchors.get(key)
    if (position === undefined && message.kind === 'block' && !seen.has(key)) {
      pending.push(message)
      seen.add(key)
    } else if (position !== undefined && position > last) {
      if (pending.length > 0) inserts.set(position, pending)
      pending = []
      last = position
    }
  }
  if (pending.length > 0 && last >= 0) inserts.set(last + 1, pending)
  if (inserts.size === 0) return replacement
  const result: FeedMessage[] = []
  replacement.forEach((message: FeedMessage, index: number) => result.push(...(inserts.get(index) ?? []), message))
  result.push(...(inserts.get(replacement.length) ?? []))
  return result
}

export function repairInputOrder(messages: FeedMessage[]): FeedMessage[] {
  const inputs = new Map<string, number>()
  messages.forEach((message: FeedMessage, index: number) => {
    if (message.kind === 'input' && message.requestId.length > 0) inputs.set(message.requestId, index)
  })
  const delayed = new Map<number, FeedMessage[]>()
  const repaired: FeedMessage[] = []
  messages.forEach((message: FeedMessage, index: number) => {
    if (message.kind !== 'input') {
      const input = inputs.get(message.requestId)
      if (input !== undefined && input > index) {
        const output = delayed.get(input) ?? []
        output.push(message)
        delayed.set(input, output)
        return
      }
    }
    repaired.push(message, ...(delayed.get(index) ?? []))
  })
  return repaired
}

function turnOutputEnd(messages: FeedMessage[], requestId: string): number {
  const start = messages.findIndex((message: FeedMessage) => message.requestId === requestId && (message.kind === 'input' || isTurnOutput(message, requestId)))
  if (start < 0) return messages.length
  const following = messages.findIndex((message: FeedMessage, index: number) => index > start && message.requestId !== requestId &&
    (message.kind === 'claude' || (message.kind === 'input' && message.requestId.length > 0 &&
      ((message.status === 'accepted' && message.processingStarted !== true) ||
        messages.some((reply: FeedMessage) => reply.kind === 'claude' && reply.requestId === message.requestId)))))
  return following < 0 ? messages.length : following
}

function cancelTasks(tasks: SubagentTask[] | undefined, requestId?: string): SubagentTask[] | undefined {
  return tasks?.map((task: SubagentTask): SubagentTask => {
    if (task.status !== 'running' || (requestId !== undefined && requestId !== task.requestId)) return task
    return { requestId: task.requestId, toolUseId: task.toolUseId, status: 'cancelled', summary: task.summary, blocks: task.blocks }
  })
}

function applySnapshot(state: HarmonySessionState, snapshot: SessionSnapshot): HarmonySessionState {
  const next = cloneState(state)
  next.progress = snapshot.turn.progress
  next.subagentTasks = snapshot.sessionStatus === 'stopped' ? cancelTasks(snapshot.subagentTasks) :
    snapshot.turn.status === 'cancelled' ? cancelTasks(snapshot.subagentTasks, snapshot.turn.requestId) : snapshot.subagentTasks
  next.permissionMode = snapshot.permissionMode ?? 'default'
  next.connection = ConnectionStage.READY
  next.sessionId = snapshot.sessionId
  next.projectCwd = snapshot.projectCwd
  next.sessionTitle = snapshot.sessionTitle
  next.createdAt = snapshot.createdAt
  next.lastActivityAt = snapshot.lastActivityAt
  next.sessionStatus = snapshot.sessionStatus
  next.cachedListStatus = sessionListStatus(state)
  next.turnStatus = snapshot.turn.status
  next.sessionError = cloneErrorInfo(snapshot.sessionError)
  next.seqBase = snapshot.seq
  next.snapshotStartPending = (snapshot.turn.status === 'running' || snapshot.turn.status === 'waiting') && snapshot.turn.inputText !== undefined ? snapshot.turn.requestId : ''
  next.canSteerQueue = snapshot.canSteerQueue === true
  next.queueDepthHint = snapshot.queueDepth
  next.queuedRequests = cloneQueuedRequests(snapshot.queuedRequests)
  next.steeringRequests = cloneQueuedRequests(snapshot.steeringRequests ?? [])
  next.pendingAction = clonePendingAction(snapshot.turn.pendingAction)
  next.pendingCommand = null
  next.messages = repairInputOrder(next.messages).map((message: FeedMessage): FeedMessage => {
    if (message.kind === 'claude' && message.status === 'streaming') message.status = 'done'
    return message
  })
  next.lastError = null
  next.lastNotice = null

  const turnActive = snapshot.turn.status === 'running' || snapshot.turn.status === 'waiting'
  next.progressRequestId = turnActive ? snapshot.turn.requestId : undefined
  if (snapshot.turn.inputAt !== undefined) {
    next.messages.forEach((message: FeedMessage) => {
      if (message.kind === 'input' && message.requestId === snapshot.turn.requestId) message.messageAt = snapshot.turn.inputAt
    })
  }
  if (snapshot.turn.inputText !== undefined && snapshot.turn.source !== '') {
    let hasInput = false
    let replyIndex = -1
    for (let index = 0; index < next.messages.length; index += 1) {
      const message = next.messages[index]
      if (message.requestId === snapshot.turn.requestId && message.kind === 'input') hasInput = true
      if (replyIndex < 0 && isTurnOutput(message, snapshot.turn.requestId)) replyIndex = index
    }
    if (!hasInput) {
      const input: InputFeedMessage = { kind: 'input', source: snapshot.turn.source, requestId: snapshot.turn.requestId, text: snapshot.turn.inputText,
        status: '', messageAt: snapshot.turn.inputAt }
      if (replyIndex < 0) next.messages.push(input)
      else next.messages.splice(replyIndex, 0, input)
    }
  }
  if (snapshot.turn.source !== '' && (snapshot.turn.message.length > 0 || turnActive || snapshot.turn.display !== undefined)) {
    const status = snapshot.turn.status === 'failed' ? 'failed' : snapshot.turn.status === 'cancelled' ? 'cancelled' : turnActive ? 'streaming' : 'done'
    const cachedTimes = new Map<string, string>()
    let replyAt = snapshot.turn.replyAt
    for (const message of next.messages) {
      if (message.kind === 'claude' && message.requestId === snapshot.turn.requestId && message.messageAt !== undefined) {
        cachedTimes.set(message.text, message.messageAt)
        replyAt = replyAt ?? message.messageAt
      }
    }
    const current = createClaudeMessage(snapshot.turn.requestId, snapshot.turn.source, snapshot.turn.message, status, snapshot.turn.error, undefined, replyAt)
    const display = snapshot.turn.display
    if (display !== undefined) {
      const replacement: Array<FeedMessage> = []
      display.items.forEach((item) => {
        if (item.text !== undefined) replacement.push(createClaudeMessage(current.requestId, current.source, item.text, status, current.error,
          item.model, item.messageAt ?? cachedTimes.get(item.text)))
        else if (item.block !== undefined) {
          const block: BlockFeedMessage = { kind: 'block', requestId: current.requestId, block: item.block }
          replacement.push(block)
        }
      })
      const displayedText = display.items.map(item => item.text ?? '').join('')
      const prefix = display.truncated && current.text.endsWith(displayedText) ? current.text.slice(0, current.text.length - displayedText.length) : ''
      if (prefix.length > 0) replacement.unshift(createClaudeMessage(current.requestId, current.source, prefix, status, current.error, undefined, replyAt))
      if (displayedText.length === 0 && prefix.length === 0) {
        if (current.text.length > 0) replacement.unshift(current)
        else replacement.push(current)
      }
      if (display.truncated) replacement.unshift(createClaudeMessage(current.requestId, current.source, EARLIER_STEPS_NOTICE, status, current.error))
      let position = -1
      const kept: Array<FeedMessage> = []
      next.messages.forEach((message: FeedMessage) => {
        if (isTurnOutput(message, current.requestId)) {
          if (position < 0) position = kept.length
        } else kept.push(message)
      })
      const inputIndex = kept.findIndex((message: FeedMessage) => message.kind === 'input' && message.requestId === current.requestId)
      if (position < 0) position = inputIndex < 0 ? kept.length : inputIndex + 1
      else position = Math.max(position, inputIndex + 1)
      const output = display.truncated ? keepObservedSteps(next.messages, replacement, current.requestId) : replacement
      kept.splice(position, 0, ...output)
      next.messages = kept
    } else {
      const existing = next.messages.filter((message: FeedMessage) => message.kind === 'claude' && message.requestId === current.requestId)
      const observed = existing.map((message: FeedMessage) => message.kind === 'claude' ? message.text : '').join('')
      if (existing.length > 0 && current.text !== '' && observed === current.text) {
        existing.forEach((message: FeedMessage, index: number) => {
          if (message.kind === 'claude') {
            message.status = current.status
            message.error = current.error
            if (index === 0) message.messageAt = message.messageAt ?? replyAt
          }
        })
      } else if (existing.length > 0) {
        let replaced = false
        next.messages = next.messages.filter((message: FeedMessage) => {
          if (message.kind !== 'claude' || message.requestId !== current.requestId) return true
          if (replaced) return false
          replaced = true
          if (current.text === '') current.text = message.text
          return true
        }).map((message: FeedMessage): FeedMessage => message === existing[0] ? current : message)
      } else next.messages.splice(turnOutputEnd(next.messages, current.requestId), 0, current)
    }
  }

  return applyCapabilityFlags(next)
}

function applyEvent(state: HarmonySessionState, event: DomainEvent): HarmonySessionState {
  if (event.seq !== state.seqBase + 1) {
    const failed = markPendingUnknown(state)
    failed.connection = ConnectionStage.PROTOCOL_ERROR
    failed.lastError = makeError('protocol_error', 'event sequence is inconsistent')
    return applyCapabilityFlags(failed)
  }

  const snapshotStart = event.kind !== 'subagent_task' && state.snapshotStartPending === event.requestId && event.requestId !== ''
  // These events change metadata only; retain the feed identity to avoid list reloads and cache writes.
  const changesFeed = ['queue_changed', 'turn_progress', 'session_diagnostic', 'permission_mode_changed',
    'session_started', 'action_required', 'subagent_task'].indexOf(event.kind) < 0
  // Text deltas replace a single immutable message; copying the full transcript for
  // every chunk needlessly duplicates all prior messages and attachment metadata.
  let next = cloneState(state, changesFeed && event.kind !== 'text_delta')
  next.seqBase = event.seq
  if (snapshotStart) next.snapshotStartPending = ''
  if (event.sessionTitle !== undefined && next.sessionTitle === undefined) next.sessionTitle = event.sessionTitle
  if (event.lastActivityAt !== undefined) next.lastActivityAt = event.lastActivityAt

  if (['text_delta', 'content_block', 'action_required', 'turn_completed', 'turn_failed'].indexOf(event.kind) >= 0) {
    const input = next.messages.findIndex((message: FeedMessage) => message.kind === 'input' && message.requestId === event.requestId &&
      message.status === 'accepted' && message.processingStarted !== true)
    if (input >= 0) {
      const original = next.messages[input] as InputFeedMessage
      const processed: InputFeedMessage = {
        kind: 'input', requestId: original.requestId, source: original.source, text: original.text, status: original.status,
        attachments: original.attachments, processingStarted: true,
        messageAt: original.messageAt,
      }
      next.messages = replaceMessage(next.messages, input, processed)
    }
  }
  if (event.kind === 'session_stopped') next.subagentTasks = cancelTasks(next.subagentTasks)
  else if (event.turnStatus === 'cancelled') next.subagentTasks = cancelTasks(next.subagentTasks, event.requestId)
  if (['turn_completed','turn_failed','session_failed','session_stopped'].indexOf(event.kind) >= 0) {
    next.progress = undefined
    next.progressRequestId = undefined
  }
  switch (event.kind) {
    case 'input_steer_pending': {
      if (event.source === '') break
      next = withoutQueued(next, event.requestId)
      const requests = (next.steeringRequests ?? []).filter((item: QueuedRequest) => item.requestId !== event.requestId)
      requests.push({ requestId: event.requestId, source: event.source, preview: event.text })
      next.steeringRequests = requests.slice(-32)
      break
    }
    case 'input_steered': {
      next.steeringRequests = next.steeringRequests?.filter((item: QueuedRequest) => item.requestId !== event.requestId)
      if (event.source === '') break
      if (!next.messages.some((message: FeedMessage) => message.kind === 'input' && message.requestId === event.requestId)) {
        const input: InputFeedMessage = next.deferredInputs?.find((item: InputFeedMessage) => item.requestId === event.requestId) ??
          { kind: 'input', source: event.source, requestId: event.requestId, text: event.text, status: '' }
        const visible: InputFeedMessage = {
          kind: 'input', requestId: input.requestId, source: input.source, text: input.text, status: input.status,
          attachments: input.attachments, processingStarted: true, messageAt: event.messageAt,
        }
        next.messages.push(visible)
      }
      next.deferredInputs = next.deferredInputs?.filter((item: InputFeedMessage) => item.requestId !== event.requestId)
      next = withoutQueued(next, event.requestId)
      break
    }
    case 'subagent_task': {
      const task = event.subagentTask
      if (task === undefined) break
      const tasks = next.subagentTasks ?? []
      const index = tasks.findIndex((item: SubagentTask) => item.requestId === task.requestId && item.toolUseId === task.toolUseId)
      const previous = tasks[index]
      if (previous !== undefined && previous.status !== 'running' && task.status === 'running') break
      const recent = tasks.filter((_item: SubagentTask, i: number) => i !== index)
      recent.push({ requestId: task.requestId, toolUseId: task.toolUseId, status: task.status,
        summary: task.summary ?? previous?.summary, blocks: previous?.blocks })
      if (recent.length > 16) {
        const terminal = recent.findIndex((item: SubagentTask) => item.status !== 'running')
        recent.splice(terminal < 0 ? 0 : terminal, 1)
      }
      next.subagentTasks = recent
      break
    }
    case 'queue_changed':
      next.queuedRequests = cloneQueuedRequests(event.queue ?? [])
      next.queueDepthHint = next.queuedRequests.length
      next.steeringRequests = next.steeringRequests?.filter((item: QueuedRequest) =>
        !next.queuedRequests.some((queued: QueuedRequest) => queued.requestId === item.requestId))
      break
    case 'turn_progress':
      if (next.messages.some((message: FeedMessage) => message.kind === 'claude' && message.requestId === event.requestId && message.status === 'streaming')) { next.progress = event.progress; next.progressRequestId = event.requestId }
      break
    case 'session_diagnostic':
      break
    case 'permission_mode_changed':
      if (event.permissionMode !== undefined) next.permissionMode = event.permissionMode
      break
    case 'session_started':
      next.sessionId = event.sessionId
      next.sessionStatus = event.sessionStatus
      next.sessionError = null
      break
    case 'session_failed':
      next.steeringRequests = []
      next.messages.forEach((message: FeedMessage) => { if (message.kind === 'claude' && message.status === 'streaming') { message.status = 'failed'; message.error = cloneErrorInfo(event.error) } })
      next.sessionStatus = event.sessionStatus
      next.sessionError = cloneErrorInfo(event.error)
      next.pendingAction = null
      next.queuedRequests = []
      next.queueDepthHint = 0
      break
    case 'session_stopped':
      next.steeringRequests = []
      if (next.turnStatus === 'running' || next.turnStatus === 'waiting') next.turnStatus = 'cancelled'
      next.messages.forEach((message: FeedMessage) => { if (message.kind === 'claude' && message.status === 'streaming') message.status = 'cancelled' })
      next.sessionStatus = event.sessionStatus
      next.pendingAction = null
      next.queuedRequests = []
      next.queueDepthHint = 0
      break
    case 'turn_started': {
      next.steeringRequests = []
      next.turnStatus = 'running'
      next.progress = undefined
      next.progressRequestId = event.requestId
      if (snapshotStart && next.messages.some((message: FeedMessage) => message.kind === 'claude' && message.requestId === event.requestId && message.source === event.source && message.status === 'streaming') && next.messages.some((message: FeedMessage) => message.kind === 'input' && message.requestId === event.requestId && message.source === event.source)) {
        next.messages.forEach((message: FeedMessage) => {
          if (message.kind === 'input' && message.requestId === event.requestId) {
            if (event.images !== undefined) message.attachments = event.images
            if (event.imagesOmitted !== undefined) message.text += `\n[${event.imagesOmitted} 张图片未能同步]`
            message.messageAt = event.messageAt ?? message.messageAt
          }
        })
        next = withoutQueued(next, event.requestId)
        break
      }
      const merged = mergeTurnStarted(next, event)
      if (merged === null) {
        const failed = markPendingUnknown(next)
        failed.connection = ConnectionStage.PROTOCOL_ERROR
        failed.lastError = makeError('protocol_error', 'turn_started is inconsistent with current feed')
        return applyCapabilityFlags(failed)
      }
      next = merged
      break
    }
    case 'text_delta': {
      if (/^\$\{[^{}]+\}$/.test(event.text.trim()) || event.source === '') break
      const index = findLastClaudeIndex(next.messages, event.requestId)
      if (index < 0) break
      const reply = next.messages[index] as ClaudeFeedMessage
      const insertAt = next.progressRequestId === event.requestId ? next.messages.length : turnOutputEnd(next.messages, event.requestId)
      const previous = next.messages[insertAt - 1]
      const merge = previous?.kind === 'claude' && previous.requestId === event.requestId && previous.text !== EARLIER_STEPS_NOTICE &&
        (previous.text === '' || previous.model === event.model)
      const text = merge ? (previous as ClaudeFeedMessage).text + event.text : event.text
      const model = event.model ?? (merge ? (previous as ClaudeFeedMessage).model : undefined)
      const messageAt = (merge ? (previous as ClaudeFeedMessage).messageAt : undefined) ?? event.messageAt
      const chunk = createClaudeMessage(reply.requestId, reply.source, text, reply.status, reply.error, model, messageAt)
      next.messages = next.messages.slice()
      next.messages.splice(merge ? insertAt - 1 : insertAt, merge ? 1 : 0, chunk)
      break
    }
    case 'turn_completed':
    case 'turn_failed': {
      next.steeringRequests = []
      next.turnStatus = event.kind === 'turn_failed' ? 'failed' : event.turnStatus === 'cancelled' ? 'cancelled' : 'completed'
      const updated: Array<FeedMessage> = []
      for (let index = 0; index < next.messages.length; index += 1) {
        const message = next.messages[index]
        if (message.kind === 'claude' && message.requestId === event.requestId) {
          let status: 'streaming' | 'done' | 'failed' | 'cancelled' = 'done'
          if (event.kind === 'turn_failed') {
            status = 'failed'
          } else if (event.turnStatus === 'cancelled') {
            status = 'cancelled'
          }
          updated.push(createClaudeMessage(message.requestId, message.source, message.text, status, event.error, message.model, message.messageAt))
        } else {
          updated.push(cloneFeedMessage(message))
        }
      }
      next.messages = updated
      next.pendingAction = null
      break
    }
    case 'content_block':
      if (event.block !== undefined) {
        const block = event.block
        const dupe = next.messages.findIndex((message: FeedMessage) => matchesToolBlock(message, event.requestId, block))
        const entry = createBlockMessage(event.requestId, block)
        if (dupe < 0) {
          const position = next.progressRequestId === event.requestId ? next.messages.length : turnOutputEnd(next.messages, event.requestId)
          next.messages.splice(position, 0, entry)
        }
        else {
          const old = next.messages[dupe] as BlockFeedMessage
          entry.block.id = old.block.id
          next.messages[dupe] = entry
        }
      }
      break
    case 'action_required':
      next.turnStatus = 'waiting'
      next.pendingAction = event.pendingAction !== undefined ? clonePendingAction(event.pendingAction) : null
      break
    case 'action_resolved':
      next.turnStatus = 'running'
      next.pendingAction = null
      if (event.answers !== undefined && event.answers.length > 0) {
        next.messages.push(createAnswerMessage(event.requestId, event.answers, event.messageAt))
      }
      break
  }

  return applyCapabilityFlags(next)
}

export function startConnect(pairing: PairingPayload): SessionAction {
  return { type: 'startConnect', pairing }
}

export function socketOpened(): SessionAction {
  return { type: 'socketOpened' }
}

export function helloAck(): SessionAction {
  return { type: 'helloAck' }
}

export function subscribedReceived(): SessionAction {
  return { type: 'subscribedReceived' }
}

export function snapshotReceived(snapshot: SessionSnapshot): SessionAction {
  return { type: 'snapshotReceived', snapshot }
}

export function eventReceived(event: DomainEvent): SessionAction {
  return { type: 'eventReceived', event }
}

export function commandStarted(
  commandId: string,
  kind: CommandKind,
  text: string,
  targetId: string,
): SessionAction {
  return { type: 'commandStarted', commandId, kind, text, targetId }
}

export function commandAccepted(commandId: string, requestId: string, attachments?: Array<Attachment>): SessionAction {
  return { type: 'commandAccepted', commandId, requestId, attachments }
}

export function commandRejected(commandId: string, code: string, message: string): SessionAction {
  return { type: 'commandRejected', commandId, code, message }
}

export function commandUnknown(commandId: string): SessionAction {
  return { type: 'commandUnknown', commandId }
}

export function unsupportedReceived(code: UnsupportedCode, seq: number): SessionAction {
  return { type: 'unsupportedReceived', code, seq }
}

export function socketClosed(error: ErrorInfo | null = null): SessionAction {
  return { type: 'socketClosed', error }
}

export function pairingInvalid(error: ErrorInfo | null = null): SessionAction {
  return { type: 'pairingInvalid', error }
}

export function protocolError(error: ErrorInfo | null = null): SessionAction {
  return { type: 'protocolError', error }
}

export function localError(error: ErrorInfo): SessionAction {
  return { type: 'localError', error }
}

export function reduceHarmonySessionState(
  state: HarmonySessionState,
  action: SessionAction,
): HarmonySessionState {
  switch (action.type) {
    case 'startConnect': {
      const next = createResetState(action.pairing)
      if (state.sessionId === action.pairing.sessionId || state.pairing?.sessionId === action.pairing.sessionId) {
        next.sessionId = action.pairing.sessionId
        next.messages = cloneMessages(state.messages)
        next.cachedListStatus = sessionListStatus(state)
        next.projectCwd = state.projectCwd
        next.sessionTitle = state.sessionTitle
        next.createdAt = state.createdAt
        next.lastActivityAt = state.lastActivityAt
      }
      return next
    }
    case 'socketOpened': {
      const next = cloneState(state)
      next.connection = ConnectionStage.AUTHENTICATING
      next.lastError = null
      return applyCapabilityFlags(next)
    }
    case 'helloAck': {
      const next = cloneState(state)
      next.connection = ConnectionStage.SUBSCRIBING
      next.lastError = null
      return applyCapabilityFlags(next)
    }
    case 'subscribedReceived': {
      const next = cloneState(state)
      next.connection = ConnectionStage.SUBSCRIBED
      next.lastError = null
      return applyCapabilityFlags(next)
    }
    case 'snapshotReceived':
      return applySnapshot(state, action.snapshot)
    case 'eventReceived':
      return applyEvent(state, action.event)
    case 'commandStarted': {
      const next = cloneState(state)
      next.pendingCommand = {
        commandId: action.commandId,
        kind: action.kind,
        text: action.text,
        targetId: action.targetId,
      }
      next.lastError = null
      return applyCapabilityFlags(next)
    }
    case 'commandAccepted': {
      const pending = state.pendingCommand
      if (pending === null || pending.commandId !== action.commandId) {
        return applyCapabilityFlags(cloneState(state))
      }
      let next = cloneState(state)
      next.pendingCommand = null
      if ((pending.kind === 'send_text' || pending.kind === 'send_attachments')) {
        const existing = next.messages.find((message: FeedMessage) => message.kind === 'input' && message.requestId === action.requestId)
        const input = existing !== undefined && existing.kind === 'input' ? existing : createAcceptedInputMessage(action.requestId, pending.text)
        input.status = 'accepted'
        if (pending.kind === 'send_attachments') {
          input.text = pending.text
          input.attachments = action.attachments?.slice()
        }
        if (existing === undefined) {
          if (next.turnStatus === 'running' || next.turnStatus === 'waiting') {
            next.deferredInputs = (next.deferredInputs ?? []).slice(-255).concat([input])
          } else next.messages.push(input)
        }
      } else if (pending.kind === 'resolve_action') {
        next.pendingAction = null
      } else if (pending.kind === 'cancel_queued') {
        next.deferredInputs = next.deferredInputs?.filter((input: InputFeedMessage) => input.requestId !== pending.targetId)
        if (!next.canSteerQueue) next = withoutQueued(next, pending.targetId)
      }
      return applyCapabilityFlags(next)
    }
    case 'commandRejected': {
      const pending = state.pendingCommand
      if (pending === null || pending.commandId !== action.commandId) {
        return applyCapabilityFlags(cloneState(state))
      }
      let next = cloneState(state)
      next.pendingCommand = null
      next.lastError = makeError(action.code, createRejectedMessage(action.code, action.message))
      if (action.code === REJECTION_ACTION_NOT_PENDING || action.code === REJECTION_ACTION_TIMEOUT) {
        next.pendingAction = null
      } else if (action.code === REJECTION_REQUEST_NOT_QUEUED && !next.canSteerQueue) {
        next = withoutQueued(next, pending.targetId)
      }
      return applyCapabilityFlags(next)
    }
    case 'commandUnknown': {
      const pending = state.pendingCommand
      if (pending === null || pending.commandId !== action.commandId) {
        return applyCapabilityFlags(cloneState(state))
      }
      return applyCapabilityFlags(markPendingUnknown(state))
    }
    case 'unsupportedReceived': {
      if (action.seq !== state.seqBase + 1) {
        const failed = markPendingUnknown(state)
        failed.connection = ConnectionStage.PROTOCOL_ERROR
        failed.lastError = makeError('protocol_error', 'unsupported sequence is inconsistent')
        return applyCapabilityFlags(failed)
      }
      const next = cloneState(state)
      next.seqBase = action.seq
      next.lastNotice = createNotice(action.code)
      return applyCapabilityFlags(next)
    }
    case 'socketClosed': {
      const next = cloneState(state)
      next.connection = ConnectionStage.DISCONNECTED
      next.lastError = cloneErrorInfo(action.error)
      return applyCapabilityFlags(next)
    }
    case 'pairingInvalid': {
      const next = cloneState(state)
      next.connection = ConnectionStage.PAIRING_INVALID
      next.lastError = action.error !== null
        ? cloneErrorInfo(action.error)
        : makeError('unauthorized', 'pairing is no longer valid')
      return applyCapabilityFlags(next)
    }
    case 'protocolError': {
      const next = cloneState(state)
      next.connection = ConnectionStage.PROTOCOL_ERROR
      next.lastError = action.error !== null
        ? cloneErrorInfo(action.error)
        : makeError('protocol_error', 'protocol state is not trustworthy')
      return applyCapabilityFlags(next)
    }
    case 'localError': {
      const next = cloneState(state)
      next.lastError = cloneErrorInfo(action.error)
      return applyCapabilityFlags(next)
    }
  }
}
