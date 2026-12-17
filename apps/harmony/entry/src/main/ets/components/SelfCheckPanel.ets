import { BASE_FONT_SIZE_KEY, DEFAULT_BASE_FONT_SIZE, fontBase, fontH2 } from '../ui/typography'

@Component
export struct SelfCheckPanel {
  @StorageProp(BASE_FONT_SIZE_KEY) baseFont: number = DEFAULT_BASE_FONT_SIZE
  @Prop results: string[] = []
  @Prop error: string = ''

  build() {
    Column({ space: 8 }) {
      Text('Self Check')
        .fontSize(fontH2(this.baseFont))
        .fontWeight(FontWeight.Medium)

      if (this.error.length > 0) {
        Text(this.error)
          .fontSize(fontBase(this.baseFont))
          .fontColor($r('app.color.danger'))
      } else if (this.results.length > 0) {
        ForEach(this.results, (item: string) => {
          Text(`- ${item}`)
            .fontSize(fontBase(this.baseFont))
            .width('100%')
        }, (item: string) => item)
      } else {
        Text('- self-check-pending')
          .fontSize(fontBase(this.baseFont))
      }
    }
    .id('self-check-summary')
    .padding(16)
    .width('100%')
    .alignItems(HorizontalAlign.Start)
    .backgroundColor($r('app.color.surface_subtle'))
    .borderRadius(12)
  }
}
