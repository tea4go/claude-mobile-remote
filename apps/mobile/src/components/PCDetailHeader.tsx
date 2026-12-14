import { useState } from 'react'
import type { MobileState } from '../session/reducer'
import type { PermissionMode } from '../protocol/types'
import BottomDrawer from './BottomDrawer'
import { PERMISSION_OPTIONS } from './ui'
import monitor from '../assets/icons/svgs/session_status.svg'

export interface PCInfo {
  name: string
  address: string
  directory: string
  connection: '连接中' | '认证中' | '订阅中' | '已连接' | '已断开'
  readOnly: boolean
}

function sessionLabel(pc: PCInfo, state: MobileState) {
  if (pc.connection !== '已连接') return '待同步'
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

export default function PCDetailHeader({ pc, state, onMode }: {
  pc: PCInfo
  state: MobileState
  onMode?: (mode: PermissionMode) => void
}) {
  const [open, setOpen] = useState(false)
  const close = () => setOpen(false)
  return <>
    <button className="pc-detail-status" aria-expanded={open} onClick={() => setOpen(true)}>
      <img alt="" width="18" height="18" src={monitor} style={{ filter: pc.connection === '已连接' ? undefined : 'grayscale(1)' }} />
      <span>{pc.name}</span>
    </button>
    <BottomDrawer visible={open} compact onMaskClick={close}>
      <section className="pc-detail-info">
        <h3>会话设置</h3>
        <strong>{pc.name}</strong> · {pc.address}
        <p>{pc.directory}</p>
        <dl>
          <dt>电脑连接</dt><dd>{pc.connection}</dd>
          <dt>会话状态</dt><dd>{sessionLabel(pc, state)}</dd>
        </dl>
        <h4>权限模式</h4>
        {PERMISSION_OPTIONS.map(({ value, label }) => <button key={value}
          disabled={pc.readOnly || pc.connection !== '已连接' || !state.canSend || !onMode || !!state.pendingAction}
          aria-pressed={!pc.readOnly && pc.connection === '已连接' && state.permissionMode === value}
          onClick={() => { onMode?.(value); close() }}>{label}</button>)}
      </section>
    </BottomDrawer>
  </>
}
