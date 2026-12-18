import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import App from './App'
import { parsePairingFragment } from './protocol/pairing'
import { PROTOCOL_VERSION, STEER_PENDING_PROTOCOL_VERSION } from './protocol/types'
import { Capacitor } from '@capacitor/core'
import { testPCConnection } from './session/pcConnectionTest'
vi.mock('./session/pcConnectionTest', () => ({ testPCConnection: vi.fn(async () => ({ sessionId: '', ok: true, port: '7330', token: '', message: 'PC 服务连接成功' })) }))
import type { ExperiencePort } from './native/experience'
import { NativePairingLogic } from './native/pairingLogic'
import { App as CapacitorApp } from '@capacitor/app'

vi.mock('@capacitor/app', async (importOriginal) => {
  const { App } = await importOriginal<typeof import('@capacitor/app')>()
  return { App: { addListener: App.addListener, getInfo: vi.fn(async () => { throw new Error('native app info unavailable') }) } }
})


// 可编程假 WebSocket（与 client.test 相同形状）。
class FakeWebSocket {
  static instances: FakeWebSocket[] = []

  url: string
  sent: string[] = []
  closed = false
  readyState?: number
  onopen: (() => void) | null = null
  onmessage: ((event: { data: string }) => void) | null = null
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null

  constructor(url: string) {
    this.url = url
    FakeWebSocket.instances.push(this)
  }

  send(data: string) {
    this.sent.push(data)
  }

  close() {
    if (this.closed) return
    this.closed = true
    this.onclose?.()
  }

  serverOpen() {
    this.onopen?.()
  }

  serverMessage(data: unknown) {
    this.onmessage?.({ data: JSON.stringify(data) })
  }

  serverClose() {
    if (this.closed) return
    this.closed = true
    this.onclose?.()
  }
}

const PAIRING = {
  // 配对负载版本独立于传输层协议版本，固定为 1。
  version: 1,
  wsUrl: 'ws://127.0.0.1:8765/ws',
  sessionId: 'session-1',
  pairToken: 'test-token-placeholder',
  expiresAt: '2099-01-01T00:00:00Z',
}

const SNAPSHOT = {
  version: PROTOCOL_VERSION,
  type: 'snapshot',
  sessionId: 'session-1',
  commandId: '',
  requestId: '',
  seq: 7,
  payload: {
    connectionStatus: 'subscribed',
    snapshot: {
      sessionId: 'session-1',
      sessionStatus: 'ready',
      sessionError: null,
      seq: 7,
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
    },
  },
}

function fragmentOf(payload: unknown): string {
  const json = JSON.stringify(payload)
  const base64 = btoa(json).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
  return `#pair=${base64}`
}

beforeEach(() => {
  FakeWebSocket.instances = []
})

afterEach(() => {
  window.location.hash = ''
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function completeHandshake(socket: FakeWebSocket, snapshotMessage: unknown = SNAPSHOT, version = PROTOCOL_VERSION) {
  socket.serverOpen()
  socket.serverMessage({
    version, type: 'hello_ack', sessionId: '', commandId: '', requestId: '', seq: 0, payload: {},
  })
  socket.serverMessage({
    version, type: 'subscribed', sessionId: 'session-1', commandId: '', requestId: '', seq: 0, payload: {},
  })
  socket.serverMessage(snapshotMessage)
}

test('iOS v16 订阅恢复引导等待，处理后仍在原活动轮次', () => {
  vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('ios')
  window.location.hash = fragmentOf(PAIRING)
  render(<App cache={null} experience={null} socketFactory={url => new FakeWebSocket(url)} />)
  const socket = FakeWebSocket.instances[0]!
  const version = STEER_PENDING_PROTOCOL_VERSION
  const request = { requestId: 'steered', source: 'terminal', preview: '跟进事项' }
  const activeTurn = { ...SNAPSHOT.payload.snapshot.turn, requestId: 'active', status: 'running', source: 'terminal', message: '原有回复' }
  const snapshot = { ...SNAPSHOT, version, payload: { ...SNAPSHOT.payload,
    snapshot: { ...SNAPSHOT.payload.snapshot, turn: activeTurn, steeringRequests: [request] },
  } }
  act(() => completeHandshake(socket, snapshot, version))
  expect(screen.getByText('已发送，等待 Claude 处理')).toBeInTheDocument()
  expect(screen.getByText('跟进事项')).toBeInTheDocument()

  const deliver = (seq: number, kind: string, requestId: string, text: string) => {
    const event = { seq, kind, requestId, text, sessionId: PAIRING.sessionId, source: 'terminal', sessionStatus: '', turnStatus: '', error: null }
    act(() => socket.serverMessage({ version, seq, type: 'event', sessionId: PAIRING.sessionId, commandId: '', requestId, payload: { event } }))
  }
  deliver(8, 'input_steer_pending', 'steered', '跟进事项')
  expect(screen.getAllByText('已发送，等待 Claude 处理')).toHaveLength(1)
  deliver(9, 'input_steered', 'steered', '跟进事项')
  expect(screen.queryByText('已发送，等待 Claude 处理')).not.toBeInTheDocument()
  expect(screen.getAllByText('跟进事项')).toHaveLength(1)
  deliver(10, 'text_delta', 'active', '继续输出')
  expect(screen.getByText(/继续输出/)).toBeInTheDocument()
})

test.each(['ios', 'android'])('%s 显示等待和实际模型，子代理工具详情按需请求并可重试', async (platform) => {
  vi.spyOn(Capacitor, 'getPlatform').mockReturnValue(platform)
  const appListener = vi.spyOn(CapacitorApp, 'addListener').mockResolvedValue({ remove: async () => {} })
  window.location.hash = fragmentOf(PAIRING)
  render(<App cache={null} experience={null} socketFactory={url => new FakeWebSocket(url)} />)
  const socket = FakeWebSocket.instances[0]!
  expect(new URL(socket.url).searchParams.get('toolTitles')).toBe('1')
  const version = 14
  act(() => completeHandshake(socket, { ...SNAPSHOT, version }, version))
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '查看项目' } })
  fireEvent.click(screen.getByRole('button', { name: '发送' }))
  const sent = () => socket.sent.map(message => JSON.parse(message))
  const command = sent().find(message => message.type === 'command')
  const identity = { version, sessionId: 'session-1', requestId: 'turn-new' }
  const deliver = (seq: number, kind: string, fields: object) => {
    act(() => socket.serverMessage({ ...identity, type: 'event', commandId: '', seq, payload: {
      event: { sessionId: identity.sessionId, requestId: identity.requestId, seq, kind, source: 'mobile', text: '', sessionStatus: '', turnStatus: '', error: null, ...fields },
    } }))
  }
  act(() => socket.serverMessage({ ...identity, type: 'command_result', commandId: command.commandId, seq: 0,
    payload: { accepted: true, code: '', message: '' } }))
  expect(screen.getByText('等待处理')).toBeInTheDocument()
  deliver(8, 'turn_started', { turnStatus: 'running', text: '查看项目' })
  expect(screen.getByText('等待处理')).toBeInTheDocument()
  deliver(9, 'content_block', { block: { id: 'parent', kind: 'tool_use', toolUseId: 'agent', toolClass: 'builtin', toolName: 'Agent', preview: '分析目录' } })
  expect(screen.queryByText('等待处理')).not.toBeInTheDocument()
  deliver(10, 'content_block', { block: { id: 'child', kind: 'tool_use', toolUseId: 'read', parentToolUseId: 'agent', toolClass: 'builtin', toolName: 'Read', titleSummary: 'example.go', detailAvailable: true } })
  deliver(11, 'content_block', { block: { id: 'child-result', kind: 'tool_result', toolUseId: 'read', parentToolUseId: 'agent', isError: false, detailAvailable: true } })
  deliver(12, 'text_delta', { text: '已找到文件', model: 'actual-model' })
  expect(screen.getByText('actual-model')).toBeInTheDocument()
  expect(sent().some(message => message.type === 'tool_detail_get')).toBe(false)

  fireEvent.click(screen.getByTestId('activity-group-summary'))
  expect(screen.getByText('子代理 · 分析目录')).toBeInTheDocument()
  expect(screen.queryByText('Read · example.go')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: /^子代理 · 分析目录/ }))
  const dialog = screen.getByRole('dialog', { name: '子代理 · 分析目录' })
  fireEvent.click(within(dialog).getByRole('button', { name: /Read · example.go/ }))
  expect(within(dialog).getByRole('status')).toHaveTextContent('正在从电脑加载工具详情')
  const first = sent().find(message => message.type === 'tool_detail_get')
  expect(first).toMatchObject({ ...identity, payload: { toolUseId: 'read' }, seq: 0 })
  act(() => socket.serverMessage({ ...identity, type: 'tool_detail_result', seq: 0, commandId: first.commandId, payload: { toolUseId: 'read' } }))
  expect(await screen.findByText(/电脑端没有可读取的工具详情/)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '重试' }))
  const second = sent().filter(message => message.type === 'tool_detail_get').at(-1)
  expect(second.commandId).not.toBe(first.commandId)
  const output = 'first line\n    second line with original indentation'
  act(() => socket.serverMessage({ ...identity, type: 'tool_detail_result', seq: 0, commandId: second.commandId, payload: { toolUseId: 'read', detail: { output } } }))
  const detail = await screen.findByRole('dialog', { name: '子代理 · 分析目录' })
  await waitFor(() => expect(detail.querySelector('.subtool-detail__body pre code')?.textContent).toBe(output))
  expect(within(detail).getByText('成功')).toHaveClass('status-tag', 'status-tag--success')
  // Growing a long turn compacts its inline groups while the drawer is open.
  let seq = 13
  for (let index = 0; index < 7; index += 1) {
    deliver(seq++, 'content_block', { block: { id: `think-${index}`, kind: 'thinking', thinking: '看到了 **代码**' } })
    deliver(seq++, 'text_delta', { text: `片段 ${index}` })
  }
  deliver(seq, 'turn_completed', { turnStatus: 'completed' })
  // Growing a long turn keeps the merged process summary without closing the drawer.
  expect(screen.getByTestId('activity-group-summary')).toBeInTheDocument()
  expect(screen.getByRole('dialog', { name: '子代理 · 分析目录' })).toBe(detail)
  const swipe = (node: Element, x: number) => {
    fireEvent.touchStart(node, { touches: [{ clientX: x, clientY: 100 }] })
    fireEvent.touchEnd(node, { changedTouches: [{ clientX: x + 110, clientY: 102 }] })
  }
  swipe(detail.querySelector('.subtool-detail__body pre code')!, 18)
  swipe(detail, 80)
  expect(detail).toBeInTheDocument()
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  if (platform === 'android') {
    const onBack = appListener.mock.calls.filter(([name]) => name === 'backButton').at(-1)?.[1]
    expect(onBack).toBeDefined()
    act(() => (onBack as () => void)())
  } else swipe(detail, 12)
  expect(detail).toHaveClass('mobile-page--exit-back')
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(screen.getByRole('button', { name: /^子代理 · 分析目录/ })).not.toHaveAttribute('aria-expanded')
})

test('iOS 跨轮处理异步子代理状态，队列与当前回复继续更新', () => {
  vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('ios')
  window.location.hash = fragmentOf(PAIRING)
  render(<App cache={null} experience={null} socketFactory={url => new FakeWebSocket(url)} />)
  const socket = FakeWebSocket.instances[0]!
  const version = 14
  act(() => completeHandshake(socket, { ...SNAPSHOT, version, payload: {
    ...SNAPSHOT.payload, snapshot: { ...SNAPSHOT.payload.snapshot, canSteerQueue: true },
  } }, version))
  const send = (seq: number, kind: string, requestId: string, fields: object) => {
    act(() => socket.serverMessage({ version, sessionId: 'session-1', requestId, type: 'event', commandId: '', seq, payload: {
      event: { sessionId: 'session-1', requestId, seq, kind, source: '', text: '', sessionStatus: '', turnStatus: '', error: null, ...fields },
    } }))
  }
  const subagentTask = { requestId: 'origin', toolUseId: 'agent', status: 'running', summary: '后台检查' }
  send(8, 'turn_started', 'origin', { source: 'terminal', text: '开始检查', turnStatus: 'running' })
  send(9, 'content_block', 'origin', { block: { id: 'agent', kind: 'tool_use', toolUseId: 'agent', toolClass: 'builtin', toolName: 'Agent', titleSummary: '后台检查' } })
  send(10, 'subagent_task', 'origin', { subagentTask })
  send(11, 'turn_completed', 'origin', { turnStatus: 'completed' })
  expect(screen.getByTestId('session-status-compact')).toHaveTextContent('正在执行子任务')
  send(12, 'turn_started', 'next', { source: 'terminal', text: '开始下一轮', turnStatus: 'running' })
  send(13, 'queue_changed', '', { queue: [{ requestId: 'queued', source: 'mobile', preview: '等候消息' }] })
  send(14, 'content_block', 'origin', { block: { id: 'late', kind: 'tool_use', toolUseId: 'late', parentToolUseId: 'agent', toolClass: 'builtin', toolName: 'Read', titleSummary: 'late.go' } })
  send(15, 'subagent_task', 'origin', { subagentTask: { ...subagentTask, status: 'completed' } })
  send(16, 'text_delta', 'next', { source: 'terminal', text: '第二轮仍在执行' })
  send(17, 'text_delta', 'origin', { source: 'terminal', text: '原轮次的' })
  send(18, 'text_delta', 'origin', { source: 'terminal', text: '续答' })
  expect(socket.closed).toBe(false)
  const currentReply = screen.getByText('第二轮仍在执行')
  expect(screen.getByText('原轮次的续答').compareDocumentPosition(currentReply) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(screen.getByRole('button', { name: '查看排队队列（1）' })).toBeInTheDocument()
  fireEvent.click(screen.getByTestId('floating-cancel-turn'))
  expect(socket.sent.map(value => JSON.parse(value)).at(-1)).toMatchObject({ type: 'command', payload: { kind: 'cancel_turn', requestId: 'next' } })
  fireEvent.click(screen.getByTestId('activity-group-summary'))
  const panel = screen.getByRole('button', { name: /^子代理 · 后台检查/ })
  expect(panel).toHaveTextContent('成功')
  fireEvent.click(panel)
  expect(screen.getByText('Read · late.go')).toBeInTheDocument()
})

describe('App：无配对', () => {
  test('显示配对输入页', () => {
    window.location.hash = ''
    render(<App socketFactory={(url) => new FakeWebSocket(url)} />)
    expect(screen.getByText('连接 Claude 会话')).toBeInTheDocument()
  })

  test('无效 Fragment 显示原因并允许输入', () => {
    window.location.hash = '#pair=garbage'
    render(<App socketFactory={(url) => new FakeWebSocket(url)} />)
    expect(screen.getByText('配对信息无效')).toBeInTheDocument()
    expect(screen.getByRole('textbox')).toBeInTheDocument()
  })

  test('过期 Fragment 提示重新配对', () => {
    window.location.hash = fragmentOf({ ...PAIRING, expiresAt: '2020-01-01T00:00:00Z' })
    render(<App socketFactory={(url) => new FakeWebSocket(url)} />)
    expect(screen.getByText(/已过期/)).toBeInTheDocument()
  })
})

describe('App：自动连接与发送', () => {
  test('连接阶段展示认证与订阅状态', async () => {
    window.location.hash = fragmentOf(PAIRING)
    render(<App socketFactory={(url) => new FakeWebSocket(url)} />)
    const socket = FakeWebSocket.instances[0]!

    socket.serverOpen()
    await waitFor(() => {
      expect(screen.getByText('正在验证配对…')).toBeInTheDocument()
    })

    socket.serverMessage({
      version: PROTOCOL_VERSION, type: 'hello_ack', sessionId: '', commandId: '', requestId: '', seq: 0, payload: {},
    })
    await waitFor(() => {
      expect(screen.getByText('正在同步会话…')).toBeInTheDocument()
    })
  })

  test('有效 Fragment 自动连接并完成握手', async () => {
    window.location.hash = fragmentOf(PAIRING)
    render(<App socketFactory={(url) => new FakeWebSocket(url)} />)
    const socket = FakeWebSocket.instances[0]!
    expect(socket).toBeDefined()
    completeHandshake(socket)
    await waitFor(() => {
      expect(screen.getByText('已连接')).toBeInTheDocument()
    })
  })

  test('粘贴完整 Fragment 后连接成功', async () => {
    window.location.hash = ''
    render(<App socketFactory={(url) => new FakeWebSocket(url)} />)
    fireEvent.click(screen.getByRole('button', { name: '导入配对信息' }))
    fireEvent.change(screen.getByRole('textbox'), { target: { value: fragmentOf(PAIRING) } })
    fireEvent.click(screen.getByRole('button', { name: '连接' }))

    const socket = FakeWebSocket.instances[0]!
    expect(socket.url).toBe(PAIRING.wsUrl)
    completeHandshake(socket)
    await waitFor(() => {
      expect(screen.getByText('已连接')).toBeInTheDocument()
    })
  })

  test('粘贴 JSON 连接成功后可发送文本', async () => {
    window.location.hash = ''
    render(<App socketFactory={(url) => new FakeWebSocket(url)} />)
    fireEvent.click(screen.getByRole('button', { name: '导入配对信息' }))
    fireEvent.change(screen.getByRole('textbox'), { target: { value: JSON.stringify(PAIRING) } })
    fireEvent.click(screen.getByRole('button', { name: '连接' }))
    const socket = FakeWebSocket.instances[0]!
    completeHandshake(socket)
    await waitFor(() => {
      expect(screen.getByText('已连接')).toBeInTheDocument()
    })

    const input = screen.getByRole('textbox')
    fireEvent.change(input, { target: { value: '你好 Claude' } })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))

    const command = socket.sent.map((s) => JSON.parse(s)).find((m) => m.type === 'command')
    expect(command).toMatchObject({
      sessionId: 'session-1',
      payload: { kind: 'send_text', text: '你好 Claude' },
    })

    // 接受结果后显示已接收
    socket.serverMessage({
      version: PROTOCOL_VERSION,
      type: 'command_result',
      sessionId: 'session-1',
      commandId: command.commandId,
      requestId: 'req-9',
      seq: 0,
      payload: { accepted: true, code: '', message: '' },
    })
    await waitFor(() => {
      expect(screen.getByText(/已接收/)).toBeInTheDocument()
    })
  })

  test('等待 command result 时发送禁用', async () => {
    window.location.hash = fragmentOf(PAIRING)
    render(<App socketFactory={(url) => new FakeWebSocket(url)} />)
    const socket = FakeWebSocket.instances[0]!
    completeHandshake(socket)
    await waitFor(() => {
      expect(screen.getByText('已连接')).toBeInTheDocument()
    })

    fireEvent.change(screen.getByRole('textbox'), { target: { value: '第一条' } })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    expect(screen.getByRole('button', { name: '发送' })).toBeDisabled()
  })
})

describe('App：断线与重连', () => {
  test('活动 Session 注册页面可见性监听且不自动重连', async () => {
    const addEventListener = vi.spyOn(document, 'addEventListener')
    window.location.hash = fragmentOf(PAIRING)
    render(<App socketFactory={(url) => new FakeWebSocket(url)} />)
    expect(addEventListener).toHaveBeenCalledWith('visibilitychange', expect.any(Function))

    expect(FakeWebSocket.instances).toHaveLength(1)
    document.dispatchEvent(new Event('visibilitychange'))
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1))
    addEventListener.mockRestore()
  })

  test('运行期断线显示已断开，不自动重连，可显式重连', async () => {
    window.location.hash = fragmentOf(PAIRING)
    render(<App socketFactory={(url) => new FakeWebSocket(url)} />)
    const first = FakeWebSocket.instances[0]!
    act(() => completeHandshake(first))
    await waitFor(() => {
      expect(screen.getByText('已连接')).toBeInTheDocument()
    })

    act(() => first.serverClose())
    await waitFor(() => {
      expect(screen.getByText('已断开')).toBeInTheDocument()
    })
    // 不自动重连：仍只有一个 WebSocket 实例
    expect(FakeWebSocket.instances).toHaveLength(1)

    fireEvent.click(screen.getByRole('button', { name: '重连' }))
    await waitFor(() => {
      expect(FakeWebSocket.instances).toHaveLength(2)
    })
    completeHandshake(FakeWebSocket.instances[1]!)
    await waitFor(() => {
      expect(screen.getByText('已连接')).toBeInTheDocument()
    })
  })

  test('断线时 pending command 标记结果未知', async () => {
    window.location.hash = fragmentOf(PAIRING)
    render(<App socketFactory={(url) => new FakeWebSocket(url)} />)
    const socket = FakeWebSocket.instances[0]!
    completeHandshake(socket)
    await waitFor(() => {
      expect(screen.getByText('已连接')).toBeInTheDocument()
    })

    fireEvent.change(screen.getByRole('textbox'), { target: { value: '悬而未决' } })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    socket.serverClose()
    await waitFor(() => {
      expect(screen.getByText(/结果未知/)).toBeInTheDocument()
    })
  })
})

describe('App：返回列表', () => {
  test('清除 Fragment、保持连接并保留列表记录', async () => {
    window.location.hash = fragmentOf(PAIRING)
    render(<App socketFactory={(url) => new FakeWebSocket(url)} />)
    const socket = FakeWebSocket.instances[0]!
    completeHandshake(socket)
    await waitFor(() => {
      expect(screen.getByText('已连接')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByLabelText('返回'))

    expect(screen.getByText('会话列表')).toBeInTheDocument()
    expect(screen.getByTestId('session-list-item')).toBeInTheDocument()
    expect(window.location.hash).toBe('')
    expect(socket.closed).toBe(false)
  })

  test('从列表再进入复用同一 Session 连接', async () => {
    window.location.hash = fragmentOf(PAIRING)
    render(<App socketFactory={(url) => new FakeWebSocket(url)} />)
    completeHandshake(FakeWebSocket.instances[0]!)
    await waitFor(() => {
      expect(screen.getByText('已连接')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByLabelText('返回'))
    fireEvent.click(screen.getByTestId('session-list-item'))

    expect(FakeWebSocket.instances).toHaveLength(1)
    expect(screen.getByText('已连接')).toBeInTheDocument()
  })

  test('从详情返回列表恢复列表滚动位置', async () => {
    window.location.hash = fragmentOf(PAIRING)
    render(<App socketFactory={(url) => new FakeWebSocket(url)} />)
    act(() => completeHandshake(FakeWebSocket.instances[0]!))
    await waitFor(() => expect(screen.getByLabelText('返回')).toBeInTheDocument())

    fireEvent.click(screen.getByLabelText('返回'))
    const list = document.querySelector<HTMLElement>('[data-mobile-page="list"] .session-list-scroll')!
    list.scrollTop = 74
    fireEvent.scroll(list)
    fireEvent.click(screen.getByTestId('session-list-item'))
    fireEvent.click(screen.getByLabelText('返回'))

    expect(document.querySelector<HTMLElement>('[data-mobile-page="list"] .session-list-scroll')?.scrollTop).toBe(74)
  })

  test('返回列表再进入保留本次 App 生命周期内已见消息', async () => {
    window.location.hash = fragmentOf(PAIRING)
    render(<App socketFactory={(url) => new FakeWebSocket(url)} />)
    completeHandshake(FakeWebSocket.instances[0]!, {
      ...SNAPSHOT,
      payload: {
        ...SNAPSHOT.payload,
        snapshot: {
          ...SNAPSHOT.payload.snapshot,
          turn: {
            ...SNAPSHOT.payload.snapshot.turn,
            status: 'completed',
            requestId: 'req-seen',
            message: '已经看到的回复',
          },
        },
      },
    })
    await waitFor(() => expect(screen.getByText('已经看到的回复')).toBeInTheDocument())

    fireEvent.click(screen.getByLabelText('返回'))
    fireEvent.click(screen.getByTestId('session-list-item'))
    expect(FakeWebSocket.instances).toHaveLength(1)
    expect(screen.getByText('已经看到的回复')).toBeInTheDocument()
  })
})

describe('App：多 Session 生命周期', () => {
  test('iOS 目录配对提示在页面内显示，返回设置后保留', async () => {
    vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('ios')
    const firstPairing = { ...PAIRING, pcId: '0123456789abcdef0123456789abcdef', pcName: 'QA Mac' }
    const snapshot = { ...SNAPSHOT, version: 3, payload: { ...SNAPSHOT.payload, snapshot: { ...SNAPSHOT.payload.snapshot, projectCwd: '/work/alpha' } } }
    window.location.hash = fragmentOf(firstPairing)
    render(<App socketFactory={(url) => new FakeWebSocket(url)} />)
    act(() => completeHandshake(FakeWebSocket.instances[0]!, snapshot, 3))
    await waitFor(() => expect(screen.getByLabelText('返回')).toBeInTheDocument())
    fireEvent.click(screen.getByLabelText('返回'))
    act(() => FakeWebSocket.instances[0]!.serverClose())
    fireEvent.click(screen.getByRole('button', { name: '在 alpha 新建会话' }))
    expect(screen.getByText('目标电脑：QA Mac')).toBeInTheDocument()
    expect(screen.getByLabelText('返回')).toBeInTheDocument()
    expect(screen.queryByText(/请扫描目标电脑和目录/, { selector: 'p' })).not.toBeInTheDocument()
    expect(screen.getByText(/请扫描目标电脑和目录/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '设置' }))
    fireEvent.click(screen.getByLabelText('返回'))
    expect(screen.getByText(/请扫描目标电脑和目录/)).toBeInTheDocument()
    vi.restoreAllMocks()
  })

  test('配对进入设置后返回原配对页并清除上次错误，使用返回动画', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    window.location.hash = fragmentOf(PAIRING)
    const { container } = render(<App socketFactory={(url) => new FakeWebSocket(url)} />)
    act(() => completeHandshake(FakeWebSocket.instances[0]!))
    await waitFor(() => expect(screen.getByLabelText('返回')).toBeInTheDocument())
    fireEvent.click(screen.getByLabelText('返回'))
    fireEvent.click(screen.getByRole('button', { name: '新增配对' }))
    fireEvent.click(screen.getByRole('button', { name: '导入配对信息' }))
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'invalid' } })
    fireEvent.click(screen.getByRole('button', { name: '连接' }))
    expect(screen.getByText('配对信息无效')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '设置' }))
    expect(screen.queryByText('PC 管理')).not.toBeInTheDocument()
    fireEvent.click(container.querySelector('[data-mobile-page="settings"] [aria-label="返回"]')!)
    expect(screen.getByText('连接 Claude 会话')).toBeInTheDocument()
    expect(screen.queryByText('配对信息无效')).not.toBeInTheDocument()
    expect(container.querySelector('[data-mobile-page="pairing"]')).toHaveClass('mobile-page--enter-back')
  })

  test.each([
    ['错误电脑', 'abcdef0123456789abcdef0123456789', '/work/alpha'],
    ['错误目录', '0123456789abcdef0123456789abcdef', '/work/beta'],
    ['缺少电脑身份', undefined, '/work/alpha'],
    ['缺少目录', '0123456789abcdef0123456789abcdef', undefined],
  ])('目录定向配对拒绝%s，正确配对可重试', async (_label, pcId, cwd) => {
    const firstPairing = { ...PAIRING, pcId: '0123456789abcdef0123456789abcdef' }
    const snapshot = { ...SNAPSHOT, version: 3, payload: { ...SNAPSHOT.payload, snapshot: { ...SNAPSHOT.payload.snapshot, projectCwd: '/work/alpha' } } }
    window.location.hash = fragmentOf(firstPairing)
    render(<App socketFactory={(url) => new FakeWebSocket(url)} />)
    act(() => completeHandshake(FakeWebSocket.instances[0]!, snapshot, 3))
    await waitFor(() => expect(screen.getByLabelText('返回')).toBeInTheDocument())
    fireEvent.click(screen.getByLabelText('返回'))
    act(() => FakeWebSocket.instances[0]!.serverClose())
    fireEvent.click(screen.getByRole('button', { name: '在 alpha 新建会话' }))
    expect(screen.getByText(/请扫描目标电脑和目录/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '设置' }))
    fireEvent.click(screen.getByLabelText('返回'))
    expect(screen.getByText(/请扫描目标电脑和目录/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '导入配对信息' }))
    const submit = (payload: unknown) => {
      fireEvent.change(screen.getByRole('textbox'), { target: { value: JSON.stringify(payload) } })
      fireEvent.click(screen.getByRole('button', { name: '连接' }))
    }
    submit({ ...firstPairing, pcId })
    act(() => completeHandshake(FakeWebSocket.instances[1]!, { ...snapshot, payload: { ...snapshot.payload, snapshot: { ...snapshot.payload.snapshot, projectCwd: cwd } } }, 3))
    expect(FakeWebSocket.instances[1]!.closed).toBe(true)
    expect(screen.getByText(/请扫描目标电脑和目录/)).toBeInTheDocument()
    submit(firstPairing)
    act(() => completeHandshake(FakeWebSocket.instances[2]!, snapshot, 3))
    await waitFor(() => expect(screen.getByLabelText('返回')).toBeInTheDocument())
    expect(screen.queryByText(/请扫描目标电脑和目录/)).not.toBeInTheDocument()
  })

  test('筛选 PC 后新增其他 PC 的配对，返回列表自动切换到新 PC', async () => {
    const firstPairing = { ...PAIRING, pcId: '0123456789abcdef0123456789abcdef', pcName: 'Mac' }
    window.location.hash = fragmentOf(firstPairing)
    render(<App socketFactory={(url) => new FakeWebSocket(url)} />)
    act(() => completeHandshake(FakeWebSocket.instances[0]!))
    await waitFor(() => expect(screen.getByText('已连接')).toBeInTheDocument())
    fireEvent.click(screen.getByLabelText('返回'))
    fireEvent.click(screen.getByRole('button', { name: '新增配对' }))
    const secondPairing = { ...PAIRING, sessionId: 'session-2', pcId: 'abcdef0123456789abcdef0123456789', pcName: 'Studio' }
    fireEvent.click(screen.getByRole('button', { name: '导入配对信息' }))
    fireEvent.change(screen.getByRole('textbox'), { target: { value: JSON.stringify(secondPairing) } })
    fireEvent.click(screen.getByRole('button', { name: '连接' }))
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(2))
    act(() => completeHandshake(FakeWebSocket.instances[1]!, { ...SNAPSHOT, sessionId: 'session-2', payload: { ...SNAPSHOT.payload, snapshot: { ...SNAPSHOT.payload.snapshot, sessionId: 'session-2' } } }))
    await waitFor(() => expect(screen.getByText('已连接')).toBeInTheDocument())
    fireEvent.click(screen.getByLabelText('返回'))
    expect(screen.getByLabelText('当前电脑 Studio')).toBeInTheDocument()
    expect(screen.queryByLabelText('当前电脑 Mac')).not.toBeInTheDocument()
  })

  test('从已配对 A 创建 B，不关闭 A，并可用同一 commandId 断线重试', async () => {
    window.location.hash = fragmentOf({ ...PAIRING, wsUrl: 'ws://10.0.0.8:8765/ws', pcId: '0123456789abcdef0123456789abcdef', capabilities: ['create_session', 'stop_session'] })
    render(<App socketFactory={(url) => new FakeWebSocket(url)} />)
    const first = FakeWebSocket.instances[0]!
    const projectSnapshot = { ...SNAPSHOT, version: 3, payload: { ...SNAPSHOT.payload, snapshot: { ...SNAPSHOT.payload.snapshot, projectCwd: '/work/alpha' } } }
    completeHandshake(first, projectSnapshot, 3)
    await waitFor(() => expect(screen.getByLabelText('返回')).toBeInTheDocument())
    fireEvent.click(screen.getByLabelText('返回'))
    fireEvent.click(screen.getByRole('button', { name: '在 alpha 新建会话' }))
    const create = JSON.parse(first.sent.at(-1)!)
    expect(create).toMatchObject({ type: 'create_session', sessionId: 'session-1', payload: {} })
    act(() => first.serverClose())
    fireEvent.click(screen.getByTestId('session-list-item'))
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(2))
    const retrySocket = FakeWebSocket.instances[1]!
    act(() => completeHandshake(retrySocket, projectSnapshot, 3))
    await waitFor(() => {
      expect(JSON.parse(retrySocket.sent.at(-1)!)).toMatchObject({ type: 'create_session', commandId: create.commandId })
    })
    act(() => retrySocket.serverMessage({
      version: 3, type: 'create_session_result', sessionId: 'session-1', commandId: create.commandId,
      requestId: '', seq: 0,
      payload: {
        accepted: true, code: '', message: '',
        pairing: { ...PAIRING, wsUrl: 'ws://192.168.1.8:8766/ws', pcId: '0123456789abcdef0123456789abcdef', sessionId: 'session-2', pairToken: 'second-fixture-token', capabilities: ['create_session', 'stop_session'] },
      },
    }))
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(3))
    expect(FakeWebSocket.instances[2]!.url).toBe('ws://10.0.0.8:8766/ws')
    expect(screen.queryByText('连接 Claude 会话')).not.toBeInTheDocument()
    expect(retrySocket.closed).toBe(false)
    act(() => completeHandshake(FakeWebSocket.instances[2]!, { ...SNAPSHOT, sessionId: 'session-2', payload: { ...SNAPSHOT.payload, snapshot: { ...SNAPSHOT.payload.snapshot, sessionId: 'session-2' } } }))
    await waitFor(() => expect(screen.getByText('已连接')).toBeInTheDocument())
    expect(window.location.hash).toContain('#pair=')
    const paired = parsePairingFragment(window.location.hash, Date.now())
    expect(paired.ok && paired.value.sessionId).toBe('session-2')
    expect(paired.ok && paired.value.wsUrl).toBe('ws://10.0.0.8:8766/ws')
  })

  test.each([
    ['internal', '电脑端未能新建会话'],
    ['session_unavailable', '来源会话已不可用'],
    ['create_rate_limited', '新建太频繁'],
  ])('目录新建只发一次并提示电脑端返回的 %s', async (code, message) => {
    window.location.hash = fragmentOf({ ...PAIRING, capabilities: ['create_session'] })
    render(<App socketFactory={(url) => new FakeWebSocket(url)} />)
    const socket = FakeWebSocket.instances[0]!
    const snapshot = { ...SNAPSHOT, version: 3, payload: { ...SNAPSHOT.payload, snapshot: { ...SNAPSHOT.payload.snapshot, projectCwd: '/work/alpha' } } }
    act(() => completeHandshake(socket, snapshot, 3))
    await waitFor(() => expect(screen.getByLabelText('返回')).toBeInTheDocument())
    fireEvent.click(screen.getByLabelText('返回'))
    const add = screen.getByRole('button', { name: '在 alpha 新建会话' })
    fireEvent.click(add)
    fireEvent.click(add)
    const commands = socket.sent.map(frame => JSON.parse(frame)).filter(frame => frame.type === 'create_session')
    expect(commands).toHaveLength(1)
    act(() => socket.serverMessage({
      version: 3, type: 'create_session_result', sessionId: 'session-1', commandId: commands[0].commandId,
      requestId: '', seq: 0, payload: { accepted: false, code, message: 'detail from host' },
    }))
    expect(screen.getAllByRole('status').some(status => status.textContent?.includes(message))).toBe(true)
  })

  test('目录新建发现列表尚未刷新的断线时不发送请求', async () => {
    window.location.hash = fragmentOf({ ...PAIRING, capabilities: ['create_session'] })
    render(<App socketFactory={(url) => new FakeWebSocket(url)} />)
    const socket = FakeWebSocket.instances[0]!
    const snapshot = { ...SNAPSHOT, version: 3, payload: { ...SNAPSHOT.payload, snapshot: { ...SNAPSHOT.payload.snapshot, projectCwd: '/work/alpha' } } }
    act(() => completeHandshake(socket, snapshot, 3))
    await waitFor(() => expect(screen.getByLabelText('返回')).toBeInTheDocument())
    fireEvent.click(screen.getByLabelText('返回'))
    socket.readyState = 3
    fireEvent.click(screen.getByRole('button', { name: '在 alpha 新建会话' }))
    expect(socket.sent.some(frame => JSON.parse(frame).type === 'create_session')).toBe(false)
    expect(screen.getAllByRole('status').some(status => status.textContent?.includes('请下拉刷新后重试'))).toBe(true)
  })

  test('创建成功但新连接失败时保留列表并提示电脑已创建', async () => {
    window.location.hash = fragmentOf({ ...PAIRING, capabilities: ['create_session'] })
    render(<App socketFactory={(url) => new FakeWebSocket(url)} />)
    const first = FakeWebSocket.instances[0]!
    const snapshot = { ...SNAPSHOT, version: 3, payload: { ...SNAPSHOT.payload, snapshot: { ...SNAPSHOT.payload.snapshot, projectCwd: '/work/alpha' } } }
    act(() => completeHandshake(first, snapshot, 3))
    await waitFor(() => expect(screen.getByLabelText('返回')).toBeInTheDocument())
    fireEvent.click(screen.getByLabelText('返回'))
    fireEvent.click(screen.getByRole('button', { name: '在 alpha 新建会话' }))
    const command = JSON.parse(first.sent.at(-1)!)
    act(() => first.serverMessage({ version: 3, type: 'create_session_result', sessionId: 'session-1', commandId: command.commandId, requestId: '', seq: 0, payload: { accepted: true, code: '', message: '', pairing: { ...PAIRING, sessionId: 'session-2' } } }))
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(2))
    act(() => FakeWebSocket.instances[1]!.serverClose())
    expect(screen.getByText(/电脑已创建会话，但手机连接失败/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '在 alpha 新建会话' })).toBeInTheDocument()
    expect(screen.queryByText('连接 Claude 会话')).not.toBeInTheDocument()
  })

  test('创建返回不匹配的电脑身份时不连接', async () => {
    window.location.hash = fragmentOf({ ...PAIRING, pcId: '0123456789abcdef0123456789abcdef', capabilities: ['create_session'] })
    render(<App socketFactory={(url) => new FakeWebSocket(url)} />)
    const first = FakeWebSocket.instances[0]!
    const snapshot = { ...SNAPSHOT, version: 3, payload: { ...SNAPSHOT.payload, snapshot: { ...SNAPSHOT.payload.snapshot, projectCwd: '/work/alpha' } } }
    act(() => completeHandshake(first, snapshot, 3))
    await waitFor(() => expect(screen.getByLabelText('返回')).toBeInTheDocument())
    fireEvent.click(screen.getByLabelText('返回'))
    fireEvent.click(screen.getByRole('button', { name: '在 alpha 新建会话' }))
    const command = JSON.parse(first.sent.at(-1)!)
    act(() => first.serverMessage({ version: 3, type: 'create_session_result', sessionId: 'session-1', commandId: command.commandId, requestId: '', seq: 0, payload: { accepted: true, code: '', message: '', pairing: { ...PAIRING, pcId: 'abcdef0123456789abcdef0123456789', sessionId: 'session-2' } } }))
    expect(FakeWebSocket.instances).toHaveLength(1)
    expect(screen.getByText(/电脑已创建会话，但无法验证连接地址/)).toBeInTheDocument()
  })

  test('切换到第二个 Session 时两个连接同时保持', async () => {
    window.location.hash = fragmentOf(PAIRING)
    render(<App socketFactory={(url) => new FakeWebSocket(url)} />)
    const first = FakeWebSocket.instances[0]!
    completeHandshake(first)
    await waitFor(() => {
      expect(screen.getByText('已连接')).toBeInTheDocument()
    })

    // 返回列表后新增第二个配对。
    fireEvent.click(screen.getByLabelText('返回'))
    expect(first.closed).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: '新增配对' }))
    fireEvent.click(screen.getByRole('button', { name: '导入配对信息' }))
    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: JSON.stringify({ ...PAIRING, sessionId: 'session-2' }) },
    })
    fireEvent.click(screen.getByRole('button', { name: '连接' }))

    await waitFor(() => {
      expect(FakeWebSocket.instances).toHaveLength(2)
    })
    expect(FakeWebSocket.instances.filter((s) => !s.closed)).toHaveLength(2)
    act(() => completeHandshake(FakeWebSocket.instances[1]!, { ...SNAPSHOT, sessionId: 'session-2', payload: { ...SNAPSHOT.payload, snapshot: { ...SNAPSHOT.payload.snapshot, sessionId: 'session-2' } } }))
    await waitFor(() => expect(screen.getByText('已连接')).toBeInTheDocument())

    fireEvent.click(screen.getByLabelText('返回'))

    // 两个 Session 都在列表中，且仍保持连接。
    expect(screen.getAllByTestId('session-list-item')).toHaveLength(2)
    expect(FakeWebSocket.instances.filter((s) => !s.closed)).toHaveLength(2)
  })

  test('同一 sessionId 重新配对后列表不重复', async () => {
    window.location.hash = fragmentOf(PAIRING)
    render(<App socketFactory={(url) => new FakeWebSocket(url)} />)
    const first = FakeWebSocket.instances[0]!
    completeHandshake(first)
    await waitFor(() => {
      expect(screen.getByText('已连接')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByLabelText('返回'))
    fireEvent.click(screen.getByRole('button', { name: '新增配对' }))
    fireEvent.click(screen.getByRole('button', { name: '导入配对信息' }))
    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: JSON.stringify({ ...PAIRING, pairToken: 'replacement-token' }) },
    })
    fireEvent.click(screen.getByRole('button', { name: '连接' }))
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(2))
    expect(first.closed).toBe(false)
    act(() => completeHandshake(FakeWebSocket.instances[1]!))
    await waitFor(() => expect(first.closed).toBe(true))
    fireEvent.click(screen.getByLabelText('返回'))

    expect(screen.getAllByTestId('session-list-item')).toHaveLength(1)
  })

  test('查看第二个 Session 时第一个仍接收消息并在列表标记未读', async () => {
    window.location.hash = fragmentOf(PAIRING)
    render(<App socketFactory={(url) => new FakeWebSocket(url)} />)
    const first = FakeWebSocket.instances[0]!
    completeHandshake(first)
    await waitFor(() => expect(screen.getByText('已连接')).toBeInTheDocument())

    fireEvent.click(screen.getByLabelText('返回'))
    fireEvent.click(screen.getByRole('button', { name: '新增配对' }))
    fireEvent.click(screen.getByRole('button', { name: '导入配对信息' }))
    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: JSON.stringify({ ...PAIRING, sessionId: 'session-2' }) },
    })
    fireEvent.click(screen.getByRole('button', { name: '连接' }))

    first.serverMessage(turnStartedAt(8))
    first.serverMessage({
      version: PROTOCOL_VERSION, type: 'event', sessionId: 'session-1', commandId: '', requestId: 'req-pc', seq: 9,
      payload: { event: { seq: 9, kind: 'text_delta', sessionId: 'session-1', requestId: 'req-pc', source: 'terminal', text: '后台收到的回复', sessionStatus: '', turnStatus: '', error: null } },
    })

    fireEvent.click(screen.getByLabelText('返回'))
    await waitFor(() => expect(screen.getByLabelText('未读')).toBeInTheDocument())
    expect(screen.getByText('进行中')).toBeInTheDocument()
    fireEvent.click(screen.getAllByTestId('session-list-item')[0]!)
    expect(screen.getByText('后台收到的回复')).toBeInTheDocument()
  })

  test('App 卸载关闭全部 Session 连接', async () => {
    window.location.hash = fragmentOf(PAIRING)
    const rendered = render(<App socketFactory={(url) => new FakeWebSocket(url)} />)
    completeHandshake(FakeWebSocket.instances[0]!)
    await waitFor(() => expect(screen.getByText('已连接')).toBeInTheDocument())
    rendered.unmount()
    expect(FakeWebSocket.instances.every((socket) => socket.closed)).toBe(true)
  })

  test('删除一个 Session 只关闭它自己的连接', async () => {
    window.location.hash = fragmentOf(PAIRING)
    render(<App socketFactory={(url) => new FakeWebSocket(url)} />)
    const first = FakeWebSocket.instances[0]!
    completeHandshake(first)
    await waitFor(() => expect(screen.getByText('已连接')).toBeInTheDocument())

    fireEvent.click(screen.getByLabelText('返回'))
    fireEvent.click(screen.getByRole('button', { name: '新增配对' }))
    fireEvent.click(screen.getByRole('button', { name: '导入配对信息' }))
    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: JSON.stringify({ ...PAIRING, sessionId: 'session-2' }) },
    })
    fireEvent.click(screen.getByRole('button', { name: '连接' }))
    const second = FakeWebSocket.instances[1]!
    act(() => completeHandshake(second, { ...SNAPSHOT, sessionId: 'session-2', payload: { ...SNAPSHOT.payload, snapshot: { ...SNAPSHOT.payload.snapshot, sessionId: 'session-2' } } }))
    await waitFor(() => expect(screen.getByText('已连接')).toBeInTheDocument())
    fireEvent.click(screen.getByLabelText('返回'))
    fireEvent.click(screen.getAllByRole('button', { name: /更多操作/ })[0]!)
    fireEvent.click(screen.getByText('删除'))

    expect(first.closed).toBe(true)
    expect(second.closed).toBe(false)
    expect(screen.getAllByTestId('session-list-item')).toHaveLength(1)
  })

  test('删除列表记录后回到配对页', async () => {
    window.location.hash = fragmentOf(PAIRING)
    render(<App socketFactory={(url) => new FakeWebSocket(url)} />)
    completeHandshake(FakeWebSocket.instances[0]!)
    await waitFor(() => {
      expect(screen.getByText('已连接')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByLabelText('返回'))
    fireEvent.click(screen.getByRole('button', { name: /更多操作/ }))
    fireEvent.click(screen.getByText('删除'))

    // 列表为空时直接回到配对输入页。
    expect(screen.getByText('连接 Claude 会话')).toBeInTheDocument()
  })
})

describe('App：刷新边界', () => {
  test('无 Fragment 时列表为空，不恢复任何记录', () => {
    window.location.hash = ''
    render(<App socketFactory={(url) => new FakeWebSocket(url)} />)

    expect(screen.getByText('连接 Claude 会话')).toBeInTheDocument()
    expect(screen.queryByTestId('session-list-item')).not.toBeInTheDocument()
    expect(FakeWebSocket.instances).toHaveLength(0)
  })

  test('详情页 Fragment 只恢复当前 Session，不恢复其他记录与旧消息', async () => {
    window.location.hash = fragmentOf(PAIRING)
    render(<App socketFactory={(url) => new FakeWebSocket(url)} />)
    completeHandshake(FakeWebSocket.instances[0]!)
    await waitFor(() => {
      expect(screen.getByText('已连接')).toBeInTheDocument()
    })

    // 只有 Fragment 中的这一个会话，且消息流为空（不做 replay）。
    expect(screen.getByTestId('message-feed').textContent).toBe('')
    fireEvent.click(screen.getByLabelText('返回'))
    expect(screen.getAllByTestId('session-list-item')).toHaveLength(1)
  })
})

describe('App：unauthorized 配对失效', () => {
  test('服务端拒绝认证后引导更换配对，禁用重连', async () => {
    window.location.hash = fragmentOf(PAIRING)
    render(<App socketFactory={(url) => new FakeWebSocket(url)} />)
    const socket = FakeWebSocket.instances[0]!
    socket.serverOpen()
    socket.serverMessage({
      version: PROTOCOL_VERSION,
      type: 'error',
      sessionId: '',
      commandId: '',
      requestId: '',
      seq: 0,
      payload: { code: 'unauthorized', message: 'invalid pair token' },
    })
    await waitFor(() => {
      expect(screen.getByTestId('pairing-error')).toBeInTheDocument()
    })
    expect(screen.queryByRole('button', { name: '重连' })).not.toBeInTheDocument()
    // 配对失效后通过返回列表重新配对。
    expect(screen.queryByTestId('session-list-item')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '连接' })).toBeEnabled()
  })

  test('已连接后配对失效会禁用发送并标记 pending 结果未知', async () => {
    window.location.hash = fragmentOf(PAIRING)
    render(<App socketFactory={(url) => new FakeWebSocket(url)} />)
    const socket = FakeWebSocket.instances[0]!
    completeHandshake(socket)
    await waitFor(() => {
      expect(screen.getByText('已连接')).toBeInTheDocument()
    })

    fireEvent.change(screen.getByRole('textbox'), { target: { value: '未决消息' } })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    socket.serverMessage({
      version: PROTOCOL_VERSION,
      type: 'error',
      sessionId: '',
      commandId: '',
      requestId: '',
      seq: 0,
      payload: { code: 'unauthorized', message: 'invalid pair token' },
    })

    await waitFor(() => {
      expect(screen.getByText(/配对验证未通过/)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: '发送' })).toBeDisabled()
      expect(screen.getByText(/结果未知/)).toBeInTheDocument()
    })
    fireEvent.click(screen.getByRole('button', { name: '重连' }))
    const retry = FakeWebSocket.instances.at(-1)!
    expect(retry).not.toBe(socket)
    completeHandshake(retry)
    await waitFor(() => expect(screen.getByText('已连接')).toBeInTheDocument())
  })
})

// ---- A5.1：PC 输入实时同步与手机输入去重 ----

describe('App：A5.1 PC 输入与去重', () => {
  test('PC 端 turn_started 显示电脑端正文并紧随 Claude 回复', async () => {
    window.location.hash = fragmentOf(PAIRING)
    render(<App socketFactory={(url) => new FakeWebSocket(url)} />)
    const socket = FakeWebSocket.instances[0]!
    completeHandshake(socket)
    await waitFor(() => {
      expect(screen.getByText('已连接')).toBeInTheDocument()
    })

    socket.serverMessage({
      version: PROTOCOL_VERSION, type: 'event', sessionId: 'session-1', commandId: '', requestId: 'req-pc', seq: 8,
      payload: { event: { seq: 8, kind: 'turn_started', sessionId: 'session-1', requestId: 'req-pc', source: 'terminal', text: '来自电脑的问题', sessionStatus: '', turnStatus: 'running', error: null } },
    })
    socket.serverMessage({
      version: PROTOCOL_VERSION, type: 'event', sessionId: 'session-1', commandId: '', requestId: 'req-pc', seq: 9,
      payload: { event: { seq: 9, kind: 'text_delta', sessionId: 'session-1', requestId: 'req-pc', source: 'terminal', text: '电脑的回答', sessionStatus: '', turnStatus: '', error: null } },
    })

    await waitFor(() => {
      expect(screen.getByText('来自电脑的问题')).toBeInTheDocument()
    })
    expect(screen.getByText(/电脑端/)).toBeInTheDocument()
    expect(screen.getByText('电脑的回答')).toBeInTheDocument()
  })

  test('手机发送后正文只出现一次（command_result 与 turn_started 去重）', async () => {
    window.location.hash = fragmentOf(PAIRING)
    render(<App socketFactory={(url) => new FakeWebSocket(url)} />)
    const socket = FakeWebSocket.instances[0]!
    completeHandshake(socket)
    await waitFor(() => {
      expect(screen.getByText('已连接')).toBeInTheDocument()
    })

    fireEvent.change(screen.getByRole('textbox'), { target: { value: '手机提问' } })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    const command = socket.sent.map((s) => JSON.parse(s)).find((m) => m.type === 'command')

    socket.serverMessage({
      version: PROTOCOL_VERSION, type: 'command_result', sessionId: 'session-1',
      commandId: command.commandId, requestId: 'req-m', seq: 0,
      payload: { accepted: true, code: '', message: '' },
    })
    socket.serverMessage({
      version: PROTOCOL_VERSION, type: 'event', sessionId: 'session-1', commandId: '', requestId: 'req-m', seq: 8,
      payload: { event: { seq: 8, kind: 'turn_started', sessionId: 'session-1', requestId: 'req-m', source: 'mobile', text: '手机提问', sessionStatus: '', turnStatus: 'running', error: null } },
    })
    socket.serverMessage({
      version: PROTOCOL_VERSION, type: 'event', sessionId: 'session-1', commandId: '', requestId: 'req-m', seq: 9,
      payload: { event: { seq: 9, kind: 'text_delta', sessionId: 'session-1', requestId: 'req-m', source: 'mobile', text: '答', sessionStatus: '', turnStatus: '', error: null } },
    })

    await waitFor(() => {
      expect(screen.getByText('答')).toBeInTheDocument()
    })
    expect(screen.getAllByText('手机提问')).toHaveLength(1)
    expect(screen.getByText(/已接收/)).toBeInTheDocument()
  })
})

// ---- B2：结构化内容、待处理事项与取消 ----

const APPROVAL = {
  actionId: 'act-1',
  requestId: 'req-pc',
  kind: 'tool_approval',
  toolName: 'Bash',
  preview: 'go test ./...',
  allowSessionAvailable: true,
}

function turnStartedAt(seq: number) {
  return {
    version: PROTOCOL_VERSION, type: 'event', sessionId: 'session-1', commandId: '', requestId: 'req-pc', seq,
    payload: { event: { seq, kind: 'turn_started', sessionId: 'session-1', requestId: 'req-pc', source: 'terminal', text: '跑一次测试', sessionStatus: '', turnStatus: 'running', error: null } },
  }
}

function actionRequiredAt(seq: number) {
  return {
    version: PROTOCOL_VERSION, type: 'event', sessionId: 'session-1', commandId: '', requestId: 'req-pc', seq,
    payload: { event: { seq, kind: 'action_required', sessionId: 'session-1', requestId: 'req-pc', source: '', text: '', sessionStatus: '', turnStatus: 'waiting', error: null, pendingAction: APPROVAL } },
  }
}

function lastCommand(socket: FakeWebSocket) {
  const commands = socket.sent.map((s) => JSON.parse(s)).filter((m) => m.type === 'command')
  return commands[commands.length - 1]
}

async function connected() {
  window.location.hash = fragmentOf(PAIRING)
  render(<App socketFactory={(url) => new FakeWebSocket(url)} />)
  const socket = FakeWebSocket.instances[0]!
  completeHandshake(socket)
  await waitFor(() => {
    expect(screen.getByText('已连接')).toBeInTheDocument()
  })
  return socket
}

describe('App：B2 结构化内容块', () => {
  test('content_block 事件渲染为摘要行，不再显示只读占位', async () => {
    const socket = await connected()
    socket.serverMessage(turnStartedAt(8))
    socket.serverMessage({
      version: PROTOCOL_VERSION, type: 'event', sessionId: 'session-1', commandId: '', requestId: 'req-pc', seq: 9,
      payload: { event: { seq: 9, kind: 'content_block', sessionId: 'session-1', requestId: 'req-pc', source: '', text: '', sessionStatus: '', turnStatus: '', error: null, block: { id: 'b1', kind: 'tool_use', toolUseId: 'tu-1', toolClass: 'builtin', toolName: 'Bash', mcpServer: '' } } },
    })

    await waitFor(() => {
      expect(screen.getByText('1 工具 · 1 命令')).toBeInTheDocument()
    })
    fireEvent.click(screen.getByTestId('activity-group-summary'))
    expect(screen.getByText('工具：Bash')).toBeInTheDocument()
    expect(screen.queryByText('只读占位')).not.toBeInTheDocument()
  })
})

describe('App：B2 工具审批', () => {
  test('action_required 展示审批卡片、禁用文本输入，决议发出 resolve_action', async () => {
    const socket = await connected()
    socket.serverMessage(turnStartedAt(8))
    socket.serverMessage(actionRequiredAt(9))

    await waitFor(() => {
      expect(screen.getByTestId('pending-action-card')).toBeInTheDocument()
    })
    expect(screen.getByTestId('action-preview').textContent).toBe('go test ./...')
    expect(screen.queryByRole('button', { name: '发送' })).not.toBeInTheDocument()
    // 自由文本输入框本身也禁用（B2 §6），不只禁用发送按钮。
    expect(screen.getByRole('textbox')).toBeDisabled()
    expect(screen.getByText(/Turn：等待中/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '本次允许' }))
    expect(lastCommand(socket)).toMatchObject({
      sessionId: 'session-1',
      payload: { kind: 'resolve_action', actionId: 'act-1', decision: 'allow_once' },
    })

    // 决议被接受后卡片消失，文本输入恢复。
    socket.serverMessage({
      version: PROTOCOL_VERSION, type: 'command_result', sessionId: 'session-1',
      commandId: lastCommand(socket).commandId, requestId: 'req-pc', seq: 0,
      payload: { accepted: true, code: '', message: '' },
    })
    await waitFor(() => {
      expect(screen.queryByTestId('pending-action-card')).not.toBeInTheDocument()
    })
  })

  test('竞态失败时提示已由其他客户端处理并清除卡片', async () => {
    const socket = await connected()
    socket.serverMessage(turnStartedAt(8))
    socket.serverMessage(actionRequiredAt(9))
    await waitFor(() => {
      expect(screen.getByTestId('pending-action-card')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: '拒绝' }))
    socket.serverMessage({
      version: PROTOCOL_VERSION, type: 'command_result', sessionId: 'session-1',
      commandId: lastCommand(socket).commandId, requestId: '', seq: 0,
      payload: { accepted: false, code: 'action_not_pending', message: 'already resolved' },
    })

    await waitFor(() => {
      expect(screen.getByText(/已由其他客户端处理/)).toBeInTheDocument()
    })
    expect(screen.queryByTestId('pending-action-card')).not.toBeInTheDocument()
  })

  test('重连后从 snapshot 恢复审批卡片，不伪造历史内容块', async () => {
    const socket = await connected()
    socket.serverClose()
    await waitFor(() => {
      expect(screen.getByText('已断开')).toBeInTheDocument()
    })
    fireEvent.click(screen.getByRole('button', { name: '重连' }))
    await waitFor(() => {
      expect(FakeWebSocket.instances).toHaveLength(2)
    })

    const second = FakeWebSocket.instances[1]!
    second.serverOpen()
    second.serverMessage({
      version: PROTOCOL_VERSION, type: 'hello_ack', sessionId: '', commandId: '', requestId: '', seq: 0, payload: {},
    })
    second.serverMessage({
      version: PROTOCOL_VERSION, type: 'subscribed', sessionId: 'session-1', commandId: '', requestId: '', seq: 0, payload: {},
    })
    second.serverMessage({
      ...SNAPSHOT,
      payload: {
        connectionStatus: 'subscribed',
        snapshot: {
          ...SNAPSHOT.payload.snapshot,
          turn: {
            status: 'waiting',
            requestId: 'req-pc',
            source: 'terminal',
            message: '',
            error: null,
            pendingAction: APPROVAL,
          },
        },
      },
    })

    await waitFor(() => {
      expect(screen.getByTestId('pending-action-card')).toBeInTheDocument()
    })
    expect(screen.getByRole('button', { name: '本会话允许' })).toBeInTheDocument()
    expect(screen.getByTestId('message-feed').textContent).not.toContain('工具')
  })
})

describe('App：B2 取消与排队', () => {
  test('运行中 Turn 可取消，取消生效后显示已取消', async () => {
    const socket = await connected()
    socket.serverMessage(turnStartedAt(8))
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '取消当前 Turn' })).toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: '取消当前 Turn' }))
    expect(lastCommand(socket)).toMatchObject({
      payload: { kind: 'cancel_turn', requestId: 'req-pc' },
    })
    // 发出取消请求与已取消是两个状态（§7）。
    expect(screen.getByRole('button', { name: '取消当前 Turn' })).toBeDisabled()

    socket.serverMessage({
      version: PROTOCOL_VERSION, type: 'command_result', sessionId: 'session-1',
      commandId: lastCommand(socket).commandId, requestId: 'req-pc', seq: 0,
      payload: { accepted: true, code: '', message: '' },
    })
    socket.serverMessage({
      version: PROTOCOL_VERSION, type: 'event', sessionId: 'session-1', commandId: '', requestId: 'req-pc', seq: 9,
      payload: { event: { seq: 9, kind: 'turn_completed', sessionId: 'session-1', requestId: 'req-pc', source: 'terminal', text: '', sessionStatus: '', turnStatus: 'cancelled', error: null } },
    })

    await waitFor(() => {
      expect(screen.getByText(/Turn：已取消/)).toBeInTheDocument()
    })
    expect(screen.queryByRole('button', { name: '取消当前 Turn' })).not.toBeInTheDocument()
  })

  test('waiting 期间仍可取消当前 Turn', async () => {
    const socket = await connected()
    socket.serverMessage(turnStartedAt(8))
    socket.serverMessage(actionRequiredAt(9))
    await waitFor(() => {
      expect(screen.getByTestId('pending-action-card')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: '取消当前 Turn' }))
    expect(lastCommand(socket)).toMatchObject({
      payload: { kind: 'cancel_turn', requestId: 'req-pc' },
    })
  })

  test('未声明 WhaleTerm 队列能力时不展示队列入口', async () => {
    window.location.hash = fragmentOf(PAIRING)
    render(<App socketFactory={(url) => new FakeWebSocket(url)} />)
    const socket = FakeWebSocket.instances[0]!
    socket.serverOpen()
    socket.serverMessage({
      version: PROTOCOL_VERSION, type: 'hello_ack', sessionId: '', commandId: '', requestId: '', seq: 0, payload: {},
    })
    socket.serverMessage({
      version: PROTOCOL_VERSION, type: 'subscribed', sessionId: 'session-1', commandId: '', requestId: '', seq: 0, payload: {},
    })
    socket.serverMessage({
      ...SNAPSHOT,
      payload: {
        connectionStatus: 'subscribed',
        snapshot: {
          ...SNAPSHOT.payload.snapshot,
          turn: { status: 'running', requestId: 'req-pc', source: 'terminal', message: '', error: null, pendingAction: null },
          queueDepth: 1,
          queuedRequests: [{ requestId: 'req-q1', source: 'mobile', preview: '排队中的输入' }],
        },
      },
    })

    await screen.findByTitle('已连接 · 就绪 · 运行中')
    expect(screen.queryByRole('button', { name: /队列/ })).not.toBeInTheDocument()
    expect(screen.queryByText('排队中的输入')).not.toBeInTheDocument()
  })
})

describe('App：B2 终态与不支持通知', () => {
  test('session_stopped 显示终态横幅、禁用输入并保留已收内容', async () => {
    const socket = await connected()
    socket.serverMessage(turnStartedAt(8))
    socket.serverMessage({
      version: PROTOCOL_VERSION, type: 'event', sessionId: 'session-1', commandId: '', requestId: '', seq: 9,
      payload: { event: { seq: 9, kind: 'session_stopped', sessionId: 'session-1', requestId: '', source: '', text: '', sessionStatus: 'stopped', turnStatus: '', error: null } },
    })

    await waitFor(() => {
      expect(screen.getByTestId('session-terminal-banner').textContent).toContain('会话已结束')
    })
    expect(screen.getByRole('button', { name: '发送' })).toBeDisabled()
    // 已收到的内容保留。
    expect(screen.getByText('跑一次测试')).toBeInTheDocument()
  })

  test('unsupported 通知转为可读提示且不断开连接', async () => {
    const socket = await connected()
    socket.serverMessage({
      version: PROTOCOL_VERSION, type: 'unsupported', sessionId: 'session-1', commandId: '', requestId: '', seq: 8,
      payload: { code: 'unknown_block' },
    })

    await waitFor(() => {
      expect(screen.getByTestId('session-notice').textContent).toContain('电脑端')
    })
    expect(screen.getByText('已连接')).toBeInTheDocument()
    expect(socket.closed).toBe(false)
  })
})

describe('App attachment transport', () => {
  test.each(['accepted', 'rejected', 'disconnected'] as const)('attachment %s result is reflected in composer', async (outcome) => {
    window.location.hash = fragmentOf(PAIRING)
    render(<App socketFactory={(url) => new FakeWebSocket(url)} experience={null} />)
    const socket = FakeWebSocket.instances[0]!
    act(() => completeHandshake(socket))
    fireEvent.change(screen.getByTestId('file-picker'), { target: { files: [new File(['remote bytes'], 'notes.txt', { type: 'text/plain' })] } })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    await waitFor(() => expect(socket.sent.map((data) => JSON.parse(data)).some((message) => message.payload?.kind === 'send_attachments')).toBe(true))
    const command = socket.sent.map((data) => JSON.parse(data)).find((message) => message.payload?.kind === 'send_attachments')!
    expect(command.sessionId).toBe('session-1')
    expect(command.payload.attachments).toEqual([{ name: 'notes.txt', mediaType: 'text/plain', data: btoa('remote bytes') }])
    act(() => {
      if (outcome === 'disconnected') socket.serverClose()
      else socket.serverMessage({ version: PROTOCOL_VERSION, type: 'command_result', sessionId: 'session-1', commandId: command.commandId, requestId: outcome === 'accepted' ? 'attachment-request' : '', seq: 0,
        payload: { accepted: outcome === 'accepted', code: outcome === 'accepted' ? '' : 'queue_full', message: '' } })
    })
    await waitFor(() => {
      if (outcome === 'accepted') expect(screen.queryByTestId('composer-attachments')).not.toBeInTheDocument()
      else expect(screen.getByText(/草稿已保留/)).toBeInTheDocument()
    })
  })
})

test.each(['ios', 'android'] as const)('%s 首次配对展示最近正文及平台对应的构建信息', async (nativePlatform) => {
  const platform = vi.spyOn(Capacitor, 'getPlatform').mockReturnValue(nativePlatform)
  const info = vi.spyOn(CapacitorApp, 'getInfo').mockResolvedValue({ name: 'ccPocket', id: 'fixture', version: '1.0.9', build: '1' })
  try {
    window.location.hash = fragmentOf(PAIRING)
    const view = render(<App cache={null} experience={null} socketFactory={(url) => new FakeWebSocket(url)} />)
    const socket = FakeWebSocket.instances[0]!
    const snapshot = {
      ...SNAPSHOT,
      version: 12,
      payload: {
        ...SNAPSHOT.payload,
        snapshot: {
          ...SNAPSHOT.payload.snapshot,
          turn: {
            ...SNAPSHOT.payload.snapshot.turn,
            status: 'completed',
            requestId: 'completed-turn',
            source: 'terminal',
            inputText: '来自电脑的最近提问',
            message: '来自电脑的最近回复',
          },
        },
      },
    }
    act(() => completeHandshake(socket, snapshot, 12))
    expect(JSON.parse(socket.sent[0]!).version).toBe(STEER_PENDING_PROTOCOL_VERSION)
    expect(await screen.findByText('来自电脑的最近提问')).toBeInTheDocument()
    expect(screen.getByText('来自电脑的最近回复')).toBeInTheDocument()
    fireEvent.click(screen.getByLabelText('返回'))
    const label = /版本 1\.0\.9 · 构建号 1 · 构建时间/
    const list = view.container.querySelector('[data-mobile-page="list"]')!
    expect(list.querySelector('.mobile-build-footer')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '返回首页' }))
    const pairingFooter = view.container.querySelector('.mobile-entry-page__build')
    expect(pairingFooter).toHaveTextContent(/版本 1\.0\.9 · 构建时间/)
    expect(pairingFooter).not.toHaveTextContent('构建号')
    fireEvent.click(screen.getByRole('button', { name: '设置' }))
    expect(screen.getByText('关于').closest('.adm-list-item')).toHaveTextContent(label)
    fireEvent.click(screen.getByRole('button', { name: '返回首页' }))
    expect(screen.getByText('连接 Claude 会话')).toBeInTheDocument()
  } finally {
    info.mockRestore()
    platform.mockRestore()
  }
})

test.each([
  ['ios', false], ['ios', true], ['android', false], ['android', true],
] as const)('%s 恢复配对后的启动导航，通知直达=%s', async (nativePlatform, fromNotification) => {
  const platform = vi.spyOn(Capacitor, 'getPlatform').mockReturnValue(nativePlatform)
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  const name = '已保存的会话'
  const noop = async () => undefined
  const clearNotifications = vi.fn(noop)
  const experience: ExperiencePort = {
    recognize: async () => ({ text: '' }), stopSpeech: noop, cancelSpeech: noop,
    notificationStatus: async () => ({ enabled: false }),
    setNotifications: async ({ enabled }) => ({ enabled }),
    notify: noop, clearNotifications,
    addListener: async (_event, callback) => {
      if (fromNotification) callback({ sessionId: PAIRING.sessionId })
      return { remove: noop }
    },
  }
  const logic = new NativePairingLogic(
    { read: async () => PAIRING, write: noop, remove: noop },
    { list: async () => [{ sessionId: PAIRING.sessionId, name, customName: true, lastConnectedAt: null }], upsert: noop, remove: noop },
  )
  const native = { logic, scanner: { scan: async () => null }, appState: { onForeground: () => () => {} } }
  try {
    const { container } = render(<App native={native} cache={null} experience={experience} socketFactory={url => new FakeWebSocket(url)} />)
    const activePage = () => container.querySelector('[data-mobile-page-active="true"]')
    if (fromNotification) {
      await waitFor(() => expect(activePage()).toHaveAttribute('data-mobile-page', `detail:${PAIRING.sessionId}`))
      expect(clearNotifications).toHaveBeenCalledWith({ sessionId: PAIRING.sessionId })
      fireEvent.click(screen.getByRole('button', { name: '返回首页' }))
    }
    await waitFor(() => expect(activePage()).toHaveAttribute('data-mobile-page', 'pairing'))
    expect(activePage()?.querySelector('.mobile-home-logo')).toBeInTheDocument()
    const gesture = new Event('gesturestart', { bubbles: true, cancelable: true })
    fireEvent(screen.getByRole('textbox', { name: 'PC IP' }), gesture)
    expect(gesture.defaultPrevented).toBe(true)
    const allPCs = await screen.findByRole('button', { name: '全部电脑' })
    fireEvent.click(allPCs)
    expect(allPCs).toHaveAttribute('aria-expanded', 'false')
    expect(activePage()).toHaveAttribute('data-mobile-page', 'pairing')
    expect(screen.queryByRole('button', { name: '查看全部会话' })).not.toBeInTheDocument()
    fireEvent.click(allPCs)
    expect(screen.queryByRole('button', { name: '查看全部会话' })).not.toBeInTheDocument()
    const selectPC = () => screen.getByRole('button', { name: /^127\.0\.0\.1:8765/ })
    await waitFor(() => expect(selectPC()).toBeEnabled())
    const startCount = vi.mocked(testPCConnection).mock.calls.length
    const probeCount = () => vi.mocked(testPCConnection).mock.calls.length - startCount + 1
    await waitFor(() => expect(probeCount()).toBe(1))
    fireEvent.click(selectPC())
    expect(activePage()).toHaveAttribute('data-mobile-page', 'list')
    expect(activePage()).toHaveClass('mobile-page--enter-forward')
    fireEvent.click(within(activePage() as HTMLElement).getByLabelText('编辑电脑'))
    expect(activePage()).toHaveAttribute('data-mobile-page', 'pc-edit')
    fireEvent.click(activePage()!.querySelector('.adm-nav-bar-back')!)
    expect(activePage()).toHaveAttribute('data-mobile-page', 'list')
    expect(activePage()).toHaveClass('mobile-page--enter-back')
    const swipeBack = () => {
      fireEvent.touchStart(activePage()!, { touches: [{ clientX: 8, clientY: 80 }] })
      fireEvent.touchEnd(activePage()!, { touches: [], changedTouches: [{ clientX: 132, clientY: 82 }] })
    }
    swipeBack()
    expect(activePage()).toHaveAttribute('data-mobile-page', 'pairing')
    expect(activePage()).toHaveClass('mobile-page--enter-back')
    expect(activePage()?.querySelector('.mobile-home-logo')).toBeInTheDocument()
    await waitFor(() => expect(probeCount()).toBe(3))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '刷新电脑状态' })))
    await waitFor(() => expect(probeCount()).toBe(4))
    fireEvent.click(selectPC())
    expect(screen.queryByRole('button', { name: '新增配对' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '返回首页' }))
    expect(activePage()).toHaveAttribute('data-mobile-page', 'pairing')
    expect(activePage()?.querySelector('.mobile-home-logo')).toBeInTheDocument()
    fireEvent.click(selectPC())
    expect(activePage()).toHaveAttribute('data-mobile-page', 'list')
    const session = activePage()?.querySelector('[data-testid="session-list-item"]')
    expect(session).toHaveTextContent(name)
    fireEvent.click(session!)
    expect(activePage()).toHaveAttribute('data-mobile-page', `detail:${PAIRING.sessionId}`)
  } finally {
    platform.mockRestore()
  }
})
