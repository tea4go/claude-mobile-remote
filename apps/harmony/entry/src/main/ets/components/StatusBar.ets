import type { ErrorInfo } from '../protocol/types'
import { BASE_FONT_SIZE_KEY, DEFAULT_BASE_FONT_SIZE, fontBase } from '../ui/typography'
import {
  ConnectionStage, hasRunningSubagents,
  createInitialHarmonySessionState,
  type HarmonySessionState,
} from '../session/model'

function summarizeSessionId(sessionId: string): string {
  if (sessionId.length <= 18) {
    return sessionId
  }
  return `${sessionId.slice(0, 8)}...${sessionId.slice(sessionId.length - 6)}`
}

function connectionLabel(connection: ConnectionStage): string {
  if (connection === ConnectionStage.AUTHENTICATING) {
    return '认证中'
  }
  if (connection === ConnectionStage.SUBSCRIBING) {
    return '订阅中'
  }
  if (connection === ConnectionStage.SUBSCRIBED) {
    return '订阅中'
  }
  if (connection === ConnectionStage.READY) {
    return '已连接'
  }
  if (connection === ConnectionStage.PAIRING_INVALID) {
    return '已断开'
  }
  if (connection === ConnectionStage.PROTOCOL_ERROR) {
    return '已断开'
  }
  if (connection === ConnectionStage.CONNECTING) {
    return '连接中'
  }
  return '已断开'
}

@Component
export struct StatusBar {
  @StorageProp(BASE_FONT_SIZE_KEY) baseFont: number = DEFAULT_BASE_FONT_SIZE
  @Prop pcTurns: boolean = false
  @Prop readOnlyDetail: boolean = false
  @Prop state: HarmonySessionState = createInitialHarmonySessionState()

  private sessionStatusText(): string {
    return this.state.sessionStatus.length > 0 ? this.state.sessionStatus : 'idle'
  }

  private turnStatusText(): string {
    if (this.state.pendingAction !== null) {
      return 'waiting'
    }
    for (let index = this.state.messages.length - 1; index >= 0; index -= 1) {
      const message = this.state.messages[index]
      if (message.kind === 'claude') {
        if (message.status === 'streaming') {
          return 'running'
        }
        return message.status
      }
    }
    return 'idle'
  }

  private errorInfo(): ErrorInfo | null {
    if (this.state.lastError !== null) {
      return this.state.lastError
    }
    return this.state.sessionError
  }

  private statusText(): string {
    if (this.readOnlyDetail) return '只读'
    if (this.state.connection !== ConnectionStage.READY) {
      if (this.pcTurns) return this.state.pendingAction || this.state.turnStatus === 'running' ||
        this.state.turnStatus === 'waiting' || hasRunningSubagents(this.state) ? '已中断' : '待同步'
      return this.state.pendingAction || this.state.progress || this.state.turnStatus === 'running' || this.state.turnStatus === 'waiting' ||
        this.turnStatusText() === 'running' || this.state.subagentTasks?.some(task => task.status === 'running') ? '已中断' : '待同步'
    }
    if (this.state.sessionStatus === 'starting') return '启动中'
    if (this.state.sessionStatus === 'failed') return '会话失败'
    if (this.state.sessionStatus === 'stopped') return '会话已停止'
    const status = this.pcTurns ? (this.state.pendingAction ? 'waiting' : this.state.turnStatus ?? 'idle') : this.turnStatusText()
    if (status === 'waiting' || this.state.turnStatus === 'waiting') return '等待中'
    if (status === 'running' || this.state.turnStatus === 'running') return '运行中'
    if (hasRunningSubagents(this.state)) return '正在执行子任务'
    if (status === 'done' || status === 'completed') return '已完成'
    if (status === 'failed') return '本轮失败'
    if (status === 'cancelled') return '已取消'
    return '空闲'
  }
  build() {
    Row({ space: 4 }) {
      Text('电脑连接  ' + (this.readOnlyDetail ? '已连接' : connectionLabel(this.state.connection))).id('connection-state').fontSize(fontBase(this.baseFont))
      Blank()
      Text('会话状态  ' + this.statusText()).fontSize(fontBase(this.baseFont))
    }.padding(14).width('100%').backgroundColor($r('app.color.surface')).borderRadius(14)
  }
}
