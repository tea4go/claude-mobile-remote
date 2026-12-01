export const PROTOCOL_VERSION = 2
export const TOOL_DETAIL_PROTOCOL_VERSION = 13
export const MESSAGE_TIME_PROTOCOL_VERSION = 15
export const STEER_PENDING_PROTOCOL_VERSION = 16
export const PREFERRED_PROTOCOL_VERSION = STEER_PENDING_PROTOCOL_VERSION
export const PAIRING_PAYLOAD_VERSION = 1
export const ASK_USER_QUESTION_TOOL_NAME = 'AskUserQuestion'
export const MAX_TEXT_BYTES = 1024 * 1024

export const SESSION_STATUS_VALUES: string[] = ['starting', 'ready', 'stopped', 'failed']
export const TURN_STATUS_VALUES: string[] = [
  'idle',
  'running',
  'waiting',
  'completed',
  'cancelled',
  'failed',
]
export const INPUT_SOURCE_VALUES: string[] = ['terminal', 'mobile']
export const PERMISSION_MODE_VALUES: string[] = ['default', 'acceptEdits', 'plan', 'bypassPermissions']
export type PermissionMode = 'default' | 'acceptEdits' | 'plan' | 'bypassPermissions'
export const EVENT_KIND_VALUES: string[] = [
  'queue_changed', 'subagent_task',
  'turn_progress', 'session_diagnostic',
  'session_started',
  'turn_started',
  'input_steered',
  'input_steer_pending',
  'text_delta',
  'turn_completed',
  'turn_failed',
  'session_failed',
  'session_stopped',
  'content_block',
  'action_required',
  'action_resolved',
  'permission_mode_changed',
]
export const BLOCK_KIND_VALUES: string[] = ['thinking', 'tool_use', 'tool_result']
export const TOOL_CLASS_VALUES: string[] = ['builtin', 'mcp']
export const ACTION_KIND_VALUES: string[] = ['tool_approval', 'ask_user_question']
export const QUESTION_INPUT_TYPE_VALUES: string[] = ['choice', 'text']
export const MESSAGE_TYPE_VALUES: string[] = [
  'ping', 'pong', 'image_get', 'image_result', 'tool_detail_get', 'tool_detail_result',
  'hello',
  'hello_ack',
  'subscribe',
  'subscribed',
  'unsubscribe',
  'unsubscribed',
  'snapshot',
  'event',
  'unsupported',
  'command',
  'command_result',
  'create_session',
  'create_session_result',
  'stop_session',
  'stop_session_result',
  'error',
]
export const SERVER_MESSAGE_TYPE_VALUES: string[] = [
  'image_result', 'tool_detail_result',
  'pong',
  'hello_ack',
  'subscribed',
  'unsubscribed',
  'snapshot',
  'event',
  'unsupported',
  'command_result',
  'create_session_result',
  'stop_session_result',
  'error',
]
export const UNSUPPORTED_CODE_VALUES: string[] = [
  'unknown_block',
  'unknown_subtype',
  'concurrent_action',
  'text_input_disabled',
]

export type SessionStatus = 'starting' | 'ready' | 'stopped' | 'failed'
export type TurnStatus = 'idle' | 'running' | 'waiting' | 'completed' | 'cancelled' | 'failed'
export type InputSource = 'terminal' | 'mobile'
export type EventKind =
  | 'queue_changed' | 'subagent_task'
  | 'turn_progress' | 'session_diagnostic'
  | 'session_started'
  | 'turn_started'
  | 'input_steered'
  | 'input_steer_pending'
  | 'text_delta'
  | 'turn_completed'
  | 'turn_failed'
  | 'session_failed'
  | 'session_stopped'
  | 'content_block'
  | 'action_required'
  | 'action_resolved'
  | 'permission_mode_changed'
export type BlockKind = 'thinking' | 'tool_use' | 'tool_result'
export type ToolClass = 'builtin' | 'mcp'
export type PendingActionKind = 'tool_approval' | 'ask_user_question'
export type QuestionInputType = 'choice' | 'text'
export type MessageType =
  | 'ping' | 'pong' | 'image_get' | 'image_result' | 'tool_detail_get' | 'tool_detail_result'
  | 'hello'
  | 'hello_ack'
  | 'subscribe'
  | 'subscribed'
  | 'unsubscribe'
  | 'unsubscribed'
  | 'snapshot'
  | 'event'
  | 'unsupported'
  | 'command'
  | 'command_result'
  | 'create_session'
  | 'create_session_result'
  | 'stop_session'
  | 'stop_session_result'
  | 'error'
export type ServerMessageType =
  | 'image_result' | 'tool_detail_result'
  | 'pong'
  | 'hello_ack'
  | 'subscribed'
  | 'unsubscribed'
  | 'snapshot'
  | 'event'
  | 'unsupported'
  | 'command_result'
  | 'create_session_result'
  | 'stop_session_result'
  | 'error'
export type UnsupportedCode =
  | 'unknown_block'
  | 'unknown_subtype'
  | 'concurrent_action'
  | 'text_input_disabled'
export type ActionDecision = 'allow_once' | 'allow_session' | 'deny'
export type CommandKind = 'send_attachments' | 'send_text' | 'resolve_action' | 'cancel_turn' | 'cancel_queued' | 'steer_queued' | 'set_permission_mode'

export interface PairingPayload {
  version: number
  wsUrl: string
  sessionId: string
  pairToken: string
  expiresAt: string
  capabilities?: string[]
  pcId?: string
  pcName?: string
}

export interface ErrorInfo {
  code: string
  message: string
}

export interface QuestionOption {
  label: string
  description: string
}

export interface Question {
  questionId: string
  header: string
  question: string
  inputType: QuestionInputType
  multiSelect: boolean
  options: QuestionOption[]
}

export interface QuestionAnswer {
  questionId: string
  values: string[]
}

export interface ToolApprovalPendingAction {
  actionId: string
  requestId: string
  kind: 'tool_approval'
  toolName: string
  preview: string
  allowSessionAvailable: boolean
}

export interface AskUserQuestionPendingAction {
  actionId: string
  requestId: string
  kind: 'ask_user_question'
  toolName: 'AskUserQuestion'
  allowSessionAvailable: boolean
  questions: Question[]
}

export type PendingAction = ToolApprovalPendingAction | AskUserQuestionPendingAction

export interface ResolvedAnswer {
  questionId: string
  header: string
  question: string
  values: string[]
}

export interface QueuedRequest {
  requestId: string
  source: InputSource
  preview: string
}

export interface UnsupportedPayload {
  code: UnsupportedCode
}

export interface ThinkingContentBlock {
  id: string
  kind: 'thinking'
  thinking: string
}

export interface ToolUseContentBlock {
  id: string
  kind: 'tool_use'
  parentToolUseId?: string
  detailAvailable?: boolean
  titleSummary?: string
  toolUseId: string
  toolClass: ToolClass
  toolName: string
  preview?: string
  mcpServer: string
}

export interface ToolResultContentBlock {
  id: string
  kind: 'tool_result'
  parentToolUseId?: string
  detailAvailable?: boolean
  output?: string
  truncated?: boolean
  toolUseId: string
  isError: boolean
}

export type ContentBlock = ThinkingContentBlock | ToolUseContentBlock | ToolResultContentBlock

export type ProgressPhase = 'waiting' | 'working' | 'thinking' | 'writing' | 'tool' | 'subtask' | 'compacting' | 'requesting' | 'retrying' | 'waiting_followup' | 'tool_result' | 'subtask_result'
export type DiagnosticCode = 'api_retry' | 'query_failed' | 'receive_failed' | 'response_incomplete' | 'assistant_error' | 'result_error' | 'turn_failed' | 'tool_failed'
export interface TurnProgress {
 phase: 'waiting' | 'working' | 'thinking' | 'writing' | 'tool' | 'subtask' | 'compacting' | 'requesting' | 'retrying' | 'waiting_followup' | 'tool_result' | 'subtask_result'
 toolName?: string
 startedAt: number; updatedAt: number; outputTokens: number; tokensKnown: boolean; tokensEstimated: boolean
}
export interface SessionDiagnostic {
 code: 'api_retry' | 'query_failed' | 'receive_failed' | 'response_incomplete' | 'assistant_error' | 'result_error' | 'turn_failed' | 'tool_failed'
 httpStatus?: number; attempt?: number; maxAttempts?: number; retryDelayMs?: number
}
export interface TurnDisplayItem { text?: string; model?: string; block?: ContentBlock; messageAt?: string }
export interface TurnDisplay { items: Array<TurnDisplayItem>; truncated: boolean }
export interface TurnSnapshot {
  display?: TurnDisplay
  inputText?: string
  inputAt?: string
  replyAt?: string
  progress?: TurnProgress
  status: TurnStatus
  requestId: string
  source: InputSource | ''
  message: string
  error: ErrorInfo | null
  pendingAction: PendingAction | null
}

export interface SessionSnapshot {
  subagentTasks?: SubagentTask[]
  canSteerQueue?: boolean
  permissionMode?: PermissionMode
  sessionId: string
  sessionStatus: SessionStatus
  sessionError: ErrorInfo | null
  seq: number
  turn: TurnSnapshot
  queueDepth: number
  queuedRequests: QueuedRequest[]
  steeringRequests?: QueuedRequest[]
  projectCwd?: string
  sessionTitle?: string
  createdAt?: string
  lastActivityAt?: string
}

export interface DomainEvent {
  messageAt?: string
  model?: string
  subagentTask?: SubagentTask
  images?: Array<Attachment>
  imagesOmitted?: number
  queue?: Array<QueuedRequest>
  progress?: TurnProgress
  diagnostic?: SessionDiagnostic
  permissionMode?: PermissionMode
  seq: number
  kind: EventKind
  sessionId: string
  requestId: string
  source: InputSource | ''
  text: string
  sessionStatus: SessionStatus | ''
  turnStatus: TurnStatus | ''
  error: ErrorInfo | null
  block?: ContentBlock
  pendingAction?: PendingAction
  answers?: ResolvedAnswer[]
  sessionTitle?: string
  lastActivityAt?: string
}

export interface EmptyPayload {}

export interface HelloPayload {
  pairToken: string
}

export interface SnapshotPayload {
  connectionStatus: string
  snapshot: SessionSnapshot
}

export interface EventPayload {
  event: DomainEvent
}

export interface CommandResultPayload {
  imageRefs?: Array<string>
  accepted: boolean
  code: string
  message: string
}

export interface ManagementResultPayload {
  accepted: boolean
  code: string
  message: string
  pairing?: PairingPayload
}

export interface ErrorPayload {
  code: string
  message: string
  expectedVersion?: number
}

export interface BaseServerMessage {
  version: number
  type: ServerMessageType
  sessionId: string
  commandId: string
  requestId: string
  seq: number
}

export interface HelloAckServerMessage extends BaseServerMessage {
  type: 'hello_ack' | 'pong'
  payload: EmptyPayload
}

export interface SubscribedServerMessage extends BaseServerMessage {
  type: 'subscribed'
  payload: EmptyPayload
}

export interface UnsubscribedServerMessage extends BaseServerMessage {
  type: 'unsubscribed'
  payload: EmptyPayload
}

export interface SnapshotServerMessage extends BaseServerMessage {
  type: 'snapshot'
  payload: SnapshotPayload
}

export interface EventServerMessage extends BaseServerMessage {
  type: 'event'
  payload: EventPayload
}

export interface UnsupportedServerMessage extends BaseServerMessage {
  type: 'unsupported'
  payload: UnsupportedPayload
}

export interface CommandResultServerMessage extends BaseServerMessage {
  type: 'command_result'
  payload: CommandResultPayload
}

export interface CreateSessionResultServerMessage extends BaseServerMessage {
  type: 'create_session_result'
  payload: ManagementResultPayload
}

export interface StopSessionResultServerMessage extends BaseServerMessage {
  type: 'stop_session_result'
  payload: ManagementResultPayload
}

export interface ErrorServerMessage extends BaseServerMessage {
  type: 'error'
  payload: ErrorPayload
}

export interface ImageResultPayload { ref: string; image?: Attachment }
export interface ImageResultServerMessage extends BaseServerMessage { type: 'image_result'; payload: ImageResultPayload }
export type SubagentStatus = 'running' | 'completed' | 'failed' | 'cancelled'

export interface SubagentTask {
  requestId: string
  toolUseId: string
  status: SubagentStatus
  summary?: string
  blocks?: ContentBlock[]
}

export interface ToolDetail {
  input?: string
  output?: string
  inputTruncated?: boolean
  outputTruncated?: boolean
}

export interface ToolDetailGetPayload { toolUseId: string }
export interface ToolDetailResultPayload { toolUseId: string; detail?: ToolDetail }
export interface ToolDetailResultServerMessage extends BaseServerMessage {
  type: 'tool_detail_result'
  payload: ToolDetailResultPayload
}

export type ServerMessage =
  | ToolDetailResultServerMessage
  | ImageResultServerMessage
  | HelloAckServerMessage
  | SubscribedServerMessage
  | UnsubscribedServerMessage
  | SnapshotServerMessage
  | EventServerMessage
  | UnsupportedServerMessage
  | CommandResultServerMessage
  | CreateSessionResultServerMessage
  | StopSessionResultServerMessage
  | ErrorServerMessage

export interface Attachment {
  ref?: string
  name: string
  mediaType: string
  data: string
}
