import { authentication, LoginWithHuaweiIDButton, loginComponentManager } from '@kit.AccountKit'
import { preferences } from '@kit.ArkData'
import { BusinessError } from '@kit.BasicServicesKit'
import { nativeLifecycle } from '../native/lifecycle'
import { openAppPrivacyPolicy } from '../native/privacy'
import { SECONDARY } from '../ui/styles'
import { AppShell } from './AppShell'
import { BASE_FONT_SIZE_KEY, DEFAULT_BASE_FONT_SIZE, fontBase, fontCaption, fontH1 } from '../ui/typography'

const ACCOUNT_PREFERENCES = 'cmr_huawei_account'
const ACCOUNT_ID_KEY = 'open_id'

@Entry
@Component
struct Index {
  @StorageProp(BASE_FONT_SIZE_KEY) baseFont: number = DEFAULT_BASE_FONT_SIZE
  @State private authorized: boolean = false
  @State private checking: boolean = true
  @State private feedback: string = ''
  @State private loginRequested: boolean = false
  private alive: boolean = false
  private generation: number = 0
  private pendingAction: (() => void) | null = null
  private saving: boolean = false
  private loginController: loginComponentManager.LoginWithHuaweiIDButtonController =
    new loginComponentManager.LoginWithHuaweiIDButtonController()
  private loginParams: loginComponentManager.LoginWithHuaweiIDButtonParams = {
    style: loginComponentManager.Style.BUTTON_RED
  }

  aboutToAppear(): void {
    this.alive = true
    this.loginController.onClickLoginWithHuaweiIDButton(
      (error: BusinessError, credential: loginComponentManager.HuaweiIDCredential) => {
        if (!this.alive || this.saving) return
        if (error || !credential || credential.openID.length === 0) {
          if (error?.code !== 1001502012) this.feedback = '华为账号登录未完成，请重试'
          return
        }
        void this.saveLogin(credential.openID)
      })
    nativeLifecycle.onDeviceActive = (active: boolean) => {
      if (active) void this.restoreLogin()
      else { this.generation += 1; this.checking = true }
    }
    if (nativeLifecycle.deviceActive) void this.restoreLogin()
  }

  aboutToDisappear(): void {
    this.alive = false
    this.generation += 1
    nativeLifecycle.onDeviceActive = null
    nativeLifecycle.setAccountAuthorized(false)
  }

  private accountPreferences(): Promise<preferences.Preferences> {
    const context = nativeLifecycle.context
    if (context === null) throw new Error('Missing ability context')
    return preferences.getPreferences(context, { name: ACCOUNT_PREFERENCES })
  }

  private async saveLogin(openID: string): Promise<void> {
    this.saving = true
    this.generation += 1
    this.checking = true
    this.feedback = ''
    try {
      const local = await this.accountPreferences()
      await local.put(ACCOUNT_ID_KEY, openID)
      await local.flush()
    } catch {
      if (this.alive) {
        this.checking = false
        this.feedback = '无法保存华为账号登录状态，请重试'
      }
      return
    } finally {
      this.saving = false
    }
    await this.restoreLogin()
  }

  private async restoreLogin(): Promise<void> {
    if (!this.alive || !nativeLifecycle.deviceActive || this.saving) return
    const generation = ++this.generation
    this.checking = true
    let authorized = false
    let feedback = ''
    try {
      const local = await this.accountPreferences()
      const openID = await local.get(ACCOUNT_ID_KEY, '')
      if (typeof openID === 'string' && openID.length > 0) {
        const result = await new authentication.HuaweiIDProvider().getHuaweiIDState({
          idType: authentication.IdType.OPEN_ID,
          idValue: openID
        })
        authorized = result.state === authentication.State.AUTHORIZED
        if (!authorized) feedback = '华为账号授权已失效，请重新登录'
      }
    } catch {
      feedback = '暂时无法核验华为账号，请重试'
    }
    if (!this.alive || generation !== this.generation || !nativeLifecycle.deviceActive) return
    this.authorized = authorized
    this.feedback = feedback
    this.checking = false
    nativeLifecycle.setAccountAuthorized(authorized)
    if (authorized) {
      const action = this.pendingAction
      this.cancelLogin()
      action?.()
    }
  }

  private requireAccount(action: () => void): void {
    if (nativeLifecycle.foreground) {
      action()
      return
    }
    if (this.loginRequested) return
    this.pendingAction = action
    this.loginRequested = true
  }

  private cancelLogin(): void {
    this.pendingAction = null
    this.loginRequested = false
  }

  onBackPress(): boolean {
    if (this.loginRequested) {
      this.cancelLogin()
      return true
    }
    return nativeLifecycle.onBack?.() ?? false
  }

  build() {
    Stack() {
      Column() {
        AppShell({
          accountAuthorized: this.authorized,
          onRequireAccount: (action: () => void) => this.requireAccount(action)
        })
      }.width('100%').height('100%').enabled(!this.loginRequested && !this.checking).visibility(this.authorized && this.checking ? Visibility.Hidden : Visibility.Visible)
      if (this.loginRequested) {
        Scroll() {
          Column() {
            Column({ space: 12 }) {
              Text('华为账号授权').fontSize(fontH1(this.baseFont)).fontWeight(FontWeight.Medium).width('100%')
              Text('使用 AI 会话功能前，请登录并授权华为账号。').fontSize(fontBase(this.baseFont)).width('100%')
              Text('授权后可扫码或输入配对信息，接续电脑上的 Claude 会话。会话访问仍需电脑端配对授权。')
                .fontSize(fontCaption(this.baseFont)).fontColor(SECONDARY).width('100%')
            }.width('100%').alignItems(HorizontalAlign.Start).margin({ top: 32 })
            Blank().layoutWeight(1).constraintSize({ minHeight: 48 })
            Column({ space: 12 }) {
              if (this.feedback.length > 0) {
                Text(this.feedback).fontSize(fontCaption(this.baseFont)).fontColor(SECONDARY).textAlign(TextAlign.Center).width('100%')
              }
              if (this.checking) {
                LoadingProgress().width(28).height(28).accessibilityText('正在核验华为账号')
              } else {
                LoginWithHuaweiIDButton({ params: this.loginParams, controller: this.loginController })
                  .width('100%').height(48)
              }
              Row() {
                if (!this.checking && this.feedback.length > 0) {
                  Button('重试核验', { type: ButtonType.Normal, buttonStyle: ButtonStyleMode.TEXTUAL })
                    .fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium)
                    .onClick(() => { void this.restoreLogin() })
                }
                Button('取消', { type: ButtonType.Normal, buttonStyle: ButtonStyleMode.TEXTUAL })
                  .fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium)
                  .onClick(() => this.cancelLogin())
                Button('隐私政策', { type: ButtonType.Normal, buttonStyle: ButtonStyleMode.TEXTUAL })
                  .fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium)
                  .onClick(async () => {
                    if (!await openAppPrivacyPolicy()) {
                      this.getUIContext().getPromptAction().showToast({ message: '暂时无法打开隐私政策，请稍后重试' })
                    }
                  })
              }.width('100%').justifyContent(FlexAlign.Center)
            }.width('100%').margin({ bottom: 24 })
          }.width('100%').constraintSize({ minHeight: '100%' }).padding({ left: 24, right: 24 })
        }.width('100%').height('100%').align(Alignment.Top)
          .backgroundColor($r('app.color.surface'))
      }
    }.width('100%').height('100%')
  }
}
