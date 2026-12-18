import { SECONDARY } from '../ui/styles'
import { fitPath, type TextMeasurer } from '../session/pathFit'
import { BASE_FONT_SIZE_KEY, DEFAULT_BASE_FONT_SIZE, fontCaption } from '../ui/typography'

@Component
export struct FittedPath {
  @StorageProp(BASE_FONT_SIZE_KEY) @Watch('fit') baseFont: number = DEFAULT_BASE_FONT_SIZE
  @Prop @Watch('fit') path: string = ''
  @Prop compact: boolean = false
  @Prop fontSize: number = 0
  @State private display: string = ''
  private available: number = 0

  aboutToAppear(): void { this.fit() }

  private resolvedFontSize(): string {
    return this.fontSize > 0 ? `${this.fontSize}vp` : fontCaption(this.baseFont)
  }

  private measure: TextMeasurer = (text: string): number => {
    const width = this.getUIContext().getMeasureUtils().measureText({ textContent: text, fontSize: this.resolvedFontSize() })
    return Math.ceil(this.getUIContext().px2vp(width))
  }

  private fit(): void {
    this.display = this.available > 0 ? fitPath(this.path, this.available, this.measure) : this.path
  }

  build() {
    Row({ space: 5 }) {
      Text(this.display).fontSize(this.resolvedFontSize()).fontColor(SECONDARY).maxLines(1).wordBreak(WordBreak.BREAK_ALL).textOverflow({ overflow: TextOverflow.Ellipsis })
        .flexShrink(1)
      if (this.compact) { Text('›').fontSize(fontCaption(this.baseFont)).fontColor(SECONDARY) }
    }.width('100%').onAreaChange((_previous: Area, current: Area) => {
      const width = Number(current.width) - (this.compact ? this.measure('›') + 5 : 0)
      if (width !== this.available) { this.available = width; this.fit() }
    })
  }
}
