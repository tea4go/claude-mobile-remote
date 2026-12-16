@Component
export struct HomeButton {
  onOpen: () => void = () => {}

  build() {
    Button({ type: ButtonType.Normal }) {
      Row({ space: 5 }) {
        Image($r('app.media.nav_home')).width(16).height(17)
        Text('首页').fontSize(14).fontColor($r('app.color.text'))
      }.alignItems(VerticalAlign.Center)
    }.height(44).padding({ left: 4, right: 4 }).borderRadius(12).clip(true).stateEffect(false)
      .stateStyles({ normal: { .backgroundColor('#00000000') }, pressed: { .backgroundColor($r('app.color.surface_blue')) } })
      .accessibilityText('返回首页').onClick(() => this.onOpen())
  }
}
