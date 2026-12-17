import { BASE_FONT_SIZE_KEY, DEFAULT_BASE_FONT_SIZE, fontBase, iconSize } from '../ui/typography'

@Component
export struct HomeButton {
  @StorageProp(BASE_FONT_SIZE_KEY) baseFont: number = DEFAULT_BASE_FONT_SIZE
  onOpen: () => void = () => {}

  build() {
    Button({ type: ButtonType.Normal }) {
      Row({ space: 5 }) {
        Image($r('app.media.nav_home')).width(iconSize(this.baseFont, 1.05)).height(iconSize(this.baseFont, 1.05))
        Text('首页').fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium).fontColor($r('app.color.text'))
      }.alignItems(VerticalAlign.Center)
    }.height(44).padding({ left: 4, right: 4 }).borderRadius(12).clip(true).stateEffect(false)
      .stateStyles({ normal: { .backgroundColor('#00000000') }, pressed: { .backgroundColor($r('app.color.surface_blue')) } })
      .accessibilityText('返回首页').onClick(() => this.onOpen())
  }
}
