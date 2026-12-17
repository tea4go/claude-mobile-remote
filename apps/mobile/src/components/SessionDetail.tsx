import type { Attachment, AttachmentSendResult } from '../protocol/types'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { ExperiencePort } from '../native/experience'
import TurnLoading from './TurnLoading'
import HomeButton from './HomeButton'
import PCDetailHeader, { type PCInfo } from './PCDetailHeader'
import { Button, NavBar, Popup, SpinLoading, Toast } from 'antd-mobile'
import { LeftOutline } from 'antd-mobile-icons'
import MessageComposer from './MessageComposer'
import MessageFeed from './MessageFeed'
import type { LoadToolDetail } from './ToolDetailPage'
import PendingActionCard from './PendingActionCard'
import QueuedRequestList from './QueuedRequestList'
import SessionStatus from './SessionStatus'
import {
  FONT_SIZE_COMPACT,
  FONT_SIZE_H1,
  GLASS_SURFACE_STYLE,
  SESSION_BACKGROUND,
} from './ui'
import type { ActionResolution } from '../protocol/client'
import type { PermissionMode } from '../protocol/types'
import type { MobileState } from '../session/reducer'
import type { SessionRecord } from '../session/store'

interface SessionDetailProps {
  topSafeArea?: boolean
  textOnly?: boolean
  composerPlaceholder?: string
  hideComposer?: boolean
  liveProcessWindow?: boolean
  dynamicInputStatus?: boolean
  historyIds?: ReadonlySet<string>
  modelServices?: ReactNode
  historyControls?: ReactNode
  connectionNotice?: ReactNode
  pc?: PCInfo
  onLoadOlder?: () => void
  loadingOlder?: boolean
  experience?: ExperiencePort | null
  record: SessionRecord
  state: MobileState
  turnStatus: string
  pairingInvalid: boolean
  canRetryPairing?: boolean
  // 当前可取消 Turn 的 request ID；无可取消 Turn 时为 null。
  cancelTarget: string | null
  onBack: () => void
  onHome?: () => void
  onReconnect: () => void
  onSendAttachments?: (text: string, attachments: Attachment[]) => Promise<AttachmentSendResult>
  onSend: (text: string) => void
  onPermissionModeChange?: (mode: PermissionMode) => void
  onResolveAction: (resolution: ActionResolution) => boolean | void
  onCancelTurn: (requestId: string) => boolean | void
  onCancelQueued: (requestId: string) => boolean | void
  onSteerQueued?: (requestId: string) => boolean | void
  loadToolDetail?: LoadToolDetail
  managementBusy?: boolean
  managementFeedback?: string | null
}

// 会话详情页（B1）：单个 Session 的状态栏、消息流与输入区。
// 连接生命周期由 App 持有，这里只呈现状态并回传操作。
export default function SessionDetail({
  topSafeArea = true,
  textOnly = false,
  composerPlaceholder,
  hideComposer = false,
  liveProcessWindow,
  dynamicInputStatus,
  historyIds,
  historyControls,
  connectionNotice,
  modelServices,
  onLoadOlder,
  loadingOlder = false,
  pc,
  experience,
  record,
  state,
  turnStatus,
  pairingInvalid,
  canRetryPairing = false,
  cancelTarget,
  onBack,
  onHome,
  onReconnect,
  onSend,
  onSendAttachments,
  onPermissionModeChange = () => undefined,
  onResolveAction,
  onCancelTurn,
  onCancelQueued,
  loadToolDetail,
  onSteerQueued,
  managementBusy = false,
  managementFeedback = null,
}: SessionDetailProps) {
  const showReconnect =
    pc ? pc.connection === '已断开' : (state.phase === 'disconnected' || state.phase === 'protocolError') && (!pairingInvalid || canRetryPairing)
  // 所有命令共用单在途门控（B2 §5）：取消类命令不依赖 canSend，
  // 因为等待待处理事项时自由文本被禁用但仍应可取消。
  const online = !pairingInvalid && state.phase === 'connected' && state.connection === 'connected' && (!pc || pc.connection === '已连接')
  const displayedTurn = !online && (turnStatus === 'running' || turnStatus === 'waiting') ? '已中断' : turnStatus
  const sessionUsable = state.sessionStatus !== 'stopped' && state.sessionStatus !== 'failed'
  const backgroundRunning = online && sessionUsable &&
    state.subagentTasks?.some(task => task.status === 'running') === true
  const commandReady =
    !pairingInvalid && state.phase === 'connected' && state.pendingCommand === null && !managementBusy
  const cancelRequested = state.pendingCommand?.kind === 'cancel_turn'
  const contentScrollRef = useRef<HTMLDivElement>(null)
  function revealLatestAfterSend() {
    const container = contentScrollRef.current
    requestAnimationFrame(() => {
      if (container && container === contentScrollRef.current) container.scrollTop = container.scrollHeight
    })
  }
  const contentRef = useRef<HTMLDivElement>(null)
  const [scrollEdges, setScrollEdges] = useState({ top: true, bottom: true })
  useEffect(() => {
    const element = contentScrollRef.current
    if (!element) return
    const update = () => {
      const top = element.scrollTop <= 1
      const bottom = element.scrollHeight - element.clientHeight - element.scrollTop <= 1
      setScrollEdges(previous => previous.top === top && previous.bottom === bottom ? previous : { top, bottom })
    }
    element.addEventListener('scroll', update, { passive: true })
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update)
    observer?.observe(element)
    if (contentRef.current) observer?.observe(contentRef.current)
    update()
    return () => { element.removeEventListener('scroll', update); observer?.disconnect() }
  }, [record.sessionId])
  // 贴顶加载更早历史沿用 InfiniteScroll 的判定模型：顶部哨兵真正进入可视区才加载，
  // 离开可视区后才重新武装。按位置判断而不是按滚动距离判断，向下滚动、内容补位
  // 触发的滚动都不会命中，也不会在补位后连续翻页。
  const sentinelRef = useRef<HTMLDivElement>(null)
  const loadOlderState = useRef<{ load?: () => void; loading: boolean }>({ loading: false })
  useEffect(() => { loadOlderState.current = { load: onLoadOlder, loading: loadingOlder } })
  useEffect(() => {
    const container = contentScrollRef.current
    const sentinel = sentinelRef.current
    if (!container || !sentinel || typeof IntersectionObserver === 'undefined') return
    let armed = true
    let pullStart: number | undefined
    const requestPage = () => {
      const { load, loading } = loadOlderState.current
      if (!load || loading) return
      pullStart = undefined
      armed = false
      load()
    }
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) armed = true
        else if (armed) requestPage()
      }
    }, { root: container })
    // A collapsed tool batch can leave the sentinel visible. A fresh pull
    // at the top may advance without an artificial trip away from the edge.
    const startPull = (event: TouchEvent) => {
      pullStart = !armed && !loadOlderState.current.loading && container.scrollTop <= 1 &&
        event.touches.length === 1 ? event.touches[0].clientY : undefined
    }
    const movePull = (event: TouchEvent) => {
      if (pullStart === undefined || event.touches.length !== 1) return
      const distance = event.touches[0].clientY - pullStart
      if (container.scrollTop > 1 || distance < -8) pullStart = undefined
      else if (distance >= 16) requestPage()
    }
    observer.observe(sentinel)
    container.addEventListener('touchstart', startPull, { passive: true })
    container.addEventListener('touchmove', movePull, { passive: true })
    return () => {
      observer.disconnect()
      container.removeEventListener('touchstart', startPull)
      container.removeEventListener('touchmove', movePull)
    }
  }, [record.sessionId])
  const [queueOpen, setQueueOpen] = useState(false)
  const showQueue = state.canSteerQueue && state.queuedRequests.length > 0
  const queueOperation = useRef<{ kind: 'cancel' | 'steer'; previousError: MobileState['lastError'] } | null>(null)
  useEffect(() => {
    if (!showQueue || state.pendingAction !== null) setQueueOpen(false)
  }, [showQueue, state.pendingAction])
  useEffect(() => {
    setQueueOpen(false)
    queueOperation.current = null
  }, [record.sessionId])
  useEffect(() => {
    const operation = queueOperation.current
    if (!operation) return
    if (state.lastError !== null && state.lastError !== operation.previousError) {
      Toast.show({ content: operation.kind === 'steer' && state.lastError.code === 'turn_not_cancellable' ? '当前回复无法引导，请等待执行或刷新队列' : state.lastError.message })
      queueOperation.current = null
    } else if (state.phase !== 'connected') {
      Toast.show({ content: '连接已断开，队列操作结果待重新连接后确认' })
      queueOperation.current = null
    } else if (state.pendingCommand === null) {
      queueOperation.current = null
    }
  }, [state])
  const operateQueue = (requestId: string, operation: typeof onSteerQueued, kind: 'cancel' | 'steer') => {
    if (!sessionUsable || !commandReady || !operation) {
      Toast.show({ content: '当前无法操作队列，请检查连接后重试' })
      return
    }
    queueOperation.current = { kind, previousError: state.lastError }
    if (operation(requestId) === false) {
      queueOperation.current = null
      Toast.show({ content: '队列已变化或操作未受理，请检查后重试' })
    } else if (kind === 'steer') {
      setQueueOpen(false)
    }
  }
  const disabledReason = pairingInvalid
    ? '配对已失效，请返回列表重新配对'
    : state.sessionStatus === 'stopped'
      ? '会话已结束，无法输入'
      : state.sessionStatus === 'failed'
        ? '会话已失败，无法输入'
        : state.phase !== 'connected'
          ? '连接不可用，暂时无法输入'
          : state.pendingAction !== null
            ? '请先处理待确认事项'
            : state.pendingCommand !== null
              ? '正在处理上一项操作，请稍后'
              : '当前会话暂不可输入'
  const showDetailNotices = state.sessionStatus === 'stopped' || state.sessionStatus === 'failed' ||
    state.sessionError !== null || managementFeedback !== null || state.lastNotice !== null ||
    pairingInvalid || state.phase === 'protocolError' || state.lastError !== null

  return (
    <div
      className={pc ? 'pc-session' : undefined}
      style={{
        height: '100%',
        background: pc ? 'var(--detail-bg)' : SESSION_BACKGROUND,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
      }}
    >
      {/* 导航、状态与输入栏固定，中间的详情和消息共用滚动区。 */}
      <div className={`${topSafeArea ? 'mobile-safe-area-header' : ''} session-detail-header${onHome ? ' session-detail-header--home' : ''}`} style={GLASS_SURFACE_STYLE}>
        <NavBar back="" backIcon={<LeftOutline aria-label="返回" fontSize={24} />} onBack={onBack} right={<div className="session-detail-header-actions">
          {showReconnect && (pc
            ? <button type="button" className="pc-detail-reconnect" onClick={onReconnect}>重新连接</button>
            : <Button size="mini" color="primary" onClick={onReconnect}>重新连接</Button>)}
          {!pc && onHome && <HomeButton onClick={onHome} />}
        </div>}>
          <div className="session-detail-heading">
            <span className="session-detail-title">{record.name}</span>
            {pc ? <PCDetailHeader notice={connectionNotice} onReconnect={onReconnect} pc={pc} state={state} onMode={onPermissionModeChange} /> : <SessionStatus
              connection={pairingInvalid ? 'disconnected' : state.connection}
              sessionStatus={state.sessionStatus}
              sessionError={state.sessionError}
              turnStatus={displayedTurn}
              backgroundRunning={backgroundRunning}
              queueDepthHint={state.queueDepthHint}
              variant="compact"
            />}
          </div>
        </NavBar>
      </div>
      {historyControls}
      {!pc && state.cachedAt != null && <div role="status" style={{ padding: '8px 16px', fontSize: FONT_SIZE_COMPACT, color: '#666' }}>本地缓存 · {new Date(state.cachedAt).toLocaleString()} · 运行状态待连接 PC 确认</div>}
      <div style={{ flex: 1, minHeight: 0, position: 'relative' }}>
      <div
        ref={contentScrollRef}
        data-testid="detail-scroll" data-message-scroll=""
        style={{ height: '100%', overflowY: 'auto', overflowX: 'hidden', overflowAnchor: 'none', overscrollBehavior: 'none', position: 'relative', isolation: 'isolate' }}
      >
      <div ref={sentinelRef} aria-hidden="true" data-testid="history-sentinel" style={{ height: 1 }} />
      <div ref={contentRef}>
      {!pc && showDetailNotices && <div style={{ flexShrink: 0, padding: '8px 16px', display: 'flex', flexDirection: 'column', gap: 8 }}>
        <SessionStatus
          connection={pairingInvalid ? 'disconnected' : state.connection}
          sessionStatus={state.sessionStatus}
          sessionError={state.sessionError}
          turnStatus={displayedTurn}
          queueDepthHint={state.queueDepthHint}
          variant="details"
        />
        {managementFeedback !== null && <div role="status">{managementFeedback}</div>}
        {/* 不支持通知（B2 §4.4）：只提示并引导回电脑端，不断开连接。 */}
        {state.lastNotice !== null && (
          <div
            data-testid="session-notice"
            style={{ fontSize: FONT_SIZE_COMPACT, color: '#8a5a00' }}
          >
            {state.lastNotice.message}
          </div>
        )}
        {pairingInvalid && <div style={{ color: '#e00' }}>{canRetryPairing ? '配对验证未通过，可重试连接；仍失败时请重新配对' : '配对已失效，请返回列表重新配对'}</div>}
        {state.phase === 'protocolError' && !pairingInvalid && (
          <div style={{ color: '#e00' }}>状态异常，请重新连接以获取最新状态</div>
        )}
        {state.lastError !== null && (
          <div style={{ color: '#e00' }}>{state.lastError.message}</div>
        )}
      </div>}
      <div style={{ padding: '0 var(--page-padding-x, 16px)' }}>
        <MessageFeed liveProcessWindow={liveProcessWindow} dynamicInputStatus={dynamicInputStatus} historyIds={historyIds} messages={state.messages} subagentTasks={state.subagentTasks} scrollContainerRef={contentScrollRef} loadToolDetail={loadToolDetail} connected={online} />
      </div>
      </div>
      </div>
      {/* 加载指示悬浮在顶部，避免插入占位后正文跳动。 */}
      {loadingOlder && <div className="detail-history-loading" role="status" aria-label="加载更早消息"><SpinLoading color="primary" /></div>}
      {!scrollEdges.bottom && <div className="detail-scroll-navigation">
        <button type="button" className="composer-scroll-button" aria-label="到底部" onClick={() => contentScrollRef.current?.scrollTo({ top: contentScrollRef.current.scrollHeight, behavior: 'smooth' })}>↓</button>
      </div>}
      </div>
      <div
        style={{
          ...GLASS_SURFACE_STYLE,
          position: 'relative',
          zIndex: 1,
          background: pc ? 'var(--detail-bg)' : '#fff',
          padding: '8px 16px calc(8px + env(safe-area-inset-bottom, 0px))',
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
          flexShrink: 0,
        }}
      >
        {/* 事项出现即弹出；收起后可再次打开，事项仍待处理。 */}
        {!hideComposer && online && state.pendingAction !== null && (
          <PendingActionCard
            action={state.pendingAction}
            status={pc ? <TurnLoading waiting progress={state.progress} /> : undefined}
            enabled={state.canResolveAction}
            onResolve={onResolveAction}
          />
        )}
        {state.steeringRequests.length > 0 && <div className="queued-request-list__steering" role="status">
          {state.steeringRequests.map(item => <div key={item.requestId}>
            {item.preview && <div className="queued-request-list__preview">{item.preview}</div>}
            <div className="queued-request-list__meta">已发送，等待 Claude 处理</div>
          </div>)}
        </div>}
        {!hideComposer && <MessageComposer
          pcDetail={!!pc}
          textOnly={textOnly}
          placeholder={showReconnect ? '设备离线，无法继续对话' : composerPlaceholder}
          experience={experience}
          enabled={online && state.canSend}
          disabledReason={disabledReason}
          onSend={text => {
            onSend(text)
            revealLatestAfterSend()
          }}
          onSendAttachments={onSendAttachments && ((text, attachments) => {
            revealLatestAfterSend()
            return onSendAttachments(text, attachments)
          })}
          permissionMode={state.permissionMode}
          onPermissionModeChange={onPermissionModeChange}
          queueCount={showQueue ? state.queuedRequests.length : 0}
          queueOpen={queueOpen}
          onOpenQueue={() => setQueueOpen(true)}
          progress={state.progress}
          turnWaiting={online && state.pendingAction !== null}
          turnRunning={sessionUsable && online && cancelTarget !== null}
          backgroundRunning={backgroundRunning}
          cancelTarget={cancelTarget}
          cancelEnabled={sessionUsable && commandReady && !cancelRequested}
          onCancelTurn={onCancelTurn}
          permissionPending={state.pendingAction?.kind === 'tool_approval'}
          modelServices={modelServices}
        />}
      </div>
      <Popup visible={queueOpen && showQueue} onMaskClick={() => setQueueOpen(false)} onClose={() => setQueueOpen(false)} showCloseButton bodyStyle={{ borderTopLeftRadius: 20, borderTopRightRadius: 20, maxHeight: '70dvh', display: 'flex', flexDirection: 'column', padding: '16px 16px max(20px, env(safe-area-inset-bottom, 0px))' }}>
        <div style={{ fontSize: FONT_SIZE_H1, fontWeight: 600, paddingRight: 32, marginBottom: 16 }}>排队队列（{state.queuedRequests.length}）</div>
        {state.phase !== 'connected' && <div role="status" style={{ marginBottom: 12, color: '#888' }}>连接已断开，显示上次队列；重新连接后更新</div>}
        <div style={{ overflowY: 'auto', minHeight: 0 }}>
          <QueuedRequestList requests={state.queuedRequests} enabled={sessionUsable && commandReady} onCancel={(id) => operateQueue(id, onCancelQueued, 'cancel')} onSteer={state.canSteerQueue && cancelTarget !== null && state.pendingAction === null && onSteerQueued ? (id) => operateQueue(id, onSteerQueued, 'steer') : undefined} />
        </div>
      </Popup>
    </div>
  )
}
