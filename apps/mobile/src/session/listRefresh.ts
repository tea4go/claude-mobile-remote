import { networkLimit, isMobilePlatform } from '../protocol/networkBudget'
import type { AppStore } from './appStore'

const pendingStates = new Set(['connecting', 'authenticating', 'subscribing'])

export function listRefreshSummary(store: AppStore, sessionIds: string[]): { connected: number; disconnected: number; pending: number } {
  const state = store.getState()
  let connected = 0, disconnected = 0, pending = 0
  for (const id of sessionIds) {
    const connection = state.sessions[id]?.connection
    if (connection === 'connected') connected += 1
    else if (connection && pendingStates.has(connection)) pending += 1
    else disconnected += 1
  }
  return { connected, disconnected, pending }
}

export function listRefreshMessage(result: ReturnType<typeof listRefreshSummary>): string {
  const parts = [`已连接 ${result.connected} 个`]
  if (result.disconnected) parts.push(`未连接 ${result.disconnected} 个`)
  if (result.pending) parts.push(`${isMobilePlatform() ? '超时' : '连接中'} ${result.pending} 个`)
  return `刷新结果：${parts.join('，')}`
}

export function waitForListRefresh(store: AppStore, sessionIds: string[], signal: AbortSignal, timeoutMs = networkLimit(32000)): Promise<void> {
  return new Promise(resolve => {
    let timer: ReturnType<typeof setTimeout> | undefined
    let unsubscribe: () => void = () => {}
    const finish = () => { clearTimeout(timer); unsubscribe(); signal.removeEventListener('abort', finish); resolve() }
    const check = () => { if (listRefreshSummary(store, sessionIds).pending === 0) finish() }
    if (signal.aborted) { resolve(); return }
    unsubscribe = store.subscribe(check)
    signal.addEventListener('abort', finish, { once: true })
    timer = setTimeout(finish, timeoutMs)
    check()
  })
}
