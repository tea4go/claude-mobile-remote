import { describeNetworkError, isNetworkOffline, NETWORK_TIMEOUT_MS, OFFLINE_MESSAGE, remainingTimeout, TIMEOUT_MESSAGE, withinNetworkTimeout } from '../protocol/networkTimeout'
import { BusinessError } from '@kit.BasicServicesKit'
import { PCInvitation } from '../protocol/pcInvitation'
import { http, webSocket } from '@kit.NetworkKit'
import { debugLog } from '../debug/log'

interface PCIdentity { version: number; pcId: string }
export interface PCAddress { pcId: string; wsUrl: string }

export function buildPCWsUrl(currentWsUrl: string, address: string): string {
  const trimmed = address.trim()
  if (!trimmed || /[/?#@\s]/.test(trimmed)) throw new Error('请输入有效的电脑 IP')
  const authority = /\]:\d+$|^[^:]+:\d+$/.test(trimmed) ? trimmed : trimmed + ':8766'
  const secure = currentWsUrl.startsWith('wss://')
  return (secure ? 'wss://' : 'ws://') + authority + '/pc'
}

export async function lookupPC(address: string, secure: boolean = false, deadline: number = Date.now() + NETWORK_TIMEOUT_MS, quiet: boolean = false): Promise<PCAddress> {
  const authority = /\]:\d+$|^[^:]+:\d+$/.test(address) ? address : address + ':8766'
  const url = (secure ? 'https://' : 'http://') + authority + '/pc'
  const client = http.createHttp()
  const started = Date.now()
  const limit = remainingTimeout(deadline)
  try {
    const response = await withinNetworkTimeout(client.request(url, { method: http.RequestMethod.GET, connectTimeout: limit, readTimeout: limit, maxRedirects: 0 }), limit)
    if (response.responseCode !== 200) {
      if (!quiet) {
        debugLog.pcProbe(url, '', `电脑服务返回 HTTP ${response.responseCode}`, false, {
          stage: 'http', elapsedMs: Date.now() - started, timeoutMs: limit, online: !isNetworkOffline(), httpStatus: response.responseCode, reason: `HTTP ${response.responseCode}`
        })
      }
      throw new Error('HTTP ' + response.responseCode)
    }
    const value = JSON.parse(typeof response.result === 'string' ? response.result : JSON.stringify(response.result)) as PCIdentity
    if (value?.version !== 1 || typeof value.pcId !== 'string' || !value.pcId) {
      if (!quiet) {
        debugLog.pcProbe(url, '', '电脑身份无效', false, {
          stage: 'http', elapsedMs: Date.now() - started, timeoutMs: limit, online: !isNetworkOffline(), httpStatus: response.responseCode, reason: '响应缺少有效 version/pcId'
        })
      }
      throw new Error('电脑身份无效')
    }
    if (!quiet) debugLog.pcProbe(url, '', '已找到电脑服务', true, { stage: 'http', elapsedMs: Date.now() - started, timeoutMs: limit, online: !isNetworkOffline(), httpStatus: response.responseCode })
    return { pcId: value.pcId, wsUrl: (secure ? 'wss://' : 'ws://') + authority + '/pc' }
  } catch (cause) {
    const reason = (cause as Error).message
    const timedOut = reason === '网络请求超时' || reason.includes('超时')
    if (!quiet && !/^HTTP [0-9]{3}$/.test(reason) && reason !== '电脑身份无效') {
      debugLog.pcProbe(url, '', timedOut ? '查询电脑服务超时' : '电脑服务查询失败', false, {
        stage: 'http', elapsedMs: Date.now() - started, timeoutMs: limit, online: !isNetworkOffline(), timedOut, reason: describeNetworkError(reason)
      })
    }
    if (isNetworkOffline()) throw new Error(OFFLINE_MESSAGE)
    if (timedOut) throw new Error(TIMEOUT_MESSAGE)
    if (/^HTTP [0-9]{3}$/.test(reason) || reason === '电脑身份无效') throw new Error(reason)
    if (cause instanceof SyntaxError) throw new Error('电脑服务响应无效')
    throw new Error('无法连接电脑，请检查网络、VPN 或电脑服务')
  } finally { client.destroy() }
}

interface CodeReply { version: number; requestId: string; data?: PCIdentity; error?: string }
export interface PairingAddress extends PCAddress { digits: number }

export async function findPairingPC(address: string, deadline: number = Date.now() + NETWORK_TIMEOUT_MS): Promise<PairingAddress> {
  const authority = /\]:\d+$|^[^:]+:\d+$/.test(address) ? address : address + ':8766'
  const wsUrl = 'ws://' + authority + '/pc'
  const socket = webSocket.createWebSocket()
  const started = Date.now()
  const limit = remainingTimeout(deadline)
  const id = debugLog.beginConnection()
  try {
    const pcId = await new Promise<string>((resolve, reject) => {
      let settled = false
      const fail = (timedOut: boolean = false, detail: string = 'WebSocket 查询失败'): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        debugLog.connection(id, wsUrl, 'request_pair_code', Date.now() - started, timedOut ? 'pc_lookup_timeout' : 'pc_lookup_error', timedOut ? limit : 0, '', '', {
          timeoutMs: limit, online: !isNetworkOffline(), reason: detail
        })
        reject(new Error(isNetworkOffline() ? OFFLINE_MESSAGE : timedOut ? TIMEOUT_MESSAGE : '无法获取配对码'))
      }
      const timer = setTimeout(() => fail(true, '请求电脑六位验证码超时（目标不可达、未连 VPN 或电脑服务未开启）'), limit)
      socket.on('error', (error: BusinessError) => fail(false, `WebSocket 报错（code=${error?.code ?? 0}）`))
      socket.on('close', () => fail(false, '查询验证码期间连接关闭'))
      socket.on('open', () => {
        socket.send(JSON.stringify({ version: 1, type: 'request_pair_code', requestId: 'request_pair_code' })).then((ok: boolean) => { if (!ok) fail(false, '发送验证码请求失败') }).catch(() => fail(false, '发送验证码请求异常'))
      })
      socket.on('message', (_error: BusinessError, raw: string | ArrayBuffer) => {
        try {
          if (typeof raw !== 'string') { fail(false, '收到非文本响应'); return }
          const reply = JSON.parse(raw) as CodeReply
          if (reply.version !== 1 || reply.requestId !== 'request_pair_code' || reply.error || !reply.data?.pcId) { fail(false, reply.error ? `服务端拒绝（code=${reply.error}）` : '响应缺少 pcId'); return }
          settled = true
          clearTimeout(timer)
          resolve(reply.data.pcId)
        } catch (_) { fail(false, '解析验证码响应失败') }
      })
      socket.connect(wsUrl).then((ok: boolean) => { if (!ok) fail(false, 'socket.connect 返回 false') }).catch(() => fail(false, 'socket.connect 异常'))
    })
    return { pcId, wsUrl, digits: 6 }
  } catch (cause) {
    const message = (cause as Error).message
    if (message === OFFLINE_MESSAGE || message === TIMEOUT_MESSAGE) throw new Error(message)
    throw new Error('无法请求电脑上的六位验证码，请检查网络、VPN 或电脑服务')
  } finally { socket.close().catch(() => {}) }
}

interface AuthorizationRequest {
  version: number
  type: string
  requestId: string
  pcId: string
  deviceId: string
  token: string
}
interface AuthorizationReply { version: number; requestId: string; error?: string }

export async function verifyPCAddress(address: string, grant: PCInvitation): Promise<PCAddress> {
  const deadline = Date.now() + NETWORK_TIMEOUT_MS
  const pc = await lookupPC(address, grant.wsUrl.startsWith('wss:'), deadline)
  if (pc.pcId !== grant.pcId || !grant.deviceId || !grant.token) throw new Error('电脑身份或授权不符')
  const request: AuthorizationRequest = { version: 1, type: 'auth', requestId: 'verify-' + Date.now(),
    pcId: pc.pcId, deviceId: grant.deviceId, token: grant.token }
  const socket = webSocket.createWebSocket()
  try {
    await new Promise<void>((resolve, reject) => {
      const fail = (timedOut: boolean = false): void => { clearTimeout(timer); reject(new Error(isNetworkOffline() ? OFFLINE_MESSAGE : timedOut ? TIMEOUT_MESSAGE : '电脑未确认设备授权')) }
      const timer = setTimeout(() => fail(true), remainingTimeout(deadline))
      socket.on('error', () => fail(false))
      socket.on('close', () => fail(false))
      socket.on('open', () => { socket.send(JSON.stringify(request)).then((sent: boolean) => { if (!sent) fail(false) }).catch(() => fail(false)) })
      socket.on('message', (_error: BusinessError, raw: string | ArrayBuffer) => {
        try {
          if (typeof raw !== 'string') { fail(false); return }
          const reply = JSON.parse(raw) as AuthorizationReply
          if (reply.version !== 1 || reply.requestId !== request.requestId || reply.error) { fail(false); return }
          clearTimeout(timer)
          resolve()
        } catch (_) { fail(false) }
      })
      socket.connect(pc.wsUrl).then((started: boolean) => { if (!started) fail(false) }).catch(() => fail(false))
    })
    return pc
  } finally { socket.close().catch(() => {}) }
}
