import { isNetworkOffline, offlineMessage, networkToast, timeoutMessage, networkTimeoutMs, bounded, isMobilePlatform, networkReason } from '../protocol/networkBudget'
import type { ReactNode } from 'react'
import { PairingRefresh } from './pairingRefresh'
import { useContext, useImperativeHandle, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Button, Dialog, Input, NavBar, SwipeAction, Toast } from 'antd-mobile'
import BottomDrawer from './BottomDrawer'
import SessionIcon from './SessionIcon'
import { CloseOutline, DeleteOutline, /* DownOutline, */ MoreOutline, RedoOutline } from 'antd-mobile-icons'
import { copyText } from '../native/clipboard'
import { groupPCs, pcConnectionStatus, pcIP, type PCGroup, type PCProbeResults } from './pcGroups'
import type { SessionListItem } from './ProjectSessionList'
import { replacePCIP, type PCProfile } from '../native/pcProfiles'
import type { PCConnectionResult } from '../session/pcConnectionTest'
import { projectDirectoryName, projectGroups } from './projectGroups'

export type TestPC = (pc: PCGroup<SessionListItem>, ip: string, signal: AbortSignal) => Promise<PCConnectionResult[]>
function Results({ results, ip }: { results: PCConnectionResult[]; ip?: string }) {
  const [copyFeedback, setCopyFeedback] = useState('')
  return <div className="pc-test-results" aria-live="polite">{results.map((result, index) => <div key={index} role={result.ok ? 'status' : 'alert'} className={`pairing-notice pairing-notice--${result.ok ? 'success' : 'error'}`}><strong>{result.message}</strong>{ip && <div className="pc-test-results__ip"><span>IP：{ip}</span><button type="button" aria-label="复制 IP" className="pc-copy-ip" onClick={() => { void copyText(ip).then(() => setCopyFeedback('已复制')).catch(() => setCopyFeedback('复制失败')) }}><SessionIcon name="copy" size="1em" /></button>{copyFeedback && <span role="status">{copyFeedback}</span>}</div>}{result.port && <div>端口：{result.port}</div>}</div>)}</div>
}
export interface PCFeedback { pcName: string; ip?: string; testing: boolean; results: PCConnectionResult[] }
export function PCConnectionFeedback({ feedback, autoOpen = true }: { feedback: PCFeedback | null; autoOpen?: boolean }) {
  const [detailsOpen, setDetailsOpen] = useState(false)
  const container = useRef<HTMLDivElement>(null)
  useEffect(() => { setDetailsOpen(autoOpen && feedback !== null && !feedback.testing && !container.current?.closest('[inert]')) }, [feedback, autoOpen])
  if (!feedback || feedback.testing) return null
  const failed = feedback.results.filter(result => !result.ok).length
  const summary = failed ? 'PC 探测失败' : 'PC 探测成功'
  return <div ref={container}>
    <div className={`pairing-notice pc-test-summary pairing-notice--${feedback.testing ? 'info' : failed ? 'error' : 'success'}`} role="status">
      {feedback.testing && <span className="pc-testing"/>}<span>{summary}</span>
      {!feedback.testing && <button type="button" onClick={() => setDetailsOpen(true)}>查看详情</button>}
    </div>
    <BottomDrawer visible={detailsOpen} compact onMaskClick={() => setDetailsOpen(false)}>
      <section className="pc-test-sheet__dialog" role="dialog" aria-modal="true" aria-labelledby="pc-test-sheet-title" aria-hidden={!detailsOpen} inert={!detailsOpen}>
        <div className="mobile-sheet-header">
          <h3 id="pc-test-sheet-title" className="mobile-sheet-title">{feedback.pcName} · 连接测试</h3>
          <button type="button" className="mobile-sheet-close" aria-label="关闭" onClick={() => setDetailsOpen(false)}><CloseOutline aria-hidden="true" /></button>
        </div>
        <div className="pc-test-sheet__body">
          <Results results={feedback.results} ip={feedback.ip}/>
        </div>
      </section>
    </BottomDrawer>
  </div>
}
function DirectoryTags({ paths }: { paths: string[] }) {
  const row = useRef<HTMLSpanElement>(null)
  const measureTags = useRef<HTMLSpanElement>(null)
  const recent = paths.slice(0, 2)
  const [visibleCount, setVisibleCount] = useState(recent.length)

  useLayoutEffect(() => {
    const outer = row.current
    const tags = measureTags.current
    if (!outer || !tags) return
    const measure = () => {
      const gap = Number.parseFloat(getComputedStyle(tags).columnGap) || 0
      let used = 0
      let count = 0
      for (const tag of Array.from(tags.children) as HTMLElement[]) {
        used += tag.offsetWidth + (count ? gap : 0)
        if (used > outer.clientWidth) break
        count++
      }
      setVisibleCount(count)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(outer)
    observer.observe(tags)
    return () => observer.disconnect()
  }, [paths])

  const tags = (items: string[]) => items.map(path => <em key={path}><span>{projectDirectoryName(path)}</span></em>)
  return <span ref={row} className="pc-directory-tags">
    <span className="pc-directory-tags__clip">{tags(recent.slice(0, visibleCount))}</span>
    <span className="pc-directory-tags__measure" aria-hidden="true">
      <span className="pc-directory-tags__clip" ref={measureTags}>{tags(recent)}</span>
    </span>
  </span>
}

interface CatalogComputer {
  id: string
  address: string
  name?: string
  directories: string[]
  open(): void
  edit?(): void
  remove?(): Promise<void>
  test(signal: AbortSignal): Promise<PCConnectionResult[]>
  ping?(signal: AbortSignal): Promise<PCConnectionResult[]>
}

interface ProbeTarget {
  key: string
  label: string
  ip: string
  test(signal: AbortSignal): Promise<PCConnectionResult[]>
  ping?(signal: AbortSignal): Promise<PCConnectionResult[]>
}

export function PCList({ foregroundEvents, catalogComputers = [], claimInitialRefresh, allowInitialRefresh = true, revisedHome, pairingHome, pressOnly = false, selectedPC, sessions, disabled, refreshOnEntry, onSelect, onEdit, onRemove, onTest, onFeedback, onProbeSuccess, onProbeFailure, probeResults, onProbeResultsChange }: { foregroundEvents?: EventTarget; catalogComputers?: CatalogComputer[]; claimInitialRefresh?: () => boolean; allowInitialRefresh?: boolean; revisedHome?: boolean; pairingHome?: boolean; pressOnly?: boolean; selectedPC?: string | null; sessions: SessionListItem[]; disabled?: boolean; refreshOnEntry?: boolean; onSelect: (key: string | null) => void; onEdit: (key: string) => void; onRemove: (pc: PCGroup<SessionListItem>) => Promise<void>; onTest: TestPC; onFeedback?: (feedback: PCFeedback | null) => void; onProbeSuccess?: (key: string) => void; onProbeFailure?: (key: string) => void; probeResults?: PCProbeResults; onProbeResultsChange?: React.Dispatch<React.SetStateAction<PCProbeResults>> }) {
  // 首页 PC 列表标题折叠功能暂时关闭，保留原逻辑以便后续恢复。
  // const [collapsed, setCollapsed] = useState(false)
  const [testing, setTesting] = useState<string | null>(null)
  const [swipeReset, setSwipeReset] = useState<Record<string, number>>({})
  const [refreshing, setRefreshing] = useState(false)
  const [feedback, setFeedback] = useState<PCFeedback | null>(null)
  const [localProbeResults, setLocalProbeResults] = useState<PCProbeResults>({})
  const setProbeResults = onProbeResultsChange ?? setLocalProbeResults
  function publishFeedback(value: PCFeedback | null) { setFeedback(value); onFeedback?.(value) }
  const controller = useRef<AbortController | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const refreshedOnEntry = useRef(false)
  const feedbackRef = useRef(onFeedback)
  feedbackRef.current = onFeedback
  useEffect(() => () => {
    controller.current?.abort()
    controller.current = null
    refreshedOnEntry.current = false
    feedbackRef.current?.(null)
  }, [])
  useEffect(() => { if (disabled) { controller.current?.abort(); setTesting(null); setRefreshing(false); setFeedback(null); onFeedback?.(null) } }, [disabled, onFeedback])
  const pcs = groupPCs(sessions)
  const legacyProbes = pcs.map(pc => ({
    key: pc.key, label: pc.label, ip: pcIP(pc), test: (signal: AbortSignal) => onTest(pc, pcIP(pc), signal),
  }))
  const catalogProbes = catalogComputers.map(computer => ({
    key: `catalog:${computer.id}`, label: computer.name || computer.address, ip: computer.address, test: computer.test, ping: computer.ping,
  }))
  const probes = [...legacyProbes, ...catalogProbes]
  const probesRef = useRef(probes)
  probesRef.current = probes

  const probeSuccessRef = useRef(onProbeSuccess)
  probeSuccessRef.current = onProbeSuccess
  const probeFailureRef = useRef(onProbeFailure)
  probeFailureRef.current = onProbeFailure
  const recordProbe = useCallback((target: ProbeTarget, results: PCConnectionResult[]) => {
    setProbeResults(previous => ({ ...previous, [target.key]: { ip: target.ip, ok: results.length > 0 && results.every(result => result.ok) } }))
  }, [setProbeResults])

  const refresh = useCallback(async (targets: ProbeTarget[], silent = false, notify = true, lightweight = false) => {
    const current = new AbortController()
    controller.current?.abort()
    controller.current = current
    if (!silent) setRefreshing(true)
    const notifyTarget = (target: ProbeTarget, ok: boolean) => {
      if (!lightweight) return
      if (ok) probeSuccessRef.current?.(target.key)
      else probeFailureRef.current?.(target.key)
    }
    try {
      const failures = await Promise.all(targets.map(async target => {
        const started = Date.now()
        const runProbe = async (limit: number) => {
          const probe = lightweight && target.ping ? target.ping : target.test
          const task = probe(current.signal)
          return isMobilePlatform() ? bounded(task, limit) : task
        }
        const shouldRetry = (results?: PCConnectionResult[], cause?: unknown) => {
          if (!silent || !lightweight || !isMobilePlatform() || current.signal.aborted || isNetworkOffline()) return false
          if (Date.now() - started >= 1000 || networkTimeoutMs - (Date.now() - started) < 700) return false
          if (cause) {
            if (cause instanceof Error && ('code' in cause && cause.code === 'authorization_failed')) return false
            return true
          }
          return Boolean(results && results.length > 0 && results.every(item => !item.ok && item.reason === 'network_error'))
        }
        try {
          let results = await runProbe(networkTimeoutMs)
          if (shouldRetry(results)) {
            await new Promise(resolve => setTimeout(resolve, 300))
            if (!current.signal.aborted) {
              const left = Math.max(300, networkTimeoutMs - (Date.now() - started))
              results = await runProbe(left)
            }
          }
          if (!current.signal.aborted) {
            recordProbe(target, results)
            notifyTarget(target, results.length > 0 && results.every(item => item.ok))
          }
          return results.length ? results.find(item => !item.ok)?.message : '电脑未响应'
        } catch (cause) {
          if (shouldRetry(undefined, cause)) {
            await new Promise(resolve => setTimeout(resolve, 300))
            if (!current.signal.aborted) {
              try {
                const left = Math.max(300, networkTimeoutMs - (Date.now() - started))
                const results = await runProbe(left)
                if (!current.signal.aborted) {
                  recordProbe(target, results)
                  notifyTarget(target, results.length > 0 && results.every(item => item.ok))
                }
                return results.length ? results.find(item => !item.ok)?.message : '电脑未响应'
              } catch (retryCause) {
                if (!current.signal.aborted) {
                  recordProbe(target, [])
                  notifyTarget(target, false)
                }
                return networkReason(retryCause)
              }
            }
          }
          if (!current.signal.aborted) {
            recordProbe(target, [])
            notifyTarget(target, false)
          }
          return networkReason(cause)
        }
      }))
      if (notify && isMobilePlatform() && !current.signal.aborted && !list.current?.closest('[inert]')) {
        const errors = failures.filter(Boolean)
        if (targets.length > 0 && errors.length === targets.length) {
          Toast.show(isNetworkOffline() ? offlineMessage
            : errors.some(error => error?.includes('超时')) ? timeoutMessage
            : errors.length === 1 && errors[0]?.includes('授权失效') ? '电脑授权失效，请重新配对'
            : errors.length === 1 ? '无法连接电脑，请检查 VPN 或电脑服务'
            : errors.length + ' 台电脑连接失败，请检查网络或电脑服务')
        }
      }
    } finally {
      if (!current.signal.aborted) {
        setRefreshing(false)
        current.abort()
      }
    }
  }, [recordProbe])

  async function test(target: ProbeTarget) {
    const current = new AbortController()
    controller.current?.abort()
    controller.current = current
    setTesting(target.key)
    publishFeedback({ pcName: target.label, ip: target.ip, testing: true, results: [] })
    const fallback: PCConnectionResult[] = [{ sessionId: '', ok: false, port: '', token: '', message: '测试未完成，请重试' }]
    try {
      const task = target.test(current.signal)
      const results = await (isMobilePlatform() ? bounded(task, networkTimeoutMs) : task).catch(cause =>
        isMobilePlatform() ? [{ ...fallback[0], message: networkReason(cause) }] : fallback)
      if (current.signal.aborted) return
      const final = results.length ? results : fallback
      recordProbe(target, final)
      const failure = final.find(item => !item.ok)
      if (failure && isMobilePlatform()) {
        Toast.show(isNetworkOffline() ? offlineMessage
          : failure.message.includes('超时') ? timeoutMessage
          : failure.message.includes('授权失效') ? '电脑授权失效，请重新配对'
          : '无法连接电脑，请检查 VPN 或电脑服务')
      }
      publishFeedback({ pcName: target.label, ip: target.ip, testing: false, results: final })
    } finally {
      if (!current.signal.aborted) setTesting(null)
      setSwipeReset(previous => ({ ...previous, [target.key]: (previous[target.key] ?? 0) + 1 }))
    }
  }

  function testButton(target: ProbeTarget) {
    return <button type="button" className={pairingHome ? "pairing-pc-item__test mobile-icon-button" : "pairing-pc-item__test"}
      aria-label={`测试连接 ${target.label}`} disabled={disabled || testing !== null || refreshing} onClick={() => void test(target)}>
      {testing === target.key ? <span className="pc-testing"/> : <SessionIcon name={pairingHome ? "testConnectButton" : "testConnect"} size={pairingHome ? 22 : 40}/>}
    </button>
  }

  useEffect(() => {
    if (!refreshOnEntry || disabled || refreshedOnEntry.current || list.current?.closest('[inert]')) return
    if (claimInitialRefresh) {
      if (!allowInitialRefresh) return
      let mounted = true
      queueMicrotask(() => {
        if (mounted && claimInitialRefresh() && probes.length > 0) void refresh(probes, true, true, true)
      })
      return () => { mounted = false }
    }
    if (probes.length === 0) return
    refreshedOnEntry.current = true
    void refresh(probes, true, true, true)
  }, [refreshOnEntry, disabled, probes, refresh, claimInitialRefresh, allowInitialRefresh])
  useEffect(() => {
    const resume = () => {
      if (refreshOnEntry && !disabled && !testing && !refreshing && probesRef.current.length && !list.current?.closest('[inert]')) void refresh(probesRef.current, true, true, true)
    }
    const offline = () => {
      if (!refreshOnEntry || !probesRef.current.length || list.current?.closest('[inert]')) return
      controller.current?.abort()
      setTesting(null)
      setRefreshing(false)
      for (const probe of probesRef.current) recordProbe(probe, [])
      Toast.show('网络已断开')
    }
    window.addEventListener('offline', offline)
    window.addEventListener('online', resume)
    const cleanup = () => {
      window.removeEventListener('offline', offline)
      window.removeEventListener('online', resume)
    }
    if (foregroundEvents) {
      foregroundEvents.addEventListener('resume', resume)
      return () => { cleanup(); foregroundEvents.removeEventListener('resume', resume) }
    }
    const visibility = () => { if (document.visibilityState === 'visible') resume() }
    document.addEventListener('visibilitychange', visibility)
    return () => { cleanup(); document.removeEventListener('visibilitychange', visibility) }
  }, [foregroundEvents, refreshOnEntry, disabled, testing, refreshing, refresh, recordProbe])
  const pairingRefresh = useContext(PairingRefresh)
  const canRefresh = !!revisedHome && probes.length > 0 && !disabled && !refreshing && testing === null
  useImperativeHandle(pairingRefresh?.action, () => async () => {
    if (canRefresh) await refresh(probes, false, true, true)
  })
  useLayoutEffect(() => {
    pairingRefresh?.setEnabled(canRefresh)
    return () => pairingRefresh?.setEnabled(false)
  }, [pairingRefresh, canRefresh])

  if (revisedHome && pcs.length === 0 && catalogComputers.length === 0) return null

  return <div ref={list} className={`pairing-pc-list${refreshOnEntry ? ' pairing-pc-list--compact' : ''}${pairingHome ? ' pairing-pc-list--home' : ''}`} aria-label="已配对电脑">
    {(pcs.length > 0 || catalogComputers.length > 0) && <div className="pairing-pc-list__header">
      {/* 首页 PC 列表标题折叠功能暂时关闭：
      {pairingHome ? <button type="button" className="pairing-pc-list__all" aria-expanded={!collapsed} onClick={() => setCollapsed(value => !value)}><span>全部电脑</span>{revisedHome ? (collapsed && <span aria-hidden="true" className="pairing-pc-list__chevron"><DownOutline /></span>) : <span aria-hidden="true"> {collapsed ? '▸' : '▾'}</span>}</button> : <button className="pairing-pc-list__all" disabled={disabled} onClick={() => onSelect(null)}>全部电脑</button>}
      {probes.length > 0 && (!revisedHome || !collapsed) && <button className="pairing-pc-list__refresh" type="button" aria-label="刷新电脑状态" disabled={disabled || testing !== null || refreshing} onClick={() => void refresh(probes, false, true, true)}>
      */}
      {pairingHome ? <div className="pairing-pc-list__all"><span>全部电脑</span></div> : <button className="pairing-pc-list__all" disabled={disabled} onClick={() => onSelect(null)}>全部电脑</button>}
      {probes.length > 0 && <button className="pairing-pc-list__refresh" type="button" aria-label="刷新电脑状态" disabled={disabled || testing !== null || refreshing} onClick={() => void refresh(probes, false, true, true)}>
        {refreshing ? <span className="pc-testing"/> : refreshOnEntry ? '刷新' : <RedoOutline aria-hidden="true"/>}
      </button>}
    </div>}
    {/* !collapsed && */ (catalogComputers.length > 0 || pcs.length > 0) && <div className="pairing-pc-list__card">{catalogComputers.map((computer, index) => {
      const target = catalogProbes[index]
      const probe = (probeResults ?? localProbeResults)[target.key]
      const reachable = probe?.ip === target.ip && probe.ok
      const actions = [
        ...(pairingHome ? [{
          key: 'test',
          text: <span role="img" aria-label={`测试连接 ${target.label}`} className="pairing-pc-action-icon"><SessionIcon name="testConnectButton" size={22} /></span>,
          color: '#525866',
          onClick: () => { if (!disabled && testing === null && !refreshing) void test(target) },
        }] : []),
        ...(computer.edit ? [{ key: 'edit', text: <span role="img" aria-label="编辑电脑" className="pairing-pc-action-icon"><MoreOutline aria-hidden="true"/></span>, color: '#ff8a30', onClick: computer.edit }] : []),
        ...(computer.remove ? [{ key: 'delete', text: <span role="img" aria-label="删除" className="pairing-pc-action-icon"><DeleteOutline aria-hidden="true"/></span>, color: 'danger', onClick: async () => {
          if (refreshing || testing !== null) return
          if (await Dialog.confirm({ content: `删除 ${target.label} 的本机配对？`, confirmText: '删除', cancelText: '取消' })) {
            publishFeedback(null)
            await computer.remove?.()
          }
        } }] : []),
      ]
      return <SwipeAction key={`${computer.id}:${swipeReset[target.key] ?? 0}`} className="pairing-pc-swipe" stopPropagation={['touchstart']} rightActions={disabled ? [] : actions}>
        <div className="pairing-pc-item">
          <button type="button" className="pairing-pc-item__select" disabled={disabled} onClick={computer.open}>
            <SessionIcon name="pcStatus" size={28} style={{ color: reachable ? '#31a577' : probe ? '#d7353e' : '#8e9cb0' }} />
            <span><span className="pairing-pc-item__name"><strong>{target.label}</strong>{computer.name && <small>{computer.address}</small>}</span>
              <DirectoryTags paths={computer.directories} />
            </span>
          </button>
          {pairingHome ? (testing === target.key ? <span className="pc-testing" /> : null) : testButton(target)}
        </div>
      </SwipeAction>
    })}
    {pcs.map((pc, index) => {
      const status = pcConnectionStatus(pc, probeResults ?? localProbeResults)
      const connected = status === 'connected'
      const pending = status === 'connecting'
      const projects = pairingHome
        ? projectGroups(pc.sessions).flatMap(group => group.cwd ? [group.cwd] : [])
        : [...new Set(pc.sessions.map(s => s.runtimeState?.projectCwd).filter((cwd): cwd is string => Boolean(cwd)))]
      const legacyTarget = legacyProbes[index]
      return <SwipeAction key={`${pc.key}:${swipeReset[legacyTarget.key] ?? 0}`} className="pairing-pc-swipe" stopPropagation={['touchstart']} rightActions={disabled ? [] : [
        ...(pairingHome ? [{
          key: 'test',
          text: <span role="img" aria-label={`测试连接 ${legacyTarget.label}`} className="pairing-pc-action-icon"><SessionIcon name="testConnectButton" size={22} /></span>,
          color: '#525866',
          onClick: () => { if (!disabled && testing === null && !refreshing) void test(legacyTarget) },
        }] : []),
        { key: 'edit', text: <span role="img" aria-label="编辑" className="pairing-pc-action-icon"><MoreOutline aria-hidden="true"/></span>, color: '#ff8a30', onClick: () => { controller.current?.abort(); setTesting(null); setRefreshing(false); onEdit(pc.key) } },
        { key: 'delete', text: <span role="img" aria-label="删除" className="pairing-pc-action-icon"><DeleteOutline aria-hidden="true"/></span>, color: 'danger', onClick: async () => { if (await Dialog.confirm({ content: `删除 ${pc.label} 的全部本机配对？`, confirmText: '删除', cancelText: '取消' })) { controller.current?.abort(); setTesting(null); setRefreshing(false); publishFeedback(null); await onRemove(pc) } } },
      ]}><div className={`pairing-pc-item${pairingHome && !pressOnly && selectedPC === pc.key ? " pairing-pc-item--selected" : ""}`}>
        <button type="button" className="pairing-pc-item__select" aria-pressed={pairingHome && !pressOnly ? selectedPC === pc.key : undefined} disabled={disabled} onClick={() => onSelect(pc.key)}>
          <SessionIcon name={revisedHome ? "pcStatus" : "pc"} size={revisedHome ? 28 : 40} style={{ color: connected ? '#31a577' : pending ? '#e6a23c' : '#d7353e' }}/>
          <span><span className="pairing-pc-item__name"><strong>{pc.label}</strong> <small>{pcIP(pc)}</small></span>{pairingHome ? <DirectoryTags paths={projects} /> : <span className="pairing-pc-item__projects">{projects.map(cwd => <em key={cwd}>{projectDirectoryName(cwd)}</em>)}</span>}<span className="sr-only">{connected ? '可用' : pending ? '连接中' : '不可用'}</span></span>
        </button>
        {pairingHome ? (testing === legacyTarget.key ? <span className="pc-testing" /> : null) : testButton(legacyTarget)}
      </div></SwipeAction>
    })}</div>}
    {!onFeedback && <PCConnectionFeedback feedback={feedback}/>}
  </div>
}
export function PCEditor({ pc, onBack, onSave, onTest, compactFeedback, homeButton, address }: { address?: { initial: string; validate: (value: string) => boolean }; homeButton?: ReactNode; compactFeedback?: boolean; pc: PCGroup<SessionListItem>; onBack: () => void; onSave: (profile: PCProfile) => Promise<void>; onTest: TestPC }) {
  const [name, setName] = useState(pc.label)
  const [ip, setIP] = useState(address?.initial ?? pcIP(pc))
  const [busy, setBusy] = useState(false)
  const [testing, setTesting] = useState(false)
  const [error, setError] = useState('')
  const [results, setResults] = useState<PCConnectionResult[]>([])
  useEffect(() => {
    const message = error || results.find(result => !result.ok)?.message
    if (isMobilePlatform() && message) Toast.show(networkToast(message))
  }, [error, results])
  const controller = useRef<AbortController | null>(null)
  useEffect(() => () => controller.current?.abort(), [])
  const edit = (setter: (value: string) => void) => (value: string) => { controller.current?.abort(); setter(value); setError(''); setResults([]); setBusy(false) }
  function valid() {
    if (!name.trim()) {
      setError('请输入 PC 名称')
      return false
    }
    if (address) {
      if (address.validate(ip.trim())) return true
      setError('请输入有效 IP，可附带端口')
      return false
    }
    try {
      replacePCIP('ws://127.0.0.1:7330/session/v1', ip.trim())
      return true
    } catch {
      setError('请输入有效 IP，不含端口')
      return false
    }
  }
  return <div className={`pc-editor mobile-settings-page${compactFeedback ? " native-mobile" : ""}`}>
    <div className="mobile-safe-area-header"><NavBar onBack={onBack} right={homeButton}>编辑连接</NavBar></div>
    <div className="pc-editor__body"><div className="pc-editor__fields">
      <label><strong>名称</strong><Input aria-label="PC 名称" placeholder="请输入 PC 名称" maxLength={255} value={name} onChange={edit(setName)} disabled={busy}/></label>
      <label><strong>IP地址</strong><Input aria-label="PC IP地址" placeholder="请输入 IP 地址" value={ip} onChange={edit(setIP)} disabled={busy}/></label>
    </div></div>
    <div className="pc-editor__footer" data-debug-bottom-actions>{error && <div role="alert" className="pairing-notice pairing-notice--error">{error}</div>}<Results results={results} ip={ip.trim()}/>
      <Button block color="primary" fill="outline" disabled={busy} onClick={async () => { if (!valid()) return; const current = new AbortController(); controller.current = current; setBusy(true); setTesting(true); setResults([]); const started = Date.now(); try { const result = await onTest(pc, ip.trim(), current.signal); if (result.every(item => item.ok)) await new Promise(resolve => setTimeout(resolve, Math.max(0, 600 - (Date.now() - started)))); if (!current.signal.aborted) setResults(result) } catch { if (!current.signal.aborted) setResults([{ sessionId: '', ok: false, port: '', token: '', message: '测试未完成，请重试' }]) } finally { if (!current.signal.aborted) { setBusy(false); setTesting(false) } } }}><SessionIcon name="testConnectButton" size={24}/> {busy ? '正在处理…' : '测试连接'}</Button>
      <Button block color="primary" disabled={busy} onClick={async () => { if (!valid()) return; setBusy(true); try { await onSave({ name: name.trim(), ip: ip.trim() }) } catch (failure) { setError(failure instanceof Error ? failure.message : '保存失败，请重试'); setBusy(false) } }}>确认</Button>
    </div>
    {testing && <div className="pc-editor__loading" role="status" aria-label="正在测试连接"><span className="pc-testing"/></div>}
  </div>
}
