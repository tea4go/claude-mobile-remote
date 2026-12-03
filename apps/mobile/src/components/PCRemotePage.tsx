import { useEffect, useReducer, useRef, useState } from 'react'
import { Button, Dialog, NavBar, PullToRefresh, Toast } from 'antd-mobile'
import { decodePCCatalog, mergePCCatalog, readPCCatalogCache, writePCCatalogCache, type PCCatalogCache } from '../native/pcCatalogCache'
import type { ExperiencePort } from '../native/experience'
import { pcGrants } from '../native/pcGrants'
import { PCRemoteConnection, PCRemoteRequestError, type PCCatalog, type PCGrant, type PCInvitation } from '../protocol/pcRemote'
import type { DomainEvent, SessionSnapshot } from '../protocol/types'
import SessionDetail from './SessionDetail'
import { mergePCHistory, type HistoryPage } from './pcHistoryTimeline'
import HomeButton from './HomeButton'
import PageTransition from './PageTransition'
import { appDisplayName } from '../appDisplayName'
import { directoriesByActivity } from '../native/pcCatalogCache'
import ProjectSessionList from './ProjectSessionList'
import { connectionFailed, createInitialState, eventReceived, reducer, reset, sessionOpened, sessionListStatus, snapshotReceived, type MobileState, type SessionListStatus } from '../session/reducer'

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
const historyPageSize = 8

interface Target {
  directory: string
  sessionId: string
  title: string
  draft?: boolean
}

export function PCRemotePage({ invitation, savedGrant, native, experience, onGrant, onBack, onEditAddress }: {
  invitation: PCInvitation | PCGrant
  savedGrant?: PCGrant
  native: boolean
  experience?: ExperiencePort | null
  onGrant: (grant: PCGrant) => void
  onBack: () => void
  onEditAddress?: () => void
}) {
  const [connection, setConnection] = useState<PCRemoteConnection>()
  const [catalog, setCatalog] = useState<PCCatalog>()
  const [target, setTarget] = useState<Target>()
  const [history, setHistory] = useState<HistoryPage>()
  const lastStatuses = useRef(new Map<string, SessionListStatus>())
  const [directoryPicker, setDirectoryPicker] = useState(false)
  const [historyBaseline, setHistoryBaseline] = useState<ReadonlySet<string>>()
  const [live, dispatch] = useReducer(reducer, undefined, createInitialState)
  const watch = useRef<{ id: string; seq: number; queued?: DomainEvent[] } | null>(null)
  const credential = useRef(invitation)
  const cache = useRef<PCCatalogCache>({ created: [] })
  const cacheLoaded = useRef(false)
  const [onlineDirectories, setOnlineDirectories] = useState<string[]>([])
  const autoRetryUsed = useRef(false)
  const [attempt, setAttempt] = useState(0)
  const [pendingCreate, setPendingCreate] = useState<{ id: string; directory: string }>()
  const [readOnly, setReadOnly] = useState(false)
  const [busy, setBusy] = useState(true)
  const operationInFlight = useRef(false)
  const [error, setError] = useState('')

  async function subscribe(socket: PCRemoteConnection, session: Target) {
    const stream = { id: session.sessionId, seq: -1, queued: [] as DomainEvent[] | undefined }
    watch.current = stream
    try {
      const snapshot = await socket.request({ type: 'subscribe', directory: session.directory, sessionId: session.sessionId }) as SessionSnapshot
      if (watch.current !== stream) return
      if (snapshot.sessionId !== session.sessionId || !snapshot.turn || !Number.isSafeInteger(snapshot.seq)) {
        throw new Error('Invalid session snapshot')
      }
      dispatch(snapshotReceived({ ...snapshot, queuedRequests: snapshot.queuedRequests ?? [] }))
      stream.seq = snapshot.seq
      for (const event of stream.queued ?? []) {
        if (event.seq <= stream.seq) continue
        stream.seq = event.seq
        dispatch(eventReceived(event))
      }
      stream.queued = undefined
    } catch (cause) {
      if (watch.current === stream) watch.current = null
      throw cause
    }
  }

  const currentTarget = useRef<Target | undefined>(undefined)
  useEffect(() => {
    let disposed = false
    let open: PCRemoteConnection | undefined
    let retry: ReturnType<typeof setTimeout> | undefined
    async function load() {
      try {
        if (native && !cacheLoaded.current) {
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
            dispatch(eventReceived(event))
          }
        }
        const original = credential.current
        const existing = savedGrant?.pcId === original.pcId ? savedGrant
          : native && 'code' in original ? await pcGrants.get(original.pcId) : null
        if (disposed) return
        const candidate = 'code' in original && existing
          ? { ...existing, wsUrl: original.wsUrl }
          : original
        const { connection, grant } = await PCRemoteConnection.connect(candidate, onEvent).catch(cause => {
          if (disposed || candidate === original ||
              !(cause instanceof PCRemoteRequestError) || cause.code !== 'authorization_failed') throw cause
          return PCRemoteConnection.connect(original, onEvent)
        })
        open = connection
        if (disposed) { open.close(); return }
        let disconnected = false
        connection.onDisconnect(() => {
          disconnected = true
          if (disposed) return
          watch.current = null
          setConnection(undefined)
          setOnlineDirectories([])
          setDirectoryPicker(false)
          dispatch(connectionFailed({ kind: 'disconnected' }))
          if (!autoRetryUsed.current) {
            autoRetryUsed.current = true
            retry = setTimeout(() => {
              setError('')
              setBusy(true)
              setAttempt(previous => previous + 1)
            }, 1000)
          }
        })
        credential.current = grant
        if (native) {
          if ('code' in original) await pcGrants.save(grant)
          else if (original.pcName !== grant.pcName) await pcGrants.save(grant).catch(() => {})
        }
        if (disposed) return
        onGrant(grant)
        if (disconnected) return
        setConnection(connection)
        try {
          const result = await fetchCatalog(connection)
          if (disposed || disconnected) return
          await applyCatalog(result)
          if (disposed || disconnected) return
          if (attempt > 0 || !('code' in invitation)) Toast.show('目录已刷新')
        } catch {
          if (disposed || disconnected) return
          Toast.show('无法刷新电脑目录')
        }
        const session = currentTarget.current
        if (session) {
          try {
            await openSession(connection, session)
          } catch {
            if (!disposed) setError('无法打开会话')
          }
        }
      } catch (cause) {
        if (disposed) return
        open?.close()
        setError(cause instanceof PCRemoteRequestError && cause.code === 'authorization_failed'
          ? '电脑授权失败，请检查验证码或重新配对'
          : '无法连接电脑或读取目录')
      } finally {
        if (!disposed) setBusy(false)
      }
    }
    queueMicrotask(() => { if (!disposed) void load() })
    return () => { disposed = true; clearTimeout(retry); open?.close() }
  }, [attempt, native, onGrant])

  async function fetchCatalog(socket: PCRemoteConnection): Promise<PCCatalog> {
    const result = decodePCCatalog(await socket.request({ type: 'catalog', created: cache.current.created }))
    if (!result) throw new Error('Invalid catalog response')
    return result
  }

  async function saveCache() {
    if (native) {
      try {
        await writePCCatalogCache(invitation.pcId, cache.current)
      } catch {
        setError('无法保存电脑目录缓存')
      }
    }
  }

  async function applyCatalog(result: PCCatalog) {
    lastStatuses.current.clear()
    cache.current.catalog = mergePCCatalog(cache.current.catalog, result)
    setOnlineDirectories((result.directories ?? []).map(directory => directory.path))
    setCatalog(cache.current.catalog)
    await saveCache()
  }

  function historyKey(session: Target) {
    const grant = credential.current
    return JSON.stringify([grant.pcId, 'deviceId' in grant ? grant.deviceId : null, session.directory, session.sessionId])
  }

  async function read(socket: PCRemoteConnection, next: Target, before?: string, preserveLoaded = false) {
    const key = historyKey(next)
    const page = await socket.request({ type: 'history', directory: next.directory, sessionId: next.sessionId, before, limit: historyPageSize }) as HistoryPage
    if (!page || (!Array.isArray(page.messages) && page.messages !== null)) throw new Error('Invalid history response')
    const cached = detailCache.get(key)?.history
    const latest = page.messages ?? []
    const stored = cached?.messages ?? []
    const joinAt = preserveLoaded && latest.length ? stored.findIndex(message => message.id === latest[0].id) : -1
    const messages = before ? [...latest, ...stored] : [...stored.slice(0, Math.max(0, joinAt)), ...latest]
    const result = {
      before: joinAt >= 0 && cached ? cached.before : page.before,
      messages: [...new Map(messages.map(message => [message.id, message])).values()],
    }
    updateDetailCache(key, { history: result })
    if (currentTarget.current === next) setHistory(result)
    return result
  }

  async function openSession(socket: PCRemoteConnection, next: Target) {
    currentTarget.current = next
    setTarget(next)
    const key = historyKey(next)
    const cached = detailCache.get(key)
    setHistory(cached?.history)
    setHistoryBaseline(cached?.baseline)
    dispatch(sessionOpened(cached?.live ?? null))
    setReadOnly(false)
    setError('')
    let baseline = cached?.history
    if (!next.draft && !baseline) {
      try { baseline = await read(socket, next) } catch { /* Retry after subscribing. */ }
    }
    if (currentTarget.current !== next) return
    if (!cached?.baseline && (baseline || next.draft)) {
      const ids = new Set(baseline?.messages?.map(message => message.id))
      setHistoryBaseline(ids)
      updateDetailCache(key, { baseline: ids })
    }
    try {
      await subscribe(socket, next)
    } catch (cause) {
      if (!(cause instanceof PCRemoteRequestError) || cause.code !== 'session_read_only') throw cause
      if (currentTarget.current === next) setReadOnly(true)
      if (baseline) return
    }
    if (!next.draft && !cached?.history && currentTarget.current === next) {
      try {
        await read(socket, next, undefined, true)
      } catch {
        if (!baseline && currentTarget.current === next) setError('无法读取会话历史')
      }
    }
  }

  async function run(operation: () => Promise<unknown>, failure: string) {
    if (busy || operationInFlight.current) return
    operationInFlight.current = true
    setBusy(true)
    setError('')
    try { await operation() } catch { setError(failure) } finally {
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
    let result: Omit<Target, 'title'>
    try {
      result = await (query
        ? socket.request({ type: 'create_status', createRequestId: request.id })
        : socket.request({ type: 'create', directory: request.directory }, request.id)) as Omit<Target, 'title'>
      if (result?.directory !== request.directory || !result.sessionId) throw new Error('Invalid create result')
    } catch (cause) {
      if (cause instanceof PCRemoteRequestError && !['create_pending', 'create_unknown'].includes(cause.code)) {
        setPendingCreate(undefined)
        setError('电脑未能新建会话')
      } else {
        setError('新建结果尚未确认，可查询原请求')
      }
      return
    }
    setPendingCreate(undefined)
    cache.current.created = [...new Set([...cache.current.created, result.sessionId])]
    await saveCache()
    await openSession(socket, { ...result, title: '新会话', draft: true })
    try {
      await applyCatalog(await fetchCatalog(socket))
    } catch {
      setError('会话已新建，目录暂未刷新')
    }
  }

  function reconnect() {
    autoRetryUsed.current = false
    setBusy(true)
    setError('')
    setAttempt(previous => previous + 1)
  }

  useEffect(() => {
    if (target && live.sessionId === target.sessionId) {
      updateDetailCache(historyKey(target), { live })
    }
  }, [target, live])

  function closeSession() {
    const sessionId = watch.current?.id
    if (connection && sessionId) {
      void connection.request({ type: 'unsubscribe', sessionId }).catch(() => undefined)
    }
    if (target && live.sessionId === target.sessionId) {
      const status = sessionListStatus(live)
      if (status) lastStatuses.current.set(target.sessionId, status)
    }
    currentTarget.current = undefined
    watch.current = null
    setTarget(undefined)
    setHistory(undefined)
    dispatch(reset())
    setError('')
  }

  if (target) {
    const subscribed = live.sessionId === target.sessionId
    const cancelTarget = connection && subscribed ? live.progressRequestId || null : null
    return renderPage(<SessionDetail key={target.sessionId}
      record={{ sessionId: target.sessionId, name: target.title || target.sessionId, wsUrl: invitation.wsUrl,
        pairToken: '', expiresAt: '', lastConnectedAt: null, status: connection ? 'connected' : 'disconnected' }}
      state={{ ...live, phase: connection ? live.phase : 'disconnected',
        messages: mergePCHistory(history?.messages ?? [], subscribed ? live.messages : [], historyBaseline),
        canSend: Boolean(connection && subscribed && live.canSend && !busy),
        canResolveAction: Boolean(connection && subscribed && live.canResolveAction && !busy), canSteerQueue: false }}
      experience={experience} hideComposer={!subscribed}
      turnStatus={readOnly ? '只读' : connection && subscribed ? live.turnStatus ?? 'idle' : 'unknown'}
      pairingInvalid={false} cancelTarget={cancelTarget} managementBusy={busy}
      onBack={closeSession} onHome={onBack} onReconnect={reconnect}
      onResolveAction={resolution => {
        if (!connection || !subscribed || !live.canResolveAction || busy) return false
        void run(async () => {
          await connection.request({ type: 'resolve_action', directory: target.directory, sessionId: target.sessionId, ...resolution })
        }, '电脑未确认此操作，请核对待处理事项')
        return true
      }}
      onCancelTurn={turnRequestId => {
        if (!connection || busy || turnRequestId !== cancelTarget) return false
        void run(async () => {
          await connection.request({ type: 'cancel_turn', directory: target.directory, sessionId: target.sessionId, turnRequestId })
        }, '电脑未确认取消，请核对当前会话')
        return true
      }}
      onCancelQueued={() => false}
      onPermissionModeChange={permissionMode => {
        if (!connection || !subscribed || !live.canSend || busy) return
        void run(async () => {
          await connection.request({ type: 'set_permission_mode', directory: target.directory, sessionId: target.sessionId, permissionMode })
        }, '电脑未确认权限模式切换')
      }}
      onSendAttachments={async (text, attachments) => {
        if (!connection || !subscribed || !live.canSend || busy) return 'rejected'
        try {
          await connection.request({ type: 'send_attachments', directory: target.directory, sessionId: target.sessionId, text, attachments })
          return 'accepted'
        } catch (cause) {
          return cause instanceof PCRemoteRequestError ? 'rejected' : 'unknown'
        }
      }}
      onSend={text => {
        if (!connection || !subscribed || !live.canSend) return
        void run(async () => {
          try {
            await connection.request({ type: 'send_text', directory: target.directory, sessionId: target.sessionId, text })
          } catch (cause) {
            if (!(cause instanceof PCRemoteRequestError)) throw cause
            setError('电脑未能发送消息，请确认会话可用后重试')
          }
        }, '未确认发送结果，请先核对会话')
      }}
      onRefreshHistory={connection && !busy ? () => void run(
        () => read(connection, target), '无法刷新会话历史',
      ) : undefined}
      onLoadOlder={history?.before && connection && !busy ? () => {
        const before = history.before
        void run(() => read(connection, target, before), '无法读取会话历史')
      } : undefined}
      historyControls={<>
        {busy && <p role="status">正在加载…</p>}
        {error && <p role="alert">{error}</p>}
        {!connection && <p>连接电脑后可读取会话详情</p>}
        {readOnly && <p role="status">当前电脑服务未持有此会话，只能查看历史。</p>}
        {history?.before && <Button disabled={busy || !connection} onClick={() => connection && void run(
          () => read(connection, target, history.before), '无法读取会话历史',
        )}>加载更早消息</Button>}
        {readOnly && history?.messages?.length === 0 && <p>暂无历史消息</p>}
      </>}
    />)
  }

  return renderPage(<div className="mobile-settings-page">
    <div className="mobile-safe-area-header"><NavBar onBack={onBack} right={<HomeButton onClick={onBack} />}>{appDisplayName}</NavBar></div>
    <div className="mobile-settings-content">
      <PullToRefresh onRefresh={async () => {
        if (busy) return
        if (!connection) { reconnect(); return }
        try {
          await applyCatalog(await fetchCatalog(connection))
          Toast.show('目录已刷新')
        } catch {
          Toast.show('无法刷新电脑目录')
        }
      }}>
      {busy && <p role="status">正在加载…</p>}
      {error && <p role="alert">{error}</p>}
      {pendingCreate && <Button disabled={!connection || busy} onClick={() => connection && void run(
        () => finishCreate(connection, pendingCreate, true), '无法查询新建结果',
      )}>查询新建结果</Button>}
      {catalog && (() => {
        const address = new URL(invitation.wsUrl).hostname
        const name = 'token' in credential.current ? credential.current.pcName : undefined
        const key = `pc:${invitation.pcId}`
        const directories = directoriesByActivity(catalog)
        const summaries = directories.flatMap(directory => (directory.sessions ?? []).map(session => ({
          ...session, directory: directory.path,
        })))
        return <>
          {directories.length === 0 && <p>电脑上没有可同步的目录</p>}
          <ProjectSessionList revisedLayout compactPCHeader
            onEditPC={onEditAddress}
            catalogPC={{ key, address, name, directories: directories.map(directory => directory.path) }}
            pcProbeResults={{ [key]: { ip: address, ok: Boolean(connection) } }}
            sessions={summaries.map(session => {
              const status = lastStatuses.current.get(session.sessionId) ?? session.status
              const online = connection && onlineDirectories.includes(session.directory)
              return {
                sessionId: session.sessionId, wsUrl: invitation.wsUrl, pcId: invitation.pcId, pcName: name || address,
                pairToken: '', expiresAt: '', name: session.title || session.sessionId, customName: true,
                lastConnectedAt: null, status: online ? 'connected' : 'disconnected',
                runtimeState: { ...createInitialState(), connection: online ? 'connected' : 'disconnected', projectCwd: session.directory,
                  cachedListStatus: online || status === 'complete' || status === 'interrupted' ? status : undefined,
                  lastActivityAt: session.lastModified > 0 && session.lastModified <= 8.64e15 ? new Date(session.lastModified).toISOString() : null },
              }
            })}
            managementFeedback={Object.fromEntries((catalog.unresolved ?? []).map(id => [id, '待电脑确认']))}
            onCreateInDirectory={connection && !busy && !pendingCreate ? directory => {
              if (!onlineDirectories.includes(directory)) { setError('此目录尚未同步到电脑'); return }
              void run(() => create(connection, directory), '无法打开新会话')
            } : undefined}
            onOpen={id => {
              const session = summaries.find(item => item.sessionId === id)
              if (busy || !session) return
              const next = { directory: session.directory, sessionId: id, title: session.title, draft: session.lastModified === 0 }
              if (connection) void run(() => openSession(connection, next), '无法打开会话')
              else {
                currentTarget.current = next
                setTarget(next)
                const cached = detailCache.get(historyKey(next))
                setHistory(cached?.history)
                setHistoryBaseline(cached?.baseline)
                dispatch(sessionOpened(cached?.live ?? null))
                setError('')
              }
            }}
          />
          <Button block color="primary" disabled={!connection || busy || Boolean(pendingCreate) || onlineDirectories.length === 0}
            onClick={() => setDirectoryPicker(true)}>新建会话</Button>
          <Dialog visible={directoryPicker} title="选择工作目录" destroyOnClose
            closeOnAction onClose={() => setDirectoryPicker(false)}
            content={directories.filter(directory => onlineDirectories.includes(directory.path)).map(({ path }) =>
              <Button key={path} block disabled={!connection || busy || Boolean(pendingCreate)} onClick={() => {
                setDirectoryPicker(false)
                if (connection) void run(() => create(connection, path), '无法打开新会话')
              }}>{path}</Button>)}
            actions={[{ key: 'cancel', text: '取消' }]} />
        </>
      })()}
      </PullToRefresh>
    </div>
  </div>)

  function renderPage(content: React.ReactNode) {
    return <PageTransition pageKey={target ? `pc-detail:${target.sessionId}` : 'pc-list'}
      direction={target ? 'forward' : 'back'} onEdgeBack={target ? closeSession : onBack}>
      {content}
    </PageTransition>
  }
}
