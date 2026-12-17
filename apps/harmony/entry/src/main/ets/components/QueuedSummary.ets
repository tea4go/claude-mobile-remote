import type { QueuedRequest } from '../protocol/types'
import { PRIMARY } from '../ui/styles'
import { BASE_FONT_SIZE_KEY, DEFAULT_BASE_FONT_SIZE, fontBase, fontCaption } from '../ui/typography'

@Component
export struct QueuedSummary {
  @StorageProp(BASE_FONT_SIZE_KEY) baseFont: number = DEFAULT_BASE_FONT_SIZE
  @Prop queuedRequests: QueuedRequest[] = []
  @Prop cancelAllowed: boolean = false
  @Prop steerAllowed: boolean = false
  onCancelQueued: (requestId: string) => void = () => {}
  onSteerQueued: (requestId: string) => void = () => {}

  build() {
    Column({ space: 8 }) {
      ForEach(this.queuedRequests, (item: QueuedRequest, index: number) => {
        Column({ space: 6 }) {
          Text(`${index + 1} · ${item.source === 'terminal' ? '电脑端' : '手机端'}`).fontSize(fontCaption(this.baseFont)).fontColor($r('app.color.text_secondary')).width('100%')
          Text(item.preview).fontSize(fontBase(this.baseFont)).maxLines(3).textOverflow({ overflow: TextOverflow.Ellipsis }).width('100%')
          Row() {
            Blank()
            if (this.steerAllowed) {
              Button('引导', { type: ButtonType.Normal }).height(44).fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium).fontColor(PRIMARY).backgroundColor(Color.Transparent)
                .enabled(this.cancelAllowed).onClick(() => this.onSteerQueued(item.requestId))
            }
            Button('取消排队', { type: ButtonType.Normal }).height(44).fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium).fontColor($r('app.color.danger')).backgroundColor(Color.Transparent)
              .enabled(this.cancelAllowed).onClick(() => this.onCancelQueued(item.requestId))
          }.width('100%')
        }.padding(12).width('100%').backgroundColor($r('app.color.surface_selected')).borderRadius(12)
      }, (item: QueuedRequest) => item.requestId)
    }.id('queue-summary').width('100%').alignItems(HorizontalAlign.Start)
  }
}
