import { isNetworkOffline, networkLimit, offlineMessage, timeoutMessage } from '../protocol/networkBudget'
import { Capacitor, CapacitorHttp } from '@capacitor/core'
import { replacePCIP } from '../native/pcProfiles'

export type PCProbeReason = 'ok' | 'cancelled' | 'timeout' | 'http_status' | 'invalid_response' | 'network_error'
export interface PCConnectionResult { sessionId: string; ok: boolean; port: string; token: string; message: string; reason?: PCProbeReason; httpStatus?: number }
export async function testPCConnection(ip: string, signal: AbortSignal): Promise<PCConnectionResult> {
  const limit = networkLimit(3000)
  const url = new URL(replacePCIP('ws://127.0.0.1:7330/healthz', ip))
  url.protocol = 'http:'
  const result = (reason: PCProbeReason, message: string, httpStatus?: number): PCConnectionResult => ({ sessionId: '', ok: reason === 'ok', port: '7330', token: '', message, reason, ...(httpStatus === undefined ? {} : { httpStatus }) })
  if (signal.aborted) return result('cancelled', '测试已取消')
  const fetchController = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  let abort: (() => void) | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => { fetchController.abort(); reject(new Error('timeout')) }, limit)
    abort = () => { fetchController.abort(); reject(new Error('aborted')) }
    signal.addEventListener('abort', abort, { once: true })
  })
  try {
    const request = Capacitor.isNativePlatform()
      ? CapacitorHttp.get({ url: url.href, connectTimeout: limit, readTimeout: limit }).then(response => ({ status: response.status, data: response.data }))
      : fetch(url.href, { signal: fetchController.signal, cache: 'no-store' }).then(async response => ({ status: response.status, data: response.status === 200 ? await response.json().catch(() => null) : null }))
    const response = await Promise.race([request, timeout])
    if (response.status !== 200) return result('http_status', `PC 探测连接失败：HTTP ${response.status}，请检查 PC 服务版本`, response.status)
    let data: unknown = response.data
    if (typeof data === 'string') { try { data = JSON.parse(data) } catch { data = null } }
    if (!data || typeof data !== 'object' || !('service' in data) || data.service !== 'claude-mobile-remote' || !('version' in data) || data.version !== 1) return result('invalid_response', 'PC 探测连接失败：响应不兼容，请检查或更新 PC', response.status)
    return result('ok', 'PC 探测连接成功', response.status)
  } catch (error) {
    if (signal.aborted) return result('cancelled', '测试已取消')
    if (isNetworkOffline()) return result('network_error', offlineMessage)
    return error instanceof Error && error.message === 'timeout'
      ? result('timeout', timeoutMessage)
      : result('network_error', 'PC 探测连接失败：网络请求失败，请检查网络、VPN 或电脑服务')
  } finally {
    clearTimeout(timer)
    if (abort) signal.removeEventListener('abort', abort)
  }
}
