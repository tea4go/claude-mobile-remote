import { networkToast } from '../protocol/networkBudget'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Button, Dialog, Toast, Input, List, Popover, SwipeAction, type InputRef } from 'antd-mobile'
import robot from '../assets/icons/svgs/autonomy_agent.svg'
import MiddleEllipsisPath from './MiddleEllipsisPath'
import macLight from '../assets/icons/svgs/system/mac-light.svg'
import macDark from '../assets/icons/svgs/system/mac-dark.svg'
import otherLight from '../assets/icons/svgs/system/other-light.svg'
import otherDark from '../assets/icons/svgs/system/other-dark.svg'
import windows from '../assets/icons/svgs/system/windows.svg'
import SessionIcon from './SessionIcon'
import { PairingInputDialog } from './PairingFeedback'
import { DeleteOutline, EditSOutline, MoreOutline } from 'antd-mobile-icons'
import { defaultSessionName, type SessionRecord } from '../session/store'
import { sessionListStatus, type MobileState } from '../session/reducer'
import { projectDirectoryName, projectGroups } from './projectGroups'
import { groupPCs, pcConnectionStatus, pcIP, type PCProbeResults } from './pcGroups'
import { formatActivityTime, formatPCActivityTime } from './activityTime'
import './ProjectSessionList.css'

export interface SessionListItem extends SessionRecord {
  runtimeState?: MobileState
  unread?: boolean
}

export interface DirectoryExpansion {
  defaultCollapsed?: boolean
  overrides: Record<string, boolean>
}

interface Props {
  expansion?: DirectoryExpansion
  onExpansionChange?(next: DirectoryExpansion): void
  sessions: SessionListItem[]
  catalogPC?: { token?: string; pcOS?: string; key: string; address: string; name?: string; directories: string[] }
  onCreateInDirectory?(cwd: string): void
  pcProbeResults?: PCProbeResults
  compactPCHeader?: boolean
  revisedLayout?: boolean
  hideHeadingArrow?: boolean
  recentlyViewedId?: string | null
  selectedPC?: string | null
  managementBusy?: Record<string, boolean>
  managementFeedback?: Record<string, string | null>
  onEditPC?(key: string): void
  onCreate?(sessionId: string): void
  onPairProject?(pcId: string, cwd: string): void
  onError?(message: string): void
  onAdd?(): void
  onOpen(sessionId: string): void
  onRemove?(sessionId: string): void
  onSuggestTitle?(sessionId: string): Promise<string>
  onRename?(sessionId: string, name: string): void
}

const MAX_SESSION_NAME_LENGTH = 40

function limitSessionName(name: string): string {
  return Array.from(name).slice(0, MAX_SESSION_NAME_LENGTH).join('')
}

export function displayTitle(session: SessionListItem): string {
  if (session.customName ?? session.name !== defaultSessionName(session.sessionId)) return session.name
  const state = session.runtimeState
  if (state?.sessionTitle) return state.sessionTitle
  if (state?.createdAt) return '新会话'
  return session.name
}

function preview(session: SessionListItem): string {
  const messages = session.runtimeState?.messages ?? []
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i]
    if (message?.kind !== 'input' && message?.kind !== 'claude') continue
    const text = message.text.trim().replace(/\s+/g, ' ')
    if (text) return text.slice(0, 100)
    if (message.kind === 'input' && message.attachments?.length) return message.attachments.map((item) => item.name).join('、').slice(0, 100)
  }
  return session.runtimeState?.pendingAction ? '等待处理' : '暂无会话内容'
}

function statusLabel(session: SessionListItem): string {
  if (session.status === 'needsPairing') return '需要重新配对'
  const state = session.runtimeState
  if (state?.phase === 'protocolError') return '连接异常'
  if (state?.sessionStatus === 'failed') return '会话失败'
  if (state?.sessionStatus === 'stopped') return '已结束'
  if (state?.connection === 'connecting') return '连接中'
  if (state?.connection === 'authenticating') return '认证中'
  if (state?.connection === 'subscribing') return '同步中'
  if (state?.connection !== 'connected') return '已断开'
  if (state.pendingAction) return '等待处理'
  if (state.messages.some((message) => message.kind === 'claude' && message.status === 'streaming')) return '进行中'
  return '已连接'
}

function maskPairingToken(token: string): string {
  return token.length > 9 ? `${token.slice(0, 5)}***${token.slice(-4)}` : '***'
}

const turnLabels = { complete: '已完成', needCheck: '等待处理', processing: '进行中', interrupted: '已中断' }

function sessionTurnIcon(session: SessionListItem): keyof typeof turnLabels | null {
  const state = session.runtimeState
  if (!state) return null
  const status = sessionListStatus(state)
  if ((status === 'processing' || status === 'needCheck') && connectionLabel(session).tone !== 'connected') return 'interrupted'
  return status ?? null
}

function connectionLabel(session: SessionListItem): { tone: string; label: string } {
  if (session.status === 'needsPairing') return { tone: 'attention', label: '需要重新配对' }
  if (session.runtimeState?.phase === 'protocolError') return { tone: 'attention', label: '连接异常' }
  switch (session.runtimeState?.connection) {
    case 'connected': return { tone: 'connected', label: '已连接' }
    case 'connecting': return { tone: 'attention', label: '连接中' }
    case 'authenticating': return { tone: 'attention', label: '认证中' }
    case 'subscribing': return { tone: 'attention', label: '同步中' }
    default: return { tone: 'disconnected', label: '已断开' }
  }
}

function activityTime(session: SessionListItem, pcCatalog: boolean): string {
  const value = session.runtimeState?.lastActivityAt ?? session.runtimeState?.createdAt
  if (!value) return ''
  return pcCatalog ? formatPCActivityTime(value) : formatActivityTime(value)
}

export default function ProjectSessionList({ expansion, onExpansionChange, sessions, catalogPC, onCreateInDirectory, pcProbeResults = {}, compactPCHeader, revisedLayout, hideHeadingArrow, recentlyViewedId, selectedPC = null, managementBusy = {}, managementFeedback = {}, onEditPC, onCreate, onPairProject, onError, onAdd, onOpen, onRemove, onRename, onSuggestTitle }: Props) {
  // Keep the initial display order while the list is visible; add newly paired sessions at the end.
  const [initialOrder] = useState(() => revisedLayout
    ? groupPCs(sessions).flatMap(pc => projectGroups(pc.sessions).flatMap(group => group.ids))
    : projectGroups(sessions).flatMap(group => group.ids))
  const order = [...initialOrder, ...sessions.map((session) => session.sessionId).filter((id) => !initialOrder.includes(id))]
  const ordered = catalogPC ? sessions : [...sessions].sort((a, b) => order.indexOf(a.sessionId) - order.indexOf(b.sessionId))
  const pcs = groupPCs(ordered)
  if (catalogPC && pcs.length === 0) pcs.push({ key: catalogPC.key, label: catalogPC.name || catalogPC.address, legacy: false, sessions: [] })
  const homePCs = new Map(groupPCs(sessions).map(pc => [pc.key, pc]))
  const visible = selectedPC === null ? pcs : pcs.filter((pc) => pc.key === selectedPC)
  const count = visible.reduce((sum, pc) => sum + pc.sessions.length, 0)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [removingId, setRemovingId] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [menuId, setMenuId] = useState<string | null>(null)
  const [localExpansion, setLocalExpansion] = useState<DirectoryExpansion>({ overrides: {} })
  const { defaultCollapsed: collapseByDefault, overrides: collapsed } = expansion ?? localExpansion
  const changeExpansion = onExpansionChange ?? setLocalExpansion

  const trimmedName = name.trim()
  const titleRequest = useRef(0)
  const [generating, setGenerating] = useState(false)
  useLayoutEffect(() => {
    setGenerating(false)
    return () => { titleRequest.current++ }
  }, [renamingId])

  const renameInput = useRef<InputRef>(null)
  useLayoutEffect(() => {
    if (!compactPCHeader || renamingId === null) return
    const input = renameInput.current?.nativeElement
    input?.focus()
    input?.select()
  }, [compactPCHeader, renamingId])

  function listProjects(sessions: SessionListItem[]) {
    const projects = projectGroups(sessions)
    return catalogPC ? catalogPC.directories.map(cwd =>
      projects.find(project => project.cwd === cwd) ?? { cwd, title: projectDirectoryName(cwd), ids: [] }) : projects
  }
  const projectKeys = visible.flatMap(pc => listProjects(pc.sessions).map(group => `${pc.key}:${group.cwd ?? ''}`))
  const heading = catalogPC ? "当前主机" : "会话列表"
  const mac = catalogPC?.pcOS === "darwin"
  const isWindows = catalogPC?.pcOS === "windows"
  const hasExpandedDirectory = projectKeys.some(key => !(collapsed[key] ?? collapseByDefault ?? (Boolean(catalogPC) && key !== projectKeys[0])))

  // 停留在列表期间，PC 新建会话或让原本空闲的目录开始执行时，自动展开该目录。
  const directoryState = () => {
    const state = new Map<string, { ids: Set<string>; active: boolean }>()
    if (!catalogPC) return state
    for (const pc of visible) {
      const byId = new Map(pc.sessions.map(session => [session.sessionId, session]))
      for (const group of projectGroups(pc.sessions)) {
        const active = group.ids.some(id => {
          const session = byId.get(id)
          const status = session ? sessionTurnIcon(session) : null
          return status === 'processing' || status === 'needCheck'
        })
        state.set(`${pc.key}:${group.cwd ?? ''}`, { ids: new Set(group.ids), active })
      }
    }
    return state
  }
  const directoryKey = [...directoryState().entries()]
    .map(([key, value]) => [key, value.active ? 1 : 0, [...value.ids].sort().join(',')].join('\u0000'))
    .sort().join('\u0001')
  const seenDirectories = useRef<Map<string, { ids: Set<string>; active: boolean }> | null>(null)
  useEffect(() => {
    const next = directoryState()
    const previous = seenDirectories.current
    seenDirectories.current = next
    if (previous === null) return
    const overrides = { ...collapsed }
    let changed = false
    for (const [key, value] of next) {
      const old = previous.get(key)
      const added = [...value.ids].some(id => !old?.ids.has(id))
      if (!added && !(value.active && !old?.active)) continue
      if (overrides[key] ?? collapseByDefault ?? (Boolean(catalogPC) && key !== projectKeys[0])) {
        overrides[key] = false
        changed = true
      }
    }
    if (changed) changeExpansion({ defaultCollapsed: collapseByDefault, overrides })
    // 只有目录内容或执行状态变化时才重新判断，静止的列表不再改动展开状态。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [directoryKey])

  return <div className={`project-session-list${revisedLayout ? " project-session-list--revised" : ""}`}>
    {compactPCHeader && renamingId !== null && <PairingInputDialog
      title="重命名会话"
      description={catalogPC ? "请输入电脑上的会话标题，最多 40 个字符" : "请输入本地名称，最多 40 个字符"}
      submitText="保存"
      submitDisabled={generating || trimmedName === ''}
      preserveInputFocus
      onCancel={() => setRenamingId(null)}
      onSubmit={() => {
        if (trimmedName !== '') onRename?.(renamingId, trimmedName)
        setRenamingId(null)
      }}
    >
      <div className="session-title-field"><Input ref={renameInput} className="session-rename-input" aria-label="会话名称" value={name} onChange={value => setName(limitSessionName(value))} placeholder="输入会话名称" />
        {onSuggestTitle && <button type="button" aria-label="生成会话标题" onPointerDown={event => event.preventDefault()} disabled={generating} onClick={async () => {
          const request = ++titleRequest.current
          setGenerating(true)
          try {
            const title = await onSuggestTitle(renamingId)
            if (request === titleRequest.current) setName(current => current === name ? limitSessionName(title) : current)
          } catch (error) {
            if (request === titleRequest.current) Toast.show(error instanceof Error ? networkToast(error.message) : '标题生成失败，请重试')
          } finally {
            if (request === titleRequest.current) setGenerating(false)
          }
        }}>{generating ? '生成中…' : <img src={robot} width="24" height="24" alt="" />}</button>}
      </div>
    </PairingInputDialog>}
    {compactPCHeader && <Dialog
      visible={removingId !== null}
      content={catalogPC ? "删除电脑上的此会话？正在运行的会话会被终止。" : "删除此会话的本机配对？"}
      destroyOnClose
      actions={[[{ key: 'cancel', text: '取消' }, { key: 'remove', text: '删除', danger: true }]]}
      onAction={action => {
        if (action.key === 'remove' && removingId !== null) onRemove?.(removingId)
        setRemovingId(null)
      }}
    />}
    <div className={catalogPC ? "project-session-list__heading-row project-session-list__heading-row--host" : "project-session-list__heading-row"}><h2 className={catalogPC ? "project-session-list__title project-session-list__title--host" : "project-session-list__title"}>{revisedLayout && projectKeys.length > 0 ? <button type="button" aria-expanded={hasExpandedDirectory} onClick={() => {
      changeExpansion({ defaultCollapsed: hasExpandedDirectory, overrides: {} })
    }}>{heading}{!hideHeadingArrow && <span aria-hidden="true"> {hasExpandedDirectory ? '▾' : '▸'}</span>}</button> : heading}</h2><span className="project-session-list__count">{count} 个会话</span></div>
    {sessions.length === 0 && !catalogPC && <p>还没有已配对的会话，请扫描或粘贴配对信息。</p>}
    {visible.map((pc) => {
      const byId = new Map(pc.sessions.map((session) => [session.sessionId, session]))
      // Preserve the order established above instead of re-sorting on each streamed event.
      const projects = listProjects(catalogPC ? pc.sessions : pc.sessions.map((session) => ({ ...session, runtimeState: session.runtimeState ? { ...session.runtimeState, lastActivityAt: null, createdAt: null } : undefined })))
      const token = catalogPC ? catalogPC.token : pc.sessions[0]?.pairToken
      const tokenLabel = token ? revisedLayout ? maskPairingToken(token) : '••••' + (token.length > 8 ? token.slice(-4) : '') : '需重新配对'
      const homePC = homePCs.get(pc.key) ?? pc
      const pcStatus = catalogPC ? (pcProbeResults[pc.key]?.ok ? 'connected' : 'disconnected') : pcConnectionStatus(homePC, pcProbeResults)
      const pcCard = () => <div className={catalogPC ? "project-session-list__pc-card project-session-list__pc-card--catalog" : "project-session-list__pc-card"} aria-label={`当前电脑 ${pc.label}`}>
          <span className="project-session-list__pc-icon">{catalogPC?.pcOS ? <picture>
            {!isWindows && <source media="(prefers-color-scheme: dark)" srcSet={mac ? macDark : otherDark} />}
            <img width="36" height="36" alt={isWindows ? "Windows" : mac ? "macOS" : "其他系统"} src={isWindows ? windows : mac ? macLight : otherLight} />
          </picture> : <SessionIcon name="pc" size={36} />}</span>
          <span className="project-session-list__pc-body">
            <span className="project-session-list__pc-row">
              <strong>{pc.label}</strong>
              <small>{catalogPC?.address ?? pcIP(homePC)}</small>
            </span>
            <span className="project-session-list__pc-row">
              <small className="project-session-list__pc-token">Token：{tokenLabel}</small>
              <span className={`project-session-list__pc-tag project-session-list__pc-tag--${pcStatus}`}>{pcStatus === 'connected' ? '已连接' : pcStatus === 'connecting' ? '连接中' : '暂未连接'}</span>
            </span>
          </span>
        </div>

      return <section key={pc.key} className="project-session-list__pc">
        {onEditPC ? <SwipeAction className="pairing-pc-swipe project-session-list__pc-swipe" rightActions={[{ key: 'edit', text: <span role="img" aria-label="编辑电脑" className="pairing-pc-action-icon"><MoreOutline aria-hidden="true" /></span>, color: '#ff8a30', onClick: () => onEditPC(pc.key) }]}>{pcCard()}</SwipeAction> : pcCard()}
        {projects.map((group) => {
          const key = `${pc.key}:${group.cwd ?? ''}`
          const isCollapsed = collapsed[key] ?? collapseByDefault ?? (Boolean(catalogPC) && key !== projectKeys[0])
          const members = group.ids.map((id) => byId.get(id)!).filter(Boolean)
          const sources = members.filter((session) => session.capabilities?.includes('create_session') && session.status !== 'needsPairing' && session.runtimeState?.connection === 'connected' && session.runtimeState.sessionStatus !== 'stopped' && session.runtimeState.sessionStatus !== 'failed' && session.runtimeState.pendingCommand === null && !managementBusy[session.sessionId])
          const busy = members.some((session) => managementBusy[session.sessionId])
          const canCreate = group.cwd !== null && sources.length > 0 && !busy && onCreate !== undefined
          const hasConnection = members.some((session) => session.status !== 'needsPairing' && session.runtimeState?.connection === 'connected')
          return <section className={`project-session-list__project${isCollapsed ? ' project-session-list__project--collapsed' : ''}`} key={key}>
            <div className="project-session-list__project-heading"><button className="project-session-list__project-toggle" aria-expanded={!isCollapsed} onClick={() => changeExpansion({ defaultCollapsed: collapseByDefault, overrides: { ...collapsed, [key]: !isCollapsed } })}><strong><SessionIcon name={revisedLayout ? (isCollapsed ? "collapse" : "expand") : (isCollapsed ? "folderClosed" : "folder")} size="0.95em" style={{ color: "#8e9cb0" }} /><span>{group.title}</span></strong>{revisedLayout && group.cwd ? <MiddleEllipsisPath path={group.cwd} /> : <span title={group.cwd ?? undefined}>{group.cwd ?? '工作目录未知'}</span>}</button>
              {(!compactPCHeader || revisedLayout) && <button type="button" className={revisedLayout ? "project-session-list__project-add mobile-icon-button" : "project-session-list__project-add"} aria-label={`在 ${group.title} 新建会话`} disabled={catalogPC ? !onCreateInDirectory : undefined} onClick={() => {
                if (catalogPC && group.cwd !== null) { onCreateInDirectory?.(group.cwd); return }
                if (group.cwd === null) { onError?.('工作目录未知，无法验证'); return }
                if (busy) { onError?.('正在新建会话，请稍候'); return }
                if (!hasConnection) {
                  const pcId = members[0]?.pcId
                  if (!pcId) { onError?.('电脑身份未知，无法验证，请使用底部新会话配对'); return }
                  onPairProject?.(pcId, group.cwd)
                  return
                }
                if (!canCreate) { onError?.('当前连接暂不支持新建会话'); return }
                onCreate(sources[0]!.sessionId)
              }}><SessionIcon name="add" size="0.9em" /></button>}
            </div>
            {members.map((session) => managementFeedback[session.sessionId] && <p role="status" key={`feedback-${session.sessionId}`}>{managementFeedback[session.sessionId]}</p>)}
            {!isCollapsed && <List className="project-session-list__group">
            {members.map((session) => {
              const id = session.sessionId
              const status = statusLabel(session)
              const time = activityTime(session, Boolean(catalogPC))
              const turnIcon = revisedLayout ? sessionTurnIcon(session) : null
              const connection = revisedLayout ? connectionLabel(session) : null
              const turnLabel = turnIcon && (connection?.tone === 'connected' || turnIcon === 'interrupted' ? turnLabels[turnIcon] : `上次同步：${turnLabels[turnIcon]}`)
              const isRecent = recentlyViewedId === id
              const item = <List.Item key={id} className={`project-session-list__item${isRecent ? ' project-session-list__item--recent' : ''}`} onClick={() => onOpen(id)} arrowIcon={false} aria-label={`进入 ${displayTitle(session)}`}
                extra={!compactPCHeader && !catalogPC && <span onClick={(event) => event.stopPropagation()}><Popover.Menu trigger="click" placement="bottom-end" visible={menuId === id} onVisibleChange={(visible) => setMenuId(visible ? id : null)} actions={[
                  { key: 'rename', text: '重命名', onClick: () => { setName(session.customName ? session.name : displayTitle(session)); setRenamingId(id); setMenuId(null) } },
                  { key: 'remove', text: '删除', onClick: () => { onRemove?.(id); setMenuId(null) } },
                ]}><Button size="mini" fill="none" className="project-session-list__more" aria-label={`更多操作 ${displayTitle(session)}`}><MoreOutline aria-hidden="true" /></Button></Popover.Menu></span>}>
                <div data-testid="session-list-item" data-session-id={id} className="project-session-list__main">
                  {!compactPCHeader && renamingId === id ? <div className="project-session-list__rename" onClick={(event) => event.stopPropagation()}><Input data-testid="rename-input" value={name} onChange={setName} placeholder="输入本地名称" /><Button size="mini" onClick={() => { onRename?.(id, name); setRenamingId(null) }}>保存</Button><Button size="mini" onClick={() => setRenamingId(null)}>取消</Button></div> : catalogPC ? <div className="project-session-list__row">
                    <div className="project-session-list__heading">
                      {turnIcon ? <span role="img" aria-label={turnLabel ?? undefined} title={turnLabel ?? undefined} className={(turnIcon === 'processing' || turnIcon === 'needCheck') && connection?.tone === 'connected' ? 'project-session-list__processing' : undefined}><SessionIcon name={turnIcon} size="1.05em" /></span> : <span className="project-session-list__status-placeholder" role="img" aria-label="状态待同步"><SessionIcon name="complete" size="1.05em" /></span>}
                      <span className="project-session-list__session-title" style={{ fontWeight: 400 }}>{displayTitle(session)}</span>
                    </div>
                    <span className="project-session-list__time">{time}</span>
                  </div> : connection ? <>
                    <div className="project-session-list__row">
                      <div className="project-session-list__heading">
                        <span className={`project-session-list__dot project-session-list__dot--${connection.tone}`} role="img" aria-label={connection.label} />
                        <strong className="project-session-list__session-title">{displayTitle(session)}</strong>
                        {session.unread && <span className="project-session-list__unread" role="img" aria-label="未读" />}
                        {isRecent && <span className="sr-only">刚刚查看</span>}
                      </div>
                      <span className="project-session-list__time">{time}</span>
                    </div>
                    <div className="project-session-list__row project-session-list__row--preview">
                      {turnIcon && <span role="img" aria-label={turnLabel ?? undefined} title={turnLabel ?? undefined} className={(turnIcon === 'processing' || turnIcon === 'needCheck') && connection.tone === 'connected' ? 'project-session-list__processing' : undefined}><SessionIcon name={turnIcon} size={12} /></span>}
                      <span className="project-session-list__preview">{preview(session)}</span>
                    </div>
                  </> : <>
                    <div className="project-session-list__heading"><strong className="project-session-list__session-title">{displayTitle(session)}</strong>{session.unread && <span className="project-session-list__unread" aria-label="未读" title="未读" />}{isRecent && <span className="project-session-list__recent">刚刚查看</span>}</div>
                    <span className="project-session-list__preview">{preview(session)}</span>
                    <div className="project-session-list__meta"><span className={`project-session-list__status${status === '已连接' || status === '进行中' ? ' project-session-list__status--connected' : status === '等待处理' || status === '需要重新配对' || status === '连接中' || status === '认证中' || status === '同步中' ? ' project-session-list__status--attention' : ''}`}>{status}</span><span>{time}</span></div>
                  </>}
                </div>
              </List.Item>
              if (!compactPCHeader || (catalogPC && !onRename && !onRemove)) return item
              return <SwipeAction key={id} className="pairing-pc-swipe project-session-list__swipe" rightActions={[
                { key: 'rename', text: <span role="img" aria-label="重命名" className="pairing-pc-action-icon"><EditSOutline aria-hidden="true" /></span>, color: '#ff8a30', onClick: () => {
                  setName(limitSessionName(displayTitle(session)))
                  setRenamingId(id)
                } },
                { key: 'remove', text: <span role="img" aria-label="删除" className="pairing-pc-action-icon"><DeleteOutline aria-hidden="true" /></span>, color: 'danger', onClick: () => setRemovingId(id) },
              ]}>{item}</SwipeAction>
            })}
            </List>}
          </section>
        })}
      </section>
    })}
    {onAdd && <div className="project-session-list__add"><Button color="primary" block aria-label="新增配对" onClick={onAdd}>＋ 新会话</Button></div>}
  </div>
}
