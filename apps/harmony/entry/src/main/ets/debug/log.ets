import type { SessionDiagnostic } from '../protocol/types'
export type LogCode = 'network_lost' | 'network_monitor_failed' | 'target' | 'connect' | 'socket_open' | 'socket_connect_result' | 'socket_open_error' | 'socket_event_error' | 'hello_send_result' | 'hello_send_error' | 'hello_response' | 'hello_response_error' | 'authenticated' | 'subscribed' | 'ready' | 'closed' | 'socket_error' | 'protocol_error' | 'pairing_invalid' | 'connect_timeout' | 'connect_failed' | 'auth_timeout' | 'subscribe_failed' | 'subscribe_timeout' | 'snapshot_timeout' | 'ping' | 'ping_send_result' | 'ping_send_error' | 'pong' | 'heartbeat_timeout' | 'legacy' | 'command' | 'command_accepted' | 'command_rejected' | 'command_unknown' | 'reconnect' | 'background' | 'host' | 'pc_probe_ok' | 'pc_probe_failed' | 'pc_probe_timeout' | 'wake_check_failed' | 'load_error' | 'pair_error' | 'pc_lookup_timeout' | 'pc_lookup_error'
export interface LogEntry {
  time: number
  code: LogCode
  detail: string
  target?: string
  sessionId?: string
  pcName?: string
  stage?: string
  elapsedMs?: number
  timeoutMs?: number
  online?: boolean
  httpStatus?: number
  closeCode?: number
  reason?: string
}
export interface ProbeLogMeta {
  elapsedMs?: number
  timeoutMs?: number
  stage?: string
  online?: boolean
  httpStatus?: number
  reason?: string
  timedOut?: boolean
}
export interface ConnectionLogMeta {
  timeoutMs?: number
  online?: boolean
  closeCode?: number
  reason?: string
}
export class DebugLog {
  private nextConnectionId: number = 0
  enabled: boolean = false
  private entries: Array<LogEntry> = []
  private listeners: Array<() => void> = []
  subscribe(listener: () => void): () => void { this.listeners.push(listener); return () => { this.listeners = this.listeners.filter((item: () => void) => item !== listener) } }
  private emit(): void { this.listeners.forEach((item: () => void) => item()) }
  setEnabled(value: boolean): void { this.enabled = value; this.emit() }
  clear(): void { this.entries = []; this.emit() }
  list(): Array<LogEntry> { return this.entries.slice().reverse() }
  text(): string {
    return this.list().map((item: LogEntry) => {
      const parts: string[] = [new Date(item.time).toISOString(), item.code, item.detail]
      if (item.target) parts.push(`[${item.code.startsWith('pc_probe') || item.code.startsWith('pc_lookup') ? 'HTTP' : 'WS'}]: ${item.target}`)
      if (item.sessionId) parts.push(`[session]: ${item.sessionId}`)
      if (item.stage) parts.push(`[阶段]: ${item.stage}`)
      if (item.elapsedMs !== undefined) parts.push(`[耗时]: ${item.elapsedMs}ms`)
      if (item.timeoutMs !== undefined) parts.push(`[上限]: ${item.timeoutMs}ms`)
      if (item.httpStatus !== undefined) parts.push(`[HTTP状态]: ${item.httpStatus}`)
      if (item.closeCode !== undefined) parts.push(`[关闭码]: ${item.closeCode}`)
      if (item.online !== undefined) parts.push(`[网络]: ${item.online ? '在线' : '离线'}`)
      if (item.reason) parts.push(`[原因]: ${item.reason}`)
      return parts.join(' ')
    }).join('\n')
  }
  record(code: LogCode, value: number = 0, sessionId: string = ''): void {
    const detail = connectionMetric(code, value)
    this.entries.push({ time: Date.now(), code, detail, sessionId }); if (this.entries.length > 200) this.entries.shift(); this.emit()
  }
  beginConnection(): number { return ++this.nextConnectionId }
  connection(id: number, raw: string, stage: string, elapsedMs: number, code: LogCode, value: number, detail: string, sessionId: string = '', meta?: ConnectionLogMeta): void {
    const path = /^(?:wss?):\/\/[^/?#]+(\/ws|\/session\/v1|\/pc)(?:[?#]|$)/.exec(raw)?.[1] ?? ''
    const route = path === '/session/v1' ? '7330 会话入口' : path === '/pc' ? 'PC 级入口' : '会话直连'
    const metric = connectionMetric(code, value)
    const entry: LogEntry = {
      time: Date.now(), code, target: this.safeLogTarget(raw), sessionId, stage, elapsedMs,
      detail: `连接 #${id} ${this.target(raw)}${path} | ${route} | 阶段=${stage} | 耗时=${elapsedMs}ms${metric.length > 0 ? ' | ' + metric : ''}${detail.length > 0 ? ' | ' + detail : ''}`
    }
    if (meta?.timeoutMs !== undefined) entry.timeoutMs = meta.timeoutMs
    if (meta?.online !== undefined) entry.online = meta.online
    if (meta?.closeCode !== undefined) entry.closeCode = meta.closeCode
    if (meta?.reason) entry.reason = meta.reason
    this.entries.push(entry)
    if (this.entries.length > 200) this.entries.shift()
    this.emit()
  }
  pcProbe(url: string, pcName: string, detail: string, ok: boolean, meta?: ProbeLogMeta): void {
    const entry: LogEntry = {
      time: Date.now(),
      code: ok ? 'pc_probe_ok' : meta?.timedOut ? 'pc_probe_timeout' : 'pc_probe_failed',
      target: this.safeLogTarget(url), pcName, detail
    }
    if (meta?.stage) entry.stage = meta.stage
    if (meta?.elapsedMs !== undefined) entry.elapsedMs = meta.elapsedMs
    if (meta?.timeoutMs !== undefined) entry.timeoutMs = meta.timeoutMs
    if (meta?.online !== undefined) entry.online = meta.online
    if (meta?.httpStatus !== undefined) entry.httpStatus = meta.httpStatus
    if (meta?.reason) entry.reason = meta.reason
    this.entries.push(entry)
    if (this.entries.length > 200) this.entries.shift()
    this.emit()
  }
  target(raw: string): string {
    const match = /^(wss?):\/\/([a-zA-Z0-9.\-]+|\[[a-fA-F0-9:]+\])(?::([0-9]+))?(?:\/|$)/.exec(raw)
    return match === null ? '目标地址不可显示' : `${match[1]}://${match[2]}:${match[3] ?? (match[1] === 'wss' ? '443' : '80')}`
  }
  private safeLogTarget(raw: string): string {
    const match = /^(https?|wss?):\/\/(?:[^/?#@]*@)?(\[[a-fA-F0-9:.]+\]|[a-zA-Z0-9.\-]+)(?::([0-9]+))?(\/[^?#]*)?(?:[?#][\s\S]*)?$/.exec(raw)
    if (match === null) return '目标地址不可显示'
    return `${match[1]}://${match[2]}${match[3] ? ':' + match[3] : ''}${match[4] ?? '/'}`
  }
  host(diagnostic: SessionDiagnostic, sessionId: string = ''): void {
    // Only the decoder's closed enum and bounded numeric fields are serialized.
    const detail = `${diagnostic.code} http=${diagnostic.httpStatus ?? 0} attempt=${diagnostic.attempt ?? 0}/${diagnostic.maxAttempts ?? 0} delayMs=${diagnostic.retryDelayMs ?? 0}`
    this.entries.push({ time: Date.now(), code: 'host', detail, sessionId }); if (this.entries.length > 200) this.entries.shift(); this.emit()
  }
}
export const debugLog: DebugLog = new DebugLog()
function connectionMetric(code: LogCode, value: number): string {
  switch (code) {
    case 'socket_connect_result': return value === 1 ? '发起建连=成功' : value === 0 ? '发起建连=失败' : `系统错误码=${value}`
    case 'socket_open_error':
    case 'socket_event_error':
    case 'hello_send_error':
    case 'hello_response_error':
    case 'ping_send_error': return value !== 0 ? `系统错误码=${value}` : ''
    case 'hello_send_result':
    case 'ping_send_result': return `发送回调=${value === 1 ? '成功' : '失败'}`
    case 'hello_response': return `帧类型=${value === 1 ? '文本' : '二进制'}`
    case 'ping':
    case 'heartbeat_timeout':
    case 'connect_timeout':
    case 'auth_timeout':
    case 'subscribe_timeout':
    case 'snapshot_timeout': return `等待上限=${value}ms`
    case 'pong': return `往返耗时=${value}ms`
    case 'closed': return value === 0 ? '' : `关闭码=${value}`
    case 'legacy': return `协议版本=${value}`
    default: return ''
  }
}
export function logDescription(code: LogCode): string {
  switch (code) {
    case 'pc_probe_ok': return 'PC 探测连接成功'
    case 'pc_probe_failed': return 'PC 探测连接失败'
    case 'pc_probe_timeout': return 'PC 探测连接超时'
    case 'connect': return '开始连接 WebSocket'
    case 'socket_open': return '传输已建立，开始配对认证'
    case 'socket_connect_result': return '建连请求结果'
    case 'socket_open_error': return '打开回调报错'
    case 'socket_event_error': return '系统 WebSocket 报错'
    case 'hello_send_result': return '认证首帧发送结果'
    case 'hello_send_error': return '认证首帧发送异常'
    case 'hello_response': return '等待认证时收到帧'
    case 'hello_response_error': return '等待认证时接收异常'
    case 'authenticated': return '认证成功，等待订阅'
    case 'subscribed': return '订阅成功，等待状态快照'
    case 'ready': return '快照校验通过，连接就绪'
    case 'connect_timeout': return '连接电脑超时，请检查网络、VPN 或电脑服务'
    case 'connect_failed': return '连接电脑失败'
    case 'auth_timeout': return '认证超时'
    case 'subscribe_timeout': return '订阅超时'
    case 'snapshot_timeout': return '快照同步超时'
    case 'wake_check_failed': return '前台连接检查失败'
    case 'load_error': return '同步电脑状态失败'
    case 'pair_error': return '电脑配对失败'
    case 'pc_lookup_timeout': return '查询电脑服务超时'
    case 'pc_lookup_error': return '查询电脑服务失败'
    case 'ping': return '发起应用层心跳'
    case 'ping_send_result': return '心跳发送结果'
    case 'ping_send_error': return '心跳发送异常'
    case 'pong': return '收到心跳响应'
    case 'heartbeat_timeout': return '等待心跳响应超时'
    case 'legacy': return '降级旧协议，无应用层心跳支持'
    case 'command_unknown': return '操作结果未知，请在电脑核对'
    case 'closed': return 'WebSocket 已关闭'
    case 'socket_error': return '连接已中断；未确认操作请在电脑核对'
    case 'protocol_error': return '协议校验失败，连接已关闭'
    case 'pairing_invalid': return '配对认证失效，请重新扫码'
    case 'network_lost': return '系统报告网络丢失，主动断开连接'
    case 'network_monitor_failed': return '系统网络监听不可用，仍通过应用层心跳检测链路'
    case 'command': return '提交会话操作（不记录内容）'
    case 'command_accepted': return '宿主已确认接收操作'
    case 'command_rejected': return '宿主拒绝操作，检查当前会话状态'
    case 'reconnect': return '开始重新连接，不自动重发未确认操作'
    case 'background': return '应用进入后台，释放前台连接'
    case 'host': return '宿主会话诊断'
    case 'target': return '连接目标（不含路径与凭证）'
    default: return code
  }
}
