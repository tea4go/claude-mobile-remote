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
  @Prop pcTurns: boolean = false
  @Prop textOnly: boolean = false
  @State private previewImage: string = ''
  @State private now: number = Date.now()
  private clock: number = -1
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

  private showReconnect(): boolean {
    return this.state.connection === ConnectionStage.DISCONNECTED ||
      this.state.connection === ConnectionStage.PROTOCOL_ERROR ||
      (this.state.connection === ConnectionStage.PAIRING_INVALID && this.state.pairing !== null &&
        this.state.pairing.pairToken.length > 0 && Date.parse(this.state.pairing.expiresAt) > Date.now())
  }

  private cancelTarget(): string {
    return sessionCancelTarget(this.state)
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
    if (this.state.progress !== undefined && this.clock < 0) {
      this.now = Date.now()
      this.clock = setInterval(() => { this.now = Date.now() }, 1000)
    } else if (this.state.progress === undefined && this.clock >= 0) {
      clearInterval(this.clock)
      this.clock = -1
    }
    const id = this.state.pendingAction?.actionId ?? ''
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
    catch (_) { this.modelsError = '读取模型服务失败' }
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
    } catch (_) { this.modelsError = '切换失败，请刷新后重试' }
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
  private drawer() {
    Column() {
      Blank().width(36).height(5).backgroundColor($r('app.color.border')).borderRadius(3).margin({ top: 10, bottom: 4 })
      Row() {
          Text(this.sheet === 'action' ? (this.state.pendingAction?.kind === 'ask_user_question' ? '需要你的回答' : '待处理事项') : `排队队列（${this.state.queuedRequests.length}）`).fontSize(18).layoutWeight(1)
        Button(this.sheet === 'action' ? '收起' : '关闭', { type: ButtonType.Normal }).height(44).fontSize(14).fontColor(PRIMARY).backgroundColor(Color.Transparent).borderRadius(8).hoverEffect(HoverEffect.Highlight).clip(true)
          .onClick(() => this.closeSheet())
      }.padding(12)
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
      }.constraintSize({ maxHeight: Math.max(80, this.pageHeight * 0.75 -
        (this.sheet === 'action' && this.state.pendingAction?.kind === 'ask_user_question' ? 136 : 68)) }).width('100%').align(Alignment.TopStart)
      if (this.sheet === 'action' && this.state.pendingAction?.kind === 'ask_user_question') {
        Row({ space: 8 }) {
          Button('取消提问', { type: ButtonType.Normal }).height(52).layoutWeight(1)
            .fontSize(16).fontColor($r('app.color.text')).backgroundColor($r('app.color.surface'))
            .border({ width: 1, color: $r('app.color.border'), radius: 16 }).enabled(this.commandReady()).onClick(() => this.cancelAction())
          Button('提交', { type: ButtonType.Normal }).height(52).layoutWeight(1).fontSize(16).fontColor('#ffffff').backgroundColor($r('app.color.primary_fill')).borderRadius(16)
            .enabled(this.state.canResolveAction && this.answersReady()).onClick(() => this.onSubmitAnswers())
        }.width('100%').padding({ left: 16, right: 16, top: 8, bottom: 12 })
      } else if (this.sheet === 'action' && this.state.pendingAction !== null) {
        Row() {
          Button('取消本轮', { type: ButtonType.Normal }).height(48).width('100%')
            .fontSize(16).fontColor($r('app.color.text')).backgroundColor($r('app.color.surface'))
            .border({ width: 1, color: $r('app.color.border'), radius: 16 })
            .enabled(this.commandReady()).onClick(() => this.cancelAction())
        }.width('100%').padding({ left: 16, right: 16, top: 8, bottom: 12 })
      }
    }.width('100%').backgroundColor($r('app.color.surface')).borderRadius({ topLeft: 20, topRight: 20 }).transition(pageFade())
  }
  @Builder
  private modelsDrawer() {
    Column() {
      Blank().width(36).height(5).backgroundColor($r('app.color.border')).borderRadius(3).margin({ top: 10, bottom: 4 })
      Row({ space: 8 }) {
        Text('模型服务').fontSize(18).fontWeight(FontWeight.Medium).layoutWeight(1)
        Button(this.modelsLoading ? '刷新中' : '刷新', { type: ButtonType.Normal }).height(40).fontSize(14)
          .fontColor(PRIMARY).backgroundColor(Color.Transparent).borderRadius(8).hoverEffect(HoverEffect.Highlight).clip(true)
          .accessibilityText('刷新模型服务').enabled(!this.modelsLoading && !this.modelsSaving)
          .onClick(() => { void this.loadModels() })
        Button('关闭', { type: ButtonType.Normal }).height(40).fontSize(14).fontColor(SECONDARY)
          .backgroundColor(Color.Transparent).borderRadius(8).hoverEffect(HoverEffect.Highlight).clip(true)
          .onClick(() => { this.modelsOpen = false })
      }.width('100%').padding({ left: 16, right: 16, top: 4, bottom: 8 })
      if (this.modelsError.length > 0) {
        Text(this.modelsError).fontSize(12).fontColor($r('app.color.danger')).width('100%').padding({ left: 16, right: 16, bottom: 8 })
      }
      if (this.modelsLoading && this.modelServices.services.length === 0) {
        Row({ space: 8 }) { LoadingProgress().width(20).height(20); Text('正在读取…').fontSize(13).fontColor(SECONDARY) }
          .width('100%').padding(16)
      } else if (this.modelServices.services.length === 0) {
        Text('电脑上暂无可用服务').fontSize(13).fontColor(SECONDARY).width('100%').padding(16)
      } else {
        Scroll() {
          Column({ space: 2 }) {
            ForEach(this.modelServices.services, (item: ModelServiceInfo) => {
              Button({ type: ButtonType.Normal }) {
                Row({ space: 10 }) {
                  Column({ space: 2 }) {
                    Text(item.name).fontSize(15).fontWeight(FontWeight.Medium).width('100%')
                      .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
                    if (item.model.length > 0) {
                      Text(item.model).fontSize(12).fontColor(SECONDARY).width('100%')
                        .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
                    }
                  }.layoutWeight(1).alignItems(HorizontalAlign.Start)
                  if (item.id === this.modelServices.selectedId) {
                    Text('✓').fontSize(16).fontColor(PRIMARY).accessibilityText('当前使用')
                  }
                }.width('100%')
              }.width('100%').padding({ left: 12, right: 12, top: 10, bottom: 10 })
                .backgroundColor(item.id === this.modelServices.selectedId ? $r('app.color.surface_blue') : Color.Transparent)
                .borderRadius(12).enabled(!this.modelsSaving)
                .onClick(() => { void this.chooseModel(item.id) })
            }, (item: ModelServiceInfo) => item.id)
            if (this.modelsSaving) {
              Text('正在切换…').fontSize(12).fontColor(SECONDARY).width('100%').padding({ left: 12, top: 6 })
            }
          }.width('100%').padding({ left: 8, right: 8, bottom: 12 })
        }.width('100%').constraintSize({ maxHeight: this.pageHeight * 0.6 }).align(Alignment.TopStart)
      }
    }.width('100%').backgroundColor($r('app.color.surface')).borderRadius({ topLeft: 20, topRight: 20 }).transition(pageFade())
  }
  build() {
    Stack({ alignContent: Alignment.Bottom }) {
      Column() {
        Row({ space: 8 }) {
          Button({ type: ButtonType.Normal }) { Image($r('app.media.nav_back')).width(24).height(24) }.width(44).height(44).padding(0).fontSize(30).fontColor(SECONDARY).backgroundColor($r('app.color.surface')).borderRadius(22).hoverEffect(HoverEffect.Highlight).clip(true).accessibilityText('返回会话列表').onClick(() => this.onBack())
          Column({ space: 3 }) {
            Text(this.title).onClick(() => this.onRefreshHistory()).fontSize(17).fontWeight(FontWeight.Medium).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis }).width('100%').textAlign(TextAlign.Center)
            StatusBar({ state: this.state })
          }.layoutWeight(1)
          if (this.showReconnect()) { Button('重连', { type: ButtonType.Normal }).height(44).padding(4).fontSize(12).fontColor(PRIMARY).backgroundColor(Color.Transparent).borderRadius(8).hoverEffect(HoverEffect.Highlight).clip(true).onClick(() => this.onReconnect()) }
          HomeButton({ onOpen: this.onHome })
          if (!this.textOnly) {
          Button('⋯', { type: ButtonType.Normal }).width(44).height(44).padding(0).fontSize(24).fontColor(SECONDARY).backgroundColor(Color.Transparent).borderRadius(8).hoverEffect(HoverEffect.Highlight).clip(true).accessibilityText('更多会话操作').onClick(() => {
            this.menuController.open()
          })
          }
        }.padding({ left: 12, right: 12, top: 8, bottom: 8 }).width('100%').backgroundColor(PAGE_BACKGROUND)
        if (this.state.connection !== ConnectionStage.READY && this.state.messages.length > 0) {
          Text('本机已收到的消息 · 当前状态待同步').fontSize(12).padding(6)
        }
        if (this.managementFeedback.length > 0) { Text(this.managementFeedback).fontSize(12).padding(6) }
        if (this.state.pendingAction !== null && this.sheet !== 'action') {
          Button({ type: ButtonType.Normal }) {
            Row({ space: 8 }) {
              Text('●').fontSize(12).fontColor(PRIMARY)
              Text('查看待处理事项').fontSize(14).fontColor(PRIMARY).layoutWeight(1).textAlign(TextAlign.Start)
              Text('›').fontSize(20).fontColor(PRIMARY)
            }.width('100%')
          }.width('100%').height(44).padding({ left: 12, right: 12 }).backgroundColor('#F1F6FF').borderRadius(12).onClick(() => { this.sheet = 'action' })
        }
        MessageList({ pcTurns: this.pcTurns, loadingEarlier: this.loadingEarlier, earlierAvailable: this.earlierAvailable, onFirst: this.onFirst, onEarlier: this.onEarlier, selectedActivity: $selectedActivity, selectedStep: $selectedStep, messages: projectSubagentBlocks(this.state.messages, this.state.subagentTasks ?? []), connected: this.state.connection === ConnectionStage.READY, scroller: this.scroller, debugEnabled: this.debugEnabled, onDebugOpen: this.onDebugOpen,
          onAtBottom: (value: boolean) => { this.atBottom = value }, onPreviewImage: (value: string) => { this.previewImage = value } })
          .layoutWeight(1).width('100%')
        Column({ space: 4 }) {
          if (hasRunningSubagents(this.state) && !this.hasCancelTarget()) {
            Row({ space: 8 }) { LoadingProgress().width(18).height(18); Text('正在执行子任务').fontSize(13).fontColor(SECONDARY) }.width('100%')
          }
          if (this.state.progress !== undefined) {
            Row({ space: 6 }) {
              LoadingProgress().width(14).height(14).color(PRIMARY)
              Text(`${progressLabel(this.state.progress.phase)}${this.state.progress.toolName ? ' · ' + this.state.progress.toolName : ''}（${formatTurnElapsed(this.now, this.state.progress.startedAt)}${this.state.progress.tokensKnown || this.state.progress.outputTokens > 0 ? ' · ↓ ' + (this.state.progress.tokensEstimated ? '约 ' : '') + this.state.progress.outputTokens + ' tokens' : ''}）`)
                .fontSize(12).fontColor(SECONDARY).layoutWeight(1)
            }.width('100%').padding({ left: 8, right: 8 })
          }
          if ((this.state.steeringRequests?.length ?? 0) > 0) {
            Scroll() {
              Column({ space: 6 }) {
                ForEach(this.state.steeringRequests ?? [], (item: QueuedRequest) => {
                  Column({ space: 2 }) {
                    if (item.preview.length > 0) Text(item.preview).fontSize(14).maxLines(3).textOverflow({ overflow: TextOverflow.Ellipsis })
                    Text('已发送，等待 Claude 处理').fontSize(12).fontColor(SECONDARY)
                  }.alignItems(HorizontalAlign.Start).width('100%')
                }, (item: QueuedRequest) => item.requestId)
              }.width('100%')
            }.width('100%').constraintSize({ maxHeight: 120 }).padding({ left: 8, right: 8 })
          }
          MessageComposer({ textOnly: this.textOnly, draft: this.draft, composerEnabled: this.state.canSend,
            modelServicesEnabled: this.modelServicesAvailable && this.state.connection === ConnectionStage.READY,
            onModelServices: () => this.openModels(),
            queueCount: this.state.canSteerQueue ? this.state.queuedRequests.length : 0,
            onQueue: () => { this.sheet = 'queue' },
            onPreviewImage: (value: string) => { this.previewImage = value },
            permissionMode: this.state.permissionMode,
            permissionEnabled: this.commandReady() && (this.state.sessionStatus === 'ready' || this.state.sessionStatus === 'starting'),
            onPermissionMode: this.onPermissionMode,
            createSessionAvailable: false,
            createSessionEnabled: false, running: this.hasCancelTarget(), cancelEnabled: this.commandReady(),
            speechActive: this.speechActive, speechFinishing: this.speechFinishing, selecting: this.selecting,
            onDraft: this.onDraft, onSelect: this.onSelect, onRemoveAttachment: this.onRemoveAttachment, onClearAttachments: this.onClearAttachments,
            onSpeech: this.onSpeech, onStopSpeech: this.onStopSpeech, onCancelSpeech: this.onCancelSpeech,
            onSend: () => this.send(), onCreateSession: this.onCreateSession, onCancel: () => this.onCancelTurn(this.cancelTarget()) })
        }.padding({ left: 12, right: 12, top: 6, bottom: 12 }).width('100%')
          .onAreaChange((_previous: Area, current: Area) => this.onDebugActionsTop(Number(current.globalPosition.y)))
      }.width('100%').height('100%').backgroundColor(PAGE_BACKGROUND)
      if (this.selectedActivity !== null) {
        ActivityOverlay({ selectedActivity: $selectedActivity, selectedStep: $selectedStep, messages: projectSubagentBlocks(this.state.messages, this.state.subagentTasks ?? []), tasks: this.state.subagentTasks ?? [], load: this.loadToolDetail, pageHeight: this.pageHeight, debugEnabled: this.debugEnabled, onDebugOpen: this.onDebugOpen })
      }
      if (this.sheet.length > 0) {
        Column().width('100%').height('100%').backgroundColor('#66000000').onClick(() => { if (this.sheet !== 'action') this.closeSheet() }).transition(pageFade())
        this.drawer()
      }
      if (this.modelsOpen) {
        Column().width('100%').height('100%').backgroundColor('#66000000').onClick(() => { this.modelsOpen = false }).transition(pageFade())
        this.modelsDrawer()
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
          this.beganAtEdge = this.selectedActivity === null && !this.sheet && !this.modelsOpen && !this.previewImage &&
            event.fingerList.length > 0 && event.fingerList[0].localX - event.offsetX <= 24
        }).onActionEnd((event: GestureEvent) => {
          if (this.beganAtEdge && event.offsetX >= 65 && !this.backHandler()) this.onBack()
          this.beganAtEdge = false
        }))
  }
}
