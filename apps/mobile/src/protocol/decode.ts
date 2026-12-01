import type {
  CommandResultPayload,
  ContentBlock,
  DomainEvent,
  TurnProgress,
  SessionDiagnostic,
  ErrorInfo,
  ErrorPayload,
  EventKind,
  EventPayload,
  InputSource,
  MessageType,
  ManagementResultPayload,
  PendingAction,
  Question,
  QuestionInputType,
  QuestionOption,
  QueuedRequest,
  ResolvedAnswer,
  ServerMessage,
  SessionSnapshot,
  SessionStatus,
  SnapshotPayload,
  SubagentTask,
  ToolClass,
  ToolDetail,
  TurnSnapshot,
  TurnStatus,
  PermissionMode,
  UnsupportedCode,
  UnsupportedPayload,
} from './types'
import { parsePairingJson } from './pairing'
import {
  ASK_USER_QUESTION_TOOL_NAME,
  MAX_TEXT_BYTES,
  PROTOCOL_VERSION,
  TOOL_DETAIL_PROTOCOL_VERSION,
  SUBAGENT_PROTOCOL_VERSION,
  MESSAGE_TIME_PROTOCOL_VERSION,
  STEER_PENDING_PROTOCOL_VERSION,
  SERVER_TO_CLIENT_TYPES,
} from './types'

// 不可信网络 JSON 的运行时严格解码。TypeScript 类型不能替代校验：
// 未知版本、未知类型、方向不符或错误结构一律抛错，由调用方终止当前连接。

const SESSION_STATUSES: ReadonlySet<string> = new Set([
  'starting',
  'ready',
  'stopped',
  'failed',
])

const TURN_STATUSES: ReadonlySet<string> = new Set([
  'idle',
  'running',
  'waiting',
  'completed',
  'cancelled',
  'failed',
])
const PERMISSION_MODES: ReadonlySet<string> = new Set(['default', 'acceptEdits', 'plan', 'bypassPermissions'])

const INPUT_SOURCES: ReadonlySet<string> = new Set(['terminal', 'mobile'])

const EVENT_KINDS: ReadonlySet<string> = new Set([
 'queue_changed',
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
  'subagent_task',
  'action_required',
  'action_resolved',
  'permission_mode_changed',
])

// unsupported 不是第四类 block，也不是事件 kind：它走独立 envelope（B2 §4.4）。
const BLOCK_KINDS: ReadonlySet<string> = new Set(['thinking', 'tool_use', 'tool_result'])

const TOOL_CLASSES: ReadonlySet<string> = new Set(['builtin', 'mcp'])

const ACTION_KINDS: ReadonlySet<string> = new Set(['tool_approval', 'ask_user_question'])

const QUESTION_INPUT_TYPES: ReadonlySet<string> = new Set(['choice', 'text'])

const UNSUPPORTED_CODES: ReadonlySet<string> = new Set([
  'unknown_block',
  'unknown_subtype',
  'concurrent_action',
  'text_input_disabled',
])

class DecodeError extends Error {}

function fail(reason: string): never {
  throw new DecodeError(`protocol decode error: ${reason}`)
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function requireString(container: Record<string, unknown>, key: string): string {
  const value = container[key]
  if (typeof value !== 'string') fail(`field ${key} must be a string`)
  return value
}

function requireNonNegativeInteger(
  container: Record<string, unknown>,
  key: string,
): number {
  const value = container[key]
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    fail(`field ${key} must be a non-negative integer`)
  }
  return value
}

// 事件按 kind 部分携带字段：text_delta 只带 text、session_started 只带
// sessionStatus 等，其余枚举字段在线上为空字符串（Go 零值）。
// requireEnum 允许空；requireNonEmptyEnum 用于 kind 等必须存在的枚举。
function requireEnum<T extends string>(
  container: Record<string, unknown>,
  key: string,
  allowed: ReadonlySet<string>,
): T | '' {
  const value = requireString(container, key)
  if (value !== '' && !allowed.has(value)) fail(`field ${key} has unknown value`)
  return value as T | ''
}

function requireNonEmptyEnum<T extends string>(
  container: Record<string, unknown>,
  key: string,
  allowed: ReadonlySet<string>,
): T {
  const value = requireString(container, key)
  if (value === '' || !allowed.has(value)) fail(`field ${key} has unknown value`)
  return value as T
}

function requireObject(
  container: Record<string, unknown>,
  key: string,
): Record<string, unknown> {
  const value = container[key]
  if (!isObject(value)) fail(`field ${key} must be an object`)
  return value
}

function requireNonEmptyString(container: Record<string, unknown>, key: string): string {
  const value = requireString(container, key)
  if (value === '') fail(`field ${key} must not be empty`)
  return value
}

function requireBoolean(container: Record<string, unknown>, key: string): boolean {
  const value = container[key]
  if (typeof value !== 'boolean') fail(`field ${key} must be a boolean`)
  return value
}

// Go 侧对空字符串字段使用 omitempty，缺省即空串；但字段存在时类型必须正确。
function optionalString(container: Record<string, unknown>, key: string): string {
  const value = container[key]
  if (value === undefined) return ''
  if (typeof value !== 'string') fail(`field ${key} must be a string`)
  return value
}

// 结构化子对象按 kind 携带互不相交的字段子集：多余字段说明对端契约不一致，
// 或试图透传越界数据（如工具原始 input），一律拒绝而不是静默丢弃。
function rejectUnknownKeys(
  value: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  label: string,
): void {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) fail(`${label} has unexpected field`)
  }
}

function decodeErrorInfo(value: unknown): ErrorInfo | null {
  if (value === null) return null
  if (!isObject(value)) fail('error must be an object or null')
  return {
    code: requireString(value, 'code'),
    message: requireString(value, 'message'),
  }
}

const THINKING_BLOCK_KEYS: ReadonlySet<string> = new Set(['id', 'kind', 'thinking'])
const TOOL_USE_BLOCK_KEYS: ReadonlySet<string> = new Set([
  'id',
  'kind',
  'toolUseId',
  'toolClass',
  'toolName',
  'mcpServer',
  'preview', 'titleSummary',
  'parentToolUseId', 'detailAvailable',
])
const TOOL_RESULT_BLOCK_KEYS: ReadonlySet<string> = new Set([
  'output', 'truncated',
  'id',
  'kind',
  'toolUseId',
  'isError',
  'parentToolUseId', 'detailAvailable',
])

// 结构化内容块（B2 §4.1）：只解码展示所需字段，不接受工具参数或结果正文。
function decodeToolOutput(value: Record<string, unknown>): { output?: string; truncated?: boolean } {
  const output = optionalString(value, 'output')
  if (new TextEncoder().encode(output).length > 16384) fail('tool output exceeds limit')
  const truncated = value.truncated === undefined ? false : requireBoolean(value, 'truncated')
  return { ...(output === '' ? {} : { output }), ...(truncated ? { truncated } : {}) }
}

function validBoundedLabel(value: string, maxBytes: number): boolean {
  return new TextEncoder().encode(value).length <= maxBytes && !/\p{Cc}/u.test(value)
}

function decodeModel(value: Record<string, unknown>, version: number): { model?: string } {
  if (value.model === undefined) return {}
  const model = requireNonEmptyString(value, 'model')
  if (version < TOOL_DETAIL_PROTOCOL_VERSION || !validBoundedLabel(model, 128)) fail('invalid reply model')
  return { model }
}

function decodeToolMetadata(value: Record<string, unknown>, version: number) {
  const toolUseId = requireNonEmptyString(value, 'toolUseId')
  if (value.parentToolUseId === undefined && value.detailAvailable === undefined) return { toolUseId }
  if (version < TOOL_DETAIL_PROTOCOL_VERSION || !validBoundedLabel(toolUseId, 256)) fail('invalid tool metadata')
  const parent = value.parentToolUseId === undefined ? '' : requireNonEmptyString(value, 'parentToolUseId')
  if (parent === toolUseId || !validBoundedLabel(parent, 256)) fail('invalid parent tool')
  const detailAvailable = value.detailAvailable === undefined ? false : requireBoolean(value, 'detailAvailable')
  return { toolUseId, ...(parent ? { parentToolUseId: parent } : {}), ...(detailAvailable ? { detailAvailable } : {}) }
}

function decodeContentBlock(value: unknown, version: number): ContentBlock {
  if (!isObject(value)) fail('block must be an object')
  const id = requireNonEmptyString(value, 'id')
  const kind = requireNonEmptyEnum<ContentBlock['kind']>(value, 'kind', BLOCK_KINDS)
  switch (kind) {
    case 'thinking':
      rejectUnknownKeys(value, THINKING_BLOCK_KEYS, 'thinking block')
      return { id, kind, thinking: requireString(value, 'thinking') }
    case 'tool_use': {
      rejectUnknownKeys(value, TOOL_USE_BLOCK_KEYS, 'tool_use block')
      const toolClass = requireNonEmptyEnum<ToolClass>(value, 'toolClass', TOOL_CLASSES)
      const mcpServer = optionalString(value, 'mcpServer')
      // 内置工具没有 MCP 服务器；MCP 工具必须标明来源，否则界面无法区分。
      if (toolClass === 'builtin' && mcpServer !== '') fail('builtin tool must not carry mcpServer')
      if (toolClass === 'mcp' && mcpServer === '') fail('mcp tool must carry mcpServer')
      const titleSummary = optionalString(value, 'titleSummary')
      if (value.titleSummary !== undefined && (version < TOOL_DETAIL_PROTOCOL_VERSION || toolClass !== 'builtin' ||
        [...titleSummary].length > 160 || !validBoundedLabel(titleSummary, 640))) fail('invalid tool title summary')
      const preview = optionalString(value, 'preview')
      return {
        id,
        kind,
        ...decodeToolMetadata(value, version),
        toolClass,
        toolName: requireNonEmptyString(value, 'toolName'),
        mcpServer,
        ...(titleSummary ? { titleSummary } : {}),
        ...(preview === '' ? {} : { preview }),
      }
    }
    case 'tool_result':
      rejectUnknownKeys(value, TOOL_RESULT_BLOCK_KEYS, 'tool_result block')
      if (version >= TOOL_DETAIL_PROTOCOL_VERSION && (value.output !== undefined || value.truncated !== undefined)) fail('inline tool output is unavailable in v13')
      return {
        id,
        kind,
        ...decodeToolMetadata(value, version),
        isError: requireBoolean(value, 'isError'),
        ...decodeToolOutput(value),
      }
  }
}

const OPTION_KEYS: ReadonlySet<string> = new Set(['label', 'description'])
const QUESTION_KEYS: ReadonlySet<string> = new Set([
  'questionId',
  'header',
  'question',
  'inputType',
  'multiSelect',
  'options',
])

function decodeQuestionOption(value: unknown): QuestionOption {
  if (!isObject(value)) fail('question option must be an object')
  rejectUnknownKeys(value, OPTION_KEYS, 'question option')
  return {
    // label 是提交答案时的取值，空标签无法回传。
    label: requireNonEmptyString(value, 'label'),
    description: optionalString(value, 'description'),
  }
}

function decodeQuestions(value: unknown): Question[] {
  if (!Array.isArray(value) || value.length === 0) fail('questions must be a non-empty array')
  const questions: Question[] = []
  const seen = new Set<string>()
  for (const item of value) {
    if (!isObject(item)) fail('question must be an object')
    rejectUnknownKeys(item, QUESTION_KEYS, 'question')
    const questionId = requireNonEmptyString(item, 'questionId')
    // 答案按 questionId 寻址，重复 ID 无法回传。
    if (seen.has(questionId)) fail('duplicate questionId')
    seen.add(questionId)
    const inputType = requireNonEmptyEnum<QuestionInputType>(
      item,
      'inputType',
      QUESTION_INPUT_TYPES,
    )
    const multiSelect = requireBoolean(item, 'multiSelect')
    const rawOptions = item.options
    let options: QuestionOption[] = []
    if (rawOptions !== undefined && rawOptions !== null) {
      if (!Array.isArray(rawOptions)) fail('options must be an array')
      options = rawOptions.map(decodeQuestionOption)
    }
    if (inputType === 'choice' && options.length === 0) fail('choice question requires options')
    if (inputType === 'text' && options.length > 0) fail('text question must not carry options')
    if (inputType === 'text' && multiSelect) fail('text question must not be multi-select')
    questions.push({
      questionId,
      header: requireString(item, 'header'),
      question: requireString(item, 'question'),
      inputType,
      multiSelect,
      options,
    })
  }
  return questions
}

const APPROVAL_KEYS: ReadonlySet<string> = new Set([
  'actionId',
  'requestId',
  'kind',
  'toolName',
  'preview',
  'allowSessionAvailable',
])
const QUESTION_ACTION_KEYS: ReadonlySet<string> = new Set([
  'actionId',
  'requestId',
  'kind',
  'toolName',
  'allowSessionAvailable',
  'questions',
])

// 待处理事项（B2 §4.2）：两种形态的字段子集互不相交，且必须归属同一个 Turn。
function decodePendingAction(value: unknown, requestId: string): PendingAction {
  if (!isObject(value)) fail('pendingAction must be an object')
  const kind = requireNonEmptyEnum<PendingAction['kind']>(value, 'kind', ACTION_KINDS)
  const actionId = requireNonEmptyString(value, 'actionId')
  const actionRequestId = requireNonEmptyString(value, 'requestId')
  if (actionRequestId !== requestId) fail('pendingAction requestId does not match the turn')
  const allowSessionAvailable = requireBoolean(value, 'allowSessionAvailable')
  if (kind === 'tool_approval') {
    rejectUnknownKeys(value, APPROVAL_KEYS, 'tool_approval action')
    return {
      actionId,
      requestId: actionRequestId,
      kind,
      toolName: requireNonEmptyString(value, 'toolName'),
      // 白名单未命中时服务端不下发预览，客户端不得自行拼接。
      preview: optionalString(value, 'preview'),
      allowSessionAvailable,
    }
  }
  rejectUnknownKeys(value, QUESTION_ACTION_KEYS, 'ask_user_question action')
  if (requireString(value, 'toolName') !== ASK_USER_QUESTION_TOOL_NAME) {
    fail('ask_user_question action has unexpected toolName')
  }
  return {
    actionId,
    requestId: actionRequestId,
    kind,
    toolName: ASK_USER_QUESTION_TOOL_NAME,
    allowSessionAvailable,
    questions: decodeQuestions(value.questions),
  }
}

function decodeOptionalPendingAction(
  value: unknown,
  requestId: string,
): PendingAction | null {
  if (value === null || value === undefined) return null
  return decodePendingAction(value, requestId)
}

const QUEUED_REQUEST_KEYS: ReadonlySet<string> = new Set(['requestId', 'source', 'preview'])

const RESOLVED_ANSWER_KEYS: ReadonlySet<string> = new Set([
  'questionId',
  'header',
  'question',
  'values',
])

// action_resolved 回带的已校验答案（D52）：服务端只在回答型事项上携带它，
// 权限决议不带。每项必须能定位到具体问题并带至少一个非空白取值。
function decodeResolvedAnswers(value: unknown): ResolvedAnswer[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) fail('answers must be an array')
  const answers: ResolvedAnswer[] = []
  const seen = new Set<string>()
  for (const item of value) {
    if (!isObject(item)) fail('answer must be an object')
    rejectUnknownKeys(item, RESOLVED_ANSWER_KEYS, 'resolved answer')
    const questionId = requireNonEmptyString(item, 'questionId')
    if (seen.has(questionId)) fail('duplicate answered questionId')
    seen.add(questionId)
    const rawValues = item.values
    if (!Array.isArray(rawValues) || rawValues.length === 0) {
      fail('answer values must be a non-empty array')
    }
    const values = rawValues.map((entry) => {
      if (typeof entry !== 'string' || entry.trim() === '') fail('blank answer value')
      return entry
    })
    answers.push({
      questionId,
      header: optionalString(item, 'header'),
      question: requireNonEmptyString(item, 'question'),
      values,
    })
  }
  return answers
}

// 排队输入（B2 §4.3）：Go 侧 QueuedRequests 无 omitempty，空队列在线上是 null，
// 但字段本身必须存在，缺失说明对端不是 B2 服务端。
function decodeQueuedRequests(container: Record<string, unknown>): QueuedRequest[] {
  if (!('queuedRequests' in container)) fail('field queuedRequests is required')
  const value = container.queuedRequests
  if (value === null) return []
  if (!Array.isArray(value)) fail('field queuedRequests must be an array or null')
  return value.map((item) => {
    if (!isObject(item)) fail('queued request must be an object')
    rejectUnknownKeys(item, QUEUED_REQUEST_KEYS, 'queued request')
    return {
      requestId: requireNonEmptyString(item, 'requestId'),
      source: requireNonEmptyEnum<InputSource>(item, 'source', INPUT_SOURCES),
      preview: optionalString(item, 'preview'),
    }
  })
}

function decodeTurnSnapshot(value: unknown): TurnSnapshot {
  if (!isObject(value)) fail('turn must be an object')
  const requestId = requireString(value, 'requestId')
  const turn: TurnSnapshot = {
    status: requireNonEmptyEnum<TurnStatus>(value, 'status', TURN_STATUSES),
    requestId,
    // A5.2：首轮前尚无任何 Turn，source 在线上为空串（Go 零值）。
    source: requireEnum<InputSource>(value, 'source', INPUT_SOURCES),
    message: requireString(value, 'message'),
    error: decodeErrorInfo(value.error),
    pendingAction: decodeOptionalPendingAction(value.pendingAction, requestId),
  }
  // 服务端对 Turn 同时赋值 requestId 与 source（internal/session
  // applyNextInput），因此已有 Turn 时 source 不得为空。
  if (turn.source === '' && turn.requestId !== '') {
    fail('turn source is required once a turn exists')
  }
  // 不变量（B2 §4.2）：有待处理事项的 Turn 必然处于 waiting。
  if (turn.pendingAction !== null && turn.status !== 'waiting') {
    fail('pendingAction requires a waiting turn')
  }
  return turn
}

function displayField(value: Record<string, unknown>, key: string, version: number): string | undefined {
  const raw = value[key]
  if (raw === undefined) return undefined
  if (version < 3 || typeof raw !== 'string' || raw.length === 0) {
    fail(`invalid ${key} display field`)
  }
  if (key === 'projectCwd' && raw.length > 4096) fail('project cwd is too long')
  if (key === 'sessionTitle' && [...raw].length > 80) fail('session title is too long')
  if (key.endsWith('At') && (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(raw) || Number.isNaN(Date.parse(raw)))) fail(`invalid ${key} timestamp`)
  return raw
}

export function isMessageTimestamp(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 30 &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(value) && Number.isFinite(Date.parse(value))
}

function messageTimestamp(value: unknown, version: number, allowed: boolean): string | undefined {
  if (value === undefined) return undefined
  if (!allowed || version < MESSAGE_TIME_PROTOCOL_VERSION || !isMessageTimestamp(value)) fail('invalid message timestamp')
  return value
}

function decodeProgress(value: unknown): TurnProgress {
 if (!isObject(value)) fail('invalid progress')
 const phase = requireNonEmptyEnum<TurnProgress['phase']>(value, 'phase', new Set(['waiting','working','thinking','writing','tool','subtask','compacting','requesting','retrying','waiting_followup','tool_result','subtask_result']))
 const startedAt = requireNonNegativeInteger(value, 'startedAt'), updatedAt = requireNonNegativeInteger(value, 'updatedAt'), outputTokens = requireNonNegativeInteger(value, 'outputTokens')
 if (startedAt === 0 || updatedAt < startedAt || outputTokens > 1000000000 || typeof value.tokensKnown !== 'boolean' || typeof value.tokensEstimated !== 'boolean') fail('invalid progress metadata')
 const toolName = value.toolName
 if (toolName !== undefined && (phase !== 'tool' || typeof toolName !== 'string' || !/^[a-zA-Z0-9_:.@/-]{1,128}$/.test(toolName))) fail('invalid tool name')
 return { phase, startedAt, updatedAt, outputTokens, tokensKnown: value.tokensKnown, tokensEstimated: value.tokensEstimated, ...(toolName !== undefined ? { toolName: toolName as string } : {}) }
}
function decodeDiagnostic(value: unknown): SessionDiagnostic {
 if (!isObject(value)) fail('invalid diagnostic')
 const code = requireNonEmptyEnum<SessionDiagnostic['code']>(value, 'code', new Set(['api_retry','query_failed','receive_failed','response_incomplete','assistant_error','result_error','turn_failed','tool_failed']))
 const result: SessionDiagnostic = { code }
 for (const key of ['httpStatus','attempt','maxAttempts','retryDelayMs'] as const) {
  if (value[key] === undefined) continue
  const n = requireNonNegativeInteger(value, key)
  if ((key === 'httpStatus' && n !== 0 && (n < 100 || n > 599)) || n > (key === 'retryDelayMs' ? 86400000 : key === 'httpStatus' ? 599 : 1000000)) fail('invalid diagnostic number')
  result[key] = n
 }
 return result
}
function decodeSubagentTask(value: unknown, version: number, snapshot: boolean): SubagentTask {
  if (version < SUBAGENT_PROTOCOL_VERSION || !isObject(value)) fail('invalid subagent task')
  rejectUnknownKeys(value, new Set(['requestId', 'toolUseId', 'status', 'summary', ...(snapshot ? ['blocks'] : [])]), 'subagent task')
  const requestId = requireNonEmptyString(value, 'requestId')
  const toolUseId = requireNonEmptyString(value, 'toolUseId')
  const summary = optionalString(value, 'summary')
  if (!validBoundedLabel(requestId, 256) || !validBoundedLabel(toolUseId, 256) ||
    [...summary].length > 160 || !validBoundedLabel(summary, 640)) fail('invalid subagent metadata')
  const status = requireNonEmptyEnum<SubagentTask['status']>(value, 'status', new Set(['running', 'completed', 'failed', 'cancelled']))
  const task: SubagentTask = { requestId, toolUseId, status, ...(summary ? { summary } : {}) }
  if (value.blocks !== undefined) {
    if (!Array.isArray(value.blocks) || value.blocks.length > 24) fail('invalid subagent blocks')
    const seen = new Set<string>()
    task.blocks = value.blocks.map(raw => {
      const block = decodeContentBlock(raw, version)
      if (block.kind === 'thinking' || block.parentToolUseId !== toolUseId) return fail('invalid subagent tool block')
      const key = JSON.stringify([block.kind, block.toolUseId])
      if (seen.has(key)) fail('duplicate subagent block')
      seen.add(key)
      return block
    })
  }
  return task
}

function decodeSessionSnapshot(value: unknown, version: number): SessionSnapshot {
  if (!isObject(value)) fail('snapshot must be an object')
  const snapshot: SessionSnapshot = {
    sessionId: requireString(value, 'sessionId'),
    sessionStatus: requireNonEmptyEnum<SessionStatus>(value, 'sessionStatus', SESSION_STATUSES),
    sessionError: decodeErrorInfo(value.sessionError),
    seq: requireNonNegativeInteger(value, 'seq'),
    turn: decodeTurnSnapshot(value.turn),
    queueDepth: requireNonNegativeInteger(value, 'queueDepth'),
    queuedRequests: decodeQueuedRequests(value),
    permissionMode: (() => {
      const raw = optionalString(value, 'permissionMode')
      if (raw === '') return 'default'
      if (!PERMISSION_MODES.has(raw)) fail('field permissionMode has unknown value')
      return raw as PermissionMode
    })(),
  }
  if (value.steeringRequests !== undefined) {
    if (version < STEER_PENDING_PROTOCOL_VERSION || !Array.isArray(value.steeringRequests) || value.steeringRequests.length > 32) fail('invalid steering snapshot')
    const requests = decodeQueuedRequests({ queuedRequests: value.steeringRequests })
    if (new Set(requests.map(item => item.requestId)).size !== requests.length ||
        requests.some(item => !validSteeringRequest(item.requestId, item.preview))) fail('invalid steering request')
    snapshot.steeringRequests = requests
  }
  if (value.subagentTasks !== undefined) {
    if (version < SUBAGENT_PROTOCOL_VERSION || !Array.isArray(value.subagentTasks) || value.subagentTasks.length > 16) fail('invalid subagent snapshot')
    snapshot.subagentTasks = value.subagentTasks.map(task => decodeSubagentTask(task, version, true))
    if (new Set(snapshot.subagentTasks.map(task => JSON.stringify([task.requestId, task.toolUseId]))).size !== snapshot.subagentTasks.length) fail('duplicate subagent task')
  }
  if (value.canSteerQueue !== undefined) {
    if (version < 8 || typeof value.canSteerQueue !== 'boolean') fail('invalid queue steering capability')
    snapshot.canSteerQueue = value.canSteerQueue
  }
  for (const key of ['projectCwd', 'sessionTitle', 'createdAt', 'lastActivityAt'] as const) {
    const field = displayField(value, key, version)
    if (field !== undefined) snapshot[key] = field
  }
  // queueDepth 与列表长度恒等（B2 §4.3）：不一致说明快照自相矛盾。
  const rawTurn = requireObject(value, 'turn')
  for (const key of ['inputAt', 'replyAt'] as const) {
    const timestamp = messageTimestamp(rawTurn[key], version, snapshot.turn.requestId !== '')
    if (timestamp !== undefined) snapshot.turn[key] = timestamp
  }
  if (rawTurn.display !== undefined) {
    const display = rawTurn.display
    if (version < 9 || !snapshot.turn.requestId || !isObject(display) || !Array.isArray(display.items) || display.items.length > 512 || typeof display.truncated !== 'boolean' || new TextEncoder().encode(JSON.stringify(display)).length > 512 * 1024) fail('invalid turn display')
    rejectUnknownKeys(display, new Set(['items', 'truncated']), 'turn display')
    const items = display.items.map((item: unknown) => {
      if (!isObject(item)) return fail('invalid turn display item')
      rejectUnknownKeys(item, new Set(['text', 'block', 'model', 'messageAt']), 'turn display item')
      const messageAt = messageTimestamp(item.messageAt, version, item.block === undefined)
      if (typeof item.text === 'string' && item.text !== '' && item.block === undefined) return { text: item.text, ...decodeModel(item, version), ...(messageAt ? { messageAt } : {}) }
      if (item.text === undefined && item.model === undefined && item.block !== undefined) return { block: decodeContentBlock(item.block, version) }
      return fail('invalid turn display item')
    })
    snapshot.turn.display = { items, truncated: display.truncated }
  }
  if (rawTurn.inputText !== undefined) {
    if (version < 7 || typeof rawTurn.inputText !== 'string' || rawTurn.inputText === '' || new TextEncoder().encode(rawTurn.inputText).length > MAX_TEXT_BYTES || !snapshot.turn.requestId || snapshot.turn.status === 'idle' || (version < 11 && !['running', 'waiting'].includes(snapshot.turn.status))) fail('invalid current input')
    snapshot.turn.inputText = rawTurn.inputText
  }
  if (rawTurn.progress !== undefined) {
   if (version < 5 || snapshot.turn.requestId === '' || !['running','waiting'].includes(snapshot.turn.status)) fail('unexpected snapshot progress')
   snapshot.turn.progress = decodeProgress(rawTurn.progress)
  }
  if (snapshot.queueDepth !== snapshot.queuedRequests.length) {
    fail('queueDepth does not match queuedRequests')
  }
  return snapshot
}

function decodeSnapshotPayload(value: unknown, version: number): SnapshotPayload {
  if (!isObject(value)) fail('snapshot payload must be an object')
  return {
    connectionStatus: requireString(value, 'connectionStatus'),
    snapshot: decodeSessionSnapshot(value.snapshot, version),
  }
}

function decodeEventPayload(value: unknown, version: number): EventPayload {
  if (!isObject(value)) fail('event payload must be an object')
  const event = requireObject(value, 'event')
  const kind = requireNonEmptyEnum<EventKind>(event, 'kind', EVENT_KINDS)
  const requestId = requireString(event, 'requestId')
  // unsupported 只走自己的 envelope（B2 §4.4）：事件不得携带通知码。
  if (optionalString(event, 'code') !== '') fail('event must not carry an unsupported code')

  // block 只属于 content_block，pendingAction 只属于 action_required；互相串位
  // 意味着对端实现与契约不一致。
  const rawBlock = event.block
  const rawAction = event.pendingAction
  if (kind === 'content_block') {
    if (rawBlock === undefined || rawBlock === null) fail('content_block event requires block')
  } else if (rawBlock !== undefined && rawBlock !== null) {
    fail('unexpected event block')
  }
  if (kind === 'action_required') {
    if (rawAction === undefined || rawAction === null) {
      fail('action_required event requires pendingAction')
    }
  } else if (rawAction !== undefined && rawAction !== null) {
    fail('unexpected event pendingAction')
  }
  // 答案只属于 action_resolved（D52）。
  const rawAnswers = event.answers
  if (kind !== 'action_resolved' && rawAnswers !== undefined && rawAnswers !== null) {
    fail('unexpected event answers')
  }

  // kind 必须非空且合法；其余枚举按 kind 语义可为空（服务端零值序列化）。
  const domainEvent: DomainEvent = {
    seq: requireNonNegativeInteger(event, 'seq'),
    kind,
    sessionId: requireString(event, 'sessionId'),
    requestId,
    source: requireEnum<InputSource>(event, 'source', INPUT_SOURCES),
    text: requireString(event, 'text'),
    ...decodeModel(event, version),
    sessionStatus: requireEnum<SessionStatus>(event, 'sessionStatus', SESSION_STATUSES),
    turnStatus: requireEnum<TurnStatus>(event, 'turnStatus', TURN_STATUSES),
    error: decodeErrorInfo(event.error),
  }
  if (event.model !== undefined && kind !== 'text_delta') fail('unexpected reply model')
  if (event.images !== undefined || event.imagesOmitted !== undefined) {
    if (version < 8 || kind !== 'turn_started' || domainEvent.source !== 'terminal') fail('invalid display images')
    if (event.imagesOmitted !== undefined) {
      if (!Number.isInteger(event.imagesOmitted) || (event.imagesOmitted as number) < 1 || (event.imagesOmitted as number) > 1024) fail('invalid omitted images')
      domainEvent.imagesOmitted = event.imagesOmitted as number
    }
    if (event.images !== undefined) {
      if (!Array.isArray(event.images) || event.images.length < 1 || event.images.length > 4) fail('invalid images')
      let total = 0
      domainEvent.images = event.images.map((item: unknown) => {
        if (!isObject(item) || typeof item.name !== 'string' || !/^image-[1-4]$/.test(item.name) || typeof item.mediaType !== 'string' || !['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(item.mediaType) || typeof item.data !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(item.data) || item.data.length % 4 !== 0) fail('invalid image')
        const size = item.data.length / 4 * 3 - (item.data.endsWith('==') ? 2 : item.data.endsWith('=') ? 1 : 0)
        total += size
        if (size < 1 || size > 4 * 1024 * 1024 || total > 8 * 1024 * 1024) fail('image too large')
        return { name: item.name, mediaType: item.mediaType, data: item.data }
      })
    }
  }
  if (kind === 'subagent_task') {
    const task = decodeSubagentTask(event.subagentTask, version, false)
    if (task.requestId !== requestId || domainEvent.source || domainEvent.turnStatus || domainEvent.sessionStatus ||
        domainEvent.error || event.permissionMode !== undefined || event.sessionTitle !== undefined || event.lastActivityAt !== undefined) fail('invalid subagent update')
    domainEvent.subagentTask = task
  } else if (event.subagentTask !== undefined) fail('unexpected subagent task')
  if (kind === 'queue_changed') {
    if (version < 8 || !Array.isArray(event.queue) || event.queue.length > 256 || requestId !== '' || domainEvent.source !== '' || domainEvent.text !== '' || domainEvent.turnStatus !== '' || domainEvent.sessionStatus !== '' || domainEvent.error !== null) fail('invalid queue update')
    domainEvent.queue = decodeQueuedRequests({ queuedRequests: event.queue })
    if (new Set(domainEvent.queue.map(item => item.requestId)).size !== domainEvent.queue.length) fail('duplicate queue request')
  } else if (event.queue !== undefined) fail('unexpected queue')
  for (const key of ['sessionTitle', 'lastActivityAt'] as const) {
    const field = displayField(event, key, version)
    if (field !== undefined) domainEvent[key] = field
  }
  if (domainEvent.sessionTitle !== undefined && kind !== 'turn_started') fail('title requires turn_started')
  if (kind === 'content_block') {
    domainEvent.block = decodeContentBlock(rawBlock, version)
    if (version < 4 && domainEvent.block.kind === 'tool_result' && (domainEvent.block.output !== undefined || domainEvent.block.truncated)) fail('tool output requires v4')
  }
  if (kind === 'action_required') {
    domainEvent.pendingAction = decodePendingAction(rawAction, requestId)
  }
  if (kind === 'action_resolved') {
    const answers = decodeResolvedAnswers(rawAnswers)
    if (answers.length > 0) domainEvent.answers = answers
  }
  const messageAt = messageTimestamp(event.messageAt, version,
    kind === 'turn_started' || kind === 'input_steered' || kind === 'text_delta' || (kind === 'action_resolved' && !!domainEvent.answers?.length))
  if (messageAt !== undefined) domainEvent.messageAt = messageAt
  if (kind === 'permission_mode_changed') {
    const rawMode = requireNonEmptyString(event, 'permissionMode')
    if (!PERMISSION_MODES.has(rawMode)) fail('invalid permission mode event')
    domainEvent.permissionMode = rawMode as PermissionMode
  }
  if (event.progress !== undefined || kind === 'turn_progress') {
   if (version < 5 || kind !== 'turn_progress') fail('unexpected progress')
   domainEvent.progress = decodeProgress(event.progress)
  }
  if (event.diagnostic !== undefined || kind === 'session_diagnostic') {
   if (version < 5 || kind !== 'session_diagnostic') fail('unexpected diagnostic')
   domainEvent.diagnostic = decodeDiagnostic(event.diagnostic)
  }
  if ((kind === 'turn_progress' || kind === 'session_diagnostic') && (requestId === '' || domainEvent.turnStatus !== '' || domainEvent.sessionStatus !== '' || domainEvent.error !== null)) fail('invalid observation event')
  if (version < STEER_PENDING_PROTOCOL_VERSION && kind === 'input_steer_pending') fail('pending steering requires v16')
  if (version < 12 && kind === 'input_steered') fail('steered input requires v12')
  validateEventSemantics(domainEvent)
  return { event: domainEvent }
}

// kind 级事件语义（A5.1 设计 §4.1/§9、B2 §4.1/§4.2）：turn_started 必须携带
// 非空、不超 MaxPromptBytes 的输入正文和 running 状态；text_delta 必须有增量；
// content_block / action_required 必须归属具体 Turn；其他 kind 不得携带正文。
// 错误信息不包含正文本身。
function validSteeringRequest(requestId: string, preview: string): boolean {
  return requestId !== '' && new TextEncoder().encode(requestId).length <= 256 && Array.from(preview).length <= 200
}

function validateEventSemantics(event: DomainEvent): void {
  if (event.kind === 'input_steer_pending') {
    if (!validSteeringRequest(event.requestId, event.text) || !event.source || event.turnStatus || event.sessionStatus || event.error || event.permissionMode || event.lastActivityAt) fail('invalid pending steering')
    return
  }
  if (event.kind === 'input_steered') {
    if (!event.requestId || !event.source || !event.text || event.turnStatus || event.sessionStatus || event.error || new TextEncoder().encode(event.text).length > MAX_TEXT_BYTES) fail('invalid steered input')
    return
  }
  if (event.kind === 'turn_started') {
    if (
      event.requestId === '' ||
      event.source === '' ||
      event.text === '' ||
      event.turnStatus !== 'running' ||
      new TextEncoder().encode(event.text).length > MAX_TEXT_BYTES
    ) {
      fail('invalid turn_started event')
    }
    return
  }
  if (event.kind === 'text_delta') {
    if (event.text === '') fail('invalid text_delta event')
    return
  }
  if (event.kind === 'content_block') {
    if (event.requestId === '') fail('invalid content_block event')
  }
  if (event.kind === 'permission_mode_changed' && event.permissionMode === undefined) {
    fail('permission mode event requires permissionMode')
  }
  if (event.kind === 'action_required') {
    // 等待待处理事项的 Turn 必然处于 waiting（B2 §4.2）。
    if (event.requestId === '' || event.turnStatus !== 'waiting') {
      fail('invalid action_required event')
    }
  }
  if (event.text !== '') fail('unexpected event text')
}

function decodeCommandResultPayload(value: unknown): CommandResultPayload {
  if (!isObject(value)) fail('command_result payload must be an object')
  const accepted = value.accepted
  if (typeof accepted !== 'boolean') fail('field accepted must be a boolean')
  if (value.imageRefs !== undefined && (!accepted || !Array.isArray(value.imageRefs) || value.imageRefs.length > 4 || !value.imageRefs.every((ref: unknown) => typeof ref === 'string' && ref.length <= 128))) fail('invalid image references')
  return {
    accepted,
    ...(Array.isArray(value.imageRefs) && value.imageRefs.length <= 4 && value.imageRefs.every((ref: unknown) => typeof ref === 'string' && ref.length <= 128) ? { imageRefs: value.imageRefs as string[] } : {}),
    code: requireString(value, 'code'),
    message: requireString(value, 'message'),
  }
}

const MANAGEMENT_RESULT_KEYS: ReadonlySet<string> = new Set(['accepted', 'code', 'message', 'pairing'])

function decodeManagementResultPayload(value: unknown, create: boolean, sourceSessionId: string): ManagementResultPayload {
  if (!isObject(value)) fail('management result payload must be an object')
  rejectUnknownKeys(value, MANAGEMENT_RESULT_KEYS, 'management result')
  const accepted = requireBoolean(value, 'accepted')
  const code = requireString(value, 'code')
  const message = requireString(value, 'message')
  if (accepted) {
    if (code !== '' || message !== '') fail('accepted management result must not carry error')
    if (create) {
      const pairing = parsePairingJson(JSON.stringify(value.pairing), Date.now())
      if (!pairing.ok || pairing.value.sessionId === sourceSessionId) fail('invalid created pairing')
      return { accepted, code, message, pairing: pairing.value }
    }
    if (value.pairing !== undefined) fail('stop result must not carry pairing')
  } else if (code === '' || value.pairing !== undefined) {
    fail('invalid rejected management result')
  }
  return { accepted, code, message }
}

function decodeErrorPayload(value: unknown): ErrorPayload {
  if (!isObject(value)) fail('error payload must be an object')
  const payload: ErrorPayload = {
    code: requireString(value, 'code'),
    message: requireString(value, 'message'),
  }
  // 仅版本不匹配时携带（B2 §4.5）：客户端据此提示用户升级。
  if (value.expectedVersion !== undefined) {
    payload.expectedVersion = requireNonNegativeInteger(value, 'expectedVersion')
  }
  return payload
}

const UNSUPPORTED_PAYLOAD_KEYS: ReadonlySet<string> = new Set(['code'])

// 不支持通知（B2 §4.4）：只允许固定安全码，不透传任何原始 SDK 数据。
function decodeUnsupportedPayload(value: unknown): UnsupportedPayload {
  if (!isObject(value)) fail('unsupported payload must be an object')
  rejectUnknownKeys(value, UNSUPPORTED_PAYLOAD_KEYS, 'unsupported payload')
  return {
    code: requireNonEmptyEnum<UnsupportedCode>(value, 'code', UNSUPPORTED_CODES),
  }
}

// 解析服务端→客户端消息。任何不符合当前版本契约的内容都抛 DecodeError。
export function decodeServerMessage(text: string): ServerMessage {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    fail('message is not valid JSON')
  }
  if (!isObject(parsed)) fail('message must be an object')

  const version = parsed.version
  if (typeof version !== 'number' || !Number.isSafeInteger(version)) {
    fail('field version must be an integer')
  }
  if (version < PROTOCOL_VERSION || version > STEER_PENDING_PROTOCOL_VERSION) fail('unsupported protocol version')

  const type = requireString(parsed, 'type') as MessageType
  if (!SERVER_TO_CLIENT_TYPES.has(type)) {
    fail('unknown message type or wrong direction')
  }

  const payload = parsed.payload
  if (!isObject(payload)) fail('field payload must be an object')

  const envelope = {
    version,
    sessionId: requireString(parsed, 'sessionId'),
    commandId: requireString(parsed, 'commandId'),
    requestId: requireString(parsed, 'requestId'),
    seq: requireNonNegativeInteger(parsed, 'seq'),
  }

  switch (type) {
    case 'tool_detail_result': {
      rejectUnknownKeys(payload, new Set(['toolUseId', 'detail']), 'tool detail result')
      const toolUseId = requireNonEmptyString(payload, 'toolUseId')
      if (version < TOOL_DETAIL_PROTOCOL_VERSION || envelope.seq !== 0 || !envelope.sessionId ||
        [envelope.commandId, envelope.requestId, toolUseId].some(id => !id || !validBoundedLabel(id, 256))) fail('invalid tool detail result')
      if (payload.detail === undefined) return { ...envelope, type, payload: { toolUseId } }
      const raw = requireObject(payload, 'detail')
      rejectUnknownKeys(raw, new Set(['input', 'output', 'inputTruncated', 'outputTruncated']), 'tool detail')
      const input = raw.input === undefined ? '' : requireString(raw, 'input')
      const output = raw.output === undefined ? '' : requireString(raw, 'output')
      const encoder = new TextEncoder()
      if ((!input && !output) || encoder.encode(input).length > 32 * 1024 || encoder.encode(output).length > 96 * 1024) fail('tool detail exceeds limit')
      const detail: ToolDetail = { input, output }
      if (raw.inputTruncated !== undefined) detail.inputTruncated = requireBoolean(raw, 'inputTruncated')
      if (raw.outputTruncated !== undefined) detail.outputTruncated = requireBoolean(raw, 'outputTruncated')
      return { ...envelope, type, payload: { toolUseId, detail } }
    }
    case 'image_result': {
      if (version < 10 || envelope.commandId !== '' || envelope.requestId !== '' || envelope.seq !== 0 || typeof payload.ref !== 'string' || payload.ref.length > 128 || !payload.ref) fail('invalid image result')
      if (payload.image === undefined) return { ...envelope, type, payload: { ref: payload.ref } }
      const item = payload.image
      if (!isObject(item) || typeof item.name !== 'string' || item.name.length > 255 || typeof item.mediaType !== 'string' || !['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(item.mediaType) || typeof item.data !== 'string' || item.data.length > Math.ceil(4 * 1024 * 1024 / 3) * 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(item.data) || item.data.length % 4 !== 0) fail('invalid image')
      return { ...envelope, type, payload: { ref: payload.ref, image: { name: item.name, mediaType: item.mediaType, data: item.data } } }
    }
    case 'pong':
      if (version < 6 || envelope.commandId !== '' || envelope.requestId !== '' || envelope.seq !== 0) fail('invalid heartbeat fields')
      if (Object.keys(payload).length > 0) fail('payload must be empty')
      return { ...envelope, type, payload: {} }
    case 'hello_ack':
    case 'subscribed':
    case 'unsubscribed':
      if (Object.keys(payload).length > 0) fail('payload must be empty')
      return { ...envelope, type, payload: {} }
    case 'snapshot':
      {
        const decoded = decodeSnapshotPayload(payload, version)
        if (
          decoded.snapshot.sessionId !== envelope.sessionId ||
          decoded.snapshot.seq !== envelope.seq
        ) {
          fail('snapshot identity does not match envelope')
        }
        return { ...envelope, type, payload: decoded }
      }
    case 'event':
      {
        const decoded = decodeEventPayload(payload, version)
        if (
          decoded.event.sessionId !== envelope.sessionId ||
          decoded.event.requestId !== envelope.requestId ||
          decoded.event.seq !== envelope.seq
        ) {
          fail('event identity does not match envelope')
        }
        return { ...envelope, type, payload: decoded }
      }
    case 'command_result':
      return { ...envelope, type, payload: decodeCommandResultPayload(payload) }
    case 'create_session_result':
    case 'stop_session_result':
      if (envelope.commandId === '' || envelope.requestId !== '' || envelope.seq !== 0) {
        fail('invalid management correlation fields')
      }
      return { ...envelope, type, payload: decodeManagementResultPayload(payload, type === 'create_session_result', envelope.sessionId) }
    case 'unsupported':
      return { ...envelope, type, payload: decodeUnsupportedPayload(payload) }
    case 'error':
      return { ...envelope, type, payload: decodeErrorPayload(payload) }
    default:
      fail('unknown message type')
  }
}
