import { APP_BUILD_LABEL } from '../common/BuildInfo'
import { SECONDARY } from '../ui/styles'
import { BASE_FONT_SIZE_KEY, DEFAULT_BASE_FONT_SIZE, fontCaption } from '../ui/typography'

@Component
export struct BuildFooter {
  @StorageProp(BASE_FONT_SIZE_KEY) baseFont: number = DEFAULT_BASE_FONT_SIZE

  build() {
    Text(APP_BUILD_LABEL.replace(/ · 构建号 [^·]+/, '')).width('100%').textAlign(TextAlign.Center).fontSize(fontCaption(this.baseFont))
      .fontColor(SECONDARY).padding({ left: 16, right: 16, top: 4, bottom: 8 })
  }
}
