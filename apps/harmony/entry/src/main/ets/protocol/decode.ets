import {
  type TurnDisplayItem, type TurnDisplay,
  type ProgressPhase, type DiagnosticCode, type TurnProgress, type SessionDiagnostic,
  type Attachment, type ImageResultPayload, type SubagentTask, type SubagentStatus, type ToolDetail, type ToolDetailResultPayload,
  TOOL_DETAIL_PROTOCOL_VERSION,
  ACTION_KIND_VALUES,
  ASK_USER_QUESTION_TOOL_NAME,
  BLOCK_KIND_VALUES,
  EVENT_KIND_VALUES,
  INPUT_SOURCE_VALUES,
  PERMISSION_MODE_VALUES,
  type PermissionMode,
  MAX_TEXT_BYTES,
  PROTOCOL_VERSION,
  PREFERRED_PROTOCOL_VERSION,
  MESSAGE_TIME_PROTOCOL_VERSION,
  STEER_PENDING_PROTOCOL_VERSION,
  QUESTION_INPUT_TYPE_VALUES,
  SERVER_MESSAGE_TYPE_VALUES,
  SESSION_STATUS_VALUES,
  TOOL_CLASS_VALUES,
  TURN_STATUS_VALUES,
  UNSUPPORTED_CODE_VALUES,
  type AskUserQuestionPendingAction,
  type BlockKind,
  type CommandResultPayload,
  type ManagementResultPayload,
  type ContentBlock,
  type DomainEvent,
  type EmptyPayload,
  type ErrorInfo,
  type ErrorPayload,
  type EventKind,
  type EventPayload,
  type InputSource,
  type PendingAction,
  type PendingActionKind,
  type Question,
  type QuestionInputType,
  type QuestionOption,
  type QueuedRequest,
  type ResolvedAnswer,
  type ServerMessage,
  type ServerMessageType,
  type SessionSnapshot,
  type SessionStatus,
  type SnapshotPayload,
  type ThinkingContentBlock,
  type ToolApprovalPendingAction,
  type ToolClass,
  type ToolResultContentBlock,
  type ToolUseContentBlock,
  type TurnSnapshot,
  type TurnStatus,
  type UnsupportedCode,
  type UnsupportedPayload,
} from './types'
import { decodePairingPayload } from './pairing'
import { validateAttachments } from '../session/attachments'

interface EnvelopeCandidate {
  version?: number
  type?: string
  sessionId?: string
  commandId?: string
  requestId?: string
  seq?: number
  payload?: Object | null
}

interface SnapshotPayloadCandidate {
  connectionStatus?: string
  snapshot?: Object | null
}

interface SessionSnapshotCandidate {
  subagentTasks?: Array<Object>
  canSteerQueue?: boolean
  permissionMode?: string
  sessionId?: string
  sessionStatus?: string
  sessionError?: Object | null
  seq?: number
  turn?: Object | null
  queueDepth?: number
  queuedRequests?: Array<Object> | null
  steeringRequests?: Array<Object>
  projectCwd?: string
  sessionTitle?: string
  createdAt?: string
  lastActivityAt?: string
}

interface TurnDisplayCandidate { items?: Array<Object>; truncated?: boolean }
interface TurnDisplayItemCandidate { text?: string; model?: string; block?: Object | null; messageAt?: string }
interface TurnSnapshotCandidate {
  display?: Object | null
  inputText?: string
  inputAt?: string
  replyAt?: string
  progress?: Object | null
  status?: string
  requestId?: string
  source?: string
  message?: string
  error?: Object | null
  pendingAction?: Object | null
}

interface ErrorInfoCandidate {
  code?: string
  message?: string
}

interface EventPayloadCandidate {
  event?: Object | null
}

interface ImageCandidate { name?: string; mediaType?: string; data?: string }

interface EventCandidate {
  messageAt?: string
  model?: string
  subagentTask?: Object
  images?: Array<Object>
  imagesOmitted?: number
  queue?: Array<Object>
  progress?: Object | null
  diagnostic?: Object | null
  permissionMode?: string
  seq?: number
  kind?: string
  sessionId?: string
  requestId?: string
  source?: string
  text?: string
  sessionStatus?: string
  turnStatus?: string
  error?: Object | null
  block?: Object | null
  pendingAction?: Object | null
  answers?: Array<Object> | null
  sessionTitle?: string
  lastActivityAt?: string
}

interface ThinkingBlockCandidate {
  id?: string
  kind?: string
  thinking?: string
}

interface ToolUseBlockCandidate {
  titleSummary?: string
  parentToolUseId?: string
  detailAvailable?: boolean
  id?: string
  kind?: string
  toolUseId?: string
  toolClass?: string
  toolName?: string
  preview?: string
  mcpServer?: string
}

interface ToolResultBlockCandidate {
  parentToolUseId?: string
  detailAvailable?: boolean
  id?: string
  kind?: string
  toolUseId?: string
  isError?: boolean
  output?: string
  truncated?: boolean
}

interface ToolApprovalCandidate {
  actionId?: string
  requestId?: string
  kind?: string
  toolName?: string
  preview?: string
  allowSessionAvailable?: boolean
}

interface AskUserQuestionCandidate {
  actionId?: string
  requestId?: string
  kind?: string
  toolName?: string
  allowSessionAvailable?: boolean
  questions?: Array<Object> | null
}

interface QuestionCandidate {
  questionId?: string
  header?: string
  question?: string
  inputType?: string
  multiSelect?: boolean
  options?: Array<Object> | null
}

interface QuestionOptionCandidate {
  label?: string
  description?: string
}

interface QueuedRequestCandidate {
  requestId?: string
  source?: string
  preview?: string
}

interface ResolvedAnswerCandidate {
  questionId?: string
  header?: string
  question?: string
  values?: Array<string> | null
}

interface ImageResultCandidate { ref?: string; image?: Object | null }
interface CommandResultPayloadCandidate {
  imageRefs?: Array<string>
  accepted?: boolean
  code?: string
  message?: string
}

interface ManagementResultPayloadCandidate {
  accepted?: boolean
  code?: string
  message?: string
  pairing?: Object | null
}

interface ErrorPayloadCandidate {
  code?: string
  message?: string
  expectedVersion?: number
}

interface UnsupportedPayloadCandidate {
  code?: string
}

const ENVELOPE_KEYS: Array<string> = ['version', 'type', 'sessionId', 'commandId', 'requestId', 'seq', 'payload']
const SNAPSHOT_PAYLOAD_KEYS: Array<string> = ['connectionStatus', 'snapshot']
const SESSION_SNAPSHOT_KEYS: Array<string> = [
  'subagentTasks',
  'canSteerQueue',
  'permissionMode',
  'sessionId',
  'sessionStatus',
  'sessionError',
  'seq',
  'turn',
  'queueDepth',
  'queuedRequests',
  'steeringRequests',
  'projectCwd', 'sessionTitle', 'createdAt', 'lastActivityAt',
]
const TURN_SNAPSHOT_KEYS: Array<string> = ['inputText', 'inputAt', 'replyAt', 'progress', 'status', 'requestId', 'source', 'message', 'error', 'pendingAction', 'display']
const ERROR_INFO_KEYS: Array<string> = ['code', 'message']
const EVENT_PAYLOAD_KEYS: Array<string> = ['event']
const EVENT_KEYS: Array<string> = [
  'messageAt',
  'model', 'subagentTask',
  'images', 'imagesOmitted', 'queue',
  'progress', 'diagnostic',
  'permissionMode',
  'seq',
  'kind',
  'sessionId',
  'requestId',
  'source',
  'text',
  'sessionStatus',
  'turnStatus',
  'error',
  'block',
  'pendingAction',
  'answers',
  'sessionTitle', 'lastActivityAt',
]
const THINKING_BLOCK_KEYS: Array<string> = ['id', 'kind', 'thinking']
const TOOL_USE_BLOCK_KEYS: Array<string> = [
  'id',
  'kind',
  'toolUseId',
  'toolClass',
  'toolName',
  'preview',
  'mcpServer', 'titleSummary', 'parentToolUseId', 'detailAvailable',
]
const TOOL_RESULT_BLOCK_KEYS: Array<string> = ['id', 'kind', 'toolUseId', 'isError', 'output', 'truncated', 'parentToolUseId', 'detailAvailable']
const TOOL_APPROVAL_KEYS: Array<string> = [
  'actionId',
  'requestId',
  'kind',
  'toolName',
  'preview',
  'allowSessionAvailable',
]
const ASK_USER_QUESTION_KEYS: Array<string> = [
  'actionId',
  'requestId',
  'kind',
  'toolName',
  'allowSessionAvailable',
  'questions',
]
const QUESTION_KEYS: Array<string> = [
  'questionId',
  'header',
  'question',
  'inputType',
  'multiSelect',
  'options',
]
const QUESTION_OPTION_KEYS: Array<string> = ['label', 'description']
const QUEUED_REQUEST_KEYS: Array<string> = ['requestId', 'source', 'preview']
const RESOLVED_ANSWER_KEYS: Array<string> = ['questionId', 'header', 'question', 'values']
const COMMAND_RESULT_KEYS: Array<string> = ['accepted', 'code', 'message', 'imageRefs']
const MANAGEMENT_RESULT_KEYS: Array<string> = ['accepted', 'code', 'message', 'pairing']
const ERROR_PAYLOAD_KEYS: Array<string> = ['code', 'message', 'expectedVersion']
const UNSUPPORTED_KEYS: Array<string> = ['code']

function fail(reason: string): never {
  throw new Error(`protocol decode error: ${reason}`)
}

function isPlainObject(value: Object | null): boolean {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isObjectArray(value: Object | null): boolean {
  return Array.isArray(value)
}

function hasAllowedKeys(value: Object, allowedKeys: Array<string>): boolean {
  const keys = Object.keys(value)
  for (let index = 0; index < keys.length; index += 1) {
    if (allowedKeys.indexOf(keys[index]) < 0) {
      return false
    }
  }
  return true
}

function requirePlainObject(value: Object | null, label: string): Object {
  if (!isPlainObject(value)) {
    fail(`${label} must be an object`)
  }
  return value as Object
}

function requireObjectArray(value: Object | null, label: string): Array<Object> {
  if (!isObjectArray(value)) {
    fail(`${label} must be an array`)
  }
  return value as Array<Object>
}

function requireAllowedObject(value: Object | null, label: string, allowedKeys: Array<string>): Object {
  const objectValue = requirePlainObject(value, label)
  if (!hasAllowedKeys(objectValue, allowedKeys)) {
    fail(`${label} has unexpected field`)
  }
  return objectValue
}

function readString(value: string | undefined, field: string): string {
  if (value === undefined) {
    fail(`field ${field} must be a string`)
  }
  return value
}

function readNonEmptyString(value: string | undefined, field: string): string {
  const result = readString(value, field)
  if (result.length === 0) {
    fail(`field ${field} must not be empty`)
  }
  return result
}

function readOptionalString(value: string | undefined, field: string): string {
  if (value === undefined) {
    return ''
  }
  return readString(value, field)
}

function readBoolean(value: boolean | undefined, field: string): boolean {
  if (value === undefined) {
    fail(`field ${field} must be a boolean`)
  }
  return value
}

function readNonNegativeInteger(value: number | undefined, field: string): number {
  if (value === undefined || !Number.isFinite(value) || Math.floor(value) !== value || value < 0) {
    fail(`field ${field} must be a non-negative integer`)
  }
  return value
}

function readInteger(value: number | undefined, field: string): number {
  if (value === undefined || !Number.isFinite(value) || Math.floor(value) !== value) {
    fail(`field ${field} must be an integer`)
  }
  return value
}

function readInputSource(value: string | undefined, field: string): InputSource {
  const result = readString(value, field)
  if (INPUT_SOURCE_VALUES.indexOf(result) < 0) {
    fail(`field ${field} has unknown value`)
  }
  return result as InputSource
}

function readOptionalInputSource(value: string | undefined, field: string): InputSource | '' {
  const result = readOptionalString(value, field)
  if (result.length === 0) {
    return ''
  }
  if (INPUT_SOURCE_VALUES.indexOf(result) < 0) {
    fail(`field ${field} has unknown value`)
  }
  return result as InputSource
}

function readSessionStatus(value: string | undefined, field: string): SessionStatus {
  const result = readString(value, field)
  if (SESSION_STATUS_VALUES.indexOf(result) < 0) {
    fail(`field ${field} has unknown value`)
  }
  return result as SessionStatus
}

function readOptionalSessionStatus(value: string | undefined, field: string): SessionStatus | '' {
  const result = readOptionalString(value, field)
  if (result.length === 0) {
    return ''
  }
  if (SESSION_STATUS_VALUES.indexOf(result) < 0) {
    fail(`field ${field} has unknown value`)
  }
  return result as SessionStatus
}

function readTurnStatus(value: string | undefined, field: string): TurnStatus {
  const result = readString(value, field)
  if (TURN_STATUS_VALUES.indexOf(result) < 0) {
    fail(`field ${field} has unknown value`)
  }
  return result as TurnStatus
}

function readOptionalTurnStatus(value: string | undefined, field: string): TurnStatus | '' {
  const result = readOptionalString(value, field)
  if (result.length === 0) {
    return ''
  }
  if (TURN_STATUS_VALUES.indexOf(result) < 0) {
    fail(`field ${field} has unknown value`)
  }
  return result as TurnStatus
}

function readEventKind(value: string | undefined, field: string): EventKind {
  const result = readString(value, field)
  if (EVENT_KIND_VALUES.indexOf(result) < 0) {
    fail(`field ${field} has unknown value`)
  }
  return result as EventKind
}

function readBlockKind(value: string | undefined, field: string): BlockKind {
  const result = readString(value, field)
  if (BLOCK_KIND_VALUES.indexOf(result) < 0) {
    fail(`field ${field} has unknown value`)
  }
  return result as BlockKind
}

function readToolClass(value: string | undefined, field: string): ToolClass {
  const result = readString(value, field)
  if (TOOL_CLASS_VALUES.indexOf(result) < 0) {
    fail(`field ${field} has unknown value`)
  }
  return result as ToolClass
}

function readPendingActionKind(value: string | undefined, field: string): PendingActionKind {
  const result = readString(value, field)
  if (ACTION_KIND_VALUES.indexOf(result) < 0) {
    fail(`field ${field} has unknown value`)
  }
  return result as PendingActionKind
}

function readQuestionInputType(value: string | undefined, field: string): QuestionInputType {
  const result = readString(value, field)
  if (QUESTION_INPUT_TYPE_VALUES.indexOf(result) < 0) {
    fail(`field ${field} has unknown value`)
  }
  return result as QuestionInputType
}

function readUnsupportedCode(value: string | undefined, field: string): UnsupportedCode {
  const result = readString(value, field)
  if (UNSUPPORTED_CODE_VALUES.indexOf(result) < 0) {
    fail(`field ${field} has unknown value`)
  }
  return result as UnsupportedCode
}

function readServerMessageType(value: string | undefined, field: string): ServerMessageType {
  const result = readString(value, field)
  if (SERVER_MESSAGE_TYPE_VALUES.indexOf(result) < 0) {
    fail(`field ${field} has unknown value`)
  }
  return result as ServerMessageType
}

function decodeErrorInfo(value: Object | null, field: string): ErrorInfo | null {
  if (value === null) {
    return null
  }
  const objectValue = requireAllowedObject(value, field, ERROR_INFO_KEYS) as ErrorInfoCandidate
  const info: ErrorInfo = {
    code: readString(objectValue.code, 'code'),
    message: readString(objectValue.message, 'message'),
  }
  return info
}

function utf8ByteLength(text: string): number {
  let total = 0
  for (let index = 0; index < text.length; index += 1) {
    const codeUnit = text.charCodeAt(index)
    if (codeUnit <= 0x7f) {
      total += 1
    } else if (codeUnit <= 0x7ff) {
      total += 2
    } else if (codeUnit >= 0xd800 && codeUnit <= 0xdbff && index + 1 < text.length) {
      const nextCodeUnit = text.charCodeAt(index + 1)
      if (nextCodeUnit >= 0xdc00 && nextCodeUnit <= 0xdfff) {
        total += 4
        index += 1
      } else {
        total += 3
      }
    } else {
      total += 3
    }
  }
  return total
}

function boundedLabel(raw: string | undefined, field: string, maxBytes: number): string {
  const label = readNonEmptyString(raw, field)
  if (utf8ByteLength(label) > maxBytes || /[\u0000-\u001f\u007f-\u009f]/.test(label)) fail(`invalid ${field}`)
  return label
}

function replyModel(model: string | undefined, version: number): string | undefined {
  if (model === undefined) return undefined
  if (version < TOOL_DETAIL_PROTOCOL_VERSION) fail('reply model requires v13')
  return boundedLabel(model, 'model', 128)
}

function setToolMetadata(block: ToolUseContentBlock | ToolResultContentBlock, parent: string | undefined,
  available: boolean | undefined, version: number): void {
  if (parent === undefined && available === undefined) return
  if (version < TOOL_DETAIL_PROTOCOL_VERSION) fail('tool metadata requires v13')
  boundedLabel(block.toolUseId, 'toolUseId', 256)
  if (parent !== undefined) {
    const id = boundedLabel(parent, 'parentToolUseId', 256)
    if (id === block.toolUseId) fail('invalid parent tool')
    block.parentToolUseId = id
  }
  if (available !== undefined) {
    if (readBoolean(available, 'detailAvailable')) block.detailAvailable = true
  }
}

interface SubagentCandidate { requestId?: string; toolUseId?: string; status?: string; summary?: string; blocks?: Object[] }
interface ToolDetailResultCandidate { toolUseId?: string; detail?: Object }

function decodeSubagent(value: Object, version: number, snapshot: boolean): SubagentTask {
  if (version < 14) fail('subagent requires v14')
  const keys = ['requestId', 'toolUseId', 'status', 'summary']
  if (snapshot) keys.push('blocks')
  const candidate = requireAllowedObject(value, 'subagent task', keys) as SubagentCandidate
  const status = readNonEmptyString(candidate.status, 'status')
  if (['running', 'completed', 'failed', 'cancelled'].indexOf(status) < 0) fail('invalid subagent status')
  const task: SubagentTask = {
    requestId: boundedLabel(candidate.requestId, 'requestId', 256),
    toolUseId: boundedLabel(candidate.toolUseId, 'toolUseId', 256),
    status: status as SubagentStatus,
  }
  if (candidate.summary !== undefined) {
    task.summary = boundedLabel(candidate.summary, 'summary', 640)
    if (Array.from(task.summary).length > 160) fail('subagent summary exceeds limit')
  }
  if (candidate.blocks !== undefined) {
    if (!Array.isArray(candidate.blocks) || candidate.blocks.length > 24) fail('invalid subagent blocks')
    const seen = new Set<string>()
    task.blocks = candidate.blocks.map((value: Object): ContentBlock => {
      const block = decodeContentBlock(value, version)
      if (block.kind === 'thinking' || block.parentToolUseId !== task.toolUseId) fail('invalid subagent tool block')
      const key = block.kind + ':' + block.toolUseId
      if (seen.has(key)) fail('duplicate subagent block')
      seen.add(key)
      return block
    })
  }
  return task
}

function decodeContentBlock(value: Object | null, version: number): ContentBlock {
  const blockObject = requirePlainObject(value, 'block')
  const kind = readBlockKind((blockObject as ThinkingBlockCandidate).kind, 'kind')

  if (kind === 'thinking') {
    const candidate = requireAllowedObject(blockObject, 'thinking block', THINKING_BLOCK_KEYS) as ThinkingBlockCandidate
    const block: ThinkingContentBlock = {
      id: readNonEmptyString(candidate.id, 'id'),
      kind: 'thinking',
      thinking: readString(candidate.thinking, 'thinking'),
    }
    return block
  }

  if (kind === 'tool_use') {
    const candidate = requireAllowedObject(blockObject, 'tool_use block', TOOL_USE_BLOCK_KEYS) as ToolUseBlockCandidate
    const toolClass = readToolClass(candidate.toolClass, 'toolClass')
    const mcpServer = readOptionalString(candidate.mcpServer, 'mcpServer')
    if (toolClass === 'builtin' && mcpServer.length > 0) {
      fail('builtin tool_use must not carry mcpServer')
    }
    if (toolClass === 'mcp' && mcpServer.length === 0) {
      fail('mcp tool_use must carry mcpServer')
    }
    const preview = readOptionalString(candidate.preview, 'preview')
    const block: ToolUseContentBlock = {
      id: readNonEmptyString(candidate.id, 'id'),
      kind: 'tool_use',
      toolUseId: readNonEmptyString(candidate.toolUseId, 'toolUseId'),
      toolClass,
      toolName: readNonEmptyString(candidate.toolName, 'toolName'),
      mcpServer,
    }
    setToolMetadata(block, candidate.parentToolUseId, candidate.detailAvailable, version)
    if (candidate.titleSummary !== undefined) {
      if (version < TOOL_DETAIL_PROTOCOL_VERSION) fail('title summary requires v13')
      block.titleSummary = boundedLabel(candidate.titleSummary, 'titleSummary', 640)
      if (Array.from(block.titleSummary).length > 160) fail('title summary exceeds limit')
    }
    if (preview.length > 0) {
      block.preview = preview
    }
    return block
  }

  const resultCandidate = requireAllowedObject(blockObject, 'tool_result block', TOOL_RESULT_BLOCK_KEYS) as ToolResultBlockCandidate
  const result: ToolResultContentBlock = {
    id: readNonEmptyString(resultCandidate.id, 'id'),
    kind: 'tool_result',
    toolUseId: readNonEmptyString(resultCandidate.toolUseId, 'toolUseId'),
    isError: readBoolean(resultCandidate.isError, 'isError'),
  }
  setToolMetadata(result, resultCandidate.parentToolUseId, resultCandidate.detailAvailable, version)
  const output = readOptionalString(resultCandidate.output, 'output')
  if (utf8ByteLength(output) > 16384) fail('tool output exceeds limit')
  if (output.length > 0) result.output = output
  if (resultCandidate.truncated !== undefined) result.truncated = readBoolean(resultCandidate.truncated, 'truncated')
  return result
}

function decodeQuestionOption(value: Object | null): QuestionOption {
  const candidate = requireAllowedObject(value, 'question option', QUESTION_OPTION_KEYS) as QuestionOptionCandidate
  const option: QuestionOption = {
    label: readNonEmptyString(candidate.label, 'label'),
    description: readOptionalString(candidate.description, 'description'),
  }
  return option
}

function decodeQuestions(value: Object | null): Array<Question> {
  const questionArray = requireObjectArray(value, 'questions')
  if (questionArray.length === 0) {
    fail('questions must be a non-empty array')
  }

  const questions: Array<Question> = []
  const seenQuestionIds: Array<string> = []
  for (let index = 0; index < questionArray.length; index += 1) {
    const candidate = requireAllowedObject(questionArray[index], 'question', QUESTION_KEYS) as QuestionCandidate
    const questionId = readNonEmptyString(candidate.questionId, 'questionId')
    if (seenQuestionIds.indexOf(questionId) >= 0) {
      fail('duplicate questionId')
    }
    seenQuestionIds.push(questionId)

    const inputType = readQuestionInputType(candidate.inputType, 'inputType')
    const multiSelect = readBoolean(candidate.multiSelect, 'multiSelect')
    const options: Array<QuestionOption> = []
    if (candidate.options !== undefined && candidate.options !== null) {
      const optionArray = requireObjectArray(candidate.options, 'options')
      for (let optionIndex = 0; optionIndex < optionArray.length; optionIndex += 1) {
        options.push(decodeQuestionOption(optionArray[optionIndex]))
      }
    }

    if (inputType === 'choice' && options.length === 0) {
      fail('choice question requires options')
    }
    if (inputType === 'text' && options.length > 0) {
      fail('text question must not carry options')
    }
    if (inputType === 'text' && multiSelect) {
      fail('text question must not be multi-select')
    }

    const question: Question = {
      questionId,
      header: readString(candidate.header, 'header'),
      question: readString(candidate.question, 'question'),
      inputType,
      multiSelect,
      options,
    }
    questions.push(question)
  }
  return questions
}

function decodePendingAction(value: Object | null, expectedRequestId: string): PendingAction {
  const actionObject = requirePlainObject(value, 'pendingAction')
  const kind = readPendingActionKind((actionObject as ToolApprovalCandidate).kind, 'kind')
  const requestId = readNonEmptyString((actionObject as ToolApprovalCandidate).requestId, 'requestId')
  if (requestId !== expectedRequestId) {
    fail('pendingAction requestId does not match')
  }

  if (kind === 'tool_approval') {
    const candidate = requireAllowedObject(actionObject, 'tool_approval action', TOOL_APPROVAL_KEYS) as ToolApprovalCandidate
    const action: ToolApprovalPendingAction = {
      actionId: readNonEmptyString(candidate.actionId, 'actionId'),
      requestId,
      kind: 'tool_approval',
      toolName: readNonEmptyString(candidate.toolName, 'toolName'),
      preview: readOptionalString(candidate.preview, 'preview'),
      allowSessionAvailable: readBoolean(candidate.allowSessionAvailable, 'allowSessionAvailable'),
    }
    return action
  }

  const questionCandidate = requireAllowedObject(actionObject, 'ask_user_question action', ASK_USER_QUESTION_KEYS) as AskUserQuestionCandidate
  if (readString(questionCandidate.toolName, 'toolName') !== ASK_USER_QUESTION_TOOL_NAME) {
    fail('ask_user_question action has unexpected toolName')
  }
  const questionAction: AskUserQuestionPendingAction = {
    actionId: readNonEmptyString(questionCandidate.actionId, 'actionId'),
    requestId,
    kind: 'ask_user_question',
    toolName: ASK_USER_QUESTION_TOOL_NAME,
    allowSessionAvailable: readBoolean(questionCandidate.allowSessionAvailable, 'allowSessionAvailable'),
    questions: decodeQuestions(questionCandidate.questions as Object | null),
  }
  return questionAction
}

function decodeResolvedAnswers(value: Object | null): Array<ResolvedAnswer> {
  if (value === null) {
    return []
  }

  const answerArray = requireObjectArray(value, 'answers')
  const answers: Array<ResolvedAnswer> = []
  const seenQuestionIds: Array<string> = []
  for (let index = 0; index < answerArray.length; index += 1) {
    const candidate = requireAllowedObject(answerArray[index], 'resolved answer', RESOLVED_ANSWER_KEYS) as ResolvedAnswerCandidate
    const questionId = readNonEmptyString(candidate.questionId, 'questionId')
    if (seenQuestionIds.indexOf(questionId) >= 0) {
      fail('duplicate answer questionId')
    }
    seenQuestionIds.push(questionId)

    const valueList: Array<string> = []
    if (candidate.values === undefined || candidate.values === null || candidate.values.length === 0) {
      fail('answer values must be a non-empty array')
    }
    for (let valueIndex = 0; valueIndex < candidate.values.length; valueIndex += 1) {
      const answerValue = candidate.values[valueIndex]
      if (answerValue.length === 0 || answerValue.trim().length === 0) {
        fail('answer value must be a non-empty string')
      }
      valueList.push(answerValue)
    }

    const answer: ResolvedAnswer = {
      questionId,
      header: readOptionalString(candidate.header, 'header'),
      question: readNonEmptyString(candidate.question, 'question'),
      values: valueList,
    }
    answers.push(answer)
  }
  return answers
}

function decodeQueuedRequests(value: Array<Object> | null | undefined): Array<QueuedRequest> {
  if (value === undefined || value === null) {
    return []
  }

  const requests: Array<QueuedRequest> = []
  for (let index = 0; index < value.length; index += 1) {
    const candidate = requireAllowedObject(value[index], 'queued request', QUEUED_REQUEST_KEYS) as QueuedRequestCandidate
    const request: QueuedRequest = {
      requestId: readNonEmptyString(candidate.requestId, 'requestId'),
      source: readInputSource(candidate.source, 'source'),
      preview: readOptionalString(candidate.preview, 'preview'),
    }
    requests.push(request)
  }
  return requests
}

interface ProgressCandidate { phase?: string; toolName?: string; startedAt?: number; updatedAt?: number; outputTokens?: number; tokensKnown?: boolean; tokensEstimated?: boolean }
interface DiagnosticCandidate { code?: string; httpStatus?: number; attempt?: number; maxAttempts?: number; retryDelayMs?: number }
function decodeProgress(value: Object | null): TurnProgress {
  const c = requireAllowedObject(value, 'progress', ['phase','toolName','startedAt','updatedAt','outputTokens','tokensKnown','tokensEstimated']) as ProgressCandidate
  const phase = readString(c.phase, 'phase')
  if (['waiting','working','thinking','writing','tool','subtask','compacting','requesting','retrying','waiting_followup','tool_result','subtask_result'].indexOf(phase) < 0) fail('invalid progress phase')
  const p: TurnProgress = { phase: phase as ProgressPhase, startedAt: readNonNegativeInteger(c.startedAt, 'startedAt'), updatedAt: readNonNegativeInteger(c.updatedAt, 'updatedAt'), outputTokens: readNonNegativeInteger(c.outputTokens, 'outputTokens'), tokensKnown: readBoolean(c.tokensKnown, 'tokensKnown'), tokensEstimated: readBoolean(c.tokensEstimated, 'tokensEstimated') }
  if (p.startedAt === 0 || p.updatedAt < p.startedAt || p.outputTokens > 1000000000) fail('invalid progress metadata')
  if (c.toolName !== undefined) { p.toolName = readString(c.toolName, 'toolName'); if (phase !== 'tool' || !/^[a-zA-Z0-9_:.@\/-]{1,128}$/.test(p.toolName)) fail('tool name too long') }
  return p
}
export function decodeDiagnostic(value: Object | null): SessionDiagnostic {
  const c = requireAllowedObject(value, 'diagnostic', ['code','httpStatus','attempt','maxAttempts','retryDelayMs']) as DiagnosticCandidate
  const code = readString(c.code, 'code')
  if (['api_retry','query_failed','receive_failed','response_incomplete','assistant_error','result_error','turn_failed','tool_failed'].indexOf(code) < 0) fail('invalid diagnostic code')
  const d: SessionDiagnostic = { code: code as DiagnosticCode }
  if (c.httpStatus !== undefined) { d.httpStatus = readNonNegativeInteger(c.httpStatus, 'httpStatus'); if (d.httpStatus !== 0 && (d.httpStatus < 100 || d.httpStatus > 599)) fail('invalid httpStatus') }
  if (c.attempt !== undefined) { d.attempt = readNonNegativeInteger(c.attempt, 'attempt'); if (d.attempt > 1000000) fail('invalid attempt') }
  if (c.maxAttempts !== undefined) { d.maxAttempts = readNonNegativeInteger(c.maxAttempts, 'maxAttempts'); if (d.maxAttempts > 1000000) fail('invalid maxAttempts') }
  if (c.retryDelayMs !== undefined) { d.retryDelayMs = readNonNegativeInteger(c.retryDelayMs, 'retryDelayMs'); if (d.retryDelayMs > 86400000) fail('invalid delay') }
  return d
}

function decodeTurnSnapshot(value: Object | null, version: number): TurnSnapshot {
  const candidate = requireAllowedObject(value, 'turn', TURN_SNAPSHOT_KEYS) as TurnSnapshotCandidate
  const requestId = readString(candidate.requestId, 'requestId')
  const source = readOptionalInputSource(candidate.source, 'source')
  if (requestId.length > 0 && source === '') {
    fail('turn source is required once requestId exists')
  }

  let pendingAction: PendingAction | null = null
  if (candidate.pendingAction !== undefined && candidate.pendingAction !== null) {
    pendingAction = decodePendingAction(candidate.pendingAction, requestId)
  }

  const snapshot: TurnSnapshot = {
    status: readTurnStatus(candidate.status, 'status'),
    requestId,
    source,
    message: readString(candidate.message, 'message'),
    error: decodeErrorInfo(candidate.error !== undefined ? candidate.error : null, 'error'),
    pendingAction,
  }
  snapshot.inputAt = messageTimestamp(candidate.inputAt, version, requestId.length > 0)
  snapshot.replyAt = messageTimestamp(candidate.replyAt, version, requestId.length > 0)
  if (candidate.display !== undefined) {
    if (version < 9 || requestId.length === 0 || utf8ByteLength(JSON.stringify(candidate.display)) > 512 * 1024) fail('invalid turn display')
    const display = requireAllowedObject(candidate.display, 'turn display', ['items', 'truncated']) as TurnDisplayCandidate
    if (!Array.isArray(display.items) || display.items.length > 512 || typeof display.truncated !== 'boolean') fail('invalid turn display')
    const items: Array<TurnDisplayItem> = display.items.map((value: Object): TurnDisplayItem => {
      const item = requireAllowedObject(value, 'turn display item', ['text', 'block', 'model', 'messageAt']) as TurnDisplayItemCandidate
      const messageAt = messageTimestamp(item.messageAt, version, item.block === undefined)
      if (typeof item.text === 'string' && item.text.length > 0 && item.block === undefined) return { text: item.text, model: replyModel(item.model, version), messageAt }
      if (item.text === undefined && item.model === undefined && item.block !== undefined) return { block: decodeContentBlock(item.block, version) }
      return fail('invalid turn display item')
    })
    const result: TurnDisplay = { items, truncated: display.truncated }
    snapshot.display = result
  }
  if (candidate.inputText !== undefined) {
    const input = readString(candidate.inputText, 'inputText')
    if (version < 7 || input.length === 0 || utf8ByteLength(input) > MAX_TEXT_BYTES || requestId.length === 0 || snapshot.status === 'idle' || (version < 11 && ['running', 'waiting'].indexOf(snapshot.status) < 0)) fail('invalid current input')
    snapshot.inputText = input
  }
  if (candidate.progress !== undefined) {
    if (version < 5 || requestId.length === 0 || ['running','waiting'].indexOf(snapshot.status) < 0) fail('unexpected snapshot progress')
    snapshot.progress = decodeProgress(candidate.progress)
  }
  if (snapshot.pendingAction !== null && snapshot.status !== 'waiting') {
    fail('pendingAction requires turnStatus waiting')
  }
  return snapshot
}

function displayField(value: string | undefined, field: string, version: number): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string' || version < 3 || value.length === 0) fail(`invalid ${field} display field`)
  if (field === 'projectCwd' && value.length > 4096) fail('project cwd is too long')
  if (field === 'sessionTitle' && Array.from(value).length > 80) fail('session title is too long')
  if (field.endsWith('At') && (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(value) || Number.isNaN(Date.parse(value)))) fail(`invalid ${field} timestamp`)
  return value
}

export function isMessageTimestamp(value: string | undefined): boolean {
  return typeof value === 'string' && value.length <= 30 &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(value) && Number.isFinite(Date.parse(value))
}

function messageTimestamp(value: string | undefined, version: number, allowed: boolean): string | undefined {
  if (value === undefined) return undefined
  if (!allowed || version < MESSAGE_TIME_PROTOCOL_VERSION || !isMessageTimestamp(value)) fail('invalid message timestamp')
  return value
}

function permissionMode(value: string | undefined): PermissionMode {
  if (value === undefined || PERMISSION_MODE_VALUES.indexOf(value) < 0) fail('invalid permission mode')
  return value as PermissionMode
}

export function decodePCSnapshot(value: Object): SessionSnapshot {
  try {
    return decodeSessionSnapshot(value, PREFERRED_PROTOCOL_VERSION)
  } catch (_) {
    // PC 级服务直连场景（对齐 iOS/Android）：兼容长 sessionTitle、含换行 titleSummary、非 Z 时区时间戳或扩展字段，
    // 仅强校验核心会话标识与轮次结构，避免单个会话因元数据差异被误判为连接失败。
    return decodeLenientPCSnapshot(value)
  }
}

function decodeLenientBlock(raw: Object): ContentBlock | null {
  try {
    return decodeContentBlock(raw, PREFERRED_PROTOCOL_VERSION)
  } catch (_) {
    const kind = (raw as ThinkingBlockCandidate).kind
    if (kind === 'thinking') {
      const c = raw as ThinkingBlockCandidate
      if (typeof c.id === 'string' && c.id.length > 0 && typeof c.thinking === 'string') {
        return { id: c.id, kind: 'thinking', thinking: c.thinking }
      }
      return null
    }
    if (kind === 'tool_use') {
      const c = raw as ToolUseBlockCandidate
      if (typeof c.id === 'string' && c.id.length > 0 && typeof c.toolUseId === 'string' && c.toolUseId.length > 0 && typeof c.toolName === 'string' && c.toolName.length > 0) {
        const toolClass: ToolClass = c.toolClass === 'mcp' ? 'mcp' : 'builtin'
        const block: ToolUseContentBlock = {
          id: c.id, kind: 'tool_use', toolUseId: c.toolUseId, toolClass, toolName: c.toolName,
          mcpServer: typeof c.mcpServer === 'string' ? c.mcpServer : '',
        }
        if (typeof c.titleSummary === 'string' && c.titleSummary.length > 0) block.titleSummary = c.titleSummary
        if (typeof c.preview === 'string' && c.preview.length > 0) block.preview = c.preview
        if (typeof c.parentToolUseId === 'string' && c.parentToolUseId.length > 0) block.parentToolUseId = c.parentToolUseId
        if (c.detailAvailable === true) block.detailAvailable = true
        return block
      }
      return null
    }
    if (kind === 'tool_result') {
      const c = raw as ToolResultBlockCandidate
      if (typeof c.id === 'string' && c.id.length > 0 && typeof c.toolUseId === 'string' && c.toolUseId.length > 0) {
        const block: ToolResultContentBlock = {
          id: c.id, kind: 'tool_result', toolUseId: c.toolUseId, isError: c.isError === true,
        }
        if (typeof c.output === 'string' && c.output.length > 0) block.output = c.output
        if (c.truncated === true) block.truncated = true
        if (typeof c.parentToolUseId === 'string' && c.parentToolUseId.length > 0) block.parentToolUseId = c.parentToolUseId
        if (c.detailAvailable === true) block.detailAvailable = true
        return block
      }
      return null
    }
    return null
  }
}

function decodeLenientPCSnapshot(value: Object): SessionSnapshot {
  const raw = requirePlainObject(value, 'snapshot') as SessionSnapshotCandidate
  const sessionId = readNonEmptyString(raw.sessionId, 'sessionId')
  const seq = readNonNegativeInteger(raw.seq, 'seq')
  const sessionStatus = readSessionStatus(raw.sessionStatus, 'sessionStatus')
  const turnObj = requirePlainObject(raw.turn !== undefined ? raw.turn : null, 'turn') as TurnSnapshotCandidate
  const status = readTurnStatus(turnObj.status, 'status')
  const requestId = typeof turnObj.requestId === 'string' ? turnObj.requestId : ''
  const rawSource = typeof turnObj.source === 'string' ? turnObj.source : ''
  const source: InputSource | '' = rawSource === 'mobile' || rawSource === 'terminal' ? rawSource : ''
  const message = typeof turnObj.message === 'string' ? turnObj.message : ''
  let turnError: ErrorInfo | null = null
  if (turnObj.error !== undefined && turnObj.error !== null) {
    try { turnError = decodeErrorInfo(turnObj.error, 'error') } catch (_) { turnError = null }
  }
  let pendingAction: PendingAction | null = null
  if (turnObj.pendingAction !== undefined && turnObj.pendingAction !== null) {
    try { pendingAction = decodePendingAction(turnObj.pendingAction, requestId) } catch (_) { pendingAction = null }
  }
  const turn: TurnSnapshot = { status, requestId, source, message, error: turnError, pendingAction }
  if (typeof turnObj.inputText === 'string' && turnObj.inputText.length > 0) turn.inputText = turnObj.inputText
  if (typeof turnObj.inputAt === 'string' && turnObj.inputAt.length > 0) turn.inputAt = turnObj.inputAt
  if (typeof turnObj.replyAt === 'string' && turnObj.replyAt.length > 0) turn.replyAt = turnObj.replyAt
  if (turnObj.progress !== undefined) {
    try { turn.progress = decodeProgress(turnObj.progress) } catch (_) { /* ignore non-critical progress metadata */ }
  }
  if (turnObj.display !== undefined && turnObj.display !== null) {
    const displayCandidate = turnObj.display as TurnDisplayCandidate
    if (Array.isArray(displayCandidate.items)) {
      const items: Array<TurnDisplayItem> = []
      for (let index = 0; index < displayCandidate.items.length; index += 1) {
        const entry = displayCandidate.items[index] as TurnDisplayItemCandidate
        if (entry === null || typeof entry !== 'object') continue
        if (typeof entry.text === 'string' && entry.text.length > 0 && entry.block === undefined) {
          const item: TurnDisplayItem = { text: entry.text }
          if (typeof entry.model === 'string' && entry.model.length > 0) item.model = entry.model
          if (typeof entry.messageAt === 'string' && entry.messageAt.length > 0) item.messageAt = entry.messageAt
          items.push(item)
        } else if (entry.block !== undefined && entry.block !== null) {
          const block = decodeLenientBlock(entry.block)
          if (block !== null) items.push({ block })
        }
      }
      turn.display = { items, truncated: displayCandidate.truncated === true }
    }
  }
  let queuedRequests: Array<QueuedRequest> = []
  try { queuedRequests = decodeQueuedRequests(raw.queuedRequests) } catch (_) { queuedRequests = [] }
  const queueDepth = typeof raw.queueDepth === 'number' && Number.isInteger(raw.queueDepth) && raw.queueDepth >= 0 ? raw.queueDepth : queuedRequests.length
  let sessionError: ErrorInfo | null = null
  if (raw.sessionError !== undefined && raw.sessionError !== null) {
    try { sessionError = decodeErrorInfo(raw.sessionError, 'sessionError') } catch (_) { sessionError = null }
  }
  const snapshot: SessionSnapshot = { sessionId, sessionStatus, sessionError, seq, turn, queueDepth, queuedRequests }
  if (typeof raw.canSteerQueue === 'boolean') snapshot.canSteerQueue = raw.canSteerQueue
  if (typeof raw.projectCwd === 'string' && raw.projectCwd.length > 0) snapshot.projectCwd = raw.projectCwd
  if (typeof raw.sessionTitle === 'string' && raw.sessionTitle.length > 0) snapshot.sessionTitle = raw.sessionTitle
  if (typeof raw.createdAt === 'string' && raw.createdAt.length > 0) snapshot.createdAt = raw.createdAt
  if (typeof raw.lastActivityAt === 'string' && raw.lastActivityAt.length > 0) snapshot.lastActivityAt = raw.lastActivityAt
  if (typeof raw.permissionMode === 'string' && PERMISSION_MODE_VALUES.indexOf(raw.permissionMode) >= 0) {
    snapshot.permissionMode = raw.permissionMode as PermissionMode
  }
  if (Array.isArray(raw.steeringRequests)) {
    try { snapshot.steeringRequests = decodeQueuedRequests(raw.steeringRequests) } catch (_) { /* ignore */ }
  }
  if (Array.isArray(raw.subagentTasks)) {
    const tasks: Array<SubagentTask> = []
    for (let index = 0; index < raw.subagentTasks.length; index += 1) {
      try { tasks.push(decodeSubagent(raw.subagentTasks[index], PREFERRED_PROTOCOL_VERSION, true)) } catch (_) { /* ignore */ }
    }
    if (tasks.length > 0) snapshot.subagentTasks = tasks
  }
  return snapshot
}

function decodeSessionSnapshot(value: Object | null, version: number): SessionSnapshot {
  const candidate = requireAllowedObject(value, 'snapshot', SESSION_SNAPSHOT_KEYS) as SessionSnapshotCandidate
  if (candidate.canSteerQueue !== undefined && (version < 8 || typeof candidate.canSteerQueue !== 'boolean')) fail('invalid queue capability')
  const queueDepth = readNonNegativeInteger(candidate.queueDepth, 'queueDepth')
  const queuedRequests = decodeQueuedRequests(candidate.queuedRequests)
  if (queueDepth !== queuedRequests.length) {
    fail('queueDepth does not match queuedRequests length')
  }

  const snapshot: SessionSnapshot = {
    sessionId: readString(candidate.sessionId, 'sessionId'),
    sessionStatus: readSessionStatus(candidate.sessionStatus, 'sessionStatus'),
    sessionError: decodeErrorInfo(candidate.sessionError !== undefined ? candidate.sessionError : null, 'sessionError'),
    seq: readNonNegativeInteger(candidate.seq, 'seq'),
    turn: decodeTurnSnapshot(candidate.turn !== undefined ? candidate.turn : null, version),
    queueDepth,
    queuedRequests,
  }
  if (candidate.steeringRequests !== undefined) {
    if (version < STEER_PENDING_PROTOCOL_VERSION || !Array.isArray(candidate.steeringRequests) || candidate.steeringRequests.length > 32) fail('invalid steering snapshot')
    const seen = new Set<string>()
    const requests = decodeQueuedRequests(candidate.steeringRequests)
    for (const item of requests) {
      if (seen.has(item.requestId) || !validSteeringRequest(item.requestId, item.preview)) fail('invalid steering request')
      seen.add(item.requestId)
    }
    snapshot.steeringRequests = requests
  }
  if (candidate.subagentTasks !== undefined) {
    if (version < 14 || !Array.isArray(candidate.subagentTasks) || candidate.subagentTasks.length > 16) fail('invalid subagent snapshot')
    const seen = new Set<string>()
    snapshot.subagentTasks = candidate.subagentTasks.map((raw: Object): SubagentTask => {
      const task = decodeSubagent(raw, version, true)
      const key = JSON.stringify([task.requestId, task.toolUseId])
      if (seen.has(key)) fail('duplicate subagent task')
      seen.add(key)
      return task
    })
  }
  snapshot.canSteerQueue = candidate.canSteerQueue
  snapshot.projectCwd = displayField(candidate.projectCwd, 'projectCwd', version)
  snapshot.sessionTitle = displayField(candidate.sessionTitle, 'sessionTitle', version)
  snapshot.createdAt = displayField(candidate.createdAt, 'createdAt', version)
  snapshot.lastActivityAt = displayField(candidate.lastActivityAt, 'lastActivityAt', version)
  if (candidate.permissionMode !== undefined) snapshot.permissionMode = permissionMode(candidate.permissionMode)
  return snapshot
}

function decodeSnapshotPayload(value: Object | null, version: number): SnapshotPayload {
  const candidate = requireAllowedObject(value, 'snapshot payload', SNAPSHOT_PAYLOAD_KEYS) as SnapshotPayloadCandidate
  const payload: SnapshotPayload = {
    connectionStatus: readString(candidate.connectionStatus, 'connectionStatus'),
    snapshot: decodeSessionSnapshot(candidate.snapshot !== undefined ? candidate.snapshot : null, version),
  }
  return payload
}

function validSteeringRequest(requestId: string, preview: string): boolean {
  return requestId.length > 0 && utf8ByteLength(requestId) <= 256 && Array.from(preview).length <= 200
}

function validateEventSemantics(event: DomainEvent): void {
  if (event.kind === 'turn_started') {
    if (
      event.requestId.length === 0 ||
      event.source === '' ||
      event.text.length === 0 ||
      event.turnStatus !== 'running' ||
      utf8ByteLength(event.text) > MAX_TEXT_BYTES
    ) {
      fail('invalid turn_started event')
    }
  } else if (event.kind === 'input_steer_pending') {
    if (!validSteeringRequest(event.requestId, event.text) || event.source === '' || event.turnStatus !== '' ||
      event.sessionStatus !== '' || event.error !== null || event.permissionMode !== undefined ||
      event.lastActivityAt !== undefined) fail('invalid pending steering event')
  } else if (event.kind === 'input_steered') {
    if (event.requestId.length === 0 || event.source === '' || event.text.length === 0 || event.turnStatus !== '' ||
      event.sessionStatus !== '' || event.error !== null || utf8ByteLength(event.text) > MAX_TEXT_BYTES) fail('invalid steered input')
  } else if (event.kind === 'text_delta') {
    if (event.text.length === 0) {
      fail('invalid text_delta event')
    }
  } else if (event.text.length > 0) {
    fail('unexpected event text')
  }

  if (event.kind === 'content_block') {
    if (event.requestId.length === 0 || event.block === undefined) {
      fail('content_block requires requestId and block')
    }
  } else if (event.block !== undefined) {
    fail('unexpected event block')
  }

  if (event.kind === 'action_required') {
    if (event.requestId.length === 0 || event.turnStatus !== 'waiting' || event.pendingAction === undefined) {
      fail('action_required requires waiting turn and pendingAction')
    }
  } else if (event.pendingAction !== undefined) {
    fail('unexpected event pendingAction')
  }

  if (event.kind !== 'action_resolved' && event.answers !== undefined) {
    fail('unexpected event answers')
  }
}

function decodeEventPayload(value: Object | null, version: number): EventPayload {
  const candidate = requireAllowedObject(value, 'event payload', EVENT_PAYLOAD_KEYS) as EventPayloadCandidate
  const eventCandidate = requireAllowedObject(candidate.event !== undefined ? candidate.event : null, 'event', EVENT_KEYS) as EventCandidate
  if (eventCandidate.error === undefined) fail('event error field is required')
  const requestId = readString(eventCandidate.requestId, 'requestId')

  const event: DomainEvent = {
    seq: readNonNegativeInteger(eventCandidate.seq, 'seq'),
    kind: readEventKind(eventCandidate.kind, 'kind'),
    sessionId: readString(eventCandidate.sessionId, 'sessionId'),
    requestId,
    source: readOptionalInputSource(eventCandidate.source, 'source'),
    text: readString(eventCandidate.text, 'text'),
    sessionStatus: readOptionalSessionStatus(eventCandidate.sessionStatus, 'sessionStatus'),
    turnStatus: readOptionalTurnStatus(eventCandidate.turnStatus, 'turnStatus'),
    error: decodeErrorInfo(eventCandidate.error !== undefined ? eventCandidate.error : null, 'error'),
  }
  if (eventCandidate.images !== undefined || eventCandidate.imagesOmitted !== undefined) {
    if (version < 8 || event.kind !== 'turn_started' || event.source !== 'terminal') fail('invalid display images')
    if (eventCandidate.imagesOmitted !== undefined) {
      const count = readNonNegativeInteger(eventCandidate.imagesOmitted, 'imagesOmitted')
      if (count < 1 || count > 1024) fail('invalid omitted images')
      event.imagesOmitted = count
    }
    if (eventCandidate.images !== undefined) {
      if (!Array.isArray(eventCandidate.images)) fail('invalid images')
      const images: Array<Attachment> = []
      for (const raw of eventCandidate.images) {
        const item = requireAllowedObject(raw, 'image', ['name', 'mediaType', 'data']) as ImageCandidate
        const image: Attachment = { name: readString(item.name, 'name'), mediaType: readString(item.mediaType, 'mediaType'), data: readString(item.data, 'data') }
        if (!/^image-[1-4]$/.test(image.name) || ['image/png', 'image/jpeg', 'image/gif', 'image/webp'].indexOf(image.mediaType) < 0) fail('invalid image')
        images.push(image)
      }
      if (validateAttachments(images) !== '') fail('invalid images')
      event.images = images
    }
  }
  if (eventCandidate.model !== undefined) {
    if (event.kind !== 'text_delta') fail('unexpected reply model')
    event.model = replyModel(eventCandidate.model, version)
  }
  if (event.kind === 'subagent_task') {
    if (eventCandidate.subagentTask === undefined) fail('missing subagent task')
    const task = decodeSubagent(eventCandidate.subagentTask, version, false)
    if (task.requestId !== requestId || event.source !== '' || event.text !== '' || event.sessionStatus !== '' ||
      event.turnStatus !== '' || event.error !== null || eventCandidate.sessionTitle !== undefined ||
      eventCandidate.lastActivityAt !== undefined) fail('invalid subagent update')
    event.subagentTask = task
  } else if (eventCandidate.subagentTask !== undefined) fail('unexpected subagent task')
  if (event.kind === 'queue_changed') {
    if (version < 8 || !Array.isArray(eventCandidate.queue) || eventCandidate.queue.length > 256 || event.requestId !== '' || event.source !== '' || event.text !== '' || event.sessionStatus !== '' || event.turnStatus !== '' || event.error !== null) fail('invalid queue update')
    event.queue = decodeQueuedRequests(eventCandidate.queue)
    const ids: Array<string> = []
    for (const item of event.queue) {
      if (item.requestId.length > 256 || ids.indexOf(item.requestId) >= 0) fail('invalid queue entry')
      ids.push(item.requestId)
    }
  } else if (eventCandidate.queue !== undefined) fail('unexpected queue')
  event.sessionTitle = displayField(eventCandidate.sessionTitle, 'sessionTitle', version)
  event.lastActivityAt = displayField(eventCandidate.lastActivityAt, 'lastActivityAt', version)
  if (event.sessionTitle !== undefined && event.kind !== 'turn_started') fail('title requires turn_started')
  if (event.kind === 'permission_mode_changed') event.permissionMode = permissionMode(eventCandidate.permissionMode)
  else if (eventCandidate.permissionMode !== undefined) fail('unexpected permission mode')

  if (event.kind === 'content_block') {
    event.block = decodeContentBlock(eventCandidate.block !== undefined ? eventCandidate.block : null, version)
    if (version < 4 && event.block.kind === 'tool_result' && (event.block.output !== undefined || event.block.truncated === true)) fail('tool output requires v4')
  }
  if (event.kind === 'action_required') {
    event.pendingAction = decodePendingAction(
      eventCandidate.pendingAction !== undefined ? eventCandidate.pendingAction : null,
      requestId,
    )
  }
  if (event.kind === 'action_resolved') {
    const answers = decodeResolvedAnswers(eventCandidate.answers ?? null)
    if (answers.length > 0) {
      event.answers = answers
    }
  }

  if (eventCandidate.progress !== undefined || event.kind === 'turn_progress') {
    if (version < 5 || event.kind !== 'turn_progress') fail('unexpected progress')
    event.progress = decodeProgress(eventCandidate.progress ?? null)
  }
  event.messageAt = messageTimestamp(eventCandidate.messageAt, version, event.kind === 'turn_started' ||
    event.kind === 'input_steered' || event.kind === 'text_delta' || (event.kind === 'action_resolved' && (event.answers?.length ?? 0) > 0))
  if (eventCandidate.diagnostic !== undefined || event.kind === 'session_diagnostic') {
    if (version < 5 || event.kind !== 'session_diagnostic') fail('unexpected diagnostic')
    event.diagnostic = decodeDiagnostic(eventCandidate.diagnostic ?? null)
  }
  if ((event.kind === 'turn_progress' || event.kind === 'session_diagnostic') && (requestId.length === 0 || event.turnStatus !== '' || event.sessionStatus !== '' || event.error !== null)) fail('invalid observation event')
  if (version < STEER_PENDING_PROTOCOL_VERSION && event.kind === 'input_steer_pending') fail('pending steering requires v16')
  if (version < 12 && event.kind === 'input_steered') fail('steered input requires v12')
  validateEventSemantics(event)
  const payload: EventPayload = { event }
  return payload
}

function decodeCommandResultPayload(value: Object | null): CommandResultPayload {
  const candidate = requireAllowedObject(value, 'command_result payload', COMMAND_RESULT_KEYS) as CommandResultPayloadCandidate
  const payload: CommandResultPayload = {
    accepted: readBoolean(candidate.accepted, 'accepted'),
    code: readString(candidate.code, 'code'),
    message: readString(candidate.message, 'message'),
  }
  if (candidate.imageRefs !== undefined) {
    if (!payload.accepted || !Array.isArray(candidate.imageRefs) || candidate.imageRefs.length > 4 || !candidate.imageRefs.every((ref: string) => typeof ref === 'string' && ref.length <= 128)) fail('invalid image references')
    payload.imageRefs = candidate.imageRefs
  }
  return payload
}

function decodeManagementResultPayload(value: Object | null, create: boolean, sourceSessionId: string): ManagementResultPayload {
  const candidate = requireAllowedObject(value, 'management result payload', MANAGEMENT_RESULT_KEYS) as ManagementResultPayloadCandidate
  const accepted = readBoolean(candidate.accepted, 'accepted')
  const code = readString(candidate.code, 'code')
  const message = readString(candidate.message, 'message')
  const payload: ManagementResultPayload = { accepted, code, message }
  if (accepted) {
    if (code.length > 0 || message.length > 0) {
      fail('accepted management result must not carry error')
    }
    if (create) {
      if (candidate.pairing === undefined || candidate.pairing === null) {
        fail('create result missing pairing')
      }
      const pairing = decodePairingPayload(JSON.stringify(candidate.pairing), Date.now())
      if (!pairing.ok || pairing.payload === null || pairing.payload.sessionId === sourceSessionId) {
        fail('invalid created pairing')
      }
      payload.pairing = pairing.payload
    } else if (candidate.pairing !== undefined) {
      fail('stop result must not carry pairing')
    }
  } else if (code.length === 0 || candidate.pairing !== undefined) {
    fail('invalid rejected management result')
  }
  return payload
}

function decodeErrorPayload(value: Object | null): ErrorPayload {
  const candidate = requireAllowedObject(value, 'error payload', ERROR_PAYLOAD_KEYS) as ErrorPayloadCandidate
  const payload: ErrorPayload = {
    code: readString(candidate.code, 'code'),
    message: readString(candidate.message, 'message'),
  }
  if (candidate.expectedVersion !== undefined) {
    payload.expectedVersion = readInteger(candidate.expectedVersion, 'expectedVersion')
  }
  return payload
}

function decodeUnsupportedPayload(value: Object | null): UnsupportedPayload {
  const candidate = requireAllowedObject(value, 'unsupported payload', UNSUPPORTED_KEYS) as UnsupportedPayloadCandidate
  const payload: UnsupportedPayload = {
    code: readUnsupportedCode(candidate.code, 'code'),
  }
  return payload
}

function decodeEmptyPayload(value: Object | null): EmptyPayload {
  const objectValue = requirePlainObject(value, 'payload')
  if (Object.keys(objectValue).length > 0) {
    fail('payload must be empty')
  }
  const payload: EmptyPayload = {}
  return payload
}

export function decodeServerMessage(raw: string): ServerMessage {
  let parsedValue: Object | null = null
  try {
    parsedValue = JSON.parse(raw) as Object
  } catch (_error) {
    fail('message is not valid JSON')
  }

  const envelope = requireAllowedObject(parsedValue, 'message', ENVELOPE_KEYS) as EnvelopeCandidate
  const version = readInteger(envelope.version, 'version')
  if (version < PROTOCOL_VERSION || version > PREFERRED_PROTOCOL_VERSION) {
    fail('unsupported protocol version')
  }

  const type = readServerMessageType(envelope.type, 'type')
  const sessionId = readString(envelope.sessionId, 'sessionId')
  const commandId = readString(envelope.commandId, 'commandId')
  const requestId = readString(envelope.requestId, 'requestId')
  const seq = readNonNegativeInteger(envelope.seq, 'seq')
  if (envelope.payload === undefined) {
    fail('field payload must be an object')
  }
  const payloadValue = envelope.payload

  if (type === 'tool_detail_result') {
    if (version < TOOL_DETAIL_PROTOCOL_VERSION || sessionId.length === 0 || seq !== 0) fail('invalid tool detail result')
    boundedLabel(commandId, 'commandId', 256)
    boundedLabel(requestId, 'requestId', 256)
    const candidate = requireAllowedObject(payloadValue, 'tool detail result', ['toolUseId', 'detail']) as ToolDetailResultCandidate
    const payload: ToolDetailResultPayload = { toolUseId: boundedLabel(candidate.toolUseId, 'toolUseId', 256) }
    if (candidate.detail !== undefined) {
      const raw = requireAllowedObject(candidate.detail, 'tool detail', ['input', 'output', 'inputTruncated', 'outputTruncated']) as ToolDetail
      const input = readOptionalString(raw.input, 'input')
      const output = readOptionalString(raw.output, 'output')
      if ((!input && !output) || utf8ByteLength(input) > 32 * 1024 || utf8ByteLength(output) > 96 * 1024) fail('tool detail exceeds limit')
      const detail: ToolDetail = { input, output }
      if (raw.inputTruncated !== undefined) detail.inputTruncated = readBoolean(raw.inputTruncated, 'inputTruncated')
      if (raw.outputTruncated !== undefined) detail.outputTruncated = readBoolean(raw.outputTruncated, 'outputTruncated')
      payload.detail = detail
    }
    return { version, type: 'tool_detail_result', sessionId, commandId, requestId, seq, payload }
  }

  if (type === 'image_result') {
    if (version < 10 || commandId !== '' || requestId !== '' || seq !== 0) fail('invalid image result')
    const item = requireAllowedObject(payloadValue, 'image result', ['ref', 'image']) as ImageResultCandidate
    const ref = readString(item.ref, 'ref')
    if (ref.length === 0 || ref.length > 128) fail('invalid image reference')
    const payload: ImageResultPayload = { ref }
    if (item.image !== undefined) {
      const raw = requireAllowedObject(item.image, 'image', ['name', 'mediaType', 'data']) as ImageCandidate
      const image: Attachment = { name: readString(raw.name, 'name'), mediaType: readString(raw.mediaType, 'mediaType'), data: readString(raw.data, 'data') }
      if (image.name.length > 255 || ['image/png','image/jpeg','image/gif','image/webp'].indexOf(image.mediaType) < 0 || image.data.length > Math.ceil(4 * 1024 * 1024 / 3) * 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(image.data) || image.data.length % 4 !== 0) fail('invalid image')
      payload.image = image
    }
    return { version, type: 'image_result', sessionId, commandId, requestId, seq, payload }
  }

  if (type === 'pong' && (version < 6 || commandId !== '' || requestId !== '' || seq !== 0)) fail('invalid heartbeat')
  if (type === 'pong' || type === 'hello_ack' || type === 'subscribed' || type === 'unsubscribed') {
    const emptyPayload = decodeEmptyPayload(payloadValue)
    const message = {
      version,
      type,
      sessionId,
      commandId,
      requestId,
      seq,
      payload: emptyPayload,
    } as ServerMessage
    return message
  }

  if (type === 'snapshot') {
    const snapshotPayload = decodeSnapshotPayload(payloadValue, version)
    if (snapshotPayload.snapshot.sessionId !== sessionId || snapshotPayload.snapshot.seq !== seq) {
      fail('snapshot identity does not match envelope')
    }
    const message = {
      version,
      type,
      sessionId,
      commandId,
      requestId,
      seq,
      payload: snapshotPayload,
    } as ServerMessage
    return message
  }

  if (type === 'event') {
    const eventPayload = decodeEventPayload(payloadValue, version)
    if (
      eventPayload.event.sessionId !== sessionId ||
      eventPayload.event.requestId !== requestId ||
      eventPayload.event.seq !== seq
    ) {
      fail('event identity does not match envelope')
    }
    const message = {
      version,
      type,
      sessionId,
      commandId,
      requestId,
      seq,
      payload: eventPayload,
    } as ServerMessage
    return message
  }

  if (type === 'unsupported') {
    const unsupportedPayload = decodeUnsupportedPayload(payloadValue)
    const message = {
      version,
      type,
      sessionId,
      commandId,
      requestId,
      seq,
      payload: unsupportedPayload,
    } as ServerMessage
    return message
  }

  if (type === 'command_result') {
    const commandResultPayload = decodeCommandResultPayload(payloadValue)
    const message = {
      version,
      type,
      sessionId,
      commandId,
      requestId,
      seq,
      payload: commandResultPayload,
    } as ServerMessage
    return message
  }

  if (type === 'create_session_result' || type === 'stop_session_result') {
    if (commandId.length === 0 || requestId.length > 0 || seq !== 0) {
      fail('invalid management correlation fields')
    }
    const managementPayload = decodeManagementResultPayload(payloadValue, type === 'create_session_result', sessionId)
    const message = {
      version,
      type,
      sessionId,
      commandId,
      requestId,
      seq,
      payload: managementPayload,
    } as ServerMessage
    return message
  }

  const errorPayload = decodeErrorPayload(payloadValue)
  const message = {
    version,
    type,
    sessionId,
    commandId,
    requestId,
    seq,
    payload: errorPayload,
  } as ServerMessage
  return message
}
