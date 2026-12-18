import { useState, type ReactNode } from 'react'
import { CloseOutline } from 'antd-mobile-icons'
import type { MobileState } from '../session/reducer'
import type { PermissionMode } from '../protocol/types'
import BottomDrawer from './BottomDrawer'
import MiddleEllipsisPath from './MiddleEllipsisPath'
import SessionIcon from './SessionIcon'
import { PERMISSION_OPTIONS } from './ui'
import monitor from '../assets/icons/svgs/session_status.svg?raw'
import macLight from '../assets/icons/svgs/system/mac-light.svg'
import macDark from '../assets/icons/svgs/system/mac-dark.svg'
import otherLight from '../assets/icons/svgs/system/other-light.svg'
import otherDark from '../assets/icons/svgs/system/other-dark.svg'
import windows from '../assets/icons/svgs/system/windows.svg'

const monitorIcon = (color: string) => 'data:image/svg+xml,' + encodeURIComponent(monitor.replace('#DE0D0D', color))
const icons = { online: monitorIcon('#34b46d'), pending: monitorIcon('#e39b21'), offline: monitorIcon('#de0d0d') }

export interface PCInfo {
  name: string
  address: string
  directory: string
  pcOS?: string
  connection: '连接中' | '认证中' | '订阅中' | '已连接' | '已断开'
  readOnly: boolean
}

type StatusTone = 'default' | 'success' | 'warning' | 'danger' | 'info'

function connectionTone(connection: PCInfo['connection']): StatusTone {
  if (connection === '已连接') return 'success'
  if (connection === '已断开') return 'default'
  return 'warning'
}

function sessionTone(label: string): StatusTone {
  switch (label) {
    case '已完成': return 'success'
    case '运行中':
    case '正在执行子任务': return 'info'
    case '启动中':
    case '等待中':
    case '已取消': return 'warning'
    case '会话失败':
    case '本轮失败':
    case '已中断': return 'danger'
    default: return 'default'
  }
}

function sessionLabel(pc: PCInfo, state: MobileState) {
  if (pc.connection !== '已连接' || state.phase === 'protocolError') {
    return state.pendingAction || state.turnStatus === 'running' || state.turnStatus === 'waiting' ||
      state.subagentTasks?.some(task => task.status === 'running') ? '已中断' : '待同步'
  }
  if (pc.readOnly) return '只读'
  switch (state.sessionStatus) {
    case 'stopped': return '会话已停止'
    case 'failed': return '会话失败'
    case 'starting': return '启动中'
  }
  if (state.pendingAction || state.turnStatus === 'waiting') return '等待中'
  if (state.turnStatus === 'running') return '运行中'
  if (state.subagentTasks?.some(task => task.status === 'running')) return '正在执行子任务'
  switch (state.turnStatus) {
    case 'completed': return '已完成'
    case 'cancelled': return '已取消'
    case 'failed': return '本轮失败'
    default: return '空闲'
  }
}

export default function PCDetailHeader({ pc, state, onMode, notice, onReconnect }: {
  notice?: ReactNode
  onReconnect: () => void
  pc: PCInfo
  state: MobileState
  onMode?: (mode: PermissionMode) => void
}) {
  const [open, setOpen] = useState(false)
  const failed = pc.connection === '已断开' || state.sessionStatus === 'failed' || state.sessionStatus === 'stopped'
  const close = () => setOpen(false)
  const mac = pc.pcOS === 'darwin'
  const isWindows = pc.pcOS === 'windows'
  const statusText = sessionLabel(pc, state)
  const connTone = connectionTone(pc.connection)
  const sessTone = sessionTone(statusText)
  return <>
    <button className="pc-detail-status" aria-expanded={open} onClick={() => setOpen(true)}>
      <img alt="" width="18" height="18" src={pc.connection === '已连接' ? icons.online : pc.connection === '已断开' ? icons.offline : icons.pending} />
      {pc.directory ? <MiddleEllipsisPath path={pc.directory} fitContent /> : <span>{pc.name}</span>}
      <span className="pc-detail-status__arrow" aria-hidden="true" />
    </button>
    <BottomDrawer visible={open} compact onMaskClick={close}>
      <div className="mobile-sheet-header">
        <h3 className="mobile-sheet-title">会话设置</h3>
        <button type="button" className="mobile-sheet-close" aria-label="关闭" onClick={close}><CloseOutline aria-hidden="true" /></button>
      </div>
      <section className="pc-detail-info">
        <div className="pc-detail-info__host">
          <div className="pc-detail-info__host-row">
            <span className="pc-detail-info__pc-icon" aria-hidden="true">{pc.pcOS ? <picture>
              {!isWindows && <source media="(prefers-color-scheme: dark)" srcSet={mac ? macDark : otherDark} />}
              <img width="20" height="20" alt="" src={isWindows ? windows : mac ? macLight : otherLight} />
            </picture> : <SessionIcon name="pc" size={20} />}</span>
            <strong>{pc.name}</strong>
            {pc.address && <><span className="pc-detail-info__sep" aria-hidden="true">·</span><small>{pc.address}</small></>}
          </div>
          <p>{pc.directory}</p>
        </div>
        <dl>
          <div><dt>电脑连接</dt><dd><span className={`status-tag${connTone !== 'default' ? ` status-tag--${connTone}` : ''}`}>{pc.connection}</span></dd></div>
          <div><dt>会话状态</dt><dd><span className={`status-tag${sessTone !== 'default' ? ` status-tag--${sessTone}` : ''}`}>{statusText}</span></dd></div>
        </dl>
        {notice || failed ? <div>
          {notice || state.sessionError?.message || state.lastError?.message || '连接已断开，请重新连接电脑'}
          {failed && <button className="settings-retry" onClick={onReconnect}>重新连接</button>}
        </div> : null}
        {!failed && !notice && !pc.readOnly && pc.connection === '已连接' && <div className="pc-detail-info__modes"><h4>权限模式</h4>
        {PERMISSION_OPTIONS.map(({ value, label }) => <button key={value}
          disabled={!state.canSend || !onMode || !!state.pendingAction}
          aria-pressed={state.permissionMode === value}
          onClick={() => { onMode?.(value); close() }}>{label}</button>)}
        </div>}
      </section>
    </BottomDrawer>
  </>
}
