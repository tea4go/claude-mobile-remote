import { useState, type ReactNode } from 'react'
import { CloseOutline } from 'antd-mobile-icons'
import type { MobileState } from '../session/reducer'
import type { PermissionMode } from '../protocol/types'
import BottomDrawer from './BottomDrawer'
import MiddleEllipsisPath from './MiddleEllipsisPath'
import { PERMISSION_OPTIONS } from './ui'
import monitor from '../assets/icons/svgs/session_status.svg?raw'

const monitorIcon = (color: string) => 'data:image/svg+xml,' + encodeURIComponent(monitor.replace('#DE0D0D', color))
const icons = { online: monitorIcon('#34b46d'), pending: monitorIcon('#e39b21'), offline: monitorIcon('#de0d0d') }

export interface PCInfo {
  name: string
  address: string
  directory: string
  connection: '连接中' | '认证中' | '订阅中' | '已连接' | '已断开'
  readOnly: boolean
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
        <div><strong>{pc.name}</strong> · {pc.address}
        <p>{pc.directory}</p></div>
        <dl>
          <div><dt>电脑连接</dt><dd>{pc.connection}</dd></div>
          <div><dt>会话状态</dt><dd>{sessionLabel(pc, state)}</dd></div>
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
