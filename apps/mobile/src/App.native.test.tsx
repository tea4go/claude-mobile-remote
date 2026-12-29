import { Capacitor } from '@capacitor/core'
import { Toast } from 'antd-mobile'
import { pcGrants } from './native/pcGrants'
import { PCRemoteConnection } from './protocol/pcRemote'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import type { ExperiencePort } from './native/experience'
import App from './App'
import { NativePairingLogic, type NativePairingMetadata } from './native/pairingLogic'
import type { NativePairingBindings } from './native/capacitorPorts'
import { encodePairingFragment, type PairingPayload } from './protocol/pairing'

const pcSaved = vi.hoisted(() => ({ value: {} as import('./native/pcProfiles').PCProfiles }))
vi.mock('./native/pcProfiles', async importOriginal => {
  const original = await importOriginal<typeof import('./native/pcProfiles')>()
  return { ...original, readPCProfiles: async () => pcSaved.value, writePCProfiles: async (value: import('./native/pcProfiles').PCProfiles) => { pcSaved.value = structuredClone(value) } }
})

class FakeSocket {
  static instances: FakeSocket[] = []
  onopen: (() => void) | null = null
  onmessage: ((event: { data: string }) => void) | null = null
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null
  closed = false
  readonly url: string
  constructor(url: string) {
    this.url = url
    FakeSocket.instances.push(this)
  }
  send(_data: string) {}
  close() { this.closed = true }
}

function completeNativeHandshake(socket: FakeSocket, sessionId: string) {
  act(() => {
    socket.onopen?.()
    socket.onmessage?.({ data: JSON.stringify({ version: 4, type: 'hello_ack', sessionId: '', commandId: '', requestId: '', seq: 0, payload: {} }) })
    socket.onmessage?.({ data: JSON.stringify({ version: 4, type: 'snapshot', sessionId: sessionId, commandId: '', requestId: '', seq: 0, payload: { connectionStatus: 'subscribed', snapshot: { sessionId: sessionId, sessionStatus: 'ready', sessionError: null, seq: 0, turn: { status: 'idle', requestId: '', source: '', message: '', error: null, pendingAction: null }, queueDepth: 0, queuedRequests: [] } } }) })
  })
}

function pairing(sessionId: string): PairingPayload {
  return {
    version: 1, wsUrl: `ws://127.0.0.1:8765/${sessionId}`, sessionId,
    pairToken: `fixture-${sessionId}`, expiresAt: '2099-01-01T00:00:00Z',
  }
}

function bindings(initial: Array<{ metadata: NativePairingMetadata; payload?: PairingPayload }> = []): {
  native: NativePairingBindings
  secure: Map<string, unknown>
  metadata: Map<string, NativePairingMetadata>
  foreground: () => void
} {
  const secure = new Map<string, unknown>()
  const metadata = new Map<string, NativePairingMetadata>()
  for (const entry of initial) {
    metadata.set(entry.metadata.sessionId, entry.metadata)
    if (entry.payload) secure.set(entry.metadata.sessionId, entry.payload)
  }
  let listener: (() => void) | null = null
  return {
    secure, metadata,
    native: {
      logic: new NativePairingLogic({
        read: async (id) => secure.get(id) ?? null,
        write: async (payload) => { secure.set(payload.sessionId, payload) },
        remove: async (id) => { secure.delete(id) },
      }, {
        list: async () => [...metadata.values()],
        upsert: async (record) => { metadata.set(record.sessionId, record) },
        remove: async (id) => { metadata.delete(id) },
      }),
      scanner: { scan: async () => `#pair=${encodePairingFragment(pairing('scanned'))}` },
      appState: { onForeground: (next) => {
        listener = next
        return () => { listener = null }
      } },
    },
    foreground: () => { listener?.() },
  }
}

afterEach(() => {
  pcSaved.value = {}
  window.location.hash = ''
  FakeSocket.instances = []
})

test('原生启动恢复有效配对并保留失效占位；占位不会连接', async () => {
  const native = bindings([
    { metadata: { sessionId: 'ready', name: '工作', customName: true, lastConnectedAt: 123 }, payload: pairing('ready') },
    { metadata: { sessionId: 'missing', name: '旧会话', customName: true, lastConnectedAt: null } },
  ])
  render(<App native={native.native} socketFactory={(url) => new FakeSocket(url)} />)
  await waitFor(() => expect(screen.getAllByTestId('session-list-item')).toHaveLength(2))
  expect(FakeSocket.instances).toHaveLength(1)
  expect(FakeSocket.instances[0]?.url).toBe(pairing('ready').wsUrl)
  expect(screen.getByText('需要重新配对')).toBeInTheDocument()
  fireEvent.click(screen.getAllByTestId('session-list-item')[1]!)
  expect(screen.getByText('扫描二维码')).toBeInTheDocument()
  expect(FakeSocket.instances).toHaveLength(1)
})

test('回到前台重新检查已断开的有效会话，不重复连接正在连接的会话', async () => {
  const native = bindings(['a', 'b'].map((id) => ({
    metadata: { sessionId: id, name: id, customName: true, lastConnectedAt: null },
    payload: { ...pairing(id), wsUrl: `wss://example.test/${id}` },
  })))
  render(<App native={native.native} cache={null} experience={null} socketFactory={(url) => new FakeSocket(url)} />)
  await waitFor(() => expect(FakeSocket.instances).toHaveLength(2))
  act(() => FakeSocket.instances[0]!.onerror?.())
  act(() => native.foreground())
  expect(FakeSocket.instances).toHaveLength(3)
  expect(FakeSocket.instances[2]!.url).toBe('wss://example.test/a')
  act(() => native.foreground())
  expect(FakeSocket.instances).toHaveLength(3)
})

test('旧端口失败后通过固定入口恢复，并在快照验证后安全保存地址', async () => {
  const original = pairing('route')
  const native = bindings([{ metadata: { sessionId: 'route', name: '目标', customName: true, lastConnectedAt: null }, payload: original }])
  render(<App native={native.native} socketFactory={(url) => new FakeSocket(url)} />)
  await waitFor(() => expect(FakeSocket.instances).toHaveLength(1))
  act(() => FakeSocket.instances[0]!.onerror?.())
  await waitFor(() => expect(FakeSocket.instances).toHaveLength(2))
  const gateway = FakeSocket.instances[1]!
  expect(gateway.url).toBe('ws://127.0.0.1:7330/session/v1')
  expect(native.secure.get('route')).toEqual(original)
  completeNativeHandshake(gateway, 'route')
  await waitFor(() => expect(native.secure.get('route')).toMatchObject({ wsUrl: gateway.url }))
  expect(native.metadata.get('route')?.name).toBe('目标')
})

test('旧端口鉴权拒绝时尝试固定入口，固定入口失败不覆盖安全存储', async () => {
  const original = pairing('route')
  const native = bindings([{ metadata: { sessionId: 'route', name: '目标', customName: true, lastConnectedAt: null }, payload: original }])
  render(<App native={native.native} socketFactory={(url) => new FakeSocket(url)} />)
  await waitFor(() => expect(FakeSocket.instances).toHaveLength(1))
  const first = FakeSocket.instances[0]!
  act(() => {
    first.onopen?.()
    first.onmessage?.({ data: JSON.stringify({ version: 10, type: 'error', sessionId: '', commandId: '', requestId: '', seq: 0, payload: { code: 'unauthorized', message: 'unauthorized' } }) })
  })
  await waitFor(() => expect(FakeSocket.instances).toHaveLength(2))
  act(() => FakeSocket.instances[1]!.onerror?.())
  expect(native.secure.get('route')).toEqual(original)
  expect(FakeSocket.instances).toHaveLength(2)
  fireEvent.click(screen.getByLabelText('进入 目标'))
  await waitFor(() => expect(FakeSocket.instances.at(-1)?.url).toBe(original.wsUrl))
})

test('加密地址失败时不会向明文固定入口发送凭证', async () => {
  const original = { ...pairing('secure-route'), wsUrl: 'wss://example.test/ws' }
  const native = bindings([{ metadata: { sessionId: 'secure-route', name: '加密目标', customName: true, lastConnectedAt: null }, payload: original }])
  render(<App native={native.native} socketFactory={(url) => new FakeSocket(url)} />)
  await waitFor(() => expect(FakeSocket.instances).toHaveLength(1))
  act(() => FakeSocket.instances[0]!.onerror?.())
  expect(FakeSocket.instances).toHaveLength(1)
  expect(native.secure.get('secure-route')).toEqual(original)
})

test('配对页按 PC 编码移除本地配对，其他 PC 保留且安全记录同步删除', async () => {
  const firstPC = '0123456789abcdef0123456789abcdef'
  const secondPC = 'abcdef0123456789abcdef0123456789'
  const native = bindings(['a', 'b', 'c'].map((id) => ({
    metadata: { sessionId: id, name: `会话 ${id}`, customName: true, lastConnectedAt: null },
    payload: { ...pairing(id), pcId: id === 'c' ? secondPC : firstPC },
  })))
  render(<App native={native.native} socketFactory={(url) => new FakeSocket(url)} />)
  await waitFor(() => expect(screen.getAllByTestId('session-list-item')).toHaveLength(3))
  fireEvent.click(screen.getByRole('button', { name: '新增配对' }))
  expect(screen.getAllByRole('button', { name: /测试连接 PC/ })).toHaveLength(2)
  fireEvent.click(screen.getAllByRole('img', { name: '删除' })[0]!)
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '删除' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  await waitFor(() => expect(native.metadata.has('a') || native.metadata.has('b')).toBe(false))
  expect(native.secure.has('a') || native.secure.has('b')).toBe(false)
  expect(native.secure.has('c')).toBe(true)
  expect(screen.getAllByRole('button', { name: /测试连接 PC/ })).toHaveLength(1)
})

test('恢复筛选与调试设置，删除所选 PC 后选择剩余电脑', async () => {
  const first = '0123456789abcdef0123456789abcdef'
  const second = 'abcdef0123456789abcdef0123456789'
  const state = bindings([first, second].map((pcId, index) => ({
    metadata: { sessionId: `p${index}`, name: `会话 ${index}`, customName: true, lastConnectedAt: null },
    payload: { ...pairing(`p${index}`), pcId, pcName: index === 0 ? 'Mac' : 'Studio' },
  })))
  const saved = { selectedPC: `pc:${first}` as string | null, debugEnabled: true }
  state.native.preferences = {
    read: async () => ({ ...saved }),
    writeSelectedPC: async (value) => { saved.selectedPC = value },
    writeDebugEnabled: async (value) => { saved.debugEnabled = value },
  }
  const { unmount } = render(<App native={state.native} cache={null} experience={null} socketFactory={(url) => new FakeSocket(url)} />)
  await waitFor(() => expect(screen.getByLabelText('当前电脑 Mac')).toBeInTheDocument())
  expect(screen.queryByLabelText('当前电脑 Studio')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '设置' }))
  expect(screen.getByRole('switch', { name: '调试日志开关' })).toHaveAttribute('aria-checked', 'true')
  fireEvent.click(screen.getByLabelText('返回'))
  fireEvent.click(screen.getByRole('button', { name: '新增配对' }))
  fireEvent.click(screen.getAllByRole('img', { name: '删除' })[0]!)
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '删除' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  await waitFor(() => expect(saved.selectedPC).toBe(`pc:${second}`))
  unmount()
  render(<App native={state.native} cache={null} experience={null} socketFactory={(url) => new FakeSocket(url)} />)
  await waitFor(() => expect(screen.getByLabelText('当前电脑 Studio')).toBeInTheDocument())
  expect(screen.queryByText('选择电脑')).not.toBeInTheDocument()
})

test('首次仅一台电脑默认选中，主动选择全部后重启仍保留', async () => {
  const pcId = '0123456789abcdef0123456789abcdef'
  const state = bindings([{ metadata: { sessionId: 'p', name: '会话', customName: true, lastConnectedAt: null }, payload: { ...pairing('p'), pcId, pcName: 'Mac' } }])
  let saved: string | null = null
  let configured = false
  state.native.preferences = {
    read: async () => ({ selectedPC: saved, selectedPCConfigured: configured, debugEnabled: false }),
    writeSelectedPC: async (value) => { saved = value; configured = true },
    writeDebugEnabled: async () => {},
  }
  const renderApp = () => render(<App native={state.native} cache={null} experience={null} socketFactory={(url) => new FakeSocket(url)} />)
  const first = renderApp()
  await waitFor(() => expect(saved).toBe(`pc:${pcId}`))
  fireEvent.click(screen.getByRole('button', { name: '新增配对' }))
  fireEvent.click(await screen.findByRole('button', { name: '全部电脑' }))
  await waitFor(() => expect(saved).toBeNull())
  first.unmount()
  renderApp()
  await waitFor(() => expect(screen.getByLabelText('当前电脑 Mac')).toBeInTheDocument())
  expect(saved).toBeNull()
})

test('原生扫码验证成功后安全保存，URL 不留配对凭证；前台过期后不重连', async () => {
  let currentTime = Date.parse('2026-09-24T00:00:00Z')
  const native = bindings()
  render(<App native={native.native} now={() => currentTime} socketFactory={(url) => new FakeSocket(url)} />)
  await waitFor(() => expect(screen.getByText('扫描二维码')).toBeInTheDocument())
  fireEvent.click(screen.getByText('扫描二维码'))
  await waitFor(() => expect(FakeSocket.instances).toHaveLength(1))
  expect(native.secure.has('scanned')).toBe(false)
  expect(screen.getByText('正在连接 PC…')).toBeInTheDocument()
  const socket = FakeSocket.instances[0]!
  completeNativeHandshake(socket, 'scanned')
  await waitFor(() => expect(native.secure.has('scanned')).toBe(true))
  await waitFor(() => expect(screen.getByText('已连接')).toBeInTheDocument())
  expect(native.metadata.get('scanned')).toMatchObject({ sessionId: 'scanned', name: '会话 scanned' })
  expect(window.location.hash).toBe('')

  currentTime = Date.parse('2100-01-01T00:00:00Z')
  act(() => native.foreground())
  fireEvent.click(screen.getByLabelText('返回'))
  expect(screen.getByText('需要重新配对')).toBeInTheDocument()
  expect(FakeSocket.instances[0]?.closed).toBe(true)
})


test('通知点击在原生恢复完成后打开对应 Session，卸载移除监听', async () => {
  const native = bindings([
    { metadata: { sessionId: 'ready', name: '通知目标', customName: true, lastConnectedAt: null }, payload: pairing('ready') },
  ])
  let opened: ((value: { sessionId: string }) => void) | undefined
  const remove = vi.fn(async () => undefined)
  const clearNotifications = vi.fn(async () => undefined)
  const experience = {
    addListener: vi.fn(async (_event: 'notificationOpened', callback: (value: { sessionId: string }) => void) => { opened = callback; return { remove } }),
    clearNotifications,
    notify: vi.fn(async () => undefined),
  } as unknown as ExperiencePort
  const { unmount } = render(<App native={native.native} experience={experience} socketFactory={(url) => new FakeSocket(url)} />)
  await waitFor(() => expect(opened).toBeDefined())
  act(() => opened?.({ sessionId: 'missing' }))
  expect(FakeSocket.instances).toHaveLength(1)
  act(() => opened?.({ sessionId: 'ready' }))
  expect(screen.getByTestId('detail-scroll')).toBeInTheDocument()
  expect(clearNotifications).toHaveBeenCalledWith({ sessionId: 'ready' })
  expect(FakeSocket.instances).toHaveLength(1)
  unmount()
  await waitFor(() => expect(remove).toHaveBeenCalledOnce())
})

test('断开后点击通知重新连接，同步审批，重复点击不重复建连', async () => {
  const native = bindings([
    { metadata: { sessionId: 'ready', name: '通知目标', customName: true, lastConnectedAt: null }, payload: pairing('ready') },
  ])
  let opened: ((value: { sessionId: string }) => void) | undefined
  const experience = {
    addListener: vi.fn(async (_event: 'notificationOpened', callback: (value: { sessionId: string }) => void) => { opened = callback; return { remove: vi.fn() } }),
    clearNotifications: vi.fn(async () => undefined), notify: vi.fn(async () => undefined),
  } as unknown as ExperiencePort
  render(<App native={native.native} experience={experience} socketFactory={(url) => new FakeSocket(url)} />)
  await waitFor(() => expect(opened).toBeDefined())
  completeNativeHandshake(FakeSocket.instances[0]!, 'ready')
  act(() => FakeSocket.instances[0]!.onclose?.())
  act(() => opened?.({ sessionId: 'ready' }))
  expect(FakeSocket.instances).toHaveLength(2)
  act(() => opened?.({ sessionId: 'ready' }))
  expect(FakeSocket.instances).toHaveLength(2)
  completeNativeHandshake(FakeSocket.instances[1]!, 'ready')
  act(() => FakeSocket.instances[1]!.onmessage?.({ data: JSON.stringify({
    version: 4, type: 'event', sessionId: 'ready', commandId: '', requestId: 'req-pc', seq: 1,
    payload: { event: { seq: 1, kind: 'action_required', sessionId: 'ready', requestId: 'req-pc', source: '', text: '', sessionStatus: '', turnStatus: 'waiting', error: null,
      pendingAction: { actionId: 'approval', requestId: 'req-pc', kind: 'tool_approval', toolName: 'Bash', preview: 'fixture command', allowSessionAvailable: true } } },
  }) }))
  expect(screen.getByText('已连接')).toBeInTheDocument()
  expect(screen.getByText('fixture command')).toBeInTheDocument()
})

test('删除会话同步撤销推送订阅，旧通知点击不打开也不重新连接', async () => {
  const native = bindings([
    { metadata: { sessionId: 'removed', name: '待删除', customName: true, lastConnectedAt: null }, payload: pairing('removed') },
  ])
  let opened: ((value: { sessionId: string }) => void) | undefined
  const syncPushSessions = vi.fn(async () => undefined)
  const clearNotifications = vi.fn(async () => undefined)
  const experience = {
    addListener: vi.fn(async (_event: 'notificationOpened', callback: (value: { sessionId: string }) => void) => { opened = callback; return { remove: vi.fn() } }),
    syncPushSessions, clearNotifications, notify: vi.fn(async () => undefined),
  } as unknown as ExperiencePort
  render(<App native={native.native} experience={experience} socketFactory={(url) => new FakeSocket(url)} />)
  await waitFor(() => expect(opened).toBeDefined())
  fireEvent.click(screen.getByLabelText('更多操作 待删除'))
  fireEvent.click(await screen.findByText('删除'))
  await waitFor(() => expect(syncPushSessions).toHaveBeenLastCalledWith({ sessions: [], viewedSession: '' }))
  expect(clearNotifications).toHaveBeenCalledWith({ sessionId: 'removed' })
  expect(native.secure.has('removed')).toBe(false)
  act(() => opened?.({ sessionId: 'removed' }))
  expect(screen.queryByTestId('detail-scroll')).not.toBeInTheDocument()
  expect(FakeSocket.instances).toHaveLength(1)
})

test('冷启动保留的通知在监听注册时立即交付，仍进入对应详情', async () => {
  const native = bindings([
    { metadata: { sessionId: 'cold-target', name: '冷启动目标', customName: true, lastConnectedAt: null }, payload: pairing('cold-target') },
    { metadata: { sessionId: 'other', name: '其他会话', customName: true, lastConnectedAt: null }, payload: pairing('other') },
  ])
  const clearNotifications = vi.fn(async () => undefined)
  const experience = {
    addListener: vi.fn(async (_event: 'notificationOpened', callback: (value: { sessionId: string }) => void) => {
      // Mirrors CAPPlugin retainUntilConsumed replay when JS first subscribes.
      callback({ sessionId: 'cold-target' })
      return { remove: vi.fn(async () => undefined) }
    }),
    clearNotifications,
    notify: vi.fn(async () => undefined),
  } as unknown as ExperiencePort
  render(<App native={native.native} experience={experience} socketFactory={(url) => new FakeSocket(url)} />)
  await waitFor(() => expect(clearNotifications).toHaveBeenCalledWith({ sessionId: 'cold-target' }))
  expect(screen.getByTestId('detail-scroll')).toBeInTheDocument()
  expect(screen.getByText('冷启动目标')).toBeInTheDocument()
})

test('原生文件缓存启动后恢复目录和消息，过期配对仍可只读查看，删除配对清理文件', async () => {
  const { encodeSessionCache } = await import('./native/sessionCache')
  const { createInitialState } = await import('./session/reducer')
  const initial = bindings([{ metadata: { sessionId: 'cached', name: '保留的会话', customName: true, lastConnectedAt: 123 } }])
  const data = encodeSessionCache('cached', { ...createInitialState(), sessionId: 'cached', projectCwd: '/work/cached', sessionTitle: '标题', messages: [{ kind: 'claude', requestId: 'old-turn', source: 'mobile', text: '重启后仍可看到的回复', status: 'done', error: null }] }, Date.now())
  const cache = {
    readSessionCache: vi.fn(async () => ({ data })),
    writeSessionCache: vi.fn(async () => {}),
    removeSessionCache: vi.fn(async () => {}),
    clearSessionCache: vi.fn(async () => {}),
  }
  render(<App native={initial.native} cache={cache} experience={null} socketFactory={(url) => new FakeSocket(url)} />)
  await screen.findByText('/work/cached')
  expect(FakeSocket.instances).toHaveLength(0)
  fireEvent.click(screen.getByLabelText('进入 保留的会话'))
  await screen.findByText('重启后仍可看到的回复')
  expect(screen.getByText(/本地缓存/)).toBeInTheDocument()
  expect(screen.getByText(/Turn：待同步/)).toBeInTheDocument()
  expect(FakeSocket.instances).toHaveLength(0)
  fireEvent.click(screen.getByLabelText('返回'))
  await screen.findByText('/work/cached')
  fireEvent.click(screen.getByLabelText('更多操作 保留的会话'))
  fireEvent.click(await screen.findByText('删除'))
  await waitFor(() => expect(cache.removeSessionCache).toHaveBeenCalledWith({ sessionId: 'cached' }))
})

test('候选连接失败与取消不会保存配对，取消后的迟到连接不能打开详情', async () => {
  const state = bindings()
  render(<App native={state.native} socketFactory={(url) => new FakeSocket(url)} />)
  await waitFor(() => expect(screen.getByText('扫描二维码')).toBeInTheDocument())
  fireEvent.click(screen.getByText('扫描二维码'))
  await waitFor(() => expect(FakeSocket.instances).toHaveLength(1))
  const first = FakeSocket.instances[0]!
  expect(screen.getByTestId('pairing-target')).toHaveTextContent(new URL(first.url).host)
  const shownTarget = screen.getByTestId('pairing-target').textContent
  act(() => first.onerror?.())
  expect(screen.getByTestId('pairing-target').textContent).toBe(shownTarget)
  expect(state.secure.size).toBe(0)
  expect(state.metadata.size).toBe(0)
  expect(screen.getByTestId('pairing-error')).toHaveTextContent('连接失败')
  fireEvent.click(screen.getByText('扫描二维码'))
  await waitFor(() => expect(FakeSocket.instances).toHaveLength(2))
  const second = FakeSocket.instances[1]!
  const lateOpen = second.onopen
  fireEvent.click(screen.getByRole('button', { name: '取消连接' }))
  act(() => lateOpen?.())
  expect(second.closed).toBe(true)
  expect(state.secure.size).toBe(0)
  expect(state.metadata.size).toBe(0)
  expect(screen.queryByText('已连接')).not.toBeInTheDocument()
})


test('验证后安全保存期间的新增事件会交给正式 Runtime，不另建连接', async () => {
  const state = bindings()
  let release!: () => void
  const barrier = new Promise<void>((resolve) => { release = resolve })
  const save = state.native.logic.saveScanned.bind(state.native.logic)
  const spy = vi.spyOn(state.native.logic, 'saveScanned').mockImplementation(async (...args) => {
    await barrier
    return save(...args)
  })
  render(<App native={state.native} socketFactory={(url) => new FakeSocket(url)} />)
  await waitFor(() => expect(screen.getByText('扫描二维码')).toBeInTheDocument())
  fireEvent.click(screen.getByText('扫描二维码'))
  await waitFor(() => expect(FakeSocket.instances).toHaveLength(1))
  const socket = FakeSocket.instances[0]!
  completeNativeHandshake(socket, 'scanned')
  expect(screen.getByRole('button', { name: '取消连接' })).toBeDisabled()
  act(() => socket.onmessage?.({ data: JSON.stringify({ version: 4, type: 'event', sessionId: 'scanned', commandId: '', requestId: 'req-buffered', seq: 1, payload: { event: { seq: 1, kind: 'turn_started', sessionId: 'scanned', requestId: 'req-buffered', source: 'terminal', text: '保存期间来自电脑的输入', sessionStatus: '', turnStatus: 'running', error: null } } }) }))
  await act(async () => { release(); await barrier })
  await waitFor(() => expect(screen.getByText('保存期间来自电脑的输入')).toBeInTheDocument())
  expect(FakeSocket.instances).toHaveLength(1)
  expect(state.secure.has('scanned')).toBe(true)
  spy.mockRestore()
})


test('编辑 IP 后同一 PC 全部会话使用新地址，其他 PC 保持原连接，重启恢复别名和 IP', async () => {
  const first = '0123456789abcdef0123456789abcdef', other = 'abcdef0123456789abcdef0123456789'
  const state = bindings(['a', 'b', 'c'].map(id => ({ metadata: { sessionId: id, name: id, customName: true, lastConnectedAt: null }, payload: { ...pairing(id), pcId: id === 'c' ? other : first, pcName: id === 'c' ? 'Studio' : 'Mac' } })))
  const mount = () => render(<App native={state.native} cache={null} experience={null} socketFactory={url => new FakeSocket(url)}/>)
  const view = mount()
  await waitFor(() => expect(FakeSocket.instances).toHaveLength(3))
  fireEvent.click(screen.getByRole('button', { name: '新增配对' }))
  fireEvent.click(screen.getAllByRole('img', { name: '编辑' })[0]!)
  fireEvent.change(screen.getByRole('textbox', { name: 'PC 名称' }), { target: { value: '工作电脑' } })
  fireEvent.change(screen.getByRole('textbox', { name: 'PC IP地址' }), { target: { value: '10.0.0.9' } })
  fireEvent.click(screen.getByText('确认'))
  await waitFor(() => expect(FakeSocket.instances).toHaveLength(5))
  expect(FakeSocket.instances.slice(3).map(s => s.url)).toEqual(['ws://10.0.0.9:8765/a', 'ws://10.0.0.9:8765/b'])
  expect(FakeSocket.instances[2]!.closed).toBe(false)
  expect(state.secure.get('a')).toEqual({ ...pairing('a'), pcId: first, pcName: 'Mac' })
  expect(JSON.stringify(pcSaved.value)).not.toContain('fixture')
  expect(screen.getByText('工作电脑')).toBeInTheDocument()
  view.unmount()
  FakeSocket.instances = []
  mount()
  await waitFor(() => expect(FakeSocket.instances.filter(s => !s.closed).map(s => s.url)).toEqual(expect.arrayContaining(['ws://10.0.0.9:8765/a', 'ws://10.0.0.9:8765/b', pairing('c').wsUrl])))
  expect(screen.getByText('工作电脑')).toBeInTheDocument()
})

test('iOS 扫码失败保持同一个首页，只反馈一次', async () => {
  vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('ios')
  vi.spyOn(pcGrants, 'list').mockResolvedValue([])
  vi.spyOn(pcGrants, 'get').mockResolvedValue(null)
  const toast = vi.spyOn(Toast, 'show')
  const { native } = bindings()
  native.scanner.scan = async () => JSON.stringify({ scope: 'pc', version: 1, pcId: 'scan', wsUrl: 'ws://192.0.2.1/pc', code: 'fixture', expiresAt: '2099-01-01T00:00:00Z' })
  let fail!: () => void
  vi.spyOn(PCRemoteConnection, 'connect').mockImplementation(() => new Promise((_, reject) => { fail = () => reject(new Error('offline')) }))
  try {
    render(<App native={native} cache={null} experience={null} />)
    const scan = await screen.findByText('扫描二维码')
    fireEvent.click(scan)
    await screen.findByLabelText('正在配对')
    expect(screen.getByText('扫描二维码')).toBe(scan)
    await act(async () => fail())
    expect(screen.queryByLabelText('正在配对')).toBeNull()
    expect(screen.getByText('扫描二维码')).toBe(scan)
    expect(toast.mock.calls.filter(([value]) => typeof value === 'string')).toEqual([['配对失败，请检查网络、VPN 或验证码']])
  } finally { Toast.clear(); vi.restoreAllMocks() }
})

test.each(['ios', 'android'])('%s 仅有 PC 授权也登记推送', async platform => {
  vi.spyOn(Capacitor, 'getPlatform').mockReturnValue(platform)
  const grant = { pcId: 'example', wsUrl: 'ws://192.0.2.1/pc', deviceId: 'fixture', token: crypto.randomUUID() }
  vi.spyOn(pcGrants, 'list').mockResolvedValue([grant])
  const syncPushSessions = vi.fn(async () => undefined)
  const experience = { syncPushSessions, addListener: async () => ({ remove: vi.fn() }), notify: vi.fn(), clearNotifications: vi.fn() } as unknown as ExperiencePort
  try {
    render(<App native={bindings().native} cache={null} experience={experience} />)
    await waitFor(() => expect(syncPushSessions).toHaveBeenCalledWith({
      sessions: [{ sessionId: 'pc:fixture', pairToken: grant.token, expiresAt: expect.any(String) }], viewedSession: '',
    }))
  } finally { vi.restoreAllMocks() }
})

test.each(['ios', 'android'])('%s 点击 PC 通知后授权刷新不应中断进入待处理会话', async platform => {
  vi.spyOn(Capacitor, 'getPlatform').mockReturnValue(platform)
  const grant = { pcId: 'notice-pc', wsUrl: 'ws://192.0.2.1/pc', deviceId: 'notice-device', token: 'fixture' }
  vi.spyOn(pcGrants, 'list').mockResolvedValue([grant])
  vi.spyOn(pcGrants, 'save').mockResolvedValue(undefined)
  let opened: ((value: { sessionId: string }) => void) | undefined
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const request = vi.fn(async ({ type }: { type: string }) => {
    if (type === 'catalog') return { directories: [{ path: '/project', sessions: [{ sessionId: 'target', title: '待处理会话', lastModified: 1, status: 'needCheck' }] }] }
    if (type === 'subscribe') { await gate; return { sessionId: 'target', seq: 0, sessionStatus: 'ready', turn: { status: 'idle', pendingAction: null }, queueDepth: 0, queuedRequests: [] } }
    if (type === 'history') return { messages: [], before: '' }
  })
  const close = vi.fn()
  const connect = vi.spyOn(PCRemoteConnection, 'connect').mockResolvedValue({ grant, connection: { request, close, onDisconnect: vi.fn() } as unknown as PCRemoteConnection })
  const experience = { syncPushSessions: vi.fn(async () => undefined), addListener: async (_event: string, callback: typeof opened) => { opened = callback; return { remove: vi.fn() } }, notify: vi.fn(async () => undefined), clearNotifications: vi.fn(async () => undefined) } as unknown as ExperiencePort
  try {
    render(<App native={bindings().native} cache={null} experience={experience} />)
    await waitFor(() => expect(opened).toBeDefined())
    act(() => opened?.({ sessionId: 'pc:notice-device' }))
    await waitFor(() => expect(request.mock.calls.some(([value]) => value.type === 'subscribe')).toBe(true))
    await act(async () => release())
    await waitFor(() => expect(screen.getByTestId('detail-scroll')).toBeInTheDocument())
    expect(connect).toHaveBeenCalledTimes(1)
    expect(close).not.toHaveBeenCalled()
  } finally { release?.(); vi.restoreAllMocks() }
})
