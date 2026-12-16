import type { common, Want } from '@kit.AbilityKit'

class NativeLifecycle {
  context: common.UIAbilityContext | null = null
  debugBack: (() => boolean) | null = null
  onBack: (() => boolean) | null = null
  pcBack: (() => boolean) | null = null
  detailBack: (() => boolean) | null = null
  messageBack: (() => boolean) | null = null
  deviceActive: boolean = false
  onDeviceActive: ((active: boolean) => void) | null = null
  private accountAuthorized: boolean = false
  get foreground(): boolean { return this.deviceActive && this.accountAuthorized }
  pendingSessionId: string = ''
  pendingTopic: string = ''
  pendingPushWant: Want | null = null
  private listeners: Array<() => void> = []
  attach(context: common.UIAbilityContext, want: Want): void { this.context = context; this.open(want) }
  open(want: Want): void {
    const match = /^cmr-push:\/\/notification\/(cmr_[0-9a-f]{32})$/.exec(want.uri ?? '')
    if (match !== null) { this.pendingTopic = match[1]; this.pendingPushWant = want }
    const id = want.parameters?.cmrSessionId
    if (typeof id === 'string' && id.length > 0 && id.length <= 256) this.pendingSessionId = id
    this.emit()
  }
  active(value: boolean): void {
    if (this.deviceActive === value) return
    this.deviceActive = value
    this.accountAuthorized = false
    this.emit()
    this.onDeviceActive?.(value)
  }
  setAccountAuthorized(value: boolean): void {
    if (!this.deviceActive || this.accountAuthorized === value) return
    this.accountAuthorized = value
    this.emit()
  }
  subscribe(listener: () => void): () => void {
    this.listeners.push(listener)
    return () => { this.listeners = this.listeners.filter((item) => item !== listener) }
  }
  private emit(): void { this.listeners.forEach((listener) => listener()) }
}
export const nativeLifecycle = new NativeLifecycle()
