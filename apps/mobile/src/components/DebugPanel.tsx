import SessionIcon from './SessionIcon'
import { debugButtonPosition } from '../debug/placement'
import { Capacitor } from '@capacitor/core'
import { Preferences } from '@capacitor/preferences'
import { nativeExperience } from '../native/experience'
import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { debugLog, debugObject, observeDebugErrors, type DebugEntry } from '../debug/log'
import { groupPCs } from './pcGroups'
import { type SessionListItem } from './ProjectSessionList'
import './DebugPanel.css'

const positionKey = 'cmr.settings.debugPosition'
const isNativeMobile = () => ['ios', 'android'].includes(Capacitor.getPlatform())

const networkSummary: Record<string, string> = {
  heartbeat_sent: '会话心跳：正在检查', heartbeat_received: '会话心跳：连接正常', heartbeat_timeout: '会话心跳：检查超时',
  pc_probe_ok: 'PC 探测连接成功', pc_probe_failed: 'PC 探测连接失败', pc_probe_timeout: 'PC 探测连接超时',
  heartbeat_unavailable: '电脑版本不支持连接检查', network_offline: '手机网络已断开',
  started: '正在连接电脑', socket_open: '已连接电脑，正在验证', authenticated: '验证通过，正在同步会话',
  ready: '会话连接成功', connect_timeout: '连接电脑超时', connect_failed: '连接电脑失败', auth_timeout: '配对验证超时',
  snapshot_timeout: '会话同步超时', attempt_timeout: '连接超时', command_timeout: '操作响应超时，结果未知',
  socket_error: '连接失败，原因未知', constructor_error: '无法创建连接', socket_closed: '连接已断开',
  pairing_invalid: '配对验证被拒绝', protocol_error: '连接数据或协议异常', cancelled: '已关闭连接',
  manual_retry: '正在重新连接', protocol_retry: '正在使用兼容版本重新连接',
  wake_check_failed: '前台连接检查失败', load_error: '同步电脑状态失败', pair_error: '电脑配对失败',
  pc_lookup_timeout: '查询电脑服务超时', pc_lookup_error: '查询电脑服务失败',
  pc_request_timeout: '电脑请求响应超时', pc_request_error: '电脑拒绝请求', pc_request_closed: '请求因连接断开中止',
}

function displayMessage(entry: DebugEntry): string {
  return entry.category === 'network' && entry.code ? networkSummary[entry.code] ?? entry.text : entry.text
}

export default function DebugPanel({ pageKey, sessions = [] }: { pageKey?: string; sessions?: SessionListItem[] }) {
  const { enabled } = useSyncExternalStore(debugLog.subscribe, debugLog.getSnapshot)
  useEffect(observeDebugErrors, [])
  return enabled ? <EnabledDebugPanel pageKey={pageKey} sessions={sessions} /> : null
}

function EnabledDebugPanel({ pageKey, sessions }: { pageKey?: string; sessions: SessionListItem[] }) {
  const groups = groupPCs(sessions)
  function contextFields(entry: DebugEntry): string[] {
    const fields: string[] = []
    if (entry.stage === 'http' && entry.target) fields.push(`[HTTP]: ${entry.target}`)
    else if (entry.target && /^(ws|wss):/.test(entry.target)) fields.push(`[WS]: ${entry.target}`)
    if (entry.connectionId !== undefined) {
      const object = debugObject(entry.connectionId)
      const pc = object && groups.find(group => object.kind === 'pc' ? group.key === object.key : group.sessions.some(session => session.sessionId === object.key))
      if (pc) {
        fields.push(`[PC]: ${pc.label}`)
        const session = object?.kind === 'session' ? pc.sessions.find(item => item.sessionId === object.key) : undefined
        if (session?.runtimeState?.projectCwd) fields.push(`[目录]: ${session.runtimeState.projectCwd}`)
        if (session) fields.push(`[session]: ${session.sessionId}`)
      } else fields.push('[PC]: 关联对象不可用')
    }
    if (entry.sessionId && !fields.some(field => field.startsWith('[session]: '))) fields.push(`[session]: ${entry.sessionId}`)
    if (entry.target) {
      try { fields.push(`[IP]: ${new URL(entry.target).host}`) } catch { /* target is already sanitized */ }
    }
    if (entry.stage) fields.push(`[阶段]: ${entry.stage}`)
    if (entry.elapsedMs !== undefined || entry.timeoutMs !== undefined) {
      const timing = [
        entry.elapsedMs !== undefined ? `耗时 ${entry.elapsedMs}ms` : '',
        entry.timeoutMs !== undefined ? `上限 ${entry.timeoutMs}ms` : '',
      ].filter(Boolean).join(' / ')
      if (timing) fields.push(`[计时]: ${timing}`)
    }
    const statusParts = [
      entry.httpStatus !== undefined ? `HTTP ${entry.httpStatus}` : '',
      entry.readyState !== undefined ? `readyState=${entry.readyState}` : '',
      entry.closeCode !== undefined ? `closeCode=${entry.closeCode}` : '',
      entry.online === false ? '系统离线' : entry.online === true ? '系统在线' : '',
    ].filter(Boolean)
    if (statusParts.length) fields.push(`[状态]: ${statusParts.join(' · ')}`)
    if (entry.reason) fields.push(`[原因]: ${entry.reason}`)
    return fields
  }
  const { entries } = useSyncExternalStore(debugLog.subscribe, debugLog.getSnapshot)
  const floatRef = useRef<HTMLButtonElement>(null)
  const preferred = useRef<{ x: number; y: number } | null>(null)
  const drag = useRef<{ id: number; pointerX: number; pointerY: number; x: number; y: number } | null>(null)
  const didDrag = useRef(false)
  const moved = useRef(false)
  const updatePosition = useRef<() => void>(() => {})
  const [open, setOpen] = useState(false)
  const [logScale, setLogScale] = useState(1)
  const overlayRef = useRef<HTMLDivElement>(null)
  const logScaleRef = useRef(1)
  const [feedback, setFeedback] = useState('')
  const [minimumLevel, setMinimumLevel] = useState<'debug' | 'info' | 'notice' | 'warn' | 'error'>('notice')
  const levels = { debug: 0, info: 1, notice: 2, warn: 3, error: 4 } as const
  const visibleEntries = entries.filter(entry => levels[entry.level ?? (entry.category === 'error' ? 'error' : 'info')] >= levels[minimumLevel])
  useEffect(() => {
    const openDebug = () => { setFeedback(''); setOpen(true) }
    window.addEventListener('mobile-open-debug', openDebug)
    return () => window.removeEventListener('mobile-open-debug', openDebug)
  }, [])
  useEffect(() => {
    let frame = 0
    const activePage = document.querySelector('[data-mobile-page-active]')
    const actions = activePage?.querySelector('[data-debug-bottom-actions]')
    const buildFooter = activePage?.querySelector('.mobile-entry-page__build')
    function update() {
      const button = floatRef.current
      if (!button) return
      const viewport = window.visualViewport
      const safeArea = getComputedStyle(button)
      const focused = document.activeElement?.closest('textarea, input:not([type="file"]):not([type="hidden"])')
      const position = debugButtonPosition({
        left: viewport?.offsetLeft ?? 0, top: viewport?.offsetTop ?? 0,
        width: viewport?.width ?? window.innerWidth, height: viewport?.height ?? window.innerHeight,
      }, button.offsetWidth, button.offsetHeight, {
        right: parseFloat(safeArea.getPropertyValue('--debug-safe-right')) || 0,
        bottom: parseFloat(safeArea.getPropertyValue('--debug-safe-bottom')) || 0,
      }, preferred.current, focused?.getBoundingClientRect().top, actions?.getBoundingClientRect().top)
      button.style.left = `${position.x}px`
      button.style.top = `${position.y}px`
    }
    updatePosition.current = update
    function schedule() { cancelAnimationFrame(frame); frame = requestAnimationFrame(update) }
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule)
    if (actions) observer?.observe(actions)
    if (buildFooter) observer?.observe(buildFooter)
    window.addEventListener('resize', schedule)
    window.addEventListener('scroll', schedule, true)
    window.addEventListener('focusin', schedule)
    window.addEventListener('focusout', schedule)
    window.visualViewport?.addEventListener('resize', schedule)
    window.visualViewport?.addEventListener('scroll', schedule)
    schedule()
    return () => {
      cancelAnimationFrame(frame)
      observer?.disconnect()
      window.removeEventListener('resize', schedule); window.removeEventListener('scroll', schedule, true)
      window.removeEventListener('focusin', schedule); window.removeEventListener('focusout', schedule)
      window.visualViewport?.removeEventListener('resize', schedule); window.visualViewport?.removeEventListener('scroll', schedule)
    }
  }, [pageKey])
  useEffect(() => {
    if (!isNativeMobile()) return
    let active = true
    void Preferences.get({ key: positionKey }).then(({ value }) => {
      if (!active || moved.current || value === null) return
      const point = JSON.parse(value)
      if (Number.isFinite(point?.x) && Number.isFinite(point?.y)) {
        preferred.current = point
        updatePosition.current()
      }
    }).catch(() => {})
    return () => { active = false }
  }, [])
  useEffect(() => {
    if (!open) return
    const overlay = overlayRef.current
    if (!overlay) return
    let pinch: { distance: number; scale: number; inEntries: boolean } | null = null
    let swipe: { x: number; y: number; cancelled: boolean } | null = null
    const distance = (touches: TouchList) => Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY)
    const start = (event: TouchEvent) => {
      event.stopPropagation()
      if (event.touches.length === 2) {
        swipe = null
        pinch = { distance: distance(event.touches), scale: logScaleRef.current, inEntries: !!(event.target as Element).closest('.debug-entries') }
        event.preventDefault()
        return
      }
      if (event.touches.length === 1) {
        const touch = event.touches[0]
        const entries = (event.target as Element | null)?.closest('.debug-entries')
        const scrolledHorizontally = !!entries && entries.scrollLeft > 0
        if (!scrolledHorizontally) {
          swipe = { x: touch.clientX, y: touch.clientY, cancelled: false }
        }
      }
    }
    const move = (event: TouchEvent) => {
      event.stopPropagation()
      if (event.touches.length >= 2) {
        swipe = null
        event.preventDefault()
        if (!pinch?.inEntries || !pinch.distance) return
        const next = Math.max(0.7, Math.min(2.5, pinch.scale * distance(event.touches) / pinch.distance))
        logScaleRef.current = next
        setLogScale(next)
        return
      }
      if (!swipe || swipe.cancelled || event.touches.length !== 1) return
      const dx = event.touches[0].clientX - swipe.x
      const dy = Math.abs(event.touches[0].clientY - swipe.y)
      if (dy > 16 && dy > Math.abs(dx)) { swipe.cancelled = true; return }
      if (dx > 8 && dx > dy * 1.2 && event.cancelable) event.preventDefault()
    }
    const end = (event: TouchEvent) => {
      event.stopPropagation()
      if (event.touches.length < 2) pinch = null
      if (swipe && !swipe.cancelled && event.changedTouches.length === 1) {
        const touch = event.changedTouches[0]
        const dx = touch.clientX - swipe.x
        const dy = Math.abs(touch.clientY - swipe.y)
        if (dx >= 64 && dx > dy * 1.5) {
          if (event.cancelable) event.preventDefault()
          setOpen(false)
        }
      }
      swipe = null
    }
    const cancel = (event: TouchEvent) => {
      event.stopPropagation()
      pinch = null
      swipe = null
    }
    overlay.addEventListener('touchstart', start, { passive: false })
    overlay.addEventListener('touchmove', move, { passive: false })
    overlay.addEventListener('touchend', end)
    overlay.addEventListener('touchcancel', cancel)
    return () => { overlay.removeEventListener('touchstart', start); overlay.removeEventListener('touchmove', move); overlay.removeEventListener('touchend', end); overlay.removeEventListener('touchcancel', cancel) }
  }, [open])
  useEffect(() => {
    if (!open) return
    const previous = document.activeElement as HTMLElement | null
    const close = document.getElementById('debug-panel-close')
    close?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
      if (event.key !== 'Tab') return
      const buttons = [...document.querySelectorAll<HTMLElement>('.debug-dialog button, .debug-dialog [tabindex="0"]')]
      const first = buttons[0], last = buttons.at(-1)
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
    }
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('keydown', onKey); previous?.focus() }
  }, [open])
  async function copy() {
    try { if (['ios', 'android'].includes(Capacitor.getPlatform()) && nativeExperience?.copyDebugLog) await nativeExperience.copyDebugLog({ text: debugLog.exportText() }); else await navigator.clipboard.writeText(debugLog.exportText()); setFeedback('日志已复制') }
    catch { setFeedback('复制失败，请使用导出或在日志区域选择文字') }
  }
  async function download() {
    if (['ios', 'android'].includes(Capacitor.getPlatform()) && nativeExperience?.exportDebugLog) {
      try {
        const result = await nativeExperience.exportDebugLog({ text: debugLog.exportText() })
        setFeedback(result.opened ? '已打开分享面板' : result.completed ? '日志已分享或保存' : '已取消导出')
      } catch { setFeedback('导出失败，请使用复制日志') }
      return
    }
    let url: string | undefined
    try {
      url = URL.createObjectURL(new Blob([debugLog.exportText()], { type: 'text/plain;charset=utf-8' }))
      const link = document.createElement('a')
      link.href = url; link.download = `mobile-debug-${Date.now()}.txt`
      document.body.append(link); link.click(); link.remove()
      setFeedback('已请求导出；若系统未保存文件，请使用复制日志')
    } catch { setFeedback('导出失败，请使用复制日志') }
    finally { if (url) setTimeout(() => URL.revokeObjectURL(url!), 1000) }
  }
  return createPortal(<>
    <button ref={floatRef} className="debug-float" aria-label="打开调试日志"
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0) return
        const rect = event.currentTarget.getBoundingClientRect()
        didDrag.current = false
        drag.current = { id: event.pointerId, pointerX: event.clientX, pointerY: event.clientY, x: rect.left, y: rect.top }
        event.currentTarget.setPointerCapture(event.pointerId)
      }}
      onPointerMove={(event) => {
        const start = drag.current
        if (!start || start.id !== event.pointerId) return
        const dx = event.clientX - start.pointerX
        const dy = event.clientY - start.pointerY
        if (!didDrag.current && Math.hypot(dx, dy) < 6) return
        didDrag.current = true
        moved.current = true
        preferred.current = { x: start.x + dx, y: start.y + dy }
        updatePosition.current()
      }}
      onPointerUp={(event) => {
        if (drag.current?.id !== event.pointerId || !didDrag.current || !isNativeMobile()) return
        const { left: x, top: y } = event.currentTarget.getBoundingClientRect()
        preferred.current = { x, y }
        void Preferences.set({ key: positionKey, value: JSON.stringify(preferred.current) }).catch(() => {})
      }}
      onLostPointerCapture={() => { drag.current = null }}
      onClick={(event) => {
        if (event.detail !== 0 && didDrag.current) { didDrag.current = false; return }
        setFeedback(''); setOpen(true)
      }}><SessionIcon name="debug" size={22} /></button>
    {open && <div ref={overlayRef} className="debug-overlay" onClick={() => setOpen(false)}>
      <section className="debug-dialog" role="dialog" aria-modal="true" aria-labelledby="debug-title" onClick={(event) => event.stopPropagation()}>
        <header><strong id="debug-title">调试日志（显示 {visibleEntries.length} 条，缓存 {entries.length}/200）</strong><button id="debug-panel-close" onClick={() => setOpen(false)}>关闭</button></header>
        {/* <p className="debug-hint">实时记录 · 最新在上 · 仅保留脱敏信息</p> */}
        <label className="debug-filter">最低级别 <select aria-label="日志级别" value={minimumLevel} onChange={event => setMinimumLevel(event.target.value as typeof minimumLevel)}><option value="debug">DEBUG（全部）</option><option value="info">INFO</option><option value="notice">NOTICE（重要）</option><option value="warn">WARN</option><option value="error">ERROR</option></select></label>
        <p className="debug-hint">复制和导出包含全部缓存日志</p>
        <div className="debug-toolbar">
          <button onClick={() => { debugLog.clear(); setFeedback('日志已清空') }}>清空日志</button>
          <button onClick={() => { void copy() }}>复制日志</button>
          <button onClick={() => { void download() }}>导出日志</button>
        </div>
        <div role="status">{feedback}</div>
        <div className="debug-entries" tabIndex={0} style={{ '--debug-log-scale': logScale } as CSSProperties}><div className="debug-entries__content">
          {visibleEntries.length === 0 ? <p>当前级别暂无日志，可调整筛选。</p> : [...visibleEntries].reverse().map((entry) => <article key={entry.id} data-level={entry.level ?? (entry.category === 'error' ? 'error' : 'info')}>
            <div className="debug-row-meta"><time>{new Date(entry.time).toLocaleTimeString('en-GB', { hour12: false })}.{String(entry.time % 1000).padStart(3, '0')}</time><span>{entry.level?.toUpperCase() ?? (entry.category === 'error' ? 'ERROR' : 'INFO')}</span></div>
            <div className="debug-message">{displayMessage(entry)}</div>
            {entry.category === 'network' && entry.text !== displayMessage(entry) && <span className="debug-target">{entry.text}</span>}
            {contextFields(entry).map((field, index) => <span className="debug-target" key={index}>{field}</span>)}
          </article>)}
        </div></div>
      </section>
    </div>}
  </>, document.body)
}
