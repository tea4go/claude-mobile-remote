import { dataReadTimeoutMs, describeNetworkError, heartbeatIntervalMs, isNetworkOffline, offlineMessage, timeoutMessage, networkToast, isMobilePlatform, networkDeadline, wakeDeadline, wakeProbeTimeoutMs, networkReason, remaining } from '../protocol/networkBudget'
import { RightOutline } from 'antd-mobile-icons'
import MiddleEllipsisPath from './MiddleEllipsisPath'
import { recordConnection, recordDomainDiagnostic } from '../debug/log'
import { useCallback, useEffect, useEffectEvent, useImperativeHandle, useReducer, useRef, useState } from 'react'
import { Button, NavBar, PullToRefresh, SpinLoading, Toast } from 'antd-mobile'
import { saveDetail, loadDetail, removeDetail, detailKey, decodePCCatalog, refreshedPCCache, readPCCatalogCache, writePCCatalogCache, type PCCatalogCache } from '../native/pcCatalogCache'
import type { ExperiencePort } from '../native/experience'
import { pcGrants } from '../native/pcGrants'
import { PCRemoteConnection, PCRemoteRequestError, type PCCatalog, type PCGrant, type PCInvitation } from '../protocol/pcRemote'
import type { Attachment, ToolDetail, DomainEvent, SessionSnapshot } from '../protocol/types'
import PCModelServices from './PCModelServices'
import SessionDetail from './SessionDetail'
import { mergePCHistory, type HistoryPage } from './pcHistoryTimeline'
import HomeButton from './HomeButton'
import PageTransition from './PageTransition'
import { directoriesByActivity } from '../native/pcCatalogCache'
import PCDirectoryBrowser from './PCDirectoryBrowser'
import ProjectSessionList, { type DirectoryExpansion } from './ProjectSessionList'
import { queuedCancelSent, queuedSteerSent, commandSent, commandAccepted, commandRejected, commandUnknown, connectionFailed, createInitialState, eventReceived, reducer, reset, sessionOpened, sessionListStatus, snapshotReceived, type MobileState, type SessionListStatus } from '../session/reducer'

interface DetailCache {
  history?: HistoryPage
  baseline?: ReadonlySet<string>
  live?: MobileState
}

const detailCache = new Map<string, DetailCache>()

function updateDetailCache(key: string, value: Partial<DetailCache>) {
  const previous = detailCache.get(key)
  detailCache.delete(key)
  detailCache.set(key, { ...previous, ...value })
  if (detailCache.size > 10) {
    const oldest = detailCache.keys().next()
    if (!oldest.done) detailCache.delete(oldest.value)
  }
}
function pageHasReadingContent(page: HistoryPage) {
  return page.messages?.some(message => message.role === 'compact' || message.text?.trim() || message.attachments?.length)
}

const historyPageSize = 8

function requestBudget(deadline?: number | null): [requestId?: string, timeoutMs?: number, exactTimeout?: boolean] {
  if (deadline === null) return isMobilePlatform() ? [undefined, dataReadTimeoutMs, true] : []
  return deadline === undefined ? [] : [undefined, remaining(deadline, 15000), true]
}

interface Target {
  directory: string
  sessionId: string
  title: string
  draft?: boolean
}

export function PCRemotePage({ fromNotice, foregroundEvents, invitation, savedGrant, native, experience, onGrant, onBack, onEditAddress, addressEditor, onCloseEditor, androidBack }: {
  fromNotice?: boolean
  foregroundEvents?: EventTarget
  androidBack?: React.Ref<() => void>
  invitation: PCInvitation | PCGrant
  savedGrant?: PCGrant
  native: boolean
  experience?: ExperiencePort | null
  onGrant: (grant: PCGrant) => void
  onBack: () => void
  addressEditor?: React.ReactNode
  onCloseEditor?: () => void
  onEditAddress?: () => void
}) {
  const [connection, setConnection] = useState<PCRemoteConnection>()
  const catalogDirty = useRef(false)
  const wakeCatalog = useRef<(() => void) | undefined>(undefined)
  const [catalog, setCatalog] = useState<PCCatalog>()
  const [target, setTarget] = useState<Target>()
  const [previewMessages, setPreviewMessages] = useState<Awaited<ReturnType<typeof loadDetail>>>([])
  const [history, setHistory] = useState<HistoryPage>()
  const lastStatuses = useRef(new Map<string, SessionListStatus>())
  const [pickerDirection, setPickerDirection] = useState<'forward' | 'back'>('forward')
  const [expansion, setExpansion] = useState<DirectoryExpansion>({ overrides: {} })
  const listOffset = useRef(0)
  const restoreListOffset = useCallback((node: HTMLDivElement | null) => {
    if (node) node.scrollTop = listOffset.current
  }, [])
  const [directoryPicker, setDirectoryPicker] = useState(false)
  const [browsingDirectories, setBrowsingDirectories] = useState(false)
  const [historyBaseline, setHistoryBaseline] = useState<ReadonlySet<string>>()
  const [live, dispatch] = useReducer(reducer, undefined, createInitialState)
  const commandSequence = useRef(0)
  const watch = useRef<{ id: string; seq: number; queued?: DomainEvent[] } | null>(null)
  const [pairing, setPairing] = useState('code' in invitation)
  const credential = useRef(invitation)
  const cache = useRef<PCCatalogCache>({ created: [] })
  const cacheLoaded = useRef(false)
  const [onlineDirectories, setOnlineDirectories] = useState<string[]>([])
  const autoRetryUsed = useRef(false)
  const reconnectAttempt = useRef(0)
  const backoffTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const clearBackoff = useCallback(() => {
    clearTimeout(backoffTimer.current)
    backoffTimer.current = undefined
  }, [])
  useEffect(() => clearBackoff, [clearBackoff])
  const [attempt, setAttempt] = useState<{ silent: boolean; deadline?: number }>({ silent: false })
  const lastAttemptStarted = useRef(0)
  const suppressedDisconnect = useRef<PCRemoteConnection | null>(null)
  const activeCheck = useRef<{
    task: Promise<void>
    socket: PCRemoteConnection
    deadline?: number
    handedOff: boolean
    onHandoff?: () => void
  } | null>(null)
  const [pendingCreate, setPendingCreate] = useState<{ id: string; directory: string }>()
  const [authenticating, setAuthenticating] = useState(false)
  const [readOnly, setReadOnly] = useState(false)
  const [refreshing, setRefreshing] = useState(true)
  const pagingTarget = useRef<Target | undefined>(undefined)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [busy, setBusy] = useState(false)
  const operationInFlight = useRef(false)
  const [error, setError] = useState('')
  const toastSequence = useRef(0)
  const disconnectToastShown = useRef(false)
  const [errorToast, setErrorToast] = useState<{ id: number; message: string } | null>(null)

  const reportError = useCallback((message: string, forceToast = false) => {
    setError(message)
    if (!message) return
    if (!forceToast && disconnectToastShown.current) return
    disconnectToastShown.current = true
    if (isMobilePlatform() || !currentTarget.current) {
      setErrorToast({ id: ++toastSequence.current, message: networkToast(message) })
    } else if (message === '无法连接电脑或读取目录') {
      setErrorToast({ id: ++toastSequence.current, message: '无法连接电脑，请检查网络或 VPN' })
    }
  }, [])

  useEffect(() => {
    if (errorToast) Toast.show(errorToast.message)
  }, [errorToast])

  async function subscribe(socket: PCRemoteConnection, session: Target, deadline?: number) {
    const stream = { id: session.sessionId, seq: -1, queued: [] as DomainEvent[] | undefined }
    watch.current = stream
    try {
      const snapshot = await socket.request({ type: 'subscribe', directory: session.directory, sessionId: session.sessionId }, ...requestBudget(deadline)) as SessionSnapshot
      if (watch.current !== stream) return
      if (snapshot.sessionId !== session.sessionId || !snapshot.turn || !Number.isSafeInteger(snapshot.seq)) {
        throw new Error('Invalid session snapshot')
      }
      dispatch(snapshotReceived({ ...snapshot, queuedRequests: snapshot.queuedRequests ?? [] }))
      stream.seq = snapshot.seq
      for (const event of stream.queued ?? []) {
        if (event.seq <= stream.seq) continue
        stream.seq = event.seq
        recordDomainDiagnostic(event, socket.debugContext?.())
        dispatch(eventReceived(event))
      }
      stream.queued = undefined
    } catch (cause) {
      if (watch.current === stream) watch.current = null
      throw cause
    }
  }

  function back() {
    setPickerDirection('back')
    if (browsingDirectories) setBrowsingDirectories(false)
    else setDirectoryPicker(false)
  }

  useImperativeHandle(androidBack, () => addressEditor && onCloseEditor ? onCloseEditor
    : directoryPicker ? back : target ? closeSession : onBack)

  const finishPull = useRef<(() => void) | null>(null)
  useEffect(() => {
    if (!refreshing) {
      finishPull.current?.()
      finishPull.current = null
    }
  }, [refreshing])
  useEffect(() => () => { finishPull.current?.() }, [])

  const pendingNotice = useRef(fromNotice)
  const currentTarget = useRef<Target | undefined>(undefined)
  useEffect(() => {
    let disposed = false
    let open: PCRemoteConnection | undefined
    let retry: ReturnType<typeof setTimeout> | undefined
    lastAttemptStarted.current = Date.now()
    if (!attempt.silent) {
      setReadOnly(false)
      setAuthenticating(false)
      setConnection(undefined)
      watch.current = null
      setOnlineDirectories([])
    }
    setRefreshing(true)
    if (credential.current.wsUrl !== invitation.wsUrl) {
      credential.current = invitation
    }
    const initialPair = 'code' in credential.current
    const deadline = attempt.deadline ?? networkDeadline()
    const budget = deadline === undefined ? undefined : Math.max(0, deadline - Date.now())
    const started = Date.now()
    let phase = 'connect'
    function failAttempt(message: string, retryable = true) {
      watch.current = null
      setConnection(undefined)
      setOnlineDirectories([])
      setRefreshing(false)
      dispatch(connectionFailed({ kind: 'disconnected' }))
      reportError(message)
      if (retryable && isMobilePlatform() && document.visibilityState === 'visible' && !isNetworkOffline() && !initialPair && 'deviceId' in credential.current) {
        clearBackoff()
        const delay = Math.min(30000, 1000 * 2 ** Math.min(reconnectAttempt.current++, 5))
        backoffTimer.current = setTimeout(() => {
          backoffTimer.current = undefined
          if (document.visibilityState !== 'visible' || isNetworkOffline() || !('deviceId' in credential.current)) return
          lastAttemptStarted.current = Date.now()
          setRefreshing(true)
          setAttempt({ silent: true, deadline: wakeDeadline() })
        }, delay)
      }
    }
    const offline = () => {
      if (disposed) return
      if (initialPair && 'code' in credential.current) { failPair(); return }
      disposed = true
      clearTimeout(timer)
      clearTimeout(retry)
      if (open) suppressedDisconnect.current = open
      open?.close()
      if (document.visibilityState !== 'visible') {
        watch.current = null
        setConnection(undefined)
        setOnlineDirectories([])
        setRefreshing(false)
        dispatch(connectionFailed({ kind: 'disconnected' }))
        return
      }
      failAttempt('手机网络已断开，电脑连接中断', false)
      recordConnection('手机网络已断开，电脑连接中断', invitation.wsUrl, Date.now() - started, {
        code: 'network_offline', stage: phase, online: false, reason: '系统通知网络离线（offline）',
      })
    }
    function failPair(cause?: unknown) {
      if (disposed) return
      disposed = true
      clearTimeout(timer)
      clearTimeout(retry)
      if (open) suppressedDisconnect.current = open
      open?.close()
      const resolved = networkReason(cause)
      const message = resolved === offlineMessage ? offlineMessage : resolved === timeoutMessage ? timeoutMessage : '配对失败，请检查网络、VPN 或验证码'
      recordConnection(message, invitation.wsUrl, Date.now() - started, {
        code: 'pair_error', stage: phase, ...(budget !== undefined ? { timeoutMs: budget } : {}), online: !isNetworkOffline(), reason: describeNetworkError(cause),
      })
      Toast.show(message)
      onBack()
    }
    const timer = budget === undefined ? undefined : setTimeout(() => {
      if (disposed) return
      if (initialPair) { failPair(new Error(timeoutMessage)); return }
      disposed = true
      clearTimeout(retry)
      if (open) suppressedDisconnect.current = open
      open?.close()
      const message = isNetworkOffline() ? offlineMessage : timeoutMessage
      failAttempt(message)
      recordConnection(message, invitation.wsUrl, Date.now() - started, {
        code: 'connect_timeout',
        stage: phase,
        timeoutMs: budget,
        online: !isNetworkOffline(),
        reason: `${phase} 阶段超过总预算未完成（${isNetworkOffline() ? '系统无网络' : '目标不可达、未连 VPN 或电脑未响应'}）`,
      })
    }, budget)
    async function load() {
      try {
        if (native && !cacheLoaded.current) {
          phase = 'cache'
          const saved = await readPCCatalogCache(invitation.pcId).catch(() => undefined)
          if (disposed) return
          if (saved) {
            cache.current = saved
            setCatalog(saved.catalog)
          }
          cacheLoaded.current = true
        }
        const onEvent = (id: string, data: unknown) => {
          const stream = watch.current
          const event = data as DomainEvent | null
          if (disposed || stream?.id !== id || event?.sessionId !== id || !Number.isSafeInteger(event.seq)) return
          if (stream.queued) stream.queued.push(event)
          else if (event.seq > stream.seq) {
            stream.seq = event.seq
            recordDomainDiagnostic(event, open?.debugContext?.())
            dispatch(eventReceived(event))
          }
        }
        const onCatalogChanged = () => {
          if (disposed) return
          catalogDirty.current = true
          wakeCatalog.current?.()
        }
        const current = credential.current
        const original = 'deviceId' in current && savedGrant?.deviceId === current.deviceId && savedGrant.wsUrl === current.wsUrl
          ? savedGrant : current
        phase = 'grant'
        const existing = savedGrant?.pcId === original.pcId ? savedGrant
          : native && 'code' in original ? await pcGrants.get(original.pcId) : null
        if (disposed) return
        const candidate = 'code' in original && existing
          ? { ...existing, wsUrl: original.wsUrl }
          : original
        const onAuth = () => { phase = 'auth'; if (!disposed && !attempt.silent) setAuthenticating(true) }
        phase = 'connect'
        const connectWithRetry = async (targetCredential: PCInvitation | PCGrant) => {
          try {
            return await PCRemoteConnection.connect(targetCredential, onEvent, undefined, onCatalogChanged, onAuth, deadline, true)
          } catch (cause) {
            const transportFail = cause instanceof Error && cause.message === '电脑连接失败'
            if (!disposed && isMobilePlatform() && transportFail && !isNetworkOffline() && deadline !== undefined && deadline - Date.now() > 900) {
              await new Promise(resolve => setTimeout(resolve, 300))
              if (!disposed && !isNetworkOffline() && deadline - Date.now() > 300) {
                return PCRemoteConnection.connect(targetCredential, onEvent, undefined, onCatalogChanged, onAuth, deadline, true)
              }
            }
            throw cause
          }
        }
        const { connection, grant } = await connectWithRetry(candidate).catch(cause => {
          if (disposed || candidate === original ||
              !(cause instanceof PCRemoteRequestError) || cause.code !== 'authorization_failed') throw cause
          return connectWithRetry(original)
        })
        open = connection
        if (disposed) { open.close(); return }
        let disconnected = false
        connection.onDisconnect(() => {
          disconnected = true
          if (disposed) return
          if (suppressedDisconnect.current === connection) {
            suppressedDisconnect.current = null
            return
          }
          if (initialPair && 'code' in credential.current) { failPair(); return }
          const check = activeCheck.current
          if (check && check.socket === connection) {
            check.handedOff = true
            activeCheck.current = null
            autoRetryUsed.current = false
        reconnectAttempt.current = 0
        disconnectToastShown.current = false
        clearBackoff()
            check.onHandoff?.()
            lastAttemptStarted.current = Date.now()
            setRefreshing(true)
            setAttempt({ silent: true, deadline: check.deadline })
            return
          }
          if (document.visibilityState === 'visible' && isMobilePlatform() && !autoRetryUsed.current) {
            autoRetryUsed.current = true
            lastAttemptStarted.current = Date.now()
            setRefreshing(true)
            setAttempt({ silent: true, deadline: wakeDeadline() })
            return
          }
          watch.current = null
          setConnection(undefined)
          setOnlineDirectories([])
          dispatch(connectionFailed({ kind: 'disconnected' }))
          if (document.visibilityState !== 'visible') return
          if (isMobilePlatform()) reportError('电脑连接已断开')
          if (!autoRetryUsed.current) {
            autoRetryUsed.current = true
            retry = setTimeout(() => {
              if (document.visibilityState !== 'visible') return
              setError('')
              setRefreshing(true)
              setAttempt({ silent: false })
            }, 1000)
          }
        })
        autoRetryUsed.current = false
        reconnectAttempt.current = 0
        disconnectToastShown.current = false
        clearBackoff()
        const finalGrant: PCGrant = existing?.displayName && !grant.displayName
          ? { ...grant, displayName: existing.displayName }
          : grant
        const grantChanged = !existing ||
          existing.wsUrl !== finalGrant.wsUrl ||
          existing.deviceId !== finalGrant.deviceId ||
          existing.token !== finalGrant.token ||
          existing.pcName !== finalGrant.pcName ||
          existing.pcOS !== finalGrant.pcOS ||
          existing.displayName !== finalGrant.displayName
        if (disposed) return
        if (disconnected) return
        const restoreTarget = currentTarget.current
        if (!initialPair && !attempt.silent && !restoreTarget) setConnection(connection)
        try {
          phase = 'catalog'
          const result = await fetchCatalog(connection, deadline)
          if (disposed || disconnected) return
          await applyCatalog(result)
          if (disposed || disconnected) return
          if (native && ('code' in original || grantChanged)) {
            phase = 'save_grant'
            if ('code' in original) await pcGrants.save(finalGrant)
            else await pcGrants.save(finalGrant).catch(() => {})
            recordConnection(existing ? '已覆盖本地电脑配对配置' : '已保存本地电脑配对配置', finalGrant.wsUrl, Date.now() - started, {
              code: 'grant_saved', stage: 'save_grant', online: !isNetworkOffline(), ...connection.debugContext?.(),
            })
          }
          if (disposed || disconnected) return
          credential.current = finalGrant
          onGrant(finalGrant)
          if (attempt.silent) {
            // Keep the offline view until the PC and the selected session have replied.
            const session = currentTarget.current
            let readonly = false
            if (session) {
              phase = 'subscribe'
              try {
                await subscribe(connection, session, deadline)
              } catch (cause) {
                if (currentTarget.current === session) {
                  if (!(cause instanceof PCRemoteRequestError) || cause.code !== 'session_read_only') throw cause
                  readonly = true
                }
              }
              if (disposed || disconnected) return
            }
            clearTimeout(timer)
            setError('')
            setReadOnly(readonly)
            setConnection(connection)
            setRefreshing(false)
            if (session && !session.draft && currentTarget.current === session) {
              try {
                await read(connection, session, undefined, true, null)
              } catch {
                // 静默重连已成功恢复实时连接；后台增量历史刷新失败不弹全局错误 Toast 误导用户。
              }
            }
            return
          }
          const session = currentTarget.current
          if (!session && pendingNotice.current) {
            pendingNotice.current = false
            const waiting = (result.directories ?? []).flatMap(dir => (dir.sessions ?? [])
              .filter(item => item.status === 'needCheck')
              .map(item => ({ directory: dir.path, sessionId: item.sessionId, title: item.title })))
            if (waiting.length === 1) await openSession(connection, waiting[0]!, deadline)
            if (disposed || disconnected) return
          }
          if (session && session === restoreTarget) {
            phase = 'subscribe'
            try {
              await openSession(connection, session, deadline)
            } catch (cause) {
              if (disposed || disconnected) return
              clearTimeout(timer)
              setConnection(connection)
              if (initialPair) setPairing(false)
              if (currentTarget.current === session) reportError(isMobilePlatform() ? '无法恢复会话连接：' + networkReason(cause) : '无法恢复会话连接')
              return
            }
            if (disposed || disconnected) return
          }
          clearTimeout(timer)
          setConnection(connection)
          if (initialPair) setPairing(false)
        } catch (cause) {
          if (disposed || disconnected) return
          if (initialPair) { failPair(cause); return }
          recordConnection((currentTarget.current ? '无法恢复会话连接：' : '同步目录失败：') + networkReason(cause), invitation.wsUrl, Date.now() - started, {
            code: 'load_error', stage: phase, ...(budget !== undefined ? { timeoutMs: budget } : {}), online: !isNetworkOffline(), reason: describeNetworkError(cause), ...open?.debugContext?.(),
          })
          if (isMobilePlatform()) {
            disposed = true
            if (open) suppressedDisconnect.current = open
            open?.close()
            failAttempt((currentTarget.current ? '无法恢复会话连接：' : '同步目录失败：') + networkReason(cause))
            return
          }
          if (currentTarget.current) setError('无法恢复会话连接')
          else Toast.show('无法刷新电脑目录')
        }
      } catch (cause) {
        if (disposed) return
        if (initialPair) { failPair(cause); return }
        disposed = true
        if (open) suppressedDisconnect.current = open
        open?.close()
        const authFailed = cause instanceof PCRemoteRequestError && cause.code === 'authorization_failed'
        const message = authFailed
          ? '电脑授权失败，请检查验证码或重新配对'
          : isMobilePlatform() ? '连接电脑失败：' + networkReason(cause) : '无法连接电脑或读取目录'
        recordConnection(message, invitation.wsUrl, Date.now() - started, {
          code: 'load_error', stage: phase, ...(budget !== undefined ? { timeoutMs: budget } : {}), online: !isNetworkOffline(), reason: describeNetworkError(cause),
        })
        failAttempt(message, !authFailed)
      } finally {
        clearTimeout(timer)
        if (!disposed) setRefreshing(false)
      }
    }
    window.addEventListener('offline', offline)
    queueMicrotask(() => { if (!disposed) void load() })
    return () => { window.removeEventListener('offline', offline); disposed = true; clearTimeout(timer); clearTimeout(retry); watch.current = null; open?.close() }
  }, [attempt, native, onGrant, invitation.wsUrl, reportError])

  // A live socket already carries session events. Check it without tearing down
  // the subscription, composer or directory picker while waiting for a reply.
  useEffect(() => () => {
    if (activeCheck.current && !activeCheck.current.handedOff && activeCheck.current.socket !== connection) {
      activeCheck.current = null
    }
  }, [connection])
  function checkConnection(socket: PCRemoteConnection, waitForHandoff = false) {
    if (activeCheck.current && activeCheck.current.socket === socket) return activeCheck.current.task
    const session = currentTarget.current
    const deadline = wakeDeadline()
    const checkStarted = Date.now()
    const probeDeadline = deadline === undefined ? undefined : Math.min(deadline, checkStarted + wakeProbeTimeoutMs)
    lastAttemptStarted.current = checkStarted
    let finishHandoff: (() => void) | undefined
    const handoff = waitForHandoff ? new Promise<void>(resolve => { finishHandoff = resolve }) : undefined
    const entry: NonNullable<typeof activeCheck.current> = {
      task: Promise.resolve(),
      socket,
      deadline,
      handedOff: false,
      onHandoff: waitForHandoff ? () => {
        const previous = finishPull.current
        finishPull.current = () => {
          previous?.()
          finishHandoff?.()
        }
      } : undefined,
    }
    const probeMs = probeDeadline === undefined ? wakeProbeTimeoutMs : Math.max(1, probeDeadline - Date.now())
    const check = typeof socket.ping === 'function'
      ? socket.ping(probeMs).then(() => fetchCatalog(socket, deadline))
      : fetchCatalog(socket, probeDeadline)
    const task = check.then(async result => {
      if (activeCheck.current !== entry || entry.handedOff) return
      await applyCatalog(result)
      if (session && !session.draft && currentTarget.current === session && !pagingTarget.current) {
        try {
          await read(socket, session, undefined, true, null)
        } catch {
          // 探活已确认连接在线；后台增量历史刷新失败不弹全局错误 Toast 误导用户。
        }
      }
    }).catch(cause => {
      if (entry.handedOff) return handoff
      if (activeCheck.current !== entry) return
      if (isMobilePlatform() && !isNetworkOffline()) {
        entry.handedOff = true
        activeCheck.current = null
        autoRetryUsed.current = false
        reconnectAttempt.current = 0
        disconnectToastShown.current = false
        clearBackoff()
        suppressedDisconnect.current = socket
        entry.onHandoff?.()
        lastAttemptStarted.current = Date.now()
        socket.close()
        setRefreshing(true)
        setAttempt({ silent: true, deadline })
        return handoff
      }
      autoRetryUsed.current = true
      suppressedDisconnect.current = socket
      watch.current = null
      setOnlineDirectories([])
      setConnection(undefined)
      dispatch(connectionFailed({ kind: 'disconnected' }))
      const message = '刷新失败：' + networkReason(cause)
      recordConnection(message, invitation.wsUrl, Date.now() - checkStarted, {
        code: 'wake_check_failed',
        stage: 'catalog',
        ...(deadline !== undefined ? { timeoutMs: Math.max(0, deadline - checkStarted) } : {}),
        online: !isNetworkOffline(),
        reason: describeNetworkError(cause),
        ...socket.debugContext?.(),
      })
      reportError(message)
      socket.close()
    }).finally(() => {
      if (activeCheck.current === entry) activeCheck.current = null
    })
    entry.task = task
    activeCheck.current = entry
    return task
  }

  const resume = useEffectEvent(() => {
    if ((!foregroundEvents && document.visibilityState !== 'visible') || !('deviceId' in credential.current)) return
    if (addressEditor || pairing || operationInFlight.current) return
    clearBackoff()
    reconnectAttempt.current = 0
    if (refreshing && (finishPull.current || Date.now() - lastAttemptStarted.current < 300)) return
    if (connection && isMobilePlatform() && !refreshing) void checkConnection(connection)
    else if (isMobilePlatform()) {
      autoRetryUsed.current = false
      lastAttemptStarted.current = Date.now()
      setRefreshing(true)
      setAttempt({ silent: true, deadline: wakeDeadline() })
    } else reconnect()
  })
  const pause = useEffectEvent(() => {
    clearBackoff()
    if (!isMobilePlatform()) return
    const current = connection
    if (!current) return
    suppressedDisconnect.current = current
    current.close()
    setConnection(undefined)
  })
  useEffect(() => {
    window.addEventListener('online', resume)
    if (foregroundEvents) {
      foregroundEvents.addEventListener('resume', resume)
      foregroundEvents.addEventListener('pause', pause)
      return () => {
        window.removeEventListener('online', resume)
        foregroundEvents.removeEventListener('resume', resume)
        foregroundEvents.removeEventListener('pause', pause)
      }
    }
    const visibility = () => {
      if (document.visibilityState === 'visible') resume()
      else pause()
    }
    document.addEventListener('visibilitychange', visibility)
    return () => { window.removeEventListener('online', resume); document.removeEventListener('visibilitychange', visibility) }
  }, [foregroundEvents])

  useEffect(() => {
    if (!connection || refreshing || typeof connection.ping !== 'function') return
    const socket = connection
    let active = true
    let inFlight = false
    const timer = setInterval(() => {
      if (!active || inFlight || document.visibilityState !== 'visible' || isNetworkOffline() || activeCheck.current) return
      inFlight = true
      void socket.ping(3000).catch(() => {
        if (!active || activeCheck.current || isNetworkOffline()) return
        if (isMobilePlatform()) {
          autoRetryUsed.current = false
        reconnectAttempt.current = 0
        disconnectToastShown.current = false
        clearBackoff()
          suppressedDisconnect.current = socket
          lastAttemptStarted.current = Date.now()
          socket.close()
          setRefreshing(true)
          setAttempt({ silent: true, deadline: wakeDeadline() })
        }
      }).finally(() => { inFlight = false })
    }, heartbeatIntervalMs)
    return () => { active = false; clearInterval(timer) }
  }, [connection, refreshing])

  useEffect(() => {
    if (!connection || target || refreshing || busy) return
    const socket = connection
    let active = true
    let running = false
    let timer: ReturnType<typeof setTimeout> | undefined
    function schedule() {
      if (active && catalogDirty.current && !running && !activeCheck.current && timer === undefined) timer = setTimeout(refresh, 100)
    }
    let reported = false
    async function refresh() {
      timer = undefined
      if (!active || activeCheck.current) return
      running = true
      catalogDirty.current = false
      try {
        const result = await fetchCatalog(socket)
        if (active && !currentTarget.current && !operationInFlight.current) await applyCatalog(result)
        reported = false
      } catch (cause) {
        if (active && !currentTarget.current && !activeCheck.current && !refreshing) {
          setOnlineDirectories([])
          if (isMobilePlatform() && !reported && document.visibilityState === 'visible' &&
              !(cause instanceof Error && (cause.message === '电脑连接已断开' || cause.message === '电脑请求无法发送'))) {
            Toast.show(networkToast('目录同步失败：' + networkReason(cause)))
          }
          reported = true
        }
      }
      finally {
        running = false
        schedule()
      }
    }
    // The desktop can publish a turn change before its transcript becomes discoverable.
    const reconcile = setInterval(() => {
      if (document.visibilityState !== 'visible' || currentTarget.current || activeCheck.current) return
      catalogDirty.current = true
      schedule()
    }, 10000)
    wakeCatalog.current = schedule
    schedule()
    return () => {
      active = false
      clearInterval(reconcile)
      clearTimeout(timer)
      if (running) catalogDirty.current = true
      wakeCatalog.current = undefined
    }
  }, [connection, target, refreshing, busy])

  async function fetchCatalog(socket: PCRemoteConnection, deadline?: number): Promise<PCCatalog> {
    const result = decodePCCatalog(await (deadline === undefined
      ? socket.request({ type: 'catalog', created: cache.current.created }, undefined, 15000)
      : socket.request({ type: 'catalog', created: cache.current.created }, undefined, remaining(deadline, 15000), true)))
    if (!result) throw new Error('Invalid catalog response')
    return result
  }

  async function saveCache() {
    if (native) {
      try {
        await writePCCatalogCache(invitation.pcId, cache.current)
      } catch {
        reportError('无法保存电脑目录缓存')
      }
    }
  }

  async function applyCatalog(result: PCCatalog) {
    lastStatuses.current.clear()
    const sessions = new Set((result.directories ?? []).flatMap(dir => (dir.sessions ?? []).map(session => JSON.stringify([dir.path, session.sessionId]))))
    for (const dir of cache.current.catalog?.directories ?? []) {
      for (const session of dir.sessions ?? []) {
        if (!sessions.has(JSON.stringify([dir.path, session.sessionId]))) {
          detailCache.delete(historyKey({ ...session, directory: dir.path }))
        }
      }
    }
    cache.current = refreshedPCCache(cache.current, result)
    setOnlineDirectories((result.directories ?? []).map(directory => directory.path))
    setCatalog(cache.current.catalog)
    if (isMobilePlatform()) void saveCache()
    else await saveCache()
  }

  function historyKey(session: Target) {
    const grant = credential.current
    return JSON.stringify([grant.pcId, 'deviceId' in grant ? grant.deviceId : null, session.directory, session.sessionId])
  }

  async function read(socket: PCRemoteConnection, next: Target, before?: string, preserveLoaded = false, deadline: number | null | undefined = networkDeadline()) {
    const key = historyKey(next)
    let cursor = before
    const seen = new Set<string>()
    const pages: HistoryPage[] = []
    do {
      if (cursor && seen.has(cursor)) throw new Error('Repeated history cursor')
      if (cursor) seen.add(cursor)
      const page = await socket.request({ type: 'history', directory: next.directory, sessionId: next.sessionId, before: cursor, limit: cursor ? 100 : historyPageSize }, ...requestBudget(deadline)) as HistoryPage
      if (!page || (!Array.isArray(page.messages) && page.messages !== null)) throw new Error('Invalid history response')
      pages.push(page)
      cursor = page.before
      if (cursor && seen.has(cursor)) throw new Error('Repeated history cursor')
      if (!before && pages.length === 1 && cursor && !pageHasReadingContent(page) &&
          currentTarget.current === next && !detailCache.get(key)?.history) {
        setPreviewMessages(mergePCHistory(page.messages ?? [], []))
      }
    } while (cursor && currentTarget.current === next &&
      pages.length < 2 && !pageHasReadingContent(pages[pages.length - 1]))
    const cached = detailCache.get(key)?.history
    const latest = pages.reverse().flatMap(page => page.messages ?? [])
    const stored = cached?.messages ?? []
    const joinAt = preserveLoaded && latest.length ? stored.findIndex(message => message.id === latest[0].id) : -1
    const messages = before ? [...latest, ...stored] : [...stored.slice(0, Math.max(0, joinAt)), ...latest]
    const result = {
      before: joinAt >= 0 && cached ? cached.before : cursor ?? '',
      messages: [...new Map(messages.map(message => [message.id, message])).values()],
    }
    updateDetailCache(key, { history: result })
    if (currentTarget.current === next) {
      setPreviewMessages([])
      setHistory(result)
    }
    return result
  }

  async function openSession(socket: PCRemoteConnection, next: Target, deadline = networkDeadline()) {
    currentTarget.current = next
    setTarget(next)
    setPreviewMessages([])
    const key = historyKey(next)
    const cached = detailCache.get(key)
    setHistory(cached?.history)
    setHistoryBaseline(cached?.baseline)
    dispatch(sessionOpened(cached?.live ?? null))
    setReadOnly(false)
    setError('')
    if (native && !next.draft && !cached?.history) {
      void loadDetail(detailKey(invitation.pcId, next.directory, next.sessionId)).then(rows => {
        if (currentTarget.current === next) setPreviewMessages(previous => previous.length ? previous : rows.slice(-32))
      }).catch(() => { if (currentTarget.current === next) Toast.show('读取离线消息失败') })
    }
    try {
      await subscribe(socket, next, deadline)
    } catch (cause) {
      if (!(cause instanceof PCRemoteRequestError) || cause.code !== 'session_read_only') throw cause
      if (currentTarget.current === next) setReadOnly(true)
    }
    if (currentTarget.current !== next) return
    if (next.draft) {
      if (!cached?.baseline) {
        const ids = new Set<string>()
        setHistoryBaseline(ids)
        updateDetailCache(key, { baseline: ids })
      }
      return
    }
    void read(socket, next, undefined, !!cached?.history, null).then(loaded => {
      if (currentTarget.current !== next) return
      if (!cached?.baseline) {
        const ids = new Set(loaded.messages.map(message => message.id))
        setHistoryBaseline(ids)
        updateDetailCache(key, { baseline: ids })
      }
    }).catch(() => {
      if (!cached?.history && currentTarget.current === next) reportError('无法读取会话历史')
    })
  }

  async function loadOlder() {
    if (!target || !connection || !history?.before || pagingTarget.current === target) return
    pagingTarget.current = target
    setLoadingOlder(true)
    try {
      await read(connection, target, history.before, false, null)
    } catch {
      if (currentTarget.current === target) Toast.show('加载更早的消息失败，请重试')
    } finally {
      if (pagingTarget.current === target) {
        pagingTarget.current = undefined
        setLoadingOlder(false)
      }
    }
  }

  async function run(operation: () => Promise<unknown>, failure: string) {
    if (busy || operationInFlight.current) return
    operationInFlight.current = true
    setBusy(true)
    setError('')
    try { await operation() } catch (cause) {
      if (isMobilePlatform()) {
        if (currentTarget.current && failure === '无法打开新会话') failure = '无法打开会话'
        failure += '：' + networkReason(cause)
      }
      if (currentTarget.current && !failure.startsWith('无法打开会话')) Toast.show(networkToast(failure))
      else reportError(failure)
    } finally {
      operationInFlight.current = false
      setBusy(false)
    }
  }

  async function create(socket: PCRemoteConnection, directory: string) {
    const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')
    setPendingCreate({ id, directory })
    await finishCreate(socket, { id, directory }, false)
  }

  async function finishCreate(socket: PCRemoteConnection, request: { id: string; directory: string }, query: boolean) {
    const deadline = networkDeadline()
    let result: Omit<Target, 'title'>
    try {
      result = await (query
        ? socket.request({ type: 'create_status', createRequestId: request.id })
        : socket.request({ type: 'create', directory: request.directory }, request.id)) as Omit<Target, 'title'>
      if (result?.directory !== request.directory || !result.sessionId) throw new Error('Invalid create result')
    } catch (cause) {
      if (cause instanceof PCRemoteRequestError && !['create_pending', 'create_unknown'].includes(cause.code)) {
        setPendingCreate(undefined)
        reportError('电脑未能新建会话')
      } else {
        reportError('新建结果尚未确认，可查询原请求')
      }
      return
    }
    setPendingCreate(undefined)
    cache.current.created = [...new Set([...cache.current.created, result.sessionId])]
    const previous = cache.current.catalog ?? { directories: [], unresolved: [] }
    const directories = [...(previous.directories ?? [])]
    const summary = { sessionId: result.sessionId, title: '新会话', lastModified: Date.now() }
    const index = directories.findIndex(dir => dir.path === result.directory)
    if (index < 0) {
      directories.push({ path: result.directory, sessions: [summary] })
    } else {
      const dir = directories[index]
      if (!dir.sessions?.some(session => session.sessionId === result.sessionId)) {
        directories[index] = { ...dir, sessions: [summary, ...(dir.sessions ?? [])] }
      }
    }
    cache.current.catalog = { ...previous, directories }
    setCatalog(cache.current.catalog)
    if (isMobilePlatform()) void saveCache()
    else await saveCache()
    await openSession(socket, { ...result, title: '新会话', draft: true }, deadline)
    if (isMobilePlatform()) { catalogDirty.current = true; return }
    try {
      await applyCatalog(await fetchCatalog(socket))
    } catch {
      reportError('会话已新建，目录暂未刷新')
    }
  }

  function manageSession(id: string, title?: string) {
    if (!connection) { Toast.show('请先连接电脑'); return }
    const directory = catalog?.directories?.find(dir => dir.sessions?.some(session => session.sessionId === id))
    if (!directory) return
    void run(async () => {
      const deadline = networkDeadline()
      const scope = { directory: directory.path, sessionId: id }
      await connection.request(title === undefined ? { ...scope, type: 'delete_session' } : { ...scope, type: 'rename_session', text: title })
      if (title === undefined) {
        if (native) await removeDetail(detailKey(invitation.pcId, scope.directory, id))
        detailCache.delete(historyKey({ ...scope, title: '' }))
        cache.current.created = cache.current.created.filter(item => item !== id)
      }
      if (cache.current.catalog) {
        cache.current.catalog = { ...cache.current.catalog, directories: (cache.current.catalog.directories ?? []).map(dir =>
          dir.path !== directory.path ? dir : { ...dir, sessions: (dir.sessions ?? []).flatMap(session =>
            session.sessionId !== id ? [session] : title === undefined ? [] : [{ ...session, title }]) }) }
        setCatalog(cache.current.catalog)
        await saveCache()
      }
      try { await applyCatalog(await fetchCatalog(connection, deadline)) } catch { Toast.show('操作已完成，目录刷新失败') }
    }, title === undefined ? '电脑未确认删除，请刷新核对' : '电脑未确认改名，请刷新核对')
  }

  function reconnect() {
    autoRetryUsed.current = false
    reconnectAttempt.current = 0
    disconnectToastShown.current = false
    clearBackoff()
    setRefreshing(true)
    setError('')
    setAttempt({ silent: false })
  }

  useEffect(() => {
    if (target && live.sessionId === target.sessionId) {
      updateDetailCache(historyKey(target), { live })
    }
  }, [target, live])

  useEffect(() => {
    if (!native || !target || !connection || (!history && live.sessionId !== target.sessionId)) return
    const messages = mergePCHistory(history?.messages ?? [], live.sessionId === target.sessionId ? live.messages : [], historyBaseline)
    if (history || messages.length) void saveDetail(detailKey(invitation.pcId, target.directory, target.sessionId), messages)
      .catch(() => Toast.show('保存离线消息失败'))
  }, [native, target, connection, history, live, historyBaseline, invitation.pcId])

  function closeSession() {
    const sessionId = watch.current?.id
    if (connection && sessionId) {
      void connection.request({ type: 'unsubscribe', sessionId }).catch(cause => {
        if (isMobilePlatform() && !currentTarget.current && document.visibilityState === 'visible') Toast.show(networkToast('取消会话订阅失败：' + networkReason(cause)))
      })
    }
    if (target && (live.phase === 'protocolError' || error.startsWith('无法打开会话') || error.startsWith('无法恢复会话连接'))) {
      lastStatuses.current.set(target.sessionId, 'interrupted')
    } else if (target && live.sessionId === target.sessionId) {
      const status = sessionListStatus(live)
      if (status && connection && live.phase === 'connected') {
        lastStatuses.current.set(target.sessionId, status)
      } else if (!connection && (status === 'processing' || status === 'needCheck')) {
        lastStatuses.current.set(target.sessionId, 'interrupted')
      }
    }
    pagingTarget.current = undefined
    setLoadingOlder(false)
    currentTarget.current = undefined
    watch.current = null
    setTarget(undefined)
    setHistory(undefined)
    setHistoryBaseline(undefined)
    setPreviewMessages([])
    dispatch(reset())
    setError('')
  }

  async function sendInput(text: string, attachments?: Attachment[]): Promise<'accepted' | 'rejected' | 'unknown'> {
    const stream = watch.current
    if (!connection || !target || !stream || stream.id !== target.sessionId || stream.queued || !live.canSend || busy) return 'rejected'
    const commandId = 'input-' + String(++commandSequence.current)
    const session = { sessionId: target.sessionId, directory: target.directory }
    // The host can publish turn_started before replying with the assigned turn ID.
    stream.queued = []
    dispatch(commandSent({ commandId, text, attachments }))
    try {
      const result = await connection.request(attachments ? { type: 'send_attachments', ...session, text, attachments }
        : { type: 'send_text', ...session, text }) as { turnRequestId: string }
      if (!result?.turnRequestId) throw new Error('missing turn ID')
      if (watch.current === stream) dispatch(commandAccepted({ commandId, requestId: result.turnRequestId }))
      return 'accepted'
    } catch (cause) {
      const rejected = cause instanceof PCRemoteRequestError
      if (watch.current === stream) Toast.show(rejected ? '电脑未能发送消息，请确认会话可用后重试' : '发送结果未确认，请核对后重试')
      if (watch.current === stream) dispatch(rejected ? commandRejected({ commandId, code: 'input_rejected', message: '电脑未能发送消息，请确认会话可用后重试' }) : commandUnknown({ commandId }))
      return rejected ? 'rejected' : 'unknown'
    } finally {
      if (watch.current === stream) {
        for (const event of stream.queued) {
          if (event.seq <= stream.seq) continue
          stream.seq = event.seq
          recordDomainDiagnostic(event, connection.debugContext?.())
          dispatch(eventReceived(event))
        }
        stream.queued = undefined
      }
    }
  }

  function queueOperation(type: 'cancel_queued' | 'steer_queued', turnRequestId: string) {
    if (!connection || !target || watch.current?.id !== target.sessionId || busy || operationInFlight.current) return false
    const commandId = 'queue-' + String(++commandSequence.current)
    const stream = watch.current
    const action = type === 'cancel_queued' ? queuedCancelSent : queuedSteerSent
    dispatch(action({ commandId, requestId: turnRequestId }))
    void run(async () => {
      try {
        await connection.request({ type, directory: target.directory, sessionId: target.sessionId, turnRequestId })
        if (watch.current === stream) dispatch(commandAccepted({ commandId, requestId: turnRequestId }))
      } catch (cause) {
        if (isMobilePlatform() && watch.current === stream) Toast.show(networkToast('队列操作失败：' + networkReason(cause)))
        if (watch.current === stream) dispatch(cause instanceof PCRemoteRequestError
          ? commandRejected({ commandId, code: cause.code, message: '电脑未能执行排队操作，请核对队列状态' })
          : commandUnknown({ commandId }))
      }
    }, '队列操作失败，请刷新后重试')
    return true
  }

  const loadToolDetail = useCallback(async (turnRequestId: string, toolUseId: string, signal: AbortSignal) => {
    if (!connection || !target) throw new Error('请连接电脑后读取工具详情')
    const detail = await connection.request({ type: 'tool_detail_get', directory: target.directory, sessionId: target.sessionId, turnRequestId, toolUseId }, undefined, dataReadTimeoutMs, true).catch(cause => {
      if (isMobilePlatform() && !signal.aborted) Toast.show(networkToast('读取工具详情失败：' + networkReason(cause)))
      throw cause
    })
    signal.throwIfAborted()
    return detail as ToolDetail
  }, [connection, target])

  if (pairing) return <>
    <div className="pc-pairing-overlay" role="status" aria-label="正在配对"><SpinLoading color="primary" /></div>
  </>
  if (target) {
    const subscribed = live.sessionId === target.sessionId && live.phase === 'connected'
    const synced = !!connection && subscribed && !readOnly && !error.startsWith('无法打开会话') && !error.startsWith('无法恢复会话连接')
    const cancelTarget = synced ? live.progressRequestId || null : null
    const address = new URL(invitation.wsUrl).host
    const name = savedGrant?.displayName || ('token' in credential.current && credential.current.pcName) || address
    const messages = !history && !live.messages.length ? previewMessages : mergePCHistory(history?.messages ?? [], live.sessionId === target.sessionId ? live.messages : [], historyBaseline)
    const invalid = error === '电脑授权失败，请检查验证码或重新配对'
    const protocolError = live.phase === 'protocolError'
    const failed = error.startsWith('无法打开会话') || error.startsWith('无法恢复会话连接')
    const loading = !target.draft && !history && !messages.length
    const notice = invalid ? '电脑授权已失效，请重新配对'
      : !connection ? messages.length ? '离线 · 当前显示已缓存的消息' : '连接电脑后可查看会话详情'
      : protocolError ? '会话状态异常，请重新连接'
      : failed ? '无法同步会话状态，请重新连接'
      : synced && live.sessionStatus === 'stopped' ? '会话已停止，无法继续发送消息'
      : synced && live.sessionStatus === 'failed' ? '会话已失败，无法继续发送消息'
      : readOnly ? '当前会话为只读，仅可查看历史消息'
      : error === '无法读取会话历史' ? '无法加载会话历史，请重试'
      : loading ? '正在加载会话历史…' : ''
    const tone = invalid || (connection && (protocolError || (synced && live.sessionStatus === 'failed'))) ? '#c83232'
      : !connection || notice === '正在加载会话历史…' ? '#68748a' : '#b45d00'
    return renderPage(<SessionDetail liveProcessWindow pc={{ name, address, directory: target.directory,
      pcOS: "token" in credential.current ? credential.current.pcOS : savedGrant?.pcOS,
      readOnly, connection: !connection ? refreshing && !attempt.silent ? authenticating ? '认证中' : '连接中' : '已断开'
        : protocolError || failed ? '已断开' : synced || readOnly ? '已连接' : '订阅中' }} modelServices={synced && connection?.modelServices && <PCModelServices connection={connection} directory={target.directory} sessionId={target.sessionId} />} loadToolDetail={loadToolDetail} dynamicInputStatus key={target.sessionId}
      record={{ sessionId: target.sessionId, name: target.title || target.sessionId, wsUrl: invitation.wsUrl,
        pairToken: '', expiresAt: '', lastConnectedAt: null, status: connection ? 'connected' : 'disconnected' }}
      state={{ ...live, phase: connection ? live.phase : 'disconnected',
        messages, pendingAction: synced ? live.pendingAction : null,
        canSteerQueue: synced && live.canSteerQueue,
        subagentTasks: synced ? live.subagentTasks : [],
        canSend: synced && live.canSend && !busy,
        canResolveAction: synced && live.canResolveAction && !busy }}
      experience={experience}
      turnStatus={readOnly ? '只读' : connection && subscribed ? live.turnStatus ?? 'idle' : 'unknown'}
      pairingInvalid={false} cancelTarget={cancelTarget} managementBusy={busy}
      onBack={closeSession} onHome={onBack} onReconnect={reconnect}
      onResolveAction={resolution => {
        if (!connection || !subscribed || !live.canResolveAction || busy) return false
        void run(async () => {
          await connection.request({ type: 'resolve_action', directory: target.directory, sessionId: target.sessionId, ...resolution })
        }, '操作结果未确认，请核对待处理事项')
        return true
      }}
      onCancelTurn={turnRequestId => {
        if (!connection || busy || turnRequestId !== cancelTarget) return false
        void run(async () => {
          await connection.request({ type: 'cancel_turn', directory: target.directory, sessionId: target.sessionId, turnRequestId })
        }, '取消结果未确认，请核对当前会话')
        return true
      }}
      onCancelQueued={id => queueOperation('cancel_queued', id)}
      onSteerQueued={id => queueOperation('steer_queued', id)}
      onPermissionModeChange={permissionMode => {
        if (!connection || !subscribed || !live.canSend || busy) return
        void run(async () => {
          await connection.request({ type: 'set_permission_mode', directory: target.directory, sessionId: target.sessionId, permissionMode })
        }, '权限模式切换失败，请重试')
      }}
      onSendAttachments={sendInput}
      onSend={text => { void sendInput(text) }}
      onLoadOlder={history?.before && connection ? () => { void loadOlder() } : undefined}
      loadingOlder={loadingOlder}
      historyIds={new Set(history?.messages?.map(message => message.id))}
      historyControls={notice === '正在加载会话历史…' && <div className="detail-notice" role="status"><SpinLoading style={{ '--size': '14px' }} />{notice}</div>}
      connectionNotice={notice && notice !== '正在加载会话历史…' && <div className="detail-notice" role="status" style={{ color: tone }}>
        {notice}
        {!connection && error && !invalid && <div>{error}</div>}
        {notice === '无法加载会话历史，请重试' && <button onClick={reconnect}>重试</button>}
      </div>}
    />)
  }

  if (directoryPicker) {
    const choose = (path: string) => {
      if (!connection || refreshing) { Toast.show('电脑连接已断开'); return }
      if (operationInFlight.current) return
      void run(() => create(connection, path), '无法打开新会话').finally(() => setDirectoryPicker(false))
    }
    const recent = (catalog ? directoriesByActivity(catalog) : []).filter(({ path }) => !connection || refreshing || onlineDirectories.includes(path))
    return <PageTransition pageKey={browsingDirectories ? 'directory-browser' : 'directory-location'} direction={pickerDirection} onEdgeBack={back}>
      <div className="session-list-page pc-location">
        <div className="mobile-safe-area-header"><NavBar onBack={back}>{browsingDirectories ? '选择目录' : '选择工作目录'}</NavBar></div>
        {!connection && error && <Button onClick={reconnect}>重新连接电脑</Button>}
        {browsingDirectories ? <PCDirectoryBrowser connection={connection} onSelect={choose} /> :
          <div className="session-list-scroll pc-location__body">
            {connection?.canBrowseDirectories
              ? <button className="pc-location__row" onClick={() => { setPickerDirection('forward'); setBrowsingDirectories(true) }}>浏览电脑上的目录 <RightOutline aria-hidden="true" /></button>
              : connection && <p role="status">当前电脑服务仅支持最近目录。更新电脑端并重新连接后可浏览其他目录。</p>}
            {recent.length > 0 && <>
              <h3>最近目录</h3>
              <div className="pc-location__group">
                {recent.map(({ path }) => <button key={path} aria-label={path} className="pc-location__row" onClick={() => choose(path)}>
                  <div><strong>{path.split(/[\\/]/).filter(Boolean).pop() || path}</strong><MiddleEllipsisPath path={path} /></div><RightOutline aria-hidden="true" />
                </button>)}
              </div>
            </>}
          </div>}
        {busy && <div className="pc-location__loading" role="status" aria-label="正在新建会话"><SpinLoading color="primary" /></div>}
      </div>
    </PageTransition>
  }

  return renderPage(<div className="session-list-page">
    <div className="mobile-safe-area-header"><NavBar onBack={onBack} right={<HomeButton onClick={onBack} />}>会话列表</NavBar></div>
    <div className="session-list-scroll" ref={restoreListOffset} onScroll={event => { listOffset.current = event.currentTarget.scrollTop }}>
      <div className="pc-catalog-refresh">
      <PullToRefresh completeDelay={0} disabled={refreshing} headHeight={44} renderText={() => <span role="status" aria-label="刷新连接状态"><SpinLoading color="primary" /></span>} onRefresh={async () => {
        if (refreshing) return
        if (connection && isMobilePlatform()) return checkConnection(connection, true)
        if (connection) {
          try {
            await applyCatalog(await fetchCatalog(connection, networkDeadline()))
            return
          } catch { /* Reconnect below. */ }
        }
        await new Promise<void>(resolve => {
          finishPull.current = resolve
          reconnect()
        })
      }}>
      {pendingCreate && <Button disabled={!connection || busy} onClick={() => connection && void run(
        () => finishCreate(connection, pendingCreate, true), '无法查询新建结果',
      )}>查询新建结果</Button>}
      {catalog && (() => {
        const address = new URL(invitation.wsUrl).hostname
        const name = savedGrant?.displayName || ('token' in credential.current ? credential.current.pcName : undefined)
        const key = `pc:${invitation.pcId}`
        const directories = directoriesByActivity(catalog)
        const summaries = directories.flatMap(directory => (directory.sessions ?? []).map(session => ({
          ...session, directory: directory.path,
        })))
        return <>
          {directories.length === 0 && <p>电脑上没有可同步的目录</p>}
          <ProjectSessionList expansion={expansion} onExpansionChange={setExpansion} revisedLayout compactPCHeader hideHeadingArrow
            onSuggestTitle={async id => {
              const session = summaries.find(item => item.sessionId === id)
              if (!session || !connection) throw new Error('请先连接电脑')
              const title = await connection.request({ type: 'suggest_title', directory: session.directory, sessionId: id })
              if (typeof title !== 'string' || !title.trim()) throw new Error('未收到会话标题')
              return title
            }} onRename={manageSession} onRemove={id => manageSession(id)}
            onEditPC={onEditAddress}
            catalogPC={{ key, address, name, token: "token" in credential.current ? credential.current.token : savedGrant?.token, pcOS: "token" in credential.current ? credential.current.pcOS : undefined, directories: directories.map(directory => directory.path) }}
            pcProbeResults={{ [key]: { ip: address, ok: Boolean(connection) } }}
            sessions={summaries.map(session => {
              const status = lastStatuses.current.get(session.sessionId) ?? session.status
              const online = connection && onlineDirectories.includes(session.directory)
              return {
                sessionId: session.sessionId, wsUrl: invitation.wsUrl, pcId: invitation.pcId, pcName: name || address,
                pairToken: '', expiresAt: '', name: session.title || session.sessionId, customName: true,
                lastConnectedAt: null, status: online ? 'connected' : 'disconnected',
                runtimeState: { ...createInitialState(), connection: online ? 'connected' : 'disconnected', projectCwd: session.directory,
                  cachedListStatus: online ? status ?? 'complete' : status,
                  lastActivityAt: session.lastModified > 0 && session.lastModified <= 8.64e15 ? new Date(session.lastModified).toISOString() : null },
              }
            })}
            onCreateInDirectory={directory => {
              if (!connection) { Toast.show('电脑连接已断开，请重新连接后新建会话'); return }
              if (busy || pendingCreate) return
              if (!onlineDirectories.includes(directory)) { reportError('此目录尚未同步到电脑'); return }
              void run(() => create(connection, directory), '无法打开新会话')
            }}
            onOpen={id => {
              const session = summaries.find(item => item.sessionId === id)
              if (busy || !session) return
              const next = { directory: session.directory, sessionId: id, title: session.title, draft: session.lastModified === 0 }
              if (connection) void run(() => openSession(connection, next), '无法打开会话')
              else {
                currentTarget.current = next
                setTarget(next)
                setPreviewMessages([])
                if (native) void loadDetail(detailKey(invitation.pcId, next.directory, id)).then(rows => {
                  if (currentTarget.current === next) setPreviewMessages(rows)
                }).catch(() => Toast.show('读取离线消息失败'))
                const cached = detailCache.get(historyKey(next))
                setHistory(cached?.history)
                setHistoryBaseline(cached?.baseline)
                dispatch(sessionOpened(cached?.live ?? null))
                if (!refreshing) reconnect()
              }
            }}
          />
        </>
      })()}
      </PullToRefresh>
      </div>
    </div>
    <div className="project-session-list__add pc-session-list__footer">
      <Button block color="primary" aria-label="新建会话" disabled={!connection || busy || Boolean(pendingCreate)}
        onClick={() => { setPickerDirection('forward'); setBrowsingDirectories(false); setDirectoryPicker(true) }}>＋ 新建会话</Button>
    </div>
  </div>)

  function renderPage(content: React.ReactNode) {
    return <PageTransition pageKey={addressEditor ? 'pc-address' : target ? `pc-detail:${target.sessionId}` : 'pc-list'}
      direction={addressEditor || target ? 'forward' : 'back'} onEdgeBack={addressEditor ? onCloseEditor : target ? closeSession : onBack}>
      {addressEditor || content}
    </PageTransition>
  }
}
