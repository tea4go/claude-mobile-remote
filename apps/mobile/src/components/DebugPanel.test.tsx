import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import DebugPanel from './DebugPanel'
import ActivityGroup from './ActivityGroup'
import { debugLog, recordAction, recordConnection } from '../debug/log'
afterEach(() => { act(() => { debugLog.setEnabled(false); debugLog.clear() }); vi.restoreAllMocks() })
test('双指只缩放日志内容，工具栏手势不缩放且保留单指滚动', () => {
  debugLog.setEnabled(true)
  render(<DebugPanel />)
  fireEvent.click(screen.getByRole('button', { name: '打开调试日志' }))
  const dialog = screen.getByRole('dialog')
  const entries = dialog.querySelector('.debug-entries') as HTMLElement
  const points = (distance: number) => [{ clientX: 0, clientY: 0 }, { clientX: distance, clientY: 0 }]
  fireEvent.touchStart(entries, { touches: points(100) })
  fireEvent.touchMove(entries, { touches: points(200) })
  expect(entries.style.getPropertyValue('--debug-log-scale')).toBe('2')
  fireEvent.touchEnd(entries, { touches: [] })
  const header = screen.getByText('关闭')
  fireEvent.touchStart(header, { touches: points(100) })
  fireEvent.touchMove(header, { touches: points(200) })
  expect(entries.style.getPropertyValue('--debug-log-scale')).toBe('2')
  fireEvent.touchEnd(header, { touches: [] })
  fireEvent.touchStart(entries, { touches: points(100) })
  fireEvent.touchMove(entries, { touches: points(500) })
  expect(entries.style.getPropertyValue('--debug-log-scale')).toBe('2.5')
  fireEvent.touchEnd(entries, { touches: [] })
  const singleTouch = new Event('touchmove', { bubbles: true, cancelable: true })
  Object.assign(singleTouch, { touches: [points(100)[0]] })
  fireEvent(entries, singleTouch)
  expect(singleTouch.defaultPrevented).toBe(false)
})
test('floating panel displays actions, copies sanitized export, clears and closes', async () => {
  debugLog.setEnabled(true)
  recordAction('scan')
  const writeText = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  render(<DebugPanel />)
  fireEvent.click(screen.getByRole('button', { name: '打开调试日志' }))
  expect(screen.getByRole('dialog')).toBeInTheDocument()
  expect(screen.queryByText('打开扫码')).not.toBeInTheDocument()
  fireEvent.change(screen.getByLabelText('日志级别'), { target: { value: 'debug' } })
  expect(screen.getByText('打开扫码')).toBeInTheDocument()
  fireEvent.click(screen.getByText('复制日志'))
  expect(await screen.findByText('日志已复制')).toBeInTheDocument()
  expect(writeText).toHaveBeenCalledWith(debugLog.exportText())
  fireEvent.click(screen.getByText('清空日志'))
  expect(screen.getByText('当前级别暂无日志，可调整筛选。')).toBeInTheDocument()
  fireEvent.click(screen.getByText('关闭'))
  expect(screen.queryByRole('dialog')).toBeNull()
  act(() => debugLog.setEnabled(false))
  expect(screen.queryByRole('button', { name: '打开调试日志' })).toBeNull()
})

test('new records appear first while panel is open without mutating store order', () => {
  debugLog.setEnabled(true)
  render(<DebugPanel />)
  fireEvent.click(screen.getByRole('button', { name: '打开调试日志' }))
  fireEvent.change(screen.getByLabelText('日志级别'), { target: { value: 'debug' } })
  act(() => recordAction('scan'))
  act(() => recordAction('saved'))
  const articles = screen.getByRole('dialog').querySelectorAll('article')
  expect(articles[0]).toHaveTextContent('配对保存成功')
  expect(articles[1]).toHaveTextContent('打开扫码')
  expect(debugLog.getSnapshot().entries.at(-1)?.text).toBe('配对保存成功')
})

test('筛选数量与完整缓存数量分别显示，复制保留全部日志', async () => {
  debugLog.setEnabled(true)
  recordAction('scan')
  recordConnection('连接失败', 'ws://127.0.0.1:7330', 1, { code: 'socket_error', stage: 'connecting' })
  const writeText = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  render(<DebugPanel />)
  fireEvent.click(screen.getByRole('button', { name: '打开调试日志' }))
  fireEvent.change(screen.getByLabelText('日志级别'), { target: { value: 'error' } })
  expect(screen.getByText('调试日志（显示 1 条，缓存 3/200）')).toBeInTheDocument()
  expect(screen.getByRole('dialog').querySelectorAll('article')).toHaveLength(1)
  expect(screen.getByText('连接失败，原因未知')).toBeInTheDocument()
  expect(screen.queryByText('socket_error')).not.toBeInTheDocument()
  fireEvent.click(screen.getByText('复制日志'))
  await screen.findByText('日志已复制')
  expect(JSON.parse(writeText.mock.calls[0][0]).entries).toHaveLength(3)
  expect(JSON.parse(writeText.mock.calls[0][0]).entries.at(-1).code).toBe('socket_error')
})


test('打开步骤抽屉后只保留全局调试入口', () => {
  debugLog.setEnabled(true)
  render(<><DebugPanel /><ActivityGroup activities={[{ kind: 'thinking', id: 'step', text: '思考' }]} /></>)
  fireEvent.click(screen.getByTestId('activity-group-summary'))
  const buttons = screen.getAllByRole('button', { name: '打开调试日志' })
  expect(buttons).toHaveLength(1)
  fireEvent.click(buttons[0]!)
  expect(screen.getByRole('dialog')).toBeInTheDocument()
  fireEvent.click(screen.getByText('关闭'))
  expect(screen.getByTestId('activity-group')).toHaveAttribute('data-drawer', 'list')
  act(() => debugLog.setEnabled(false))
  expect(screen.queryByRole('button', { name: '打开调试日志' })).toBeNull()
})

test('电脑检测和同地址不同会话心跳显示正确地址及会话标识', async () => {
  const { registerDebugObject, recordPCProbe } = await import('../debug/log')
  const sessions = [
    { sessionId: 'private-session-a', name: '会话甲', pcId: 'pc1', pcName: '办公电脑', wsUrl: 'ws://127.0.0.1:7330', pairToken: 'secret-token', expiresAt: '', lastConnectedAt: null, status: 'connected' as const },
    { sessionId: 'private-session-b', name: '会话乙', pcId: 'pc1', pcName: '办公电脑', wsUrl: 'ws://127.0.0.1:7330', pairToken: 'secret-token', expiresAt: '', lastConnectedAt: null, status: 'connected' as const },
  ]
  debugLog.setEnabled(true)
  registerDebugObject(10001, 'session', sessions[0].sessionId)
  registerDebugObject(10002, 'session', sessions[1].sessionId)
  recordConnection('pong', sessions[0].wsUrl, 1, { code: 'heartbeat_received', stage: 'connected', connectionId: 10001 })
  recordConnection('pong', sessions[1].wsUrl, 1, { code: 'heartbeat_received', stage: 'connected', connectionId: 10002 })
  recordPCProbe('pc:pc1', 'http://127.0.0.1:7330/healthz', { sessionId: '', port: '7330', token: '', ok: true, message: 'PC 探测连接成功' })
  render(<DebugPanel sessions={sessions} />)
  fireEvent.click(screen.getByRole('button', { name: '打开调试日志' }))
  fireEvent.change(screen.getByLabelText('日志级别'), { target: { value: 'info' } })
  const probeRow = screen.getByText('PC 探测连接成功').closest('article')
  expect(probeRow).toHaveTextContent('[PC]: 办公电脑')
  expect(probeRow).toHaveTextContent('[HTTP]: http://127.0.0.1:7330/healthz')
  const heartbeats = screen.getAllByText('会话心跳：连接正常')
  expect(heartbeats[0].closest('article')).toHaveTextContent('[WS]: ws://127.0.0.1:7330')
  expect(heartbeats[0].closest('article')).toHaveTextContent('[session]: private-session-b')
  expect(heartbeats[1].closest('article')).toHaveTextContent('[session]: private-session-a')
  expect(debugLog.exportText()).not.toContain('secret-token')
})

test('日志面板支持右滑关闭且不向底层页面透传触摸事件', () => {
  const onParentTouchEnd = vi.fn()
  document.body.addEventListener('touchend', onParentTouchEnd)
  try {
    debugLog.setEnabled(true)
    render(<DebugPanel />)
    fireEvent.click(screen.getByRole('button', { name: '打开调试日志' }))
    const overlay = document.querySelector('.debug-overlay') as HTMLElement
    expect(overlay).not.toBeNull()
    fireEvent.touchStart(overlay, { touches: [{ clientX: 16, clientY: 200 }] })
    fireEvent.touchMove(overlay, { touches: [{ clientX: 100, clientY: 205 }] })
    fireEvent.touchEnd(overlay, { touches: [], changedTouches: [{ clientX: 110, clientY: 205 }] })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(onParentTouchEnd).not.toHaveBeenCalled()
  } finally {
    document.body.removeEventListener('touchend', onParentTouchEnd)
  }
})
