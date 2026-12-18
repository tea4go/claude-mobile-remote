import { drawerDestination, startsOnDrawerHeader } from '../ui/drawerDrag'

// The grabber and existing title row share the gesture. Body scrolling stays independent.
@Component
export struct DragDrawer {
  @Prop available: number = 720
  onClose: () => void = () => {}
  @BuilderParam content: () => void
  @State private expanded: boolean = false
  @State private liveHeight: number = 0
  @State private dragOffset: number = 0
  private natural: number = 0
  private active: boolean = false
  private startHeight: number = 0

  private reset(): void {
    this.active = false
    this.liveHeight = 0
    this.dragOffset = 0
  }

  build() {
    Column() {
      Row() {
        Column().width(36).height(4).borderRadius(2).backgroundColor($r('app.color.text_secondary')).opacity(0.55)
      }.width('100%').height(20).justifyContent(FlexAlign.Center)
      this.content()
    }.width('100%').height(this.liveHeight || (this.expanded ? this.available * 0.92 : 'auto'))
      .constraintSize({ maxHeight: this.available * 0.92 })
      .backgroundColor($r('app.color.drawer')).borderRadius({ topLeft: 22, topRight: 22 }).clip(true)
      .translate({ y: this.dragOffset })
      .onAreaChange((_old: Area, area: Area) => {
        if (!this.active && !this.expanded) this.natural = Number(area.height)
      })
      .parallelGesture(PanGesture({ direction: PanDirection.Vertical, distance: 6 })
        .onActionStart((event: GestureEvent) => {
          this.active = event.fingerList.length > 0 && startsOnDrawerHeader(event.fingerList[0].localY - event.offsetY)
          this.startHeight = this.expanded ? this.available * 0.92 : this.natural
        })
        .onActionUpdate((event: GestureEvent) => {
          if (!this.active) return
          const next = this.startHeight - event.offsetY
          this.liveHeight = Math.min(this.available * 0.92, Math.max(this.natural, next))
          this.dragOffset = Math.max(0, this.natural - next)
        })
        .onActionCancel(() => this.reset())
        .onActionEnd((event: GestureEvent) => {
          if (!this.active) return
          const destination = drawerDestination(event.offsetY, this.expanded, this.startHeight - this.natural)
          this.expanded = destination === 'expand'
          this.reset()
          if (destination === 'dismiss') this.onClose()
        }))
  }
}
