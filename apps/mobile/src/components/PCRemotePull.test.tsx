import { Capacitor } from '@capacitor/core'
import { act, render, waitFor } from '@testing-library/react'
import { Toast } from 'antd-mobile'
import { expect, it, vi } from 'vitest'
import { PCRemoteConnection } from '../protocol/pcRemote'
import { PCRemotePage } from './PCRemotePage'

let pull: () => Promise<void>
vi.mock('antd-mobile', async importOriginal => ({
  ...await importOriginal<typeof import('antd-mobile')>(),
  PullToRefresh: ({ onRefresh, children }: { onRefresh: typeof pull; children: React.ReactNode }) => {
    pull = onRefresh
    return children
  },
}))

it('断线下拉直到重连失败提示出现才结束', async () => {
  vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('ios')
  const toast = vi.spyOn(Toast, 'show')
  const grant = { pcId: 'pull', wsUrl: 'ws://192.0.2.1/pc', deviceId: 'device', token: 'fixture' }
  let rejectConnect!: (cause: Error) => void
  vi.spyOn(PCRemoteConnection, 'connect').mockRejectedValueOnce(new Error('offline'))
    .mockImplementation(() => new Promise((_, reject) => { rejectConnect = reject }))
  try {
    render(<PCRemotePage invitation={grant} native={false} onGrant={vi.fn()} onBack={vi.fn()} />)
    await waitFor(() => expect(toast).toHaveBeenCalledOnce())
    toast.mockClear()
    const events: string[] = []
    toast.mockImplementation(() => { events.push('toast'); return { close: vi.fn() } })
    await act(async () => { void pull().then(() => events.push('finished')) })
    expect(events).toEqual([])
    await act(async () => rejectConnect(new Error('电脑连接超时')))
    expect(toast).toHaveBeenCalledExactlyOnceWith('连接超时，请检查网络、VPN 或电脑服务')
    expect(events).toEqual(['toast', 'finished'])
  } finally { Toast.clear(); vi.restoreAllMocks() }
})

it('在线下拉遇到半开连接断开，等待 0ms 接力重连结果和提示后才结束动画', async () => {
  vi.useFakeTimers()
  vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('ios')
  const toast = vi.spyOn(Toast, 'show')
  const grant = { pcId: 'pull-handoff', wsUrl: 'ws://192.0.2.1/pc', deviceId: 'device', token: 'fixture' }
  let disconnect!: () => void
  let rejectCheck!: (cause: Error) => void
  const firstRequest = vi.fn()
    .mockResolvedValueOnce({ directories: [] })
    .mockImplementationOnce(() => new Promise((_, reject) => { rejectCheck = reject }))
  vi.spyOn(PCRemoteConnection, 'connect')
    .mockResolvedValueOnce({
      grant,
      connection: {
        request: firstRequest,
        close: vi.fn(),
        onDisconnect: (callback: () => void) => { disconnect = callback },
      } as unknown as PCRemoteConnection,
    })
    .mockImplementationOnce(() => new Promise(() => {}))
  try {
    render(<PCRemotePage invitation={grant} native={false} onGrant={vi.fn()} onBack={vi.fn()} />)
    await act(() => vi.advanceTimersByTimeAsync(0))
    const events: string[] = []
    toast.mockImplementation(() => { events.push('toast'); return { close: vi.fn() } })
    await act(async () => { void pull().then(() => events.push('finished')) })
    await act(() => vi.advanceTimersByTimeAsync(200))
    await act(async () => {
      rejectCheck(new Error('电脑连接已断开'))
      disconnect()
    })
    expect(events).toEqual([])
    await act(() => vi.advanceTimersByTimeAsync(1299))
    expect(events).toEqual([])
    await act(() => vi.advanceTimersByTimeAsync(1))
    expect(toast).toHaveBeenCalledExactlyOnceWith('连接超时，请检查网络、VPN 或电脑服务')
    expect(events).toEqual(['toast', 'finished'])
  } finally { Toast.clear(); vi.restoreAllMocks(); vi.useRealTimers() }
})
