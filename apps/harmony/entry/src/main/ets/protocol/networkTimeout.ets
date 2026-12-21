export const NETWORK_TIMEOUT_MS: number = 2500
// 前后台唤醒/锁屏恢复总预算（3s）：旧连接轻量 ping 探活最多 600ms，留足 2.4s 给 VPN 唤醒与新连接握手同步。
export const WAKE_TIMEOUT_MS: number = 3000
export const WAKE_PROBE_TIMEOUT_MS: number = 600
// 已连接后的数据读取（会话历史、向上翻页、工具详情）独立超时，不与短建连预算互相挤压。
export const HISTORY_TIMEOUT_MS: number = 8000
// 前台空闲心跳保活周期（与服务端 25s Ping 对齐）。
export const HEARTBEAT_INTERVAL_MS: number = 25000
export const LIST_REFRESH_MS: number = NETWORK_TIMEOUT_MS
export const TIMEOUT_MESSAGE: string = '连接超时，请检查网络、VPN 或电脑服务'
export const OFFLINE_MESSAGE: string = '手机网络未连接，请检查 Wi-Fi 或移动网络'

let networkOnline: boolean = true

export function setNetworkOnline(value: boolean): void {
  networkOnline = value
}

export function isNetworkOffline(): boolean {
  return !networkOnline
}

// A connection attempt shares a deadline across sequential requests.
export function remainingTimeout(deadline: number, maxMs: number = NETWORK_TIMEOUT_MS): number {
  return deadline > 0 ? Math.max(0, Math.min(maxMs, deadline - Date.now())) : maxMs
}

export async function withinNetworkTimeout<T>(operation: Promise<T>, timeoutMs: number = NETWORK_TIMEOUT_MS): Promise<T> {
  let timer: number = -1
  const timeout = new Promise<T>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('网络请求超时')), Math.max(0, timeoutMs))
  })
  try { return await Promise.race([operation, timeout]) }
  finally { clearTimeout(timer) }
}

export function networkToast(message: string): string {
  if (isNetworkOffline()) return OFFLINE_MESSAGE
  return message.includes('超时') ? TIMEOUT_MESSAGE : message
}

// Only display known local descriptions. Remote errors may contain private data.
export function networkReason(message: string): string {
  if (isNetworkOffline()) return OFFLINE_MESSAGE
  if (message.includes('超时')) return TIMEOUT_MESSAGE
  switch (message) {
    case 'timeout':
    case '电脑请求超时':
    case '网络请求超时':
    case '目录验证超时': return TIMEOUT_MESSAGE
    case '电脑未连接':
    case '电脑连接已断开': return '电脑连接已断开，请重试'
    case '电脑请求失败':
    case '电脑连接失败': return '无法连接电脑，请检查 VPN 或电脑服务'
    case 'authorization_failed': return '电脑授权失效，请重新配对'
    case 'session_read_only': return '会话只读'
    case 'session_deleted': return '会话已删除'
    case 'directory_unavailable': return '目录不可用'
    case 'catalog_unavailable':
    case '目录响应无效': return '电脑返回数据异常，请更新电脑端'
    case '配对失败': return '配对失败，请检查网络、VPN 或验证码'
    default: return '请检查网络、VPN 或电脑服务'
  }
}

export function describeNetworkError(message: string): string {
  const suffix = isNetworkOffline() ? '（系统报告当前无网络）' : ''
  if (message === 'authorization_failed') return `电脑拒绝请求（code=authorization_failed）${suffix}`
  if (message === 'session_read_only') return `会话当前为只读（code=session_read_only）${suffix}`
  if (message === 'session_deleted') return `目标会话已删除（code=session_deleted）${suffix}`
  if (message === 'directory_unavailable') return `目录不可用（code=directory_unavailable）${suffix}`
  if (message === 'catalog_unavailable' || message === '目录响应无效') return `电脑返回的目录结构无效${suffix}`
  if (message === '电脑未连接' || message === '电脑连接已断开') return `WebSocket 连接已断开或未就绪${suffix}`
  if (message === '电脑请求失败' || message === '电脑连接失败') return `WebSocket 建连或发送失败（目标不可达、端口未开启或被拦截）${suffix}`
  if (message === '配对失败') return `配对验证码无效或授权字段缺失${suffix}`
  if (message === 'timeout' || message.includes('超时')) return `操作超过时限，未收到电脑响应${suffix}`
  if (/^HTTP [0-9]{3}$/.test(message)) return `HTTP 状态异常（${message}）${suffix}`
  return `网络连接失败（未收到有效响应）${suffix}`
}
