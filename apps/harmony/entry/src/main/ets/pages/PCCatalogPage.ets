import { widePrimary } from '../components/WideButton'
import { describeNetworkError, HEARTBEAT_INTERVAL_MS, HISTORY_TIMEOUT_MS, isNetworkOffline, LIST_REFRESH_MS, NETWORK_TIMEOUT_MS, networkReason, networkToast, OFFLINE_MESSAGE, remainingTimeout, TIMEOUT_MESSAGE, WAKE_PROBE_TIMEOUT_MS, WAKE_TIMEOUT_MS } from '../protocol/networkTimeout'
import { PCRenameDialog } from '../components/PCRenameDialog'
import { FittedPath } from '../components/FittedPath'
import { maskPairToken } from '../session/projectGroups'
import { deviceInfo } from '@kit.BasicServicesKit'
import { decodePCSnapshot, decodeDiagnostic } from '../protocol/decode'
import { PCRequests } from '../protocol/pcRequests'
import { HomeButton } from '../components/HomeButton'
import { NativeStorage } from '../native/storage'
import { formatPCActivityTime } from '../ui/activityTime'
import { encodeCache, CacheWriteGate } from '../session/cache'
import { mergeHistory, PCHistoryMessage } from '../session/pcHistory'
import { visibleSessionStatus, orderPCProjects, withCreatedSession, newlyRevealedProjects, PCProject, PCSessionSummary } from '../session/pcCatalog'
import { reduceHarmonySessionState, eventReceived, snapshotReceived } from '../session/reducer'
import { SessionSnapshot, DomainEvent } from '../protocol/types'
import { ConnectionStage, createInitialHarmonySessionState, HarmonySessionState, FeedMessage } from '../session/model'
import { SessionPage } from './SessionPage'
import { nativeLifecycle } from '../native/lifecycle'
import { SpeechDraft } from '../native/speech'
import { selectAttachments } from '../native/selection'
import { promptAction } from '@kit.ArkUI'
import { debugLog } from '../debug/log'
import { ComposerDraft, emptyDraft, validateAttachments } from '../session/attachments'
import { Attachment, ActionDecision, CommandKind, PermissionMode, QuestionAnswer, ToolDetail } from '../protocol/types'
import { cloneState, commandStarted, commandAccepted, commandUnknown } from '../session/reducer'
import type { ModelServiceInfo, ModelServiceList } from '../session/modelServices'


import { webSocket } from '@kit.NetworkKit'
import { BusinessError } from '@kit.BasicServicesKit'
import { PCInvitation } from '../protocol/pcInvitation'
import { BASE_FONT_SIZE_KEY, DEFAULT_BASE_FONT_SIZE, fontBase, fontCaption, fontH1, fontH2, iconSize } from '../ui/typography'

type SessionSummary = PCSessionSummary
type Project = PCProject

interface DirectoryEntry { name: string; path: string }
interface DirectoryListing { currentPath: string; parentPath: string; entries: DirectoryEntry[] }
interface SuggestedTitleReply { type: string; sessionId: string; data: string }
interface DirectoryReply { data: DirectoryListing }
interface Payload {
  pcOS?: string
  directoryBrowsing?: boolean
  modelServices?: boolean
  services?: Array<ModelServiceInfo>
  selectedId?: string
  turnRequestId?: string
  directory?: string
  sessionId?: string
  pcName?: string
  deviceId?: string
  token?: string
  unresolved?: string[]
  directories?: Project[]
  messages?: PCHistoryMessage[]
  before?: string
}
interface EventReply { sessionId: string; data: DomainEvent }
interface SnapshotReply { data: SessionSnapshot }
interface Reply { type: string; version: number; requestId: string; error?: string; data?: Payload }
interface Request {
  type: string
  version: number
  requestId: string
  token?: string
  deviceId?: string
  deviceName?: string
  devicePlatform?: string
  applicationHeartbeat?: boolean
  pcId?: string
  code?: string
  sessionId?: string
  directory?: string
  before?: string
  text?: string
  turnRequestId?: string
  createRequestId?: string
  watchCatalog?: boolean
  created?: string[]
  attachments?: Attachment[]
  permissionMode?: PermissionMode
  decision?: ActionDecision
  answers?: QuestionAnswer[]
  actionId?: string
  toolUseId?: string
  limit?: number
  serviceId?: string
}

interface Transcript { baseline: Set<string>; rows: PCHistoryMessage[]; before: string }
const transcripts = new Map<string, Transcript>()
const liveCache = new Map<string, HarmonySessionState>()
const draftCache = new Map<string, ComposerDraft>()
const catalogCache = new Map<string, Project[]>()
const createdSessions = new Map<string, string[]>()

interface SavedCatalog { projects: Project[]; created: string[] }
export function restorePCSummary(id: string, raw: string): void {
  if (catalogCache.has(id)) return
  const saved = JSON.parse(raw) as SavedCatalog
  if (!Array.isArray(saved.projects) || !Array.isArray(saved.created)) return
  catalogCache.set(id, orderPCProjects(saved.projects))
  createdSessions.set(id, saved.created)
}
export function cachedDirectories(id: string): string[] {
  return (catalogCache.get(id) ?? []).slice().sort((a: Project, b: Project) =>
    (b.sessions?.[0]?.lastModified ?? 0) - (a.sessions?.[0]?.lastModified ?? 0)).map(project => project.path)
}
export function forgetPC(id: string, deviceId?: string, storage?: NativeStorage | null): void {
  for (const project of catalogCache.get(id) ?? []) {
    for (const session of project.sessions ?? []) {
      void storage?.removeCache(JSON.stringify([id, deviceId, project.path, session.sessionId])).catch(() => {})
    }
  }
  liveCache.forEach((_item: HarmonySessionState, key: string) => { if ((JSON.parse(key) as string[])[0] === id) liveCache.delete(key) })
  catalogCache.delete(id)
  createdSessions.delete(id)
  transcripts.forEach((_item: Transcript, key: string) => { if ((JSON.parse(key) as string[])[0] === id) transcripts.delete(key) })
  draftCache.forEach((_item: ComposerDraft, key: string) => { if ((JSON.parse(key) as string[])[0] === id) draftCache.delete(key) })
}

// 与 iOS 一致：连接正常时，进行中的会话状态图标持续旋转。
@Component
struct SessionStatusIcon {
  @StorageProp(BASE_FONT_SIZE_KEY) baseFont: number = DEFAULT_BASE_FONT_SIZE
  @Prop @Watch('restart') status: string = ''
  @Prop @Watch('restart') animated: boolean = false
  @Prop @Watch('restart') label: string = ''
  @State private angle: number = 0

  aboutToAppear(): void { this.restart() }

  restart(): void {
    if (!this.animated || (this.status !== 'processing' && this.status !== 'needCheck')) {
      this.angle = 0
      return
    }
    this.angle = 0
    this.getUIContext().animateTo({ duration: 1000, curve: Curve.Linear, iterations: -1 }, () => { this.angle = 360 })
  }

  build() {
    Image(this.status === 'processing' ? $r('app.media.session_processing') : this.status === 'needCheck' ? $r('app.media.session_need_check') :
      this.status === 'interrupted' ? $r('app.media.session_interrupted') : $r('app.media.session_complete')).width(iconSize(this.baseFont, 1.05)).height(iconSize(this.baseFont, 1.05))
      .rotate({ angle: this.angle }).accessibilityText(this.label)
  }
}

@Component
export struct PCCatalogPage {
  @StorageProp(BASE_FONT_SIZE_KEY) baseFont: number = DEFAULT_BASE_FONT_SIZE
  @Prop savedComputers: PCInvitation[] = []
  @Prop debugEnabled: boolean = false
  onDebugOpen: () => void = () => {}
  private useInvitationCode: boolean = false
  storage: NativeStorage | null = null
  onEdit: (id: string) => void = () => {}
  pendingNotice: boolean = false
  invitation: PCInvitation = { version: 1, scope: 'pc', pcId: '', wsUrl: '', code: '', expiresAt: '' }
  saveGrant: (grant: PCInvitation) => Promise<void> = async () => {}
  onExit: () => void = () => {}
  onRequireAccount: (action: () => void) => void = () => {}
  @State private projects: Project[] = []
  @State private onlinePaths: string[] = []
  @State private expanded: string[] = []
  @State private selected: string = ''
  @State private title: string = ''
  @State private catalogSynced: boolean = false
  @State private ready: boolean = false
  @State private pcOS: string = ''
  @State private hiddenDirectories: boolean = false
  @State private loadingEarlier: boolean = false
  @State private suggesting: boolean = false
  private editGeneration: number = 0
  private catalogDirty: boolean = false
  private pickerNeedsValidation: boolean = false
  private refreshPending: boolean = false
  private listOffset: number = 0
  private routes: NavPathStack = new NavPathStack()
  private catalogScroller: Scroller = new Scroller()
  @State private refreshing: boolean = false
  @State private choosingDirectory: boolean = false
  @State private browsing: boolean = false
  @State private browseEnabled: boolean = false
  @State private modelServicesAvailable: boolean = false
  @State private modelRevision: number = 0
  @State private reading: boolean = false
  @State private browseFailed: boolean = false
  @State private listing: DirectoryListing | null = null
  @State private pathInput: string = ''
  private requestedPath: string = ''
  private navigation: number = 0
  @State private pendingCreate: string = ''
  private pendingDirectory: string = ''
  @State private creating: boolean = false
  @State private editing: string = ''
  @State private editedTitle: string = ''
  private renameDialog: CustomDialogController = new CustomDialogController({
    builder: PCRenameDialog({ title: $editedTitle, suggesting: $suggesting, ready: this.ready,
      onSuggest: () => { void this.suggestTitle() },
      onCancel: () => { this.editGeneration++; this.editing = ''; this.renameDialog.close() },
      onSave: () => { this.renameDialog.close(); void this.manage('rename_session', this.editPath, this.editing) } }),
    autoCancel: false, customStyle: true
  })
  @State private detailNotice: string = ''
  @State private readOnlyDetail: boolean = false
  @State private historyNotice: string = ''
  @State private earlierAvailable: boolean = false
  @State private display: HarmonySessionState = createInitialHarmonySessionState()
  @State private draft: ComposerDraft = emptyDraft()
  @State private speechActive: boolean = false
  @State private selecting: boolean = false
  @State private answers: QuestionAnswer[] = []
  private directory: string = ''
  private editPath: string = ''
  private live = createInitialHarmonySessionState()
  private replies = new PCRequests()
  private buffered: DomainEvent[] | null = null
  private socket: webSocket.WebSocket | null = null
  private grant: PCInvitation | null = null
  private connectionId: number = 0
  private sequence: number = 0
  private generation: number = 0
  private catalogTimer: number = -1
  private connectionDeadline: number = 0
  private retry: number = -1
  private silentAttempt: boolean = false
  private checkingSocket: webSocket.WebSocket | null = null
  private checkDeadline: number = 0
  private historyJob: Promise<void> | null = null
  private mounted: boolean = false
  private beganAtEdge: boolean = false
  private speech = new SpeechDraft()
  private unsubscribeLifecycle: (() => void) | null = null

  private toast(message: string): void { promptAction.showToast({ message: networkToast(message) }) }
  private sessionCacheKey(): string { return JSON.stringify([this.invitation.pcId, this.grant?.deviceId ?? this.invitation.deviceId, this.directory, this.selected]) }
  private preview: FeedMessage[] = []
  private cacheGate = new CacheWriteGate()
  private cacheTimer: number = -1

  private rememberDetail(): void {
    const key = this.sessionCacheKey()
    liveCache.delete(key)
    liveCache.set(key, this.live)
    // Keep recent previews in memory. Unsent drafts have an independent lifetime.
    if (liveCache.size > 10) {
      const oldest = Array.from(liveCache.keys())[0]
      liveCache.delete(oldest)
      transcripts.delete(oldest)
    }
  }
  private saveDetail(): void {
    clearTimeout(this.cacheTimer)
    this.cacheTimer = -1
    if (!this.storage || !this.selected || !this.display.messages.length || this.preview === this.display.messages) return
    const key = this.sessionCacheKey()
    const data = encodeCache(key, this.display, Date.now())
    if (this.cacheGate.changed(key, data)) void this.storage.writeCache(key, data).catch(() => this.cacheGate.forget(key))
  }
  private restorePreview(key: string): void {
    void this.storage?.readCache(key).then(state => {
      if (this.selected && this.sessionCacheKey() === key && state && !transcripts.has(key)) {
        this.preview = state.messages
        this.redraw()
      }
    }).catch(() => {})
  }
  private redraw(): void {
    const state = cloneState(this.live, false)
    const cached = transcripts.get(this.sessionCacheKey())
    this.earlierAvailable = !!cached?.before
    state.messages = cached ? mergeHistory(cached.rows, this.live.messages, cached.baseline) : this.live.messages
    if (!cached && this.preview.length) state.messages = this.preview
    this.display = state
    if (this.storage && this.selected && cached && this.cacheTimer < 0) {
      this.cacheTimer = setTimeout(() => this.saveDetail(), 1000)
    }
  }
  private suspend(): void {
    clearTimeout(this.pullTimer)
    clearTimeout(this.retry)
    clearTimeout(this.backoffTimer)
    this.backoffTimer = -1
    this.refreshPending = false
    this.refreshAgain = false
    this.manualRefreshPending = false
    this.refreshing = false
    this.checkingSocket = null
    this.checkDeadline = 0
    if (this.choosingDirectory && this.browsing) this.pickerNeedsValidation = true
    const socket = this.socket
    this.socket = null
    this.connectionDeadline = 0
    this.buffered = null
    this.replies.disconnect()
    if (socket) socket.close().catch(() => {})
  }
  private stop(): void {
    clearTimeout(this.pullTimer)
    this.refreshPending = false
    this.loadingEarlier = false
    clearTimeout(this.retry)
    clearTimeout(this.backoffTimer)
    this.backoffTimer = -1
    const socket = this.socket
    this.socket = null
    this.connectionDeadline = 0
    this.checkingSocket = null
    this.checkDeadline = 0
    this.silentAttempt = false
    this.catalogSynced = false
    this.ready = false
    if (this.choosingDirectory) {
      this.pickerNeedsValidation = true
      this.catalogDirty = true
      if (this.reading) this.browseFailed = true
    } else {
      this.onlinePaths = []
      this.browseEnabled = false
    }
    this.modelServicesAvailable = false
    this.navigation++
    this.reading = false
    this.generation++
    this.historyJob = null
    this.refreshing = false
    this.refreshAgain = false
    this.manualRefreshPending = false
    this.buffered = null
    this.replies.disconnect()
    if (socket) socket.close().catch(() => {})
    if (this.selected) {
      if (this.speechActive) void this.speech.cancel()
      this.readOnlyDetail = false
      this.detailNotice = ''
      this.live.connection = ConnectionStage.DISCONNECTED
      this.live.canSend = false
      this.live.canResolveAction = false
      this.redraw()
    }
  }
  aboutToDisappear(): void {
    if (this.selected) {
      this.rememberDetail()
      draftCache.set(this.sessionCacheKey(), { text: this.draft.text, attachments: this.draft.attachments, sending: false, error: this.draft.error })
    }
    this.saveDetail()
    this.renameDialog.close()
    clearInterval(this.catalogTimer)
    clearInterval(this.heartbeatTimer)
    this.heartbeatTimer = -1
    this.mounted = false
    this.unsubscribeLifecycle?.()
    nativeLifecycle.pcBack = null
    void this.speech.cancel()
    this.stop()
  }
  private heartbeatTimer: number = -1
  private backoffTimer: number = -1
  private reconnectAttempt: number = 0
  private scheduleReconnect(): void {
    if (!this.mounted || !nativeLifecycle.foreground || isNetworkOffline() || this.socket || this.backoffTimer >= 0) return
    const target = this.grant ?? this.invitation
    if (!target.token) return
    const delay = Math.min(30000, 1000 * Math.pow(2, Math.min(this.reconnectAttempt, 5)))
    this.reconnectAttempt++
    this.backoffTimer = setTimeout(() => {
      this.backoffTimer = -1
      if (this.mounted && nativeLifecycle.foreground && !isNetworkOffline() && !this.socket) {
        this.connect(Date.now() + WAKE_TIMEOUT_MS, true)
      }
    }, delay)
  }
  aboutToAppear(): void {
    this.mounted = true
    this.catalogTimer = setInterval(() => {
      if (nativeLifecycle.foreground && this.ready && !this.selected && !this.choosingDirectory && !this.refreshPending) void this.refresh(false)
    }, 10000)
    this.heartbeatTimer = setInterval(() => {
      if (!nativeLifecycle.foreground || !this.ready || !this.socket || this.checkingSocket || isNetworkOffline()) return
      const active = this.socket
      void this.pingSocket(Date.now() + NETWORK_TIMEOUT_MS, NETWORK_TIMEOUT_MS).catch(() => {
        if (!this.mounted || !nativeLifecycle.foreground || this.socket !== active || this.checkingSocket) return
        this.suspend()
        this.connect(Date.now() + WAKE_TIMEOUT_MS, true)
      })
    }, HEARTBEAT_INTERVAL_MS)
    this.pcOS = this.grant?.pcOS ?? this.invitation.pcOS ?? ''
    this.projects = catalogCache.get(this.invitation.pcId) ?? []
    if (this.projects.length) this.expanded = [this.projects[0].path]
    nativeLifecycle.pcBack = () => { if (this.choosingDirectory) { this.leavePicker(); return true }; if (!this.selected) return false; this.back(); return true }
    this.unsubscribeLifecycle = nativeLifecycle.subscribe(() => {
      if (nativeLifecycle.foreground) {
        this.reconnectAttempt = 0
        const deadline = Date.now() + WAKE_TIMEOUT_MS
        if (!this.socket) this.connect(deadline, true)
        else if (this.ready) void this.checkConnection(deadline, true)
        else { this.suspend(); this.connect(deadline, true) }
      } else {
        this.saveDetail()
        this.suspend()
      }
    })
    void this.restoreCatalog()
  }
  private async restoreCatalog(): Promise<void> {
    try {
      const raw = await this.storage?.readCatalog(this.invitation.pcId)
      if (this.mounted && raw && !catalogCache.has(this.invitation.pcId)) {
        restorePCSummary(this.invitation.pcId, raw)
        this.projects = catalogCache.get(this.invitation.pcId) ?? []
        if (this.projects.length) this.expanded = [this.projects[0].path]
      }
    } catch (_) { /* Recover from the next authoritative catalog. */ }
    if (this.mounted && nativeLifecycle.foreground) this.connect(Date.now() + NETWORK_TIMEOUT_MS, true)
  }
  private persist(): void {
    const cache: SavedCatalog = { projects: this.projects, created: createdSessions.get(this.invitation.pcId) ?? [] }
    void this.storage?.writeCatalog(this.invitation.pcId, JSON.stringify(cache)).catch(() => this.toast('保存离线目录失败'))
  }
  private connectionReported: boolean = false
  private reportConnection(reason: string): void {
    if (!this.mounted || !nativeLifecycle.foreground) return
    if (this.connectionReported && !this.manualRefreshPending) return
    const formatted = networkToast(reason)
    if (formatted === TIMEOUT_MESSAGE || formatted === OFFLINE_MESSAGE) this.toast(formatted)
    else if (this.manualRefreshPending) this.toast('刷新失败：' + formatted)
    else this.toast('连接电脑失败：' + formatted)
    this.connectionReported = true
  }
  private async pingSocket(deadline: number, maxMs: number): Promise<void> {
    try {
      await this.send(this.request('ping'), deadline, maxMs)
    } catch (cause) {
      // 兼容旧版未实现 ping 的服务端：收到 unknown_request 说明链路双向可达。
      if ((cause as Error).message === 'unknown_request') return
      throw cause as Error
    }
  }
  private async checkConnection(deadline: number = Date.now() + NETWORK_TIMEOUT_MS, allowHandoff: boolean = false): Promise<void> {
    const socket = this.socket
    if (!socket || !this.ready) { this.connect(deadline, true); return }
    if (this.checkingSocket === socket) return
    this.checkingSocket = socket
    this.checkDeadline = deadline
    const started = Date.now()
    const maxBudget = allowHandoff ? WAKE_TIMEOUT_MS : NETWORK_TIMEOUT_MS
    const limit = remainingTimeout(deadline, maxBudget)
    const probeDeadline = allowHandoff ? Math.min(deadline, started + WAKE_PROBE_TIMEOUT_MS) : deadline
    const probeMaxMs = allowHandoff ? WAKE_PROBE_TIMEOUT_MS : NETWORK_TIMEOUT_MS
    try {
      // 先用轻量 ping 验证 WebSocket 存活，避免慢速磁盘目录扫描误杀健康连接。
      await this.pingSocket(probeDeadline, probeMaxMs)
      if (this.checkingSocket !== socket || this.socket !== socket) return
      await this.refresh(false, false, deadline)
      if (this.checkingSocket !== socket || this.socket !== socket) return
      if (this.selected && !this.choosingDirectory) void this.history(false, false, true)
    } catch (cause) {
      if (this.checkingSocket !== socket) return
      this.catalogSynced = false
      if (allowHandoff && !isNetworkOffline() && this.mounted && nativeLifecycle.foreground && remainingTimeout(deadline, WAKE_TIMEOUT_MS) > 0) {
        this.checkingSocket = null
        this.checkDeadline = 0
        const wasManual = this.manualRefreshPending
        this.socket = null
        this.replies.disconnect()
        socket.close().catch(() => {})
        this.manualRefreshPending = wasManual
        this.connect(deadline, true)
        return
      }
      const msg = (cause as Error).message
      debugLog.connection(this.connectionId, this.invitation.wsUrl, 'catalog', Date.now() - started, 'wake_check_failed', 0, '', this.selected, {
        timeoutMs: limit, online: !isNetworkOffline(), reason: describeNetworkError(msg)
      })
      this.checkingSocket = null
      this.reportConnection(networkReason(msg))
      this.stop()
    } finally {
      if (this.checkingSocket === socket) {
        this.checkingSocket = null
        this.checkDeadline = 0
        clearTimeout(this.pullTimer)
        this.manualRefreshPending = false
        this.refreshing = false
      }
    }
  }
  private connect(deadline: number = Date.now() + NETWORK_TIMEOUT_MS, silent: boolean = false, retried: boolean = false): void {
    if (this.socket || !this.mounted) return
    clearTimeout(this.retry)
    clearTimeout(this.backoffTimer)
    this.backoffTimer = -1
    this.silentAttempt = silent
    const socket = webSocket.createWebSocket()
    this.socket = socket
    this.connectionDeadline = deadline
    const maxBudget = silent ? WAKE_TIMEOUT_MS : NETWORK_TIMEOUT_MS
    const limit = remainingTimeout(deadline, maxBudget)
    if (!silent && this.selected) { this.live.connection = ConnectionStage.CONNECTING; this.redraw() }
    this.connectionId = debugLog.beginConnection()
    const started = Date.now()
    let phase: string = 'connect'
    debugLog.connection(this.connectionId, this.invitation.wsUrl, 'connect', 0, 'connect', 0, '', this.selected, {
      timeoutMs: limit, online: !isNetworkOffline()
    })
    const failed = (reason: string = '无法连接电脑，请检查网络、VPN 或电脑服务', code: 'connect_timeout' | 'connect_failed' | 'socket_error' | 'protocol_error' = 'socket_error', closeCode?: number): void => {
      if (socket !== this.socket) return
      const activeCheck = this.checkingSocket === socket
      if (activeCheck) {
        const remainingDeadline = this.checkDeadline || deadline
        this.checkingSocket = null
        this.checkDeadline = 0
        const wasManual = this.manualRefreshPending
        this.socket = null
        this.replies.disconnect()
        socket.close().catch(() => {})
        if (this.mounted && nativeLifecycle.foreground && remainingTimeout(remainingDeadline, WAKE_TIMEOUT_MS) > 0) {
          this.manualRefreshPending = wasManual
          this.connect(remainingDeadline, true)
          return
        }
        reason = TIMEOUT_MESSAGE
        code = 'connect_timeout'
      }
      if (!retried && phase === 'connect' && code === 'connect_failed' && !isNetworkOffline() && this.mounted && nativeLifecycle.foreground && remainingTimeout(deadline, maxBudget) > 900) {
        const wasManual = this.manualRefreshPending
        this.suspend()
        this.manualRefreshPending = wasManual
        this.backoffTimer = setTimeout(() => {
          this.backoffTimer = -1
          if (this.mounted && nativeLifecycle.foreground && !this.socket) this.connect(deadline, silent, true)
        }, 300)
        return
      }
      debugLog.connection(this.connectionId, this.invitation.wsUrl, phase, Date.now() - started, code, code === 'connect_timeout' ? limit : 0, '', this.selected, {
        timeoutMs: limit, online: !isNetworkOffline(), closeCode, reason: describeNetworkError(reason)
      })
      this.reportConnection(reason)
      this.stop()
      this.scheduleReconnect()
    }
    this.retry = setTimeout(() => failed(isNetworkOffline() ? OFFLINE_MESSAGE : TIMEOUT_MESSAGE, 'connect_timeout'), limit)
    socket.on('error', (error: BusinessError) => {
      debugLog.connection(this.connectionId, this.invitation.wsUrl, phase, Date.now() - started, 'socket_event_error', error?.code ?? 0, '', this.selected, {
        timeoutMs: limit, online: !isNetworkOffline(), reason: `系统 WebSocket 报错（code=${error?.code ?? 0}）`
      })
      failed('无法连接电脑，请检查网络、VPN 或电脑服务', 'connect_failed')
    })
    socket.on('close', (_error: BusinessError, data: webSocket.CloseResult) => {
      const closeCode = typeof data?.code === 'number' ? data.code : undefined
      failed('电脑连接已断开，请重试', 'socket_error', closeCode)
    })
    socket.on('open', () => {
      if (this.socket !== socket) return
      phase = 'auth'
      debugLog.connection(this.connectionId, this.invitation.wsUrl, 'socket_open', Date.now() - started, 'socket_open', 0, '', this.selected, {
        timeoutMs: limit, online: !isNetworkOffline()
      })
      if (!silent && this.selected) { this.live.connection = ConnectionStage.AUTHENTICATING; this.redraw() }
      void this.authenticate(socket, silent).catch((cause: Error) => {
        if (this.socket !== socket) return
        if (cause.message === 'authorization_failed') {
          debugLog.connection(this.connectionId, this.invitation.wsUrl, 'auth', Date.now() - started, 'pairing_invalid', 0, '', this.selected, {
            timeoutMs: limit, online: !isNetworkOffline(), reason: '电脑拒绝设备授权（authorization_failed）'
          })
          this.reportConnection(networkReason(cause.message))
          this.stop()
          if (this.selected) { this.live.connection = ConnectionStage.PAIRING_INVALID; this.redraw() }
        } else {
          failed(networkReason(cause.message), cause.message.includes('超时') ? 'connect_timeout' : 'connect_failed')
        }
      })
    })
    socket.on('message', (_error: BusinessError, raw: string | ArrayBuffer) => {
      if (socket !== this.socket || typeof raw !== 'string') return
      try {
        const reply = JSON.parse(raw) as Reply
        if (reply.version !== 1) return
        if (reply.type === 'catalog_changed') { if (this.selected || this.choosingDirectory) this.catalogDirty = true; else if (!this.checkingSocket) void this.refresh(false); return }
        if (reply.type === 'model_services_changed') { this.modelRevision += 1; return }
        if (reply.type === 'event') {
          const frame = JSON.parse(raw) as EventReply
          if (!this.selected || frame.sessionId !== this.selected || frame.data.sessionId !== this.selected) return
          if (this.buffered !== null) this.buffered.push(frame.data)
          else this.applyEvent(frame.data)
          return
        }
        this.replies.finish(reply.requestId, raw, reply.error)
      } catch (_) { failed('电脑返回数据异常，请更新电脑端', 'protocol_error') }
    })
    socket.connect(this.invitation.wsUrl).then((ok: boolean) => { if (!ok) failed('无法连接电脑，请检查网络、VPN 或电脑服务', 'connect_failed') }).catch(() => failed('无法连接电脑，请检查网络、VPN 或电脑服务', 'connect_failed'))
  }
  private async authenticate(socket: webSocket.WebSocket, silent: boolean = false): Promise<void> {
    let pc = this.grant ?? this.invitation
    const saved = this.savedComputers.find((item: PCInvitation) => item.pcId === pc.pcId)
    const reuse = !pc.token && !this.useInvitationCode && !!saved?.token
    if (reuse && saved) pc = saved
    const req = this.request(pc.token ? 'auth' : 'pair')
    req.watchCatalog = true
    req.pcId = pc.pcId
    req.deviceName = deviceInfo.marketName || deviceInfo.productModel || 'HarmonyOS'
    req.devicePlatform = 'harmony'
    req.applicationHeartbeat = true
    if (pc.token) { req.token = pc.token; req.deviceId = pc.deviceId } else { req.code = pc.code }
    let data: Payload | undefined
    try {
      data = (JSON.parse(await this.send(req)) as Reply).data
    } catch (cause) {
      if (reuse && (cause as Error).message === 'authorization_failed' && socket === this.socket) {
        this.useInvitationCode = true
        const deadline = this.connectionDeadline
        this.suspend()
        this.connect(deadline, silent)
        return
      }
      throw new Error((cause as Error).message)
    }
    if (socket !== this.socket) return
    this.reconnectAttempt = 0
    this.connectionReported = false
    const pcOS = typeof data?.pcOS === 'string' && data.pcOS.length > 0 ? data.pcOS : (pc.pcOS ?? '')
    if (reuse) {
      const updated: PCInvitation = { version: 1, scope: 'pc', pcId: pc.pcId, deviceId: pc.deviceId, token: pc.token, wsUrl: this.invitation.wsUrl, pcName: data?.pcName || pc.pcName, pcOS, code: '', expiresAt: '' }
      await this.saveGrant(updated)
      this.grant = updated
    } else if (!pc.token) {
      if (!data?.deviceId || !data.token) throw new Error('配对失败')
      const grant: PCInvitation = { version: 1, scope: 'pc', pcId: pc.pcId, wsUrl: pc.wsUrl, code: '', expiresAt: '', deviceId: data.deviceId, token: data.token, pcName: data.pcName, pcOS }
      await this.saveGrant(grant)
      this.grant = grant
    }
    if (socket !== this.socket) return
    this.browseEnabled = data?.directoryBrowsing === true
    this.modelServicesAvailable = data?.modelServices === true
    this.pcOS = pcOS
    // The PC resolves history and subscriptions against this socket's catalog.
    // Keep the last confirmed view until the new connection has populated it.
    await this.refresh(false, true, this.connectionDeadline)
    if (socket !== this.socket) return
    if (this.selected && !this.choosingDirectory) {
      const gen = ++this.generation
      this.buffered = []
      let readonly = false
      try {
        const snapshot = decodePCSnapshot((JSON.parse(await this.send(this.target('subscribe'), this.connectionDeadline)) as SnapshotReply).data)
        if (socket !== this.socket || gen !== this.generation || snapshot.sessionId !== this.selected) return
        this.detailNotice = ''
        this.readOnlyDetail = false
        this.live = reduceHarmonySessionState(this.live, snapshotReceived(snapshot))
        const events = this.buffered ?? []
        this.buffered = null
        clearTimeout(this.retry)
        clearTimeout(this.pullTimer)
        this.ready = true
        this.silentAttempt = false
        this.manualRefreshPending = false
        this.refreshing = false
        this.connectionReported = false
        this.connectionDeadline = 0
        this.redraw()
        for (const event of events) { if (gen === this.generation) this.applyEvent(event) }
      } catch (cause) {
        if (socket !== this.socket || gen !== this.generation) return
        this.buffered = null
        if ((cause as Error).message !== 'session_read_only') throw new Error((cause as Error).message)
        readonly = true
        clearTimeout(this.retry)
        clearTimeout(this.pullTimer)
        this.ready = true
        this.silentAttempt = false
        this.manualRefreshPending = false
        this.refreshing = false
        this.connectionReported = false
        this.connectionDeadline = 0
        this.readOnlyDetail = readonly
        this.live.connection = ConnectionStage.DISCONNECTED
        this.live.canSend = false
        this.live.canResolveAction = false
        this.detailNotice = '当前会话为只读，仅可查看历史消息'
        this.redraw()
      }
      void this.history(false, false, true)
      return
    }
    clearTimeout(this.retry)
    clearTimeout(this.pullTimer)
    this.ready = true
    this.silentAttempt = false
    this.manualRefreshPending = false
    this.refreshing = false
    this.connectionReported = false
    if (this.pendingNotice && !this.selected) {
      this.pendingNotice = false
      let count = 0
      let path = ''
      let id = ''
      let title = ''
      for (const project of this.projects) {
        for (const item of project.sessions ?? []) {
          if (item.status !== 'needCheck') continue
          count++
          path = project.path
          id = item.sessionId
          title = item.title
        }
      }
      if (count === 1) { this.connectionDeadline = 0; this.open(path, id, title); return }
    }
    if (this.selected && !this.choosingDirectory) this.loadDetail()
    this.connectionDeadline = 0
  }
  private request(type: string): Request { return { type, version: 1, requestId: '' } }
  private target(type: string): Request {
    const req = this.request(type)
    req.sessionId = this.selected
    req.directory = this.directory
    return req
  }
  private send(req: Request, deadline: number = this.connectionDeadline, maxMs: number = this.silentAttempt ? WAKE_TIMEOUT_MS : NETWORK_TIMEOUT_MS): Promise<string> {
    const socket = this.socket
    if (!socket) return Promise.reject(new Error('电脑未连接'))
    req.requestId = req.type + '-' + Date.now() + '-' + (++this.sequence)
    debugLog.connection(this.connectionId, this.invitation.wsUrl, req.type, 0, 'command', 0, '', req.sessionId ?? '')
    const start = Date.now()
    const connection = this.connectionId
    const timeoutMs = remainingTimeout(deadline, maxMs)
    const pending = this.replies.wait(req.requestId, timeoutMs)
    const failed = (): void => this.replies.finish(req.requestId, '', '电脑请求失败')
    try { socket.send(JSON.stringify(req)).then((sent: boolean) => { if (!sent) failed() }).catch(failed) }
    catch (_) { failed() }
    return pending.then((reply: string) => {
      debugLog.connection(connection, this.invitation.wsUrl, req.type, Date.now() - start, 'command_accepted', 0, '', req.sessionId ?? '')
      return reply
    }, (error: Error) => {
      debugLog.connection(connection, this.invitation.wsUrl, req.type, Date.now() - start, 'command_rejected', 0, '', req.sessionId ?? '', {
        timeoutMs, online: !isNetworkOffline(), reason: describeNetworkError(error.message)
      })
      throw error
    })
  }
  private refreshAgain: boolean = false
  private manualRefreshPending: boolean = false
  private pullTimer: number = -1
  private isProjectSynced(path: string): boolean {
    return this.ready && this.catalogSynced && this.onlinePaths.includes(path)
  }
  private pullCatalog(): void {
    if (!nativeLifecycle.foreground || !this.mounted) { this.refreshing = false; return }
    if (this.manualRefreshPending) return
    if (!this.ready && this.socket) this.suspend()
    this.manualRefreshPending = true
    this.refreshing = true
    const deadline = Date.now() + LIST_REFRESH_MS
    this.pullTimer = setTimeout(() => {
      this.reportConnection(isNetworkOffline() ? OFFLINE_MESSAGE : TIMEOUT_MESSAGE)
      this.refreshing = false
      this.manualRefreshPending = false
      this.catalogSynced = false
      if (this.socket && (this.checkingSocket === this.socket || this.refreshPending || !this.ready)) this.stop()
    }, LIST_REFRESH_MS)
    if (!this.ready || !this.socket) {
      this.connect(deadline, true)
      return
    }
    if (!this.refreshPending) void this.checkConnection(deadline)
  }
  private async refresh(visible: boolean = true, initial: boolean = false, deadline: number = this.connectionDeadline): Promise<void> {
    if (!initial && !this.ready) return
    if (this.refreshPending) { this.refreshAgain = true; return }
    this.refreshPending = true
    this.refreshing = visible || this.manualRefreshPending
    const socket = this.socket
    try {
      const req = this.request('catalog')
      req.created = (createdSessions.get(this.invitation.pcId) ?? []).slice()
      const data = (JSON.parse(await this.send(req, deadline)) as Reply).data
      if (socket !== this.socket) return
      if (!data || (data.directories !== null && !Array.isArray(data.directories))) throw new Error('catalog_unavailable')
      const ids = new Set<string>()
      for (const project of data.directories ?? []) {
        for (const session of project.sessions ?? []) ids.add(session.sessionId)
      }
      const newlyCreated = (createdSessions.get(this.invitation.pcId) ?? []).filter(id => !req.created?.includes(id))
      createdSessions.set(this.invitation.pcId, (createdSessions.get(this.invitation.pcId) ?? []).filter(id => ids.has(id) || newlyCreated.includes(id)))
      const projects = data.directories ?? []
      for (const old of this.projects) {
        const additions = (old.sessions ?? []).filter(item => newlyCreated.includes(item.sessionId) && !ids.has(item.sessionId))
        if (!additions.length) continue
        const index = projects.findIndex(project => project.path === old.path)
        if (index >= 0) projects[index] = { path: old.path, sessions: additions.concat(projects[index].sessions ?? []) }
        else projects.push({ path: old.path, sessions: additions })
        for (const item of additions) ids.add(item.sessionId)
      }
      for (const previous of this.projects) {
        for (const session of previous.sessions ?? []) {
          if (!projects.some(project => project.path === previous.path && project.sessions?.some(item => item.sessionId === session.sessionId))) {
            const key = JSON.stringify([this.invitation.pcId, this.grant?.deviceId ?? this.invitation.deviceId, previous.path, session.sessionId])
            void this.storage?.removeCache(key).catch(() => {})
          }
        }
      }
      const obsolete = (key: string): boolean => {
        const parts = JSON.parse(key) as string[]
        return parts[0] === this.invitation.pcId && !ids.has(parts[3]) && parts[3] !== this.selected
      }
      transcripts.forEach((_item: Transcript, key: string) => { if (obsolete(key)) transcripts.delete(key) })
      liveCache.forEach((_item: HarmonySessionState, key: string) => { if (obsolete(key)) liveCache.delete(key) })
      draftCache.forEach((_item: ComposerDraft, key: string) => { if (obsolete(key)) draftCache.delete(key) })
      const first = !this.projects.length
      const ordered = orderPCProjects(projects)
      const changed = JSON.stringify(ordered) !== JSON.stringify(this.projects)
      const revealed = first ? [] : newlyRevealedProjects(this.projects, ordered)
      if (changed) this.projects = ordered
      this.onlinePaths = this.projects.map(project => project.path)
      if (first && this.projects.length) this.expanded = [this.projects[0].path]
      else if (revealed.length > 0) {
        const expanded = this.expanded.concat(revealed.filter((path: string) => !this.expanded.includes(path)))
        if (expanded.length !== this.expanded.length) this.expanded = expanded
      }
      catalogCache.set(this.invitation.pcId, this.projects)
      if (changed) this.persist()
      this.catalogSynced = true
      this.connectionReported = false
    } catch (cause) {
      if (socket === this.socket) this.catalogSynced = false
      if ((initial || this.checkingSocket === socket) && socket === this.socket) throw new Error((cause as Error).message)
      if (socket === this.socket && this.mounted && nativeLifecycle.foreground) {
        const reason = networkReason((cause as Error).message)
        if (this.manualRefreshPending) { this.reportConnection(reason); this.stop() }
        else this.toast('目录同步失败：' + reason)
      }
    } finally {
      if (socket === this.socket) {
        if (this.checkingSocket !== socket) {
          clearTimeout(this.pullTimer)
          this.manualRefreshPending = false
          this.refreshing = false
        }
        this.refreshPending = false
        if (this.refreshAgain) { this.refreshAgain = false; void this.refresh(false) }
      }
    }
  }
  private applyEvent(event: DomainEvent): void {
    if (event.seq <= this.live.seqBase) return
    if (event.seq !== this.live.seqBase + 1) { this.loadDetail(); return }
    if (event.diagnostic) debugLog.host(decodeDiagnostic(event.diagnostic), this.selected)
    const old = this.live.pendingAction?.actionId
    this.live = reduceHarmonySessionState(this.live, eventReceived(event))
    if (old !== this.live.pendingAction?.actionId) this.answers = []

    this.redraw()
  }
  private loadDetail(): void {
    const gen = ++this.generation
    this.historyJob = null
    this.buffered = []
    this.readOnlyDetail = false
    this.detailNotice = ''
    this.historyNotice = this.display.messages.length ? '' : '正在加载会话历史…'
    this.live.connection = ConnectionStage.SUBSCRIBING
    this.redraw()
    void this.openDetail(gen)
  }
  private async openDetail(gen: number): Promise<void> {
    await this.subscribe(gen)
    if (gen === this.generation) void this.history(false)
  }
  private async subscribe(gen: number): Promise<void> {
    try {
      const snapshot = decodePCSnapshot((JSON.parse(await this.send(this.target('subscribe'))) as SnapshotReply).data)
      if (gen !== this.generation || snapshot.sessionId !== this.selected) return
      this.detailNotice = ''
      this.live = reduceHarmonySessionState(this.live, snapshotReceived(snapshot))
      const events = this.buffered ?? []
      this.buffered = null
      this.redraw()
      for (const event of events) { if (gen === this.generation) this.applyEvent(event) }
    } catch (cause) {
      if (gen !== this.generation) return
      this.buffered = null
      const message = (cause as Error).message
      this.readOnlyDetail = message === 'session_read_only'
      this.live.connection = ConnectionStage.DISCONNECTED
      if (!this.readOnlyDetail) {
        debugLog.connection(this.connectionId, this.invitation.wsUrl, 'subscribe', 0, 'subscribe_failed', 0, '', this.selected, {
          online: !isNetworkOffline(), reason: message || describeNetworkError(message)
        })
        this.toast('会话同步失败：' + networkReason(message))
      }
      this.detailNotice = this.readOnlyDetail ? '当前会话为只读，仅可查看历史消息' : '无法同步会话状态，请重新连接'
      this.redraw()
    }
  }
  private history(earlier: boolean, all: boolean = false, silentRefresh: boolean = false): Promise<void> {
    const running = this.historyJob
    if (running) {
      if (!all) return running
      const gen = this.generation
      return running.then(() => gen === this.generation ? this.history(earlier, true) : Promise.resolve())
    }
    this.loadingEarlier = earlier
    const job = this.readHistory(earlier, all, silentRefresh)
    this.historyJob = job
    void job.finally(() => { if (this.historyJob === job) { this.historyJob = null; this.loadingEarlier = false } })
    return job
  }
  private async readHistory(earlier: boolean, all: boolean, silentRefresh: boolean = false): Promise<void> {
    const gen = this.generation
    const key = this.sessionCacheKey()
    const saved = transcripts.get(key)
    if (!this.ready || (earlier && !saved?.before)) return
    try {
      const maxMs = HISTORY_TIMEOUT_MS
      const deadline = Date.now() + HISTORY_TIMEOUT_MS
      const req = this.target('history')
      req.before = earlier ? saved?.before : undefined
      let pages = 0
      let rows: PCHistoryMessage[] = []
      let next = ''
      const visited = new Set<string>()
      do {
        if (req.before && visited.has(req.before)) throw new Error('历史游标重复')
        if (req.before) visited.add(req.before)
        req.limit = all || req.before ? 100 : 8
        pages++
        const data = (JSON.parse(await this.send(req, all ? 0 : deadline, maxMs)) as Reply).data
        if (gen !== this.generation || !data) return
        rows = (data.messages ?? []).concat(rows)
        next = data.before ?? ''
        if (next && visited.has(next)) throw new Error('历史游标重复')
        if (!earlier && !saved && pages === 1 && next) {
          transcripts.set(key, { rows, before: next, baseline: new Set(rows.map(row => row.id)) })
          this.redraw()
        }
        req.before = next
      } while (next && (all || pages < 2 && !rows.some(row => row.role === 'compact' || !!row.text?.trim() || !!row.attachments?.length)))
      const join = !earlier && rows.length ? saved?.rows.findIndex(row => row.id === rows[0].id) ?? -1 : -1
      const combined = earlier ? rows.concat(saved?.rows ?? []) : (saved?.rows.slice(0, Math.max(0, join)) ?? []).concat(rows)
      const unique = new Map<string, PCHistoryMessage>()
      for (const row of combined) unique.set(row.id, row)
      transcripts.set(key, { rows: Array.from(unique.values()), baseline: saved?.baseline ?? new Set(rows.map(row => row.id)),
        before: join >= 0 && saved ? saved.before : next })
      this.redraw()
      this.historyNotice = ''
    } catch (cause) {
      if (gen === this.generation && !silentRefresh) {
        this.historyNotice = '无法加载会话历史，请重试'
        this.toast(this.historyNotice + '：' + networkReason((cause as Error).message))
      }
    }
  }
  private async loadModelServices(): Promise<ModelServiceList> {
    if (!this.ready || !this.modelServicesAvailable) throw new Error('模型服务不可用')
    const data = (JSON.parse(await this.send(this.target('model_services'))) as Reply).data
    return { services: data?.services ?? [], selectedId: data?.selectedId ?? '' }
  }
  private async selectModelService(serviceId: string): Promise<ModelServiceList> {
    if (!this.ready || !this.modelServicesAvailable) throw new Error('模型服务不可用')
    const req = this.target('select_model_service')
    req.serviceId = serviceId
    const data = (JSON.parse(await this.send(req)) as Reply).data
    return { services: data?.services ?? [], selectedId: data?.selectedId ?? '' }
  }
  private open(path: string, id: string, title: string): void {
    if (!nativeLifecycle.foreground) { this.onRequireAccount(() => this.open(path, id, title)); return }
    this.detailNotice = ''
    this.directory = path
    this.readOnlyDetail = false
    this.historyNotice = ''
    this.selected = id
    this.routes.pushPathByName('detail', null)
    this.title = title
    this.live = cloneState(liveCache.get(this.sessionCacheKey()) ?? createInitialHarmonySessionState())
    this.live.connection = createInitialHarmonySessionState().connection
    this.live.pendingCommand = null
    this.live.canSend = false
    this.live.canResolveAction = false
    this.draft = draftCache.get(this.sessionCacheKey()) ?? emptyDraft()
    this.answers = []
    this.preview = []
    this.redraw()
    if (!transcripts.has(this.sessionCacheKey())) this.restorePreview(this.sessionCacheKey())
    if (this.ready) this.loadDetail()
  }
  private back(): void {
    this.saveDetail()
    this.preview = []
    if (this.ready) {
      const socket = this.socket
      void this.send(this.target('unsubscribe')).catch((cause: Error) => {
        if (this.mounted && socket === this.socket && nativeLifecycle.foreground) this.toast('取消会话订阅失败：' + networkReason(cause.message))
      })
    }
    this.rememberDetail()
    draftCache.set(this.sessionCacheKey(), { text: this.draft.text, attachments: this.draft.attachments, sending: false, error: this.draft.error })
    this.generation++
    void this.speech.cancel()
    this.speechActive = false
    this.selected = ''
    this.live = createInitialHarmonySessionState()
    this.display = createInitialHarmonySessionState()
    this.routes.pop()
    this.buffered = null
    if (this.catalogDirty) { this.catalogDirty = false; void this.refresh(false) }
  }
  private async create(path: string, query: boolean = false): Promise<void> {
    if (!this.ready) { this.toast('请先连接电脑'); return }
    if (this.creating || (this.pendingCreate && !query)) return
    if (!query && !this.onlinePaths.includes(path) && !(this.browsing && this.listing?.currentPath === path)) {
      this.toast('此目录尚未同步，请刷新后重试')
      return
    }
    this.creating = true
    const deadline = Date.now() + NETWORK_TIMEOUT_MS
    try {
      if (this.choosingDirectory && this.pickerNeedsValidation && !query) {
        // The host grants create access from the catalog or last browse on this socket.
        const navigation = this.navigation
        const check = this.request(this.browsing ? 'browse_directory' : 'catalog')
        let allowed = false
        if (this.browsing && this.browseEnabled) {
          check.directory = path
          allowed = (JSON.parse(await this.send(check, deadline)) as DirectoryReply).data?.currentPath === path
        } else if (!this.browsing) {
          check.created = (createdSessions.get(this.invitation.pcId) ?? []).slice()
          allowed = (JSON.parse(await this.send(check, deadline)) as Reply).data?.directories?.some(project => project.path === path) === true
        }
        if (this.navigation !== navigation) return
        if (!allowed) { this.toast('所选目录不可用，请重新选择'); return }
      }
      if (this.choosingDirectory) this.routes.clear(false)
      this.browsing = false
      this.choosingDirectory = false
      this.pickerNeedsValidation = false
      this.navigation++
      const req = this.request(query ? 'create_status' : 'create')
      if (query) req.createRequestId = this.pendingCreate
      else req.directory = path
      if (!remainingTimeout(deadline)) throw new Error('目录验证超时')
      const operation = this.send(req, deadline)
      if (!query) { this.pendingDirectory = path; this.pendingCreate = req.requestId }
      const data = (JSON.parse(await operation) as Reply).data
      if (!data?.sessionId || data.directory !== path) throw new Error('无效会话')
      this.pendingCreate = ''
      const id = data.sessionId
      this.projects = withCreatedSession(this.projects, path, id, Date.now())
      catalogCache.set(this.invitation.pcId, this.projects)
      const ids = createdSessions.get(this.invitation.pcId) ?? []
      createdSessions.set(this.invitation.pcId, ids.concat([data.sessionId]))
      if (!this.expanded.includes(path)) this.expanded = this.expanded.concat([path])
      this.persist()
      if (this.selected) this.back()
      const key = JSON.stringify([this.invitation.pcId, this.grant?.deviceId ?? this.invitation.deviceId, path, id])
      if (!transcripts.has(key)) transcripts.set(key, { baseline: new Set<string>(), rows: [], before: '' })
      this.open(path, data.sessionId, '新建会话')
      void this.refresh()
    } catch (cause) {
      const message = (cause as Error).message
      if (['create_failed', 'create_unavailable', 'directory_unavailable', 'session_deleted'].includes(message)) this.pendingCreate = ''
      if (this.mounted) this.toast((this.pendingCreate ? '新建结果未确认，可查询原请求' : '电脑未能新建会话') + '：' + networkReason(message))
    }
    finally { this.creating = false }
  }
  private async manage(type: string, path: string, id: string): Promise<void> {
    const req = this.request(type)
    req.directory = path
    req.sessionId = id
    if (type === 'rename_session') req.text = this.editedTitle.trim()
    try {
      await this.send(req)
      this.editing = ''
      if (type === 'delete_session') {
        const key = JSON.stringify([this.invitation.pcId, this.grant?.deviceId ?? this.invitation.deviceId, path, id])
        void this.storage?.removeCache(key).catch(() => {})
        transcripts.delete(key)
        liveCache.delete(key)
        draftCache.delete(key)
        createdSessions.set(this.invitation.pcId, (createdSessions.get(this.invitation.pcId) ?? []).filter(value => value !== id))
      }
      void this.refresh(false)
    } catch (cause) { this.toast('电脑未确认操作，请刷新核对：' + networkReason((cause as Error).message)) }
  }
  private async command(req: Request): Promise<void> {
    if (!this.ready || this.live.pendingCommand) return
    const gen = this.generation
    const operation = this.send(req)
    this.live = reduceHarmonySessionState(this.live, commandStarted(req.requestId, req.type as CommandKind, '', req.turnRequestId ?? ''))
    this.redraw()
    try {
      await operation
      if (gen === this.generation) this.live = reduceHarmonySessionState(this.live, commandAccepted(req.requestId, req.turnRequestId ?? ''))
    } catch (cause) {
      if (gen === this.generation) this.live = reduceHarmonySessionState(this.live, commandUnknown(req.requestId))
      if (gen === this.generation) this.toast('电脑未确认操作，请核对会话状态：' + networkReason((cause as Error).message))
    } finally { if (gen === this.generation) this.redraw() }
  }
  private turn(type: string, id: string): boolean {
    if (!this.ready || this.live.pendingCommand || !id) return false
    const req = this.target(type)
    req.turnRequestId = id
    void this.command(req)
    return true
  }
  private resolve(decision?: ActionDecision): void {
    const action = this.live.pendingAction
    if (!action) return
    const req = this.target('resolve_action')
    req.actionId = action.actionId
    if (decision) req.decision = decision
    else req.answers = this.answers
    void this.command(req)
  }
  private changeDraft(text: string, items: Attachment[], error: string = ''): void {
    this.draft = { text, attachments: items, sending: this.draft.sending, error }
  }
  private async select(kind: string): Promise<void> {
    const context = nativeLifecycle.context
    if (!context || this.selecting) return
    const key = this.sessionCacheKey()
    this.selecting = true
    try {
      const items = await selectAttachments(context, kind, 4 - this.draft.attachments.length)
      if (key !== this.sessionCacheKey() || !this.mounted) return
      const all = this.draft.attachments.concat(items)
      const error = validateAttachments(all)
      this.changeDraft(this.draft.text, error ? this.draft.attachments : all, error)
    } catch (_) { if (key === this.sessionCacheKey()) this.toast('未添加附件') }
    finally { this.selecting = false }
  }
  private dictate(): void {
    const context = nativeLifecycle.context
    if (!context) return
    const key = this.sessionCacheKey()
    const base = this.draft.text
    void this.speech.start(context, (text: string, active: boolean, error: string) => {
      if (this.mounted && key === this.sessionCacheKey()) {
        this.speechActive = active
        if (error) this.toast(error)
        this.changeDraft(base + (base && text ? ' ' : '') + text, this.draft.attachments, '')
      }
    })
  }
  private async submit(): Promise<void> {
    if (!this.ready || this.draft.sending || !this.live.canSend) return
    const key = this.sessionCacheKey()
    const draft = this.draft
    const req = this.target(draft.attachments.length ? 'send_attachments' : 'send_text')
    req.text = draft.text
    if (draft.attachments.length) req.attachments = draft.attachments
    this.draft = { text: draft.text, attachments: draft.attachments, sending: true, error: '' }
    const gen = this.generation
    const operation = this.send(req)
    this.buffered = []
    this.live = reduceHarmonySessionState(this.live, commandStarted(req.requestId, draft.attachments.length ? 'send_attachments' : 'send_text', draft.text, ''))
    this.redraw()
    try {
      const result = (JSON.parse(await operation) as Reply).data
      if (!result?.turnRequestId) throw new Error('无效输入回执')
      if (gen === this.generation) this.live = reduceHarmonySessionState(this.live, commandAccepted(req.requestId, result.turnRequestId, draft.attachments))
      if (key === this.sessionCacheKey()) this.draft = emptyDraft()
    } catch (cause) {
      if (gen === this.generation) this.live = reduceHarmonySessionState(this.live, commandUnknown(req.requestId))
      if (gen === this.generation) this.toast('发送未确认：' + networkReason((cause as Error).message))
      if (key === this.sessionCacheKey()) this.draft = { text: draft.text, attachments: draft.attachments, sending: false, error: '发送未确认，请核对后重试' }
    } finally {
      if (gen === this.generation) {
        const events = this.buffered ?? []
        this.buffered = null
        for (const event of events) { if (gen === this.generation) this.applyEvent(event) }
        this.redraw()
      }
    }
  }
  private leavePicker(): void {
    this.navigation++
    if (this.browsing) this.browsing = false
    else {
      this.choosingDirectory = false
      if (this.pickerNeedsValidation) this.onlinePaths = []
      this.pickerNeedsValidation = false
    }
    this.routes.pop()
    this.listing = null
    this.pathInput = ''
    this.reading = false
    this.browseFailed = false
    if (!this.choosingDirectory && this.catalogDirty) { this.catalogDirty = false; void this.refresh(false) }
  }
  private async browse(path: string = ''): Promise<void> {
    if (!nativeLifecycle.foreground) { this.onRequireAccount(() => { void this.browse(path) }); return }
    if (!this.ready) { this.toast('电脑连接已断开，请先重新连接'); return }
    if (!this.browseEnabled) return
    const navigation = ++this.navigation
    if (!this.browsing) { this.browsing = true; this.routes.pushPathByName('browse', null) }
    this.reading = true
    this.browseFailed = false
    this.requestedPath = path
    const req = this.request('browse_directory')
    if (path) req.directory = path
    try {
      const data = (JSON.parse(await this.send(req)) as DirectoryReply).data
      if (navigation !== this.navigation) return
      if (!data?.currentPath || !Array.isArray(data.entries)) throw new Error('目录响应无效')
      this.listing = data
      this.pathInput = ''
    } catch (cause) {
      if (navigation === this.navigation) {
        this.browseFailed = true
        this.toast('读取目录失败：' + networkReason((cause as Error).message))
      }
    } finally {
      if (navigation === this.navigation) this.reading = false
    }
  }
  private async suggestTitle(): Promise<void> {
    const id = this.editing
    const generation = this.editGeneration
    const original = this.editedTitle
    const req = this.request('suggest_title')
    req.directory = this.editPath
    req.sessionId = id
    this.suggesting = true
    try {
      const reply = JSON.parse(await this.send(req)) as SuggestedTitleReply
      if (this.editGeneration !== generation || this.editing !== id) return
      if (reply.type !== 'title_suggested' || reply.sessionId !== id || typeof reply.data !== 'string') throw new Error('电脑返回的标题无效')
      if (this.editedTitle === original) this.editedTitle = reply.data
    } catch (cause) {
      if (this.editGeneration === generation && this.editing === id) this.toast('生成标题失败：' + networkReason((cause as Error).message))
    } finally { if (this.editGeneration === generation) this.suggesting = false }
  }
  @Builder directoryRow(name: string, path: string, action: () => void, radius: number = 12) {
    Row({ space: 8 }) {
      Column({ space: 3 }) {
        Text(name).fontSize(fontBase(this.baseFont)).fontWeight(path ? FontWeight.Medium : FontWeight.Normal).maxLines(1).wordBreak(WordBreak.BREAK_ALL).textOverflow({ overflow: TextOverflow.Ellipsis })
        if (path) { Text(path).fontSize(fontCaption(this.baseFont)).fontColor($r('app.color.text_secondary')).maxLines(1).wordBreak(WordBreak.BREAK_ALL).textOverflow({ overflow: TextOverflow.Ellipsis }) }
      }.layoutWeight(1).alignItems(HorizontalAlign.Start)
      Text('›').fontSize(20).fontColor($r('app.color.text_secondary'))
    }.width('100%').padding(12).borderRadius(radius).backgroundColor($r('app.color.surface')).alignItems(VerticalAlign.Center).onClick(action)
  }
  @Builder directoryPage(browsePage: boolean) {
    Column({ space: 12 }) {
      Row() {
        Button({ type: ButtonType.Normal }) { Image($r('app.media.nav_back')).width(iconSize(this.baseFont, 1.15)).height(iconSize(this.baseFont, 1.15)) }.width(36).height(36).padding(0).backgroundColor($r('app.color.surface')).borderRadius(18).onClick(() => this.leavePicker())
        Text(browsePage ? '选择目录' : '选择工作目录').layoutWeight(1).textAlign(TextAlign.Center).fontSize(fontH1(this.baseFont)).fontWeight(FontWeight.Medium)
        if (browsePage) { Blank().width(44) } else { HomeButton({ onOpen: this.onExit }) }
      }.width('100%').alignItems(VerticalAlign.Center)
      if (!browsePage) {
        if (this.browseEnabled) {
          this.directoryRow('浏览电脑上的目录', '', () => { void this.browse() })
        } else if (this.ready) {
          Text('当前电脑服务仅支持最近目录，请更新电脑端以浏览其他目录。').fontSize(fontCaption(this.baseFont)).fontColor($r('app.color.text_secondary')).width('100%')
        }
        Text('最近目录').fontSize(fontH2(this.baseFont)).fontWeight(FontWeight.Medium).width('100%')
        List({ space: 6 }) {
          ForEach(this.projects.filter(project => !this.ready || this.onlinePaths.includes(project.path)), (project: Project) => {
            ListItem() { this.directoryRow(project.path.split(/[\\/]/).filter(part => !!part).pop() || project.path, project.path, () => {
              if (!this.ready) { this.toast('电脑连接已断开，请先重新连接'); return }
              void this.create(project.path)
            }) }.margin({ left: 16, right: 16 })
          }, (project: Project) => project.path)
        }.layoutWeight(1).width('calc(100% + 32vp)')
      } else {
        Row({ space: 10 }) {
          Button('电脑主目录', { type: ButtonType.Normal }).height(36).padding({ left: 4, right: 4 }).fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium).fontColor($r('app.color.text_secondary')).backgroundColor(Color.Transparent).enabled(!this.reading).onClick(() => { void this.browse() })
          Blank()
          Button('上一级', { type: ButtonType.Normal }).height(36).padding({ left: 4, right: 4 }).fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium).fontColor($r('app.color.text_secondary')).backgroundColor(Color.Transparent).enabled(!this.reading && !!this.listing?.parentPath)
            .onClick(() => { void this.browse(this.listing?.parentPath) })
        }.width('100%')
        Row() {
          TextInput({ text: this.pathInput, placeholder: '输入电脑绝对路径' }).height(40).fontSize(fontBase(this.baseFont)).placeholderFont({ size: fontBase(this.baseFont) }).backgroundColor(Color.Transparent).layoutWeight(1)
            .onChange(value => { this.pathInput = value })
          Button('前往', { type: ButtonType.Normal }).height(40).fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium).fontColor($r('app.color.text_secondary')).backgroundColor(Color.Transparent).enabled(!this.reading && !!this.pathInput).onClick(() => { void this.browse(this.pathInput) })
        }.width('100%').backgroundColor($r('app.color.surface')).borderRadius(10)
        Row() {
          Checkbox().shape(CheckBoxShape.ROUNDED_SQUARE).width(16).height(16).margin({ right: 6 }).select(this.hiddenDirectories).onChange(value => { this.hiddenDirectories = value })
          Text('显示隐藏目录').fontSize(fontBase(this.baseFont))
        }.width('100%').alignItems(VerticalAlign.Center)
        Text(this.listing?.currentPath ?? '').fontSize(fontCaption(this.baseFont)).fontColor($r('app.color.text_secondary')).width('100%')
        if (this.ready && !this.browseEnabled) { Text('当前电脑服务不支持目录浏览').fontSize(fontCaption(this.baseFont)).fontColor($r('app.color.text_secondary')) }
        else if (this.reading) { Stack({ alignContent: Alignment.Center }) { LoadingProgress().width(28).height(28) }.width('100%').layoutWeight(1) }
        else if (this.browseFailed && !this.listing) {
          Text('无法读取此目录').fontSize(fontCaption(this.baseFont)).fontColor($r('app.color.text_secondary'))
          Button('重试').fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium).onClick(() => { void this.browse(this.requestedPath) })
        } else if (this.listing?.entries.length === 0) { Text('这个目录没有子目录。').fontSize(fontCaption(this.baseFont)).fontColor($r('app.color.text_secondary')) }
        if (!this.reading) {
        List() {
          if (this.listing) {
            ForEach((this.listing?.entries ?? []).filter(entry => this.hiddenDirectories || !entry.name.startsWith('.')), (entry: DirectoryEntry) => {
              ListItem() { this.directoryRow(entry.name, '', () => { void this.browse(entry.path) }, 0) }.border({ width: { bottom: 1 }, color: $r('app.color.border') })
            }, (entry: DirectoryEntry) => entry.path)
          }
        }.layoutWeight(1).width('100%').borderRadius(12).clip(true)
        }
        Button('使用这个目录', { type: ButtonType.Normal }).height(48).fontSize(fontH2(this.baseFont)).attributeModifier(widePrimary).borderRadius(14).width('100%').enabled(!!this.listing && !this.reading)
          .onClick(() => {
            if (!this.ready) { this.toast('电脑连接已断开，请先重新连接'); return }
            if (this.listing) void this.create(this.listing.currentPath)
          })
      }
    }.width('100%').height('100%').backgroundColor($r('app.color.page_bg')).padding(16)
  }
  @Builder editComputerButton() { Button({ type: ButtonType.Normal }) { Image($r('app.media.pc_action_more')).width(18).height(18) }.width(54).height('100%').padding(0).borderRadius(0).backgroundColor('#ff8a30').accessibilityText('编辑电脑').onClick(() => this.onEdit(this.invitation.pcId)) }
  @Builder actions(path: string, item: SessionSummary) {
    Row() {
      Button({ type: ButtonType.Normal }) { Image($r('app.media.pc_action_rename')).width(18).height(18) }.width(54).height('100%').padding(0).borderRadius(0).backgroundColor('#ff8a30').accessibilityText('重命名').onClick(() => { this.editGeneration++; this.suggesting = false; this.editPath = path; this.editedTitle = item.title; this.editing = item.sessionId; this.renameDialog.open() })
      Button({ type: ButtonType.Normal }) { Image($r('app.media.pc_action_delete')).width(18).height(18) }.width(54).height('100%').padding(0).borderRadius(0).backgroundColor('#ff3141').accessibilityText('删除会话').onClick(() => AlertDialog.show({ title: '删除会话？', message: '将从电脑删除「' + item.title + '」，运行中的会话也会终止。',
        primaryButton: { value: '取消', action: () => {} },
        secondaryButton: { value: '删除', action: () => { void this.manage('delete_session', path, item.sessionId) } } }))
    }
  }
  @Builder sessionIcon(item: SessionSummary, synchronized: boolean) {
    SessionStatusIcon({ status: visibleSessionStatus(item.status ?? '', synchronized), animated: synchronized,
      label: !synchronized && visibleSessionStatus(item.status ?? '', false) === 'interrupted' ? '已中断' :
        item.status === 'processing' ? '进行中' : visibleSessionStatus(item.status ?? '', true) === 'needCheck' ? '待处理' :
        item.status === 'interrupted' ? '已中断' : !item.status && !synchronized ? '状态待同步' : '已完成' })
  }
  @Builder header(path: string) {
    Row() {
      Column({ space: 2 }) {
        Row({ space: 6 }) {
          Image(this.expanded.includes(path) ? $r('app.media.directory_expand') : $r('app.media.directory_collapse')).width(iconSize(this.baseFont, 1.0)).height(iconSize(this.baseFont, 1.0))
          Text(path.split(/[\\/]/).filter(part => !!part).pop() || path).fontSize(fontH2(this.baseFont)).fontWeight(FontWeight.Medium).maxLines(1).wordBreak(WordBreak.BREAK_ALL).textOverflow({ overflow: TextOverflow.Ellipsis }).layoutWeight(1)
        }.width('100%').alignItems(VerticalAlign.Center)
        FittedPath({ path: path })
      }.alignItems(HorizontalAlign.Start).layoutWeight(1).onClick(() => {
        this.expanded = this.expanded.includes(path) ? this.expanded.filter(value => value !== path) : this.expanded.concat([path])
      })
      Button('+', { type: ButtonType.Normal }).width(32).height(36).padding(0).fontSize(22).fontColor($r('app.color.primary')).backgroundColor(Color.Transparent).enabled(!this.creating).onClick(() => { void this.create(path) })
    }.width('100%').alignItems(VerticalAlign.Center).padding({ left: 8, right: 0, top: 8, bottom: 8 })
  }
  @Builder destination(name: string) {
    NavDestination() {
    if (name === 'detail') {
      SessionPage({ loadingEarlier: this.loadingEarlier, readOnlyDetail: this.readOnlyDetail, syncFailed: !this.readOnlyDetail && !!this.detailNotice, managementFeedback: this.detailNotice || this.historyNotice, earlierAvailable: this.ready && this.earlierAvailable,
        modelServicesAvailable: this.ready && this.modelServicesAvailable, modelRevision: this.modelRevision,
        onLoadModelServices: () => this.loadModelServices(), onSelectModelService: (id: string) => this.selectModelService(id),
        debugEnabled: this.debugEnabled, onDebugOpen: this.onDebugOpen, pcTurns: true, pcName: this.grant?.pcName || this.invitation.pcName || this.invitation.wsUrl.split('/')[2],
        pcOS: this.pcOS, pcAddress: this.invitation.wsUrl.split('/')[2], workingDirectory: this.directory, title: this.title, state: this.display, draft: this.draft, questionAnswers: this.answers,
        selecting: this.selecting, speechActive: this.speechActive,
        onEarlier: () => { void this.history(true) }, onFirst: () => this.history(true, true), onRefreshHistory: () => { void this.history(false) },
        onBack: () => this.back(), onHome: this.onExit,
        onReconnect: () => { this.connectionReported = false; this.stop(); this.connect() }, onDisconnect: () => this.stop(),
        onDraft: (text: string) => this.changeDraft(text, this.draft.attachments),
        onSelect: (kind: string) => { void this.select(kind) },
        onRemoveAttachment: (i: number) => this.changeDraft(this.draft.text, this.draft.attachments.filter((_item: Attachment, index: number) => index !== i)),
        onClearAttachments: () => this.changeDraft(this.draft.text, []),
        onSpeech: () => this.dictate(), onStopSpeech: () => { void this.speech.stop() }, onCancelSpeech: () => { void this.speech.cancel() },
        onSend: () => { void this.submit() }, onCreateSession: () => { void this.create(this.directory) },
        onPermissionMode: (mode: PermissionMode) => { const req = this.target('set_permission_mode'); req.permissionMode = mode; void this.command(req) },
        onAllowOnce: () => this.resolve('allow_once'), onAllowSession: () => this.resolve('allow_session'),
        onDeny: () => this.resolve('deny'), onCancelQuestion: () => this.resolve('deny'),
        onQuestionAnswerChange: (id: string, values: string[]) => {
          const answer: QuestionAnswer = { questionId: id, values }
          this.answers = this.answers.filter(row => row.questionId !== id).concat([answer])
        }, onSubmitAnswers: () => this.resolve(),
        onCancelTurn: (id: string) => { this.turn('cancel_turn', id) }, onCancelQueued: (id: string) => { this.turn('cancel_queued', id) },
        onSteerQueued: (id: string) => this.turn('steer_queued', id),
        loadToolDetail: async (id: string, tool: string): Promise<ToolDetail> => {
          const req = this.target('tool_detail_get')
          req.turnRequestId = id
          req.toolUseId = tool
          const reply = JSON.parse(await this.send(req, Date.now() + HISTORY_TIMEOUT_MS, HISTORY_TIMEOUT_MS)) as ToolReply
          return reply.data
        } })
    } else if (name === 'browse') {
      this.directoryPage(true)
     } else {
      this.directoryPage(false)
    }
    }.hideTitleBar(true).onBackPressed(() => {
      if (nativeLifecycle.debugBack?.()) return true
      if (name === 'detail') {
        if (!nativeLifecycle.detailBack?.()) this.back()
      }
      else this.leavePicker()
      return true
    })
  }
  build() {
    Navigation(this.routes) {
      Column({ space: 8 }) {
        Row() {
          Button({ type: ButtonType.Normal }) { Image($r('app.media.nav_back')).width(iconSize(this.baseFont, 1.15)).height(iconSize(this.baseFont, 1.15)) }.width(36).height(36).padding(0).backgroundColor($r('app.color.surface')).borderRadius(18).onClick(this.onExit)
          Text('会话列表').fontSize(fontH1(this.baseFont)).fontWeight(FontWeight.Medium).layoutWeight(1).textAlign(TextAlign.Center)
          HomeButton({ onOpen: this.onExit })
        }.width('100%').padding({ left: 4, right: 4 }).alignItems(VerticalAlign.Center)
        Refresh({ refreshing: $$this.refreshing }) {
          List({ scroller: this.catalogScroller }) {
            ListItem() {
              Row({ space: 8 }) {
                Text('当前主机').fontSize(fontH2(this.baseFont)).fontWeight(FontWeight.Medium)
                Text(this.projects.reduce((total: number, project: Project) => total + (project.sessions?.length ?? 0), 0) + ' 个会话')
                  .fontSize(fontCaption(this.baseFont)).padding({ left: 10, right: 10, top: 4, bottom: 4 }).borderRadius(12).backgroundColor($r('app.color.surface_blue'))
              }.width('100%').alignItems(VerticalAlign.Center).onClick(() => {
                this.expanded = this.expanded.length ? [] : this.projects.map(project => project.path)
              })
            }.margin({ left: 16, right: 16, top: 16, bottom: 12 })
            ListItem() {
              Row({ space: 10 }) {
                Image(this.pcOS === 'darwin' ? $r('app.media.host_mac') : this.pcOS === 'windows' ? $r('app.media.host_windows') : $r('app.media.pc_host_tight')).width(44).height(44)
                Column({ space: 4 }) {
                  Row({ space: 8 }) {
                    Text(this.grant?.pcName || this.invitation.pcName || this.invitation.wsUrl.split('/')[2]).fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium).maxLines(1).wordBreak(WordBreak.BREAK_ALL).textOverflow({ overflow: TextOverflow.Ellipsis }).layoutWeight(1)
                    Text(this.invitation.wsUrl.split('/')[2].replace(/:[0-9]+$/, '')).fontSize(fontCaption(this.baseFont)).fontColor($r('app.color.text_secondary'))
                  }.width('100%').alignItems(VerticalAlign.Center)
                  Row({ space: 8 }) {
                    Text('Token：' + maskPairToken(this.grant?.token || this.invitation.token || '')).fontSize(fontCaption(this.baseFont)).fontColor($r('app.color.text_secondary')).maxLines(1).layoutWeight(1)
                    Text(this.ready ? '● 已连接' : '未连接').fontSize(fontCaption(this.baseFont)).fontWeight(FontWeight.Medium).padding({ left: 8, right: 8, top: 2, bottom: 2 }).borderRadius(12).backgroundColor(this.ready ? $r('app.color.badge_success_surface') : $r('app.color.surface_subtle')).fontColor(this.ready ? $r('app.color.success') : $r('app.color.text_secondary'))
                  }.width('100%').alignItems(VerticalAlign.Center)
                }.layoutWeight(1)
              }.width('100%').constraintSize({ minHeight: 56 }).padding({ left: 16, right: 16, top: 12, bottom: 12 }).backgroundColor($r('app.color.surface')).alignItems(VerticalAlign.Center)
            }.swipeAction({ end: this.editComputerButton() }).borderRadius(18).clip(true)
            .margin({ left: 16, right: 16, bottom: 20 })
            if (!this.refreshing && this.ready && !this.projects.length) {
              ListItem() { Text('电脑上没有可同步的目录').fontSize(fontCaption(this.baseFont)).fontColor($r('app.color.text_secondary')).padding(16) }
            }
            ForEach(this.projects, (project: Project) => {
              ListItemGroup({ header: this.header(project.path) }) {
                if (this.expanded.includes(project.path)) {
                  ForEach(project.sessions ?? [], (item: SessionSummary, index: number) => {
                    ListItem() {
                      Row({ space: 8 }) {
                        this.sessionIcon(item, this.isProjectSynced(project.path))
                        Text(item.title || item.sessionId).fontSize(fontBase(this.baseFont)).layoutWeight(1).maxLines(1).wordBreak(WordBreak.BREAK_ALL).textOverflow({ overflow: TextOverflow.Ellipsis })
                        if (item.lastModified > 0 && item.lastModified <= 8.64e15) {
                          Text(formatPCActivityTime(new Date(item.lastModified).toISOString())).fontSize(fontCaption(this.baseFont)).fontColor($r('app.color.text_secondary'))
                        }
                      }.alignItems(VerticalAlign.Center).padding({ left: 16, right: 16, top: 12, bottom: 12 }).constraintSize({ minHeight: 46 }).backgroundColor($r('app.color.surface')).onClick(() => this.open(project.path, item.sessionId, item.title))
                    }.swipeAction({ end: this.actions(project.path, item) })
                      .borderRadius({
                        topLeft: index === 0 ? 16 : 0, topRight: index === 0 ? 16 : 0,
                        bottomLeft: index + 1 === project.sessions?.length ? 16 : 0,
                        bottomRight: index + 1 === project.sessions?.length ? 16 : 0
                      }).clip(true)
                  }, (item: SessionSummary) => JSON.stringify(item))
                }
              }.divider({ strokeWidth: 1, startMargin: 16, endMargin: 16, color: $r('app.color.session_divider') })
                .margin({ left: 16, right: 16 })
            }, (project: Project) => JSON.stringify(project) + String(this.isProjectSynced(project.path)))
          }.height('100%').onAppear(() => { this.catalogScroller.scrollTo({ xOffset: 0, yOffset: this.listOffset }) }).onDidScroll(() => { this.listOffset = this.catalogScroller.currentOffset().yOffset })
        }.width('calc(100% + 24vp)').layoutWeight(1).onRefreshing(() => this.pullCatalog())
        if (this.pendingCreate) {
          Button('查询新建结果').fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium).enabled(this.ready && !this.creating).onClick(() => { void this.create(this.pendingDirectory, true) })
        }
        Button({ type: ButtonType.Normal }) {
          Row({ space: 6 }) {
            Text('+').fontSize(fontH2(this.baseFont) + 10).fontWeight(FontWeight.Medium).fontColor($r('app.color.wide_text'))
            Text('新建会话').fontSize(fontH2(this.baseFont)).fontWeight(FontWeight.Medium).fontColor($r('app.color.wide_text'))
          }.alignItems(VerticalAlign.Center)
        }.height(48).attributeModifier(widePrimary).borderRadius(14).width('100%').accessibilityText('新建会话').enabled(this.ready && !this.creating && !this.pendingCreate).onClick(() => {
          this.onRequireAccount(() => {
            if (!this.ready) this.toast('请先连接电脑')
            else { this.choosingDirectory = true; this.routes.pushPathByName('picker', null) }
          })
        })
      }.width('100%').height('100%').backgroundColor($r('app.color.page_bg')).padding(12)
        .parallelGesture(PanGesture({ direction: PanDirection.Right, distance: 12 })
          .onActionStart((event: GestureEvent) => {
            this.beganAtEdge = event.fingerList.length > 0 && event.fingerList[0].localX - event.offsetX <= 24
          }).onActionEnd((event: GestureEvent) => {
            if (this.beganAtEdge && event.offsetX >= 65) this.onExit()
            this.beganAtEdge = false
          }))
    }.mode(NavigationMode.Stack).hideTitleBar(true).navDestination(this.destination)
  }
}
interface ToolReply { data: ToolDetail }
