import type { ConnectionState } from '../session/reducer'
import type { ErrorInfo } from '../protocol/types'
import { FONT_SIZE_COMPACT, FONT_SIZE_SECONDARY } from './ui'

interface SessionStatusProps {
  connection: ConnectionState
  sessionStatus: 'starting' | 'ready' | 'stopped' | 'failed' | null
  sessionError: ErrorInfo | null
  turnStatus: string
  backgroundRunning?: boolean
  queueDepthHint: number
  variant?: 'full' | 'compact' | 'details'
}

const CONNECTION_LABELS: Record<ConnectionState, string> = {
  connecting: '连接中',
  authenticating: '认证中',
  subscribing: '订阅中',
  connected: '已连接',
  disconnected: '已断开',
}

const SESSION_LABELS: Record<string, string> = {
  starting: '启动中',
  ready: '就绪',
  stopped: '已停止',
  failed: '失败',
}

const TURN_LABELS: Record<string, string> = {
  unknown: '待同步',
  idle: '空闲',
  running: '运行中',
  waiting: '等待中',
  completed: '已完成',
  cancelled: '已取消',
  failed: '失败',
}

// 终态横幅文案（B2 §6）：只告知会话已结束，不推测原因。
const TERMINAL_BANNERS: Record<string, string> = {
  stopped: '会话已结束，不再接收新输入',
  failed: '会话已失败，不再接收新输入',
}

// 状态栈：连接、Session、当前 Turn 与连接时队列提示（D36：不持续展示推断值）。
// snapshot / session_status 带回的 sessionError 在此展示原因（B1）。
export default function SessionStatus({
  connection,
  sessionStatus,
  sessionError,
  turnStatus,
  backgroundRunning = false,
  queueDepthHint,
  variant = 'full',
}: SessionStatusProps) {
  const terminalBanner =
    sessionStatus === null ? undefined : TERMINAL_BANNERS[sessionStatus]

  if (variant === 'compact') {
    const sessionLabel = sessionStatus === null ? '' : ` · ${SESSION_LABELS[sessionStatus] ?? sessionStatus}`
    const backgroundOnly = backgroundRunning && turnStatus !== 'running' && turnStatus !== 'waiting'
    const turnLabel = backgroundOnly ? '正在执行子任务' : TURN_LABELS[turnStatus] ?? turnStatus
    return <span data-testid="session-status-compact" title={`${CONNECTION_LABELS[connection]}${sessionLabel} · ${turnLabel}`}>
      <span className="session-detail-connection-line"><span>{CONNECTION_LABELS[connection]}</span>
        {sessionLabel !== '' && <span className="session-detail-secondary-status">· {SESSION_LABELS[sessionStatus!] ?? sessionStatus}</span>}
      </span>
      <span>{backgroundOnly ? turnLabel : `Turn：${turnLabel}`}</span>
    </span>
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      {variant === 'full' && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <span className={`status-tag${connection === 'connected' ? ' status-tag--success' : connection !== 'disconnected' ? ' status-tag--warning' : ''}`}>
          {CONNECTION_LABELS[connection]}
        </span>
        {sessionStatus !== null && (
          <span className={`status-tag${sessionStatus === 'failed' ? ' status-tag--danger' : sessionStatus === 'starting' ? ' status-tag--warning' : ''}`}>
            会话：{SESSION_LABELS[sessionStatus] ?? sessionStatus}
          </span>
        )}
        <span className="status-tag">{`Turn：${TURN_LABELS[turnStatus] ?? turnStatus}`}</span>
        {queueDepthHint > 0 && <span className="status-tag status-tag--warning">连接时有 {queueDepthHint} 条等待任务</span>}
      </div>}
      {terminalBanner !== undefined && (
        <div
          data-testid="session-terminal-banner"
          style={{
            fontSize: FONT_SIZE_SECONDARY,
            color: 'var(--warning-text, #8a5a00)',
            background: 'var(--warning-bg, #fff7e6)',
            border: '1px solid var(--warning-border, #ffe0a3)',
            borderRadius: 6,
            padding: '6px 8px',
          }}
        >
          {terminalBanner}
        </div>
      )}
      {sessionError !== null && (
        <div style={{ fontSize: FONT_SIZE_COMPACT, color: '#e00' }}>会话错误：{sessionError.message}</div>
      )}
    </div>
  )
}
