import { pasteboard } from '@kit.BasicServicesKit'
import { fileIo, fileUri } from '@kit.CoreFileKit'
import { systemShare } from '@kit.ShareKit'
import { nativeLifecycle } from '../native/lifecycle'
import { debugLog, logDescription, type LogEntry } from '../debug/log'
import { type SessionRecord } from '../session/records'
import { type PCProfile, sessionPCKey } from '../session/projectGroups'
import { BASE_FONT_SIZE_KEY, DEFAULT_BASE_FONT_SIZE, clampBaseFontSize, fontBase, fontCaption, fontH1, fontScaled } from '../ui/typography'
@Component
export struct DebugPanel {
  @StorageProp(BASE_FONT_SIZE_KEY) baseFont: number = DEFAULT_BASE_FONT_SIZE
  onClose: () => void = () => {}
  @Prop sessions: SessionRecord[] = []
  @Prop profiles: PCProfile[] = []
  @State private level: number = 1
  @State private logScale: number = 1
  private startScale: number = 1
  private readonly levels: string[] = ['DEBUG', 'INFO', 'NOTICE', 'WARN', 'ERROR']
  private rank(item: LogEntry): number {
    if (this.isError(item) || item.code === 'pc_probe_failed' || item.code === 'pc_probe_timeout' ||
      item.code === 'connect_failed' || item.code === 'wake_check_failed') return 4
    if (item.code === 'closed' || item.code === 'network_lost') return 3
    if (item.code === 'ready' || item.code === 'pc_probe_ok' || item.code === 'pairing_invalid') return 2
    if (item.code === 'command' || item.code === 'ping_send_result') return 0
    return 1
  }
  private fields(item: LogEntry): string {
    const session = this.sessions.find((value: SessionRecord) => value.sessionId === item.sessionId)
    const profile = session === undefined ? undefined : this.profiles.find((value: PCProfile) => value.key === sessionPCKey(session))
    let result = item.target ? ` [${item.code.startsWith('pc_probe') || item.code.startsWith('pc_lookup') ? 'HTTP' : 'WS'}]: ${item.target}` : ''
    const name = item.pcName ?? profile?.name ?? session?.pcName
    if (name) result += ` [PC]: ${name}`
    if (item.target) { const match = /^(?:https?|wss?):\/\/([^/]+)/.exec(item.target); if (match) result += ` [IP]: ${match[1]}` }
    if (session?.projectCwd) result += ` [目录]: ${session.projectCwd}`
    if (item.sessionId) result += ` [session]: ${item.sessionId}`
    if (item.stage) result += ` [阶段]: ${item.stage}`
    if (item.elapsedMs !== undefined || item.timeoutMs !== undefined) {
      const timing: string[] = []
      if (item.elapsedMs !== undefined) timing.push(`耗时 ${item.elapsedMs}ms`)
      if (item.timeoutMs !== undefined) timing.push(`上限 ${item.timeoutMs}ms`)
      result += ` [计时]: ${timing.join(' / ')}`
    }
    const statusParts: string[] = []
    if (item.httpStatus !== undefined) statusParts.push(`HTTP ${item.httpStatus}`)
    if (item.closeCode !== undefined) statusParts.push(`closeCode=${item.closeCode}`)
    if (item.online === false) statusParts.push('系统离线')
    else if (item.online === true) statusParts.push('系统在线')
    if (statusParts.length > 0) result += ` [状态]: ${statusParts.join(' · ')}`
    if (item.reason) result += ` [原因]: ${item.reason}`
    return result
  }
  @State private entries: Array<LogEntry> = []
  @State private feedback: string = ''
  private unsubscribe: (() => void) | null = null
  aboutToAppear(): void { this.refresh(); this.unsubscribe = debugLog.subscribe(() => this.refresh()) }
  aboutToDisappear(): void { this.unsubscribe?.() }
  private refresh(): void { this.entries = debugLog.list() }
  private copy(): void {
    this.feedback = '正在复制…'
    pasteboard.getSystemPasteboard().setData(pasteboard.createData(pasteboard.MIMETYPE_TEXT_PLAIN, debugLog.text())).then(() => { this.feedback = '日志已复制' }).catch(() => { this.feedback = '复制失败' })
  }
  private async share(): Promise<void> {
    const context = nativeLifecycle.context
    if (context === null) return
    this.feedback = '正在导出…'
    const path = `${context.cacheDir}/cmr-debug.log`
    try {
      const file = await fileIo.open(path, fileIo.OpenMode.CREATE | fileIo.OpenMode.TRUNC | fileIo.OpenMode.WRITE_ONLY)
      try { await fileIo.write(file.fd, debugLog.text()) } finally { await fileIo.close(file) }
      const data = new systemShare.SharedData({ utd: 'general.plain-text', uri: fileUri.getUriFromPath(path) })
      const controller = new systemShare.ShareController(data)
      await controller.show(context, { previewMode: systemShare.SharePreviewMode.DETAIL })
      this.feedback = '已打开分享'
    } catch (_) { this.feedback = '导出失败，可复制日志' }
    finally { try { await fileIo.unlink(path) } catch (_) {} }
  }
  private timeOf(timestamp: number): string {
    const date = new Date(timestamp)
    const clock = [date.getHours(), date.getMinutes(), date.getSeconds()]
      .map((value: number) => value.toString().padStart(2, '0')).join(':')
    return `${clock}.${date.getMilliseconds().toString().padStart(3, '0')}`
  }

  private isError(item: LogEntry): boolean {
    return item.code.endsWith('_error') || item.code.endsWith('_timeout') || item.code === 'pairing_invalid'
  }

  private line(item: LogEntry): string {
    return `${this.timeOf(item.time)} ${this.levels[this.rank(item)]} ${logDescription(item.code)} ${item.detail}${this.fields(item)}`
  }

  private contentWidth(): number {
    let width = 360
    this.entries.filter((item: LogEntry) => this.rank(item) >= this.level).forEach((item: LogEntry) => {
      const line = this.line(item)
      let units = 0
      for (let i = 0; i < line.length; i++) units += line.charCodeAt(i) > 255 ? 1 : 0.65
      width = Math.max(width, Math.ceil(units * (clampBaseFontSize(this.baseFont) - 2) * this.logScale + 24))
    })
    return width
  }

  @Builder
  private action(label: string, run: () => void): void {
    Button(label, { type: ButtonType.Normal }).constraintSize({ minHeight: 34 }).padding({ left: 10, right: 10, top: 4, bottom: 4 })
      .fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium).fontColor($r('app.color.text')).backgroundColor($r('app.color.surface_subtle'))
      .border({ width: 1, color: $r('app.color.border'), radius: 6 }).onClick(() => run())
  }

  build() {
    Column({ space: 6 }) {
      Row({ space: 8 }) {
        Text(`调试日志（显示 ${this.entries.filter((item: LogEntry) => this.rank(item) >= this.level).length} 条，缓存 ${this.entries.length}/200）`).fontSize(fontH1(this.baseFont)).fontWeight(FontWeight.Medium).layoutWeight(1)
        this.action('关闭', () => this.onClose())
      }.width('100%').alignItems(VerticalAlign.Center)
      Scroll() {
        Row({ space: 6 }) {
          Text('最低级别').fontSize(fontBase(this.baseFont))
          ForEach(this.levels, (level: string, index: number) => {
            Button(level, { type: ButtonType.Normal }).fontSize(fontCaption(this.baseFont)).fontWeight(FontWeight.Medium).padding({ left: 8, right: 8, top: 4, bottom: 4 }).constraintSize({ minHeight: 30 })
              .fontColor(index === this.level ? $r('app.color.on_primary') : $r('app.color.text'))
              .backgroundColor(index === this.level ? $r('app.color.primary_fill') : $r('app.color.surface_subtle'))
              .onClick(() => { this.level = index })
          })
        }.alignItems(VerticalAlign.Center)
      }.scrollable(ScrollDirection.Horizontal).width('100%').align(Alignment.Start)
      Text('复制和导出包含全部缓存日志').fontSize(fontCaption(this.baseFont)).width('100%').fontColor($r('app.color.text_secondary'))
      Row({ space: 6 }) {
        this.action('清空日志', () => { debugLog.clear(); this.feedback = '日志已清空' })
        this.action('复制日志', () => this.copy())
        this.action('导出日志', () => { void this.share() })
      }.width('100%').padding({ bottom: 4 })
      Divider().color($r('app.color.border'))
      if (this.feedback.length > 0) { Text(this.feedback).fontSize(fontCaption(this.baseFont)).width('100%') }
      Scroll() {
        Scroll() {
          Column() {
            ForEach(this.entries.filter((item: LogEntry) => this.rank(item) >= this.level), (item: LogEntry) => {
              Text(this.line(item))
                .fontSize(fontScaled(this.baseFont, -2, this.logScale)).maxLines(1).copyOption(CopyOptions.LocalDevice)
                .padding({ left: 6, right: 6, top: 7, bottom: 7 }).width('100%')
                .borderWidth({ left: 2, bottom: 1 })
                .borderColor({ left: this.rank(item) === 4 ? '#cb3946' : this.rank(item) === 3 ? '#b88020' : '#4d8fce', bottom: $r('app.color.border') })
            }, (item: LogEntry, index: number) => `${index}-${item.time}-${item.code}`)
            if (this.entries.length === 0) { Text('暂无日志').fontSize(fontScaled(this.baseFont, -2, this.logScale)).padding(8) }
          }.alignItems(HorizontalAlign.Start).width(this.contentWidth())
        }.scrollable(ScrollDirection.Horizontal).align(Alignment.TopStart)
      }.layoutWeight(1).width('100%').align(Alignment.TopStart)
        .parallelGesture(PinchGesture({ fingers: 2 }).onActionStart(() => { this.startScale = this.logScale })
          .onActionUpdate((event: GestureEvent) => { this.logScale = Math.max(0.7, Math.min(2.5, this.startScale * event.scale)) }))
    }.padding({ left: 12, right: 12, top: 10, bottom: 10 }).height('100%')
      .width('100%').backgroundColor($r('app.color.surface')).borderRadius(0).clip(true)
      .hitTestBehavior(HitTestMode.Default)
  }
}
