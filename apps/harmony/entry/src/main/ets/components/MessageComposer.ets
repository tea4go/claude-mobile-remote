import { PRIMARY, SECONDARY } from '../ui/styles'
import type { Attachment } from '../protocol/types'
import { utf8Bytes, type ComposerDraft, emptyDraft } from '../session/attachments'
import { messageSelection } from '../ui/messageSelection'
import { BASE_FONT_SIZE_KEY, DEFAULT_BASE_FONT_SIZE, clampBaseFontSize, fontBase, fontCaption } from '../ui/typography'

@Component
export struct MessageComposer {
  @StorageProp(BASE_FONT_SIZE_KEY) baseFont: number = DEFAULT_BASE_FONT_SIZE
  @Prop textOnly: boolean = false
  @Prop @Watch('draftChanged') draft: ComposerDraft = emptyDraft()
  @Prop offline: boolean = false
  @Prop composerEnabled: boolean = false
  @Prop createSessionAvailable: boolean = false
  @Prop createSessionEnabled: boolean = false
  @Prop running: boolean = false
  @Prop cancelEnabled: boolean = false
  @Prop speechActive: boolean = false
  @Prop speechFinishing: boolean = false
  @Prop selecting: boolean = false
  @Prop queueCount: number = 0
  @Prop modelServicesEnabled: boolean = false
  onQueue: () => void = () => {}
  onModelServices: () => void = () => {}
  onPreviewImage: (value: string) => void = () => {}
  onSend: () => void = () => {}
  onDraft: (text: string) => void = () => {}
  onSelect: (kind: string) => void = () => {}
  onRemoveAttachment: (index: number) => void = () => {}
  onClearAttachments: () => void = () => {}
  onSpeech: () => void = () => {}
  onStopSpeech: () => void = () => {}
  onCancelSpeech: () => void = () => {}
  onCancel: () => void = () => {}
  onCreateSession: () => void = () => {}
  @State private textBytes: number = 0
  private countedText: string = ''
  @State private addMenuOpen: boolean = false

  aboutToAppear(): void { this.draftChanged() }
  private draftChanged(): void {
    if (this.countedText !== this.draft.text) {
      this.countedText = this.draft.text
      this.textBytes = utf8Bytes(this.draft.text)
    }
  }
  private chooseAttachment(kind: string): void {
    this.addMenuOpen = false
    if (this.editable() && this.composerEnabled) this.onSelect(kind)
  }
  private blurTimer: number = -1
  aboutToDisappear(): void { clearTimeout(this.blurTimer) }
  private editor: TextAreaController = new TextAreaController()
  @State private focused: boolean = false
  private editable(): boolean { return this.composerEnabled && !this.draft.sending && !this.speechActive && !this.selecting }
  private expanded(): boolean {
    return this.focused || this.draft.text.length > 0 || this.draft.attachments.length > 0 || this.queueCount > 0 || this.speechActive
  }

  @Builder
  private attachment(kind: string, label: string, icon: Resource) {
    Column({ space: 8 }) {
      Image(icon).width(28).height(28).fillColor(PRIMARY)
      Text(label).fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium).fontColor($r('app.color.text'))
    }.layoutWeight(1).padding(16).onClick(() => this.chooseAttachment(kind))
  }

  @Builder
  private attachmentMenu() {
    Row() {
      this.attachment('camera', '相机', $r('app.media.attach_camera'))
      this.attachment('photo', '照片', $r('app.media.attach_photo'))
      this.attachment('file', '文件', $r('app.media.attach_document'))
    }.width('100%').padding({ top: 4, bottom: 8 }).backgroundColor($r('app.color.drawer'))
  }

  build() {
    Column({ space: 6 }) {
      if (this.draft.error.length > 0) { Text(this.draft.error).fontSize(fontCaption(this.baseFont)).fontColor($r('app.color.warning')).width('100%') }
      if (this.draft.attachments.length > 0) {
        Text(`已选 ${this.draft.attachments.length} 个附件（每个最多 4 MiB，合计 8 MiB）`).fontSize(fontCaption(this.baseFont)).fontColor(SECONDARY).width('100%')
        Scroll() {
          Row({ space: 12 }) {
            ForEach(this.draft.attachments, (item: Attachment, index: number) => {
              Column({ space: 3 }) {
                Stack({ alignContent: Alignment.TopEnd }) {
                  if (item.mediaType.startsWith('image/')) {
                    Image(`data:${item.mediaType};base64,${item.data}`).width(76).height(76).objectFit(ImageFit.Cover).borderRadius(8)
                      .onClick(() => this.onPreviewImage(`data:${item.mediaType};base64,${item.data}`))
                  } else {
                    Text(item.name).fontSize(fontCaption(this.baseFont)).maxLines(3).textOverflow({ overflow: TextOverflow.Ellipsis })
                      .width(76).height(76).padding(6).backgroundColor($r('app.color.surface_subtle')).borderRadius(8)
                  }
                  Button('×', { type: ButtonType.Normal }).width(25).height(25).padding(0).fontSize(20).fontColor(Color.White)
                    .backgroundColor('#60656d').border({ width: 2, color: Color.White }).borderRadius(13)
                    .accessibilityText(`移除 ${item.name}`).enabled(this.editable()).onClick(() => this.onRemoveAttachment(index))
                }.width(76).height(76)
                Text(item.name).fontSize(fontCaption(this.baseFont)).fontColor(SECONDARY).maxLines(1).wordBreak(WordBreak.BREAK_ALL).textOverflow({ overflow: TextOverflow.Ellipsis }).width(76)
              }
            }, (item: Attachment, index: number) => `${index}-${item.name}-${item.mediaType}`)
          }.padding({ top: 4, right: 4 })
        }.scrollable(ScrollDirection.Horizontal).width('100%').align(Alignment.Start)
      }
      if (this.speechActive) {
        Text(this.speechFinishing ? '正在识别，请稍候…' : '正在聆听，松开结束').fontSize(fontBase(this.baseFont)).fontColor(PRIMARY).width('100%').textAlign(TextAlign.Center)
      }
      if (this.textBytes > 1024 * 1024) { Text('文本超出 1 MiB 上限').fontColor($r('app.color.danger')).fontSize(fontCaption(this.baseFont)) }
      Stack({ alignContent: this.expanded() ? Alignment.Bottom : Alignment.Center }) {
        TextArea({ controller: this.editor, text: this.draft.text, placeholder: this.offline ? '设备离线，无法继续对话' : this.textOnly ? '输入消息体验模拟回复' : '输入消息或添加附件' })
          .id('send-input').height('auto').constraintSize({ minHeight: this.expanded() ? 60 : 44, maxHeight: 112 })
          .fontSize(fontBase(this.baseFont)).placeholderFont({ size: fontBase(this.baseFont) }).lineHeight(`${Math.round(clampBaseFontSize(this.baseFont) * 1.45)}vp`).fontColor($r('app.color.text'))
          .placeholderColor(this.composerEnabled ? SECONDARY : '#686b72').backgroundColor(Color.Transparent)
          .padding(this.expanded() ? { left: 8, right: 8, top: 10, bottom: 8 } : { left: 8, right: 8, top: 11, bottom: 11 }).enabled(this.editable())
          .margin({ left: this.expanded() || this.textOnly ? 0 : 44, right: this.expanded() || this.textOnly ? 0 : this.running ? 80 : 44, bottom: this.expanded() ? 44 : 0 })
          .onChange((text: string) => this.onDraft(text))
          .onFocus(() => { clearTimeout(this.blurTimer); this.focused = true; messageSelection.close() })
          .onBlur(() => { this.blurTimer = setTimeout(() => { this.focused = false }, 200) })
        Row({ space: 2 }) {
          if (!this.textOnly) {
            Image($r('app.media.composer_microphone')).width(44).height(44).padding(11)
              .opacity(this.composerEnabled && !this.draft.sending && !this.selecting ? 1 : 0.4)
              .accessibilityText('长按语音输入，松开结束').enabled(this.composerEnabled && !this.draft.sending && !this.selecting)
              .gesture(LongPressGesture({ duration: 250 })
                .onAction(() => { if (this.editable()) this.onSpeech() })
                .onActionEnd(() => this.onStopSpeech()).onActionCancel(() => { if (this.speechActive) this.onCancelSpeech() }))
            if (this.queueCount > 0) {
              Button(`☰ ${this.queueCount}`, { type: ButtonType.Normal }).height(40).padding({ left: 4, right: 4 }).fontSize(fontCaption(this.baseFont)).fontWeight(FontWeight.Medium)
                .fontColor(PRIMARY).backgroundColor(Color.Transparent).accessibilityText(`查看排队队列（${this.queueCount}）`).onClick(() => this.onQueue())
            }
            if (this.draft.attachments.length > 0) {
              Button({ type: ButtonType.Normal }) {
                Image($r('app.media.composer_clear')).width(19).height(19)
              }.width(40).height(40).padding(0)
                .backgroundColor(Color.Transparent).accessibilityText('清除所有待发送的图片和附件').enabled(this.editable()).onClick(() => this.onClearAttachments())
            }
          }
          Blank().hitTestBehavior(HitTestMode.None)
          if (this.expanded() && !this.textOnly && this.modelServicesEnabled) {
            Button({ type: ButtonType.Normal }) {
              Image($r('app.media.choose_model')).width(20).height(20)
            }.width(40).height(40).padding(0).borderRadius(20).backgroundColor(Color.Transparent)
              .accessibilityText('模型服务').enabled(this.composerEnabled)
              .onClick(() => { this.editor.stopEditing(); this.onModelServices() })
          }
          if (!this.textOnly) {
            Button({ type: ButtonType.Normal }) {
              Image($r('app.media.composer_paperclip')).width(20).height(20)
            }.width(40).height(44).padding(0).backgroundColor(Color.Transparent).accessibilityText('添加附件')
              .enabled(this.editable()).onClick(() => { this.addMenuOpen = true })
              .bindSheet($$this.addMenuOpen, this.attachmentMenu(), { detents: [SheetSize.FIT_CONTENT, SheetSize.LARGE], showClose: false, dragBar: true, backgroundColor: $r('app.color.drawer'), maskColor: $r('app.color.drawer_mask') })
          }
          if (this.running) {
            Button('■', { type: ButtonType.Normal }).width(32).height(32).padding(0).fontSize(14).fontColor($r('app.color.on_primary'))
              .backgroundColor($r('app.color.primary_fill')).borderRadius(16).accessibilityText('停止当前任务').enabled(this.cancelEnabled).onClick(() => this.onCancel())
          }
          if (this.expanded() && (!this.running || this.draft.text.trim().length > 0 || this.draft.attachments.length > 0)) {
            Button({ type: ButtonType.Normal }) {
              Image($r('app.media.composer_send')).width(20).height(20)
            }.width(32).height(32).padding(0).backgroundColor($r('app.color.primary_fill')).borderRadius(16)
              .accessibilityText(this.draft.sending ? '等待受理' : '发送消息')
              .enabled(this.composerEnabled && this.editable() && this.textBytes <= 1024 * 1024 && (this.draft.text.trim().length > 0 || this.draft.attachments.length > 0))
              .onClick(() => this.onSend())
          }
        }.width('100%').height(44).alignItems(VerticalAlign.Center).hitTestBehavior(HitTestMode.Transparent)
      }.width('100%').padding({ left: 4, right: 8, top: 2, bottom: 2 })
        .backgroundColor(this.composerEnabled ? $r('app.color.surface') : $r('app.color.surface_subtle')).borderRadius(26)
        .shadow(this.composerEnabled ? { radius: 14, color: '#1a000000', offsetY: 3 } : { radius: 0, color: Color.Transparent })
    }.width('100%').alignItems(HorizontalAlign.Start)
  }
}
