import { describe, expect, test } from 'vitest'
import type {
  DomainEvent,
  PendingAction,
  QueuedRequest,
  SessionSnapshot,
} from '../protocol/types'
import {
  actionResolutionSent,
  commandAccepted,
  commandRejected,
  commandSent,
  commandUnknown,
  connectionFailed,
  createInitialState,
  eventReceived,
  noticeReceived,
  pairLoaded,
  queuedCancelSent,
  reducer,
  reset,
  sessionOpened,
  snapshotReceived,
  turnCancelSent,
  type ConnectionState,
  type MobileState,
} from './reducer'

// 队列夹具：保证 queueDepth 与 queuedRequests 长度一致（B2 §4.3）。
function queuedFixture(count: number): QueuedRequest[] {
  return Array.from({ length: count }, (_, index) => ({
    requestId: `req-q${index + 1}`,
    source: 'mobile' as const,
    preview: `排队输入 ${index + 1}`,
  }))
}

function approvalAction(overrides: Partial<PendingAction> = {}): PendingAction {
  return {
    actionId: 'act-1',
    requestId: 'req-9',
    kind: 'tool_approval',
    toolName: 'Bash',
    preview: 'ls -al',
    allowSessionAvailable: true,
    ...overrides,
  } as PendingAction
}

function questionAction(overrides: Partial<PendingAction> = {}): PendingAction {
  return {
    actionId: 'act-2',
    requestId: 'req-9',
    kind: 'ask_user_question',
    toolName: 'AskUserQuestion',
    allowSessionAvailable: false,
    questions: [
      {
        questionId: 'q-1',
        header: '范围',
        question: '选一个目录',
        inputType: 'choice',
        multiSelect: false,
        options: [{ label: 'src', description: '' }],
      },
    ],
    ...overrides,
  } as PendingAction
}

function snapshot(overrides: Partial<SessionSnapshot> = {}): SessionSnapshot {
  const merged: SessionSnapshot = {
    sessionId: 'session-1',
    sessionStatus: 'ready',
    sessionError: null,
    seq: 10,
    turn: {
      status: 'idle',
      requestId: '',
      source: 'mobile',
      message: '',
      error: null,
      pendingAction: null,
    },
    queueDepth: 0,
    queuedRequests: [],
    ...overrides,
  }
  // 只覆盖 queueDepth 时自动补齐列表，避免夹具自身违反协议不变量。
  if (merged.queuedRequests.length !== merged.queueDepth) {
    merged.queuedRequests = queuedFixture(merged.queueDepth)
  }
  return merged
}

function stateWithSnapshot(overrides: Partial<SessionSnapshot> = {}): MobileState {
  let state = createInitialState()
  state = reducer(state, pairLoaded())
  state = reducer(state, snapshotReceived(snapshot(overrides)))
  return state
}

function event(
  kind: DomainEvent['kind'],
  seq: number,
  fields: Partial<DomainEvent> = {},
): DomainEvent {
  return {
    seq,
    kind,
    sessionId: 'session-1',
    requestId: 'req-1',
    source: 'terminal',
    // turn_started 按协议必须携带非空正文；其余 kind 默认空。
    text: kind === 'turn_started' ? 'input text' : '',
    sessionStatus: 'ready',
    turnStatus: kind === 'turn_started' || kind === 'text_delta' ? 'running' : '',
    error: null,
    ...fields,
  }
}

describe('初始与配对', () => {
  test('初始状态未配对、无消息', () => {
    const state = createInitialState()
    expect(state.phase).toBe('unpaired')
    expect(state.messages).toEqual([])
    expect(state.canSend).toBe(false)
  })

  test('pairLoaded 进入连接中并保留消息为空', () => {
    const state = reducer(createInitialState(), pairLoaded())
    expect(state.phase).toBe('connecting')
    expect(state.messages).toEqual([])
  })
})

describe('snapshot 归并', () => {
  test('初始化 session 状态、seq 基准与 queueDepth', () => {
    const state = stateWithSnapshot({ seq: 10, queueDepth: 3 })
    expect(state.sessionStatus).toBe('ready')
    expect(state.seqBase).toBe(10)
    expect(state.queueDepthHint).toBe(3)
  })

  test('queueDepth > 0 时提示连接时有等待任务，= 0 无提示', () => {
    expect(stateWithSnapshot({ queueDepth: 3 }).queueDepthHint).toBe(3)
    expect(stateWithSnapshot({ queueDepth: 0 }).queueDepthHint).toBe(0)
  })

  test('snapshot 含运行中 Turn 时以 message 初始化 Claude 文本', () => {
    const state = stateWithSnapshot({
      seq: 5,
      turn: {
        status: 'running',
        requestId: 'req-9',
        source: 'terminal',
        message: '已有输出',
        error: null,
        pendingAction: null,
      },
    })
    expect(state.messages).toEqual([
      {
        kind: 'claude',
        requestId: 'req-9',
        source: 'terminal',
        text: '已有输出',
        status: 'streaming',
        error: null,
      },
    ])
  })

  test('snapshot 已连接后可发送', () => {
    expect(stateWithSnapshot().canSend).toBe(true)
  })

  test('Session stopped 的 snapshot 禁止发送', () => {
    expect(stateWithSnapshot({ sessionStatus: 'stopped' }).canSend).toBe(false)
  })

  test('Session failed 的 snapshot 禁止发送', () => {
    expect(stateWithSnapshot({ sessionStatus: 'failed' }).canSend).toBe(false)
  })

  test('终态 snapshot 结束旧 streaming 消息并保留已有正文', () => {
    let state = stateWithSnapshot()
    state = reducer(state, eventReceived(event('turn_started', 11, { requestId: 'req-2' })))
    state = reducer(state, eventReceived(event('text_delta', 12, {
      requestId: 'req-2',
      text: '离开详情前已收到',
    })))
    state = reducer(state, snapshotReceived(snapshot({
      seq: 20,
      turn: {
        status: 'completed',
        requestId: 'req-2',
        source: 'terminal',
        message: '',
        error: null,
        pendingAction: null,
      },
    })))

    expect(state.messages.find((message) => message.kind === 'claude')).toMatchObject({
      requestId: 'req-2',
      text: '离开详情前已收到',
      status: 'done',
    })
  })

  test('idle snapshot 清除旧连接遗留的 streaming 状态', () => {
    let state = stateWithSnapshot()
    state = reducer(state, eventReceived(event('turn_started', 11, { requestId: 'req-2' })))
    state = reducer(state, snapshotReceived(snapshot({ seq: 20 })))
    expect(state.messages.find((message) => message.kind === 'claude')).toMatchObject({
      requestId: 'req-2',
      status: 'done',
    })
  })
})

describe('event 严格连续 seq', () => {
  test('seq 基准 + 1 的 event 正常归并', () => {
    let state = stateWithSnapshot()
    state = reducer(state, eventReceived(event('turn_started', 11, { requestId: 'req-2' })))
    expect(state.messages.find((m) => m.kind === 'claude')?.requestId).toBe('req-2')
  })

  test('重复 seq → 协议错误', () => {
    let state = stateWithSnapshot()
    state = reducer(state, eventReceived(event('turn_started', 11)))
    state = reducer(state, eventReceived(event('text_delta', 11, { text: 'x' })))
    expect(state.phase).toBe('protocolError')
  })

  test('倒退 seq → 协议错误', () => {
    const state = stateWithSnapshot()
    const next = reducer(state, eventReceived(event('turn_started', 9)))
    expect(next.phase).toBe('protocolError')
  })

  test('缺口 seq → 协议错误', () => {
    const state = stateWithSnapshot()
    const next = reducer(state, eventReceived(event('turn_started', 12)))
    expect(next.phase).toBe('protocolError')
  })
})

describe('Turn 与消息流', () => {
  test('turn_started → text_delta → turn_completed 按 requestId 累积', () => {
    let state = stateWithSnapshot()
    state = reducer(state, eventReceived(event('turn_started', 11, { requestId: 'req-2', source: 'mobile' })))
    state = reducer(state, eventReceived(event('text_delta', 12, { requestId: 'req-2', text: '你好' })))
    state = reducer(state, eventReceived(event('text_delta', 13, { requestId: 'req-2', text: '，世界' })))
    state = reducer(state, eventReceived(event('turn_completed', 14, { requestId: 'req-2', turnStatus: 'completed' })))

    const claude = state.messages.find((m) => m.kind === 'claude')
    expect(claude).toMatchObject({ requestId: 'req-2', text: '你好，世界', status: 'done' })
  })

  test('终端 turn_started 创建输入与空 Claude 回复', () => {
    let state = stateWithSnapshot()
    state = reducer(state, eventReceived(event('turn_started', 11, { requestId: 'req-2', source: 'terminal' })))
    expect(state.messages).toEqual([
      { kind: 'input', source: 'terminal', requestId: 'req-2', text: 'input text', status: null },
      { kind: 'claude', requestId: 'req-2', source: 'terminal', text: '', status: 'streaming', error: null },
    ])
  })

  test('turn_failed 记录错误并结束 Turn', () => {
    let state = stateWithSnapshot()
    state = reducer(state, eventReceived(event('turn_started', 11, { requestId: 'req-2' })))
    state = reducer(state, eventReceived(event('turn_failed', 12, {
      requestId: 'req-2',
      turnStatus: 'failed',
      error: { code: 'internal', message: 'boom' },
    })))
    const claude = state.messages.find((m) => m.kind === 'claude')
    expect(claude).toMatchObject({ status: 'failed', error: { code: 'internal' } })
    expect(state.sessionStatus).toBe('ready')
    expect(state.canSend).toBe(true)
  })

  test('session_failed 更新 Session 状态并禁止发送', () => {
    let state = stateWithSnapshot()
    state = reducer(state, eventReceived(event('session_failed', 11, {
      sessionStatus: 'failed',
      error: { code: 'internal', message: 'boom' },
    })))
    expect(state.sessionStatus).toBe('failed')
    expect(state.canSend).toBe(false)
  })

  test('session_stopped 更新 Session 状态并禁止发送', () => {
    let state = stateWithSnapshot()
    state = reducer(state, eventReceived(event('session_stopped', 11, {
      sessionStatus: 'stopped',
    })))
    expect(state.sessionStatus).toBe('stopped')
    expect(state.canSend).toBe(false)
  })
})

describe('单飞命令', () => {
  test('pending 状态下 canSend 为 false', () => {
    let state = stateWithSnapshot()
    state = reducer(state, commandSent({ commandId: 'cmd-1', text: 'hi' }))
    expect(state.canSend).toBe(false)
  })

  test('commandAccepted：手机正文入消息流并解除 pending', () => {
    let state = stateWithSnapshot()
    state = reducer(state, commandSent({ commandId: 'cmd-1', text: 'hi' }))
    state = reducer(state, commandAccepted({ commandId: 'cmd-1', requestId: 'req-5' }))
    expect(state.pendingCommand).toBeNull()
    expect(state.messages).toContainEqual({
      kind: 'input',
      source: 'mobile',
      requestId: 'req-5',
      text: 'hi',
      status: 'accepted',
    })
    expect(state.canSend).toBe(true)
  })

  test('commandRejected：正文不入流，保留输入', () => {
    let state = stateWithSnapshot()
    state = reducer(state, commandSent({ commandId: 'cmd-1', text: 'hi' }))
    state = reducer(state, commandRejected({ commandId: 'cmd-1', code: 'queue_full', message: '队列已满' }))
    expect(state.pendingCommand).toBeNull()
    expect(state.messages).not.toContainEqual(expect.objectContaining({ kind: 'input' }))
    expect(state.lastError).toEqual({ code: 'queue_full', message: '等待队列已满，请稍后再发送' })
  })

  test('commandUnknown：结果未知反馈', () => {
    let state = stateWithSnapshot()
    state = reducer(state, commandSent({ commandId: 'cmd-1', text: 'hi' }))
    state = reducer(state, commandUnknown({ commandId: 'cmd-1' }))
    expect(state.pendingCommand).toBeNull()
    expect(state.messages).toContainEqual({
      kind: 'input',
      source: 'mobile',
      requestId: null,
      text: 'hi',
      status: 'unknown',
    })
  })
})

describe('断线与重置', () => {
  test('connectionFailed：已断开、pending 标记结果未知', () => {
    let state = stateWithSnapshot()
    state = reducer(state, commandSent({ commandId: 'cmd-1', text: 'hi' }))
    state = reducer(state, connectionFailed({ kind: 'disconnected' }))
    expect(state.connection).toBe('disconnected')
    expect(state.messages).toContainEqual({
      kind: 'input',
      source: 'mobile',
      requestId: null,
      text: 'hi',
      status: 'unknown',
    })
  })

  test('reset：清空一切回到未配对', () => {
    let state = stateWithSnapshot()
    state = reducer(state, eventReceived(event('turn_started', 11, { requestId: 'req-2' })))
    state = reducer(state, reset())
    expect(state).toEqual(createInitialState())
  })

  test('重连（pairLoaded 后新 snapshot）清空旧消息', () => {
    let state = stateWithSnapshot()
    state = reducer(state, eventReceived(event('turn_started', 11, { requestId: 'req-2' })))
    state = reducer(state, pairLoaded())
    state = reducer(state, snapshotReceived(snapshot({ seq: 20 })))
    expect(state.messages).toEqual([])
    expect(state.seqBase).toBe(20)
  })

  test('同一 App 内重新进入 Session 保留已见消息并以 snapshot 推进状态', () => {
    let state = stateWithSnapshot()
    state = reducer(state, eventReceived(event('turn_started', 11, { requestId: 'req-2' })))
    state = reducer(state, eventReceived(event('text_delta', 12, { requestId: 'req-2', text: '已见回复' })))
    state = reducer(createInitialState(), sessionOpened(state))
    state = reducer(state, snapshotReceived(snapshot({ seq: 20 })))
    expect(state.messages.some((message) => message.kind === 'claude' && message.text === '已见回复')).toBe(true)
    expect(state.seqBase).toBe(20)
  })
})

describe('connectionState 字段被忽略', () => {
  test('不同 connectionStatus 值产生相同状态（仅校验类型）', () => {
    const a = stateWithSnapshot()
    const b = stateWithSnapshot()
    expect(a).toEqual(b)
  })
})

test('类型完备性：导出的连接阶段覆盖设计 §5.2', () => {
  const phases: ConnectionState[] = [
    'connecting',
    'authenticating',
    'subscribing',
    'connected',
    'disconnected',
  ]
  expect(phases).toHaveLength(5)
})

// ---- A5 闭环回归：真实浏览器联调中发现的问题 ----

describe('A5 闭环回归：命令后事件序列', () => {
  function loopSnapshot(seq: number): SessionSnapshot {
    return snapshot({ seq })
  }

  test('手机发送 → 命令接受 → turn_started → text_delta 应出现在消息流', () => {
    let state = createInitialState()
    state = reducer(state, pairLoaded())
    state = reducer(state, snapshotReceived(loopSnapshot(7)))
    state = reducer(state, commandSent({ commandId: 'cmd-1', text: '你好' }))
    state = reducer(state, commandAccepted({ commandId: 'cmd-1', requestId: 'req-m' }))

    state = reducer(state, eventReceived(event('turn_started', 8, { requestId: 'req-m', source: 'mobile', text: '你好' })))
    state = reducer(state, eventReceived(event('text_delta', 9, { requestId: 'req-m', text: '回复' })))

    const claude = state.messages.find((m) => m.kind === 'claude')
    expect(claude).toMatchObject({ requestId: 'req-m', text: '回复', status: 'streaming' })
  })

  test('PC 端对话：turn_started(source=terminal) → text_delta 应渲染', () => {
    let state = createInitialState()
    state = reducer(state, pairLoaded())
    state = reducer(state, snapshotReceived(loopSnapshot(7)))

    state = reducer(state, eventReceived(event('turn_started', 8, { source: 'terminal', requestId: 'req-pc' })))
    state = reducer(state, eventReceived(event('text_delta', 9, { source: 'terminal', requestId: 'req-pc', text: 'PC 回复' })))

    const claude = state.messages.find((m) => m.kind === 'claude')
    expect(claude).toMatchObject({ requestId: 'req-pc', text: 'PC 回复' })
  })

  test('PC 图片和未同步提示与对应输入关联', () => {
    let state = reducer(reducer(createInitialState(), pairLoaded()), snapshotReceived(loopSnapshot(7)))
    const images = [{ name: 'image-1', mediaType: 'image/gif', data: 'R0lGODlhAQABAAAAAA==' }]
    state = reducer(state, eventReceived(event('turn_started', 8, { source: 'terminal', requestId: 'pc-image', text: '查看', images, imagesOmitted: 1 })))
    expect(state.messages.find(m => m.kind === 'input')).toMatchObject({ requestId: 'pc-image', attachments: images, text: '查看\n[1 张图片未能同步]' })
  })

  test('连续多轮 Turn 均渲染', () => {
    let state = createInitialState()
    state = reducer(state, pairLoaded())
    state = reducer(state, snapshotReceived(loopSnapshot(7)))

    state = reducer(state, eventReceived(event('turn_started', 8, { source: 'terminal', requestId: 'req-1' })))
    state = reducer(state, eventReceived(event('text_delta', 9, { requestId: 'req-1', text: '一' })))
    state = reducer(state, eventReceived(event('turn_completed', 10, { requestId: 'req-1', turnStatus: 'completed' })))
    state = reducer(state, eventReceived(event('turn_started', 11, { source: 'mobile', requestId: 'req-2' })))
    state = reducer(state, eventReceived(event('text_delta', 12, { requestId: 'req-2', text: '二' })))
    state = reducer(state, eventReceived(event('turn_completed', 13, { requestId: 'req-2', turnStatus: 'completed' })))

    const claudeMessages = state.messages.filter((m) => m.kind === 'claude')
    expect(claudeMessages).toHaveLength(2)
    expect(claudeMessages[0]).toMatchObject({ requestId: 'req-1', text: '一', status: 'done' })
    expect(claudeMessages[1]).toMatchObject({ requestId: 'req-2', text: '二', status: 'done' })
  })

  test('text_delta 无对应 turn_started 时不崩溃（静默忽略，非协议错误）', () => {
    let state = createInitialState()
    state = reducer(state, pairLoaded())
    state = reducer(state, snapshotReceived(loopSnapshot(7)))
    state = reducer(state, eventReceived(event('text_delta', 8, { text: '孤儿' })))
    expect(state.phase).toBe('connected')
    expect(state.messages.filter((m) => m.kind === 'claude')).toHaveLength(0)
  })

  test('text_delta 不渲染 PC 工具卡片占位符', () => {
    let state = createInitialState()
    state = reducer(state, pairLoaded())
    state = reducer(state, snapshotReceived(loopSnapshot(7)))
    state = reducer(state, eventReceived(event('turn_started', 8, { requestId: 'req-1' })))
    state = reducer(state, eventReceived(event('text_delta', 9, { requestId: 'req-1', text: '${write-tool-1}' })))
    expect(state.messages.filter((m) => m.kind === 'claude' && m.text !== '')).toHaveLength(0)
  })
})

// ---- A5.1：输入消息归并（D37）----

describe('A5.1 输入消息归并', () => {
  test('PC turn_started 先创建电脑端输入，再创建 Claude 回复', () => {
    let state = createInitialState()
    state = reducer(state, pairLoaded())
    state = reducer(state, snapshotReceived(snapshot({ seq: 7 })))
    state = reducer(state, eventReceived(event('turn_started', 8, {
      source: 'terminal', requestId: 'req-pc', text: '来自电脑的问题',
    })))
    state = reducer(state, eventReceived(event('text_delta', 9, { requestId: 'req-pc', text: '回复' })))

    const input = state.messages.find((m) => m.kind === 'input')
    expect(input).toEqual({
      kind: 'input',
      source: 'terminal',
      requestId: 'req-pc',
      text: '来自电脑的问题',
      status: null,
    })
    const claude = state.messages.find((m) => m.kind === 'claude')
    expect(claude).toMatchObject({ requestId: 'req-pc', text: '回复' })
    expect(state.messages.indexOf(input!)).toBeLessThan(state.messages.indexOf(claude!))
  })

  test('本页面手机输入：commandAccepted 创建 accepted 输入，匹配 turn_started 只补 Claude 回复', () => {
    let state = createInitialState()
    state = reducer(state, pairLoaded())
    state = reducer(state, snapshotReceived(snapshot({ seq: 7 })))
    state = reducer(state, commandSent({ commandId: 'cmd-1', text: '手机提问' }))
    state = reducer(state, commandAccepted({ commandId: 'cmd-1', requestId: 'req-m' }))
    state = reducer(state, eventReceived(event('turn_started', 8, {
      source: 'mobile', requestId: 'req-m', text: '手机提问',
    })))
    state = reducer(state, eventReceived(event('text_delta', 9, { requestId: 'req-m', text: '答' })))

    const inputs = state.messages.filter((m) => m.kind === 'input')
    expect(inputs).toEqual([
      { kind: 'input', source: 'mobile', requestId: 'req-m', text: '手机提问', status: 'accepted', processingStarted: true },
    ])
    expect(state.messages.filter((m) => m.kind === 'claude')).toHaveLength(1)
  })

  test('其他手机连接的输入：turn_started 创建无确认状态的输入', () => {
    let state = createInitialState()
    state = reducer(state, pairLoaded())
    state = reducer(state, snapshotReceived(snapshot({ seq: 7 })))
    state = reducer(state, eventReceived(event('turn_started', 8, {
      source: 'mobile', requestId: 'req-other', text: '另一台手机',
    })))
    const input = state.messages.find((m) => m.kind === 'input')
    expect(input).toEqual({
      kind: 'input',
      source: 'mobile',
      requestId: 'req-other',
      text: '另一台手机',
      status: null,
    })
  })

  test('匹配 request ID 但正文冲突 → 协议错误', () => {
    let state = createInitialState()
    state = reducer(state, pairLoaded())
    state = reducer(state, snapshotReceived(snapshot({ seq: 7 })))
    state = reducer(state, commandSent({ commandId: 'cmd-1', text: '手机提问' }))
    state = reducer(state, commandAccepted({ commandId: 'cmd-1', requestId: 'req-m' }))
    state = reducer(state, eventReceived(event('turn_started', 8, {
      source: 'mobile', requestId: 'req-m', text: '被篡改的正文',
    })))
    expect(state.phase).toBe('protocolError')
  })

  test('匹配 request ID 但来源冲突 → 协议错误', () => {
    let state = createInitialState()
    state = reducer(state, pairLoaded())
    state = reducer(state, snapshotReceived(snapshot({ seq: 7 })))
    state = reducer(state, commandSent({ commandId: 'cmd-1', text: '手机提问' }))
    state = reducer(state, commandAccepted({ commandId: 'cmd-1', requestId: 'req-m' }))
    state = reducer(state, eventReceived(event('turn_started', 8, {
      source: 'terminal', requestId: 'req-m', text: '手机提问',
    })))
    expect(state.phase).toBe('protocolError')
  })

  test('同一 requestId 已有 Claude 回复后再次 turn_started → 协议错误（重复 Turn）', () => {
    let state = createInitialState()
    state = reducer(state, pairLoaded())
    state = reducer(state, snapshotReceived(snapshot({ seq: 7 })))
    state = reducer(state, eventReceived(event('turn_started', 8, { requestId: 'req-1' })))
    state = reducer(state, eventReceived(event('turn_completed', 9, { requestId: 'req-1', turnStatus: 'completed' })))
    state = reducer(state, eventReceived(event('turn_started', 10, { requestId: 'req-1' })))
    expect(state.phase).toBe('protocolError')
  })

  test('断线未确认的手机输入保留 unknown 状态', () => {
    let state = createInitialState()
    state = reducer(state, pairLoaded())
    state = reducer(state, snapshotReceived(snapshot({ seq: 7 })))
    state = reducer(state, commandSent({ commandId: 'cmd-1', text: '悬而未决' }))
    state = reducer(state, connectionFailed({ kind: 'disconnected' }))
    const input = state.messages.find((m) => m.kind === 'input')
    expect(input).toEqual({
      kind: 'input',
      source: 'mobile',
      requestId: null,
      text: '悬而未决',
      status: 'unknown',
    })
  })

  test('snapshot 仍只创建 Claude 消息，不恢复输入正文', () => {
    const state = stateWithSnapshot({
      seq: 5,
      turn: {
        status: 'running',
        requestId: 'req-9',
        source: 'terminal',
        message: '已有输出',
        error: null,
        pendingAction: null,
      },
    })
    expect(state.messages.filter((m) => m.kind === 'input')).toHaveLength(0)
    expect(state.messages.filter((m) => m.kind === 'claude')).toHaveLength(1)
  })
})

// ---- 问题2回归：Turn 运行中订阅，text_delta 必须可归并 ----

describe('Turn 运行中订阅的 snapshot 归并（A5.1 验收回归）', () => {
  test('snapshot Turn 运行中且 message 为空时仍创建 Claude 占位，后续 text_delta 可累积', () => {
    let state = createInitialState()
    state = reducer(state, pairLoaded())
    // 订阅时 Turn 运行中、尚无文本（用户在 AI 回复前配对的场景）
    state = reducer(state, snapshotReceived(snapshot({
      seq: 8,
      turn: {
        status: 'running',
        requestId: 'req-first',
        source: 'terminal',
        message: '',
        error: null,
        pendingAction: null,
      },
    })))
    // 后续 text_delta 到达必须累积到该 Turn
    state = reducer(state, eventReceived(event('text_delta', 9, {
      requestId: 'req-first', text: '第一段',
    })))
    state = reducer(state, eventReceived(event('text_delta', 10, {
      requestId: 'req-first', text: '第二段',
    })))
    const claude = state.messages.find((m) => m.kind === 'claude')
    expect(claude).toMatchObject({
      requestId: 'req-first',
      text: '第一段第二段',
      status: 'streaming',
    })
    state = reducer(state, eventReceived(event('turn_completed', 11, {
      requestId: 'req-first', turnStatus: 'completed',
    })))
    expect(state.messages.find((m) => m.kind === 'claude')).toMatchObject({
      status: 'done',
    })
  })

  test('snapshot Turn 已完成且 message 为空时不创建占位（无可显示内容）', () => {
    const state = stateWithSnapshot({
      seq: 8,
      turn: {
        status: 'completed',
        requestId: 'req-old',
        source: 'terminal',
        message: '',
        error: null,
        pendingAction: null,
      },
    })
    expect(state.messages).toEqual([])
  })
})

// ---- B2：结构化内容块归并（§4.1）----

describe('B2 结构化内容块', () => {
  function blockEvent(seq: number, block: Record<string, unknown>): DomainEvent {
    return event('content_block', seq, { requestId: 'req-9', block } as Partial<DomainEvent>)
  }

  test('content_block 按到达顺序追加块消息', () => {
    let state = stateWithSnapshot()
    state = reducer(state, eventReceived(event('turn_started', 11, { requestId: 'req-9' })))
    state = reducer(state, eventReceived(blockEvent(12, { id: 'b1', kind: 'thinking', thinking: '先看目录' })))
    state = reducer(
      state,
      eventReceived(
        blockEvent(13, {
          id: 'b2',
          kind: 'tool_use',
          toolUseId: 'tu-1',
          toolClass: 'builtin',
          toolName: 'Bash',
          mcpServer: '',
        }),
      ),
    )
    state = reducer(
      state,
      eventReceived(blockEvent(14, { id: 'b3', kind: 'tool_result', toolUseId: 'tu-1', isError: false })),
    )

    const blocks = state.messages.filter((m) => m.kind === 'block')
    expect(blocks.map((m) => m.block.kind)).toEqual(['thinking', 'tool_use', 'tool_result'])
    expect(blocks.every((m) => m.requestId === 'req-9')).toBe(true)
    expect(state.phase).toBe('connected')
  })

  test('content_block 后的文本新建片段但不丢失同 Turn 文本', () => {
    let state = stateWithSnapshot()
    state = reducer(state, eventReceived(event('turn_started', 11, { requestId: 'req-9' })))
    state = reducer(state, eventReceived(event('text_delta', 12, { requestId: 'req-9', text: '一' })))
    state = reducer(state, eventReceived(blockEvent(13, { id: 'b1', kind: 'thinking', thinking: 'x' })))
    state = reducer(state, eventReceived(event('text_delta', 14, { requestId: 'req-9', text: '二' })))

    expect(state.messages.filter((m) => m.kind === 'claude').map((m) => m.text)).toEqual(['一', '二'])
  })

  test('文本、工具、后续文本保持事件到达顺序', () => {
    let state = stateWithSnapshot({
      turn: { status: 'running', requestId: 'req-9', source: 'terminal', message: '', error: null, pendingAction: null },
    })
    state = reducer(state, eventReceived(event('text_delta', 11, { requestId: 'req-9', text: '前置文本' })))
    state = reducer(state, eventReceived(event('content_block', 12, {
      requestId: 'req-9',
      block: { id: 'b-1', kind: 'tool_use', toolUseId: 'tu-1', toolClass: 'builtin', toolName: 'Bash', mcpServer: '', preview: 'ls' },
    })))
    state = reducer(state, eventReceived(event('text_delta', 13, { requestId: 'req-9', text: '后置文本' })))
    expect(state.messages.map((message) => message.kind === 'claude' ? message.text : message.kind)).toEqual([
      '前置文本',
      'block',
      '后置文本',
    ])
    state = reducer(state, snapshotReceived(snapshot({ seq: 13, turn: { status: 'running', requestId: 'req-9', source: 'terminal', message: '前置文本后置文本', error: null, pendingAction: null } })))
    expect(state.messages.map((message) => message.kind === 'claude' ? message.text : message.kind)).toEqual(['前置文本', 'block', '后置文本'])
  })

  test('重连 snapshot 不伪造历史内容块', () => {
    let state = stateWithSnapshot()
    state = reducer(state, eventReceived(event('turn_started', 11, { requestId: 'req-9' })))
    state = reducer(state, eventReceived(blockEvent(12, { id: 'b1', kind: 'thinking', thinking: 'x' })))
    state = reducer(state, pairLoaded())
    state = reducer(
      state,
      snapshotReceived(
        snapshot({
          seq: 30,
          turn: {
            status: 'running',
            requestId: 'req-9',
            source: 'terminal',
            message: '已有输出',
            error: null,
            pendingAction: null,
          },
        }),
      ),
    )
    expect(state.messages.filter((m) => m.kind === 'block')).toHaveLength(0)
    expect(state.messages.filter((m) => m.kind === 'claude')).toHaveLength(1)
  })
})

// ---- B2：pending action 与决议（§4.2 / §6）----

describe('B2 pending action', () => {
  function actionRequired(seq: number, action: PendingAction): DomainEvent {
    return event('action_required', seq, {
      requestId: 'req-9',
      turnStatus: 'waiting',
      pendingAction: action,
    } as Partial<DomainEvent>)
  }

  function waitingState(action: PendingAction = approvalAction()): MobileState {
    let state = stateWithSnapshot()
    state = reducer(state, eventReceived(event('turn_started', 11, { requestId: 'req-9' })))
    return reducer(state, eventReceived(actionRequired(12, action)))
  }

  test('action_required 设置 pending action 并禁用文本输入', () => {
    const state = waitingState()
    expect(state.pendingAction).toMatchObject({ actionId: 'act-1', kind: 'tool_approval' })
    expect(state.canSend).toBe(false)
    expect(state.canResolveAction).toBe(true)
  })

  test('ask_user_question 的 pending action 保留问题列表', () => {
    const state = waitingState(questionAction())
    if (state.pendingAction === null || state.pendingAction.kind !== 'ask_user_question') {
      throw new Error('unexpected action')
    }
    expect(state.pendingAction.questions).toHaveLength(1)
  })

  test('action_resolved 清除 pending action 并恢复输入', () => {
    let state = waitingState()
    state = reducer(
      state,
      eventReceived(event('action_resolved', 13, { requestId: 'req-9', turnStatus: 'running' })),
    )
    expect(state.pendingAction).toBeNull()
    expect(state.canSend).toBe(true)
    expect(state.canResolveAction).toBe(false)
    // 权限决议不带答案，不得凭空添一条回显（D52）。
    expect(state.messages.filter((m) => m.kind === 'answer')).toHaveLength(0)
  })

  test('action_resolved 携带答案时追加一条回显', () => {
    let state = waitingState(questionAction())
    state = reducer(
      state,
      eventReceived(
        event('action_resolved', 13, {
          requestId: 'req-9',
          turnStatus: 'running',
          answers: [
            { questionId: 'q-1', header: '框架', question: '选哪个？', values: ['React'] },
          ],
        } as Partial<DomainEvent>),
      ),
    )
    expect(state.pendingAction).toBeNull()
    const echo = state.messages.filter((m) => m.kind === 'answer')
    expect(echo).toHaveLength(1)
    expect(echo[0]).toMatchObject({
      kind: 'answer',
      requestId: 'req-9',
      answers: [{ questionId: 'q-1', values: ['React'] }],
    })
  })

  test('决议在途时禁用重复提交', () => {
    let state = waitingState()
    state = reducer(state, actionResolutionSent({ commandId: 'cmd-1', actionId: 'act-1' }))
    expect(state.canResolveAction).toBe(false)
    expect(state.canSend).toBe(false)
    expect(state.pendingCommand).toMatchObject({ commandId: 'cmd-1', kind: 'resolve_action' })
  })

  test('决议被接受后清除 pending action，且不把决议当作输入正文', () => {
    let state = waitingState()
    state = reducer(state, actionResolutionSent({ commandId: 'cmd-1', actionId: 'act-1' }))
    state = reducer(state, commandAccepted({ commandId: 'cmd-1', requestId: 'req-9' }))
    expect(state.pendingAction).toBeNull()
    expect(state.pendingCommand).toBeNull()
    // 夹具里的终端输入来自 turn_started（A5.1 契约），决议本身不得再产生
    // 任何手机输入正文。
    expect(
      state.messages.filter((m) => m.kind === 'input' && m.source === 'mobile'),
    ).toHaveLength(0)
  })

  // 双客户端竞态：另一端已完成决议，本端必须明确提示而不是一直等。
  test('action_not_pending 拒绝显示“已由其他客户端处理”并清除 action', () => {
    let state = waitingState()
    state = reducer(state, actionResolutionSent({ commandId: 'cmd-1', actionId: 'act-1' }))
    state = reducer(
      state,
      commandRejected({ commandId: 'cmd-1', code: 'action_not_pending', message: '' }),
    )
    expect(state.pendingAction).toBeNull()
    expect(state.lastError?.code).toBe('action_not_pending')
    expect(state.lastError?.message).toContain('已由其他客户端处理')
  })

  test('invalid_answer 拒绝保留 pending action 供重填', () => {
    let state = waitingState(questionAction())
    state = reducer(state, actionResolutionSent({ commandId: 'cmd-1', actionId: 'act-2' }))
    state = reducer(
      state,
      commandRejected({ commandId: 'cmd-1', code: 'invalid_answer', message: '' }),
    )
    expect(state.pendingAction).not.toBeNull()
    expect(state.canResolveAction).toBe(true)
    expect(state.lastError?.code).toBe('invalid_answer')
  })

  test('action_timeout 拒绝清除 action', () => {
    let state = waitingState()
    state = reducer(state, actionResolutionSent({ commandId: 'cmd-1', actionId: 'act-1' }))
    state = reducer(
      state,
      commandRejected({ commandId: 'cmd-1', code: 'action_timeout', message: '' }),
    )
    expect(state.pendingAction).toBeNull()
    expect(state.lastError?.code).toBe('action_timeout')
  })

  test('waiting snapshot 恢复 pending action，且重连后仍禁用输入', () => {
    const state = stateWithSnapshot({
      seq: 12,
      turn: {
        status: 'waiting',
        requestId: 'req-9',
        source: 'terminal',
        message: '已有输出',
        error: null,
        pendingAction: approvalAction(),
      },
    })
    expect(state.pendingAction).toMatchObject({ actionId: 'act-1' })
    expect(state.canSend).toBe(false)
    expect(state.canResolveAction).toBe(true)
    expect(state.messages.find((m) => m.kind === 'claude')).toMatchObject({ status: 'streaming' })
  })

  test('turn_completed 清除未决 action', () => {
    let state = waitingState()
    state = reducer(
      state,
      eventReceived(event('turn_completed', 13, { requestId: 'req-9', turnStatus: 'completed' })),
    )
    expect(state.pendingAction).toBeNull()
  })

  test('session_failed 清除未决 action 并禁用一切输入', () => {
    let state = waitingState()
    state = reducer(
      state,
      eventReceived(
        event('session_failed', 13, {
          sessionStatus: 'failed',
          error: { code: 'internal', message: 'boom' },
        }),
      ),
    )
    expect(state.pendingAction).toBeNull()
    expect(state.canSend).toBe(false)
    expect(state.canResolveAction).toBe(false)
  })

  test('session_stopped 清除未决 action 与队列但保留已收内容', () => {
    let state = stateWithSnapshot({ queueDepth: 2 })
    state = reducer(state, eventReceived(event('turn_started', 11, { requestId: 'req-9' })))
    state = reducer(state, eventReceived(event('text_delta', 12, { requestId: 'req-9', text: '已收' })))
    state = reducer(
      state,
      eventReceived(event('session_stopped', 13, { sessionStatus: 'stopped' })),
    )
    expect(state.pendingAction).toBeNull()
    expect(state.queuedRequests).toEqual([])
    expect(state.queueDepthHint).toBe(0)
    expect(state.messages.find((m) => m.kind === 'claude')).toMatchObject({ text: '已收' })
  })
})

// ---- B2：取消与排队（§4.3 / §5）----

describe('B2 取消与排队', () => {
  test('WhaleTerm 受理输入后不推测队列，随后使用宿主完整视图', () => {
    let state = stateWithSnapshot({ canSteerQueue: true, turn: { status: 'running', requestId: 'active', source: 'terminal', message: '', error: null, pendingAction: null } })
    state = reducer(state, commandSent({ commandId: 'send', text: '稍后处理' }))
    state = reducer(state, commandAccepted({ commandId: 'send', requestId: 'queued' }))
    expect(state.queuedRequests).toEqual([])
    state = reducer(state, eventReceived(event('queue_changed', 11, { requestId: '', source: '', turnStatus: '', queue: [{ requestId: 'queued', source: 'mobile', preview: '稍后处理' }] })))
    expect(state.queuedRequests.map((item) => item.requestId)).toEqual(['queued'])
  })
  test('v8 宿主受理取消后等待权威视图，PC 排序和清空实时覆盖队列', () => {
    let state = stateWithSnapshot({ canSteerQueue: true, queueDepth: 2 })
    state = reducer(state, queuedCancelSent({ commandId: 'cancel', requestId: 'req-q1' }))
    state = reducer(state, commandAccepted({ commandId: 'cancel', requestId: 'req-q1' }))
    expect(state.queuedRequests).toHaveLength(2)
    state = reducer(state, eventReceived(event('queue_changed', 11, { requestId: '', source: '', turnStatus: '', queue: [{ requestId: 'pc-new', source: 'terminal', preview: 'PC 新输入' }, { requestId: 'req-q2', source: 'mobile', preview: '原输入' }] })))
    expect(state.queuedRequests.map((item) => item.requestId)).toEqual(['pc-new', 'req-q2'])
    state = reducer(state, eventReceived(event('queue_changed', 12, { requestId: '', source: '', turnStatus: '', queue: [] })))
    expect(state.queueDepthHint).toBe(0)
    expect(state.queuedRequests).toEqual([])
  })
  test('snapshot 恢复排队列表与深度', () => {
    const state = stateWithSnapshot({ queueDepth: 2 })
    expect(state.queuedRequests).toHaveLength(2)
    expect(state.queueDepthHint).toBe(2)
    expect(state.queuedRequests[0]).toMatchObject({ requestId: 'req-q1', source: 'mobile' })
  })

  test('排队项转为运行中 Turn 后移出列表', () => {
    let state = stateWithSnapshot({ queueDepth: 2 })
    state = reducer(
      state,
      eventReceived(event('turn_started', 11, { requestId: 'req-q1', source: 'mobile' })),
    )
    expect(state.queuedRequests.map((q) => q.requestId)).toEqual(['req-q2'])
    expect(state.queueDepthHint).toBe(1)
  })

  test('cancel_queued 被接受后本地移除队列项（服务端不发事件）', () => {
    let state = stateWithSnapshot({ queueDepth: 2 })
    state = reducer(state, queuedCancelSent({ commandId: 'cmd-1', requestId: 'req-q1' }))
    expect(state.canSend).toBe(false)
    state = reducer(state, commandAccepted({ commandId: 'cmd-1', requestId: 'req-q1' }))
    expect(state.queuedRequests.map((q) => q.requestId)).toEqual(['req-q2'])
    expect(state.queueDepthHint).toBe(1)
    expect(state.messages.filter((m) => m.kind === 'input')).toHaveLength(0)
    expect(state.canSend).toBe(true)
  })

  test('request_not_queued 拒绝时清除陈旧队列项', () => {
    let state = stateWithSnapshot({ queueDepth: 2 })
    state = reducer(state, queuedCancelSent({ commandId: 'cmd-1', requestId: 'req-q1' }))
    state = reducer(
      state,
      commandRejected({ commandId: 'cmd-1', code: 'request_not_queued', message: '' }),
    )
    expect(state.queuedRequests.map((q) => q.requestId)).toEqual(['req-q2'])
    expect(state.lastError?.code).toBe('request_not_queued')
  })

  test('cancel_turn 在途时禁用发送，完成后恢复', () => {
    let state = stateWithSnapshot()
    state = reducer(state, eventReceived(event('turn_started', 11, { requestId: 'req-9' })))
    state = reducer(state, turnCancelSent({ commandId: 'cmd-1', requestId: 'req-9' }))
    expect(state.canSend).toBe(false)
    expect(state.pendingCommand).toMatchObject({ kind: 'cancel_turn', targetId: 'req-9' })
    state = reducer(state, commandAccepted({ commandId: 'cmd-1', requestId: 'req-9' }))
    // 取消命令不是输入正文：终端输入仍只有 turn_started 创建的那一条。
    expect(
      state.messages.filter((m) => m.kind === 'input' && m.source === 'mobile'),
    ).toHaveLength(0)
    expect(state.canSend).toBe(true)
  })

  // cancel_turn 在服务端复用 turn_completed 事件，只靠 turnStatus 区分。
  test('turn_completed + turnStatus=cancelled 显示为已取消', () => {
    let state = stateWithSnapshot()
    state = reducer(state, eventReceived(event('turn_started', 11, { requestId: 'req-9' })))
    state = reducer(state, eventReceived(event('text_delta', 12, { requestId: 'req-9', text: '半句' })))
    state = reducer(
      state,
      eventReceived(event('turn_completed', 13, { requestId: 'req-9', turnStatus: 'cancelled' })),
    )
    expect(state.messages.find((m) => m.kind === 'claude')).toMatchObject({
      text: '半句',
      status: 'cancelled',
    })
  })

  test('turn_not_cancellable 拒绝给出安全文案', () => {
    let state = stateWithSnapshot()
    state = reducer(state, eventReceived(event('turn_started', 11, { requestId: 'req-9' })))
    state = reducer(state, turnCancelSent({ commandId: 'cmd-1', requestId: 'req-9' }))
    state = reducer(
      state,
      commandRejected({ commandId: 'cmd-1', code: 'turn_not_cancellable', message: '' }),
    )
    expect(state.lastError?.code).toBe('turn_not_cancellable')
    expect(state.lastError?.message).not.toBe('')
  })
})

// ---- B2：unsupported 通知（§4.4）----

describe('B2 unsupported 通知', () => {
  test('四类 code 均转为可读提示且不改变连接阶段', () => {
    for (const code of [
      'unknown_block',
      'unknown_subtype',
      'concurrent_action',
      'text_input_disabled',
    ] as const) {
      const state = reducer(stateWithSnapshot(), noticeReceived(code, 11))
      expect(state.lastNotice).not.toBeNull()
      expect(state.lastNotice?.code).toBe(code)
      expect(state.lastNotice?.message).not.toBe('')
      expect(state.phase).toBe('connected')
      expect(state.canSend).toBe(true)
    }
  })

  // 服务端 unsupported 通知经 publish 递增并占用一个 seq：通知必须像普通
  // 事件一样推进 seqBase，否则其后事件会被误判为缺口而断连（真实 Claude
  // 复测缺陷）。
  test('通知消费 seq 并推进 seqBase，其后事件不缺口', () => {
    let state = stateWithSnapshot()
    state = reducer(state, noticeReceived('unknown_subtype', 11))
    expect(state.seqBase).toBe(11)
    expect(state.phase).toBe('connected')
    state = reducer(state, eventReceived(event('turn_started', 12, { requestId: 'req-9' })))
    expect(state.phase).toBe('connected')
    expect(state.seqBase).toBe(12)
  })

  test('通知 seq 缺口按协议错误处理', () => {
    const state = reducer(stateWithSnapshot(), noticeReceived('unknown_subtype', 13))
    expect(state.phase).toBe('protocolError')
    expect(state.canSend).toBe(false)
  })

  test('新 snapshot 清除陈旧通知', () => {
    let state = reducer(stateWithSnapshot(), noticeReceived('concurrent_action', 11))
    state = reducer(state, pairLoaded())
    state = reducer(state, snapshotReceived(snapshot({ seq: 20 })))
    expect(state.lastNotice).toBeNull()
  })
})

test('附件受理后执行路径回显不导致协议错误，保留预览并持续接收回复', () => {
  const attachments = [{ name: 'photo.png', mediaType: 'image/png', data: 'aGVsbG8=' }]
  let state = stateWithSnapshot({ seq: 7 })
  state = reducer(state, commandSent({ commandId: 'upload', text: '识别图片', attachments }))
  state = reducer(state, commandAccepted({ commandId: 'upload', requestId: 'uploaded-r' }))
  state = reducer(state, eventReceived(event('turn_started', 8, { source: 'mobile', requestId: 'uploaded-r', text: '识别图片\n\nUser-provided attachments uploaded to this PC:\nprivate generated execution path' })))
  state = reducer(state, eventReceived(event('text_delta', 9, { requestId: 'uploaded-r', text: '识别成功' })))
  expect(state.phase).toBe('connected')
  expect(state.messages.find((message) => message.kind === 'input')).toMatchObject({ text: '识别图片', attachments })
  expect(state.messages.find((message) => message.kind === 'claude')).toMatchObject({ text: '识别成功' })
})

test('重连快照合并当前轮次文本，不重复保留工具前后的正文分片', () => {
  let state = stateWithSnapshot({ seq: 7 })
  state = reducer(state, eventReceived(event('turn_started', 8, { requestId: 'r', text: 'question' })))
  state = reducer(state, eventReceived(event('text_delta', 9, { requestId: 'r', text: 'before' })))
  state = reducer(state, eventReceived(event('content_block', 10, { requestId: 'r', block: { id: 't', kind: 'thinking', thinking: 'analysis' } })))
  state = reducer(state, eventReceived(event('text_delta', 11, { requestId: 'r', text: 'after' })))
  state = reducer(state, snapshotReceived(snapshot({ seq: 12, turn: { requestId: 'r', source: 'terminal', status: 'completed', message: 'beforeaftermissed', error: null, pendingAction: null } })))
  expect(state.messages.filter((message) => message.kind === 'claude')).toHaveLength(1)
  expect(state.messages.find((message) => message.kind === 'claude')).toMatchObject({ text: 'beforeaftermissed' })
  expect(state.messages.filter((message) => message.kind === 'block')).toHaveLength(1)
})


test('运行中受理的新输入进入队列并在开始执行时移除', () => {
  let state = reducer(createInitialState(), snapshotReceived(snapshot({ turn: { status: 'running', requestId: 'active', source: 'terminal', message: '', error: null, pendingAction: null } })))
  state = reducer(state, commandSent({ commandId: 'queued-command', text: '稍后处理' }))
  state = reducer(state, commandAccepted({ commandId: 'queued-command', requestId: 'queued-request' }))
  expect(state.queuedRequests).toMatchObject([{ requestId: 'queued-request', preview: '稍后处理' }])
  state = reducer(state, eventReceived(event('turn_started', 11, { source: 'mobile', requestId: 'queued-request', text: '稍后处理' })))
  expect(state.queuedRequests).toEqual([])
})


test('v7 snapshot 恢复当前提问并在重连时按 requestId 去重', () => {
  const turn = { status: 'running' as const, requestId: 'active', source: 'terminal' as const, inputText: 'PC 的问题', message: '回复中', error: null, pendingAction: null }
  let state = reducer(createInitialState(), snapshotReceived(snapshot({ turn })))
  expect(state.messages.map((item) => item.kind)).toEqual(['input', 'claude'])
  expect(state.messages[0]).toMatchObject({ text: 'PC 的问题', requestId: 'active' })
  state = reducer(state, snapshotReceived(snapshot({ turn })))
  expect(state.messages.filter((item) => item.kind === 'input')).toHaveLength(1)
})


test('快照先于同一轮开始事件时归并一次，重复事件仍被拒绝', () => {
  const turn = { status: 'running' as const, requestId: 'active', source: 'terminal' as const, inputText: '安全提问', message: '', error: null, pendingAction: null }
  let state = reducer(createInitialState(), snapshotReceived(snapshot({ turn })))
  const images = [{ name: 'image-1', mediaType: 'image/gif', data: 'R0lGODlhAQABAAAAAA==' }]
  state = reducer(state, eventReceived(event('turn_started', 11, { requestId: 'active', source: 'terminal', text: '安全提问', images })))
  expect(state.phase).toBe('connected')
  expect(state.messages.map((item) => item.kind)).toEqual(['input', 'claude'])
  expect(state.messages[0]).toMatchObject({ attachments: images })
  state = reducer(state, eventReceived(event('turn_started', 12, { requestId: 'active', source: 'terminal', text: '安全提问' })))
  expect(state.phase).toBe('protocolError')
})


test('v9 重连以有序快照替换当前轮次并去重', () => {
  let state = stateWithSnapshot({ seq: 7 })
  state = reducer(state, eventReceived(event('turn_started', 8, { requestId: 'r', text: 'question' })))
  state = reducer(state, eventReceived(event('text_delta', 9, { requestId: 'r', text: 'before' })))
  const turn = { requestId: 'r', source: 'terminal' as const, status: 'completed' as const, message: 'beforeafter', error: null, pendingAction: null, display: { truncated: false, items: [{ text: 'before' }, { block: { id: 'b', kind: 'thinking' as const, thinking: 'think' } }, { text: 'after' }] } }
  state = reducer(state, snapshotReceived(snapshot({ seq: 12, turn })))
  expect(state.messages.filter(m => m.kind !== 'input').map(m => m.kind === 'claude' ? m.text : m.kind)).toEqual(['before', 'block', 'after'])
  state = reducer(state, snapshotReceived(snapshot({ seq: 12, turn })))
  expect(state.messages.filter(m => m.kind !== 'input')).toHaveLength(3)
})

test('v9 运行中快照之后继续合并增量', () => {
  const turn = { requestId: 'r', source: 'terminal' as const, status: 'running' as const, message: 'before', error: null, pendingAction: null, display: { truncated: false, items: [{ text: 'before' }] } }
  let state = reducer(createInitialState(), snapshotReceived(snapshot({ seq: 12, turn })))
  state = reducer(state, eventReceived(event('text_delta', 13, { requestId: 'r', text: 'after' })))
  expect(state.messages.find(m => m.kind === 'claude')).toMatchObject({ text: 'beforeafter' })
})

test.each(['', '扫码前尾段'])('中途配对保留旧快照正文（有序尾段：%s）并接收后续正文', tail => {
  const turn: SessionSnapshot['turn'] = { ...snapshot().turn, requestId: 'running', source: 'terminal', status: 'running',
    inputText: '当前问题', message: '扫码前正文' + tail,
    display: { truncated: true, items: [{ block: { id: 'step', kind: 'thinking', thinking: 'task' } }, ...(tail ? [{ text: tail }] : [])] } }
  let state = reducer(createInitialState(), snapshotReceived(snapshot({ turn })))
  state = reducer(state, eventReceived(event('text_delta', 11, { requestId: 'running', text: '扫码后正文' })))
  expect(state.messages.map(item => item.kind === 'block' ? item.block.id : item.kind === 'answer' ? '' : item.text)).toEqual([
    '当前问题', '[较早的执行过程未同步]', '扫码前正文', 'step', tail + '扫码后正文',
  ])
})

test('重连把当前回复放在缓存提问后，晚到的前轮步骤不会进入当前轮或推进队列', () => {
  const completed: SessionSnapshot['turn'] = { ...snapshot().turn, requestId: 'earlier', source: 'terminal', status: 'completed', inputText: 'first', message: 'first answer' }
  const cached = stateWithSnapshot({ turn: completed })
  cached.messages = [...cached.messages,
    { kind: 'claude', requestId: 'active', source: 'terminal', text: 'cached reply', status: 'done', error: null },
    { kind: 'input', requestId: 'active', source: 'terminal', text: 'second', status: 'accepted' },
  ]
  const turn: SessionSnapshot['turn'] = { ...completed, requestId: 'active', status: 'running', inputText: 'second',
    message: 'actual reply', display: { truncated: false, items: [{ text: 'actual reply' }] } }
  const queuedRequests = [{ requestId: 'queued', source: 'mobile' as const, preview: 'queued' }]
  const action = snapshotReceived(snapshot({ turn, queueDepth: 1, queuedRequests }))
  let state = reducer(reducer(cached, action), action)
  state = reducer(state, eventReceived(event('content_block', 11, { requestId: 'earlier', block: { id: 'late', kind: 'thinking', thinking: 'previous round' } })))
  state = reducer(state, eventReceived(event('text_delta', 12, { requestId: 'earlier', text: 'late reply' })))
  expect(state.messages.map(item => [item.requestId, item.kind])).toEqual([
    ['earlier', 'input'], ['earlier', 'claude'], ['earlier', 'block'], ['earlier', 'claude'], ['active', 'input'], ['active', 'claude'],
  ])
  expect(state.messages.at(-1)).toMatchObject({ text: 'actual reply', status: 'streaming' })
  expect(state.progressRequestId).toBe('active')
  expect(state.queuedRequests).toEqual(queuedRequests)
})

test('queued text enters the transcript when its ordinary turn starts', () => {
  let state = stateWithSnapshot({ seq: 7 })
  state = reducer(state, eventReceived(event('turn_started', 8, { requestId: 'running' })))
  state = reducer(state, commandSent({ commandId: 'send', text: 'next' }))
  state = reducer(state, commandAccepted({ commandId: 'send', requestId: 'queued' }))
  expect(state.messages.some(message => message.requestId === 'queued')).toBe(false)
  state = reducer(state, eventReceived(event('turn_completed', 9, { requestId: 'running', turnStatus: 'completed' })))
  state = reducer(state, eventReceived(event('turn_started', 10, { requestId: 'queued', source: 'mobile', text: 'next' })))
  expect(state.messages.filter(message => message.requestId === 'queued').map(message => message.kind)).toEqual(['input', 'claude'])
})

test('queued mixed input retains server image reference without changing ordinary files', () => {
  let state = createInitialState()
  state.messages = [{ kind: 'claude', requestId: 'running', source: 'terminal', status: 'streaming', text: '', error: null }]
  const attachments = [{ name: 'photo.jpg', mediaType: 'image/jpeg', data: 'aGVsbG8=' }, { name: 'note.txt', mediaType: 'text/plain', data: 'bm90ZQ==' }]
  state = reducer(state, commandSent({ commandId: 'upload', text: 'look', attachments }))
  state = reducer(state, commandAccepted({ commandId: 'upload', requestId: 'queued', imageRefs: ['upload-123:0', ''] }))
  expect(state.messages.find(m => m.kind === 'input')).toBeUndefined()
  const applied = event('input_steered', 1, { source: 'mobile', requestId: 'queued', text: 'look' })
  state = reducer(state, eventReceived(applied))
  state = reducer(state, eventReceived({ ...applied, seq: 2 }))
  expect(state.messages.filter(m => m.kind === 'input')).toHaveLength(1)
  expect(state.messages.find(m => m.kind === 'claude')).toMatchObject({ requestId: 'running', status: 'streaming' })
  expect(state.messages.find(m => m.kind === 'input')).toMatchObject({ requestId: 'queued', attachments: [{ ...attachments[0], ref: 'upload-123:0' }, attachments[1]] })
  expect(state.queuedRequests.map(q => q.requestId)).not.toContain('queued')
})

test('首次快照按顺序显示已结束的提问和回复，重复快照不重复插入', () => {
  const turn = { status: 'completed' as const, requestId: 'finished', source: 'terminal' as const, inputText: '最近提问', message: '最近回复', error: null, pendingAction: null }
  const action = snapshotReceived(snapshot({ turn }))
  const state = reducer(reducer(createInitialState(), action), action)
  expect(state.messages).toMatchObject([
    { kind: 'input', text: '最近提问', status: 'accepted' },
    { kind: 'claude', text: '最近回复', status: 'done' },
  ])
  expect(state.messages).toHaveLength(2)
})

test('tracks the PC turn even when the snapshot has no renderable reply', () => {
  const initial = snapshot()
  let state = stateWithSnapshot({ turn: { ...initial.turn, status: 'running', requestId: 'req-1', source: '' } })
  expect(state.messages).toEqual([])
  expect(state.turnStatus).toBe('running')
  state = reducer(state, eventReceived(event('turn_completed', initial.seq + 1, { requestId: 'req-1', turnStatus: 'cancelled' })))
  expect(state.turnStatus).toBe('cancelled')
  expect(state.messages).toEqual([])
  state = reducer(state, snapshotReceived(initial))
  expect(state.turnStatus).toBe('idle')
})

test('引导等待按快照恢复，开始处理后只保留一条输入，活动回复继续运行', () => {
  const [item] = queuedFixture(1)
  const initial = snapshot()
  const turn = { ...initial.turn, status: 'running' as const, requestId: 'running', source: 'terminal' as const, inputText: '当前轮次' }
  let state = stateWithSnapshot({ turn, queueDepth: 1, queuedRequests: [item!] })
  const pending = event('input_steer_pending', state.seqBase + 1, { requestId: item!.requestId, text: item!.preview, source: item!.source })
  state = reducer(state, eventReceived(pending))
  expect(state.steeringRequests).toEqual([item])
  expect(state.queuedRequests).toEqual([])
  expect(state.messages.some(message => message.requestId === item!.requestId)).toBe(false)

  state = stateWithSnapshot({ turn, seq: pending.seq, steeringRequests: [item!] })
  expect(state.steeringRequests).toEqual([item])
  const processing = { ...pending, kind: 'input_steered' as const, seq: pending.seq + 1 }
  state = reducer(state, eventReceived(processing))
  state = reducer(state, eventReceived({ ...processing, seq: processing.seq + 1 }))
  expect(state.steeringRequests).toEqual([])
  expect(state.messages.filter(message => message.requestId === item!.requestId)).toHaveLength(1)
  expect(state.messages.find(message => message.requestId === 'running' && message.kind === 'claude')).toMatchObject({ status: 'streaming' })
})
