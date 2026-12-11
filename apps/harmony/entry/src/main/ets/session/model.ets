import type {
  TurnProgress, SubagentTask,
  SubagentStatus,
  TurnStatus,
  Attachment,
  CommandKind,
  ContentBlock,
  ErrorInfo,
  InputSource,
  PairingPayload,
  PendingAction,
  PermissionMode,
  QueuedRequest,
  ResolvedAnswer,
  SessionStatus,
  UnsupportedCode,
} from '../protocol/types'

export enum ConnectionStage {
  CONNECTING = 'CONNECTING',
  AUTHENTICATING = 'AUTHENTICATING',
  SUBSCRIBING = 'SUBSCRIBING',
  SUBSCRIBED = 'SUBSCRIBED',
  READY = 'READY',
  DISCONNECTED = 'DISCONNECTED',
  PAIRING_INVALID = 'PAIRING_INVALID',
  PROTOCOL_ERROR = 'PROTOCOL_ERROR',
}

export type ClaudeMessageStatus = 'streaming' | 'done' | 'failed' | 'cancelled'
export type InputMessageStatus = 'accepted' | 'unknown' | ''

export interface ClaudeFeedMessage {
  messageAt?: string
  kind: 'claude'
  model?: string
  provider?: string
  requestId: string
  source: InputSource
  status: ClaudeMessageStatus
  text: string
  error: ErrorInfo | null
}

export interface InputFeedMessage {
  messageAt?: string
  kind: 'input'
  processingStarted?: boolean
  attachments?: Array<Attachment>
  source: InputSource
  requestId: string
  text: string
  status: InputMessageStatus
}

export interface BlockFeedMessage {
  kind: 'block'
  requestId: string
  block: ContentBlock
  cachedAgentStatus?: SubagentStatus
}

export interface AnswerFeedMessage {
  messageAt?: string
  kind: 'answer'
  requestId: string
  answers: Array<ResolvedAnswer>
}

export interface CompactFeedMessage { kind: 'compact'; requestId: string }

export type FeedMessage =
  | CompactFeedMessage
  | ClaudeFeedMessage
  | InputFeedMessage
  | BlockFeedMessage
  | AnswerFeedMessage

export interface PendingCommand {
  commandId: string
  kind: CommandKind
  text: string
  targetId: string
}

export interface NoticeInfo {
  code: UnsupportedCode
  message: string
}

export interface HarmonySessionState {
  subagentTasks?: SubagentTask[]
  progress?: TurnProgress
  progressRequestId?: string
  permissionMode: PermissionMode
  pairing: PairingPayload | null
  connection: ConnectionStage
  sessionId: string
  projectCwd?: string
  sessionTitle?: string
  createdAt?: string
  lastActivityAt?: string
  sessionStatus: SessionStatus | ''
  turnStatus: TurnStatus | null
  cachedListStatus?: SessionListStatus
  sessionError: ErrorInfo | null
  seqBase: number
  snapshotStartPending?: string
  canSteerQueue?: boolean
  queueDepthHint: number
  queuedRequests: Array<QueuedRequest>
  steeringRequests?: Array<QueuedRequest>
  pendingAction: PendingAction | null
  pendingCommand: PendingCommand | null
  deferredInputs?: Array<InputFeedMessage>
  messages: Array<FeedMessage>
  lastError: ErrorInfo | null
  lastNotice: NoticeInfo | null
  canSend: boolean
  canResolveAction: boolean
}

export function createInitialHarmonySessionState(): HarmonySessionState {
  return {
    permissionMode: 'default',
    pairing: null,
    connection: ConnectionStage.DISCONNECTED,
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
}

export function sessionCancelTarget(state: HarmonySessionState): string {
  if (state.pendingAction !== null) return state.pendingAction.requestId
  if ((state.turnStatus === 'running' || state.turnStatus === 'waiting') && state.progressRequestId) return state.progressRequestId
  for (let index = state.messages.length - 1; index >= 0; index--) {
    const message = state.messages[index]
    if (message.kind === 'claude' && message.status === 'streaming') return message.requestId
  }
  return ''
}

export type SessionListStatus = 'complete' | 'needCheck' | 'processing' | 'interrupted'

export function validSessionListStatus(value: SessionListStatus | undefined): boolean {
  return value === 'complete' || value === 'needCheck' || value === 'processing' || value === 'interrupted'
}

export function sessionListStatus(state: HarmonySessionState): SessionListStatus | undefined {
  const turn = state.turnStatus
  const hasConversation = state.cachedListStatus !== undefined || state.messages.some((message: FeedMessage) =>
    message.kind !== 'input' || (message.processingStarted === true && message.status !== 'unknown'))
  if (turn === null) return state.cachedListStatus ?? (hasConversation ? 'complete' : undefined)
  if (turn === 'idle' && !hasConversation) return undefined
  if (state.sessionStatus === 'failed' || turn === 'failed' || turn === 'cancelled') return 'interrupted'
  if (state.pendingAction !== null || turn === 'waiting') return 'needCheck'
  return turn === 'running' ? 'processing' : 'complete'
}

export function sessionTurnStatusLabel(state: HarmonySessionState): string {
  switch (sessionListStatus(state)) {
    case 'complete': return '已完成'
    case 'needCheck': return '等待处理'
    case 'processing': return '进行中'
    case 'interrupted': return '已中断'
    default: return ''
  }
}

export function hasRunningSubagents(state: HarmonySessionState): boolean {
  return state.connection === ConnectionStage.READY && state.sessionStatus !== 'stopped' && state.sessionStatus !== 'failed' &&
    state.subagentTasks?.some((task: SubagentTask) => task.status === 'running') === true
}
