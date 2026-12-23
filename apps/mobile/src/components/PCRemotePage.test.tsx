import { Capacitor } from '@capacitor/core'
import { Toast } from 'antd-mobile'
import completeIcon from '../assets/icons/svgs/status/complete.svg'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { PCRemoteConnection, PCRemoteRequestError } from '../protocol/pcRemote'
import { PCRemotePage } from './PCRemotePage'
import { Preferences } from '@capacitor/preferences'
import { lastIntersectionObserver } from '../setupTests'
import { pcGrants } from '../native/pcGrants'

vi.mock('@capacitor/preferences', () => ({ Preferences: { get: vi.fn(), set: vi.fn() } }))

it('pages history on scroll, reuses it after remount, without a manual refresh control', async () => {
  const request = vi.fn(async ({ type, before }: { type: string; before?: string }) => {
    switch (type) {
      case 'catalog': return { directories: [{ path: '/project', sessions: [{ sessionId: 'session', title: '旧会话', lastModified: 1, status: 'needCheck' }, { sessionId: 'idle', title: '空闲会话', lastModified: 2 }] }] }
      case 'subscribe': throw new PCRemoteRequestError('session_read_only')
      case 'history': return before
        ? { messages: [{ id: 'earlier', role: 'user', text: '更早正文' }], before: '' }
        : { messages: [{ id: 'message', role: 'assistant', text: '历史正文' }], before: 'message' }
    }
  })
  const grant = { pcId: 'pc', wsUrl: 'ws://192.0.2.1:8766/pc', deviceId: 'device', token: 'fixture' }
  const connect = vi.spyOn(PCRemoteConnection, 'connect').mockResolvedValue({
    grant: { ...grant, pcName: 'Test Mac', pcOS: 'darwin' },
    connection: { request, close: vi.fn(), onDisconnect: vi.fn() } as unknown as PCRemoteConnection,
  })
  try {
    const props = { invitation: grant, native: false, onGrant: vi.fn(), onBack: vi.fn() }
    const view = render(<PCRemotePage {...props} />)
    expect(await screen.findByLabelText('当前电脑 Test Mac')).toBeInTheDocument()
    expect(screen.getByAltText('macOS')).toBeInTheDocument()
    expect(screen.getByText('当前主机')).toBeInTheDocument()
    expect(screen.getByText('会话列表')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: '已完成' })).toBeInTheDocument()
    const item = screen.getByText('旧会话').closest('[data-session-id]')!
    expect(item.querySelectorAll('.project-session-list__row')).toHaveLength(1)
    expect(item.querySelector('.project-session-list__dot')).toBeNull()
    expect(screen.getByRole('img', { name: '等待处理' })).toBeInTheDocument()
    expect(request).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'subscribe' }))
    fireEvent.click(screen.getByText('旧会话'))
    expect(await screen.findByText('历史正文')).toBeInTheDocument()
    expect(screen.queryByText('当前会话为只读，仅可查看历史消息')).toBeNull()
    fireEvent.click(document.querySelector('.pc-detail-status')!)
    expect(screen.getByText('当前会话为只读，仅可查看历史消息')).toBeInTheDocument()
    expect(request).toHaveBeenCalledWith({
      type: 'history', directory: '/project', sessionId: 'session', before: undefined, limit: 8,
    })
    act(() => lastIntersectionObserver()!.trigger(true))
    expect(await screen.findByText('更早正文')).toBeInTheDocument()
    view.unmount()
    render(<PCRemotePage {...props} />)
    fireEvent.click(await screen.findByText('旧会话'))
    expect(await screen.findByText('更早正文')).toBeInTheDocument()
    expect(request.mock.calls.filter(([message]) => message.type === 'history')).toHaveLength(3)
    expect(screen.queryByRole('button', { name: '刷新历史' })).toBeNull()
  } finally {
    connect.mockRestore()
  }
})

it('shows the first tool batch before the next request finishes and bounds automatic backfill', async () => {
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const sessionId = 'dense-tools'
  const cursors: (string | undefined)[] = []
  const request = vi.fn(async ({ type, before }: { type: string; before?: string }) => {
    if (type === 'catalog') return { directories: [{ path: '/project', sessions: [{ sessionId, title: '工具密集', lastModified: 1 }] }] }
    if (type === 'subscribe') throw new PCRemoteRequestError('session_read_only')
    cursors.push(before)
    if (before === '1') await gate
    const id = String(cursors.length)
    return { before: id, messages: [{ id, role: 'assistant', blocks: [{ id: 'use:' + id, kind: 'tool_use', toolUseId: id, toolName: 'Read', toolClass: 'builtin' }] }] }
  })
  const grant = { pcId: sessionId, wsUrl: 'ws://192.0.2.1:8766/pc', deviceId: 'device', token: 'fixture' }
  const connect = vi.spyOn(PCRemoteConnection, 'connect').mockResolvedValue({
    grant, connection: { request, close: vi.fn(), onDisconnect: vi.fn() } as unknown as PCRemoteConnection,
  })
  try {
    render(<PCRemotePage invitation={grant} native={false} onGrant={vi.fn()} onBack={vi.fn()} />)
    fireEvent.click(await screen.findByText('工具密集'))
    await waitFor(() => expect(cursors).toEqual([undefined, '1']))
    expect(screen.getByTestId('message-feed')).toHaveTextContent('1 工具')
    await act(async () => release())
    act(() => lastIntersectionObserver()!.trigger(true))
    await waitFor(() => expect(cursors).toEqual([undefined, '1', '2', '3']))
    expect(screen.queryByRole('button', { name: '加载更早消息' })).toBeNull()
  } finally {
    release?.()
    connect.mockRestore()
  }
})

it('opens the host-assigned session after creating it in a listed directory', async () => {
  const request = vi.fn(async ({ type }: { type: string }, id?: string) => {
    switch (type) {
      case 'catalog': return { directories: [{ path: '/project', sessions: [] }] }
      case 'create':
        expect(id).toMatch(/^[0-9a-f]{32}$/)
        return { directory: '/project', sessionId: 'host-session' }
      case 'send_text': return { turnRequestId: 'turn-text' }
      case 'send_attachments': return { turnRequestId: 'turn-image' }
      case 'subscribe': return {
        sessionId: 'host-session', seq: 0, sessionStatus: 'ready', sessionError: null,
        turn: { requestId: '', status: 'idle', pendingAction: null, message: '', error: null },
        queueDepth: 0, queuedRequests: null,
      }
    }
  })
  const grant = { pcId: 'pc', wsUrl: 'ws://192.0.2.1:8766/pc', deviceId: 'device', token: 'fixture' }
  const connect = vi.spyOn(PCRemoteConnection, 'connect').mockResolvedValue({
    grant,
    connection: { request, close: vi.fn(), onDisconnect: vi.fn() } as unknown as PCRemoteConnection,
  })
  try {
    render(<PCRemotePage invitation={grant} native={false} onGrant={vi.fn()} onBack={vi.fn()} />)
    const create = await screen.findByRole('button', { name: '新建会话' })
    await waitFor(() => expect(create).toBeEnabled())
    expect(create.closest('.session-list-scroll')).toBeNull()
    fireEvent.click(create)
    fireEvent.click(await screen.findByRole('button', { name: '/project' }))
    expect(await screen.findByTestId('attachment-toggle')).toBeEnabled()
    expect(screen.getByTestId('voice-input')).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: '/project' }))
    fireEvent.click(await screen.findByText('计划'))
    expect(request).toHaveBeenCalledWith({ type: 'set_permission_mode', directory: '/project', sessionId: 'host-session', permissionMode: 'plan' })
    await waitFor(() => expect(screen.getByTestId('attachment-toggle')).toBeEnabled())
    fireEvent.change(await screen.findByPlaceholderText('输入消息或添加附件'), { target: { value: '继续对话' } })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    expect(request).toHaveBeenCalledWith({ type: 'send_text', directory: '/project', sessionId: 'host-session', text: '继续对话' })
    await waitFor(() => expect(screen.getByTestId('attachment-toggle')).toBeEnabled())
    fireEvent.change(screen.getByTestId('file-picker'), {
      target: { files: [new File(['image'], 'photo.png', { type: 'image/png' })] },
    })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    await waitFor(() => expect(request).toHaveBeenCalledWith({
      type: 'send_attachments', directory: '/project', sessionId: 'host-session', text: '',
      attachments: [{ name: 'photo.png', mediaType: 'image/png', data: 'aW1hZ2U=' }],
    }))
    expect(await screen.findByRole('img', { name: 'photo.png' })).toHaveAttribute('src', 'data:image/png;base64,aW1hZ2U=')
    expect(screen.getAllByText('等待处理').length).toBeGreaterThan(0)
    expect(request).toHaveBeenCalledWith({ type: 'catalog', created: ['host-session'] }, undefined, 15000)
    expect(request).toHaveBeenCalledWith({ type: 'subscribe', directory: '/project', sessionId: 'host-session' })
    fireEvent.click(screen.getByLabelText('返回'))
    expect(request).toHaveBeenCalledWith({ type: 'unsubscribe', sessionId: 'host-session' })
  } finally {
    connect.mockRestore()
  }
})

it('keeps cached summaries usable offline and never restores message bodies', async () => {
  const saved = vi.mocked(Preferences.get).mockResolvedValue({ value: JSON.stringify({
    catalog: { directories: [{ path: '/project', sessions: [
      { sessionId: 'offline', title: '离线会话', lastModified: 1, text: '旧正文' },
    ] }], unresolved: [] },
    created: ['offline'],
  }) })
  const connect = vi.spyOn(PCRemoteConnection, 'connect').mockRejectedValue(new Error('offline'))
  try {
    render(<PCRemotePage native invitation={{ pcId: 'offline-pc', pcName: 'Offline Mac', wsUrl: 'ws://192.0.2.1:8766/pc', deviceId: 'device', token: 'fixture' }}
      onGrant={vi.fn()} onBack={vi.fn()} />)
    await screen.findByText('无法连接电脑或读取目录')
    expect(screen.queryByRole('button', { name: '重连' })).toBeNull()
    expect(screen.getByLabelText('当前电脑 Offline Mac')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: '状态待同步' }).querySelector('img')).toHaveAttribute('src', completeIcon)
    fireEvent.click(screen.getByText('离线会话'))
    expect(screen.queryByText('连接电脑后可查看会话详情')).toBeNull()
    fireEvent.click(document.querySelector('.pc-detail-status')!)
    expect(screen.getByText('连接电脑后可查看会话详情')).toBeInTheDocument()
    expect(screen.queryByText('旧正文')).not.toBeInTheDocument()
    expect(saved).toHaveBeenCalledWith({ key: 'cmr.pc-catalog.v1.offline-pc' })
  } finally {
    saved.mockReset()
    connect.mockRestore()
  }
})

it('routes an approval from the existing drawer to its PC session', async () => {
  const request = vi.fn(async ({ type }: { type: string }) => {
    switch (type) {
      case 'catalog': return { directories: [{ path: '/project', sessions: [{ sessionId: 'session', title: '待审批会话', lastModified: 1 }] }] }
      case 'subscribe': return {
        sessionId: 'session', seq: 1, sessionStatus: 'ready', sessionError: null,
        turn: {
          requestId: 'turn', status: 'waiting', message: '', error: null,
          progress: { phase: 'tool', startedAt: 1, updatedAt: 1, outputTokens: 42, tokensKnown: true },
          pendingAction: { actionId: 'action', requestId: 'turn', kind: 'tool_approval', toolName: 'Edit', preview: '', allowSessionAvailable: false },
        },
        queueDepth: 0, queuedRequests: [],
      }
    }
  })
  const grant = { pcId: 'pc', wsUrl: 'ws://192.0.2.1:8766/pc', deviceId: 'device', token: 'fixture' }
  const connect = vi.spyOn(PCRemoteConnection, 'connect').mockResolvedValue({
    grant,
    connection: { request, close: vi.fn(), onDisconnect: vi.fn() } as unknown as PCRemoteConnection,
  })
  try {
    render(<PCRemotePage invitation={grant} native={false} onGrant={vi.fn()} onBack={vi.fn()} />)
    fireEvent.click(await screen.findByText('待审批会话'))
    expect(await screen.findByText(/42 tokens/)).toBeInTheDocument()
    fireEvent.click(document.querySelector('.mobile-drawer-mask')!)
    const reopen = screen.getByRole('button', { name: '查看待处理事项' })
    expect(reopen).toHaveTextContent('42 tokens')
    fireEvent.click(reopen)
    fireEvent.click(await screen.findByRole('button', { name: '本次允许' }))
    expect(request).toHaveBeenCalledWith({
      type: 'resolve_action', sessionId: 'session', directory: '/project', actionId: 'action', decision: 'allow_once',
    })
    const cancel = screen.getByRole('button', { name: '取消当前 Turn' })
    await waitFor(() => expect(cancel).toBeEnabled())
    fireEvent.click(cancel)
    expect(request).toHaveBeenCalledWith({
      type: 'cancel_turn', sessionId: 'session', directory: '/project', turnRequestId: 'turn',
    })
    fireEvent.click(screen.getByLabelText('返回'))
    expect(await screen.findByRole('img', { name: '等待处理' })).toBeInTheDocument()
  } finally {
    connect.mockRestore()
  }
})

it('sends to the original history session and displays a rejected send', async () => {
  const sessionId = 'existing-session'
  const request = vi.fn(async ({ type }: { type: string }) => {
    switch (type) {
      case 'catalog': return { directories: [{ path: '/project', sessions: [{ sessionId, title: '继续历史对话', lastModified: 1 }] }] }
      case 'subscribe': return {
        sessionId, seq: 0, sessionStatus: 'ready', sessionError: null,
        turn: { requestId: '', status: 'idle', pendingAction: null, message: '', error: null },
        queueDepth: 0, queuedRequests: [],
      }
      case 'history': return { messages: [{ id: 'previous', role: 'assistant', text: '续聊前的回复' }], before: '' }
      case 'send_text': throw new PCRemoteRequestError('input_rejected')
    }
  })
  const grant = { pcId: 'pc', wsUrl: 'ws://192.0.2.1:8766/pc', deviceId: 'device', token: 'fixture' }
  const connect = vi.spyOn(PCRemoteConnection, 'connect').mockResolvedValue({
    grant,
    connection: { request, close: vi.fn(), onDisconnect: vi.fn() } as unknown as PCRemoteConnection,
  })
  try {
    render(<PCRemotePage invitation={grant} native={false} onGrant={vi.fn()} onBack={vi.fn()} />)
    fireEvent.click(await screen.findByText('继续历史对话'))
    expect(await screen.findByText('续聊前的回复')).toBeInTheDocument()
    fireEvent.change(await screen.findByPlaceholderText('输入消息或添加附件'), { target: { value: '原会话续聊' } })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    expect(request).toHaveBeenCalledWith({ type: 'send_text', directory: '/project', sessionId, text: '原会话续聊' })
    expect(await screen.findByText('电脑未能发送消息，请确认会话可用后重试')).toBeInTheDocument()
    expect(request.mock.calls.filter(([message]) => message.type === 'create')).toHaveLength(0)
  } finally {
    connect.mockRestore()
  }
})

it('keeps old history alongside a live turn and collapses the persisted overlap on refresh', async () => {
  let finishPage!: () => void
  const pageGate = new Promise<void>(resolve => { finishPage = resolve })
  const sessionId = 'live-history'
  const earlier = { id: 'older', role: 'assistant', text: '较早回复' }
  const request = vi.fn(async ({ type, before }: { type: string; before?: string }) => {
    switch (type) {
      case 'catalog': return { directories: [{ path: '/project', sessions: [{ sessionId, title: '实时与历史', lastModified: 1 }] }] }
      case 'subscribe': return {
        sessionId, seq: 1, sessionStatus: 'ready', sessionError: null, queueDepth: 0, queuedRequests: [],
        turn: { requestId: 'turn', status: 'running', source: 'terminal', inputText: '新问题', message: '新回复', pendingAction: null, error: null },
      }
      case 'history':
        if (before) await pageGate
        if (before === 'older') return { messages: [{ id: 'tool-row', role: 'assistant', blocks: [{ id: 'use:t', kind: 'tool_use', toolUseId: 't', toolName: 'Read' }] }], before: 'tool-row' }
        if (before) return { messages: [{ id: 'oldest', role: 'user', text: '更早问题' }], before: '' }
        return {
          messages: request.mock.calls.filter(([message]) => message.type === 'history').length === 1
            ? [earlier]
            : [earlier, { id: 'new-input', role: 'user', text: '新问题' }, { id: 'new-reply', role: 'assistant', text: '新回复' }],
          before: 'older',
        }
    }
  })
  const grant = { pcId: 'pc', wsUrl: 'ws://192.0.2.1:8766/pc', deviceId: 'device', token: 'fixture' }
  const connect = vi.spyOn(PCRemoteConnection, 'connect').mockResolvedValue({
    grant,
    connection: { request, close: vi.fn(), onDisconnect: vi.fn() } as unknown as PCRemoteConnection,
  })
  try {
    const props = { invitation: grant, native: false, onGrant: vi.fn(), onBack: vi.fn() }
    const view = render(<PCRemotePage {...props} />)
    fireEvent.click(await screen.findByText('实时与历史'))
    await waitFor(() => expect(screen.getByTestId('attachment-toggle')).toBeEnabled())
    expect(await screen.findByText('较早回复')).toBeInTheDocument()
    expect(screen.getAllByText('新问题')).toHaveLength(1)
    expect(screen.getAllByText('新回复')).toHaveLength(1)
    act(() => lastIntersectionObserver()!.trigger(true))
    expect(await screen.findByRole('status', { name: '加载更早消息' })).toBeInTheDocument()
    expect(screen.getByTestId('attachment-toggle')).toBeEnabled()
    await act(async () => finishPage())
    expect(await screen.findByText('更早问题')).toBeInTheDocument()
    expect(screen.getAllByText('新回复')).toHaveLength(1)
    view.unmount()
    render(<PCRemotePage {...props} />)
    fireEvent.click(await screen.findByText('实时与历史'))
    await waitFor(() => expect(screen.getByTestId('attachment-toggle')).toBeEnabled())
    expect(await screen.findByText('更早问题')).toBeInTheDocument()
    expect(screen.getAllByText('新回复')).toHaveLength(1)
    await waitFor(() => expect(request.mock.calls.filter(([message]) => message.type === 'history')).toHaveLength(4))
    expect(request.mock.calls.filter(([message]) => message.type === 'subscribe')).toHaveLength(2)
  } finally {
    connect.mockRestore()
  }
})

it('reuses the existing device authorization when scanning the same PC at a new address', async () => {
  const savedGrant = { pcId: 'same-pc', wsUrl: 'ws://192.0.2.1:8766/pc', deviceId: 'existing', token: 'fixture' }
  const invitation = { pcId: savedGrant.pcId, wsUrl: 'ws://192.0.2.2:8766/pc', code: 'fixture-code' }
  const grant = { ...savedGrant, wsUrl: invitation.wsUrl }
  const connect = vi.spyOn(PCRemoteConnection, 'connect').mockResolvedValue({
    grant,
    connection: { request: vi.fn().mockResolvedValue({ directories: [] }), close: vi.fn(), onDisconnect: vi.fn() } as unknown as PCRemoteConnection,
  })
  try {
    const onGrant = vi.fn()
    render(<PCRemotePage invitation={invitation} savedGrant={savedGrant} native={false} onGrant={onGrant} onBack={vi.fn()} />)
    await waitFor(() => expect(onGrant).toHaveBeenCalledWith(grant))
    expect(connect).toHaveBeenCalledExactlyOnceWith(grant, expect.any(Function), undefined, expect.any(Function), expect.any(Function), undefined, true)
  } finally {
    connect.mockRestore()
  }
})

it('automatically reauthenticates and reloads the directory after a socket disconnect', async () => {
  const grant = { pcId: 'reconnect-pc', wsUrl: 'ws://192.0.2.1:8766/pc', deviceId: 'device', token: 'fixture' }
  const catalog = (status: string) => ({ directories: [{ path: '/project', sessions: [
    { sessionId: 'active', title: '活动会话', lastModified: 1, status },
  ] }] })
  const request = vi.fn().mockResolvedValueOnce(catalog('processing')).mockResolvedValue(catalog('needCheck'))
  const onDisconnect = vi.fn<(callback: () => void) => void>()
  const connect = vi.spyOn(PCRemoteConnection, 'connect').mockResolvedValue({
    grant,
    connection: { request, close: vi.fn(), onDisconnect } as unknown as PCRemoteConnection,
  })
  try {
    render(<PCRemotePage invitation={grant} native={false} onGrant={vi.fn()} onBack={vi.fn()} />)
    await waitFor(() => expect(screen.getByRole('button', { name: '新建会话' })).toBeEnabled())
    expect(screen.getByRole('img', { name: '进行中' })).toBeInTheDocument()
    act(() => onDisconnect.mock.calls[0][0]())
    expect(screen.getByRole('button', { name: '新建会话' })).toBeDisabled()
    expect(screen.getByRole('img', { name: '已中断' })).toBeInTheDocument()
    expect(screen.queryByRole('img', { name: /进行中|等待处理/ })).toBeNull()
    await waitFor(() => expect(screen.getByRole('button', { name: '新建会话' })).toBeEnabled(), { timeout: 3000 })
    expect(await screen.findByRole('img', { name: '等待处理' })).toBeInTheDocument()
    expect(connect).toHaveBeenCalledTimes(2)
    expect(connect).toHaveBeenLastCalledWith(grant, expect.any(Function), undefined, expect.any(Function), expect.any(Function), undefined, true)
    expect(request.mock.calls.filter(([message]) => message.type === 'catalog')).toHaveLength(2)
    expect(screen.queryByRole('button', { name: '重连' })).toBeNull()
  } finally {
    connect.mockRestore()
  }
})

it('reads the saved authorization when the home list has not loaded before a scan', async () => {
  const saved = { pcId: 'cold-scan', wsUrl: 'ws://192.0.2.1:8766/pc', deviceId: 'existing', token: 'fixture' }
  const invitation = { pcId: saved.pcId, wsUrl: 'ws://192.0.2.2:8766/pc', code: 'fixture-code' }
  const grant = { ...saved, wsUrl: invitation.wsUrl }
  const get = vi.spyOn(pcGrants, 'get').mockResolvedValue(saved)
  const save = vi.spyOn(pcGrants, 'save').mockResolvedValue(undefined)
  const connect = vi.spyOn(PCRemoteConnection, 'connect').mockResolvedValue({
    grant,
    connection: { request: vi.fn().mockResolvedValue({ directories: [] }), close: vi.fn(), onDisconnect: vi.fn() } as unknown as PCRemoteConnection,
  })
  try {
    const onGrant = vi.fn()
    render(<PCRemotePage invitation={invitation} native onGrant={onGrant} onBack={vi.fn()} />)
    await waitFor(() => expect(onGrant).toHaveBeenCalledWith(grant))
    expect(get).toHaveBeenCalledWith(saved.pcId)
    expect(connect).toHaveBeenCalledExactlyOnceWith(grant, expect.any(Function), undefined, expect.any(Function), expect.any(Function), undefined, true)
    expect(save).toHaveBeenCalledWith(grant)
  } finally {
    get.mockRestore()
    save.mockRestore()
    connect.mockRestore()
  }
})

it('animates list and detail in both directions and returns from an edge swipe', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  const grant = { pcId: 'gesture', wsUrl: 'ws://192.0.2.1:8766/pc', deviceId: 'device', token: 'fixture' }
  const request = vi.fn(async ({ type }: { type: string }) => {
    if (type === 'catalog') return { directories: [{ path: '/project', sessions: [{ sessionId: 'gesture-session', title: '动画会话', lastModified: 1 }] }] }
    if (type === 'subscribe') throw new PCRemoteRequestError('session_read_only')
    if (type === 'history') return { messages: [] }
  })
  const connect = vi.spyOn(PCRemoteConnection, 'connect').mockResolvedValue({
    grant, connection: { request, close: vi.fn(), onDisconnect: vi.fn() } as unknown as PCRemoteConnection,
  })
  try {
    const { container } = render(<PCRemotePage invitation={grant} native={false} onGrant={vi.fn()} onBack={vi.fn()} />)
    fireEvent.click(await screen.findByText('动画会话'))
    await waitFor(() => expect(container.querySelector('.mobile-page--enter-forward')).toHaveAttribute('data-mobile-page', 'pc-detail:gesture-session'))
    const stack = container.querySelector('.mobile-page-stack')!
    fireEvent.touchStart(stack, { touches: [{ clientX: 10, clientY: 100 }] })
    fireEvent.touchEnd(stack, { changedTouches: [{ clientX: 130, clientY: 105 }] })
    expect(container.querySelector('.mobile-page--enter-back')).toHaveAttribute('data-mobile-page', 'pc-list')
  } finally {
    connect.mockRestore()
    vi.unstubAllGlobals()
  }
})

it('opens a cached session while the directory refresh is pending and subscribes once', async () => {
  const catalog = { directories: [{ path: '/project', sessions: [{ sessionId: 'slow', title: '缓存会话', lastModified: 1 }] }] }
  vi.mocked(Preferences.get).mockResolvedValue({ value: JSON.stringify({ catalog, created: [] }) })
  let finishRefresh!: (result: typeof catalog) => void
  const pending = new Promise<typeof catalog>(resolve => { finishRefresh = resolve })
  const request = vi.fn(async ({ type }: { type: string }) => {
    if (type === 'catalog') return pending
    if (type === 'history') return { messages: [{ id: '1', role: 'assistant', text: '会话正文' }] }
    if (type === 'subscribe') throw new PCRemoteRequestError('session_read_only')
  })
  const grant = { pcId: 'slow', wsUrl: 'ws://192.0.2.1:8766/pc', deviceId: 'device', token: 'fixture' }
  const connect = vi.spyOn(PCRemoteConnection, 'connect').mockResolvedValue({
    grant, connection: { request, close: vi.fn(), onDisconnect: vi.fn() } as unknown as PCRemoteConnection,
  })
  try {
    render(<PCRemotePage native invitation={grant} onGrant={vi.fn()} onBack={vi.fn()} />)
    await waitFor(() => expect(request).toHaveBeenCalledWith({ type: 'catalog', created: [] }, undefined, 15000))
    expect(screen.queryByText('正在加载…')).toBeNull()
    fireEvent.click(screen.getByText('缓存会话'))
    expect(await screen.findByText('会话正文')).toBeInTheDocument()
    await act(async () => finishRefresh(catalog))
    expect(request.mock.calls.filter(([msg]) => msg.type === 'subscribe')).toHaveLength(1)
  } finally {
    connect.mockRestore()
    vi.mocked(Preferences.get).mockReset()
  }
})

it.each(['ios', 'android'])('%s refreshes list and detail on foreground and preserves list position', async platform => {
  const os = vi.spyOn(Capacitor, 'getPlatform').mockReturnValue(platform)
  const grant = { pcId: 'resume', wsUrl: 'ws://192.0.2.1:8766/pc', deviceId: 'device', token: 'fixture' }
  const requests: string[][] = []
  const connect = vi.spyOn(PCRemoteConnection, 'connect').mockImplementation(async () => {
    const calls: string[] = []
    requests.push(calls)
    const request = async ({ type }: { type: string }) => {
      calls.push(type)
      if (type === 'catalog') return { directories: [{ path: '/first', sessions: [{ sessionId: 'first', title: '首项目会话', lastModified: 2 }] }, { path: '/dir', sessions: [{ sessionId: 'resume', title: '恢复测试', lastModified: 1 }] }] }
      if (type === 'history') return { messages: [], before: '' }
      if (type === 'subscribe' && calls.includes('catalog')) return {
        sessionId: 'resume', seq: 1, sessionStatus: 'ready', sessionError: null,
        turn: { status: 'idle', pendingAction: null }, queueDepth: 0, queuedRequests: [],
      }
      throw new PCRemoteRequestError('session_read_only')
    }
    return { grant, connection: { request, onDisconnect: vi.fn(), close: vi.fn() } as unknown as PCRemoteConnection }
  })
  try {
    render(<PCRemotePage invitation={grant} native={false} onGrant={vi.fn()} onBack={vi.fn()} />)
    const directory = await screen.findByRole('button', { name: /dir.*\/dir/ })
    expect(directory).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(directory)
    await screen.findByText('恢复测试')
    fireEvent(document, new Event('visibilitychange'))
    expect(screen.getByRole('button', { name: '新建会话' })).toBeEnabled()
    await waitFor(() => expect(requests[0]).toEqual(['catalog', 'catalog']))
    fireEvent.scroll(document.querySelector('.session-list-scroll')!, { target: { scrollTop: 128 } })
    fireEvent.click(screen.getByText('恢复测试'))
    await waitFor(() => expect(screen.getByTestId('attachment-toggle')).toBeEnabled())
    fireEvent(document, new Event('visibilitychange'))
    expect(screen.getByTestId('attachment-toggle')).toBeEnabled()
    await waitFor(() => expect(requests[0].slice(-2)).toEqual(['catalog', 'history']))
    expect(connect).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(screen.getByTestId('attachment-toggle')).toBeEnabled())
    fireEvent.click(document.querySelector('.adm-nav-bar-back')!)
    await screen.findByText('恢复测试')
    expect(document.querySelector('.session-list-scroll')?.scrollTop).toBe(128)
  } finally {
    os.mockRestore()
    connect.mockRestore()
  }
})

it('browses and selects an unindexed workspace when the PC advertises directory browsing', async () => {
  const request = vi.fn(async ({ type, directory }: { type: string; directory?: string }, _id?: string) => {
    switch (type) {
      case 'catalog': return { directories: [], unresolved: [] }
      case 'browse_directory': return directory && directory !== '/home'
        ? { currentPath: directory, parentPath: '/home', entries: [] }
        : { currentPath: '/home', parentPath: '/', entries: [{ name: 'workspace', path: '/home/workspace' }, { name: '.config', path: '/home/.config' }] }
      case 'create': return { directory, sessionId: 'new-workspace-session' }
      case 'subscribe': return {
        sessionId: 'new-workspace-session', seq: 0, sessionStatus: 'ready', sessionError: null,
        turn: { requestId: '', status: 'idle', pendingAction: null, message: '', error: null },
        queueDepth: 0, queuedRequests: null,
      }
    }
  })
  const grant = { pcId: 'browse-pc', wsUrl: 'ws://192.0.2.1:8766/pc', deviceId: 'device', token: 'fixture' }
  const connect = vi.spyOn(PCRemoteConnection, 'connect').mockResolvedValue({
    grant,
    connection: { request, close: vi.fn(), onDisconnect: vi.fn(), canBrowseDirectories: true } as unknown as PCRemoteConnection,
  })
  try {
    render(<PCRemotePage invitation={grant} native={false} onGrant={vi.fn()} onBack={vi.fn()} />)
    const create = await screen.findByRole('button', { name: '新建会话' })
    await waitFor(() => expect(create).toBeEnabled())
    fireEvent.click(create)
    fireEvent.click(await screen.findByRole('button', { name: /浏览电脑上的目录/ }))
    await screen.findByText('workspace')
    expect(screen.queryByText('.config')).toBeNull()
    fireEvent.click(screen.getByLabelText('显示隐藏目录'))
    expect(screen.getByText('.config')).toBeVisible()
    fireEvent.click(screen.getByText('workspace'))
    await screen.findByText('/home/workspace')
    fireEvent(document, new Event('visibilitychange'))
    expect(screen.queryByRole('button', { name: '新建会话' })).toBeNull()
    expect(connect).toHaveBeenCalledTimes(1)
    await screen.findByText('/home/workspace')
    fireEvent.click(screen.getByRole('button', { name: '上一级' }))
    await screen.findByText('/home')
    fireEvent.click(await screen.findByText('workspace'))
    await screen.findByText('/home/workspace')
    fireEvent.click(screen.getByRole('button', { name: '使用这个目录' }))
    await waitFor(() => expect(request).toHaveBeenCalledWith(
      { type: 'create', directory: '/home/workspace' }, expect.any(String),
    ))
    expect(await screen.findByTestId('attachment-toggle')).toBeEnabled()
  } finally {
    connect.mockRestore()
  }
})

it('applies desktop renames and removals while the session list stays open', async () => {
  const grant = { pcId: 'poll-pc', wsUrl: 'ws://192.0.2.1:8766/pc', deviceId: 'device', token: 'fixture' }
  let sessions = [
    { sessionId: 'keep', title: '原名称', lastModified: 1, status: 'complete' },
    { sessionId: 'remove', title: '待删除', lastModified: 2 },
  ]
  const request = async () => ({ directories: [{ path: '/project', sessions }] })
  const connect = vi.spyOn(PCRemoteConnection, 'connect').mockResolvedValue({
    grant, connection: { request, close: vi.fn(), onDisconnect: vi.fn() } as unknown as PCRemoteConnection,
  })
  try {
    render(<PCRemotePage invitation={grant} native={false} onGrant={vi.fn()} onBack={vi.fn()} />)
    await screen.findByText('待删除')
    sessions = [{ sessionId: 'keep', title: '新名称', lastModified: 1, status: 'processing' }]
    act(() => connect.mock.calls[0][3]?.())
    await screen.findByText('新名称', {}, { timeout: 4000 })
    expect(screen.getByRole('img', { name: '进行中' })).toBeInTheDocument()
    expect(screen.queryByText('原名称')).toBeNull()
    expect(screen.queryByText('待删除')).toBeNull()
  } finally {
    connect.mockRestore()
  }
})

it('Android system back leaves the PC detail before leaving the PC list', async () => {
  const grant = { pcId: 'android-back', wsUrl: 'ws://192.0.2.1:8766/pc', deviceId: 'device', token: 'fixture' }
  const request = vi.fn(async ({ type }: { type: string }) => {
    if (type === 'catalog') return { directories: [{ path: '/demo', sessions: [{ sessionId: 'one', title: 'Android 会话', lastModified: 1 }] }] }
    if (type === 'history') return { messages: [{ id: 'one', role: 'assistant', text: 'Android 消息' }] }
    throw new PCRemoteRequestError('session_read_only')
  })
  const connect = vi.spyOn(PCRemoteConnection, 'connect').mockResolvedValue({
    grant, connection: { request, close: vi.fn(), onDisconnect: vi.fn() } as unknown as PCRemoteConnection,
  })
  const back = { current: null as (() => void) | null }
  const home = vi.fn()
  try {
    render(<PCRemotePage androidBack={back} invitation={grant} native={false} onGrant={vi.fn()} onBack={home}/>)
    fireEvent.click(await screen.findByText('Android 会话'))
    await screen.findByText('Android 消息')
    act(() => back.current?.())
    await screen.findByText('会话列表')
    expect(home).not.toHaveBeenCalled()
    act(() => back.current?.())
    expect(home).toHaveBeenCalledOnce()
  } finally { connect.mockRestore() }
})

it.each(['ios', 'android'])('%s 配对等待首轮目录，超时返回且忽略迟到结果', async platform => {
  vi.useFakeTimers()
  const os = vi.spyOn(Capacitor, 'getPlatform').mockReturnValue(platform)
  const invitation = { pcId: 'slow', wsUrl: 'ws://192.0.2.1/pc', code: 'fixture' }
  let finish!: (data: unknown) => void
  const request = vi.fn(() => new Promise(resolve => { finish = resolve }))
  const close = vi.fn()
  const connect = vi.spyOn(PCRemoteConnection, 'connect').mockResolvedValue({
    grant: { pcId: 'slow', wsUrl: invitation.wsUrl, deviceId: 'device', token: 'fixture' },
    connection: { request, close, onDisconnect: vi.fn() } as unknown as PCRemoteConnection,
  })
  const onGrant = vi.fn(), onBack = vi.fn()
  try {
    render(<PCRemotePage invitation={invitation} native={false} onGrant={onGrant} onBack={onBack} />)
    await act(() => vi.advanceTimersByTimeAsync(1000))
    expect(request).toHaveBeenCalledOnce()
    expect(screen.getByLabelText('正在配对')).toBeInTheDocument()
    expect(screen.queryByText('会话列表')).toBeNull()
    await act(() => vi.advanceTimersByTimeAsync(1500))
    expect(onBack).toHaveBeenCalledOnce()
    expect(close).toHaveBeenCalledOnce()
    await act(async () => finish({ directories: [] }))
    expect(onGrant).not.toHaveBeenCalled()
    expect(screen.queryByText('会话列表')).toBeNull()
  } finally {
    os.mockRestore()
    connect.mockRestore()
    vi.useRealTimers()
  }
})

it('目录页回前台复查，断线保留列表并拦截新建', async () => {
  const os = vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('ios')
  const grant = { pcId: 'picker', wsUrl: 'ws://192.0.2.1/pc', deviceId: 'device', token: 'fixture' }
  const request = vi.fn(async ({ type }: { type: string }) => type === 'catalog'
    ? { directories: [] }
    : { currentPath: '/home', parentPath: '/', entries: [{ name: 'workspace', path: '/home/workspace' }] })
  const connect = vi.spyOn(PCRemoteConnection, 'connect').mockResolvedValueOnce({
    grant, connection: { request, close: vi.fn(), onDisconnect: vi.fn(), canBrowseDirectories: true } as unknown as PCRemoteConnection,
  }).mockRejectedValue(new Error('offline'))
  const foregroundEvents = new EventTarget()
  try {
    render(<PCRemotePage invitation={grant} foregroundEvents={foregroundEvents} native={false} onGrant={vi.fn()} onBack={vi.fn()} />)
    const create = await screen.findByRole('button', { name: '新建会话' })
    await waitFor(() => expect(create).toBeEnabled())
    fireEvent.click(create)
    fireEvent.click(await screen.findByRole('button', { name: /浏览电脑上的目录/ }))
    await screen.findByText('workspace')
    request.mockRejectedValueOnce(new Error('offline'))
    act(() => { foregroundEvents.dispatchEvent(new Event('resume')) })
    expect(screen.queryByText('正在连接电脑')).toBeNull()
    await screen.findByText('重新连接电脑')
    expect(connect).toHaveBeenCalledTimes(2)
    fireEvent.click(screen.getByText('workspace'))
    fireEvent.click(screen.getByRole('button', { name: '使用这个目录' }))
    expect(request.mock.calls.map(([call]) => call.type)).toEqual(['catalog', 'browse_directory', 'catalog'])
    expect(screen.getByText('workspace')).toBeInTheDocument()
  } finally { os.mockRestore(); connect.mockRestore() }
})

it.each(['ready', 'offline', 'readonly'])('iOS 断线唤醒等待订阅结果才改变详情状态，结果=%s', async outcome => {
  vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('ios')
  const grant = { pcId: 'silent', wsUrl: 'ws://192.0.2.1/pc', deviceId: 'device', token: 'fixture' }
  const events = new EventTarget()
  const snapshot = { sessionId: 'silent', seq: 1, sessionStatus: 'ready', turn: { status: 'idle', pendingAction: null }, queueDepth: 0, sessionError: null, queuedRequests: [] }
  let finish!: () => void
  let restoring = false
  const request = vi.fn(async ({ type }: { type: string }) => {
    if (type === 'catalog') return { directories: [{ path: '/dir', sessions: [{ sessionId: 'silent', title: '静默恢复', lastModified: 1 }] }] }
    if (type === 'history') return { messages: [] }
    if (!restoring) return snapshot
    return new Promise((resolve, reject) => {
      finish = () => outcome === 'ready' ? resolve(snapshot)
        : reject(outcome === 'readonly' ? new PCRemoteRequestError('session_read_only') : new Error('offline'))
    })
  })
  const close = vi.fn()
  let failNextConnect = false
  vi.spyOn(PCRemoteConnection, 'connect').mockImplementation(async (_, _event, _log, _catalog, auth) => {
    if (failNextConnect) { failNextConnect = false; throw new Error('offline') }
    auth?.()
    return { grant, connection: { request, close, onDisconnect: vi.fn() } as unknown as PCRemoteConnection }
  })
  try {
    render(<PCRemotePage invitation={grant} foregroundEvents={events} native={false} onGrant={vi.fn()} onBack={vi.fn()} />)
    fireEvent.click(await screen.findByText('静默恢复'))
    const input = () => screen.getByTestId('attachment-toggle')
    const icon = () => document.querySelector('.pc-detail-status img')?.getAttribute('src')
    await waitFor(() => expect(input()).toBeEnabled())
    const online = icon()
    request.mockRejectedValueOnce(new Error('offline'))
    failNextConnect = true
    act(() => { events.dispatchEvent(new Event('resume')) })
    expect(input()).toBeEnabled()
    expect(icon()).toEqual(online)
    await waitFor(() => expect(input()).toBeDisabled())
    const offline = icon()
    expect(offline).not.toEqual(online)
    restoring = true
    await act(async () => { events.dispatchEvent(new Event('resume')) })
    expect(icon()).toEqual(offline)
    expect(input()).toBeDisabled()
    await act(async () => finish())
    expect(icon()).toEqual(outcome === 'offline' ? offline : online)
    if (outcome === 'ready') expect(input()).toBeEnabled()
    else expect(input()).toBeDisabled()
  } finally { vi.restoreAllMocks() }
})

it.each([true, false])('iOS 断线列表唤醒等待目录结果才开放新建，成功=%s', async success => {
  vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('ios')
  const grant = { pcId: 'silent-list', wsUrl: 'ws://192.0.2.1/pc', deviceId: 'device', token: 'fixture' }
  const events = new EventTarget()
  let finish!: () => void
  const request = vi.fn().mockResolvedValueOnce({ directories: [] }).mockImplementation(() =>
    new Promise((resolve, reject) => { finish = () => success ? resolve({ directories: [] }) : reject(new Error('offline')) }))
  vi.spyOn(PCRemoteConnection, 'connect').mockResolvedValue({
    grant, connection: { request, close: vi.fn(), onDisconnect: vi.fn() } as unknown as PCRemoteConnection,
  })
  try {
    render(<PCRemotePage invitation={grant} foregroundEvents={events} native={false} onGrant={vi.fn()} onBack={vi.fn()} />)
    const create = await screen.findByRole('button', { name: '新建会话' })
    await waitFor(() => expect(create).toBeEnabled())
    fireEvent(window, new Event('offline'))
    expect(create).toBeDisabled()
    await act(async () => { events.dispatchEvent(new Event('resume')) })
    expect(create).toBeDisabled()
    await act(async () => finish())
    if (success) expect(create).toBeEnabled()
    else expect(create).toBeDisabled()
  } finally { vi.restoreAllMocks() }
})

it.each(['ios', 'android'])('%s 断线后反复回前台失败，每次在唤醒预算内都弹一次 Toast', async platform => {
  vi.useFakeTimers()
  vi.spyOn(Capacitor, 'getPlatform').mockReturnValue(platform)
  const toast = vi.spyOn(Toast, 'show')
  const grant = { pcId: 'repeat-toast', wsUrl: 'ws://192.0.2.1/pc', deviceId: 'device', token: 'fixture' }
  const events = new EventTarget()
  vi.spyOn(PCRemoteConnection, 'connect').mockImplementation(() => new Promise(() => {}))
  try {
    render(<PCRemotePage invitation={grant} foregroundEvents={events} native={false} onGrant={vi.fn()} onBack={vi.fn()} />)
    await act(() => vi.advanceTimersByTimeAsync(2500))
    expect(toast).toHaveBeenCalledTimes(1)
    expect(toast).toHaveBeenLastCalledWith('连接超时，请检查网络、VPN 或电脑服务')
    for (const expectedCount of [2, 3]) {
      act(() => { events.dispatchEvent(new Event('resume')) })
      await act(() => vi.advanceTimersByTimeAsync(2999))
      expect(toast).toHaveBeenCalledTimes(expectedCount - 1)
      await act(() => vi.advanceTimersByTimeAsync(1))
      expect(toast).toHaveBeenCalledTimes(expectedCount)
      expect(toast).toHaveBeenLastCalledWith('连接超时，请检查网络、VPN 或电脑服务')
    }
  } finally {
    Toast.clear()
    vi.restoreAllMocks()
    vi.useRealTimers()
  }
})

it.each(['online', 'offline'])('唤醒探活中旧连接断开立即在同一 2.5 秒预算内接力重连，结果=%s', async outcome => {
  vi.useFakeTimers()
  vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('ios')
  const toast = vi.spyOn(Toast, 'show')
  const grant = { pcId: 'handoff', wsUrl: 'ws://192.0.2.1/pc', deviceId: 'device', token: 'fixture' }
  const events = new EventTarget()
  let disconnectFirst!: () => void
  let rejectCheck!: (error: Error) => void
  const firstRequest = vi.fn()
    .mockResolvedValueOnce({ directories: [] })
    .mockImplementationOnce(() => new Promise((_, reject) => { rejectCheck = reject }))
  const secondRequest = vi.fn().mockResolvedValue({ directories: [] })
  const connect = vi.spyOn(PCRemoteConnection, 'connect')
    .mockResolvedValueOnce({
      grant,
      connection: {
        request: firstRequest,
        close: vi.fn(),
        onDisconnect: (callback: () => void) => { disconnectFirst = callback },
      } as unknown as PCRemoteConnection,
    })
    .mockImplementationOnce(() => outcome === 'online'
      ? Promise.resolve({
        grant,
        connection: { request: secondRequest, close: vi.fn(), onDisconnect: vi.fn() } as unknown as PCRemoteConnection,
      })
      : new Promise(() => {}))
  try {
    render(<PCRemotePage invitation={grant} foregroundEvents={events} native={false} onGrant={vi.fn()} onBack={vi.fn()} />)
    await act(() => vi.advanceTimersByTimeAsync(0))
    const create = screen.getByRole('button', { name: '新建会话' })
    expect(create).toBeEnabled()
    toast.mockClear()
    // 唤醒发出 catalog 探活，300ms 后半开旧连接触发 close
    act(() => { events.dispatchEvent(new Event('resume')) })
    await act(() => vi.advanceTimersByTimeAsync(300))
    await act(async () => {
      rejectCheck(new Error('电脑连接已断开'))
      disconnectFirst()
    })
    expect(connect).toHaveBeenCalledTimes(2)
    if (outcome === 'online') {
      await act(() => vi.advanceTimersByTimeAsync(0))
      expect(create).toBeEnabled()
      expect(toast).not.toHaveBeenCalled()
    } else {
      // 共享原 3000ms 唤醒预算，还剩 2700ms；期间保持上次在线状态且不提前弹 Toast
      expect(create).toBeEnabled()
      await act(() => vi.advanceTimersByTimeAsync(2699))
      expect(toast).not.toHaveBeenCalled()
      await act(() => vi.advanceTimersByTimeAsync(1))
      expect(create).toBeDisabled()
      expect(toast).toHaveBeenCalledExactlyOnceWith('连接超时，请检查网络、VPN 或电脑服务')
    }
  } finally {
    Toast.clear()
    vi.restoreAllMocks()
    vi.useRealTimers()
  }
})

it('后台断线不弹 Toast 且不挂 1 秒重试，回前台立即在唤醒预算内探测并报错', async () => {
  vi.useFakeTimers()
  vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('ios')
  const toast = vi.spyOn(Toast, 'show')
  const grant = { pcId: 'bg-drop', wsUrl: 'ws://192.0.2.1/pc', deviceId: 'device', token: 'fixture' }
  const events = new EventTarget()
  let disconnect!: () => void
  const connect = vi.spyOn(PCRemoteConnection, 'connect')
    .mockResolvedValueOnce({
      grant,
      connection: {
        request: vi.fn().mockResolvedValue({ directories: [] }),
        close: vi.fn(),
        onDisconnect: (callback: () => void) => { disconnect = callback },
      } as unknown as PCRemoteConnection,
    })
    .mockImplementation(() => new Promise(() => {}))
  const visibility = vi.spyOn(document, 'visibilityState', 'get')
  try {
    visibility.mockReturnValue('visible')
    render(<PCRemotePage invitation={grant} foregroundEvents={events} native={false} onGrant={vi.fn()} onBack={vi.fn()} />)
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(screen.getByRole('button', { name: '新建会话' })).toBeEnabled()
    toast.mockClear()
    visibility.mockReturnValue('hidden')
    act(() => disconnect())
    await act(() => vi.advanceTimersByTimeAsync(5000))
    expect(connect).toHaveBeenCalledTimes(1)
    expect(toast).not.toHaveBeenCalled()
    visibility.mockReturnValue('visible')
    await act(async () => { events.dispatchEvent(new Event('resume')) })
    expect(connect).toHaveBeenCalledTimes(2)
    await act(() => vi.advanceTimersByTimeAsync(3000))
    expect(toast).toHaveBeenCalledExactlyOnceWith('连接超时，请检查网络、VPN 或电脑服务')
  } finally {
    Toast.clear()
    vi.restoreAllMocks()
    vi.useRealTimers()
  }
})

it('挂起残留的重连不会阻塞回前台重新探测', async () => {
  vi.useFakeTimers()
  vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('ios')
  const toast = vi.spyOn(Toast, 'show')
  const grant = { pcId: 'stale-attempt', wsUrl: 'ws://192.0.2.1/pc', deviceId: 'device', token: 'fixture' }
  const events = new EventTarget()
  const connect = vi.spyOn(PCRemoteConnection, 'connect')
    .mockImplementationOnce(() => new Promise(() => {}))
    .mockRejectedValueOnce(new Error('offline'))
  try {
    render(<PCRemotePage invitation={grant} foregroundEvents={events} native={false} onGrant={vi.fn()} onBack={vi.fn()} />)
    await act(() => vi.advanceTimersByTimeAsync(500))
    expect(connect).toHaveBeenCalledTimes(1)
    await act(async () => { events.dispatchEvent(new Event('resume')) })
    expect(connect).toHaveBeenCalledTimes(2)
    expect(toast).toHaveBeenCalledTimes(1)
  } finally {
    Toast.clear()
    vi.restoreAllMocks()
    vi.useRealTimers()
  }
})

it('重新扫码 IP 变化并回退重新配对时保留自定义名称并仅在首轮目录成功后覆盖本地配置', async () => {
  const saved = { pcId: 'same-pc', displayName: '书房电脑', pcName: 'Mac', wsUrl: 'ws://192.0.2.10:8766/pc', deviceId: 'old-device', token: 'old-token' }
  const invitation = { pcId: 'same-pc', wsUrl: 'ws://192.0.2.20:8766/pc', code: '654321' }
  const repaired = { pcId: 'same-pc', pcName: 'Mac', pcOS: 'darwin', wsUrl: invitation.wsUrl, deviceId: 'new-device', token: 'new-token' }
  const save = vi.spyOn(pcGrants, 'save').mockResolvedValue(undefined)
  const connect = vi.spyOn(PCRemoteConnection, 'connect')
    .mockRejectedValueOnce(new PCRemoteRequestError('authorization_failed'))
    .mockResolvedValueOnce({
      grant: repaired,
      connection: { request: vi.fn().mockResolvedValue({ directories: [] }), close: vi.fn(), onDisconnect: vi.fn() } as unknown as PCRemoteConnection,
    })
  const onGrant = vi.fn()
  try {
    render(<PCRemotePage invitation={invitation} savedGrant={saved} native onGrant={onGrant} onBack={vi.fn()} />)
    await waitFor(() => expect(onGrant).toHaveBeenCalledWith({ ...repaired, displayName: '书房电脑' }))
    expect(save).toHaveBeenCalledExactlyOnceWith({ ...repaired, displayName: '书房电脑' })
  } finally {
    save.mockRestore()
    connect.mockRestore()
  }
})

it('重新扫码首轮目录失败时不覆盖本地已保存配置', async () => {
  const saved = { pcId: 'keep-pc', wsUrl: 'ws://192.0.2.10:8766/pc', deviceId: 'old-device', token: 'old-token' }
  const invitation = { pcId: 'keep-pc', wsUrl: 'ws://192.0.2.20:8766/pc', code: '654321' }
  const save = vi.spyOn(pcGrants, 'save').mockResolvedValue(undefined)
  const connect = vi.spyOn(PCRemoteConnection, 'connect').mockResolvedValue({
    grant: { ...saved, wsUrl: invitation.wsUrl },
    connection: { request: vi.fn().mockRejectedValue(new Error('catalog failed')), close: vi.fn(), onDisconnect: vi.fn() } as unknown as PCRemoteConnection,
  })
  const onGrant = vi.fn(), onBack = vi.fn()
  try {
    render(<PCRemotePage invitation={invitation} savedGrant={saved} native onGrant={onGrant} onBack={onBack} />)
    await waitFor(() => expect(onBack).toHaveBeenCalledOnce())
    expect(save).not.toHaveBeenCalled()
    expect(onGrant).not.toHaveBeenCalled()
  } finally {
    save.mockRestore()
    connect.mockRestore()
  }
})

it('进入会话详情时先订阅并立即切换为已连接，不等待历史详情返回', async () => {
  let releaseHistory!: () => void
  const historyGate = new Promise<void>(resolve => { releaseHistory = resolve })
  const order: string[] = []
  const request = vi.fn(async ({ type }: { type: string }) => {
    order.push(type)
    if (type === 'catalog') return { directories: [{ path: '/project', sessions: [{ sessionId: 'fast-connect', title: '慢历史会话', lastModified: 1 }] }] }
    if (type === 'subscribe') return {
      sessionId: 'fast-connect', seq: 1, sessionStatus: 'ready', sessionError: null,
      turn: { requestId: '', status: 'idle', source: '', inputText: '', message: '', pendingAction: null, error: null },
      queueDepth: 0, queuedRequests: [],
    }
    if (type === 'history') {
      await historyGate
      return { messages: [{ id: 'h1', role: 'assistant', text: '延迟到达的历史' }], before: '' }
    }
  })
  const grant = { pcId: 'fast-pc', wsUrl: 'ws://192.0.2.1:8766/pc', deviceId: 'device', token: 'fixture' }
  const connect = vi.spyOn(PCRemoteConnection, 'connect').mockResolvedValue({
    grant: { ...grant, pcName: 'Fast Mac' },
    connection: { request, close: vi.fn(), onDisconnect: vi.fn() } as unknown as PCRemoteConnection,
  })
  try {
    render(<PCRemotePage invitation={grant} native={false} onGrant={vi.fn()} onBack={vi.fn()} />)
    fireEvent.click(await screen.findByText('慢历史会话'))
    await waitFor(() => expect(screen.getByTestId('attachment-toggle')).toBeEnabled())
    expect(order).toEqual(['catalog', 'subscribe', 'history'])
    expect(screen.getByText('正在加载会话历史…')).toBeInTheDocument()
    fireEvent.click(document.querySelector('.pc-detail-status')!)
    expect(screen.getByText('已连接')).toBeInTheDocument()
    await act(async () => releaseHistory())
    expect(await screen.findByText('延迟到达的历史')).toBeInTheDocument()
    expect(request.mock.calls.filter(([message]) => message.type === 'history')).toHaveLength(1)
  } finally {
    connect.mockRestore()
  }
})

it('半开僵尸连接探活超时后不报错，自动静默关闭旧连接并接力新建连接成功', async () => {
  vi.useFakeTimers()
  vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('ios')
  const toast = vi.spyOn(Toast, 'show')
  const grant = { pcId: 'zombie-ws', wsUrl: 'ws://192.0.2.1/pc', deviceId: 'device', token: 'fixture' }
  const events = new EventTarget()
  const closeFirst = vi.fn()
  const firstRequest = vi.fn()
    .mockResolvedValueOnce({ directories: [] })
    .mockImplementationOnce((_req: unknown, _id: unknown, timeoutMs?: number) =>
      new Promise((_, reject) => { setTimeout(() => reject(new Error('电脑请求结果未知')), timeoutMs ?? 15000) }))
  const secondRequest = vi.fn().mockResolvedValue({ directories: [] })
  const connect = vi.spyOn(PCRemoteConnection, 'connect')
    .mockResolvedValueOnce({
      grant,
      connection: { request: firstRequest, close: closeFirst, onDisconnect: vi.fn() } as unknown as PCRemoteConnection,
    })
    .mockResolvedValueOnce({
      grant,
      connection: { request: secondRequest, close: vi.fn(), onDisconnect: vi.fn() } as unknown as PCRemoteConnection,
    })
  try {
    render(<PCRemotePage invitation={grant} foregroundEvents={events} native={false} onGrant={vi.fn()} onBack={vi.fn()} />)
    await act(() => vi.advanceTimersByTimeAsync(0))
    const create = screen.getByRole('button', { name: '新建会话' })
    expect(create).toBeEnabled()
    toast.mockClear()
    // 唤醒后旧连接既不回包也不触发 onclose，600ms 探活超时后应自动静默接力新建连接
    act(() => { events.dispatchEvent(new Event('resume')) })
    await act(() => vi.advanceTimersByTimeAsync(600))
    expect(closeFirst).toHaveBeenCalled()
    expect(connect).toHaveBeenCalledTimes(2)
    expect(create).toBeEnabled()
    expect(toast).not.toHaveBeenCalled()
  } finally {
    Toast.clear()
    vi.restoreAllMocks()
    vi.useRealTimers()
  }
})

it('前台断线竞态不抢先弹 Toast，静默重连成功零误报', async () => {
  vi.useFakeTimers()
  vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('ios')
  const toast = vi.spyOn(Toast, 'show')
  const grant = { pcId: 'fg-race', wsUrl: 'ws://192.0.2.1/pc', deviceId: 'device', token: 'fixture' }
  const events = new EventTarget()
  let disconnectFirst!: () => void
  const connect = vi.spyOn(PCRemoteConnection, 'connect')
    .mockResolvedValueOnce({
      grant,
      connection: {
        request: vi.fn().mockResolvedValue({ directories: [] }),
        close: vi.fn(),
        onDisconnect: (callback: () => void) => { disconnectFirst = callback },
      } as unknown as PCRemoteConnection,
    })
    .mockResolvedValueOnce({
      grant,
      connection: {
        request: vi.fn().mockResolvedValue({ directories: [] }),
        close: vi.fn(),
        onDisconnect: vi.fn(),
      } as unknown as PCRemoteConnection,
    })
  try {
    render(<PCRemotePage invitation={grant} foregroundEvents={events} native={false} onGrant={vi.fn()} onBack={vi.fn()} />)
    await act(() => vi.advanceTimersByTimeAsync(0))
    const create = screen.getByRole('button', { name: '新建会话' })
    expect(create).toBeEnabled()
    toast.mockClear()
    // 前台恢复瞬间旧连接 onclose 先于 resume 到达，直接静默重连，不抢先弹报错 Toast
    await act(async () => { disconnectFirst() })
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(connect).toHaveBeenCalledTimes(2)
    expect(create).toBeEnabled()
    expect(toast).not.toHaveBeenCalled()
  } finally {
    Toast.clear()
    vi.restoreAllMocks()
    vi.useRealTimers()
  }
})

it('锁屏或后台期间 offline 不挂错误 Toast，回前台重连成功且后台历史刷新失败也不误报', async () => {
  vi.useFakeTimers()
  vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('ios')
  const toast = vi.spyOn(Toast, 'show')
  const grant = { pcId: 'sleep-detail', wsUrl: 'ws://192.0.2.1/pc', deviceId: 'device', token: 'fixture' }
  const events = new EventTarget()
  const snapshot = {
    sessionId: 'sleep-session', seq: 1, sessionStatus: 'ready', sessionError: null,
    turn: { requestId: '', status: 'idle', source: '', inputText: '', message: '', pendingAction: null, error: null },
    queueDepth: 0, queuedRequests: [],
  }
  let historyCalls = 0
  const request = vi.fn(async ({ type }: { type: string }) => {
    if (type === 'catalog') return { directories: [{ path: '/project', sessions: [{ sessionId: 'sleep-session', title: '锁屏会话', lastModified: 1 }] }] }
    if (type === 'subscribe') return snapshot
    if (type === 'history') {
      historyCalls++
      if (historyCalls === 1) return { messages: [{ id: 'm1', role: 'assistant', text: '历史内容' }], before: '' }
      throw new Error('电脑请求结果未知')
    }
  })
  const connect = vi.spyOn(PCRemoteConnection, 'connect').mockResolvedValue({
    grant: { ...grant, pcName: 'Sleep Mac' },
    connection: { request, close: vi.fn(), onDisconnect: vi.fn() } as unknown as PCRemoteConnection,
  })
  const visibility = vi.spyOn(document, 'visibilityState', 'get')
  try {
    visibility.mockReturnValue('visible')
    render(<PCRemotePage invitation={grant} foregroundEvents={events} native={false} onGrant={vi.fn()} onBack={vi.fn()} />)
    await act(() => vi.advanceTimersByTimeAsync(0))
    fireEvent.click(screen.getByText('锁屏会话'))
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(screen.getByTestId('attachment-toggle')).toBeEnabled()
    toast.mockClear()
    // 锁屏/后台期间系统休眠触发 offline，不应在后台挂错误 Toast
    visibility.mockReturnValue('hidden')
    act(() => { window.dispatchEvent(new Event('offline')) })
    expect(toast).not.toHaveBeenCalled()
    // 解锁切回前台，静默重连成功（即使后台增量历史刷新失败也不误报 Toast）
    visibility.mockReturnValue('visible')
    await act(async () => { events.dispatchEvent(new Event('resume')) })
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(connect).toHaveBeenCalledTimes(2)
    expect(screen.getByTestId('attachment-toggle')).toBeEnabled()
    expect(toast).not.toHaveBeenCalled()
  } finally {
    Toast.clear()
    vi.restoreAllMocks()
    vi.useRealTimers()
  }
})
