import { BASE_FONT_SIZE_KEY, DEFAULT_BASE_FONT_SIZE, fontBase, fontCaption, fontH1, fontH2 } from '../ui/typography'

@CustomDialog
export struct PairingInputDialog {
  @StorageProp(BASE_FONT_SIZE_KEY) baseFont: number = DEFAULT_BASE_FONT_SIZE
  controller?: CustomDialogController
  @Link value: string
  @Prop digits: number = 6
  @Prop rename: boolean = false
  @Link error: string
  onCancel: () => void = () => {}
  onVerify: () => void = () => {}
  build() {
    Column({ space: 16 }) {
      Text(this.rename ? '重命名会话' : '输入验证码').fontSize(fontH1(this.baseFont)).fontWeight(FontWeight.Medium)
      Text(this.rename ? '请输入本地名称，最多 40 个字符' : (this.digits === 8 ? '请输入 PC 上的八位验证码' : '请输入 PC 上的六位验证码'))
        .fontSize(fontBase(this.baseFont)).fontColor($r('app.color.text'))
      TextInput({ text: this.value, placeholder: this.rename ? '输入会话名称' : (this.digits === 8 ? '请输入八位验证码' : '请输入六位验证码') })
        .fontSize(this.rename ? fontBase(this.baseFont) : fontH2(this.baseFont))
        .placeholderFont({ size: fontBase(this.baseFont) })
        .type(this.rename ? InputType.Normal : InputType.Number).maxLength(this.rename ? 40 : this.digits)
        .defaultFocus(this.rename).selectAll(this.rename)
        .onChange((v: string) => { this.value = this.rename ? v : v.replace(/\D/g, '') }).height(52).width('100%')
      if (this.error.length > 0) {
        Text(this.error).width('100%').padding(12).fontSize(fontCaption(this.baseFont)).fontColor($r('app.color.danger'))
          .backgroundColor($r('app.color.surface_danger')).borderRadius(12)
      }
      Row({ space: 12 }) {
        Button('取消', { type: ButtonType.Normal }).layoutWeight(1).borderRadius(8)
          .fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium)
          .border({ width: 1, color: $r('app.color.border'), radius: 8 })
          .backgroundColor($r('app.color.surface')).fontColor($r('app.color.text')).onClick(() => this.onCancel())
        Button(this.rename ? '保存' : '验证并连接', { type: ButtonType.Normal }).layoutWeight(1)
          .fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium)
          .borderRadius(8).backgroundColor($r('app.color.primary_fill')).fontColor($r('app.color.on_primary')).enabled(this.rename ? this.value.trim().length > 0 : this.value.length === this.digits).onClick(() => this.onVerify())
      }.width('100%')
    }.padding(24).width('90%').backgroundColor($r('app.color.surface')).borderRadius(18)
  }
}
