import { Capacitor } from '@capacitor/core'
import { describeNetworkError, isNetworkOffline, networkLimit, remaining } from './networkBudget'
import { nativeExperience } from '../native/experience'
import { recordConnection, registerPCConnection, type ConnectionDetails } from '../debug/log'
import type { Attachment, PermissionMode } from './types'
import type { ActionResolution } from './client'
const version = 1
export const pcProbeTimeoutMs = networkLimit(3000)
const pcProbeLimit = () => networkLimit(3000)

export interface PCAddress {
  pcId: string
  wsUrl: string
}

export interface PCInvitation extends PCAddress {
  code: string
}

export interface PCGrant extends PCAddress {
  displayName?: string
  pcOS?: string
  pcName?: string
  deviceId: string
  token: string
}

export type PCSessionStatus = "complete" | "interrupted" | "processing" | "needCheck"

export interface PCSession {
  sessionId: string
  title: string
  lastModified: number
  status?: PCSessionStatus
}

export interface PCCatalog {
  directories: { path: string; sessions: PCSession[] | null }[] | null
  unresolved: string[] | null
}

interface SessionTarget {
  directory: string
  sessionId: string
}

type PCRequest =
  | { type: 'ping' }
  | { type: 'browse_directory'; directory?: string }
  | { type: 'catalog'; created?: string[] }
  | ({ type: 'history'; before?: string; limit?: number } & SessionTarget)
  | ({ type: 'rename_session'; text: string } & SessionTarget)
  | ({ type: 'model_services' } & SessionTarget)
  | ({ type: 'select_model_service'; serviceId: string } & SessionTarget)
  | ({ type: 'delete_session' | 'suggest_title' } & SessionTarget)
  | { type: 'create'; directory: string }
  | { type: 'create_status'; createRequestId: string }
  | ({ type: 'subscribe' } & SessionTarget)
  | { type: 'unsubscribe'; sessionId: string }
  | ({ type: 'send_text'; text: string } & SessionTarget)
  | ({ type: 'tool_detail_get'; turnRequestId: string; toolUseId: string } & SessionTarget)
  | ({ type: 'send_attachments'; text: string; attachments: Attachment[] } & SessionTarget)
  | ({ type: 'set_permission_mode'; permissionMode: PermissionMode } & SessionTarget)
  | ({ type: 'cancel_turn' | 'cancel_queued' | 'steer_queued'; turnRequestId: string } & SessionTarget)
  | ({ type: 'resolve_action' } & SessionTarget & ActionResolution)

function object(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

export function readPCName(value: unknown): string | undefined {
  return typeof value === 'string' ? value.trim().slice(0, 255) || undefined : undefined
}

export function parsePCInvitation(input: string, now = Date.now()): PCInvitation | null {
  let value: Record<string, unknown> | undefined
  try { value = object(JSON.parse(input)) } catch { return null }
  if (value?.scope !== 'pc') return null
  const { pcId, wsUrl, code, expiresAt } = value
  if (value.version !== version || typeof pcId !== 'string' || !pcId ||
      typeof wsUrl !== 'string' || typeof code !== 'string' || !code ||
      typeof expiresAt !== 'string' || !(Date.parse(expiresAt) > now)) {
    throw new Error('电脑配对码无效或已过期')
  }
  const url = new URL(wsUrl)
  if (!['ws:', 'wss:'].includes(url.protocol) || !url.hostname ||
      url.username || url.password || url.pathname !== '/pc' || url.search || url.hash) {
    throw new Error('电脑配对地址无效')
  }
  return { pcId, wsUrl: url.href, code }
}

const operationNames = {
  ping: '检测连接',
  browse_directory: '浏览电脑目录',
  auth: '验证授权', pair: '扫码配对', catalog: '同步目录', history: '读取历史', create: '新建会话',
  create_status: '查询新建结果', subscribe: '订阅会话', unsubscribe: '取消订阅', rename_session: '重命名会话',
  model_services: '读取模型服务', select_model_service: '切换模型服务',
  suggest_title: '生成会话标题', tool_detail_get: '读取工具详情', delete_session: '删除会话', send_text: '发送文本', send_attachments: '发送附件', set_permission_mode: '设置权限模式',
  cancel_turn: '停止当前任务', cancel_queued: '取消排队', steer_queued: '优先处理排队消息', resolve_action: '处理待办',
} satisfies Record<PCRequest['type'] | 'pair' | 'auth', string>

interface Pending {
  sessionId?: string
  stage: keyof typeof operationNames
  started: number
  resolve: (data: unknown) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

export class PCRemoteConnection {
  private readonly pending = new Map<string, Pending>()
  private onCatalogChanged?: () => void
  private nextRequest = 0
  onModelServicesChanged?: () => void
  modelServices = false
  private directoryBrowsing = false

  get canBrowseDirectories() { return this.directoryBrowsing }
  get connected() { return this.socket.readyState === 1 }
  private readonly socket: WebSocket
  private onEvent?: (sessionId: string, data: unknown) => void

  private readonly target: string
  private readonly connectionId: number

  private constructor(
    socket: WebSocket,
    target: string,
    connectionId: number,
    onEvent?: (sessionId: string, data: unknown) => void,
  ) {
    this.target = target
    this.connectionId = connectionId
    this.socket = socket
    this.onEvent = onEvent
    socket.addEventListener('message', this.receive)
    socket.addEventListener('close', (event) => {
      const close = event as CloseEvent
      const closeCode = typeof close?.code === 'number' ? close.code : undefined
      const wasClean = typeof close?.wasClean === 'boolean' ? close.wasClean : undefined
      this.log('socket_closed', 'socket', '电脑连接已断开', Date.now(), {
        readyState: socket.readyState,
        online: !isNetworkOffline(),
        ...(closeCode !== undefined ? { closeCode } : {}),
        ...(wasClean !== undefined ? { wasClean } : {}),
        reason: closeCode !== undefined ? `WebSocket 已关闭（code=${closeCode}，clean=${Boolean(wasClean)}）` : 'WebSocket 已关闭',
      })
      this.close()
    })
    socket.addEventListener('error', () => {
      this.log('socket_error', 'socket', '电脑连接错误', Date.now(), {
        readyState: socket.readyState,
        online: !isNetworkOffline(),
        reason: `WebSocket 传输层错误（readyState=${socket.readyState}${isNetworkOffline() ? '，系统无网络' : ''}）`,
      })
      this.close()
    })
  }

  debugContext() {
    return { target: this.target, connectionId: this.connectionId }
  }

  private log(code: string, stage: string, message: string, started = Date.now(), extra?: Partial<ConnectionDetails>) {
    recordConnection(message, this.target, Math.max(0, Date.now() - started), {
      code, stage, connectionId: this.connectionId, protocolVersion: version, ...extra,
    })
  }

  static async connect(
    credential: PCInvitation | PCGrant,
    onEvent?: (sessionId: string, data: unknown) => void,
    connectSocket = (url: string) => new WebSocket(url),
    onCatalogChanged?: () => void,
    onAuthenticating?: () => void,
    deadline?: number,
    applicationHeartbeat = false,
  ): Promise<{ connection: PCRemoteConnection; grant: PCGrant }> {
    const wait = deadline === undefined ? pcProbeLimit() : remaining(deadline, 3000)
    const { pcId, wsUrl } = credential
    const connectionId = registerPCConnection(`pc:${pcId}`)
    const started = Date.now()
    recordConnection('正在连接电脑', wsUrl, 0, { code: 'started', stage: 'socket', connectionId, timeoutMs: wait, online: !isNetworkOffline() })
    let socket: WebSocket
    try { socket = connectSocket(wsUrl) } catch (error) {
      recordConnection('无法创建连接', wsUrl, Date.now() - started, {
        code: 'constructor_error', stage: 'socket', connectionId, online: !isNetworkOffline(), reason: describeNetworkError(error),
      })
      throw error
    }
    const connection = new PCRemoteConnection(socket, wsUrl, connectionId, onEvent)
    connection.onCatalogChanged = onCatalogChanged
    try {
      const grant = await new Promise<PCGrant>((resolve, reject) => {
        let opened = false
        const timer = setTimeout(() => {
          connection.log('connect_timeout', opened ? 'auth' : 'connect', '电脑连接超时', started, {
            timeoutMs: wait,
            readyState: socket.readyState,
            online: !isNetworkOffline(),
            reason: opened ? 'WebSocket 已建立，等待电脑验证响应超时' : 'WebSocket 握手超时（目标不可达、未连 VPN 或电脑服务未开启）',
          })
          reject(new Error('电脑连接超时'))
        }, wait)
        const fail = (event?: Event) => {
          clearTimeout(timer)
          const close = event as CloseEvent | undefined
          const closeCode = typeof close?.code === 'number' ? close.code : undefined
          const wasClean = typeof close?.wasClean === 'boolean' ? close.wasClean : undefined
          connection.log('connect_failed', opened ? 'auth' : 'connect', '电脑连接失败', started, {
            timeoutMs: wait,
            readyState: socket.readyState,
            online: !isNetworkOffline(),
            ...(closeCode !== undefined ? { closeCode } : {}),
            ...(wasClean !== undefined ? { wasClean } : {}),
            reason: opened
              ? `验证阶段连接关闭${closeCode !== undefined ? `（code=${closeCode}）` : ''}`
              : `握手阶段连接失败${closeCode !== undefined ? `（code=${closeCode}）` : ''}（目标不可达、端口未开启或被拒绝）`,
          })
          reject(new Error('电脑连接失败'))
        }
        socket.addEventListener('close', fail, { once: true })
        socket.addEventListener('open', () => {
          opened = true
          onAuthenticating?.()
          connection.log('socket_open', 'socket', '已连接电脑，正在验证', started, { readyState: socket.readyState, online: !isNetworkOffline() })
          const auth = async () => {
            const deviceName = nativeExperience ? (await nativeExperience.deviceName?.().then(value => value.name).catch(() => '') || '移动设备') : '浏览器'
            const devicePlatform = Capacitor.getPlatform()
            if ('token' in credential) {
              const reply = object(await connection.send({ type: 'auth', pcId, watchCatalog: onCatalogChanged ? true : undefined, deviceId: credential.deviceId, token: credential.token, deviceName, devicePlatform, ...(applicationHeartbeat ? { applicationHeartbeat: true } : {}) }, 'auth', deadline === undefined ? pcProbeLimit() : remaining(deadline, 3000)))
              connection.modelServices = reply?.modelServices === true
              connection.directoryBrowsing = reply?.directoryBrowsing === true
              const pcName = readPCName(reply?.pcName)
              return { ...credential, ...(pcName ? { pcName } : {}), ...(typeof reply?.pcOS === "string" ? { pcOS: reply.pcOS } : {}) }
            }
            const reply = object(await connection.send({ type: 'pair', pcId, watchCatalog: onCatalogChanged ? true : undefined, code: credential.code, deviceName, devicePlatform, ...(applicationHeartbeat ? { applicationHeartbeat: true } : {}) }, 'pair', deadline === undefined ? pcProbeLimit() : remaining(deadline, 3000)))
            if (typeof reply?.deviceId !== 'string' || !reply.deviceId ||
                typeof reply.token !== 'string' || !reply.token) throw new Error('电脑授权响应无效')
            connection.modelServices = reply.modelServices === true
            connection.directoryBrowsing = reply.directoryBrowsing === true
            const pcName = readPCName(reply.pcName)
            return { pcId, wsUrl, deviceId: reply.deviceId, token: reply.token, ...(typeof reply.pcOS === "string" ? { pcOS: reply.pcOS } : {}), ...(pcName ? { pcName } : {}) }
          }
          void auth().then(resolve, reject).finally(() => {
            clearTimeout(timer)
            socket.removeEventListener('close', fail)
          })
        }, { once: true })
      })
      return { connection, grant }
    } catch (error) {
      connection.close()
      throw error
    }
  }

  setHandlers(onEvent?: (sessionId: string, data: unknown) => void, onCatalogChanged?: () => void): void {
    this.onEvent = onEvent
    this.onCatalogChanged = onCatalogChanged
  }

  request(request: PCRequest, requestId = String(++this.nextRequest), timeoutMs = request.type === 'catalog' ? pcProbeLimit() : request.type === 'suggest_title' ? 50000 : 15000, exactTimeout = false): Promise<unknown> {
    return this.send(request, requestId, exactTimeout ? timeoutMs : networkLimit(timeoutMs))
  }

  async ping(timeoutMs = 3000): Promise<void> {
    try {
      await this.send({ type: 'ping' }, String(++this.nextRequest), timeoutMs)
    } catch (cause) {
      // 旧版 PC 服务尚未实现 ping，返回 unknown_request 同样证明当前 WebSocket 往返存活。
      if (cause instanceof PCRemoteRequestError && cause.code === 'unknown_request') return
      throw cause
    }
  }

  onDisconnect(callback: () => void): void {
    if (this.socket.readyState >= 2) {
      queueMicrotask(callback)
      return
    }
    this.socket.addEventListener('close', callback, { once: true })
  }

  close(): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer)
      this.log('pc_request_closed', pending.stage, operationNames[pending.stage] + '：连接中断', pending.started)
      pending.reject(new Error('电脑连接已断开'))
    }
    this.pending.clear()
    if (this.socket.readyState < 2) this.socket.close()
  }

  private send<T extends { type: keyof typeof operationNames }>(request: T, requestId: string, timeoutMs = pcProbeLimit()): Promise<unknown> {
    const stage = request.type
    const label = operationNames[stage]
    if (!requestId || this.socket.readyState !== 1 || this.pending.has(requestId)) {
      this.log('pc_request_unavailable', stage, label + '：无法发送', Date.now(), {
        readyState: this.socket.readyState, online: !isNetworkOffline(), reason: `连接未就绪（readyState=${this.socket.readyState}）`,
      })
      return Promise.reject(new Error('电脑请求无法发送'))
    }
    const started = Date.now()
    this.log('pc_request_sent', stage, label + '：发起请求', started, { timeoutMs })
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.log('pc_request_timeout', stage, label + '：超时', started, {
          timeoutMs, readyState: this.socket.readyState, online: !isNetworkOffline(), reason: `${label}等待响应超时（可能网络中断或电脑未回复）`,
        })
        this.pending.delete(requestId)
        reject(new Error('电脑请求结果未知'))
      }, timeoutMs)
      this.pending.set(requestId, { sessionId: "sessionId" in request && typeof request.sessionId === "string" ? request.sessionId : undefined, resolve, reject, timer, stage, started })
      try {
        this.socket.send(JSON.stringify({ ...request, version, requestId }))
      } catch {
        this.close()
      }
    })
  }

  private readonly receive = (event: MessageEvent) => {
    if (typeof event.data !== 'string') return
    let reply: Record<string, unknown> | undefined
    try { reply = object(JSON.parse(event.data)) } catch { return }
    if (reply?.version !== version) return
    if (reply.type === 'model_services_changed') {
      this.onModelServicesChanged?.()
      return
    }
    if (reply.type === 'catalog_changed') {
      this.onCatalogChanged?.()
      return
    }
    if (reply.type === 'event' && typeof reply.sessionId === 'string') {
      this.onEvent?.(reply.sessionId, reply.data)
      return
    }
    if (typeof reply.requestId !== 'string') return
    const pending = this.pending.get(reply.requestId)
    if (!pending) return
    if (reply.type === 'title_suggested' && (pending.stage !== 'suggest_title' || pending.sessionId !== reply.sessionId)) return
    clearTimeout(pending.timer)
    this.pending.delete(reply.requestId)
    const failed = typeof reply.error === 'string'
    const titleErrors: Record<string, string> = {
      unknown_request: '请更新并重新启动电脑端 WhaleTerm 后再生成标题',
      history_unavailable: '无法读取会话历史，请刷新列表后重试',
      title_auth_failed: 'Claude 鉴权失败，请检查电脑端账号及企业客户端授权',
      title_busy: '正在生成标题，请稍候',
      title_unavailable: '电脑端 Claude 生成失败，请检查 Claude 是否可用',
    }
    const reason = pending.stage === 'suggest_title' && typeof reply.error === 'string'
      ? titleErrors[reply.error] : undefined
    this.log(failed ? 'pc_request_error' : 'pc_request_ok', pending.stage, operationNames[pending.stage] + (failed ? '：' + (reason ?? '电脑拒绝请求') : '：收到响应'), pending.started, failed
      ? { readyState: this.socket.readyState, online: !isNetworkOffline(), reason: `服务端返回错误（code=${reply.error}）` }
      : undefined)
    if (typeof reply.error === 'string') pending.reject(new PCRemoteRequestError(reply.error, reason))
    else pending.resolve(reply.data)
  }
}

export class PCRemoteRequestError extends Error {
  readonly code: string

  constructor(code: string, message = '电脑拒绝了请求') {
    super(message)
    this.code = code
  }
}
