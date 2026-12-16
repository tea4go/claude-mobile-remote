import { NETWORK_TIMEOUT_MS, remainingTimeout } from '../protocol/networkTimeout'
import { deviceInfo, BusinessError } from '@kit.BasicServicesKit'
import { webSocket } from '@kit.NetworkKit'
import { PCInvitation } from '../protocol/pcInvitation'
import { debugLog } from '../debug/log'

interface PairRequest { version: number; type: string; requestId: string; pcId: string; deviceId?: string; token?: string; code?: string; deviceName?: string }
interface PairData { deviceId?: string; token?: string; pcName?: string; pcOS?: string }
interface PairReply { version: number; requestId: string; error?: string; data?: PairData }

export async function pairPC(invitation: PCInvitation, saved?: PCInvitation, deadline: number = Date.now() + NETWORK_TIMEOUT_MS): Promise<PCInvitation> {
  const socket = webSocket.createWebSocket()
  const id = debugLog.beginConnection()
  const started = Date.now()
  const log = (stage: string, code: 'connect' | 'socket_open' | 'authenticated' | 'socket_error' | 'pairing_invalid' | 'socket_event_error' | 'socket_open_error' | 'socket_connect_result', value: number = 0): void => {
    debugLog.connection(id, invitation.wsUrl, stage, Date.now() - started, code, value, '')
  }
  let reuse = !!saved?.deviceId && !!saved?.token
  let sequence = 0
  let pending = ''
  try {
    return await new Promise<PCInvitation>((resolve, reject) => {
      let settled = false
      const fail = (message: string, invalid: boolean = false): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        log('配对', invalid ? 'pairing_invalid' : 'socket_error')
        reject(new Error(message))
      }
      const timer = setTimeout(() => fail('连接电脑超时，请检查网络、地址和 PC 远程服务'), remainingTimeout(deadline))
      const send = (): void => {
        pending = 'pair-' + Date.now() + '-' + (++sequence)
        const request: PairRequest = { version: 1, type: reuse ? 'auth' : 'pair', requestId: pending, pcId: invitation.pcId }
        if (reuse && saved) { request.deviceId = saved.deviceId; request.token = saved.token }
        else { request.code = invitation.code; request.deviceName = deviceInfo.marketName || deviceInfo.productModel || 'HarmonyOS' }
        socket.send(JSON.stringify(request)).then((sent: boolean) => { if (!sent) fail('发送配对请求失败') }).catch(() => fail('发送配对请求失败'))
      }
      socket.on('error', (error: BusinessError) => {
        log('系统连接错误', 'socket_event_error', error?.code ?? 0)
        fail('无法连接电脑，请检查手机 VPN、网络和 PC 远程服务')
      })
      socket.on('close', () => fail('电脑连接已断开，请重试'))
      socket.on('open', (error: BusinessError) => {
        if (error) { log('打开连接失败', 'socket_open_error', error.code ?? 0); fail('无法连接电脑，请检查手机 VPN、网络和 PC 远程服务'); return }
        log('传输建立', 'socket_open'); send()
      })
      socket.on('message', (_error: BusinessError, raw: string | ArrayBuffer) => {
        try {
          if (typeof raw !== 'string') { fail('电脑返回的配对数据无效'); return }
          const reply = JSON.parse(raw) as PairReply
          if (reply.version !== 1 || reply.requestId !== pending) return
          if (reply.error) {
            if (reuse && reply.error === 'authorization_failed') { fail('authorization_failed', true); return }
            fail('配对失败，请刷新电脑二维码后重试', true); return
          }
          const deviceId = reuse ? saved?.deviceId : reply.data?.deviceId
          const token = reuse ? saved?.token : reply.data?.token
          if (!deviceId || !token) { fail('电脑返回的配对数据不完整'); return }
          settled = true
          clearTimeout(timer)
          log('配对认证成功', 'authenticated')
          resolve({ version: 1, scope: 'pc', pcId: invitation.pcId, wsUrl: invitation.wsUrl,
            code: '', expiresAt: '', deviceId, token, pcName: reply.data?.pcName || saved?.pcName,
            pcOS: reply.data?.pcOS || saved?.pcOS })
        } catch (_) { fail('电脑返回的配对数据无效') }
      })
      log('开始配对', 'connect')
      socket.connect(invitation.wsUrl).then((started: boolean) => { if (!started) { log('发起连接失败', 'socket_connect_result', 0); fail('无法连接电脑，请检查手机 VPN、网络和 PC 远程服务') } }).catch((error: BusinessError) => { log('发起连接异常', 'socket_connect_result', error?.code ?? 0); fail('无法连接电脑，请检查手机 VPN、网络和 PC 远程服务') })
    })
  } catch (cause) {
    if (reuse && (cause as Error).message === 'authorization_failed') return await pairPC(invitation, undefined, deadline)
    throw new Error((cause as Error).message)
  } finally { socket.close().catch(() => {}) }
}
