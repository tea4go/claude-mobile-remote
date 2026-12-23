import { isNetworkOffline, NETWORK_TIMEOUT_MS, OFFLINE_MESSAGE, remainingTimeout, TIMEOUT_MESSAGE } from '../protocol/networkTimeout'
import { deviceInfo, BusinessError } from '@kit.BasicServicesKit'
import { webSocket } from '@kit.NetworkKit'
import { PCInvitation } from '../protocol/pcInvitation'
import { PCProject } from '../session/pcCatalog'
import { debugLog, LogCode } from '../debug/log'

interface PairRequest { version: number; type: string; requestId: string; pcId?: string; deviceId?: string; token?: string; code?: string; deviceName?: string; devicePlatform?: string; created?: string[] }
interface PairData { deviceId?: string; token?: string; pcName?: string; pcOS?: string; directories?: PCProject[] }
interface PairReply { version: number; requestId: string; error?: string; data?: PairData }
export interface PairPCResult { grant: PCInvitation; directories: PCProject[] }

// 原页配对须同时完成授权认证与首轮目录同步，在同一 1.5s 预算内成功才可进入会话列表。
export async function pairPC(invitation: PCInvitation, saved?: PCInvitation, deadline: number = Date.now() + NETWORK_TIMEOUT_MS): Promise<PairPCResult> {
  const socket = webSocket.createWebSocket()
  const id = debugLog.beginConnection()
  const started = Date.now()
  const limit = remainingTimeout(deadline)
  const log = (stage: string, code: LogCode, value: number = 0, reason: string = '', closeCode?: number): void => {
    debugLog.connection(id, invitation.wsUrl, stage, Date.now() - started, code, value, '', '', {
      timeoutMs: limit, online: !isNetworkOffline(), reason: reason || undefined, closeCode
    })
  }
  const reuse = !!saved?.deviceId && !!saved?.token
  let sequence = 0
  let pending = ''
  let phase: string = 'connect'
  let verifiedGrant: PCInvitation | null = null
  try {
    return await new Promise<PairPCResult>((resolve, reject) => {
      let settled = false
      const fail = (message: string, code: LogCode = 'pair_error', reason: string = message, closeCode?: number): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        log(phase, code, code === 'connect_timeout' ? limit : 0, reason, closeCode)
        reject(new Error(isNetworkOffline() ? OFFLINE_MESSAGE : message))
      }
      const timer = setTimeout(() => fail(
        TIMEOUT_MESSAGE,
        'connect_timeout',
        phase === 'connect' ? 'WebSocket 握手超时（目标不可达、未连 VPN 或电脑服务未开启）'
          : phase === 'catalog' ? '配对已认证，首轮目录同步超时'
          : '连接已建立，等待电脑配对认证响应超时'
      ), limit)
      const sendAuth = (): void => {
        phase = reuse ? 'auth' : 'pair'
        pending = 'pair-' + Date.now() + '-' + (++sequence)
        const request: PairRequest = { version: 1, type: reuse ? 'auth' : 'pair', requestId: pending, pcId: invitation.pcId, deviceName: deviceInfo.marketName || deviceInfo.productModel || 'HarmonyOS', devicePlatform: 'harmony' }
        if (reuse && saved) { request.deviceId = saved.deviceId; request.token = saved.token }
        else { request.code = invitation.code }
        socket.send(JSON.stringify(request)).then((sent: boolean) => {
          if (!sent) fail('无法连接电脑，请检查 VPN 或电脑服务', 'socket_error', '发送配对请求返回 false')
        }).catch(() => fail('无法连接电脑，请检查 VPN 或电脑服务', 'socket_error', '发送配对请求异常'))
      }
      const sendCatalog = (): void => {
        phase = 'catalog'
        pending = 'catalog-' + Date.now() + '-' + (++sequence)
        const request: PairRequest = { version: 1, type: 'catalog', requestId: pending, created: [] }
        socket.send(JSON.stringify(request)).then((sent: boolean) => {
          if (!sent) fail('同步目录失败，请重试', 'socket_error', '发送首轮目录请求返回 false')
        }).catch(() => fail('同步目录失败，请重试', 'socket_error', '发送首轮目录请求异常'))
      }
      socket.on('error', (error: BusinessError) => {
        log(phase, 'socket_event_error', error?.code ?? 0, `系统 WebSocket 报错（code=${error?.code ?? 0}）`)
        fail('无法连接电脑，请检查网络、VPN 或电脑服务', 'connect_failed', `配对阶段 WebSocket 报错（code=${error?.code ?? 0}）`)
      })
      socket.on('close', (_error: BusinessError, data: webSocket.CloseResult) => {
        const closeCode = typeof data?.code === 'number' ? data.code : undefined
        fail('电脑连接已断开，请重试', 'closed', `配对期间连接关闭${closeCode !== undefined ? `（code=${closeCode}）` : ''}`, closeCode)
      })
      socket.on('open', (error: BusinessError) => {
        if (error) {
          log('connect', 'socket_open_error', error.code ?? 0, `打开连接失败（code=${error.code ?? 0}）`)
          fail('无法连接电脑，请检查网络、VPN 或电脑服务', 'connect_failed', `打开连接失败（code=${error.code ?? 0}）`)
          return
        }
        log('connect', 'socket_open')
        sendAuth()
      })
      socket.on('message', (_error: BusinessError, raw: string | ArrayBuffer) => {
        try {
          if (typeof raw !== 'string') { fail('电脑返回的配对数据无效', 'protocol_error', '收到非文本帧'); return }
          const reply = JSON.parse(raw) as PairReply
          if (reply.version !== 1 || reply.requestId !== pending) return
          if (verifiedGrant === null) {
            if (reply.error) {
              if (reuse && reply.error === 'authorization_failed') {
                fail('authorization_failed', 'pairing_invalid', '复用已有设备授权被拒绝，将回退使用新配对码')
                return
              }
              fail('配对失败，请检查网络、VPN 或验证码', 'pairing_invalid', `电脑拒绝配对（code=${reply.error}）`)
              return
            }
            const deviceId = reuse ? saved?.deviceId : reply.data?.deviceId
            const token = reuse ? saved?.token : reply.data?.token
            if (!deviceId || !token) { fail('电脑返回的配对数据不完整', 'protocol_error', '缺少 deviceId 或 token'); return }
            log(phase, 'authenticated')
            verifiedGrant = { version: 1, scope: 'pc', pcId: invitation.pcId, wsUrl: invitation.wsUrl,
              code: '', expiresAt: '', deviceId, token, pcName: reply.data?.pcName || saved?.pcName,
              pcOS: reply.data?.pcOS || saved?.pcOS }
            sendCatalog()
            return
          }
          if (reply.error || !reply.data) {
            fail('无法读取电脑目录，请重试', 'load_error', reply.error ? `首轮目录被拒绝（code=${reply.error}）` : '首轮目录响应为空')
            return
          }
          settled = true
          clearTimeout(timer)
          log('catalog', 'ready')
          resolve({ grant: verifiedGrant, directories: reply.data.directories ?? [] })
        } catch (_) { fail('电脑返回的配对数据无效', 'protocol_error', '解析 JSON 失败') }
      })
      log('connect', 'connect')
      socket.connect(invitation.wsUrl).then((ok: boolean) => {
        if (!ok) {
          log('connect', 'socket_connect_result', 0, 'socket.connect 返回 false')
          fail('无法连接电脑，请检查网络、VPN 或电脑服务', 'connect_failed', 'socket.connect 返回 false')
        }
      }).catch((error: BusinessError) => {
        log('connect', 'socket_connect_result', error?.code ?? 0, `socket.connect 异常（code=${error?.code ?? 0}）`)
        fail('无法连接电脑，请检查网络、VPN 或电脑服务', 'connect_failed', `socket.connect 异常（code=${error?.code ?? 0}）`)
      })
    })
  } catch (cause) {
    if (reuse && (cause as Error).message === 'authorization_failed') return await pairPC(invitation, undefined, deadline)
    throw new Error((cause as Error).message)
  } finally { socket.close().catch(() => {}) }
}
