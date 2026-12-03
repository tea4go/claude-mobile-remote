import type { Attachment, PermissionMode } from './types'
import type { ActionResolution } from './client'
const version = 1

export interface PCAddress {
  pcId: string
  wsUrl: string
}

export interface PCInvitation extends PCAddress {
  code: string
}

export interface PCGrant extends PCAddress {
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
  | { type: 'catalog'; created?: string[] }
  | ({ type: 'history'; before?: string; limit?: number } & SessionTarget)
  | { type: 'create'; directory: string }
  | { type: 'create_status'; createRequestId: string }
  | ({ type: 'subscribe' } & SessionTarget)
  | { type: 'unsubscribe'; sessionId: string }
  | ({ type: 'send_text'; text: string } & SessionTarget)
  | ({ type: 'send_attachments'; text: string; attachments: Attachment[] } & SessionTarget)
  | ({ type: 'set_permission_mode'; permissionMode: PermissionMode } & SessionTarget)
  | ({ type: 'cancel_turn'; turnRequestId: string } & SessionTarget)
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

interface Pending {
  resolve: (data: unknown) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

export class PCRemoteConnection {
  private readonly pending = new Map<string, Pending>()
  private nextRequest = 0
  private readonly socket: WebSocket
  private readonly onEvent?: (sessionId: string, data: unknown) => void

  private constructor(
    socket: WebSocket,
    onEvent?: (sessionId: string, data: unknown) => void,
  ) {
    this.socket = socket
    this.onEvent = onEvent
    socket.addEventListener('message', this.receive)
    socket.addEventListener('close', () => this.close())
    socket.addEventListener('error', () => this.close())
  }

  static async connect(
    credential: PCInvitation | PCGrant,
    onEvent?: (sessionId: string, data: unknown) => void,
    connectSocket = (url: string) => new WebSocket(url),
  ): Promise<{ connection: PCRemoteConnection; grant: PCGrant }> {
    const socket = connectSocket(credential.wsUrl)
    const connection = new PCRemoteConnection(socket, onEvent)
    const { pcId, wsUrl } = credential
    try {
      const grant = await new Promise<PCGrant>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('电脑连接超时')), 15000)
        const fail = () => { clearTimeout(timer); reject(new Error('电脑连接失败')) }
        socket.addEventListener('close', fail, { once: true })
        socket.addEventListener('open', () => {
          clearTimeout(timer)
          socket.removeEventListener('close', fail)
          const auth = async () => {
            if ('token' in credential) {
              const reply = object(await connection.send({ type: 'auth', pcId, deviceId: credential.deviceId, token: credential.token }, 'auth'))
              const pcName = readPCName(reply?.pcName)
              return pcName ? { ...credential, pcName } : credential
            }
            const reply = object(await connection.send({ type: 'pair', pcId, code: credential.code }, 'pair'))
            if (typeof reply?.deviceId !== 'string' || !reply.deviceId ||
                typeof reply.token !== 'string' || !reply.token) throw new Error('电脑授权响应无效')
            const pcName = readPCName(reply.pcName)
            return { pcId, wsUrl, deviceId: reply.deviceId, token: reply.token, ...(pcName ? { pcName } : {}) }
          }
          void auth().then(resolve, reject)
        }, { once: true })
      })
      return { connection, grant }
    } catch (error) {
      connection.close()
      throw error
    }
  }

  request(request: PCRequest, requestId = String(++this.nextRequest)): Promise<unknown> {
    return this.send(request, requestId)
  }

  onDisconnect(callback: () => void): void {
    this.socket.addEventListener('close', callback, { once: true })
  }

  close(): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer)
      pending.reject(new Error('电脑连接已断开'))
    }
    this.pending.clear()
    if (this.socket.readyState < 2) this.socket.close()
  }

  private send(request: object, requestId: string): Promise<unknown> {
    if (!requestId || this.socket.readyState !== 1 || this.pending.has(requestId)) {
      return Promise.reject(new Error('电脑请求无法发送'))
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId)
        reject(new Error('电脑请求结果未知'))
      }, 15000)
      this.pending.set(requestId, { resolve, reject, timer })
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
    if (reply.type === 'event' && typeof reply.sessionId === 'string') {
      this.onEvent?.(reply.sessionId, reply.data)
      return
    }
    if (typeof reply.requestId !== 'string') return
    const pending = this.pending.get(reply.requestId)
    if (!pending) return
    clearTimeout(pending.timer)
    this.pending.delete(reply.requestId)
    if (typeof reply.error === 'string') pending.reject(new PCRemoteRequestError(reply.error))
    else pending.resolve(reply.data)
  }
}

export class PCRemoteRequestError extends Error {
  readonly code: string

  constructor(code: string) {
    super('电脑拒绝了请求')
    this.code = code
  }
}
