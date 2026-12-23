import { deviceInfo } from '@kit.BasicServicesKit'
import { webSocket } from '@kit.NetworkKit'
import { BusinessError } from '@kit.BasicServicesKit'
import { PCInvitation } from '../protocol/pcInvitation'
import { PCSocketRequest, PCSocketRequests } from './pcSocket'
import { isNetworkOffline, NETWORK_TIMEOUT_MS, OFFLINE_MESSAGE, remainingTimeout, TIMEOUT_MESSAGE, WAKE_TIMEOUT_MS } from '../protocol/networkTimeout'

interface PCConnectionRequest extends PCSocketRequest {
  pcId?: string
  deviceId?: string
  token?: string
  deviceName?: string
  devicePlatform?: string
  watchCatalog?: boolean
  applicationHeartbeat?: boolean
}

interface PCConnectionPayload {
  pcName?: string
  pcOS?: string
}

interface PCConnectionReply {
  version: number
  requestId: string
  error?: string
  data?: PCConnectionPayload
}

export type PCConnectionStatus = (pcId: string, connected: boolean) => void

export class PCConnection {
  private socket: webSocket.WebSocket | null = null
  private requests: PCSocketRequests = new PCSocketRequests()
  private closed: boolean = false
  private disconnectReported: boolean = false
  onDisconnect: (() => void) | null = null

  private grant: PCInvitation
  constructor(grant: PCInvitation) { this.grant = grant }

  get connected(): boolean { return this.socket !== null && !this.closed }
  get target(): PCInvitation { return this.grant }

  connect(deadline: number = Date.now() + NETWORK_TIMEOUT_MS): Promise<PCInvitation> {
    if (!this.grant.deviceId || !this.grant.token) return Promise.reject(new Error('authorization_failed'))
    const socket = webSocket.createWebSocket()
    this.socket = socket
    this.closed = false
    this.disconnectReported = false
    const timeout = remainingTimeout(deadline, NETWORK_TIMEOUT_MS)
    return new Promise<PCInvitation>((resolve, reject) => {
      let settled = false
      const timer = setTimeout(() => fail(isNetworkOffline() ? OFFLINE_MESSAGE : TIMEOUT_MESSAGE), timeout)
      const fail = (reason: string): void => {
        if (socket !== this.socket || settled) return
        settled = true
        clearTimeout(timer)
        this.close(false)
        reject(new Error(reason))
      }
      socket.on('error', (_error: BusinessError) => fail('电脑连接失败'))
      socket.on('close', (_error: BusinessError, _data: webSocket.CloseResult) => {
        if (socket !== this.socket) return
        const pending = !settled
        if (pending) fail('电脑连接失败')
        else this.disconnected()
      })
      socket.on('message', (_error: BusinessError, raw: string | ArrayBuffer) => {
        if (socket !== this.socket || typeof raw !== 'string') return
        try { this.requests.accept(raw) }
        catch (_) { fail('电脑返回数据异常') }
      })
      socket.on('open', () => {
        if (socket !== this.socket) return
        const request: PCConnectionRequest = {
          version: 1, type: 'auth', requestId: '', pcId: this.grant.pcId,
          deviceId: this.grant.deviceId, token: this.grant.token,
          deviceName: deviceInfo.marketName || deviceInfo.productModel || 'HarmonyOS', devicePlatform: 'harmony', applicationHeartbeat: true
        }
        void this.send(request, deadline).then((raw: string) => {
          if (socket !== this.socket || settled) return
          const data = (JSON.parse(raw) as PCConnectionReply).data
          const updated: PCInvitation = { version: this.grant.version, scope: this.grant.scope, pcId: this.grant.pcId, wsUrl: this.grant.wsUrl, code: this.grant.code, deviceId: this.grant.deviceId, token: this.grant.token, expiresAt: this.grant.expiresAt, pcName: data?.pcName || this.grant.pcName, pcOS: data?.pcOS || this.grant.pcOS }
          this.grant = updated
          settled = true
          clearTimeout(timer)
          resolve(updated)
        }).catch((cause: Error) => fail(cause.message))
      })
      socket.connect(this.grant.wsUrl).then((ok: boolean) => { if (!ok) fail('电脑连接失败') }).catch(() => fail('电脑连接失败'))
    })
  }

  async ping(timeout: number = NETWORK_TIMEOUT_MS): Promise<void> {
    try { await this.send({ version: 1, type: 'ping', requestId: '' }, Date.now() + timeout, timeout) }
    catch (cause) {
      if ((cause as Error).message === 'unknown_request') return
      throw cause as Error
    }
  }

  private send(request: PCConnectionRequest, deadline: number, maxMs: number = NETWORK_TIMEOUT_MS): Promise<string> {
    if (this.closed) return Promise.reject(new Error('电脑未连接'))
    return this.requests.send(this.socket, request, deadline, maxMs)
  }

  close(notify: boolean = false): void {
    const socket = this.socket
    this.socket = null
    this.closed = true
    this.requests.disconnect()
    if (socket) socket.close().catch(() => {})
    if (notify) this.reportDisconnect()
  }

  private disconnected(): void {
    this.socket = null
    this.closed = true
    this.requests.disconnect()
    this.reportDisconnect()
  }

  private reportDisconnect(): void {
    if (this.disconnectReported) return
    this.disconnectReported = true
    this.onDisconnect?.()
  }
}

interface ManagedConnection {
  grant: PCInvitation
  connection: PCConnection | null
  retry: number
  generation: number
  suspended: boolean
  enabled: boolean
  attempt: number
}

export class PCHomeConnectionManager {
  private entries: Map<string, ManagedConnection> = new Map()
  private active: boolean = false
  private heartbeat: number = -1

  private onStatus: PCConnectionStatus
  constructor(onStatus: PCConnectionStatus) { this.onStatus = onStatus }

  sync(computers: PCInvitation[], active: boolean): void {
    this.active = active
    const current = new Set(computers.filter((pc: PCInvitation) => !!pc.deviceId && !!pc.token).map((pc: PCInvitation) => pc.pcId))
    this.entries.forEach((_entry: ManagedConnection, pcId: string) => { if (!current.has(pcId)) this.remove(pcId) })
    for (const grant of computers) {
      if (!grant.deviceId || !grant.token) continue
      const entry = this.entries.get(grant.pcId)
      if (!entry) this.entries.set(grant.pcId, { grant, connection: null, retry: -1, generation: 0, suspended: false, enabled: false, attempt: 0 })
      else if (entry.grant.wsUrl !== grant.wsUrl || entry.grant.deviceId !== grant.deviceId || entry.grant.token !== grant.token) {
        this.stopEntry(entry)
        this.onStatus(entry.grant.pcId, false)
        entry.grant = grant
        entry.suspended = false
        entry.enabled = false
        entry.attempt = 0
      } else entry.grant = grant
    }
    if (!active) {
      this.entries.forEach((entry: ManagedConnection) => { this.stopEntry(entry) })
      this.stopHeartbeat()
      return
    }
    this.startHeartbeat()
    this.entries.forEach((entry: ManagedConnection) => { if (!entry.suspended && entry.enabled) this.ensure(entry, Date.now() + NETWORK_TIMEOUT_MS) })
  }

  probeSucceeded(pcId: string): void {
    const entry = this.entries.get(pcId)
    if (!entry) return
    entry.enabled = true
    entry.attempt = 0
    if (entry.retry >= 0) {
      clearTimeout(entry.retry)
      entry.retry = -1
    }
    if (this.active && !entry.suspended) this.ensure(entry, Date.now() + NETWORK_TIMEOUT_MS)
  }

  probeFailed(pcId: string): void {
    const entry = this.entries.get(pcId)
    if (!entry) return
    entry.enabled = false
    this.stopEntry(entry)
  }

  suspend(pcId: string): void {
    const entry = this.entries.get(pcId)
    if (!entry) return
    entry.suspended = true
    this.stopEntry(entry)
  }

  resume(pcId: string): void {
    const entry = this.entries.get(pcId)
    if (!entry) return
    entry.suspended = false
    if (this.active && entry.enabled) this.ensure(entry, Date.now() + NETWORK_TIMEOUT_MS)
  }

  remove(pcId: string): void {
    const entry = this.entries.get(pcId)
    if (!entry) return
    this.stopEntry(entry)
    this.entries.delete(pcId)
    this.onStatus(pcId, false)
  }

  close(): void {
    this.active = false
    this.stopHeartbeat()
    this.entries.forEach((entry: ManagedConnection) => this.stopEntry(entry))
    this.entries.clear()
  }

  private ensure(entry: ManagedConnection, deadline: number): void {
    if (!this.active || entry.suspended || !entry.enabled || entry.connection || entry.retry >= 0) return
    const generation = ++entry.generation
    const connection = new PCConnection(entry.grant)
    entry.connection = connection
    connection.onDisconnect = () => {
      if (entry.connection !== connection || generation !== entry.generation) return
      entry.connection = null
      this.onStatus(entry.grant.pcId, false)
      this.scheduleReconnect(entry, generation)
    }
    void connection.connect(deadline).then((grant: PCInvitation) => {
      if (entry.connection !== connection || generation !== entry.generation) { connection.close(); return }
      entry.grant = grant
      entry.attempt = 0
      this.onStatus(grant.pcId, true)
    }).catch((cause: Error) => {
      if (entry.connection !== connection || generation !== entry.generation) return
      entry.connection = null
      this.onStatus(entry.grant.pcId, false)
      if (cause.message === 'authorization_failed') { entry.enabled = false; return }
      this.scheduleReconnect(entry, generation)
    })
  }

  private scheduleReconnect(entry: ManagedConnection, generation: number): void {
    if (!this.active || entry.suspended || !entry.enabled || isNetworkOffline() || entry.retry >= 0) return
    const delay = Math.min(30000, 1000 * Math.pow(2, Math.min(entry.attempt, 5)))
    entry.attempt++
    entry.retry = setTimeout(() => {
      entry.retry = -1
      if (generation === entry.generation) this.ensure(entry, Date.now() + WAKE_TIMEOUT_MS)
    }, delay)
  }

  private stopEntry(entry: ManagedConnection): void {
    entry.generation++
    clearTimeout(entry.retry)
    entry.retry = -1
    entry.attempt = 0
    const connection = entry.connection
    entry.connection = null
    connection?.close()
  }

  private startHeartbeat(): void {
    if (this.heartbeat >= 0) return
    this.heartbeat = setInterval(() => {
      if (!this.active || isNetworkOffline()) return
      this.entries.forEach((entry: ManagedConnection) => {
        const connection = entry.connection
        if (!connection || entry.suspended) return
        void connection.ping().catch(() => {
          if (entry.connection !== connection) return
          connection.close(true)
        })
      })
    }, 5000)
  }

  private stopHeartbeat(): void {
    clearInterval(this.heartbeat)
    this.heartbeat = -1
  }
}
