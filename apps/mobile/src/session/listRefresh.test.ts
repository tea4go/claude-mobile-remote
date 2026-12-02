import { describe, expect, test, vi } from 'vitest'
import { createAppStore } from './appStore'
import { connectionStateChanged, connectionFailed } from './reducer'
import { listRefreshMessage, listRefreshSummary, waitForListRefresh } from './listRefresh'

describe('会话列表刷新结果', () => {
  test('等待列表会话完成后按实际状态统计，不混入其他会话', async () => {
    const store = createAppStore()
    store.getState().dispatchSession('a', connectionStateChanged('connecting'))
    store.getState().dispatchSession('b', connectionStateChanged('authenticating'))
    store.getState().dispatchSession('other', connectionStateChanged('connected'))
    let finished = false
    const wait = waitForListRefresh(store, ['a', 'b'], new AbortController().signal).then(() => { finished = true })
    store.getState().dispatchSession('a', connectionStateChanged('connected'))
    await Promise.resolve()
    expect(finished).toBe(false)
    store.getState().dispatchSession('b', connectionFailed({ kind: 'disconnected' }))
    await wait
    expect(listRefreshMessage(listRefreshSummary(store, ['a', 'b']))).toBe('刷新结果：已连接 1 个，未连接 1 个')
  })
  test('超时保留连接中状态，取消等待不改变连接', async () => {
    vi.useFakeTimers()
    try {
      const store = createAppStore()
      store.getState().dispatchSession('a', connectionStateChanged('connecting'))
      const wait = waitForListRefresh(store, ['a'], new AbortController().signal, 100)
      await vi.advanceTimersByTimeAsync(100)
      await wait
      expect(listRefreshMessage(listRefreshSummary(store, ['a', 'b']))).toBe('刷新结果：已连接 0 个，未连接 1 个，连接中 1 个')
      const controller = new AbortController()
      const cancelled = waitForListRefresh(store, ['a'], controller.signal)
      controller.abort()
      await cancelled
      expect(store.getState().sessions.a.connection).toBe('connecting')
    } finally { vi.useRealTimers() }
  })
})
