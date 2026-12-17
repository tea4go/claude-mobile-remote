import { PRIMARY } from '../ui/styles'
import { pageFade } from '../ui/transitions'
import { BASE_FONT_SIZE_KEY, DEFAULT_BASE_FONT_SIZE, fontBase, fontH1 } from '../ui/typography'

export interface ActionMenuItem {
  title: string
  action: () => void
  danger?: boolean
  enabled?: boolean
}

// Explicit dimensions also keep the preview and device menus visually consistent.
@CustomDialog
export struct ActionMenu {
  @StorageProp(BASE_FONT_SIZE_KEY) baseFont: number = DEFAULT_BASE_FONT_SIZE
  controller?: CustomDialogController
  title: string = '会话操作'
  items: Array<ActionMenuItem> = []
  onClose: () => void = () => {}

  build() {
    Scroll() {
      Column({ space: 8 }) {
        Text(this.title).fontSize(fontH1(this.baseFont)).fontWeight(FontWeight.Medium)
          .fontColor($r('app.color.text')).width('100%').padding({ top: 4, bottom: 12 })
        ForEach(this.items, (item: ActionMenuItem) => {
          Button({ type: ButtonType.Normal }) {
            Text(item.title).fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium).fontColor(item.danger === true ? $r('app.color.danger') : $r('app.color.text'))
              .width('100%').textAlign(TextAlign.Start)
          }.width('100%').constraintSize({ minHeight: 52 }).padding({ left: 16, right: 16, top: 14, bottom: 14 })
            .backgroundColor($r('app.color.surface_subtle')).borderRadius(12).hoverEffect(HoverEffect.Highlight)
            .enabled(item.enabled !== false).onClick(() => { this.onClose(); item.action() })
        }, (item: ActionMenuItem) => item.title)
        Button('关闭', { type: ButtonType.Normal }).width('100%').height(44).fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium)
          .fontColor(PRIMARY).backgroundColor(Color.Transparent).borderRadius(12)
          .hoverEffect(HoverEffect.Highlight).onClick(() => this.onClose())
      }.padding(16).width('100%').alignItems(HorizontalAlign.Start)
    }.constraintSize({ maxHeight: '80%' }).width('92%').align(Alignment.TopStart)
      .backgroundColor($r('app.color.surface')).borderRadius(20).clip(true).margin({ bottom: 12 }).transition(pageFade())
  }
}
