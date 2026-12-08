import { BusinessError } from '@kit.BasicServicesKit'
import { PCInvitation } from '../protocol/pcInvitation'
import { http, webSocket } from '@kit.NetworkKit'
import { debugLog } from '../debug/log'

interface PCIdentity { version: number; pcId: string }
export interface PCAddress { pcId: string; wsUrl: string }

export async function lookupPC(address: string, secure: boolean = false): Promise<PCAddress> {
  const authority = /\]:\d+$|^[^:]+:\d+$/.test(address) ? address : address + ':8766'
  const url = (secure ? 'https://' : 'http://') + authority + '/pc'
  const client = http.createHttp()
  try {
    const response = await client.request(url, { method: http.RequestMethod.GET, connectTimeout: 3000, readTimeout: 3000, maxRedirects: 0 })
    const value = JSON.parse(typeof response.result === 'string' ? response.result : JSON.stringify(response.result)) as PCIdentity
    if (response.responseCode !== 200 || value?.version !== 1 || typeof value.pcId !== 'string' || !value.pcId) throw new Error('电脑身份无效')
    debugLog.pcProbe(url, '', '已找到电脑服务', true)
    return { pcId: value.pcId, wsUrl: (secure ? 'wss://' : 'ws://') + authority + '/pc' }
  } catch (_) {
    debugLog.pcProbe(url, '', '电脑服务查询失败', false)
    throw new Error('电脑服务查询失败')
  } finally { client.destroy() }
}

interface CodeReply { version: number; requestId: string; data?: PCIdentity; error?: string }
export interface PairingAddress extends PCAddress { digits: number }

export async function findPairingPC(address: string): Promise<PairingAddress> {
  const authority = /\]:\d+$|^[^:]+:\d+$/.test(address) ? address : address + ':8766'
  const wsUrl = 'ws://' + authority + '/pc'
  const socket = webSocket.createWebSocket()
  try {
    const pcId = await new Promise<string>((resolve, reject) => {
      const fail = (): void => { clearTimeout(timer); reject(new Error('无法获取配对码')) }
      const timer = setTimeout(fail, 3000)
      socket.on('error', fail)
      socket.on('close', fail)
      socket.on('open', () => {
        socket.send(JSON.stringify({ version: 1, type: 'request_pair_code', requestId: 'request_pair_code' })).then((ok: boolean) => { if (!ok) fail() }).catch(fail)
      })
      socket.on('message', (_error: BusinessError, raw: string | ArrayBuffer) => {
        try {
          if (typeof raw !== 'string') { fail(); return }
          const reply = JSON.parse(raw) as CodeReply
          if (reply.version !== 1 || reply.requestId !== 'request_pair_code' || reply.error || !reply.data?.pcId) { fail(); return }
          clearTimeout(timer)
          resolve(reply.data.pcId)
        } catch (_) { fail() }
      })
      socket.connect(wsUrl).then((ok: boolean) => { if (!ok) fail() }).catch(fail)
    })
    return { pcId, wsUrl, digits: 6 }
  } catch (_) {
    throw new Error('无法请求电脑上的六位验证码，请检查电脑端服务')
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
  const pc = await lookupPC(address, grant.wsUrl.startsWith('wss:'))
  if (pc.pcId !== grant.pcId || !grant.deviceId || !grant.token) throw new Error('电脑身份或授权不符')
  const request: AuthorizationRequest = { version: 1, type: 'auth', requestId: 'verify-' + Date.now(),
    pcId: pc.pcId, deviceId: grant.deviceId, token: grant.token }
  const socket = webSocket.createWebSocket()
  try {
    await new Promise<void>((resolve, reject) => {
      const fail = (): void => { clearTimeout(timer); reject(new Error('电脑未确认设备授权')) }
      const timer = setTimeout(fail, 3000)
      socket.on('error', fail)
      socket.on('close', fail)
      socket.on('open', () => { socket.send(JSON.stringify(request)).then((sent: boolean) => { if (!sent) fail() }).catch(fail) })
      socket.on('message', (_error: BusinessError, raw: string | ArrayBuffer) => {
        try {
          if (typeof raw !== 'string') { fail(); return }
          const reply = JSON.parse(raw) as AuthorizationReply
          if (reply.version !== 1 || reply.requestId !== request.requestId || reply.error) { fail(); return }
          clearTimeout(timer)
          resolve()
        } catch (_) { fail() }
      })
      socket.connect(pc.wsUrl).then((started: boolean) => { if (!started) fail() }).catch(fail)
    })
    return pc
  } finally { socket.close().catch(() => {}) }
}
