import { Capacitor } from '@capacitor/core'

export const isMobilePlatform = () => ['ios', 'android'].includes(Capacitor.getPlatform())
export const networkTimeoutMs = 2500
// 前后台唤醒/锁屏恢复总预算（3s）：旧连接轻量 ping 探活最多 600ms，留足 2.4s 给 VPN 唤醒与新连接握手同步。
export const wakeTimeoutMs = 3000
export const wakeProbeTimeoutMs = 600
// 已连接后的数据读取（会话历史、向上翻页、工具详情）独立超时，不与短建连预算互相挤压。
export const dataReadTimeoutMs = 8000
// 前台应用层心跳保活周期（与服务端 5s/12s 应用层心跳契约对齐）。
export const heartbeatIntervalMs = 5000
export const networkLimit = (original: number) => isMobilePlatform() ? Math.min(original, networkTimeoutMs) : original
export const networkDeadline = () => isMobilePlatform() ? Date.now() + networkTimeoutMs : undefined
export const wakeDeadline = () => isMobilePlatform() ? Date.now() + wakeTimeoutMs : undefined

export function remaining(deadline: number | undefined, original: number) {
  if (deadline === undefined) return original
  const left = deadline - Date.now()
  if (left <= 0) throw new Error('电脑连接超时')
  return Math.min(left, original)
}

export async function bounded<T>(task: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([task, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('电脑连接超时')), ms)
    })])
  } finally { clearTimeout(timer) }
}

export const timeoutMessage = '连接超时，请检查网络、VPN 或电脑服务'
export const offlineMessage = '手机网络未连接，请检查 Wi-Fi 或移动网络'

export const isNetworkOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false

export const networkToast = (message: string) => {
  if (isNetworkOffline()) return offlineMessage
  return message.includes('超时') ? timeoutMessage : message
}

export function networkReason(cause: unknown) {
  if (isNetworkOffline()) return offlineMessage
  if (cause instanceof Error) {
    if (cause.message.includes('超时') || cause.message === '电脑请求结果未知') return timeoutMessage
    if ('code' in cause && cause.code === 'authorization_failed') return '电脑授权失效，请重新配对'
    if (cause.message === 'Invalid catalog response' || cause.message === '目录响应无效') return '电脑返回数据异常，请更新电脑端'
    if (cause.message === '电脑请求无法发送' || cause.message === '电脑连接已断开') return '电脑连接已断开，请重试'
    if (cause.message === '电脑连接失败') return '无法连接电脑，请检查 VPN 或电脑服务'
  }
  return '请检查网络、VPN 或电脑服务'
}

const knownErrorReasons: Record<string, string> = {
  '电脑连接超时': '建立连接或握手超时，未在时限内收到电脑响应',
  '请求超时': '操作超过时限，未收到电脑响应',
  '电脑请求结果未知': '请求等待超时，未收到电脑回执',
  '电脑连接失败': 'WebSocket 建连失败（目标不可达、端口未开启或被防火墙拦截）',
  '电脑连接已断开': 'WebSocket 连接在等待响应期间断开',
  '电脑请求无法发送': '连接尚未就绪或已关闭，无法发送请求',
  'Invalid catalog response': '电脑返回的目录结构无效',
  '目录响应无效': '电脑返回的目录结构无效',
  'Invalid session snapshot': '电脑返回的会话快照无效',
  '电脑授权响应无效': '电脑返回的配对授权字段无效',
  '无法连接电脑，请检查网络和 PC 级远程服务': 'HTTP 查询电脑服务失败或无响应',
  '无法查询电脑服务': 'WebSocket 查询电脑服务失败或超时',
}

export function describeNetworkError(cause: unknown): string {
  const suffix = isNetworkOffline() ? '（系统报告当前无网络）' : ''
  if (cause instanceof Error) {
    if ('code' in cause && typeof cause.code === 'string' && cause.code) {
      return `电脑拒绝请求（code=${cause.code}）${suffix}`
    }
    const known = knownErrorReasons[cause.message]
    if (known) return known + suffix
    if (cause.message.includes('超时')) return `操作超时，未收到电脑响应${suffix}`
    if (cause.name && cause.name !== 'Error') return `网络异常（${cause.name}）${suffix}`
  }
  return `网络连接失败（未收到有效响应）${suffix}`
}
