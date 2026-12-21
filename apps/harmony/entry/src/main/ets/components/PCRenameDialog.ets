import { BASE_FONT_SIZE_KEY, DEFAULT_BASE_FONT_SIZE, fontBase, fontH1, fontSub } from '../ui/typography'

@CustomDialog
export struct PCRenameDialog {
  @StorageProp(BASE_FONT_SIZE_KEY) baseFont: number = DEFAULT_BASE_FONT_SIZE
  controller?: CustomDialogController
  @Link title: string
  @Link suggesting: boolean
  @Prop ready: boolean = false
  onSuggest: () => void = () => {}
  onCancel: () => void = () => {}
  onSave: () => void = () => {}
  build() {
    Column({ space: 12 }) {
      Text('重命名会话').fontSize(fontH1(this.baseFont)).fontWeight(FontWeight.Medium)
      Text('请输入会话标题，最多 40 个字符').fontSize(fontSub(this.baseFont)).fontColor($r('app.color.text_secondary'))
      Row({ space: 6 }) {
        TextInput({ text: this.title, placeholder: '输入会话名称' }).layoutWeight(1).maxLength(40).height(42)
          .fontSize(fontBase(this.baseFont)).placeholderFont({ size: fontBase(this.baseFont) })
          .backgroundColor($r('app.color.surface'))
          .border({ width: 1, color: $r('app.color.border'), radius: 10 })
          .onChange((value: string) => { this.title = value })
        Button({ type: ButtonType.Normal }) {
          if (this.suggesting) { LoadingProgress().width(22).height(22) }
          else { Image($r('app.media.autonomy_agent')).width(22).height(22) }
        }.width(42).height(42).padding(0).backgroundColor(Color.Transparent).focusOnTouch(false)
          .enabled(this.ready && !this.suggesting).accessibilityText('生成标题').onClick(() => this.onSuggest())
      }.width('100%')
      Row({ space: 12 }) {
        Button('取消', { type: ButtonType.Normal }).layoutWeight(1).height(42).borderRadius(8)
          .fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium)
          .border({ width: 1, color: $r('app.color.border'), radius: 8 })
          .backgroundColor($r('app.color.surface')).fontColor($r('app.color.text')).onClick(() => this.onCancel())
        Button('保存', { type: ButtonType.Normal }).layoutWeight(1).height(42).borderRadius(8)
          .fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium)
          .backgroundColor($r('app.color.primary_fill')).fontColor($r('app.color.on_primary'))
          .enabled(!!this.title.trim()).onClick(() => this.onSave())
      }.width('100%').margin({ top: 4 })
    }.padding(22).width('86%').backgroundColor($r('app.color.surface')).borderRadius(16)
  }
}

