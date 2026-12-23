import { DragDrawer } from '../components/DragDrawer'
import { FittedPath } from '../components/FittedPath'
import { networkReason } from '../protocol/networkTimeout'
import { promptAction } from '@kit.ArkUI'
import { HomeButton } from '../components/HomeButton'
import { PAGE_BACKGROUND, PRIMARY, SECONDARY } from '../ui/styles'
import { ActionMenu, type ActionMenuItem } from '../components/ActionMenu'
import { curves } from '@kit.ArkUI'
import { pageFade } from '../ui/transitions'
import { nativeLifecycle } from '../native/lifecycle'
import { messageSelection } from '../ui/messageSelection'
import { type ComposerDraft, emptyDraft } from '../session/attachments'
import type {
  Question, ToolDetail, QueuedRequest,
  ProgressPhase,
  PermissionMode,
  QuestionAnswer,
} from '../protocol/types'
import type { HarmonySessionState } from '../session/model'
import { ConnectionStage, hasRunningSubagents, sessionCancelTarget } from '../session/model'
import { MessageComposer } from '../components/MessageComposer'
import { MessageList, ActivityOverlay } from '../components/MessageList'
import { FeedbackFrame } from '../ui/feedbackFrame'
import { PendingSummary } from '../components/PendingSummary'
import { QueuedSummary } from '../components/QueuedSummary'
import { type ActivityFeedGroup } from '../ui/feedDataSource'
import { StatusBar } from '../components/StatusBar'
import { projectSubagentBlocks } from '../session/stepIndex'
import { formatTurnElapsed } from '../ui/activityTime'
import { emptyModelServices, type ModelServiceInfo, type ModelServiceList } from '../session/modelServices'
import { BASE_FONT_SIZE_KEY, DEFAULT_BASE_FONT_SIZE, fontBase, fontCaption, fontH1, fontH2, iconSize } from '../ui/typography'

function progressLabel(phase: ProgressPhase): string {
  switch (phase) {
    case 'waiting': return '等待响应'
    case 'working': return '处理中'
    case 'thinking': return '思考中'
    case 'writing': return '生成回复'
    case 'tool': return '调用工具'
    case 'subtask': return '执行子任务'
    case 'compacting': return '压缩上下文'
    case 'requesting': return '请求模型'
    case 'retrying': return '重试请求'
    case 'waiting_followup': return '等待后续响应'
    case 'tool_result': return '处理工具结果'
    case 'subtask_result': return '处理子任务结果'
  }
}

function hasAnswer(questionAnswers: Array<QuestionAnswer>, question: Question): boolean {
  for (let index = 0; index < questionAnswers.length; index += 1) {
    const answer = questionAnswers[index]
    if (answer.questionId !== question.questionId) {
      continue
    }
    if (question.inputType === 'text') {
      return answer.values.length > 0 && answer.values[0].trim().length > 0
    }
    return answer.values.length > 0
  }
  return false
}

@Component
export struct SessionPage {
  @StorageProp(BASE_FONT_SIZE_KEY) baseFont: number = DEFAULT_BASE_FONT_SIZE
  @Prop syncFailed: boolean = false
  @Prop readOnlyDetail: boolean = false
  @Prop pcTurns: boolean = false
  @Prop textOnly: boolean = false
  @State private previewImage: string = ''
  @State private now: number = Date.now()
  private clock: number = -1
  @Prop pcOS: string = ''
  @Prop pcName: string = ''
  @Prop pcAddress: string = ''
  @Prop workingDirectory: string = ''
  @Prop title: string | Resource = $r('app.string.app_name')
  @Prop @Watch('stateChanged') state: HarmonySessionState
  @Prop draft: ComposerDraft = emptyDraft()
  @Prop speechActive: boolean = false
  @Prop speechFinishing: boolean = false
  @Prop debugEnabled: boolean = false
  onDebugOpen: () => void = () => {}
  onDebugActionsTop: (top: number) => void = () => {}
  @Prop selecting: boolean = false
  onFirst: () => Promise<void> = () => Promise.resolve()
  @Prop loadingEarlier: boolean = false
  @Prop earlierAvailable: boolean = false
  onEarlier: () => void = () => {}
  @Prop modelServicesAvailable: boolean = false
  @Prop @Watch('modelRevisionChanged') modelRevision: number = 0
  onLoadModelServices: () => Promise<ModelServiceList> = () => Promise.resolve(emptyModelServices())
  onSelectModelService: (serviceId: string) => Promise<ModelServiceList> = (_serviceId: string) => Promise.resolve(emptyModelServices())
  onRefreshHistory: () => void = () => {}
  onDraft: (text: string) => void = () => {}
  onSelect: (kind: string) => void = () => {}
  onRemoveAttachment: (index: number) => void = () => {}
  onClearAttachments: () => void = () => {}
  onSpeech: () => void = () => {}
  onStopSpeech: () => void = () => {}
  onCancelSpeech: () => void = () => {}
  @State private selectedActivity: ActivityFeedGroup | null = null
  @State private selectedStep: number = -1
  @State private sheet: string = ''
  @State private modelsOpen: boolean = false
  @State private modelServices: ModelServiceList = emptyModelServices()
  @State private modelsLoading: boolean = false
  @State private modelsSaving: boolean = false
  @State private modelsError: string = ''
  @State private pageHeight: number = 720
  private beganAtEdge: boolean = false
  private menuController: CustomDialogController = new CustomDialogController({
    builder: ActionMenu({ title: '会话操作', items: this.menuItems(), onClose: (): void => { this.menuController.close() } }),
    customStyle: true, alignment: DialogAlignment.Bottom, autoCancel: true,
    openAnimation: { curve: curves.springMotion(0.25, 1) },
    closeAnimation: { curve: curves.springMotion(0.25, 1) },
  })
  private trackedAction: string = ''
  private readonly scroller: Scroller = new Scroller()
  @State private atBottom: boolean = true
  @Prop questionAnswers: Array<QuestionAnswer> = []
  @Prop capabilities: Array<string> = []
  @Prop managementBusy: boolean = false
  @Prop managementFeedback: string = ''
  onHome: () => void = () => {}
  onBack: () => void = () => {}
  onReconnect: () => void = () => {}
  onDisconnect: () => void = () => {}
  onSend: () => void = () => {}
  loadToolDetail: (requestId: string, toolUseId: string) => Promise<ToolDetail> = (_requestId: string, _toolUseId: string) => Promise.reject(new Error('请先连接电脑'))
  onPermissionMode: (mode: PermissionMode) => void = () => {}
  onAllowOnce: () => void = () => {}
  onAllowSession: () => void = () => {}
  onDeny: () => void = () => {}
  onCancelQuestion: () => void = () => {}
  onQuestionAnswerChange: (questionId: string, values: Array<string>) => void = () => {}
  onSubmitAnswers: () => void = () => {}
  onCancelTurn: (requestId: string) => void = () => {}
  onCancelQueued: (requestId: string) => void = () => {}
  onSteerQueued: (requestId: string) => boolean = () => false
  onCreateSession: () => void = () => {}
  onStopSession: () => void = () => {}

  private menuItems(): Array<ActionMenuItem> {
    const items: Array<ActionMenuItem> = [
      { title: '重新连接', action: () => this.onReconnect() },
      { title: '断开连接', action: () => this.onDisconnect() },
    ]
    if (this.capabilities.indexOf('stop_session') >= 0) {
      items.push({ title: '终止 Claude 会话', danger: true, enabled: this.commandReady(), action: () => {
        if (this.commandReady()) this.onStopSession()
      } })
    }
    return items
  }

  private send(): void {
    this.onSend()
    if (this.pcTurns) {
      this.getUIContext().postFrameCallback(new FeedbackFrame(() => {
        if (nativeLifecycle.detailBack === this.backHandler) this.scroller.scrollEdge(Edge.Bottom)
      }))
    }
  }

  private settingsNotice(): string {
    if (!this.pcTurns) return this.state.connection === ConnectionStage.READY ? '' :
      this.managementFeedback || this.state.lastError?.message || this.state.sessionError?.message || '连接已断开，请重新连接电脑'
    const stage = this.state.connection
    if (stage === ConnectionStage.PAIRING_INVALID) return '电脑授权已失效，请重新配对'
    if (stage === ConnectionStage.PROTOCOL_ERROR) return '会话状态异常，请重新连接'
    if (this.readOnlyDetail || this.syncFailed) return this.managementFeedback
    if (stage === ConnectionStage.DISCONNECTED || stage === ConnectionStage.CONNECTING || stage === ConnectionStage.AUTHENTICATING) {
      return this.state.messages.length ? '离线 · 当前显示已缓存的消息' : '连接电脑后可查看会话详情'
    }
    if (stage === ConnectionStage.READY && this.state.sessionStatus === 'stopped') return '会话已停止，无法继续发送消息'
    if (stage === ConnectionStage.READY && this.state.sessionStatus === 'failed') return '会话已失败，无法继续发送消息'
    return this.managementFeedback
  }

  private showReconnect(): boolean {
    if (this.readOnlyDetail) return false
    if (this.pcTurns && (this.state.connection === ConnectionStage.PAIRING_INVALID ||
      (this.state.connection === ConnectionStage.READY && (this.state.sessionStatus === 'failed' || this.state.sessionStatus === 'stopped')))) return true
    return this.state.connection === ConnectionStage.DISCONNECTED ||
      this.state.connection === ConnectionStage.PROTOCOL_ERROR ||
      (this.state.connection === ConnectionStage.PAIRING_INVALID && this.state.pairing !== null &&
        this.state.pairing.pairToken.length > 0 && Date.parse(this.state.pairing.expiresAt) > Date.now())
  }

  private cancelTarget(): string {
    return sessionCancelTarget(this.state)
  }

  private pendingLabel(): string {
    const progress = this.state.progress
    if (!progress) return '等待审批或回答'
    const tokens = progress.tokensKnown || progress.outputTokens > 0 ? ' · ↓ ' + (progress.tokensEstimated ? '约 ' : '') + progress.outputTokens + ' tokens' : ''
    return '等待审批或回答（' + formatTurnElapsed(this.now, progress.startedAt) + tokens + '）'
  }

  private commandReady(): boolean {
    return this.state.connection === ConnectionStage.READY &&
      this.state.pendingCommand === null && !this.managementBusy
  }

  private cancelRequested(): boolean {
    return this.state.pendingCommand !== null && this.state.pendingCommand.kind === 'cancel_turn'
  }

  private answersReady(): boolean {
    const action = this.state.pendingAction
    if (action === null || action.kind !== 'ask_user_question') {
      return false
    }
    for (let index = 0; index < action.questions.length; index += 1) {
      if (!hasAnswer(this.questionAnswers, action.questions[index])) {
        return false
      }
    }
    return true
  }

  private hasCancelTarget(): boolean {
    return this.cancelTarget().length > 0
  }

  aboutToAppear(): void {
    this.stateChanged()
    if (this.modelServicesAvailable) void this.loadModels()
    nativeLifecycle.detailBack = this.backHandler
  }
  private readonly backHandler: () => boolean = () => {
      if (this.previewImage.length > 0) { this.previewImage = ''; return true }
      if (this.modelsOpen) { this.modelsOpen = false; return true }
      if (this.sheet.length === 0 && nativeLifecycle.messageBack?.()) return true
      if (this.sheet.length === 0) return false
      this.closeSheet(); return true
  }
  aboutToDisappear(): void {
    this.menuController.close()
    if (this.clock >= 0) clearInterval(this.clock)
    this.clock = -1
    if (nativeLifecycle.detailBack === this.backHandler) nativeLifecycle.detailBack = null
  }
  private stateChanged(): void {
    if (this.state.progress !== undefined && this.state.connection === ConnectionStage.READY && this.clock < 0) {
      this.now = Date.now()
      this.clock = setInterval(() => { this.now = Date.now() }, 1000)
    } else if ((this.state.progress === undefined || this.state.connection !== ConnectionStage.READY) && this.clock >= 0) {
      clearInterval(this.clock)
      this.clock = -1
    }
    const id = this.state.connection === ConnectionStage.READY ? this.state.pendingAction?.actionId ?? '' : ''
    if (id.length > 0 && id !== this.trackedAction) this.sheet = 'action'
    if (id.length === 0 && this.sheet === 'action') this.sheet = ''
    if (this.sheet === 'queue' && this.state.queuedRequests.length === 0) this.sheet = ''
    this.trackedAction = id
  }
  private closeSheet(): void {
    this.sheet = ''
  }
  private openModels(): void {
    if (!this.modelServicesAvailable) return
    this.modelsOpen = true
    void this.loadModels()
  }
  private async loadModels(): Promise<void> {
    if (!this.modelServicesAvailable) return
    this.modelsLoading = true
    this.modelsError = ''
    try { this.modelServices = await this.onLoadModelServices() }
    catch (cause) {
      this.modelsError = '读取模型服务失败'
      if (this.modelsOpen) promptAction.showToast({ message: this.modelsError + '：' + networkReason((cause as Error).message) })
    }
    finally { this.modelsLoading = false }
  }
  private modelRevisionChanged(): void {
    if (this.modelsOpen) void this.loadModels()
  }
  private async chooseModel(serviceId: string): Promise<void> {
    if (this.modelsSaving) return
    this.modelsSaving = true
    this.modelsError = ''
    try {
      this.modelServices = await this.onSelectModelService(serviceId)
      this.modelsOpen = false
    } catch (cause) {
      this.modelsError = '切换失败，请刷新后重试'
      promptAction.showToast({ message: this.modelsError + '：' + networkReason((cause as Error).message) })
    }
    finally { this.modelsSaving = false }
  }
  private cancelAction(): void {
    if (this.sheet === 'action' && this.state.pendingAction !== null) {
      if (this.commandReady()) {
        if (this.state.pendingAction.kind === 'ask_user_question') this.onCancelQuestion()
        else this.onCancelTurn(this.state.pendingAction.requestId)
      }
      return
    }
    this.sheet = ''
  }
  @Builder
  private mode(mode: PermissionMode, label: string) {
    Row() {
      Text(label).fontSize(fontBase(this.baseFont)).fontColor(this.state.permissionMode === mode ? $r('app.color.selection_text') : $r('app.color.text')).layoutWeight(1)
      if (this.state.permissionMode === mode) { Text('✓').fontSize(fontBase(this.baseFont)).fontColor(PRIMARY) }
    }.width('100%').height(46).padding({ left: 12, right: 12 }).borderRadius(10).alignItems(VerticalAlign.Center)
      .backgroundColor(this.state.permissionMode === mode ? $r('app.color.selection_bg') : Color.Transparent)
      .borderWidth(1).borderColor(this.state.permissionMode === mode ? $r('app.color.selection_border') : Color.Transparent)
      .enabled(this.commandReady() && this.state.canSend && this.state.pendingAction === null && (this.state.sessionStatus === 'ready' || this.state.sessionStatus === 'starting'))
      .onClick(() => { this.onPermissionMode(mode); this.closeSheet() })
  }
  @Builder
  private closeButton() {
    Button({ type: ButtonType.Normal }) {
      Image($r('app.media.drawer_close')).width(20).height(20)
    }.width(36).height(36).padding(0).borderRadius(18).backgroundColor($r('app.color.surface')).accessibilityText('关闭')
      .onClick(() => { if (this.modelsOpen) this.modelsOpen = false; else this.closeSheet() })
  }
  @Builder
  private settingsDrawer() {
    Scroll() {
      Column({ space: 10 }) {
        Row() {
          Text('会话设置').fontSize(fontH1(this.baseFont)).fontWeight(FontWeight.Medium).layoutWeight(1)
          this.closeButton()
        }.width('100%')
        Column({ space: 5 }) {
          Row({ space: 6 }) {
            Image(this.pcOS === 'darwin' ? $r('app.media.host_mac') : this.pcOS === 'windows' ? $r('app.media.host_windows') : $r('app.media.pc_host_tight')).width(20).height(20)
            Text(this.pcName).fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis }).flexShrink(1)
            if (this.pcAddress) { Text('· ' + this.pcAddress).fontSize(fontCaption(this.baseFont)).fontColor(SECONDARY).maxLines(1) }
          }.width('100%')
          if (this.workingDirectory) { Text(this.workingDirectory).fontSize(fontCaption(this.baseFont)).fontColor(SECONDARY) }
        }.alignItems(HorizontalAlign.Start).width('100%').padding(14).backgroundColor($r('app.color.surface')).borderRadius(14)
        StatusBar({ state: this.state, readOnlyDetail: this.readOnlyDetail, pcTurns: this.pcTurns })
        if (!this.pcTurns && !this.textOnly) {
          Button('会话操作').width('100%').fontSize(fontH2(this.baseFont)).fontWeight(FontWeight.Medium).backgroundColor($r('app.color.surface')).fontColor($r('app.color.text'))
            .onClick(() => { this.closeSheet(); this.menuController.open() })
        }
        if (this.settingsNotice()) {
          Text(this.settingsNotice()).fontSize(fontCaption(this.baseFont)).width('100%')
          if (this.showReconnect()) {
            Button('重新连接').width('100%').fontSize(fontH2(this.baseFont)).fontWeight(FontWeight.Medium).fontColor($r('app.color.text')).backgroundColor($r('app.color.surface'))
              .onClick(() => { this.closeSheet(); this.onReconnect() })
          }
        } else if (this.state.sessionStatus === 'failed' || this.state.sessionStatus === 'stopped') {
          Text(this.state.sessionError?.message || '当前会话不可用').fontSize(fontCaption(this.baseFont)).width('100%')
        } else if (!this.textOnly && this.state.connection === ConnectionStage.READY) {
          Column({ space: 4 }) {
            Text('权限模式').fontSize(fontH2(this.baseFont)).fontWeight(600).padding({ left: 4, bottom: 8 }).width('100%')
            this.mode('default', '默认')
            this.mode('acceptEdits', '自动接受编辑')
            this.mode('plan', '计划')
            this.mode('bypassPermissions', '绕过权限')
          }.width('100%').padding(12).backgroundColor($r('app.color.surface')).borderRadius(14)
        }
      }.width('100%').padding({ left: 16, right: 16, bottom: 12 })
    }.width('100%').constraintSize({ maxHeight: this.pageHeight * 0.92 - 20 }).backgroundColor($r('app.color.drawer'))
      .borderRadius({ topLeft: 26, topRight: 26 }).clip(true)
  }
  @Builder
  private drawer() {
    Column() {
      if (this.sheet === 'queue') {
        Text('排队队列（' + this.state.queuedRequests.length + '）').fontSize(fontH1(this.baseFont)).fontWeight(FontWeight.Medium).padding(12)
      }
      Scroll() {
        Column() {
          if (this.sheet === 'action' && this.state.pendingAction !== null) {
            PendingSummary({ pendingAction: this.state.pendingAction, questionAnswers: this.questionAnswers,
              actionEnabled: this.state.canResolveAction, cancelAllowed: this.commandReady(), answersReady: this.answersReady(),
              onAllowOnce: this.onAllowOnce, onAllowSession: this.onAllowSession, onDeny: this.onDeny,
              onQuestionAnswerChange: this.onQuestionAnswerChange, onSubmitAnswers: this.onSubmitAnswers,
              onCancelTurn: this.onCancelTurn, showSubmit: false })
          } else {
            QueuedSummary({ queuedRequests: this.state.queuedRequests, cancelAllowed: this.commandReady(),
              steerAllowed: this.state.canSteerQueue === true && this.hasCancelTarget() && this.state.pendingAction === null,
              onCancelQueued: this.onCancelQueued, onSteerQueued: (requestId: string) => {
                if (this.onSteerQueued(requestId)) this.sheet = ''
              } })
          }
        }.padding(16).width('100%')
      }.constraintSize({ maxHeight: Math.max(80, this.pageHeight * 0.92 - 20 -
        (this.sheet === 'action' && this.state.pendingAction?.kind === 'ask_user_question' ? 136 : 68)) }).width('100%').align(Alignment.TopStart)
      if (this.sheet === 'action' && this.state.pendingAction?.kind === 'ask_user_question') {
        Row({ space: 8 }) {
          Button('收起', { type: ButtonType.Normal }).height(48).layoutWeight(1).fontSize(fontH2(this.baseFont)).fontWeight(FontWeight.Medium)
            .fontColor($r('app.color.text')).backgroundColor($r('app.color.surface')).borderRadius(14).onClick(() => this.closeSheet())
          Button('取消提问', { type: ButtonType.Normal }).height(48).layoutWeight(1)
            .fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium).fontColor($r('app.color.text')).backgroundColor($r('app.color.surface'))
            .border({ width: 1, color: $r('app.color.border'), radius: 16 }).enabled(this.commandReady()).onClick(() => this.cancelAction())
          Button('提交', { type: ButtonType.Normal }).height(48).layoutWeight(1).fontSize(fontH2(this.baseFont)).fontWeight(FontWeight.Medium).fontColor($r('app.color.on_primary')).backgroundColor($r('app.color.primary_fill')).borderRadius(16)
            .enabled(this.state.canResolveAction && this.answersReady()).onClick(() => this.onSubmitAnswers())
        }.width('100%').padding({ left: 16, right: 16, top: 8, bottom: 12 })
      } else if (this.sheet === 'action' && this.state.pendingAction !== null) {
        Row() {
          Button('收起', { type: ButtonType.Normal }).height(46).width('100%')
            .fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium).fontColor($r('app.color.text')).backgroundColor($r('app.color.surface'))
            .border({ width: 1, color: $r('app.color.border'), radius: 16 })
            .onClick(() => this.closeSheet())
        }.width('100%').padding({ left: 16, right: 16, top: 8, bottom: 12 })
      }
    }.width('100%').backgroundColor($r('app.color.drawer')).borderRadius({ topLeft: 26, topRight: 26 }).transition(pageFade())
  }
  @Builder
  private modelsDrawer() {
    Column() {
      Row({ space: 8 }) {
        Text('模型服务').fontSize(fontH1(this.baseFont)).fontWeight(FontWeight.Medium).layoutWeight(1)
        Button(this.modelsLoading ? '刷新中' : '刷新', { type: ButtonType.Normal }).height(40).fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium)
          .fontColor(PRIMARY).backgroundColor(Color.Transparent).borderRadius(8).hoverEffect(HoverEffect.Highlight).clip(true)
          .accessibilityText('刷新模型服务').enabled(!this.modelsLoading && !this.modelsSaving)
          .onClick(() => { void this.loadModels() })
        this.closeButton()
      }.width('100%').padding({ left: 16, right: 16, top: 4, bottom: 8 }).alignItems(VerticalAlign.Center)
      if (this.modelsError.length > 0) {
        Text(this.modelsError).fontSize(fontCaption(this.baseFont)).fontColor($r('app.color.danger')).width('100%').padding({ left: 16, right: 16, bottom: 8 })
      }
      if (this.modelsLoading && this.modelServices.services.length === 0) {
        Row({ space: 8 }) { LoadingProgress().width(20).height(20); Text('正在读取…').fontSize(fontCaption(this.baseFont)).fontColor(SECONDARY) }
          .width('100%').padding(16).alignItems(VerticalAlign.Center)
      } else if (this.modelServices.services.length === 0) {
        Text('电脑上暂无可用服务').fontSize(fontCaption(this.baseFont)).fontColor(SECONDARY).width('100%').padding(16)
      } else {
        Scroll() {
          Column({ space: 2 }) {
            ForEach(this.modelServices.services, (item: ModelServiceInfo) => {
              Button({ type: ButtonType.Normal }) {
                Row({ space: 10 }) {
                  Column({ space: 2 }) {
                    Text(item.name).fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium).width('100%')
                      .fontColor(item.id === this.modelServices.selectedId ? $r('app.color.selection_text') : $r('app.color.text'))
                      .maxLines(1).wordBreak(WordBreak.BREAK_ALL).textOverflow({ overflow: TextOverflow.Ellipsis })
                    if (item.model.length > 0) {
                      Text(item.model).fontSize(fontCaption(this.baseFont)).fontColor(SECONDARY).width('100%')
                        .maxLines(1).wordBreak(WordBreak.BREAK_ALL).textOverflow({ overflow: TextOverflow.Ellipsis })
                    }
                  }.layoutWeight(1).alignItems(HorizontalAlign.Start)
                  if (item.id === this.modelServices.selectedId) {
                    Text('✓').fontSize(fontBase(this.baseFont)).fontColor(PRIMARY).accessibilityText('当前使用')
                  }
                }.width('100%').alignItems(VerticalAlign.Center)
              }.width('100%').padding({ left: 12, right: 12, top: 10, bottom: 10 })
                .backgroundColor(item.id === this.modelServices.selectedId ? $r('app.color.selection_bg') : Color.Transparent)
                .borderWidth(1).borderColor(item.id === this.modelServices.selectedId ? $r('app.color.selection_border') : Color.Transparent)
                .borderRadius(12).enabled(!this.modelsSaving)
                .onClick(() => { void this.chooseModel(item.id) })
            }, (item: ModelServiceInfo) => item.id)
            if (this.modelsSaving) {
              Text('正在切换…').fontSize(fontCaption(this.baseFont)).fontColor(SECONDARY).width('100%').padding({ left: 12, top: 6 })
            }
          }.width('100%').padding({ left: 8, right: 8, bottom: 12 })
        }.width('100%').constraintSize({ maxHeight: this.pageHeight * 0.92 - 128 }).align(Alignment.TopStart)
      }
    }.width('100%').backgroundColor($r('app.color.drawer')).borderRadius({ topLeft: 26, topRight: 26 }).transition(pageFade())
  }
  private connectionDotColor(): string {
    if (this.state.connection === ConnectionStage.READY) return '#34b46d'
    if (this.state.connection === ConnectionStage.CONNECTING ||
      this.state.connection === ConnectionStage.AUTHENTICATING ||
      this.state.connection === ConnectionStage.SUBSCRIBING) return '#e39b21'
    return '#de0d0d'
  }
  build() {
    Stack({ alignContent: Alignment.Bottom }) {
      Column() {
        Row({ space: 8 }) {
          Button({ type: ButtonType.Normal }) { Image($r('app.media.nav_back')).width(iconSize(this.baseFont, 1.15)).height(iconSize(this.baseFont, 1.15)) }.width(36).height(36).padding(0).backgroundColor($r('app.color.surface')).borderRadius(18).hoverEffect(HoverEffect.Highlight).clip(true).accessibilityText('返回会话列表').onClick(() => this.onBack())
          Column({ space: 3 }) {
            Text(this.title).onClick(() => this.onRefreshHistory()).fontSize(fontH1(this.baseFont)).fontWeight(FontWeight.Medium).maxLines(1).wordBreak(WordBreak.BREAK_ALL).textOverflow({ overflow: TextOverflow.Ellipsis }).width('100%')
            Row({ space: 5 }) {
              Stack({ alignContent: Alignment.TopEnd }) {
                Image($r('app.media.session_status')).width(18).height(16).objectFit(ImageFit.Contain)
                Circle({ width: 5, height: 5 }).fill(this.connectionDotColor()).margin({ top: 1, right: 1 })
              }.width(18).height(16)
              FittedPath({ path: this.workingDirectory || this.pcName || '当前电脑', compact: true }).layoutWeight(1)
            }.width('100%').height(24).alignItems(VerticalAlign.Center).onClick(() => { this.sheet = 'settings' })
          }.layoutWeight(1).alignItems(HorizontalAlign.Start)
          if (this.showReconnect()) {
            Text('重连').height(44).padding(4).fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium).fontColor($r('app.color.text')).onClick(() => this.onReconnect())
          }
        }.padding({ left: 16, right: 16, top: 8, bottom: 6 }).width('100%').alignItems(VerticalAlign.Center).backgroundColor(PAGE_BACKGROUND)
          .onTouch((event: TouchEvent) => { if (event.type === TouchType.Down) this.getUIContext().getFocusController().clearFocus() })
        if (this.managementFeedback && this.state.connection === ConnectionStage.READY) { Text(this.managementFeedback).fontSize(fontCaption(this.baseFont)).padding(6) }
        MessageList({ pcTurns: this.pcTurns, loadingEarlier: this.loadingEarlier, earlierAvailable: this.earlierAvailable, onFirst: this.onFirst, onEarlier: this.onEarlier, selectedActivity: $selectedActivity, selectedStep: $selectedStep, messages: projectSubagentBlocks(this.state.messages, this.state.subagentTasks ?? []), connected: this.state.connection === ConnectionStage.READY, scroller: this.scroller, debugEnabled: this.debugEnabled, onDebugOpen: this.onDebugOpen,
          onAtBottom: (value: boolean) => { this.atBottom = value }, onPreviewImage: (value: string) => { this.previewImage = value } })
          .layoutWeight(1).width('100%')
          .onTouch((event: TouchEvent) => { if (event.type === TouchType.Down) this.getUIContext().getFocusController().clearFocus() })
        Column({ space: 4 }) {
          if (this.state.connection === ConnectionStage.READY && hasRunningSubagents(this.state) && !this.hasCancelTarget()) {
            Row({ space: 8 }) { LoadingProgress().width(18).height(18); Text('正在执行子任务').fontSize(fontCaption(this.baseFont)).fontColor(SECONDARY) }.width('100%').alignItems(VerticalAlign.Center)
          }
          if (this.state.connection === ConnectionStage.READY && this.state.pendingAction !== null && this.sheet !== 'action') {
            Button({ type: ButtonType.Normal }) {
              Row({ space: 8 }) {
                Text('···').fontSize(18).fontColor($r('app.color.selection_text'))
                Text(this.pendingLabel()).fontSize(fontBase(this.baseFont)).fontColor($r('app.color.selection_text')).layoutWeight(1).maxLines(1).wordBreak(WordBreak.BREAK_ALL).textOverflow({ overflow: TextOverflow.Ellipsis })
                Text('›').fontSize(18).fontColor($r('app.color.selection_text'))
              }.width('100%').alignItems(VerticalAlign.Center)
            }.width('100%').height(40).padding({ left: 12, right: 12 })
              .fontColor($r('app.color.selection_text')).backgroundColor($r('app.color.selection_bg'))
              .border({ width: 1, color: $r('app.color.selection_border'), radius: 12 })
              .borderRadius(12).onClick(() => { this.sheet = 'action' })
          } else if (this.state.progress !== undefined && this.state.connection === ConnectionStage.READY) {
            Row({ space: 6 }) {
              LoadingProgress().width(14).height(14).color(PRIMARY)
              Text(`${progressLabel(this.state.progress.phase)}${this.state.progress.toolName ? ' · ' + this.state.progress.toolName : ''}（${formatTurnElapsed(this.now, this.state.progress.startedAt)}${this.state.progress.tokensKnown || this.state.progress.outputTokens > 0 ? ' · ↓ ' + (this.state.progress.tokensEstimated ? '约 ' : '') + this.state.progress.outputTokens + ' tokens' : ''}）`)
                .fontSize(fontCaption(this.baseFont)).fontColor(SECONDARY).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis }).layoutWeight(1)
            }.width('100%').padding({ left: 8, right: 8 }).alignItems(VerticalAlign.Center)
          }
          if ((this.state.steeringRequests?.length ?? 0) > 0) {
            Scroll() {
              Column({ space: 6 }) {
                ForEach(this.state.steeringRequests ?? [], (item: QueuedRequest) => {
                  Column({ space: 2 }) {
                    if (item.preview.length > 0) Text(item.preview).fontSize(fontBase(this.baseFont)).maxLines(3).textOverflow({ overflow: TextOverflow.Ellipsis })
                    Text('已发送，等待 Claude 处理').fontSize(fontCaption(this.baseFont)).fontColor(SECONDARY)
                  }.alignItems(HorizontalAlign.Start).width('100%')
                }, (item: QueuedRequest) => item.requestId)
              }.width('100%')
            }.width('100%').constraintSize({ maxHeight: 120 }).padding({ left: 8, right: 8 })
          }
          MessageComposer({ textOnly: this.textOnly, draft: this.draft, offline: this.state.connection !== ConnectionStage.READY, composerEnabled: this.state.canSend && this.state.connection === ConnectionStage.READY,
            modelServicesEnabled: this.modelServicesAvailable && this.state.connection === ConnectionStage.READY,
            onModelServices: () => this.openModels(),
            queueCount: this.state.canSteerQueue ? this.state.queuedRequests.length : 0,
            onQueue: () => { this.sheet = 'queue' },
            onPreviewImage: (value: string) => { this.previewImage = value },
            createSessionAvailable: false,
            createSessionEnabled: false, running: this.state.connection === ConnectionStage.READY && this.hasCancelTarget(), cancelEnabled: this.commandReady(),
            speechActive: this.speechActive, speechFinishing: this.speechFinishing, selecting: this.selecting,
            onDraft: this.onDraft, onSelect: this.onSelect, onRemoveAttachment: this.onRemoveAttachment, onClearAttachments: this.onClearAttachments,
            onSpeech: this.onSpeech, onStopSpeech: this.onStopSpeech, onCancelSpeech: this.onCancelSpeech,
            onSend: () => this.send(), onCreateSession: this.onCreateSession, onCancel: () => this.onCancelTurn(this.cancelTarget()) })
        }.padding({ left: 12, right: 12, top: 6, bottom: 12 }).width('100%')
          .onAreaChange((_previous: Area, current: Area) => this.onDebugActionsTop(Number(current.globalPosition.y)))
      }.width('100%').height('100%').backgroundColor(PAGE_BACKGROUND)
      if (this.selectedActivity !== null) {
        ActivityOverlay({ connected: this.state.connection === ConnectionStage.READY, selectedActivity: $selectedActivity, selectedStep: $selectedStep, messages: projectSubagentBlocks(this.state.messages, this.state.subagentTasks ?? []), tasks: this.state.subagentTasks ?? [], load: this.loadToolDetail, pageHeight: this.pageHeight, debugEnabled: this.debugEnabled, onDebugOpen: this.onDebugOpen })
      }
      if (this.sheet.length > 0) {
        Column().width('100%').height('100%').backgroundColor($r('app.color.drawer_mask')).onClick(() => { this.closeSheet() }).transition(pageFade())
        DragDrawer({ available: this.pageHeight, onClose: () => this.closeSheet() }) {
          if (this.sheet === 'settings') { this.settingsDrawer() } else { this.drawer() }
        }
      }
      if (this.modelsOpen) {
        Column().width('100%').height('100%').backgroundColor($r('app.color.drawer_mask')).onClick(() => { this.modelsOpen = false }).transition(pageFade())
        DragDrawer({ available: this.pageHeight, onClose: () => { this.modelsOpen = false } }) {
          this.modelsDrawer()
        }
      }
      if (this.previewImage.length > 0) {
        Column() {
          Row() {
            Blank()
            Button('关闭', { type: ButtonType.Normal }).height(48).fontColor('#ffffff').backgroundColor(Color.Transparent)
              .onClick(() => { this.previewImage = '' })
          }.width('100%')
          Image(this.previewImage).width('100%').layoutWeight(1).objectFit(ImageFit.Contain)
        }.width('100%').height('100%').padding(12).backgroundColor('#ee000000')
      }
    }.width('100%').height('100%')
      .onTouch((event: TouchEvent) => {
        if (event.type === TouchType.Down && event.touches.length > 0) {
          messageSelection.outside(event.touches[0].windowX, event.touches[0].windowY)
        }
      })
      .onAreaChange((_old: Area, area: Area) => { this.pageHeight = Number(area.height) })
      .parallelGesture(PanGesture({ direction: PanDirection.Right, distance: 12 })
        .onActionStart((event: GestureEvent) => {
          this.beganAtEdge = (this.selectedActivity === null || this.selectedStep >= 0) && !this.sheet && !this.modelsOpen && !this.previewImage &&
            event.fingerList.length > 0 && event.fingerList[0].localX - event.offsetX <= 24
        }).onActionEnd((event: GestureEvent) => {
          if (this.beganAtEdge && event.offsetX >= 65 && !this.backHandler()) this.onBack()
          this.beganAtEdge = false
        }))
  }
}
