import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, test, vi } from 'vitest'
import { createInitialState, type MobileState } from '../session/reducer'
import { listSessions, upsertSession, createInitialSessionStore, type SessionRecord } from '../session/store'
import { lastIntersectionObserver } from '../setupTests'
import SessionDetail from './SessionDetail'

function record(): SessionRecord {
  const store = upsertSession(createInitialSessionStore(), {
    version: 1,
    wsUrl: 'ws://127.0.0.1:8082/ws',
    sessionId: 'session-abcdefgh-1',
    pairToken: 'pair-token-must-not-render',
    expiresAt: '2099-01-01T00:00:00Z',
  })
  return listSessions(store)[0]!
}

function connectedState(overrides: Partial<MobileState> = {}): MobileState {
  return {
    ...createInitialState(),
    phase: 'connected',
    connection: 'connected',
    sessionId: 'session-abcdefgh-1',
    sessionStatus: 'ready',
    canSend: true,
    ...overrides,
  }
}

function noop() {}

describe('WhaleTerm 双向队列入口', () => {
  const requests = [
    { requestId: 'pc-queued', source: 'terminal' as const, preview: 'PC 排队输入' },
    { requestId: 'phone-queued', source: 'mobile' as const, preview: '手机排队输入' },
  ]
  const props = { record: record(), turnStatus: 'running', pairingInvalid: false, cancelTarget: 'active', onResolveAction: noop, onCancelTurn: noop, onBack: noop, onReconnect: noop, onSend: noop }

  test('仅非空且支持的队列显示在 permission 右侧，展开后可取消及引导', async () => {
    const onCancelQueued = vi.fn()
    const onSteerQueued = vi.fn()
    render(<SessionDetail {...props} state={connectedState({ canSteerQueue: true, queuedRequests: requests, queueDepthHint: 2 })} onCancelQueued={onCancelQueued} onSteerQueued={onSteerQueued} />)
    const toggle = screen.getByRole('button', { name: '查看排队队列（2）' })
    expect(screen.getByTestId('permission-mode').compareDocumentPosition(toggle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.queryByTestId('queued-request-list')).not.toBeInTheDocument()
    fireEvent.click(toggle)
    await screen.findByTestId('queued-request-list')
    expect(screen.getAllByTestId('queued-request-item')[0]).toHaveTextContent('PC 排队输入')
    fireEvent.click(screen.getAllByTestId('queued-request-item')[1]!)
    fireEvent.click(screen.getByRole('option', { name: '取消排队' }))
    expect(onCancelQueued).toHaveBeenCalledWith('phone-queued')
    fireEvent.click(screen.getAllByTestId('queued-request-item')[0]!)
    fireEvent.click(screen.getByRole('option', { name: '引导' }))
    expect(onSteerQueued).toHaveBeenCalledWith('pc-queued')
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
  })

  test('断线保留上次队列且禁用操作；权威队列清空后收起', async () => {
    const state = connectedState({ canSteerQueue: true, queuedRequests: requests, queueDepthHint: 2 })
    const view = render(<SessionDetail {...props} state={state} onCancelQueued={noop} onSteerQueued={noop} />)
    fireEvent.click(screen.getByTestId('queue-toggle'))
    await screen.findByTestId('queued-request-list')
    view.rerender(<SessionDetail {...props} state={{ ...state, phase: 'disconnected', connection: 'disconnected' }} onCancelQueued={noop} onSteerQueued={noop} />)
    expect(screen.getByText(/显示上次队列/)).toBeInTheDocument()
    expect(screen.getAllByTestId('queued-request-item')[0]).toBeDisabled()
    view.rerender(<SessionDetail {...props} state={connectedState({ canSteerQueue: true })} onCancelQueued={noop} />)
    expect(screen.queryByTestId('queue-toggle')).not.toBeInTheDocument()
    await waitFor(() => expect(screen.queryByTestId('queued-request-list')).not.toBeInTheDocument())
  })

  test('Standalone 或旧宿主即使有快照队列也隐藏入口', () => {
    render(<SessionDetail {...props} state={connectedState({ queuedRequests: requests, queueDepthHint: 2 })} onCancelQueued={noop} />)
    expect(screen.queryByTestId('queue-toggle')).not.toBeInTheDocument()
  })

  test('主轮结束后持续显示五个后台任务，排队入口与前台取消目标独立', () => {
    const tasks = Array.from({ length: 5 }, (_, index) => ({ requestId: 'previous', toolUseId: `agent-${index}`, status: 'running' as const }))
    const state = connectedState({ canSteerQueue: true, queuedRequests: requests, subagentTasks: tasks })
    const onCancelQueued = vi.fn()
    const view = render(<SessionDetail {...props} state={state} turnStatus="completed" cancelTarget={null} onCancelQueued={onCancelQueued} />)
    expect(screen.getByTestId('session-status-compact')).toHaveTextContent('正在执行子任务')
    expect(screen.getByRole('status')).toHaveTextContent('正在执行子任务')
    expect(screen.queryByTestId('floating-cancel-turn')).not.toBeInTheDocument()
    expect(screen.getByTestId('queue-toggle')).toBeEnabled()
    view.rerender(<SessionDetail {...props} state={{ ...state, subagentTasks: [tasks[4]!] }} onCancelQueued={onCancelQueued} />)
    expect(screen.getByTestId('floating-cancel-turn')).toBeEnabled()
    expect(screen.getByTestId('queue-toggle')).toBeEnabled()
    view.rerender(<SessionDetail {...props} state={{ ...state, phase: 'disconnected', connection: 'disconnected' }} turnStatus="completed" cancelTarget={null} onCancelQueued={onCancelQueued} />)
    expect(screen.queryByText(/正在执行子任务/)).not.toBeInTheDocument()
    view.rerender(<SessionDetail {...props} state={{ ...state, subagentTasks: tasks.map(task => ({ ...task, status: 'completed' })) }} turnStatus="completed" cancelTarget={null} onCancelQueued={onCancelQueued} />)
    expect(screen.getByTestId('session-status-compact')).toHaveTextContent('已完成')
    expect(screen.queryByText(/正在执行子任务/)).not.toBeInTheDocument()
  })
})

describe('SessionDetail：基本渲染', () => {
  test('顶部哨兵进入可视区才加载，离开后回来才再读一页', () => {
    const load = vi.fn()
    const detail = <SessionDetail record={record()} state={connectedState()} turnStatus="idle" pairingInvalid={false} cancelTarget={null} onResolveAction={noop} onCancelTurn={noop} onCancelQueued={noop} onBack={noop} onReconnect={noop} onSend={noop} />
    render(<SessionDetail {...detail.props} onLoadOlder={load} />)
    const observer = lastIntersectionObserver()!
    act(() => observer.trigger(true))
    expect(load).toHaveBeenCalledTimes(1)
    // 仍在可视区内不会继续翻页。
    act(() => observer.trigger(true))
    expect(load).toHaveBeenCalledTimes(1)
    const scroll = screen.getByTestId('detail-scroll')
    fireEvent.touchStart(scroll, { touches: [{ clientY: 50 }] })
    fireEvent.touchMove(scroll, { touches: [{ clientY: 80 }] })
    fireEvent.touchMove(scroll, { touches: [{ clientY: 100 }] })
    expect(load).toHaveBeenCalledTimes(2)
    // 下一次离开可视区后回到顶部也能继续。
    act(() => observer.trigger(false))
    act(() => observer.trigger(true))
    expect(load).toHaveBeenCalledTimes(3)
  })
  test('加载更早历史期间不重复触发，指示器悬浮在顶部', () => {
    const load = vi.fn()
    const detail = <SessionDetail record={record()} state={connectedState()} turnStatus="idle" pairingInvalid={false} cancelTarget={null} onResolveAction={noop} onCancelTurn={noop} onCancelQueued={noop} onBack={noop} onReconnect={noop} onSend={noop} />
    const view = render(<SessionDetail {...detail.props} onLoadOlder={load} />)
    const observer = lastIntersectionObserver()!
    act(() => observer.trigger(true))
    expect(load).toHaveBeenCalledTimes(1)
    view.rerender(<SessionDetail {...detail.props} onLoadOlder={load} loadingOlder />)
    expect(screen.getByRole('status', { name: '加载更早消息' })).toBeInTheDocument()
    act(() => observer.trigger(false))
    act(() => observer.trigger(true))
    expect(load).toHaveBeenCalledTimes(1)
    view.rerender(<SessionDetail {...detail.props} onLoadOlder={load} loadingOlder={false} />)
    expect(screen.queryByRole('status', { name: '加载更早消息' })).not.toBeInTheDocument()
    act(() => observer.trigger(false))
    act(() => observer.trigger(true))
    expect(load).toHaveBeenCalledTimes(2)
  })
  test('导航随滚动位置隐藏边界按钮并滚动到对应位置', () => {
    render(<SessionDetail record={record()} state={connectedState()} turnStatus="idle" pairingInvalid={false} cancelTarget={null} onResolveAction={noop} onCancelTurn={noop} onCancelQueued={noop} onBack={noop} onReconnect={noop} onSend={noop} />)
    const scroll = screen.getByTestId('detail-scroll')
    Object.defineProperties(scroll, { scrollHeight: { value: 1000, configurable: true }, clientHeight: { value: 200, configurable: true }, scrollTop: { value: 0, writable: true, configurable: true } })
    scroll.scrollTo = vi.fn()
    fireEvent.scroll(scroll)
    expect(screen.queryByRole('button', { name: '到顶部' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '到底部' }))
    expect(scroll.scrollTo).toHaveBeenCalledWith({ top: 1000, behavior: 'smooth' })
    scroll.scrollTop = 800
    fireEvent.scroll(scroll)
    expect(screen.queryByRole('button', { name: '到底部' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '到顶部' })).toBeNull()
  })
  test('状态和重新连接固定在标题栏，消息使用全宽滚动区，输入栏固定在滚动区外', () => {
    render(
      <SessionDetail
        record={record()}
        state={connectedState({ lastNotice: { code: 'unknown_block', message: '请到电脑端处理' } })}
        turnStatus="idle"
        pairingInvalid={false}
        cancelTarget={null}
        onResolveAction={noop}
        onCancelTurn={noop}
        onCancelQueued={noop}
        onBack={noop}
        onReconnect={noop}
        onSend={noop}
      />,
    )
    const scroll = screen.getByTestId('detail-scroll')
    expect(scroll).not.toContainElement(screen.getByTestId('session-status-compact'))
    expect(scroll).toContainElement(screen.getByTestId('session-notice'))
    expect(scroll).toContainElement(screen.getByTestId('message-feed'))
    expect(scroll).not.toContainElement(screen.getByRole('textbox'))
    expect(scroll.style.paddingRight).toBe('')
    expect(scroll.style.overflowY).toBe('auto')
  })

  test('详情不显示新建会话入口，附件入口保留', () => {
    render(<SessionDetail record={{ ...record(), capabilities: ['create_session', 'stop_session'] }} state={connectedState()} turnStatus="idle" pairingInvalid={false} cancelTarget={null} onResolveAction={noop} onCancelTurn={noop} onCancelQueued={noop} onBack={noop} onReconnect={noop} onSend={noop} />)
    expect(screen.queryByRole('button', { name: '新建会话' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '添加照片或文件' })).toBeEnabled()
  })

  test('显示会话名称、状态栏与输入区', () => {
    render(
      <SessionDetail
        record={record()}
        state={connectedState()}
        turnStatus="idle"
        pairingInvalid={false}
        cancelTarget={null}
        onResolveAction={noop}
        onCancelTurn={noop}
        onCancelQueued={noop}
        onBack={noop}
        onReconnect={noop}
        onSend={noop}
      />,
    )

    expect(screen.getByText('会话 session-')).toBeInTheDocument()
    expect(screen.queryByPlaceholderText('设备离线，无法继续对话')).toBeNull()
    expect(screen.getByText('已连接')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '发送' })).toBeInTheDocument()
  })

  test('渲染消息流内容', () => {
    render(
      <SessionDetail
        record={record()}
        state={connectedState({
          messages: [
            { kind: 'input', source: 'mobile', requestId: 'r-1', text: '手机提问', status: 'accepted' },
          ],
        })}
        turnStatus="running"
        pairingInvalid={false}
        cancelTarget={null}
        onResolveAction={noop}
        onCancelTurn={noop}
        onCancelQueued={noop}
        onBack={noop}
        onReconnect={noop}
        onSend={noop}
      />,
    )

    expect(screen.getByText('手机提问')).toBeInTheDocument()
    expect(screen.getByText(/已接收/)).toBeInTheDocument()
  })

  test('不渲染 Pair Token', () => {
    const { container } = render(
      <SessionDetail
        record={record()}
        state={connectedState()}
        turnStatus="idle"
        pairingInvalid={false}
        cancelTarget={null}
        onResolveAction={noop}
        onCancelTurn={noop}
        onCancelQueued={noop}
        onBack={noop}
        onReconnect={noop}
        onSend={noop}
      />,
    )

    expect(container.innerHTML).not.toContain('pair-token-must-not-render')
  })
})

describe('SessionDetail：交互', () => {
  test('运行中显示悬浮终止按钮并回调当前 Turn', () => {
    const onCancelTurn = vi.fn()
    render(
      <SessionDetail
        record={record()}
        state={connectedState()}
        turnStatus="running"
        pairingInvalid={false}
        cancelTarget="req-running"
        onResolveAction={noop}
        onCancelTurn={onCancelTurn}
        onCancelQueued={noop}
        onBack={noop}
        onReconnect={noop}
        onSend={noop}
      />,
    )

    const button = screen.getByRole('button', { name: '取消当前 Turn' })
    expect(screen.queryByRole('button', { name: '发送' })).not.toBeInTheDocument()
    expect(screen.getByText(/正在等待 Claude 响应/)).toBeInTheDocument()
    fireEvent.click(button)
    expect(onCancelTurn).toHaveBeenCalledExactlyOnceWith('req-running')
  })

  test('返回按钮回调 onBack', () => {
    const onBack = vi.fn()
    render(
      <SessionDetail
        record={record()}
        state={connectedState()}
        turnStatus="idle"
        pairingInvalid={false}
        cancelTarget={null}
        onResolveAction={noop}
        onCancelTurn={noop}
        onCancelQueued={noop}
        onBack={onBack}
        onReconnect={noop}
        onSend={noop}
      />,
    )

    expect(screen.queryByText('返回')).not.toBeInTheDocument()
    fireEvent.click(screen.getByLabelText('返回'))

    expect(onBack).toHaveBeenCalledOnce()
  })

  test('阅读历史时发送文本会回调 onSend 并滚到最新消息', async () => {
    const onSend = vi.fn()
    render(
      <SessionDetail
        record={record()}
        state={connectedState()}
        turnStatus="idle"
        pairingInvalid={false}
        cancelTarget={null}
        onResolveAction={noop}
        onCancelTurn={noop}
        onCancelQueued={noop}
        onBack={noop}
        onReconnect={noop}
        onSend={onSend}
      />,
    )

    const scroll = document.querySelector<HTMLElement>('[data-message-scroll]')!
    Object.defineProperty(scroll, 'scrollHeight', { value: 1000 })
    scroll.scrollTop = 120
    fireEvent.scroll(scroll)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '你好' } })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))

    expect(onSend).toHaveBeenCalledExactlyOnceWith('你好')
    await waitFor(() => expect(scroll.scrollTop).toBe(scroll.scrollHeight))
  })
})

describe('SessionDetail：错误与重新连接', () => {
  test('断开时显示重新连接按钮并回调', () => {
    const onReconnect = vi.fn()
    render(
      <SessionDetail
        record={record()}
        state={connectedState({ phase: 'disconnected', connection: 'disconnected', canSend: false })}
        turnStatus="idle"
        pairingInvalid={false}
        cancelTarget={null}
        onResolveAction={noop}
        onCancelTurn={noop}
        onCancelQueued={noop}
        onBack={noop}
        onReconnect={onReconnect}
        onSend={noop}
      />,
    )

    expect(screen.getByTestId('detail-scroll')).not.toContainElement(screen.getByRole('button', { name: '重连' }))
    fireEvent.click(screen.getByRole('button', { name: '重连' }))

    expect(onReconnect).toHaveBeenCalledOnce()
  })

  test('配对失效时提示更换配对并隐藏重新连接', () => {
    render(
      <SessionDetail
        record={record()}
        state={connectedState({ phase: 'disconnected', connection: 'disconnected', canSend: false })}
        turnStatus="idle"
        pairingInvalid
        cancelTarget={null}
        onResolveAction={noop}
        onCancelTurn={noop}
        onCancelQueued={noop}
        onBack={noop}
        onReconnect={noop}
        onSend={noop}
      />,
    )

    expect(screen.getByText(/配对已失效/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '重连' })).not.toBeInTheDocument()
  })

  test('凭证仍有效时鉴权失败可手动重试', () => {
    const onReconnect = vi.fn()
    render(<SessionDetail record={record()} state={connectedState({ phase: 'disconnected', connection: 'disconnected' })}
      turnStatus="idle" pairingInvalid canRetryPairing cancelTarget={null} onResolveAction={noop}
      onCancelTurn={noop} onCancelQueued={noop} onBack={noop} onReconnect={onReconnect} onSend={noop} />)
    expect(screen.getByText(/配对验证未通过/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '重连' }))
    expect(onReconnect).toHaveBeenCalledOnce()
  })

  test('协议错误时提示重新连接以获取最新状态', () => {
    render(
      <SessionDetail
        record={record()}
        state={connectedState({ phase: 'protocolError', canSend: false })}
        turnStatus="idle"
        pairingInvalid={false}
        cancelTarget={null}
        onResolveAction={noop}
        onCancelTurn={noop}
        onCancelQueued={noop}
        onBack={noop}
        onReconnect={noop}
        onSend={noop}
      />,
    )

    expect(screen.getByText(/状态异常/)).toBeInTheDocument()
  })

  test('断开连接时触碰禁用输入区说明原因', () => {
    render(
      <SessionDetail
        record={record()}
        state={connectedState({ phase: 'disconnected', connection: 'disconnected', canSend: false })}
        turnStatus="idle"
        pairingInvalid={false}
        cancelTarget={null}
        onResolveAction={noop}
        onCancelTurn={noop}
        onCancelQueued={noop}
        onBack={noop}
        onReconnect={noop}
        onSend={noop}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '输入暂不可用' }))
    expect(screen.getByRole('status')).toHaveTextContent('连接不可用，暂时无法输入')
  })

  test('展示命令错误信息', () => {
    render(
      <SessionDetail
        record={record()}
        state={connectedState({ lastError: { code: 'busy', message: '会话忙' } })}
        turnStatus="idle"
        pairingInvalid={false}
        cancelTarget={null}
        onResolveAction={noop}
        onCancelTurn={noop}
        onCancelQueued={noop}
        onBack={noop}
        onReconnect={noop}
        onSend={noop}
      />,
    )

    expect(screen.getByText('会话忙')).toBeInTheDocument()
  })
})

test('PC 详情断线隐藏过期轮次并提供重新连接，恢复后显示实时状态', () => {
  const props = {
    record: record(), state: connectedState({ turnStatus: 'running' }), turnStatus: 'running',
    pairingInvalid: false, cancelTarget: null, onResolveAction: noop, onCancelTurn: noop,
    onCancelQueued: noop, onBack: noop, onReconnect: vi.fn(), onSend: noop,
  }
  const pc = { address: 'localhost', directory: '/project', name: '开发机', readOnly: false }
  const view = render(<SessionDetail {...props} pc={{ ...pc, connection: '已断开' }} />)
  expect(screen.getByPlaceholderText('设备离线，无法继续对话')).toBeDisabled()
  const attachment = screen.getByTestId('attachment-toggle')
  expect(attachment).toBeDisabled()
  expect(attachment.closest('.composer-shell')).toHaveAttribute('data-disabled', 'true')
  const settings = screen.getByRole('button', { name: '/project' })
  expect(settings.textContent).toBe('/project')
  expect(settings.querySelector('.middle-ellipsis-path')).not.toBeNull()
  expect(settings.querySelector('.pc-detail-status__arrow')).not.toBeNull()
  fireEvent.click(settings)
  expect(screen.getByText('已断开')).toHaveClass('status-tag')
  expect(screen.getByText('已中断')).toHaveClass('status-tag', 'status-tag--danger')
  expect(screen.getByText('会话设置').closest('.mobile-drawer-sheet')!.querySelector('.pc-detail-info__pc-icon')).not.toBeNull()
  expect(screen.queryByText('权限模式')).toBeNull()
  fireEvent.click(screen.getByText('会话设置').closest('.mobile-drawer-sheet')!.querySelector('.settings-retry')!)
  expect(props.onReconnect).toHaveBeenCalledOnce()
  view.rerender(<SessionDetail {...props} pc={{ ...pc, connection: '已连接' }} />)
  expect(attachment).toBeEnabled()
  expect(attachment.closest('.composer-shell')).toHaveAttribute('data-disabled', 'false')
  expect(settings.textContent).toBe('/project')
  expect(screen.queryByPlaceholderText('设备离线，无法继续对话')).toBeNull()
  expect(screen.getByText('已连接')).toHaveClass('status-tag', 'status-tag--success')
  expect(screen.getByText('运行中')).toHaveClass('status-tag', 'status-tag--info')
  expect(screen.queryByRole('button', { name: '重连' })).toBeNull()
  view.rerender(<SessionDetail {...props} pc={{ ...pc, directory: '', connection: '已连接' }} />)
  expect(settings.textContent).toBe('开发机')
})
