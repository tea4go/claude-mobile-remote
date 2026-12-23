import { DragDrawer } from './DragDrawer'
import { promptAction } from '@kit.ArkUI'
import { LengthMetrics } from '@kit.ArkUI'
import { TIMEOUT_MESSAGE } from '../protocol/networkTimeout'
import { copyVisibleText } from '../native/clipboard'
import { pageSlide } from '../ui/transitions'
import { FeedbackFrame } from '../ui/feedbackFrame'
import { nativeLifecycle } from '../native/lifecycle'
import { PRIMARY } from '../ui/styles'
import { MarkdownText } from './MarkdownText'
import { FeedDataSource, feedRenderKey, projectFeed, projectPCTurns, type TurnPanel, type FeedRow, type ActivityFeedGroup } from '../ui/feedDataSource'
import { toolNamesByTurn, toolNameForResult, toolStatusesByTurn } from '../session/stepIndex'
import { messageSelection } from '../ui/messageSelection'
import { inputDisplayText } from '../session/inputDisplay'
import { formatMessageTime } from '../ui/activityTime'
import type {
  Attachment,
  ContentBlock,
  ResolvedAnswer, SubagentTask, ToolDetail, ToolResultContentBlock,
} from '../protocol/types'
import type { FeedMessage, BlockFeedMessage, ClaudeFeedMessage } from '../session/model'
import { BASE_FONT_SIZE_KEY, DEFAULT_BASE_FONT_SIZE, clampBaseFontSize, fontBase, fontCaption, fontH1, fontH2, iconSize } from '../ui/typography'

function blockTitle(block: ContentBlock, requestId: string, tools: Map<string, string>): string {
  if (block.kind === 'thinking') return '思考过程' + (block.thinking ? ' · ' + block.thinking.split('\n')[0] : '')
  if (block.kind === 'tool_use') {
    if (block.toolClass === 'mcp') return `MCP：${block.mcpServer} / ${block.toolName}`
    const name = block.toolName === 'Agent' || block.toolName === 'Task' ? '子代理' : block.toolName
    const line = (block.preview || '').split('\n')[0]
    const summary = block.titleSummary || line
    return summary.length > 0 ? `${name} · ${summary.split('\n')[0]}` : name
  }
  const toolName = toolNameForResult(tools, requestId, block.toolUseId)
  return toolName.length > 0 ? `工具结果 · ${toolName}` : '工具结果'
}

function visibleSteps(group: ActivityFeedGroup): Array<BlockFeedMessage> {
  const toolIds: Set<string> = new Set()
  group.blocks.forEach((item: BlockFeedMessage) => { if (item.block.kind === 'tool_use') toolIds.add(item.block.toolUseId) })
  return group.blocks.filter((item: BlockFeedMessage): boolean => item.block.kind !== 'tool_result' || !toolIds.has(item.block.toolUseId))
}

const FILE_TOOLS: Set<string> = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])

// 标题统计沿用 PC：工具调用次数、命令数、改动文件数和失败数。
function processStats(group: ActivityFeedGroup): string {
  const tools: Set<string> = new Set()
  const failed: Set<string> = new Set()
  const files: Set<string> = new Set()
  let commands = 0
  for (const item of group.blocks) {
    const block = item.block
    if (block.kind === 'tool_result') {
      if (block.isError) failed.add(block.toolUseId)
      continue
    }
    if (block.kind !== 'tool_use' || tools.has(block.toolUseId)) continue
    tools.add(block.toolUseId)
    if (block.toolName === 'Bash') commands++
  }
  for (const item of group.blocks) {
    const block = item.block
    if (block.kind !== 'tool_use' || !FILE_TOOLS.has(block.toolName) || failed.has(block.toolUseId)) continue
    if (!group.blocks.some((other: BlockFeedMessage): boolean => other.block.kind === 'tool_result' &&
      other.block.toolUseId === block.toolUseId)) continue
    const path = (block.titleSummary || block.preview || '').split('\n')[0]
    if (path.length > 0) files.add(path)
  }
  const parts: Array<string> = []
  if (tools.size > 0) parts.push(`${tools.size} 工具`)
  if (commands > 0) parts.push(`${commands} 命令`)
  if (files.size > 0) parts.push(`${files.size} 文件`)
  if (failed.size > 0) parts.push(`${failed.size} 失败`)
  return parts.join(' · ')
}

function stepSummary(group: ActivityFeedGroup): string {
  return processStats(group)
}

function processTitle(group: ActivityFeedGroup): string {
  const stats = processStats(group)
  return stats.length > 0 ? `执行过程 · ${stats}` : '执行过程'
}

function inputStatusLabel(message: FeedMessage, connected: boolean): string {
  if (message.kind !== 'input') return ''
  if (message.status === 'unknown') return '结果未知（连接已断开）'
  if (connected && message.status === 'accepted' && message.processingStarted !== true) return '等待处理'
  return ''
}

function orderedAttachments(items: Attachment[]): Attachment[] {
  return items.filter(item => !item.mediaType.startsWith('image/')).concat(items.filter(item => item.mediaType.startsWith('image/')))
}

@Component
struct StepRow {
  @StorageProp(BASE_FONT_SIZE_KEY) baseFont: number = DEFAULT_BASE_FONT_SIZE
  @Prop title: string = ''
  @Prop status: string = ''
  @Prop continues: boolean = false
  onOpen: () => void = () => {}

  private dotColor(): string {
    if (this.status === '执行中' || this.status === '无结果') return '#b88020'
    if (this.status === '成功') return '#00b578'
    if (this.status === '失败') return '#ff3141'
    if (this.status === '已取消' || this.status === '已中断') return '#8c9ab0'
    return '#3478f6'
  }

  build() {
    Button({ type: ButtonType.Normal }) {
      Row({ space: 10 }) {
        Stack({ alignContent: Alignment.Center }) {
          if (this.continues) {
            Column().width(1).height(32).backgroundColor($r('app.color.border')).translate({ y: 16 })
          }
          Column().width(8).height(8).borderRadius(4).backgroundColor(this.dotColor())
        }.width(10).height(32)
        Text(this.title).fontSize(fontBase(this.baseFont)).layoutWeight(1).maxLines(1).textAlign(TextAlign.Start)
          .wordBreak(WordBreak.BREAK_ALL).textOverflow({ overflow: TextOverflow.Ellipsis })
        if (this.status) {
          Text(this.status).fontSize(fontCaption(this.baseFont)).fontWeight(FontWeight.Medium)
            .fontColor(this.status === '成功' ? $r('app.color.success') : this.status === '失败' ? $r('app.color.danger') : $r('app.color.text_secondary'))
            .backgroundColor(this.status === '成功' ? $r('app.color.badge_success_surface') : this.status === '失败' ? $r('app.color.surface_danger') : $r('app.color.surface_subtle'))
            .borderRadius(12).padding({ left: 8, right: 8, top: 2, bottom: 2 })
        }
        Text('›').fontSize(18).fontColor($r('app.color.text_secondary'))
      }.width('100%').alignItems(VerticalAlign.Center)
    }.width('100%').constraintSize({ minHeight: 32 }).padding({ left: 4, right: 4 })
      .backgroundColor(Color.Transparent).onClick(this.onOpen)
  }
}

@Component
export struct MessageList {
  @StorageProp(BASE_FONT_SIZE_KEY) baseFont: number = DEFAULT_BASE_FONT_SIZE
  onFirst: () => Promise<void> = () => Promise.resolve()
  @Prop pcTurns: boolean = false
  @Prop loadingEarlier: boolean = false
  @Prop earlierAvailable: boolean = false
  onEarlier: () => void = () => {}
  @Prop @Watch('messagesChanged') messages: Array<FeedMessage> = []
  scroller: Scroller = new Scroller()
  onAtBottom: (value: boolean) => void = () => {}
  onPreviewImage: (value: string) => void = () => {}
  @State private atTop: boolean = true
  @State private atEnd: boolean = true
  @Prop debugEnabled: boolean = false
  @State private expandedInputs: string[] = []
  @Prop connected: boolean = true
  onDebugOpen: () => void = () => {}
  private readonly source: FeedDataSource = new FeedDataSource()
  @Link selectedActivity: ActivityFeedGroup | null
  @Link selectedStep: number
  private toolNames: Map<string, string> = new Map()
  private toolStatuses: Map<string, string> = new Map()
  private previousMessages: Array<FeedMessage> = []
  private firstVisible: number = 0
  private touched: boolean = false
  private mounted: boolean = false
  private jumping: boolean = false
  private topVisible: boolean | undefined = undefined
  private pullStart: number | undefined = undefined
  private viewportHeight: number = 0
  private anchorRevision: number = 0
  private restoringAnchor: boolean = false
  private followTimer: number = -1

  @State private copiedKey: string = ''
  private copyResetTimer: number = -1
  aboutToAppear(): void {
    this.mounted = true
    this.messagesChanged()
    nativeLifecycle.messageBack = this.backHandler
  }
  aboutToDisappear(): void {
    this.mounted = false
    clearTimeout(this.followTimer)
    clearTimeout(this.copyResetTimer)
    this.copyResetTimer = -1
    messageSelection.close()
    if (nativeLifecycle.messageBack === this.backHandler) nativeLifecycle.messageBack = null
  }
  private readonly backHandler: () => boolean = () => {
    if (messageSelection.close()) return true
    if (this.selectedActivity !== null) {
      if (this.selectedStep < 0 || this.selectedActivity.direct) this.selectedActivity = null
      this.selectedStep = -1
      return true
    }
    return false
  }
  private messagesChanged(): void {
    this.source.pcTurns = this.pcTurns
    const previous = this.previousMessages
    this.previousMessages = this.messages
    const initial = !this.touched && previous.length === 0 && this.messages.length > 0
    if ((initial || this.atEnd) && this.messages.length > 0 && !this.jumping && this.followTimer === -1) {
      this.followTimer = setTimeout(() => {
        this.followTimer = -1
        if (this.mounted && !this.jumping && (this.atEnd || (initial && !this.touched)) && this.source.totalCount() > 0) this.scroller.scrollToIndex(this.source.totalCount() - 1, false, ScrollAlign.END)
      }, initial ? 0 : 50)
    }
    // A text delta cannot change the tool index or an open activity group.
    if (previous.length > 0 && previous.length === this.messages.length) {
      const oldLast = previous[previous.length - 1]
      const newLast = this.messages[this.messages.length - 1]
      if (oldLast.kind === 'claude' && newLast.kind === 'claude' && oldLast.requestId === newLast.requestId &&
        oldLast.status === newLast.status) {
        let samePrefix = true
        for (let index = 0; index < previous.length - 1; index += 1) {
          if (previous[index] !== this.messages[index]) { samePrefix = false; break }
        }
        if (samePrefix) { this.source.replace(this.messages); return }
      }
    }
    this.toolNames = toolNamesByTurn(this.messages)
    this.toolStatuses = toolStatusesByTurn(this.messages)
    if (this.selectedActivity !== null) {
      const selected = this.selectedActivity
      const firstId = selected.blocks[0]?.block.id ?? ''
      const activities: ActivityFeedGroup[] = []
      for (const row of this.pcTurns ? projectPCTurns(this.messages) : projectFeed(this.messages)) {
        if (row.kind === 'activity') activities.push(row)
        if (row.kind === 'turn') {
          for (const part of row.parts) if (part.kind === 'activity') activities.push(part)
        }
      }
      const current = activities.find((row: FeedRow) => row.kind === 'activity' && row.requestId === selected.requestId && row.blocks[0]?.block.id === firstId)
      if (current !== undefined && current.kind === 'activity') this.selectedActivity = current
    }
    const first = previous[0]
    const next = this.messages[0]
    const prepend = !this.atEnd && !this.jumping && first && next && (first.kind !== next.kind ||
      first.requestId !== next.requestId || (first.kind === 'block' && next.kind === 'block' && first.block.id !== next.block.id))
    const visible = this.firstVisible
    const anchor = prepend ? this.source.getData(visible) : undefined
    const following = anchor ? this.source.getData(visible + 1) : undefined
    const rect = anchor ? this.scroller.getItemRect(visible) : undefined
    this.source.replace(this.messages)
    if (!anchor || !rect || rect.height <= 0) return
    clearTimeout(this.followTimer)
    this.followTimer = -1
    let index = this.rowIndex(anchor)
    // A page can supply the beginning of the visible reply, even replacing its
    // temporary requestId. Its old bottom, not the newly expanded top, is stable.
    const leadingReply = visible === 0 && (anchor.kind === 'turn' || anchor.kind === 'claude')
    if (index < 0 && leadingReply) {
      const boundary = following ? this.rowIndex(following) : -1
      if (boundary > 0) index = boundary - 1
      else if (!following) {
        // The old reply was the only row. Its history message still identifies
        // the projected reply even when the page changes its temporary turn ID.
        const member = this.messages.find(item => first.kind === 'block' && item.kind === 'block' ?
          first.block.id === item.block.id : first.kind === 'claude' && item.kind === 'claude' &&
          first.text === item.text && first.messageAt === item.messageAt)
        if (member) {
          for (let i = 0; i < this.source.totalCount(); i++) {
            const row = this.source.getData(i)
            if ((row.kind === 'turn' || row.kind === 'claude') && row.requestId === member.requestId) { index = i; break }
          }
        }
      }
    }
    if (index < 0) return
    const align = leadingReply ? ScrollAlign.END : ScrollAlign.START
    const offset = leadingReply ? this.viewportHeight - rect.y - rect.height : -rect.y
    const revision = ++this.anchorRevision
    this.restoringAnchor = true
    this.getUIContext().postFrameCallback(new FeedbackFrame(() => {
      if (this.anchorRevision !== revision) return
      this.restoringAnchor = false
      if (this.mounted && !this.jumping) this.scroller.scrollToIndex(index, false, align, { extraOffset: LengthMetrics.vp(offset) })
    }))
  }
  private rowIndex(anchor: FeedRow): number {
    for (let i = 0; i < this.source.totalCount(); i++) {
      const row = this.source.getData(i)
      if (row.kind === anchor.kind && row.requestId === anchor.requestId) return i
    }
    return -1
  }
  private async jump(top: boolean): Promise<void> {
    if (this.jumping) return
    this.jumping = true
    try {
      if (top) await this.onFirst()
      if (this.mounted && this.source.totalCount() > 0) {
        this.scroller.scrollToIndex(top ? 0 : this.source.totalCount() - 1, true, top ? ScrollAlign.START : ScrollAlign.END)
      }
    } finally { this.jumping = false }
  }

  @State private viewportWidth: number = 360
  private longInput(text: string): boolean {
    if (text.length > 1000) return true
    const width = Math.max(40, (this.viewportWidth - 40) * 0.86 - 32)
    const size = clampBaseFontSize(this.baseFont)
    const lineHeight = Math.round(size * 1.55)
    return this.getUIContext().px2vp(Number(this.getUIContext().getMeasureUtils().measureTextSize({
      textContent: text, fontSize: `${size}vp`, lineHeight: `${lineHeight}vp`, constraintWidth: width
    }).height)) > lineHeight * 4 + 1
  }

  private inputBubbleWidth(text: string, hasAttachments: boolean): Length {
    if (text.length > 500) return '100%'
    const measure = this.getUIContext().getMeasureUtils()
    const size = fontBase(this.baseFont)
    const width = Math.max(...text.split('\n').map((line: string) =>
      this.getUIContext().px2vp(measure.measureText({ textContent: line, fontSize: size }))))
    return Math.max(hasAttachments ? 112 : 44, Math.ceil(width) + 32)
  }

  private messageTime(at: string | undefined): string {
    return formatMessageTime(at ?? '')
  }

  private openActivity(group: ActivityFeedGroup, index: number): void {
    if (!this.connected) { this.getUIContext().getPromptAction().showToast({ message: '连接电脑后可查看执行过程详情' }); return }
    this.selectedActivity = index < 0 ? group : { kind: 'activity', direct: true, requestId: group.blocks[index].requestId, blocks: [group.blocks[index]] }
    this.selectedStep = index < 0 ? -1 : 0
  }

  private inlineStatus(group: ActivityFeedGroup, index: number): string {
    const status = group.inlineStatuses?.[index] ?? ''
    if (!this.connected && status === '进行中') return '已中断'
    return status === '进行中' ? '执行中' : status === '已完成' ? '成功' : status === '结果未收到' ? '无结果' : status
  }

  private requestEarlier(): void {
    if (!this.earlierAvailable || this.loadingEarlier || this.jumping || this.restoringAnchor) return
    this.pullStart = undefined
    this.onEarlier()
  }

  private updateEdges(): void {
    const top = this.scroller.currentOffset().yOffset <= 1
    const entered = top && this.topVisible !== true
    this.topVisible = top
    this.atTop = top
    this.atEnd = this.scroller.isAtEnd()
    this.onAtBottom(this.atEnd)
    if (!top) this.pullStart = undefined
    else if (entered) this.requestEarlier()
  }

  private historyTouch(event: TouchEvent): void {
    if (event.type === TouchType.Down) {
      this.anchorRevision++
      this.restoringAnchor = false
      this.pullStart = event.touches.length === 1 && this.topVisible === true && !this.loadingEarlier ? event.touches[0].y : undefined
    } else if (event.type === TouchType.Move) {
      this.touched = true
      if (event.touches.length !== 1 || !this.atTop) this.pullStart = undefined
      if (this.pullStart === undefined) return
      const distance = event.touches[0].y - this.pullStart
      if (distance < -8) this.pullStart = undefined
      else if (distance >= 16) this.requestEarlier()
    } else this.pullStart = undefined
  }

  // 厂商、模型和时间属于回复的元数据，放在正文下方；缺少厂商时不回填当前配置。
  private replyModelDetails(message: ClaudeFeedMessage): string {
    const parts: Array<string> = []
    if (message.provider) parts.push(message.provider)
    if (message.model !== undefined && message.model.length > 0) parts.push(message.model)
    return parts.join(' · ')
  }

  @Builder
  private scrollButton(): void {
    Button({ type: ButtonType.Circle }) {
      Image($r('app.media.scroll_bottom')).width(20).height(20)
    }.width(40).height(40).padding(0).backgroundColor($r('app.color.surface'))
      .shadow({ radius: 8, offsetY: 2, color: '#1f0f172a' })
      .accessibilityText('到底部').onClick(() => void this.jump(false))
  }

  @Builder
  private copyButton(key: string, text: string, align: 'start' | 'end' = 'start') {
    Image(this.copiedKey === key ? $r('app.media.copy_check') : $r('app.media.copy')).width(24).height(28)
      .padding(align === 'start' ? { left: 0, right: 6, top: 5, bottom: 5 } : { left: 6, right: 0, top: 5, bottom: 5 })
      .accessibilityText('复制').onClick(() => {
        void copyVisibleText(text).then((ok: boolean) => {
          if (!ok || !this.mounted) return
          clearTimeout(this.copyResetTimer)
          this.copiedKey = key
          this.copyResetTimer = setTimeout(() => {
            if (this.copiedKey === key) this.copiedKey = ''
            this.copyResetTimer = -1
          }, 1800)
        })
      })
  }

  @Builder
  private footer(message: ClaudeFeedMessage) {
    Column({ space: 2 }) {
      Text('内容均由AI生成，仅供参考').fontSize(fontCaption(this.baseFont)).fontColor($r('app.color.text_secondary')).maxLines(1).flexShrink(0).opacity(0.72)
      Row({ space: 0 }) {
        if (message.text) { this.copyButton('claude:' + message.requestId + ':' + message.messageAt, message.text, 'start') }
        Row({ space: 0 }) {
          if (this.replyModelDetails(message).length > 0) {
            Text(this.replyModelDetails(message)).fontSize(fontCaption(this.baseFont)).fontColor($r('app.color.text_secondary')).maxLines(1)
              .wordBreak(WordBreak.BREAK_ALL).textOverflow({ overflow: TextOverflow.Ellipsis }).flexShrink(1)
          }
          if (this.messageTime(message.messageAt).length > 0) {
            Text((this.replyModelDetails(message).length > 0 ? ' · ' : '') + this.messageTime(message.messageAt))
              .fontSize(fontCaption(this.baseFont)).fontColor($r('app.color.text_secondary')).maxLines(1).flexShrink(0)
          }
        }.layoutWeight(1).margin({ right: 8 }).alignItems(VerticalAlign.Center)
      }.width('100%').alignItems(VerticalAlign.Center)
    }.width('100%').alignItems(HorizontalAlign.Start)
  }

  @Builder
  private turnPanel(turn: TurnPanel) {
    Column() {
      Column() {
        ForEach(turn.parts, (part: ActivityFeedGroup | ClaudeFeedMessage, index: number) => {
          if (part.kind === 'activity') {
            if (part.inlineStatuses !== undefined) {
              Column() {
                ForEach(part.blocks, (item: BlockFeedMessage, step: number) => {
                  StepRow({ title: blockTitle(item.block, item.requestId, this.toolNames),
                    status: this.inlineStatus(part, step), continues: step < part.blocks.length - 1,
                    onOpen: () => this.openActivity(part, step) })
                }, (item: BlockFeedMessage) => JSON.stringify([item.requestId, item.block.id]))
              }.width('100%').padding({ left: 0, right: 0, top: 4, bottom: 4 })
            } else {
              Button({ type: ButtonType.Normal }) {
                Row({ space: 6 }) {
                  Image($r('app.media.list_group')).width(iconSize(this.baseFont, 1.1)).height(iconSize(this.baseFont, 1.1)).objectFit(ImageFit.Contain)
                  Text('执行过程').fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium).fontColor($r('app.color.text'))
                  if (stepSummary(part).length > 0) {
                    Text('·  ' + stepSummary(part)).maxLines(1).wordBreak(WordBreak.BREAK_ALL).textOverflow({ overflow: TextOverflow.Ellipsis }).fontSize(fontCaption(this.baseFont)).fontColor($r('app.color.text_secondary')).layoutWeight(1)
                  } else {
                    Blank()
                  }
                  Text('›').fontSize(18).fontColor($r('app.color.text_secondary'))
                }.width('100%').alignItems(VerticalAlign.Center)
              }.width('100%').constraintSize({ minHeight: 48 }).padding({ left: 4, right: 4 })
                .backgroundColor(Color.Transparent).accessibilityText(processTitle(part))
                .onClick(() => this.openActivity(part, -1))
            }
          } else if (part.text) {
            if (turn.final === part || (index > 0 && turn.parts[index - 1].kind === 'activity' &&
              (turn.parts[index - 1] as ActivityFeedGroup).inlineStatuses === undefined)) {
              Divider().strokeWidth(1).color($r('app.color.border'))
            }
            if (turn.final === part) {
              Text('最终回答').fontSize(fontCaption(this.baseFont)).fontColor($r('app.color.text_secondary')).margin({ top: 10 })
            }
            MarkdownText({ text: part.text, scrollController: this.scroller }).width('100%')
              .padding({ top: 6, bottom: 2 })
          }
        }, (part: ActivityFeedGroup | ClaudeFeedMessage, index: number) => feedRenderKey(part, index))
      }.width('100%').alignItems(HorizontalAlign.Start)
      if (turn.last) {
        this.footer(turn.final ?? turn.last)
        if (turn.last.status === 'streaming' && this.connected) { LoadingProgress().width(20).height(20) }
        if (turn.last.status === 'failed') { Text(turn.last.error?.message ?? '执行失败').fontSize(fontCaption(this.baseFont)).fontColor($r('app.color.danger')) }
        if (turn.last.status === 'cancelled') { Text('已取消').fontSize(fontCaption(this.baseFont)).fontColor($r('app.color.warning')) }
      }
    }.width('100%').alignItems(HorizontalAlign.Start)
  }

  build() {
    Stack({ alignContent: Alignment.Top }) {
    List({ space: 10, scroller: this.scroller }) {
      if (this.messages.length > 0) {
        LazyForEach(this.source, (message: FeedRow, index: number) => {
          ListItem() {
          Column() {
          if (message.kind === 'turn') {
            this.turnPanel(message)
          } else if (message.kind === 'compact') {
            Text('上下文已压缩').fontSize(fontCaption(this.baseFont)).textAlign(TextAlign.Center).width('100%').fontColor($r('app.color.text_secondary'))
          } else if (message.kind === 'input') {
            Row() {
              Blank()
              Column({ space: 6 }) {
                Column({ space: 6 }) {
                  if (message.text) {
                    Text(inputDisplayText(message.text)).fontSize(fontBase(this.baseFont)).lineHeight(`${Math.round(clampBaseFontSize(this.baseFont) * 1.55)}vp`).fontColor($r('app.color.text'))
                      .copyOption(CopyOptions.LocalDevice).maxLines(this.expandedInputs.includes(message.requestId) ? 100000 : 4)
                      .textOverflow({ overflow: TextOverflow.Ellipsis }).width('100%')
                    if (this.longInput(inputDisplayText(message.text))) {
                      Text(this.expandedInputs.includes(message.requestId) ? '收起' : '更多').fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium).fontColor(PRIMARY)
                        .onClick(() => { this.expandedInputs = this.expandedInputs.includes(message.requestId) ?
                          this.expandedInputs.filter(id => id !== message.requestId) : this.expandedInputs.concat([message.requestId]) })
                    }
                  }
                  if (message.attachments !== undefined) {
                    Flex({ wrap: FlexWrap.Wrap }) {
                      ForEach(orderedAttachments(message.attachments), (attachment: Attachment) => {
                        if (attachment.mediaType.startsWith('image/') && attachment.data.length > 0) {
                          Image('data:' + attachment.mediaType + ';base64,' + attachment.data).height(72).width(72).objectFit(ImageFit.Cover).borderRadius(8).margin(2)
                            .onClick(() => this.onPreviewImage('data:' + attachment.mediaType + ';base64,' + attachment.data))
                        } else {
                          Text(attachment.name).fontSize(fontCaption(this.baseFont)).fontColor($r('app.color.text_secondary')).padding(6)
                        }
                      }, (attachment: Attachment, itemIndex: number) => String(itemIndex) + attachment.name)
                    }.width('100%')
                  }
                }.padding({ left: 16, right: 16, top: 10, bottom: 10 }).alignItems(HorizontalAlign.Start)
                  .width(this.inputBubbleWidth(inputDisplayText(message.text), (message.attachments?.length ?? 0) > 0))
                  .constraintSize({ maxWidth: '100%' }).backgroundColor($r('app.color.surface_subtle'))
                  .borderRadius({ topLeft: 28, topRight: 28, bottomLeft: 28, bottomRight: 0 }).clip(true)
                Row({ space: 0 }) {
                  Text(this.messageTime(message.messageAt)).fontSize(fontCaption(this.baseFont)).fontColor($r('app.color.text_secondary'))
                  if (message.text) { this.copyButton('input:' + message.requestId + ':' + message.messageAt, inputDisplayText(message.text), 'end') }
                }.alignItems(VerticalAlign.Center)
                if (inputStatusLabel(message, this.connected).length > 0) {
                  Text(inputStatusLabel(message, this.connected)).fontSize(fontCaption(this.baseFont)).fontColor($r('app.color.text_secondary')).width('100%').textAlign(TextAlign.End)
                }
              }.width('86%').alignItems(HorizontalAlign.End)
            }.width('100%')
          } else if (message.kind === 'answer') {
            Column({ space: 8 }) {
              Row() {
                Text('你的回答').fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium)
                Blank()
                Text(String(message.answers.reduce((sum: number, answer: ResolvedAnswer) => sum + answer.values.length, 0)) + ' 项已选')
                  .fontSize(fontCaption(this.baseFont)).fontColor($r('app.color.text_secondary'))
              }.width('100%').alignItems(VerticalAlign.Center)
              ForEach(message.answers, (answer: ResolvedAnswer) => {
                Column({ space: 4 }) {
                  if (answer.header) { Text(answer.header).fontSize(fontCaption(this.baseFont)).fontColor($r('app.color.text_secondary')) }
                  Text(answer.question).fontSize(fontBase(this.baseFont)).copyOption(CopyOptions.LocalDevice)
                  ForEach(answer.values, (value: string, valueIndex: number) => {
                    Row({ space: 6 }) {
                      Text('✓').fontSize(fontCaption(this.baseFont)).fontWeight(FontWeight.Bold).fontColor(Color.White)
                        .width(16).height(16).textAlign(TextAlign.Center).backgroundColor($r('app.color.success')).borderRadius(3)
                      Text(value).copyOption(CopyOptions.LocalDevice).lineHeight(`${Math.round(clampBaseFontSize(this.baseFont) * 1.55)}vp`)
                        .fontSize(fontBase(this.baseFont)).fontColor($r('app.color.text')).layoutWeight(1)
                    }.width('100%').alignItems(VerticalAlign.Top)
                  }, (value: string, valueIndex: number) => String(valueIndex) + value)
                }.alignItems(HorizontalAlign.Start).width('100%')
              }, (answer: ResolvedAnswer) => answer.questionId)
            }.padding(4).width('100%').alignItems(HorizontalAlign.Start)
          } else if (message.kind === 'collapsed') {
            Button(message.expanded ? '收起执行过程' : '展开执行过程', { type: ButtonType.Normal }).width('100%').height(44).fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium).fontColor($r('app.color.primary')).backgroundColor($r('app.color.surface')).onClick(() => this.source.toggleTurn(message.requestId))
          } else if (message.kind === 'activity') {
            Button({ type: ButtonType.Normal }) {
              Row() {
                Text(`☷  ${processTitle(message)}`).fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium).fontColor($r('app.color.text')).layoutWeight(1).textAlign(TextAlign.Start)
                Text('›').fontSize(18).fontColor($r('app.color.text_secondary'))
              }.width('100%').alignItems(VerticalAlign.Center)
            }.width('100%').height(48).padding({ left: 4, right: 4 }).backgroundColor($r('app.color.surface')).borderRadius(14)
              .onClick(() => { this.openActivity(message, -1) })
          } else if (message.kind === 'block') {
            Text('步骤').fontSize(fontCaption(this.baseFont))
          } else if (message.text.trim().length > 0 || message.status === 'streaming' || message.status === 'failed' || message.status === 'cancelled') {
            Column({ space: 2 }) {
              if (message.text.trim().length > 0) {
                MarkdownText({ text: message.text, scrollController: this.scroller }).width('100%')
                this.footer(message)
              }
              if (message.status === 'streaming' && this.connected) { LoadingProgress().width(20).height(20) }
              if (message.status === 'cancelled') {
                Text('已取消')
                  .fontColor($r('app.color.warning')).fontSize(fontCaption(this.baseFont)).fontWeight(FontWeight.Medium)
                  .padding({ left: 8, right: 8, top: 4, bottom: 4 })
                  .backgroundColor($r('app.color.surface_warning'))
                  .borderRadius(999)
              }

              if (message.status === 'failed' && message.error !== null) {
                Text(`Turn 失败：${message.error.message}`)
                  .fontSize(fontCaption(this.baseFont))
                  .fontColor($r('app.color.danger'))
                  .width('100%')
              }
            }
            .padding({ top: 2, bottom: 2 })
            .width('100%')
            .alignItems(HorizontalAlign.Start)
            .backgroundColor(Color.Transparent)
            .borderRadius(12)
          }
          }.width('100%')
          }.padding({ left: 20, right: 20 })
        }, (message: FeedRow, index: number) => feedRenderKey(message, index))
      }
    }
    .id('message-list')
    .width('100%')
    .height('100%')
    .padding({ top: 0 })
    .cachedCount(2)
    .clip(true)
    .onTouch((event: TouchEvent) => this.historyTouch(event))
    .onAreaChange((_previous: Area, current: Area) => { this.viewportHeight = Number(current.height); this.viewportWidth = Number(current.width) })
    .onDidScroll(() => { messageSelection.refresh(); this.updateEdges() })
    .onScrollIndex((start: number) => { this.firstVisible = Math.max(0, start); this.updateEdges() })
    .onReachStart(() => this.updateEdges())
    .onReachEnd(() => this.updateEdges())
    if (!this.atEnd) {
      Row() { this.scrollButton() }.width('100%').justifyContent(FlexAlign.Center)
        .position({ bottom: 4, left: 0 }).hitTestBehavior(HitTestMode.Transparent)
    }
    if (this.loadingEarlier) {
      LoadingProgress().width(24).height(24).color(PRIMARY).margin({ top: 8 })
        .hitTestBehavior(HitTestMode.None).accessibilityText('正在加载更早消息')
    }
    }.width('100%').height('100%')
  }
}

export type ToolDetailLoader = (requestId: string, toolUseId: string) => Promise<ToolDetail>

@Component
struct ToolDetailContent {
  @StorageProp(BASE_FONT_SIZE_KEY) baseFont: number = DEFAULT_BASE_FONT_SIZE
  @Prop @Watch('syncDetail') item: BlockFeedMessage
  @Prop @Watch('syncDetail') result: ToolResultContentBlock | null = null
  @Prop answers: string = ''
  @Prop hideEmpty: boolean = false
  load: ToolDetailLoader = (_requestId: string, _toolUseId: string) => Promise.reject(new Error('请先连接电脑'))
  @State private detail: ToolDetail | null = null
  @State private loading: boolean = false
  @State private error: string = ''
  private generation: number = 0
  private detailKey: string = ''

  @State private copiedKey: string = ''
  private copyResetTimer: number = -1
  aboutToAppear(): void { this.syncDetail() }
  aboutToDisappear(): void { this.generation += 1 }

  private syncDetail(): void {
    const block = this.item.block
    const key = block.kind === 'thinking' ? block.id : JSON.stringify([this.item.requestId, block.toolUseId,
      block.detailAvailable, this.result?.id, this.result?.detailAvailable])
    if (key !== this.detailKey) {
      this.detailKey = key
      this.readDetail()
    }
  }

  private readDetail(): void {
    const generation = ++this.generation
    const block = this.item.block
    this.detail = null
    this.error = ''
    this.loading = false
    if (block.kind === 'thinking' || (block.detailAvailable !== true && this.result?.detailAvailable !== true)) return
    this.loading = true
    this.load(this.item.requestId, block.toolUseId).then((detail: ToolDetail) => {
      if (generation !== this.generation) return
      this.loading = false
      this.detail = detail
    }).catch((error: Error) => {
      if (generation !== this.generation) return
      this.loading = false
      this.error = error.message
      promptAction.showToast({ message: error.message.includes('超时') ? TIMEOUT_MESSAGE : '无法读取工具详情，请检查网络、VPN 或刷新会话' })
    })
  }

  private shell(): boolean { return this.item.block.kind === 'tool_use' && this.item.block.toolName === 'Bash' }
  private input(): string {
    return this.detail?.input ?? (this.item.block.kind === 'tool_use' ? this.item.block.preview ?? '' : '')
  }
  private output(): string {
    return this.detail?.output ?? this.result?.output ?? (this.item.block.kind === 'tool_result' ? this.item.block.output ?? '' : '')
  }

  @Builder
  private code(label: string, text: string, copy: boolean, truncated: boolean): void {
    Row() {
      Text(label).fontSize(fontH2(this.baseFont)).fontWeight(FontWeight.Medium).fontColor($r('app.color.text_secondary')).layoutWeight(1)
      if (copy) {
        Button('复制', { type: ButtonType.Normal }).height(36).fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium)
          .backgroundColor(Color.Transparent).fontColor($r('app.color.primary')).onClick(() => { void copyVisibleText(text) })
      }
    }.width('100%').alignItems(VerticalAlign.Center)
    Column() {
      Text(text).width('100%').fontSize(fontCaption(this.baseFont)).fontFamily('monospace').copyOption(CopyOptions.LocalDevice)
    }.width('100%').alignItems(HorizontalAlign.Start)
      .padding(10).backgroundColor($r('app.color.surface')).borderRadius(8)
    if (truncated) Text('内容过长，已截断，请在电脑端查看完整内容').fontSize(fontCaption(this.baseFont)).fontColor($r('app.color.text_secondary'))
  }

  build() {
    Column({ space: 8 }) {
      if (this.item.block.kind === 'thinking') {
        if (this.item.block.thinking.length > 0) {
          MarkdownText({ text: this.item.block.thinking })
        } else {
          Text('此思考步骤的正文未缓存').fontSize(fontCaption(this.baseFont)).fontColor($r('app.color.text_secondary'))
        }
      } else if (this.loading) {
        Row({ space: 8 }) { LoadingProgress().width(20).height(20); Text('正在从电脑加载工具详情').fontSize(fontCaption(this.baseFont)) }.height(52).alignItems(VerticalAlign.Center)
      } else if (this.error.length > 0) {
        Text(this.error).fontSize(fontCaption(this.baseFont))
        Button('重试').fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium).onClick(() => this.readDetail())
      } else {
        if (this.input().length > 0) this.code(this.shell() ? '命令' : '输入', this.input(), this.shell() && !this.detail?.inputTruncated, this.detail?.inputTruncated === true)
        if (this.answers.length > 0) this.code('已提交的答案', this.answers, false, false)
        if (this.output().length > 0 && this.output().trim() !== this.answers.trim()) this.code('结果', this.output(), this.shell(), this.detail?.outputTruncated === true || this.result?.truncated === true)
        else if (this.answers.length === 0) {
          if (this.result !== null || this.item.block.kind === 'tool_result') Text('工具已返回，结果没有可显示的文本。').fontSize(fontCaption(this.baseFont))
          else if (this.input().length === 0 && !this.hideEmpty) Text('暂无可显示的工具详情').fontSize(fontCaption(this.baseFont))
        }
      }
    }.width('100%').alignItems(HorizontalAlign.Start)
  }
}

@Component
export struct ActivityOverlay {
  @StorageProp(BASE_FONT_SIZE_KEY) baseFont: number = DEFAULT_BASE_FONT_SIZE
  @Prop connected: boolean = true
  @State private folded: string[] = []
  @Link selectedActivity: ActivityFeedGroup | null
  @Link selectedStep: number
  @Prop messages: Array<FeedMessage> = []
  @Prop tasks: Array<SubagentTask> = []
  @Prop debugEnabled: boolean = false
  @Prop pageHeight: number = 720
  @State private expandedTool: string = ''
  load: ToolDetailLoader = (_requestId: string, _toolUseId: string) => Promise.reject(new Error('请先连接电脑'))
  onDebugOpen: () => void = () => {}

  private task(item: BlockFeedMessage): SubagentTask | undefined {
    const block = item.block
    if (block.kind === 'thinking') return undefined
    const task = this.tasks.find((candidate: SubagentTask) =>
      candidate.requestId === item.requestId && candidate.toolUseId === block.toolUseId)
    if (task !== undefined) return task
    if (item.cachedAgentStatus !== undefined) {
      return { requestId: item.requestId, toolUseId: block.toolUseId, status: item.cachedAgentStatus }
    }
    return undefined
  }

  private title(item: BlockFeedMessage): string {
    if (item.block.kind === 'tool_use' && !item.block.titleSummary && !item.block.preview) {
      const summary = this.task(item)?.summary
      if (summary) return `子代理 · ${summary}`
    }
    return blockTitle(item.block, item.requestId, toolNamesByTurn(this.messages))
  }

  private status(item: BlockFeedMessage): string {
    const task = this.task(item)
    if (task !== undefined) {
      if (task.status === 'completed') return '成功'
      if (task.status === 'failed') return '失败'
      if (task.status === 'cancelled') return '已取消'
      return this.connected ? '执行中' : '已中断'
    }
    if (item.block.kind === 'thinking') return ''
    const result = this.result(item)
    if (result !== null) return result.isError ? '失败' : '成功'
    const parent = item.block.parentToolUseId
    const owner = parent === undefined ? undefined : this.tasks.find((candidate: SubagentTask) =>
      candidate.requestId === item.requestId && candidate.toolUseId === parent)
    if (owner !== undefined) return owner.status === 'running' ? (this.connected ? '执行中' : '已中断') : '无结果'
    const status = toolStatusesByTurn(this.messages).get(JSON.stringify([item.requestId, item.block.toolUseId]))
    return status === undefined || status === '进行中' ? (this.connected ? '执行中' : '已中断') : status === '结果未收到' ? '无结果' : status
  }

  private result(item: BlockFeedMessage): ToolResultContentBlock | null {
    const block = item.block
    if (block.kind === 'thinking') return null
    const result = this.messages.find((entry: FeedMessage) =>
      entry.kind === 'block' && entry.requestId === item.requestId && entry.block.kind === 'tool_result' &&
      entry.block.toolUseId === block.toolUseId)
    return result?.kind === 'block' && result.block.kind === 'tool_result' ? result.block : null
  }

  private answers(item: BlockFeedMessage): string {
    if (item.block.kind !== 'tool_use' || item.block.toolClass !== 'builtin' || item.block.toolName !== 'AskUserQuestion') return ''
    const tools = new Set<string>()
    let result = ''
    for (const entry of this.messages) {
      if (entry.requestId !== item.requestId) continue
      if (entry.kind === 'block' && entry.block.kind === 'tool_use' && entry.block.toolName === 'AskUserQuestion') tools.add(entry.block.toolUseId)
      if (entry.kind === 'answer') {
        if (result.length > 0) return ''
        result = entry.answers.map((answer: ResolvedAnswer) => answer.question + '\n' + answer.values.join('、')).join('\n\n')
      }
    }
    return tools.size === 1 ? result : ''
  }

  private children(item: BlockFeedMessage): BlockFeedMessage[] {
    const block = item.block
    if (block.kind !== 'tool_use') return []
    const candidates: BlockFeedMessage[] = []
    for (const message of this.messages) {
      if (message.kind === 'block' && message.requestId === item.requestId && message.block.kind !== 'thinking' &&
        message.block.parentToolUseId === block.toolUseId) candidates.push(message)
    }
    const group: ActivityFeedGroup = { kind: 'activity', requestId: item.requestId, blocks: candidates }
    return visibleSteps(group)
  }

  private isAgent(item: BlockFeedMessage): boolean {
    return item.block.kind === 'tool_use' && (item.block.toolName === 'Agent' || item.block.toolName === 'Task')
  }

  @Builder
  private mark(item: BlockFeedMessage): void {
    if (this.status(item) === '执行中') LoadingProgress().width(18).height(18).color(PRIMARY).accessibilityText('执行中')
    else if (this.status(item).length > 0) {
      Text(this.status(item)).fontSize(fontCaption(this.baseFont)).fontWeight(FontWeight.Medium)
        .fontColor(this.status(item) === '成功' ? $r('app.color.success') : this.status(item) === '失败' ? $r('app.color.danger') : $r('app.color.text_secondary'))
        .backgroundColor(this.status(item) === '成功' ? $r('app.color.badge_success_surface') : this.status(item) === '失败' ? $r('app.color.surface_danger') : $r('app.color.surface_subtle'))
        .borderRadius(12).padding({ left: 8, right: 8, top: 2, bottom: 2 })
    }
  }

  @Builder
  private aiNotice(): void {
    Text('含AI生成内容，工具结果来自电脑执行').fontSize(fontCaption(this.baseFont)).fontColor($r('app.color.text_secondary')).padding(12)
  }

  @Builder
  private steps(group: ActivityFeedGroup) {
    Column() {
      if (visibleSteps(group).length > 1) {
        Row({ space: 6 }) {
          Text(visibleSteps(group).length + ' 个步骤').fontSize(fontCaption(this.baseFont)).layoutWeight(1)
          Image($r('app.media.nav_back')).width(14).height(14)
            .rotate({ angle: this.folded.includes(group.blocks[0].block.id) ? 180 : -90 })
        }.width('100%').height(40).padding({ left: 4, right: 4 }).alignItems(VerticalAlign.Center).onClick(() => {
            const key = group.blocks[0].block.id
            this.folded = this.folded.includes(key) ? this.folded.filter(id => id !== key) : this.folded.concat([key])
          })
      }
      if (group.blocks.length > 0 && !this.folded.includes(group.blocks[0].block.id)) {
        ForEach(visibleSteps(group), (item: BlockFeedMessage, index: number) => {
          StepRow({ title: this.title(item), status: this.status(item), continues: index < group.blocks.length - 1,
            onOpen: () => {
              this.selectedStep = visibleSteps(this.selectedActivity as ActivityFeedGroup).findIndex(step =>
                step.requestId === item.requestId && step.block.id === item.block.id)
              this.expandedTool = ''
            } })
        }, (item: BlockFeedMessage) => JSON.stringify([item.requestId, item.block.id]))
      }
    }.width('100%').padding(10)
      .backgroundColor(visibleSteps(group).length > 1 ? $r('app.color.surface') : Color.Transparent).borderRadius(16)
  }

  @Builder
  private detailPage(item: BlockFeedMessage): void {
    Column() {
      Row({ space: 8 }) {
        Button({ type: ButtonType.Normal }) { Image($r('app.media.nav_back')).width(iconSize(this.baseFont, 1.15)).height(iconSize(this.baseFont, 1.15)) }.width(36).height(36).padding(0).backgroundColor($r('app.color.surface')).borderRadius(18).accessibilityText('返回步骤')
          .onClick(() => {
            if (this.selectedActivity?.direct) this.selectedActivity = null
            this.selectedStep = -1
            this.expandedTool = ''
          })
        Text(this.title(item)).fontSize(fontH1(this.baseFont)).fontWeight(FontWeight.Medium).layoutWeight(1).maxLines(1)
          .wordBreak(WordBreak.BREAK_ALL).textOverflow({ overflow: TextOverflow.Ellipsis })
        this.mark(item)
      }.width('100%').padding({ left: 16, right: 16, top: 8, bottom: 6 }).constraintSize({ minHeight: 64 }).alignItems(VerticalAlign.Center)
      Scroll() {
        Column({ space: 10 }) {
          ToolDetailContent({ item, result: this.result(item), answers: this.answers(item), hideEmpty: this.isAgent(item), load: this.load })
          if (this.isAgent(item)) {
            Text(this.children(item).length > 0 ? `子工具（${this.children(item).length}）` : '子工具')
              .fontSize(fontH2(this.baseFont)).fontWeight(FontWeight.Medium)
            if (this.children(item).length === 0) Text('暂未收到子工具').fontSize(fontCaption(this.baseFont))
            ForEach(this.children(item), (child: BlockFeedMessage) => {
              Column() {
                Button({ type: ButtonType.Normal }) {
                  Row({ space: 8 }) {
                    Text(this.title(child)).fontSize(fontBase(this.baseFont)).layoutWeight(1).textAlign(TextAlign.Start)
                      .maxLines(1).wordBreak(WordBreak.BREAK_ALL).textOverflow({ overflow: TextOverflow.Ellipsis })
                    this.mark(child)
                    Image($r('app.media.nav_back')).width(14).height(14)
                      .rotate({ angle: this.expandedTool === child.block.id ? -90 : 180 })
                  }.width('100%').alignItems(VerticalAlign.Center)
                }.width('100%').constraintSize({ minHeight: 44 }).padding({ left: 10, right: 10 })
                  .backgroundColor(Color.Transparent)
                  .accessibilityDescription(this.expandedTool === child.block.id ? '已展开' : '已收起')
                  .onClick(() => { this.expandedTool = this.expandedTool === child.block.id ? '' : child.block.id })
                if (this.expandedTool === child.block.id) {
                  Column() {
                    ToolDetailContent({ item: child, result: this.result(child), answers: this.answers(child), load: this.load })
                  }.width('100%').padding({ left: 10, right: 10, bottom: 10 })
                }
              }.width('100%').backgroundColor($r('app.color.surface'))
                .border({ width: 1, color: $r('app.color.border'), radius: 10 }).clip(true)
            }, (child: BlockFeedMessage) => child.block.id)
          }
        }.width('100%').padding(14).alignItems(HorizontalAlign.Start)
      }.layoutWeight(1).width('100%').align(Alignment.TopStart)
      this.aiNotice()
    }.width('100%').height('100%').backgroundColor($r('app.color.page_bg'))
      .transition(pageSlide())
  }

  build() {
    Stack({ alignContent: Alignment.Bottom }) {
      if (this.selectedActivity !== null) {
        if (this.selectedStep >= 0 && this.selectedStep < visibleSteps(this.selectedActivity as ActivityFeedGroup).length) {
          this.detailPage(visibleSteps(this.selectedActivity as ActivityFeedGroup)[this.selectedStep])
        } else {
          Column().width('100%').height('100%').backgroundColor($r('app.color.drawer_mask')).onClick(() => { this.selectedActivity = null; this.selectedStep = -1 })
          DragDrawer({ available: this.pageHeight, onClose: () => { this.selectedActivity = null; this.selectedStep = -1 } }) {
            Column() {
              Row({ space: 8 }) {
                Text(processTitle(this.selectedActivity as ActivityFeedGroup)).maxLines(1).wordBreak(WordBreak.BREAK_ALL).textOverflow({ overflow: TextOverflow.Ellipsis }).fontSize(fontH1(this.baseFont)).fontWeight(FontWeight.Medium).layoutWeight(1)
                Button({ type: ButtonType.Normal }) { Image($r('app.media.drawer_close')).width(20).height(20) }
                  .width(40).height(40).padding(0).border({ width: 1, color: $r('app.color.border'), radius: 20 })
                  .backgroundColor($r('app.color.surface')).accessibilityText('关闭步骤')
                  .onClick(() => { this.selectedActivity = null; this.selectedStep = -1 })
              }.width('100%').padding({ left: 20, right: 20, top: 2, bottom: 8 })
              Divider().color($r('app.color.border'))
              Scroll() {
                Column({ space: 12 }) {
                  if (this.selectedActivity?.timeline) {
                    ForEach(this.selectedActivity?.timeline ?? [], (part: ActivityFeedGroup | ClaudeFeedMessage) => {
                      if (part.kind === 'activity') { this.steps(part) }
                      else if (part.text) { MarkdownText({ text: part.text }).width('100%') }
                    }, (part: ActivityFeedGroup | ClaudeFeedMessage, index: number) => feedRenderKey(part, index))
                  } else { this.steps(this.selectedActivity as ActivityFeedGroup) }
                }.width('100%').padding({ left: 20, right: 20, top: 12, bottom: 12 })
              }.width('100%').constraintSize({ maxHeight: this.pageHeight * 0.92 - 84 }).align(Alignment.TopStart)
            }.padding({ bottom: 8 }).width('100%').backgroundColor($r('app.color.drawer')).borderRadius({ topLeft: 24, topRight: 24 })
          }
        }
      }
    }.width('100%').height('100%')
  }
}
