// Only stacked full-width actions use these styles. Keep compact and destructive controls independent.
class WideButtonStyle implements AttributeModifier<ButtonAttribute> {
  private readonly primary: boolean

  constructor(primary: boolean) {
    this.primary = primary
  }

  applyNormalAttribute(button: ButtonAttribute): void {
    button.stateEffect(false).scale({ x: 1, y: 1 })
    if (this.primary) {
      button.fontWeight(600).fontColor($r('app.color.wide_text'))
        .backgroundColor($r('app.color.wide_fill'))
        .borderWidth(1.5).borderColor($r('app.color.wide_border'))
        .shadow({ radius: 8, offsetY: 2, color: $r('app.color.wide_shadow') })
    } else {
      button.fontWeight(FontWeight.Medium).fontColor($r('app.color.wide_secondary_text'))
        .backgroundColor(Color.Transparent)
        .borderWidth(1.5).borderColor($r('app.color.wide_secondary_border'))
    }
  }

  applyPressedAttribute(button: ButtonAttribute): void {
    button.backgroundColor(this.primary ? $r('app.color.wide_pressed') : $r('app.color.wide_secondary_pressed'))
      .scale({ x: 0.99, y: 0.99 })
  }
}

export const widePrimary = new WideButtonStyle(true)
export const wideSecondary = new WideButtonStyle(false)
