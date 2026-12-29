import { PCAddressEditor } from './components/PCAddressEditor'
import { PCRemotePage } from './components/PCRemotePage'
import { pcGrants } from './native/pcGrants'
import { decodePCCatalog, directoriesByActivity, refreshedPCCache, readPCCatalogCache, removePCCatalogCache, writePCCatalogCache } from './native/pcCatalogCache'
import { describeNetworkError, isNetworkOffline, networkLimit, networkReason, networkToast } from './protocol/networkBudget'
import { parsePCInvitation, PCRemoteConnection, type PCGrant, type PCInvitation } from './protocol/pcRemote'
import { appDisplayName } from './appDisplayName'
import HomeButton from './components/HomeButton'
import appLogo from './assets/icons/app-logo.png'
import SessionIcon from './components/SessionIcon'
import DemoPage from './demo/DemoPage'
import { Capacitor } from '@capacitor/core'
import { App as CapacitorApp } from '@capacitor/app'
import DebugPanel from './components/DebugPanel'
import { debugLog, recordAction, recordPCProbe } from './debug/log'
import { nativeSessionCache, decodeSessionCache, SessionCacheWriter, type SessionCachePort } from './native/sessionCache'
import { nativeExperience, type ExperiencePort } from './native/experience'
import NotificationSettings from './components/NotificationSettings'
import { ProtocolClient } from './protocol/client'
import { pairingFailureText, safeNetworkTarget } from './protocol/diagnostics'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Button, Dialog, List, NavBar, PullToRefresh, SpinLoading, Switch } from 'antd-mobile'
import { useStore } from 'zustand'
import PairingForm from './components/PairingForm'
import SessionDetail from './components/SessionDetail'
import ProjectSessionList, { type SessionListItem } from './components/ProjectSessionList'
import { PCList, PCEditor, PCConnectionFeedback, type PCFeedback, type TestPC } from './components/PCManagement'
import { readPCProfiles, writePCProfiles, replacePCIP, type PCProfiles } from './native/pcProfiles'
import { pingPCService, testPCConnection } from './session/pcConnectionTest'
import { PCPresenceCoordinator } from './session/pcPresence'
import { listRefreshMessage, listRefreshSummary, waitForListRefresh } from './session/listRefresh'
import { type PCProbeResults, groupPCs, pcIP } from './components/pcGroups'
import { LeftOutline, RightOutline } from 'antd-mobile-icons'
import PageTransition from './components/PageTransition'
import { PAGE_BACKGROUND } from './components/ui'
import type { ActionResolution, SocketFactory } from './protocol/client'
import {
  encodePairingFragment,
  parsePairingFragment,
  parsePairingInput,
  PAIRING_PAYLOAD_VERSION,
  type PairingPayload,
} from './protocol/pairing'
import { STEER_PENDING_PROTOCOL_VERSION, type PermissionMode } from './protocol/types'
import { createAppStore } from './session/appStore'
import { createInitialState, type MobileState } from './session/reducer'
import { SessionRuntimeManager } from './session/runtime'
import { observeNativeForeground } from './native/pairingLogic'
import type { NativePairingBindings } from './native/capacitorPorts'

interface AppProps {
  cache?: SessionCachePort | null
  experience?: ExperiencePort | null
  now?: () => number
  socketFactory?: SocketFactory
  native?: NativePairingBindings | null
}

const defaultSocketFactory: SocketFactory = (url) =>
  new WebSocket(url) as unknown as ReturnType<SocketFactory>
const defaultNow = () => Date.now()
const EMPTY_STATE = createInitialState()

declare const __APP_BUILD_TIME__: string

function formatBuildTime() {
  const date = new Date(__APP_BUILD_TIME__)
  const twoDigits = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${twoDigits(date.getMonth() + 1)}-${twoDigits(date.getDate())} ${twoDigits(date.getHours())}:${twoDigits(date.getMinutes())}`
}

function turnStatusOf(state: MobileState) {
  if (state.cachedAt != null) return 'unknown' as const
  if (state.pendingAction !== null) return 'waiting' as const
  const claude = [...state.messages].reverse().find((message) => message.kind === 'claude')
  if (claude === undefined || claude.kind !== 'claude') return 'idle' as const
  return claude.status === 'streaming' ? 'running' as const : claude.status === 'done' ? 'completed' as const : claude.status
}

function cancelTargetOf(state: MobileState): string | null {
  if (state.pendingAction !== null) return state.pendingAction.requestId
  const streaming = [...state.messages]
    .reverse()
    .find((message) => message.kind === 'claude' && message.status === 'streaming')
  return streaming?.kind === 'claude' ? streaming.requestId : null
}

function preventPairingPageZoom(node: HTMLDivElement | null) {
  if (!node) return
  // Cancel WebKit's multi-touch gesture without intercepting single-finger navigation.
  const preventZoom = (event: Event) => event.preventDefault()
  node.addEventListener('gesturestart', preventZoom)
  return () => node.removeEventListener('gesturestart', preventZoom)
}

function App({ cache = nativeSessionCache, now = defaultNow, socketFactory = defaultSocketFactory, native = null, experience = nativeExperience }: AppProps = {}) {
  const platform = Capacitor.getPlatform()
  const isNativeMobile = ['ios', 'android'].includes(platform)
  const [foregroundEvents] = useState(() => new EventTarget())
  const pcRemoteEnabled = true
  const remoteBack = useRef<(() => void) | null>(null)
  const [pairingComplete, setPairingComplete] = useState(false)
  const [pcRemote, setPCRemote] = useState<(PCInvitation | PCGrant) & { noticeAt?: number }>()
  const [editingPCGrant, setEditingPCGrant] = useState<PCGrant>()
  const [pushDay, setPushDay] = useState(() => Math.floor(Date.now() / 86400000))
  const [pairedComputers, setPairedComputers] = useState<PCGrant[]>([])
  const rememberComputer = useCallback((grant: PCGrant) => {
    setPairedComputers(previous => previous.some(item => item.pcId === grant.pcId)
      ? previous.map(item => item.pcId === grant.pcId ? grant : item)
      : [...previous, grant])
  }, [])
  useEffect(() => {
    if (!isNativeMobile || !pcRemoteEnabled) return
    let active = true
    void pcGrants.list().then(grants => {
      if (active) setPairedComputers(previous => [...grants.filter(item => !previous.some(current => current.pcId === item.pcId)), ...previous])
    }).catch(() => {})
    return () => { active = false }
  }, [isNativeMobile, pcRemoteEnabled])
  const [pcDirectories, setPCDirectories] = useState<Record<string, string[]>>({})
  useEffect(() => {
    if (!isNativeMobile || pcRemote) return
    let active = true
    void Promise.all(pairedComputers.map(async ({ pcId }) => {
      const cached = await readPCCatalogCache(pcId).catch(() => undefined)
      return [pcId, directoriesByActivity(cached?.catalog).map(directory => directory.path)] as const
    })).then(entries => { if (active) setPCDirectories(Object.fromEntries(entries)) })
    return () => { active = false }
  }, [isNativeMobile, pairedComputers, pcRemote])

  async function probeComputer(grant: PCGrant, signal: AbortSignal) {
    const port = new URL(grant.wsUrl).port
    const result = { sessionId: '', port, token: '' }
    const limit = networkLimit(3000)
    const started = Date.now()
    const deadline = started + limit
    try {
      const socket = await PCRemoteConnection.connect(grant, undefined, undefined, undefined, undefined, deadline)
      const close = () => socket.connection.close()
      signal.addEventListener('abort', close, { once: true })
      try {
        if (signal.aborted) return []
        const cache = isNativeMobile ? await readPCCatalogCache(grant.pcId) : { created: [] }
        if (signal.aborted) return []
        const fresh = decodePCCatalog(await socket.connection.request({ type: 'catalog', created: cache.created }, undefined, Math.max(0, deadline - Date.now())))
        if (!fresh) throw new Error('目录响应无效')
        if (signal.aborted) return []
        const refreshed = refreshedPCCache(cache, fresh)
        if (isNativeMobile) void writePCCatalogCache(grant.pcId, refreshed).catch(() => showToast('目录缓存保存失败'))
        if (!signal.aborted) setPCDirectories(previous => ({
          ...previous, [grant.pcId]: directoriesByActivity(fresh).map(directory => directory.path),
        }))
        const ok = { ...result, ok: true, reason: 'ok' as const, message: '电脑连接成功，目录已同步' }
        recordPCProbe(`pc:${grant.pcId}`, grant.wsUrl, ok, { elapsedMs: Date.now() - started, timeoutMs: limit, online: !isNetworkOffline(), stage: 'catalog' })
        return [ok]
      } finally {
        signal.removeEventListener('abort', close)
        close()
      }
    } catch (cause) {
      if (!signal.aborted) {
        const message = networkReason(cause)
        recordPCProbe(`pc:${grant.pcId}`, grant.wsUrl, {
          ...result, ok: false, reason: message.includes('超时') ? 'timeout' : 'network_error', message,
        }, {
          elapsedMs: Date.now() - started, timeoutMs: limit, online: !isNetworkOffline(), stage: 'connect', reason: describeNetworkError(cause),
        })
      }
      throw cause
    }
  }

  const pairingHome = isNativeMobile
  const preferredVersion = isNativeMobile ? STEER_PENDING_PROTOCOL_VERSION : undefined
  const [buildInfo, setBuildInfo] = useState<{ version: string; build: string; time: string } | null>(null)
  useEffect(() => {
    if (!isNativeMobile) return
    const blockContextMenu = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null
      if (target?.closest('input, textarea, [contenteditable="true"]')) return
      event.preventDefault()
    }
    document.addEventListener('contextmenu', blockContextMenu)
    return () => document.removeEventListener('contextmenu', blockContextMenu)
  }, [isNativeMobile])
  useEffect(() => {
    if (!isNativeMobile) return
    let active = true
    void CapacitorApp.getInfo().then(({ version, build }) => {
      if (active) setBuildInfo({ version, build, time: formatBuildTime() })
    }).catch(() => {})
    return () => { active = false }
  }, [isNativeMobile])
  useEffect(() => {
    presence.current?.reconcile(pairedComputers)
  }, [pairedComputers])
  useEffect(() => () => presence.current?.dispose(), [])

  const fullBuildLabel = buildInfo && `版本 ${buildInfo.version} · 构建号 ${buildInfo.build} · 构建时间 ${buildInfo.time}`
  const buildFooter = buildInfo && <small className="mobile-build-footer">
    {pairingHome ? `版本 ${buildInfo.version} · 构建时间 ${buildInfo.time}` : fullBuildLabel}
  </small>
  const [pcProfiles, setPCProfiles] = useState<PCProfiles>({})
  const [profilesReady, setProfilesReady] = useState(false)
  const [editingPC, setEditingPC] = useState<string | null>(null)
  const [pcProbeResults, setPCProbeResults] = useState<PCProbeResults>({})
  const presence = useRef<PCPresenceCoordinator | null>(null)
  if (!presence.current) presence.current = new PCPresenceCoordinator((pcId, grant, state) => {
    if (state === 'connecting') return
    const key = `catalog:${pcId}`
    const ip = new URL(grant.wsUrl).hostname
    const ok = state === 'online'
    setPCProbeResults(previous => previous[key]?.ip === ip && previous[key]?.ok === ok
      ? previous : { ...previous, [key]: { ip, ok } })
  })
  const [pcFeedback, setPCFeedback] = useState<PCFeedback | null>(null)
  const profilesRef = useRef(pcProfiles)
  profilesRef.current = pcProfiles
  useEffect(() => { let active = true; void readPCProfiles().then(value => { if (active) { setPCProfiles(value); setProfilesReady(true) } }).catch(() => showToast('电脑配置读取失败')); return () => { active = false } }, [])
  const [demoOpen, setDemoOpen] = useState(false)
  const [toast, setToast] = useState<{ message: string; id: number } | null>(null)
  const showToast = useCallback((message: string) => setToast({ message: message.includes('核对') ? message : networkToast(message), id: Date.now() }), [])
  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), 3000)
    return () => window.clearTimeout(timer)
  }, [toast])
  const debugState = useSyncExternalStore(debugLog.subscribe, debugLog.getSnapshot)
  const [appStore] = useState(() => createAppStore({ adding: pairingHome }))
  const [runtime] = useState(() => new SessionRuntimeManager(appStore, socketFactory, now, native !== null, preferredVersion))
  const [managementBusy, setManagementBusy] = useState<Record<string, boolean>>({})
  const [managementFeedback, setManagementFeedback] = useState<Record<string, string | null>>({})
  const [recentlyViewedId, setRecentlyViewedId] = useState<string | null>(null)
  const [selectedPC, setSelectedPC] = useState<string | null | undefined>(undefined)
  const [preferencesReady, setPreferencesReady] = useState(native?.preferences === undefined)
  const [preferencesReadable, setPreferencesReadable] = useState(true)
  const [pairingsRestored, setPairingsRestored] = useState(native === null)
  const preferenceWrites = useRef<Promise<void>>(Promise.resolve())
  const selectedChanged = useRef(false)
  const debugChanged = useRef(false)
  const [settingsPage, setSettingsPage] = useState<'settings' | null>(null)
  const [settingsDirection, setSettingsDirection] = useState<'forward' | 'back'>('forward')
  const [pairingFromList, setPairingFromList] = useState(false)
  const [listDirection, setListDirection] = useState<'forward' | 'back'>('back')
  const [pairingDirection, setPairingDirection] = useState<'forward' | 'back'>('forward')
  const [restoring, setRestoring] = useState(native !== null)
  const cacheWriter = useRef<SessionCacheWriter | null>(null)
  const [cacheMessage, setCacheMessage] = useState<string | null>(null)
  const listScrollY = useRef(0)
  const candidate = useRef<ProtocolClient | null>(null)
  const createdCandidateSource = useRef<string | null>(null)
  const projectPairing = useRef<{ pcId: string; cwd: string } | null>(null)
  const [projectPairingCwd, setProjectPairingCwd] = useState<string | null>(null)
  const pairingGeneration = useRef(0)
  const [pairingProgress, setPairingProgress] = useState<string | null>(null)
  const [pairingTarget, setPairingTarget] = useState<string | null>(null)
  const [pairingSaving, setPairingSaving] = useState(false)
  const pairingSavingRef = useRef(false)
  const cancelPairing = useCallback(() => {
    if (pairingSavingRef.current) return
    if (createdCandidateSource.current) {
      const source = createdCandidateSource.current
      createdCandidateSource.current = null
      setManagementBusy((state) => ({ ...state, [source]: false }))
      showToast('电脑已创建会话，但手机连接已取消，请在电脑检查后重新配对')
    }
    if (candidate.current) recordAction('cancelled')
    pairingGeneration.current++
    candidate.current?.close()
    candidate.current = null
    setPairingProgress(null)
  }, [showToast])
  useEffect(() => () => {
    pairingGeneration.current++
    candidate.current?.close()
    candidate.current = null
  }, [])

  const pairings = useStore(appStore, (state) => state.pairings)
  useEffect(() => {
    if (!native?.preferences) return
    let active = true
    void native.preferences.read().then((saved) => {
      if (!active) return
      if (!selectedChanged.current) setSelectedPC(saved.selectedPCConfigured === false ? undefined : saved.selectedPC)
      if (!debugChanged.current) debugLog.setEnabled(saved.debugEnabled)
    }).catch(() => { if (active) { setPreferencesReadable(false); showToast('设置读取失败，本次使用默认设置') } }).finally(() => { if (active) setPreferencesReady(true) })
    return () => { active = false }
  }, [native, showToast])

  useEffect(() => {
    if (!preferencesReady || restoring || !pairingsRestored) return
    const pcs = groupPCs(pairings.records)
    if (selectedPC === undefined || (selectedPC !== null && !pcs.some((pc) => pc.key === selectedPC))) {
      if (pcs.length > 0) setSelectedPC(pcs.length === 1 ? pcs[0]!.key : null)
      else if (selectedPC !== undefined) setSelectedPC(null)
      return
    }
    if (!native?.preferences || !preferencesReadable) return
    const preferences = native.preferences
    preferenceWrites.current = preferenceWrites.current.catch(() => undefined).then(() => preferences.writeSelectedPC(selectedPC)).catch(() => { showToast('电脑筛选保存失败') })
  }, [selectedPC, pairings.records, preferencesReady, preferencesReadable, restoring, pairingsRestored, native, showToast])

  useEffect(() => {
    if (!preferencesReady || !preferencesReadable || !native?.preferences) return
    const preferences = native.preferences
    const enabled = debugState.enabled
    preferenceWrites.current = preferenceWrites.current.catch(() => undefined).then(() => preferences.writeDebugEnabled(enabled)).catch(() => { showToast('调试设置保存失败') })
  }, [debugState.enabled, preferencesReady, preferencesReadable, native, showToast])
  const sessionStates = useStore(appStore, (state) => state.sessions)
  const unread = useStore(appStore, (state) => state.unread)
  const pairingInvalidBySession = useStore(appStore, (state) => state.pairingInvalid)
  const view = useStore(appStore, (state) => state.view)
  const currentSessionId = useStore(appStore, (state) => state.currentSessionId)
  const adding = useStore(appStore, (state) => state.adding)
  const pairingError = useStore(appStore, (state) => state.pairingError)
  useEffect(() => {
    if (pairingError && isNativeMobile) showToast(pairingError)
  }, [pairingError, isNativeMobile, showToast])

  useEffect(() => {
    if (native === null) return
    let active = true
    runtime.setVerifiedRouteCallback((previous, next) => {
      const current = () => {
        const record = appStore.getState().pairings.records.find((item) => item.sessionId === previous.sessionId)
        return active && record?.wsUrl === previous.wsUrl && record.pairToken === previous.pairToken && record.expiresAt === previous.expiresAt
      }
      void native.logic.updateVerifiedRoute(previous, next, now(), current).then((saved) => {
        if (saved && current()) appStore.getState().upsertPairing(next)
      }).catch(() => { if (active) appStore.getState().setPairingError('连接已恢复，但配对地址保存失败') })
    })
    return () => { active = false; runtime.setVerifiedRouteCallback(null) }
  }, [appStore, native, now, runtime])

  runtime.resolveRoute = payload => {
    const group = groupPCs(appStore.getState().pairings.records).find(pc => pc.sessions.some(s => s.sessionId === payload.sessionId))
    const profile = group && profilesRef.current[group.key]
    return profile ? { ...payload, wsUrl: replacePCIP(payload.wsUrl, profile.ip) } : payload
  }
  const sessions = useMemo<SessionListItem[]>(() => groupPCs(pairings.records).flatMap(pc => pc.sessions.map(record => ({
    ...record,
    localPCKey: pc.key,
    ...(pcProfiles[pc.key] ? { pcName: pcProfiles[pc.key]!.name, wsUrl: record.wsUrl ? replacePCIP(record.wsUrl, pcProfiles[pc.key]!.ip) : `ws://${pcProfiles[pc.key]!.ip}:7330/session/v1` } : {}),
    runtimeState: sessionStates[record.sessionId], unread: unread[record.sessionId] ?? false,
  }))), [pairings, sessionStates, unread, pcProfiles])
  useEffect(() => {
    if (!profilesReady || restoring || Object.keys(pcProfiles).length === 0) return
    for (const record of appStore.getState().pairings.records) {
      if (record.pairToken && Date.parse(record.expiresAt) > now()) runtime.ensureConnected({ ...record, version: PAIRING_PAYLOAD_VERSION })
    }
  }, [pcProfiles, profilesReady, restoring, runtime, appStore, now])
  const testPC: TestPC = async (pc, ip, signal) => {
    try {
      const result = await testPCConnection(ip, signal)
      if (!signal.aborted) recordPCProbe(pc.key, replacePCIP('http://127.0.0.1:7330/healthz', ip), result)
      return [result]
    }
    catch { return [{ sessionId: '', ok: false, port: '', token: '', message: '请输入有效 IP 地址' }] }
  }

  const openPairing = useCallback(async (payload: PairingPayload, createdSource?: string) => {
    if (pairingSavingRef.current) return
    cancelPairing()
    createdCandidateSource.current = createdSource ?? null
    const generation = ++pairingGeneration.current
    appStore.getState().setPairingError(null)
    if (!createdSource) {
      appStore.getState().showList()
      appStore.getState().setAdding(true)
      setSettingsPage(null)
      window.location.hash = ''
    }
    recordAction('pairing')
    setPairingTarget(safeNetworkTarget(payload.wsUrl))
    const client = new ProtocolClient(payload, socketFactory, preferredVersion)
    candidate.current = client
    const bufferedEvents: import('./protocol/client').ClientEvent[] = []
    const current = () => generation === pairingGeneration.current && candidate.current === client
    client.onClose = () => {
      if (!current()) return
      candidate.current = null
      const diagnostic = client.lastDiagnostic
      const message = pairingFailureText(diagnostic?.stage, diagnostic?.code, payload.wsUrl)
      if (createdSource) {
        createdCandidateSource.current = null
        setManagementBusy((state) => ({ ...state, [createdSource]: false }))
        showToast('电脑已创建会话，但手机连接失败，请在电脑检查后重新配对')
      } else {
        appStore.getState().setPairingError(message)
      }
      setPairingProgress(null)
    }
    client.onEvent = (event) => {
      if (!current()) return
      if (event.kind === 'connectionStateChanged') {
        setPairingProgress(event.connection === 'connecting' ? '正在连接 PC…' : event.connection === 'authenticating' ? '正在验证配对…' : '正在同步会话…')
      }
      if (pairingSavingRef.current) {
        if (bufferedEvents.length >= 64) {
          client.close()
          if (!createdSource) appStore.getState().setPairingError('保存期间收到过多事件，请重试连接')
        } else bufferedEvents.push(event)
        return
      }
      if (event.kind !== 'snapshot') return
      const target = createdSource ? null : projectPairing.current
      if (target && (payload.pcId !== target.pcId || event.snapshot.projectCwd !== target.cwd)) {
        candidate.current = null
        client.close()
        setPairingProgress(null)
        appStore.getState().setPairingError(!payload.pcId || !event.snapshot.projectCwd ? '无法验证电脑或工作目录，请重新扫码' : payload.pcId !== target.pcId ? '电脑不匹配，请扫描目标电脑的配对码' : pairingHome ? '工作目录不匹配，请扫描目标目录的配对码' : `工作目录不匹配：期望 ${target.cwd}，实际 ${event.snapshot.projectCwd}`)
        return
      }
      pairingSavingRef.current = true
      setPairingSaving(true)
      setPairingProgress('连接验证成功，正在保存配对…')
      void (async () => {
        try {
          if (native !== null) {
            const saved = await native.logic.saveScanned(JSON.stringify(payload), now(), () => current() && client.isReady() && client.connectionState() === 'connected')
            if (!saved.ok) throw new Error('save failed')
          }
          if (!current() || client.connectionState() !== 'connected') return
          recordAction('saved')
          appStore.getState().upsertPairing(payload)
          setSelectedPC((current) => {
            if (current == null) return current
            const group = groupPCs(appStore.getState().pairings.records).find((pc) => pc.sessions.some((session) => session.sessionId === payload.sessionId))
            return group?.key ?? current
          })
          runtime.adoptVerified(payload, client, event.snapshot, bufferedEvents)
          projectPairing.current = null
          setProjectPairingCwd(null)
          candidate.current = null
          appStore.getState().openDetail(payload.sessionId)
          if (createdSource) { createdCandidateSource.current = null; setManagementBusy((state) => ({ ...state, [createdSource]: false })) }
          setPairingProgress(null)
          window.location.hash = native === null ? `#pair=${encodePairingFragment(payload)}` : ''
        } catch {
          recordAction('save_failed')
          if (current()) {
            client.close()
            candidate.current = null
            setPairingProgress(null)
            if (createdSource) {
              createdCandidateSource.current = null
              setManagementBusy((state) => ({ ...state, [createdSource]: false }))
              showToast('电脑已创建会话，但手机保存失败，请在电脑检查后重新配对')
            } else {
              appStore.getState().setPairingError('配对保存失败或连接已断开，请重试')
            }
          }
        } finally {
          pairingSavingRef.current = false
          setPairingSaving(false)
        }
      })()
    }
    client.connect()
  }, [appStore, runtime, native, now, socketFactory, cancelPairing, showToast, pairingHome, preferredVersion])

  useEffect(() => {
    runtime.setManagementCallbacks((payload, sourceId) => {
      const source = appStore.getState().pairings.records.find((record) => record.sessionId === sourceId)
      if (candidate.current || pairingSavingRef.current) {
        setManagementBusy((current) => ({ ...current, [sourceId]: false }))
        showToast('电脑已创建会话，但手机正在配对其他会话，请在电脑检查后重新配对')
        return
      }
      try {
        if (!source || (source.pcId && payload.pcId && source.pcId !== payload.pcId)) throw new Error('identity mismatch')
        const origin = new URL(source.wsUrl)
        const target = new URL(payload.wsUrl)
        if (origin.protocol !== target.protocol) throw new Error('scheme mismatch')
        target.hostname = origin.hostname
        void openPairing({ ...payload, wsUrl: target.toString() }, sourceId)
      } catch {
        setManagementBusy((current) => ({ ...current, [sourceId]: false }))
        showToast('电脑已创建会话，但无法验证连接地址，请在电脑检查后重新配对')
      }
    }, (sessionId, operation, accepted, code) => {
      if (!(accepted && operation === 'create_session')) setManagementBusy((current) => ({ ...current, [sessionId]: false }))
      const text = accepted
        ? (operation === 'stop_session' ? 'Claude 会话已终止；配对入口仍保留' : null)
        : code === 'result_unknown' ? '连接已断开或请求超时，请先在电脑端核对操作结果'
        : code === 'session_capacity' ? '远程会话已达上限，请在电脑端关闭一个远程服务后重试'
        : code === 'create_rate_limited' ? '新建太频繁，请稍后重试'
        : code === 'session_unavailable' ? '来源会话已不可用，请在电脑端检查会话的远程服务'
        : operation === 'create_session' ? '电脑端未能新建会话，请在电脑端检查远程服务，或在该目录启动配对后扫码'
        : '操作失败，请重试'
      setManagementFeedback((current) => ({ ...current, [sessionId]: text }))
      if (!accepted && text) showToast(text)
    })
    return () => {
      runtime.setManagementCallbacks(null, null)
    }
  }, [runtime, openPairing, showToast, appStore])

  const submitJson = useCallback((json: string) => {
    try {
      const invitation = parsePCInvitation(json, now())
      if (invitation) {
        appStore.getState().setPairingError(null)
        if (pcRemoteEnabled) setPCRemote(invitation)
        else appStore.getState().setPairingError('当前客户端暂未开放 PC 级配对')
        return
      }
    } catch {
      appStore.getState().setPairingError('电脑配对码无效或已过期')
      return
    }
    const result = parsePairingInput(json, now())
    if (!result.ok) {
      appStore.getState().setPairingError(result.error)
      return
    }
    void openPairing(result.value)
  }, [appStore, now, openPairing, pcRemoteEnabled])

  useEffect(() => {
    if (native !== null && restoring) return
    if (window.location.hash === '') return
    const fragment = window.location.hash
    if (native !== null) window.location.hash = ''
    const result = parsePairingFragment(fragment, now())
    if (!result.ok) {
      appStore.getState().setPairingError(result.error)
      return
    }
    void openPairing(result.value)
  }, [appStore, now, openPairing, native, restoring])

  useEffect(() => {
    if (native === null) return
    let active = true
    void native.logic.restore(now()).then(async (restored) => {
      // Restore display files before opening any sockets; live snapshots always win.
      if (cache !== null) await Promise.all([...restored.available.map((item) => item.metadata), ...restored.needsPairing].map(async (record) => {
        try {
          const { data } = await cache.readSessionCache({ sessionId: record.sessionId })
          const cached = decodeSessionCache(data, record.sessionId, now())
          if (active && cached) appStore.getState().restoreCachedSession(record.sessionId, cached)
        } catch { if (active) setCacheMessage('本地消息缓存暂不可用，仍可连接 PC') }
      }))
      if (!active) return
      for (const { payload, metadata } of restored.available) {
        if (appStore.getState().pairings.records.some((item) => item.sessionId === metadata.sessionId)) continue
        appStore.getState().restorePairing(metadata, payload)
        runtime.ensureConnected(payload)
      }
      for (const metadata of restored.needsPairing) {
        if (appStore.getState().pairings.records.some((item) => item.sessionId === metadata.sessionId)) continue
        appStore.getState().restorePairing(metadata)
      }
      setPairingsRestored(true)
    }).catch(() => {
      if (active) appStore.getState().setPairingError('原生配对存储暂不可用')
    }).finally(() => {
      if (active) setRestoring(false)
    })
    return () => { active = false }
  }, [appStore, runtime, native, cache, now, isNativeMobile])

  useEffect(() => {
    if (cache === null || native === null || restoring) return
    const writer = new SessionCacheWriter(appStore, cache, now, () => setCacheMessage('本地消息缓存暂不可用，仍可连接 PC'))
    cacheWriter.current = writer
    const flush = () => { if (document.visibilityState !== 'visible') void writer.flush() }
    document.addEventListener('visibilitychange', flush)
    window.addEventListener('pagehide', flush)
    return () => {
      document.removeEventListener('visibilitychange', flush)
      window.removeEventListener('pagehide', flush)
      writer.dispose()
      if (cacheWriter.current === writer) cacheWriter.current = null
    }
  }, [appStore, cache, native, now, restoring, isNativeMobile])

  useEffect(() => {
    if (native === null) return
    const dispose = observeNativeForeground(native.appState, () => appStore.getState().pairings.records
      .filter((record) => record.pairToken !== '')
      .map((record) => ({
        version: PAIRING_PAYLOAD_VERSION, wsUrl: record.wsUrl, sessionId: record.sessionId,
        pairToken: record.pairToken, expiresAt: record.expiresAt,
        ...(record.capabilities === undefined ? {} : { capabilities: record.capabilities }),
        ...(record.pcId === undefined ? {} : { pcId: record.pcId }),
        ...(record.pcName === undefined ? {} : { pcName: record.pcName }),
      })), now, (plan) => {
      setPushDay(Math.floor(Date.now() / 86400000))
      foregroundEvents.dispatchEvent(new Event('resume'))
      for (const sessionId of plan.needsPairingSessionIds) {
        runtime.closeSession(sessionId)
        appStore.getState().markPairingStatus(sessionId, 'needsPairing')
        appStore.getState().setPairingInvalid(sessionId, true)
      }
      runtime.refreshConnectionStates()
    })
    const disposeBackground = native.appState.onBackground?.(() => {
      foregroundEvents.dispatchEvent(new Event('pause'))
    })
    return () => { dispose(); disposeBackground?.() }
  }, [appStore, runtime, native, now, foregroundEvents])

  useEffect(() => {
    if (native === null) return
    const observed = new Map<string, number | null>()
    return appStore.subscribe((state) => {
      for (const record of state.pairings.records) {
        const previous = observed.get(record.sessionId)
        if (record.lastConnectedAt !== null && previous !== undefined && previous !== record.lastConnectedAt) {
          void native.logic.markConnected(record.sessionId, record.lastConnectedAt).catch(() => {
            appStore.getState().setPairingError('原生配对存储暂不可用')
          })
        }
        observed.set(record.sessionId, record.lastConnectedAt)
      }
    })
  }, [appStore, native])

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') runtime.refreshConnectionStates()
    }
    const handleOffline = () => runtime.networkOffline()
    const handleOnline = () => runtime.refreshConnectionStates()
    window.addEventListener('offline', handleOffline)
    window.addEventListener('online', handleOnline)
    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => {
      window.removeEventListener('offline', handleOffline)
      window.removeEventListener('online', handleOnline)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      runtime.closeAll()
    }
  }, [runtime])

  const currentState = currentSessionId === null
    ? EMPTY_STATE
    : sessionStates[currentSessionId] ?? EMPTY_STATE
  const currentRecord = currentSessionId === null
    ? undefined
    : pairings.records.find((record) => record.sessionId === currentSessionId)
  const turnStatus = useMemo(() => turnStatusOf(currentState), [currentState])
  const cancelTarget = useMemo(() => cancelTargetOf(currentState), [currentState])

  const backToList = useCallback(() => {
    setListDirection('back')
    setSettingsPage(null)
    const viewed = appStore.getState().currentSessionId
    if (viewed !== null) setRecentlyViewedId(viewed)
    appStore.getState().showList()
    window.location.hash = ''
  }, [appStore])

  const openSession = useCallback((sessionId: string) => {
    const listPage = document.querySelector<HTMLElement>('[data-mobile-page-active="true"][data-mobile-page="list"] .session-list-scroll')
    if (listPage !== null) listScrollY.current = listPage.scrollTop
    const record = appStore.getState().pairings.records.find((item) => item.sessionId === sessionId)
    if (record === undefined) return
    if ((record.status === 'needsPairing' || record.pairToken === '') && !appStore.getState().sessions[sessionId]?.cachedAt) {
      setPairingFromList(appStore.getState().view === 'list' && !appStore.getState().adding)
      setPairingDirection('forward')
      appStore.getState().setAdding(true)
      appStore.getState().setPairingError('请重新扫码或输入此会话的配对信息')
      return
    }
    const payload: PairingPayload = {
      version: PAIRING_PAYLOAD_VERSION,
      wsUrl: record.wsUrl,
      sessionId: record.sessionId,
      pairToken: record.pairToken,
      expiresAt: record.expiresAt,
      ...(record.capabilities === undefined ? {} : { capabilities: [...record.capabilities] }),
      ...(record.pcId === undefined ? {} : { pcId: record.pcId }),
      ...(record.pcName === undefined ? {} : { pcName: record.pcName }),
    }
    if (pairingHome) {
      cancelPairing()
      setDemoOpen(false)
      setEditingPC(null)
      setSettingsPage(null)
      projectPairing.current = null
      setProjectPairingCwd(null)
      setPairingTarget(null)
    }
    appStore.getState().openDetail(sessionId)
    if (record.status !== 'needsPairing' && record.pairToken !== '') runtime.ensureConnected(payload)
    if (native === null) window.location.hash = `#pair=${encodePairingFragment(payload)}`
  }, [appStore, runtime, native, pairingHome, cancelPairing])

  const removePairing = useCallback(async (sessionId: string): Promise<boolean> => {
    if (native !== null) {
      try { await native.logic.remove(sessionId) } catch {
        appStore.getState().setPairingError('原生配对存储暂不可用')
        return false
      }
    }
    runtime.closeSession(sessionId)
    if (experience !== null) await experience.clearNotifications({ sessionId }).catch(() => undefined)
    appStore.getState().removePairing(sessionId)
    return true
  }, [appStore, runtime, native, experience])

  useEffect(() => {
    if (experience?.syncPushSessions === undefined || restoring) return
    const sessions = pairings.records.filter((record) => !pairingInvalidBySession[record.sessionId] && Date.parse(record.expiresAt) > now())
      .map(({ sessionId, pairToken, expiresAt }) => ({ sessionId, pairToken, expiresAt }))
    const expiresAt = new Date((pushDay + 29) * 86400000).toISOString()
    for (const pc of pairedComputers) sessions.push({ sessionId: 'pc:' + pc.deviceId, pairToken: pc.token, expiresAt })
    void experience.syncPushSessions({ sessions, viewedSession: view === 'detail' ? currentSessionId ?? '' : '' }).catch(() => undefined)
  }, [experience, restoring, pairings, pairingInvalidBySession, view, currentSessionId, now, pairedComputers, pushDay])

  useEffect(() => {
    if (experience === null || restoring) return
    runtime.setReminderCallbacks(
      (sessionId, seq, kind) => { void experience.notify({ sessionId, seq, kind }).catch(() => undefined) },
      () => document.visibilityState === 'visible' && appStore.getState().view === 'detail' ? appStore.getState().currentSessionId : null,
    )
    let disposed = false
    const listener = experience.addListener('notificationOpened', ({ sessionId }) => {
      if (!disposed) {
        if (sessionId.startsWith('pc:')) {
          void pcGrants.list().then(items => {
            const target = items.find(pc => 'pc:' + pc.deviceId === sessionId)
            if (target) setPCRemote({ ...target, noticeAt: Date.now() })
          }).catch(() => undefined)
        } else openSession(sessionId)
        void experience.clearNotifications({ sessionId }).catch(() => undefined)
      }
    }).catch(() => null)
    return () => {
      disposed = true
      runtime.setReminderCallbacks(null)
      void listener.then((handle) => handle?.remove()).catch(() => undefined)
    }
  }, [experience, runtime, appStore, openSession, restoring])

  const pageKey = view === 'detail' && currentRecord !== undefined && currentSessionId !== null
    ? `detail:${currentSessionId}`
    : editingPC ? 'pc-edit' : restoring ? 'restoring' : settingsPage ?? (adding || sessions.length === 0 ? 'pairing' : 'list')
  const presenceActive = isNativeMobile && !demoOpen && (pcRemote === undefined && pageKey === 'pairing' && settingsPage === null && editingPCGrant === undefined)
  useEffect(() => {
    const update = () => presence.current?.setActive(presenceActive && document.visibilityState === 'visible')
    const pause = () => presence.current?.setActive(false)
    const resume = () => presence.current?.setActive(presenceActive)
    update()
    const offline = () => presence.current?.networkChanged(false)
    const online = () => presence.current?.networkChanged(true)
    document.addEventListener('visibilitychange', update)
    window.addEventListener('offline', offline)
    window.addEventListener('online', online)
    if (native !== null) {
      foregroundEvents.addEventListener('pause', pause)
      foregroundEvents.addEventListener('resume', resume)
    }
    return () => {
      document.removeEventListener('visibilitychange', update)
      window.removeEventListener('offline', offline)
      window.removeEventListener('online', online)
      if (native !== null) {
        foregroundEvents.removeEventListener('pause', pause)
        foregroundEvents.removeEventListener('resume', resume)
      }
    }
  }, [presenceActive, native, foregroundEvents])

  const previousPage = useRef(pageKey)
  const listRefreshController = useRef<AbortController | null>(null)
  useEffect(() => () => { listRefreshController.current?.abort(); listRefreshController.current = null }, [pageKey])
  const listTargets = useRef({ sessions, selectedPC })
  listTargets.current = { sessions, selectedPC }
  const refreshList = useCallback(async (signal: AbortSignal) => {
    const { sessions: currentSessions, selectedPC: currentPC } = listTargets.current
    const pcs = groupPCs(currentSessions).filter(pc => currentPC == null || pc.key === currentPC)
    const sessionIds = pcs.flatMap(pc => pc.sessions.map(session => session.sessionId))
    runtime.refreshConnectionStates()
    const [results] = await Promise.all([Promise.all(pcs.map(async pc => ({ pc, result: (await testPC(pc, pcIP(pc), signal))[0] ?? null }))), new Promise(resolve => window.setTimeout(resolve, 700)), waitForListRefresh(appStore, sessionIds, signal)])
    if (signal.aborted) return
    setPCProbeResults(current => {
      const next = { ...current }
      for (const { pc, result } of results) next[pc.key] = { ip: pcIP(pc), ok: result?.ok === true }
      return next
    })
    const summary = listRefreshSummary(appStore, sessionIds)
    if (summary.pending || summary.disconnected) showToast(listRefreshMessage(summary))
  }, [appStore, runtime, showToast])
  useEffect(() => {
    const previous = previousPage.current
    previousPage.current = pageKey
    if (!isNativeMobile || pageKey !== 'list' || previous !== 'pairing') return
    listScrollY.current = 0
    const page = document.querySelector<HTMLElement>('[data-mobile-page-active="true"][data-mobile-page="list"] .session-list-scroll')
    if (page) page.scrollTop = 0
    const controller = new AbortController()
    listRefreshController.current?.abort()
    listRefreshController.current = controller
    void refreshList(controller.signal)
    return () => { controller.abort() }
  }, [pageKey, refreshList, isNativeMobile])

  useLayoutEffect(() => {
    if (pageKey !== 'list') return
    const page = document.querySelector<HTMLElement>('[data-mobile-page-active="true"][data-mobile-page="list"] .session-list-scroll')
    if (page !== null) page.scrollTop = listScrollY.current
  }, [pageKey])

  const showPairingPage = (fromList = true) => {
    setPairingFromList(fromList)
    setPairingDirection(fromList ? 'forward' : 'back')
    projectPairing.current = null
    setProjectPairingCwd(null)
    setPairingTarget(null)
    appStore.getState().setAdding(true)
    appStore.getState().setPairingError(null)
  }

  const goHome = () => {
    if (pairingSavingRef.current) return
    cancelPairing()
    backToList()
    setDemoOpen(false)
    setEditingPC(null)
    setPCFeedback(null)
    showPairingPage(false)
  }
  const returnFromPairing = () => {
    if (pairingSavingRef.current) return
    cancelPairing()
    projectPairing.current = null
    setProjectPairingCwd(null)
    setPairingTarget(null)
    setPairingFromList(false)
    backToList()
  }
  const canReturnFromPairing = sessions.length > 0 && (!pairingHome || pairingFromList)
  const closePCEditor = () => { setListDirection('back'); setPairingDirection('back'); setEditingPC(null) }
  const targetPCId = projectPairing.current?.pcId
  const pairingPCName = targetPCId ? groupPCs(sessions).find(pc => pc.sessions.some(session => session.pcId === targetPCId))?.label : undefined
  const homeButton = pairingHome ? <HomeButton onClick={goHome} /> : undefined
  const loadToolDetail = useCallback((requestId: string, toolUseId: string, signal: AbortSignal) => {
    if (currentSessionId === null) return Promise.reject(new Error('请先连接电脑'))
    return runtime.getToolDetail(currentSessionId, requestId, toolUseId, signal)
  }, [currentSessionId, runtime])

  useEffect(() => {
    if (Capacitor.getPlatform() !== 'android') return
    let disposed = false
    const listener = CapacitorApp.addListener('backButton', () => {
      if (disposed) return
      const activityBack = document.querySelector<HTMLButtonElement>(
        '.tool-detail-page__back, .mobile-drawer--entered:not([inert]) [data-activity-drawer-close]',
      )
      if (activityBack) { activityBack.click(); return }
      // Do not navigate behind a modal or treat an approval dismissal as cancellation.
      if (document.querySelector('.mobile-drawer--entered, .debug-overlay, .adm-popup, [role="dialog"]')) return
      if (pcRemote) { remoteBack.current?.(); return }
      if (editingPC) { closePCEditor(); return }
      if (demoOpen) { setDemoOpen(false); return }
      if (pageKey.startsWith('detail:')) { backToList(); return }
      if (settingsPage === 'settings') { setPairingDirection('back'); setSettingsPage(null); return }
      if (pageKey === 'list') { goHome(); return }
      if (pageKey === 'pairing' && canReturnFromPairing) returnFromPairing()
    }).catch(() => null)
    return () => { disposed = true; void listener.then((handle) => handle?.remove()) }
  }, [pageKey, demoOpen, editingPC, settingsPage, backToList, goHome, canReturnFromPairing, returnFromPairing, pcRemote])

  let pageContent
  if (pageKey.startsWith('detail:') && currentRecord !== undefined && currentSessionId !== null) {
    pageContent = (
      <>
      {pairingError !== null && <div role="alert" style={{ padding: 12, color: '#b00' }}>{pairingError}</div>}
      <SessionDetail
        key={currentSessionId}
        experience={experience}
        record={currentRecord}
        state={currentState}
        loadToolDetail={isNativeMobile ? loadToolDetail : undefined}
        turnStatus={turnStatus}
        pairingInvalid={pairingInvalidBySession[currentSessionId] ?? false}
        canRetryPairing={currentRecord.pairToken !== '' && Date.parse(currentRecord.expiresAt) > now()}
        cancelTarget={cancelTarget}
        onBack={backToList}
        onHome={pairingHome ? goHome : undefined}
        onReconnect={() => {
          if (currentRecord.pairToken !== '' && Date.parse(currentRecord.expiresAt) > now()) runtime.reconnect(currentSessionId)
        }}
        onSendAttachments={(text, attachments) => runtime.sendAttachments(currentSessionId, text, attachments)}
        onSend={(text) => { runtime.sendText(currentSessionId, text) }}
        onPermissionModeChange={(permissionMode: PermissionMode) => {
          runtime.setPermissionMode(currentSessionId, permissionMode)
        }}
        onResolveAction={(resolution: ActionResolution) => runtime.resolveAction(currentSessionId, resolution)}
        onCancelTurn={(requestId) => runtime.cancelTurn(currentSessionId, requestId)}
        onCancelQueued={(requestId) => runtime.cancelQueued(currentSessionId, requestId)}
        onSteerQueued={(requestId) => runtime.steerQueued(currentSessionId, requestId)}
        managementBusy={managementBusy[currentSessionId] ?? false}
        managementFeedback={managementFeedback[currentSessionId] ?? null}
      />
      </>
    )
  } else if (editingPC && groupPCs(sessions).some(pc => pc.key === editingPC)) {
    const pc = groupPCs(sessions).find(pc => pc.key === editingPC)!
    pageContent = <PCEditor homeButton={homeButton} compactFeedback={isNativeMobile} key={editingPC} pc={pc} onBack={closePCEditor} onTest={testPC} onSave={async profile => {
      const next = { ...pcProfiles, [pc.key]: profile }
      await writePCProfiles(next)
      profilesRef.current = next
      setPCProfiles(next)
      closePCEditor()
      appStore.getState().setPairingError(null)
    }}/>
  } else if (restoring) {
    pageContent = <div className="mobile-safe-area-content" style={{ minHeight: '100vh', background: PAGE_BACKGROUND }}>正在恢复已配对会话…</div>
  } else if ((adding && settingsPage === null) || (sessions.length === 0 && settingsPage === null)) {
    pageContent = (
      <div ref={isNativeMobile ? preventPairingPageZoom : undefined} className={`mobile-entry-page${isNativeMobile ? ' mobile-entry-page--native' : ''}${isNativeMobile ? ' native-mobile' : ''}${pairingHome ? ' mobile-entry-page--home' : ''}${isNativeMobile ? ' mobile-entry-page--revised-home' : ''}`} style={{ background: PAGE_BACKGROUND }}>
        <div className="mobile-safe-area-header">
          <NavBar
            className={pairingHome ? 'mobile-home-nav' : undefined}
            back={canReturnFromPairing ? '' : null}
            left={pairingHome && !canReturnFromPairing ? <img className="mobile-home-logo" src={appLogo} alt="" /> : undefined}
            backIcon={<LeftOutline aria-label="返回" fontSize={24} />}
            right={<button type="button" aria-label="设置" className={pairingHome ? "mobile-icon-button mobile-home-settings" : "mobile-settings-button"} onClick={() => { if (pairingSavingRef.current) return; cancelPairing(); appStore.getState().setPairingError(null); setSettingsDirection('forward'); setSettingsPage('settings') }}><SessionIcon name="settings" size="1.05em" />设置</button>}
            onBack={returnFromPairing}
          >
            {appDisplayName}
          </NavBar>
        </div>

        {projectPairingCwd && !['ios', 'android'].includes(Capacitor.getPlatform()) && <p>请扫描目标电脑和目录下新会话的配对码：{projectPairingCwd}</p>}
        <PairingForm onPCPair={isNativeMobile ? setPCRemote : undefined} pairedComputers={pairedComputers} revisedHome={isNativeMobile} onDismissPCFeedback={() => setPCFeedback(null)} compactPaths={pairingHome} pcFeedback={<PCConnectionFeedback feedback={pcFeedback} autoOpen={!isNativeMobile}/>} pcList={<PCList foregroundEvents={native ? foregroundEvents : undefined} catalogComputers={pairedComputers.map(grant => ({
          id: grant.pcId,
          name: grant.displayName || grant.pcName,
          address: new URL(grant.wsUrl).hostname,
          directories: pcDirectories[grant.pcId] ?? [],
          open: () => setPCRemote(grant),
          test: signal => probeComputer(grant, signal),
          ping: signal => pingPCService(grant.wsUrl, grant.pcId, signal).then(result => [result]),
          edit: isNativeMobile ? () => setEditingPCGrant(grant) : undefined,
          remove: isNativeMobile ? async () => {
            try {
              await pcGrants.remove(grant.pcId)
              setPairedComputers(previous => previous.filter(item => item.pcId !== grant.pcId))
              await removePCCatalogCache(grant.pcId)
            } catch { showToast('电脑配对清理失败') }
          } : undefined,
        }))} onProbeSuccess={key => {
          if (!key.startsWith('catalog:')) return
          const grant = pairedComputers.find(item => item.pcId === key.slice('catalog:'.length))
          if (grant) presence.current?.activate(grant)
        }} onProbeFailure={key => {
          if (!key.startsWith('catalog:')) return
          presence.current?.deactivate(key.slice('catalog:'.length))
        }} probeResults={pcProbeResults} onProbeResultsChange={setPCProbeResults} pressOnly={isNativeMobile} selectedPC={selectedPC} revisedHome={isNativeMobile} pairingHome={pairingHome} refreshOnEntry={isNativeMobile} onFeedback={setPCFeedback} sessions={sessions} disabled={!profilesReady || pairingProgress !== null || pairingSaving} onTest={testPC} onEdit={key => { setPairingDirection('back'); setEditingPC(key) }} onSelect={pc => { setListDirection(pairingHome && !pairingFromList ? 'forward' : 'back'); setPairingFromList(false); cancelPairing(); selectedChanged.current = true; setSelectedPC(pc); projectPairing.current = null; setProjectPairingCwd(null); setPairingTarget(null); appStore.getState().setAdding(false); appStore.getState().setPairingError(null) }} onRemove={async pc => {
          for (const record of pc.sessions) { if (!await removePairing(record.sessionId)) return }
          setPCProbeResults(current => {
            const next = { ...current }
            delete next[pc.key]
            return next
          })
          const next = { ...pcProfiles }; delete next[pc.key]
          try { await writePCProfiles(next); setPCProfiles(next) } catch { showToast('电脑配置清理失败') }
        }}/>} projectCwd={projectPairingCwd} projectPC={pairingHome ? pairingPCName : undefined} onDismissError={() => appStore.getState().setPairingError(null)} iosDesign={isNativeMobile} target={pairingTarget} initialError={pairingError} progress={pairingProgress} saving={pairingSaving} onCancel={cancelPairing} onSubmit={submitJson} onScan={native === null ? undefined : () => {
          recordAction('scan')
          const generation = ++pairingGeneration.current
          setPairingProgress('正在扫码…')
          void native.scanner.scan().then((input) => {
            if (generation !== pairingGeneration.current) return
            setPairingProgress(null)
            if (input !== null) submitJson(input.trim())
          }).catch(() => {
            if (generation !== pairingGeneration.current) return
            setPairingProgress(null)
            recordAction('scan_failed')
            appStore.getState().setPairingError('扫码暂不可用，请检查相机权限')
          })
        }} />
        {buildInfo && <footer className="mobile-entry-page__build">{buildFooter}</footer>}
      </div>
    )
  } else if (settingsPage === 'settings') {
    pageContent = <div className="mobile-settings-page" style={{ background: PAGE_BACKGROUND }}>
      <div className="mobile-safe-area-header"><NavBar right={homeButton} back="" backIcon={<LeftOutline aria-label="返回" fontSize={24} />} onBack={() => { setPairingDirection('back'); setSettingsPage(null) }}>设置</NavBar></div>
      <div className="mobile-settings-content">
      <List><List.Item prefix={<SessionIcon name="demo" size="1.15em" style={{ color: "var(--detail-text)" }} />} arrowIcon={<RightOutline />} onClick={() => setDemoOpen(true)}>体验演示（无需连接电脑）</List.Item></List>
      <List header="调试">
        <List.Item className="mobile-settings-debug" description="开启后显示悬浮按钮。日志始终在本次运行中记录，最多保留 200 条；退出 App 后清除。">
          <div className="mobile-settings-debug__header">
            <span>调试日志</span>
            <Switch aria-label="调试日志开关" checked={debugState.enabled} onChange={(enabled) => { debugChanged.current = true; debugLog.setEnabled(enabled) }} />
          </div>
        </List.Item>
      </List>
      <List header="本地保存说明">
        <List.Item description={
          platform === 'ios'
            ? '配对信息保存在本机钥匙串，重启自动恢复；移除后同步清除。'
            : platform === 'android'
              ? '配对信息加密保存在本机，重启自动恢复；移除后同步清除。'
              : '仅保存在当前页面内存，关闭或刷新后需重新连接。'
        }>配对与设备</List.Item>
        <List.Item description={
          platform === 'ios' || platform === 'android'
            ? '本地缓存最近 30 天消息与目录供重启快速预览，不保存图片原件，不支持离线发送。'
            : '仅保存在当前页面内存，关闭后不保留离线缓存。'
        }>消息与状态</List.Item>
        {cache !== null && <List.Item arrow={false} prefix={<SessionIcon name="clear" size="1.15em" style={{ color: "var(--detail-text)" }} />} description={cacheMessage !== null ? <span role="status">{cacheMessage}</span> : undefined} extra={<Button color="primary" fill="none" size="small" onClick={async () => {
          if (!await Dialog.confirm({ content: '确认清除本地离线缓存？', confirmText: '清除', cancelText: '取消' })) return
          void cacheWriter.current?.clear().then(() => setCacheMessage('离线缓存已清除；当前页面内容仍可继续使用')).catch(() => setCacheMessage('清除缓存失败，请重试'))
        }}>清除</Button>}>清除离线缓存</List.Item>}
      </List>
      {experience !== null && <NotificationSettings port={experience} />}
      {buildInfo && <List><List.Item description={fullBuildLabel}>关于</List.Item></List>}
      </div>
    </div>
  } else {
    pageContent = (
    <div className={`session-list-page${isNativeMobile ? " session-list-page--native" : ""}`}>
      <div className="mobile-safe-area-header">
        <NavBar className={pairingHome ? "mobile-home-nav" : undefined} back={pairingHome ? "" : null} backIcon={pairingHome ? <LeftOutline aria-label="返回" fontSize={24} /> : undefined} onBack={pairingHome ? goHome : undefined} right={homeButton ?? <button className="mobile-settings-button" onClick={() => { setSettingsDirection('forward'); setSettingsPage('settings') }}><SessionIcon name="settings" size="1.05em" />设置</button>}>{appDisplayName}</NavBar>
      </div>
      <div className="session-list-scroll" onScroll={(event) => { listScrollY.current = event.currentTarget.scrollTop }}>
      <PullToRefresh completeDelay={0} renderText={() => <span role="status" aria-label="刷新连接状态"><SpinLoading color="primary" /></span>} onRefresh={() => { listRefreshController.current?.abort(); const controller = new AbortController(); listRefreshController.current = controller; return refreshList(controller.signal) }}>
      {pairingError !== null && <div role="alert" style={{ padding: 12, color: '#b00' }}>{pairingError}</div>}
      <ProjectSessionList
        sessions={sessions}
        pcProbeResults={pcProbeResults}
        onEditPC={isNativeMobile ? key => setEditingPC(key) : undefined}
        compactPCHeader={isNativeMobile}
        revisedLayout={pairingHome}
        hideHeadingArrow={isNativeMobile}
        recentlyViewedId={recentlyViewedId}
        selectedPC={selectedPC ?? null}
        managementBusy={managementBusy}
        managementFeedback={managementFeedback}
        onCreate={(sessionId) => {
          const result = runtime.createSession(sessionId)
          if (result.ok) {
            setManagementBusy((current) => ({ ...current, [sessionId]: true }))
            setManagementFeedback((current) => ({ ...current, [sessionId]: null }))
          } else {
            const message = result.reason === 'busy'
              ? '有操作正在处理，请稍候'
              : '会话连接已断开或尚未同步，请下拉刷新后重试'
            setManagementFeedback((current) => ({ ...current, [sessionId]: message }))
            showToast(message)
          }
        }}
        onError={showToast}
        onPairProject={(pcId, cwd) => {
          setPairingFromList(true)
          setPairingDirection('forward')
          projectPairing.current = { pcId, cwd }
          setProjectPairingCwd(cwd)
          setPairingTarget(null)
          appStore.getState().setPairingError(null)
          appStore.getState().setAdding(true)
        }}
        onAdd={isNativeMobile ? undefined : showPairingPage}
        onOpen={openSession}
        onRemove={(sessionId) => { void removePairing(sessionId) }}
        onRename={(sessionId, name) => {
          if (native !== null) {
            void native.logic.rename(sessionId, name).then(() => appStore.getState().renamePairing(sessionId, name))
              .catch(() => appStore.getState().setPairingError('原生配对存储暂不可用'))
            return
          }
          appStore.getState().renamePairing(sessionId, name)
        }}
      />
      </PullToRefresh>
      </div>
    </div>
    )
  }

  const closeEditor = () => { setPairingDirection('back'); setEditingPCGrant(undefined) }
  const closeRemote = () => { closeEditor(); setPairingComplete(false); setPCRemote(undefined) }
  const addressEditor = editingPCGrant && <PCAddressEditor grant={editingPCGrant}
    onClose={closeEditor} onHome={closeRemote}
    onSave={async grant => {
      await pcGrants.save(grant)
      rememberComputer(grant)
      setPCProbeResults(previous => {
        const key = `catalog:${grant.pcId}`
        const ip = new URL(grant.wsUrl).hostname
        if (!previous[key] || previous[key]!.ip === ip) return previous
        const next = { ...previous }
        delete next[key]
        return next
      })
      setPCRemote(current => current?.pcId === grant.pcId ? { ...grant, noticeAt: current.noticeAt } : current)
      closeEditor()
    }} />

  let route = pageKey
  let direction: 'forward' | 'back' = pageKey === 'list' ? listDirection : pageKey === 'pairing' ? pairingDirection : pageKey === 'settings' ? settingsDirection : 'forward'
  const pairing = pcRemote && 'code' in pcRemote
  const onRemoteGrant = useCallback((grant: PCGrant) => {
    rememberComputer(grant)
    setPCProbeResults(previous => ({ ...previous, [`catalog:${grant.pcId}`]: { ip: new URL(grant.wsUrl).hostname, ok: true } }))
    setPairingComplete(true)
    setPCRemote(current => current?.pcId === grant.pcId ? { ...grant, noticeAt: current.noticeAt } : current)
  }, [rememberComputer])
  let remotePage
  if (pcRemote) {
    if (!pairing) route = 'pc-remote'
    direction = 'forward'
    const currentGrant = pairedComputers.find(grant => grant.pcId === pcRemote.pcId)
    remotePage = <PCRemotePage foregroundEvents={native ? foregroundEvents : undefined} androidBack={remoteBack} key={pcRemote.pcId + (pcRemote.noticeAt ?? "")} fromNotice={!!pcRemote.noticeAt} addressEditor={addressEditor} onCloseEditor={closeEditor} invitation={pcRemote} savedGrant={currentGrant} native={isNativeMobile} experience={experience}
      onGrant={onRemoteGrant} onBack={closeRemote}
      onEditAddress={isNativeMobile && currentGrant ? () => setEditingPCGrant(currentGrant) : undefined} />
  } else if (addressEditor) {
    route = 'pc-address'
    direction = 'forward'
    pageContent = addressEditor
  }

  if (demoOpen) return <DemoPage onHome={pairingHome ? goHome : undefined} onExit={() => setDemoOpen(false)} />

  return <>{toast && <div role="alert" style={{ position: 'fixed', zIndex: 3000, left: '50%', top: '45%', transform: 'translate(-50%, -50%)', width: 'max-content', maxWidth: '85%', padding: '10px 16px', borderRadius: 8, background: 'rgba(0,0,0,.8)', color: '#fff', textAlign: 'center', pointerEvents: 'none' }}>{toast.message}</div>}<DebugPanel pageKey={pageKey} sessions={sessions} /><PageTransition
    pageKey={route}
    direction={direction}
    onEdgeBack={pcRemote ? undefined : addressEditor ? closeEditor : editingPC ? closePCEditor : pageKey.startsWith('detail:') ? backToList : pageKey === 'list' && pairingHome ? goHome : pageKey === 'pairing' && canReturnFromPairing ? returnFromPairing : pageKey === 'settings' ? () => { setPairingDirection('back'); setSettingsPage(null) } : undefined}
  >
    {(!pcRemote || (pairing && !pairingComplete)) && <div style={{ height: '100%' }} inert={!!pcRemote}>{pageContent}</div>}
    {remotePage}
  </PageTransition></>
}

export default App
