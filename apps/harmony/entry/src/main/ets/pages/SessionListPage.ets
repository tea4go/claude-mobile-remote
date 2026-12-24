import { DragDrawer } from '../components/DragDrawer'
import { AnimatorResult } from '@ohos.animator'
import { openAppPrivacyPolicy } from '../native/privacy'
import { formatActivityTime } from '../ui/activityTime'
import { HomeButton } from '../components/HomeButton'
import { PAGE_BACKGROUND, PRIMARY, SECONDARY } from '../ui/styles'
import { PairingInputDialog } from '../components/PairingInputDialog'
import { APP_BUILD_LABEL } from '../common/BuildInfo'
import { pageSlide } from '../ui/transitions'
import { nativeLifecycle } from '../native/lifecycle'
import { defaultSessionName, type SessionRecord } from '../session/records'
import { computerAddress, groupSessions, maskPairToken, type PCGroup, type PCProbeResult, type ProjectGroup, type PCProfile } from '../session/projectGroups'
import { ProjectListDataSource, projectListRows, type ProjectListRow } from '../ui/projectListDataSource'
import { FittedPath } from '../components/FittedPath'
import { BASE_FONT_SIZE_KEY, DEFAULT_BASE_FONT_SIZE, clampBaseFontSize, fontBase, fontCaption, fontH1, fontH2, iconSize } from '../ui/typography'

function titleOf(record: SessionRecord): string {
  if (record.customName === true || (record.customName === undefined && record.name !== defaultSessionName(record.sessionId))) return record.name
  return record.sessionTitle ?? record.name
}
function pcName(record: SessionRecord): string {
  return record.pcName ?? record.wsUrl.replace(/^wss?:\/\//, '').split('/')[0]
}
function statusLabel(record: SessionRecord): string {
  if (record.status === 'needsPairing') return '需要重新扫码'
  if (record.status !== 'connected') return '未连接'
  return record.runtimeStatus ?? '空闲'
}
function rowKey(record: SessionRecord): string {
  // Never put credentials into render keys; only include the displayed fields.
  return JSON.stringify([record.sessionId, titleOf(record), record.preview, pcName(record), record.projectCwd,
    statusLabel(record), record.runtimeStatus, record.unread, record.lastActivityAt, record.createdAt])
}
@Component
struct SessionTurnIcon {
  @Prop icon: Resource
  @Prop spinning: boolean = false
  @Prop label: string = ''
  @State private angle: number = 0
  private spinAnimator: AnimatorResult | undefined = undefined

  aboutToAppear(): void {
    if (!this.spinning) return
    const animation = this.getUIContext().createAnimator({
      duration: 1000, easing: 'linear', delay: 0, fill: 'none', direction: 'normal',
      iterations: -1, begin: 0, end: 360,
    })
    animation.onFrame = (angle: number) => { this.angle = angle }
    animation.play()
    this.spinAnimator = animation
  }

  aboutToDisappear(): void {
    this.spinAnimator?.cancel()
    this.spinAnimator = undefined
  }

  build() {
    Image(this.icon).width(12).height(12).rotate({ angle: this.angle }).accessibilityText(this.label)
  }
}

@Component
struct FlatSwitch {
  @Prop isOn: boolean = false
  label: string = ''
  onChange: (value: boolean) => void = () => {}

  build() {
    Stack({ alignContent: Alignment.Start }) {
      Row()
        .width(34)
        .height(24)
        .borderRadius(12)
        .backgroundColor('#FFFFFF')
        .translate({ x: this.isOn ? 18 : 0 })
        .animation({ duration: 200, curve: Curve.EaseInOut })
    }
    .width(56)
    .height(28)
    .padding(2)
    .borderRadius(14)
    .backgroundColor(this.isOn ? $r('app.color.switch_checked_bg') : $r('app.color.switch_unchecked_bg'))
    .animation({ duration: 200, curve: Curve.EaseInOut })
    .accessibilityText(this.label)
    .accessibilityDescription(this.isOn ? '已开启' : '已关闭')
    .onClick(() => this.onChange(!this.isOn))
  }
}

@Component
export struct SessionListPage {
  @StorageProp(BASE_FONT_SIZE_KEY) baseFont: number = DEFAULT_BASE_FONT_SIZE
  onHome: () => void = () => {}
  onCreateDirectory: (pc: PCGroup, project: ProjectGroup) => void = () => {}
  @Prop projectCreating: boolean = false
  private beganAtEdge: boolean = false
  @Prop accountAuthorized: boolean = false
  onAccountLogin: () => void = () => {}
  @Prop initialSettings: boolean = false
  onExitSettings: () => void = () => {}
  @Prop scrollOffset: number = 0
  onScrollOffset: (value: number) => void = () => {}
  onRefresh: () => Promise<void> = async () => {}
  @Prop autoRefresh: boolean = false
  private refreshStarted: boolean = false
  private async refreshList(): Promise<void> {
    if (this.refreshing) return
    this.refreshing = true
    try { await this.onRefresh() } finally { this.refreshing = false }
  }
  onEditPC: (key: string) => void = () => {}
  @State private refreshing: boolean = false
  @Prop @Watch('updateRows') pcProbes: PCProbeResult[] = []
  @Prop @Watch('updateRows') pendingPCs: string[] = []
  @Prop @Watch('updateGroups') profiles: Array<PCProfile> = []
  @Prop @Watch('updateGroups') sessions: Array<SessionRecord> = []
  @Prop @Watch('updateGroups') selectedPC: string = 'all'
  onSelectPC: (key: string) => void = () => {}
  @State private groups: Array<PCGroup> = []
  @State private collapsed: Array<string> = []
  @State private filterHeight: number = 720
  @State private filterOpen: boolean = false
  @State private filterIndex: number = 0
  private readonly listSource: ProjectListDataSource = new ProjectListDataSource()
  private updateGroups(): void {
    this.groups = groupSessions(this.sessions)
    for (const computer of this.groups) {
      const profile = this.profiles.find((item: PCProfile) => item.key === computer.key)
      if (profile !== undefined) computer.label = profile.name
    }
    this.updateRows()
  }

  private updateRows(): void {
    this.listSource.replace(projectListRows(this.groups, this.selectedPC, this.collapsed, this.pendingPCs, this.profiles, this.pcProbes))
  }
  aboutToAppear(): void { this.settings = this.initialSettings; this.updateGroups(); nativeLifecycle.detailBack = this.backHandler }
  private readonly backHandler: () => boolean = () => {
    if (this.filterOpen) { this.filterOpen = false; return true }
    if (this.about) { this.about = false; return true }
    if (this.settings) { this.changePage(); return true }
    return false
  }
  @Prop recentlyViewedId: string = ''
  @Prop selfChecks: Array<string> = []
  @Prop selfCheckError: string = ''
  @Prop notificationsEnabled: boolean = false
  @Prop pushConsent: boolean = false
  @Prop pushStatus: string = ''
  onEnablePush: () => void = () => {}
  onOpen: (sessionId: string) => void = () => {}
  onRemove: (sessionId: string) => void = () => {}
  onRename: (sessionId: string, name: string) => void = () => {}
  onNotifications: () => void = () => {}
  onDemo: () => void = () => {}
  @Prop debugEnabled: boolean = false
  onDebug: (value: boolean) => void = () => {}
  onDebugOpen: () => void = () => {}
  onClearCache: () => void = () => {}
  @State private settings: boolean = false
  @State private about: boolean = false
  private openFilter(): void {
    const index = this.groups.findIndex((pc: PCGroup) => pc.key === this.selectedPC)
    this.filterIndex = index < 0 ? 0 : index + 1
    this.filterOpen = true
  }
  private listOffset: number = 0
  private renamingId: string = ''
  @State private draftName: string = ''
  @State private renameError: string = ''
  private readonly scroller: Scroller = new Scroller()
  private readonly renameDialog: CustomDialogController = new CustomDialogController({
    builder: PairingInputDialog({ rename: true, value: $draftName, error: $renameError,
      onCancel: (): void => this.renameDialog.close(),
      onVerify: (): void => {
        const name = Array.from(this.draftName).slice(0, 40).join('').trim()
        if (name.length === 0) return
        this.renameDialog.close()
        this.onRename(this.renamingId, name)
      } }),
    customStyle: true, alignment: DialogAlignment.Center,
    closeAnimation: { duration: 0 },
  })

  aboutToDisappear(): void { this.renameDialog.close(); if (nativeLifecycle.detailBack === this.backHandler) nativeLifecycle.detailBack = null }

  @Builder
  private pcActions(pc: PCGroup): void {
    Button({ type: ButtonType.Normal }) { Image($r('app.media.pc_action_more')).width(18).height(18) }
      .width(54).height('100%').padding(0).borderRadius(0).backgroundColor('#ff8a30').accessibilityText('编辑电脑')
      .onClick(() => this.onEditPC(pc.key))
  }

  @Builder
  private sessionActions(session: SessionRecord): void {
    Row() {
      Button({ type: ButtonType.Normal }) {
        Image($r('app.media.pc_action_more')).width(18).height(18)
      }.width(54).height('100%').padding(0).borderRadius(0).backgroundColor('#ff8a30').accessibilityText('重命名').onClick(() => {
        this.renamingId = session.sessionId
        this.draftName = Array.from(titleOf(session)).slice(0, 40).join('')
        this.renameDialog.open()
      })
      Button({ type: ButtonType.Normal }) {
        Image($r('app.media.pc_action_delete')).width(18).height(18)
      }.width(54).height('100%').padding(0).borderRadius(0).backgroundColor('#ff3141').accessibilityText('删除会话')
        .onClick(() => this.remove(session))
    }
  }

  private remove(record: SessionRecord): void {
    AlertDialog.show({ title: '移除此配对？', message: '同时清除本机凭证、缓存与提醒，电脑端会话继续运行。',
      primaryButton: { value: '移除', action: () => this.onRemove(record.sessionId) },
      secondaryButton: { value: '取消', action: () => {} } })
  }
  private changePage(): void {
    if (!this.settings) {
      this.listOffset = this.scroller.currentOffset().yOffset
      this.settings = true
    } else if (this.initialSettings) {
      this.onExitSettings()
    } else {
      this.settings = false
    }
  }
  private visibleTurn(session: SessionRecord): string {
    const status = session.runtimeStatus ?? ''
    if (session.status !== 'connected' && (status === '等待处理' || status === '进行中')) return '已中断'
    return status
  }
  private turnIcon(status: string): Resource {
    if (status === '等待处理') return $r('app.media.session_need_check')
    if (status === '进行中') return $r('app.media.session_processing')
    if (status === '已完成') return $r('app.media.session_complete')
    return $r('app.media.session_interrupted')
  }

  private toggleDirectories(): void {
    const keys = this.groups.filter((pc: PCGroup) => this.selectedPC === 'all' || pc.key === this.selectedPC)
      .flatMap((pc: PCGroup) => pc.projects.map((project: ProjectGroup) => project.key))
    this.collapsed = keys.every((key: string) => this.collapsed.includes(key)) ? [] : keys
    this.updateRows()
  }

  @Builder
  private sessionRow(session: SessionRecord): void {
    Stack({ alignContent: Alignment.Start }) {
      Column() {
        Row({ space: 6 }) {
          Circle().width(7).height(7).fill(session.status === 'connected' ? '#31a577' : '#d13d43')
            .accessibilityText(session.status === 'connected' ? '已连接' : statusLabel(session))
          Text(titleOf(session)).fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Normal).maxLines(1)
            .wordBreak(WordBreak.BREAK_ALL).textOverflow({ overflow: TextOverflow.Ellipsis }).layoutWeight(1)
          if (session.unread) { Circle().width(7).height(7).fill(PRIMARY).accessibilityText('未读') }
          Text(formatActivityTime(session.lastActivityAt ?? session.createdAt ?? '')).fontSize(fontCaption(this.baseFont))
            .fontColor('#748198').maxLines(1).flexShrink(0)
        }.width('100%').alignItems(VerticalAlign.Center)
        Row({ space: 5 }) {
          if (session.runtimeStatus && session.runtimeStatus !== '空闲') {
            SessionTurnIcon({ icon: this.turnIcon(this.visibleTurn(session)),
              spinning: session.runtimeStatus === '进行中' && session.status === 'connected',
              label: this.visibleTurn(session) })
          }
          Text(session.preview ?? '暂无会话内容').fontSize(fontCaption(this.baseFont)).fontColor(SECONDARY).maxLines(1)
            .wordBreak(WordBreak.BREAK_ALL).textOverflow({ overflow: TextOverflow.Ellipsis }).layoutWeight(1)
        }.width('100%').alignItems(VerticalAlign.Center).padding({ top: 5, left: 13 })
      }.width('100%').padding({ left: 16, right: 12, top: 12, bottom: 14 }).alignItems(HorizontalAlign.Start)
      if (this.recentlyViewedId === session.sessionId) {
        Column().width(3).height(26).backgroundColor(PRIMARY).borderRadius(3).hitTestBehavior(HitTestMode.None)
      }
    }.id(`session-item-${session.sessionId}`).width('100%')
      .onClick(() => this.onOpen(session.sessionId))
      .backgroundColor(this.recentlyViewedId === session.sessionId ? $r('app.color.surface_selected') : $r('app.color.surface'))
  }
  private async openPrivacyPolicy(): Promise<void> {
    if (await openAppPrivacyPolicy()) return
    this.getUIContext().getPromptAction().showToast({ message: '暂时无法打开隐私政策，请稍后重试' })
  }
  @Builder
  private aboutSection(title: string, description: string): void {
    Column({ space: 6 }) {
      Text(title).fontSize(fontH2(this.baseFont)).fontWeight(FontWeight.Medium).width('100%')
      Text(description).fontSize(fontCaption(this.baseFont)).fontColor(SECONDARY).lineHeight(`${Math.round((clampBaseFontSize(this.baseFont) - 2) * 1.55)}vp`).width('100%')
    }.width('100%').alignItems(HorizontalAlign.Start)
  }
  build() {
    Stack({ alignContent: Alignment.Bottom }) {
    Column() {
      Row() {
        if (this.settings) {
          Button({ type: ButtonType.Normal }) { Image($r('app.media.nav_back')).width(iconSize(this.baseFont, 1.15)).height(iconSize(this.baseFont, 1.15)) }.width(36).height(36).padding(0).fontColor(SECONDARY)
            .backgroundColor($r('app.color.surface')).borderRadius(22).accessibilityText('返回').onClick(() => { if (this.about) this.about = false; else this.changePage() })
          Text(this.about ? '关于' : '设置').fontSize(fontH1(this.baseFont)).fontWeight(FontWeight.Medium).layoutWeight(1).textAlign(TextAlign.Center)
          HomeButton({ onOpen: this.onHome })
        } else {
          Button({ type: ButtonType.Normal }) { Image($r('app.media.nav_back')).width(iconSize(this.baseFont, 1.15)).height(iconSize(this.baseFont, 1.15)) }.width(36).height(36).padding(0).backgroundColor($r('app.color.surface')).borderRadius(18)
            .accessibilityText('返回').onClick(() => this.onHome())
          Text($r('app.string.app_name')).fontSize(fontH1(this.baseFont)).fontWeight(FontWeight.Medium).layoutWeight(1).textAlign(TextAlign.Center)
          HomeButton({ onOpen: this.onHome })
        }
      }.padding({ left: 16, right: 16 }).height(56).width('100%').alignItems(VerticalAlign.Center)
      if (this.about) {
        Scroll() {
          Column({ space: 20 }) {
            Column({ space: 8 }) {
              Text($r('app.string.app_name')).fontSize(fontH1(this.baseFont)).fontWeight(FontWeight.Medium).width('100%')
              Text(APP_BUILD_LABEL).fontSize(fontCaption(this.baseFont)).fontColor(SECONDARY).lineHeight(`${Math.round((clampBaseFontSize(this.baseFont) - 2) * 1.5)}vp`).width('100%')
              Text('这是一款配合电脑端 WhaleTerm 或兼容的会话服务使用的会话接力工具。离开电脑时，你可以用手机继续查看 Claude 会话进度、发送消息，或处理正在等待确认的操作。会话运行和任务执行均在电脑端完成。')
                .fontSize(fontBase(this.baseFont)).lineHeight(`${Math.round(clampBaseFontSize(this.baseFont) * 1.5)}vp`).width('100%')
            }.width('100%').alignItems(HorizontalAlign.Start)
            Column({ space: 20 }) {
              this.aboutSection('连接电脑', '在 WhaleTerm 中打开 Claude 会话并开启远程连接。手机与电脑网络互通后，可扫描配对二维码，或输入电脑 IP 地址和配对验证码连接。')
              this.aboutSection('接续会话', '在手机上查看已配对的会话、跟进回复和任务进度，也可以发送文字或附件。')
              this.aboutSection('处理待办', '在手机上处理工具权限请求，或回答会话中需要你确认的问题。开启后台推送后，可通过系统通知返回对应会话。')
              this.aboutSection('体验演示', '在应用设置中打开「体验演示（无需连接电脑）」，通过示例了解基本操作。')
            }.padding(16).width('100%').backgroundColor($r('app.color.surface')).borderRadius(16).alignItems(HorizontalAlign.Start)
            Button({ type: ButtonType.Normal }) {
              Row() {
                Text('隐私政策').fontSize(fontBase(this.baseFont)).layoutWeight(1)
                Text('›').fontSize(24).fontColor(SECONDARY)
              }.width('100%').alignItems(VerticalAlign.Center)
            }.width('100%').height(52).padding({ left: 16, right: 16 }).backgroundColor($r('app.color.surface')).borderRadius(16)
              .accessibilityText('隐私政策').onClick(() => { void this.openPrivacyPolicy() })
          }.padding({ left: 16, right: 16, top: 16, bottom: 32 }).width('100%').alignItems(HorizontalAlign.Start)
        }.layoutWeight(1).width('100%').align(Alignment.TopStart).transition(pageSlide())
      } else if (this.settings) {
        Scroll() {
          Column({ space: 12 }) {
            Row({ space: 12 }) {
              Column({ space: 4 }) {
                Text('华为账号').fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium).width('100%')
                Text('使用 AI 会话功能需要账号授权').fontSize(fontCaption(this.baseFont)).fontColor(SECONDARY).width('100%')
              }.layoutWeight(1)
              if (this.accountAuthorized) {
                Text('已授权').fontSize(fontCaption(this.baseFont)).fontColor(SECONDARY)
              } else {
                Button('未授权 · 去登录', { type: ButtonType.Normal, buttonStyle: ButtonStyleMode.TEXTUAL })
                  .constraintSize({ minHeight: 44 }).fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium).fontColor(PRIMARY)
                  .onClick(() => this.onAccountLogin())
              }
            }.width('100%').constraintSize({ minHeight: 60 }).padding(12).alignItems(VerticalAlign.Center)
              .backgroundColor($r('app.color.surface')).borderRadius(16)
            Row({ space: 8 }) {
              Image($r('app.media.demo_introduce')).width(iconSize(this.baseFont, 1.15)).height(iconSize(this.baseFont, 1.15))
              Text('体验演示（无需连接电脑）').fontSize(fontBase(this.baseFont)).layoutWeight(1)
              Text('›').fontSize(24).fontColor(SECONDARY)
            }.width('100%').constraintSize({ minHeight: 48 }).padding({ left: 12, right: 12, top: 4, bottom: 4 }).alignItems(VerticalAlign.Center).backgroundColor($r('app.color.surface')).borderRadius(16).onClick(() => this.onDemo())
            Column({ space: 6 }) {
              Text('调试').fontSize(fontCaption(this.baseFont)).fontColor(SECONDARY).width('100%')
              Column({ space: 6 }) {
                Row() {
                  Text('调试日志').fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium).layoutWeight(1)
                  FlatSwitch({ isOn: this.debugEnabled, label: '调试日志开关', onChange: (value: boolean) => this.onDebug(value) })
                }.width('100%').alignItems(VerticalAlign.Center)
                Text('开启后显示悬浮按钮。日志始终在本次运行中记录，最多保留 200 条；退出 App 后清除。').fontSize(fontCaption(this.baseFont)).fontColor(SECONDARY).width('100%')
              }.padding({ left: 12, right: 12, top: 12, bottom: 12 }).width('100%').backgroundColor($r('app.color.surface')).borderRadius(16).alignItems(HorizontalAlign.Start)
            }.width('100%')
            Column({ space: 6 }) {
              Text('本地保存说明').fontSize(fontCaption(this.baseFont)).fontColor(SECONDARY).width('100%')
              Column({ space: 6 }) {
                Text('配对与设备').fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium).width('100%')
                Text('配对信息保存在系统安全存储，重启自动恢复；移除后同步清除。').fontSize(fontCaption(this.baseFont)).fontColor(SECONDARY).width('100%')
                Divider().color($r('app.color.border'))
                Text('消息与状态').fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium).width('100%')
                Text('本地缓存最近 30 天消息与目录供重启快速预览，不保存图片原件，不支持离线发送。').fontSize(fontCaption(this.baseFont)).fontColor(SECONDARY).width('100%')
                Divider().color($r('app.color.border'))
                Row({ space: 8 }) {
                  Image($r('app.media.clear_cache')).width(iconSize(this.baseFont, 1.15)).height(iconSize(this.baseFont, 1.15))
                  Text('清除离线缓存').fontSize(fontBase(this.baseFont)).layoutWeight(1)
                  Button('清除', { type: ButtonType.Normal }).height(44).fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium).fontColor(PRIMARY).backgroundColor(Color.Transparent).onClick(() => {
                    AlertDialog.show({ title: '清除本机消息缓存？', message: '配对仍保留；未缓存的历史无法从电脑补回。', primaryButton: { value: '清除', action: () => this.onClearCache() }, secondaryButton: { value: '取消', action: () => {} } })
                  })
                }.width('100%').alignItems(VerticalAlign.Center)
              }.padding({ left: 12, right: 12, top: 12, bottom: 12 }).width('100%').backgroundColor($r('app.color.surface')).borderRadius(16).alignItems(HorizontalAlign.Start)
            }.width('100%')
            Column({ space: 4 }) {
              Row() {
                Text('在线会话提醒').fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium).layoutWeight(1)
                FlatSwitch({ isOn: this.notificationsEnabled, label: '在线会话提醒开关', onChange: (enabled: boolean) => { if (enabled !== this.notificationsEnabled) this.onNotifications() } })
              }.width('100%').alignItems(VerticalAlign.Center)
              Text('在后台提醒审批、提问与任务结果，隐藏会话正文。').fontSize(fontCaption(this.baseFont)).fontColor(SECONDARY).width('100%')
              Row() {
                Text('后台推送').fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium).layoutWeight(1)
                FlatSwitch({ isOn: this.pushConsent, label: '后台推送开关', onChange: (enabled: boolean) => { if (enabled !== this.pushConsent) this.onEnablePush() } })
              }.width('100%').alignItems(VerticalAlign.Center)
              Text(this.pushStatus).fontSize(fontCaption(this.baseFont)).fontColor(SECONDARY).width('100%')
            }.padding({ left: 12, right: 12, top: 12, bottom: 12 }).width('100%').backgroundColor($r('app.color.surface')).borderRadius(16).alignItems(HorizontalAlign.Start)

            Button({ type: ButtonType.Normal }) {
              Row() {
                Text('关于').fontSize(fontBase(this.baseFont)).layoutWeight(1)
                Text('›').fontSize(24).fontColor(SECONDARY)
              }.width('100%').alignItems(VerticalAlign.Center)
            }.width('100%').height(52).padding({ left: 12, right: 12 })
              .backgroundColor($r('app.color.surface')).borderRadius(16)
              .accessibilityText('关于').onClick(() => { this.about = true })
          }.padding({ left: 16, right: 16, top: 12, bottom: 24 }).width('100%').alignItems(HorizontalAlign.Start)
        }.layoutWeight(1).width('100%').align(Alignment.TopStart).transition(pageSlide())
      } else {
        Refresh({ refreshing: $$this.refreshing }) {
        List({ space: 8, scroller: this.scroller }) {
          ListItem() { Row({ space: 10 }) { Text('会话列表').fontSize(fontH2(this.baseFont)).fontWeight(FontWeight.Medium); Text(`${this.sessions.length} 个会话`).fontSize(fontCaption(this.baseFont)).fontColor(SECONDARY).padding({ left: 10, right: 10, top: 6, bottom: 6 }).backgroundColor($r('app.color.surface_blue')).borderRadius(16) }.width('100%').alignItems(VerticalAlign.Center).padding({ top: 6, bottom: 12 }).onClick(() => this.toggleDirectories()) }
          if (this.groups.length === 0) { ListItem() { Text('扫码连接电脑上的 Claude 会话').fontSize(fontCaption(this.baseFont)).fontColor(SECONDARY).padding(24) } }
          LazyForEach(this.listSource, (row: ProjectListRow) => {
            if (row.session === undefined) {
              ListItem() {
                if (row.kind === 'pc' && row.pc !== undefined) {
                  Row({ space: 12 }) {
                    Stack() { Image($r('app.media.pc_host')).width(36).height(36).fillColor(Color.White) }
                      .width(44).height(44).borderRadius(10)
                      .linearGradient({ angle: 145, colors: [['#4854df', 0], ['#126ded', 1]] })
                    Column({ space: 4 }) {
                      Text(row.pc.label).fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium).width('100%')
                        .maxLines(1).wordBreak(WordBreak.BREAK_ALL).textOverflow({ overflow: TextOverflow.Ellipsis })
                      Text(row.pc.sessions[0].pairToken ? 'Token：' + maskPairToken(row.pc.sessions[0].pairToken) : '需重新配对')
                        .fontSize(fontCaption(this.baseFont)).fontColor(SECONDARY).width('100%').maxLines(1)
                    }.layoutWeight(1).alignItems(HorizontalAlign.Start)
                    Column({ space: 4 }) {
                      Text(computerAddress(row.pc, this.profiles)).fontSize(fontCaption(this.baseFont)).fontColor(SECONDARY).maxLines(1)
                        .wordBreak(WordBreak.BREAK_ALL).textOverflow({ overflow: TextOverflow.Ellipsis }).constraintSize({ maxWidth: 120 })
                      Row({ space: 4 }) {
                        Circle().width(5).height(5).fill(row.pcStatus === 'connecting' ? '#c88a27' : row.pcStatus === 'connected' ? $r('app.color.badge_success_text') : SECONDARY)
                        Text(row.pcStatus === 'connecting' ? '连接中' : row.pcStatus === 'connected' ? '已连接' : '未连接').fontSize(fontCaption(this.baseFont)).fontWeight(FontWeight.Medium)
                          .fontColor(row.pcStatus === 'connecting' ? $r('app.color.warning') : row.pcStatus === 'connected' ? $r('app.color.badge_success_text') : SECONDARY)
                      }.padding({ left: 8, right: 8, top: 3, bottom: 3 }).alignItems(VerticalAlign.Center)
                        .backgroundColor(row.pcStatus === 'connecting' ? $r('app.color.surface_warning') : row.pcStatus === 'connected' ? $r('app.color.badge_success_surface') : $r('app.color.surface_subtle'))
                        .borderRadius(12)
                    }.alignItems(HorizontalAlign.End)
                  }.padding({ left: 16, right: 16, top: 8, bottom: 8 }).width('100%').backgroundColor($r('app.color.surface')).borderRadius(16)
                } else if (row.kind === 'project' && row.pc !== undefined && row.project !== undefined) {
                  Column() {
                    Row({ space: 8 }) {
                      Column({ space: 4 }) {
                        Row({ space: 6 }) { Image(this.collapsed.indexOf((row.project as ProjectGroup).key) >= 0 ? $r('app.media.directory_collapse') : $r('app.media.directory_expand')).width(iconSize(this.baseFont, 1.0)).height(iconSize(this.baseFont, 1.0)); Text((row.project as ProjectGroup).title).fontSize(fontH2(this.baseFont)).fontWeight(FontWeight.Medium).layoutWeight(1).maxLines(1).wordBreak(WordBreak.BREAK_ALL).textOverflow({ overflow: TextOverflow.Ellipsis }) }.width('100%').alignItems(VerticalAlign.Center)
                        FittedPath({ path: row.project.cwd.length > 0 ? row.project.cwd : '工作目录未知' })
                      }.layoutWeight(1).alignItems(HorizontalAlign.Start).onClick(() => {
                        const project = row.project as ProjectGroup
                        this.collapsed = this.collapsed.indexOf(project.key) >= 0 ? this.collapsed.filter((key: string) => key !== project.key) : this.collapsed.concat([project.key])
                        this.updateRows()
                      })
                      if ((row.project as ProjectGroup).cwd.length > 0 &&
                        (row.project as ProjectGroup).sessions.some((record: SessionRecord) => record.pcId === (row.pc as PCGroup).key)) {
                        Button('＋', { type: ButtonType.Normal }).width(44).height(44).padding(0).fontSize(25)
                          .fontColor(PRIMARY).borderRadius(12).clip(true).stateEffect(false)
                          .stateStyles({ normal: { .backgroundColor('#00000000') }, pressed: { .backgroundColor('#e6effe') } })
                          .accessibilityText('在此目录新建会话')
                          .enabled(!this.projectCreating)
                          .onClick(() => this.onCreateDirectory(row.pc as PCGroup, row.project as ProjectGroup))
                      }
                    }.width('100%').padding({ top: 4 })
                  }.width('100%')
                }
              }.swipeAction(row.kind === 'pc' && row.pc !== undefined ? { end: this.pcActions(row.pc) } : {})
                .borderRadius(16).clip(true)
            } else {
              ListItem() { this.sessionRow(row.session) }
                .swipeAction({ end: this.sessionActions(row.session) })
                .border({ width: 1, color: $r('app.color.border') }).borderRadius(16).clip(true)
            }
          }, (row: ProjectListRow) => row.session === undefined ? (row.kind === 'pc' ? JSON.stringify([row.key, row.pcStatus, row.pc?.label, row.pc ? computerAddress(row.pc, this.profiles) : '']) : row.key) :
            JSON.stringify([row.key, row.session.status, row.session.runtimeStatus]))
        }.layoutWeight(1).width('100%').padding({ left: 16, right: 16 }).cachedCount(3).transition(pageSlide(true))
          .onAppear(() => { this.listOffset = this.autoRefresh ? 0 : this.scrollOffset; this.scroller.scrollTo({ xOffset: 0, yOffset: this.listOffset }); if (this.autoRefresh && !this.refreshStarted) { this.refreshStarted = true; void this.refreshList() } })
          .onScroll(() => this.onScrollOffset(this.scroller.currentOffset().yOffset))
        }.layoutWeight(1).width('100%').onRefreshing(() => {
          this.refreshing = false
          void this.refreshList()
        })
      }
    }.width('100%').height('100%').backgroundColor(PAGE_BACKGROUND)
    if (this.filterOpen) {
      Column().width('100%').height('100%').backgroundColor($r('app.color.drawer_mask')).onClick(() => { this.filterOpen = false })
      DragDrawer({ available: this.filterHeight, onClose: () => { this.filterOpen = false } }) {
        Column({ space: 8 }) {
          Row() {
            Button('取消', { type: ButtonType.Normal }).height(44).fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium).fontColor(SECONDARY).backgroundColor(Color.Transparent).onClick(() => { this.filterOpen = false })
            Text('选择电脑').fontSize(fontH1(this.baseFont)).fontWeight(FontWeight.Medium).layoutWeight(1).textAlign(TextAlign.Center)
            Button('确定', { type: ButtonType.Normal }).height(44).fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium).fontColor(PRIMARY).backgroundColor(Color.Transparent).onClick(() => {
              const pc = this.groups[this.filterIndex - 1]
              this.onSelectPC(this.filterIndex === 0 || pc === undefined ? 'all' : pc.key)
              this.filterOpen = false
            })
          }.width('100%')
          TextPicker({ range: ['全部电脑'].concat(this.groups.map((pc: PCGroup) => pc.label)), selected: this.filterIndex })
            .width('100%').height(200).onChange((_value: string | string[], index: number | number[]) => {
              this.filterIndex = typeof index === 'number' ? index : index[0]
            })
        }.padding({ left: 16, right: 16, bottom: 12 }).width('100%').backgroundColor($r('app.color.drawer')).borderRadius({ topLeft: 24, topRight: 24 })
      }
    }
    }.width('100%').height('100%').onAreaChange((_old: Area, area: Area) => { this.filterHeight = Number(area.height) }).parallelGesture(PanGesture({ direction: PanDirection.Right, distance: 12 })
      .onActionStart((event: GestureEvent) => {
        this.beganAtEdge = event.fingerList.length > 0 && event.fingerList[0].localX - event.offsetX <= 24
      }).onActionEnd((event: GestureEvent) => {
        if (this.beganAtEdge && event.offsetX >= 65 && !this.backHandler()) this.onHome()
        this.beganAtEdge = false
      }))
  }
}
