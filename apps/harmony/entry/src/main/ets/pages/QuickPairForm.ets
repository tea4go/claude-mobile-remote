import { widePrimary, wideSecondary } from '../components/WideButton'
import { promptAction } from '@kit.ArkUI'
import { describeNetworkError, isNetworkOffline, LIST_REFRESH_MS, NETWORK_TIMEOUT_MS, networkToast, OFFLINE_MESSAGE, remainingTimeout, TIMEOUT_MESSAGE, withinNetworkTimeout } from '../protocol/networkTimeout'
import { findPairingPC, lookupPC, PCAddress } from '../native/pcLookup'
import { PCConnection } from '../native/pcConnection'
import { pcInvitation, PCInvitation } from '../protocol/pcInvitation'
import { HomeButton } from '../components/HomeButton'
import { DirectoryTags } from '../components/DirectoryTags'
import { PairingInputDialog } from '../components/PairingInputDialog'
import { PAGE_BACKGROUND } from '../ui/styles'
import { pageSlide } from '../ui/transitions'
import { computerAddress, pcConnectionStatus, validComputerIP, type PCGroup, type PCProfile, type PCProbeResult } from '../session/projectGroups'
import { nativeLifecycle } from '../native/lifecycle'
import { webSocket, http } from '@kit.NetworkKit'
import { debugLog } from '../debug/log'
import { pcHealthMessage } from '../session/pcHealth'
import { BusinessError } from '@kit.BasicServicesKit'
import { PRIMARY, SECONDARY } from '../ui/styles'
import { pasteboard } from '@kit.BasicServicesKit'
import { decodePairingPayload } from '../protocol/pairing'
import { BASE_FONT_SIZE_KEY, DEFAULT_BASE_FONT_SIZE, fontBase, fontCaption, fontH1, fontH2, iconSize } from '../ui/typography'

const ACTION_BUTTON_RADIUS = 14

export function validPairAddress(value: string): boolean {
  const match = /^(\[[0-9a-f:]+\]|(?:\d{1,3}\.){3}\d{1,3})(?::([0-9]{1,5}))?$/i.exec(value)
  return match !== null && validComputerIP(match[1]) &&
    (!match[2] || (Number(match[2]) > 0 && Number(match[2]) <= 65535))
}

class QuickPayload {
  code: string = ''
  expiresAt: string = ''
  wsUrl: string = ''
}
class QuickFrame {
  version: number = 1
  type: string = ''
  requestId: string = ''
  payload: QuickPayload = new QuickPayload()
}
@CustomDialog
struct LoadingDialog {
  @StorageProp(BASE_FONT_SIZE_KEY) baseFont: number = DEFAULT_BASE_FONT_SIZE
  controller?: CustomDialogController
  onCancel: () => void = () => {}
  build() {
    Column({ space: 14 }) {
      LoadingProgress().width(36).height(36).color(Color.White)
      Text('正在连接…').fontColor(Color.White).fontSize(fontBase(this.baseFont))
    }.constraintSize({ minWidth: 200 }).padding({ left: 28, right: 28, top: 24, bottom: 24 }).backgroundColor('#cc202020').borderRadius(12).alignItems(HorizontalAlign.Center)
  }
}

@Component
export struct QuickPairForm {
  @StorageProp(BASE_FONT_SIZE_KEY) baseFont: number = DEFAULT_BASE_FONT_SIZE
  @Prop accountAuthorized: boolean = false
  onRequireAccount: (action: () => void) => void = () => {}
  @Prop addressHistory: Array<string> = []
  onHistoryChange: (values: Array<string>) => void = () => {}
  @State private historyOpen: boolean = false
  private addressTop: number = 0
  private addressBottom: number = 0
  private historyDirty: boolean = false
  private historyTimer: number = -1
  private blurTimer: number = -1

  private matchingAddresses(): Array<string> {
    const input = this.ip.trim().toLowerCase()
    return this.addressHistory.filter((address: string) => address.toLowerCase().includes(input))
  }

  private rememberAddress(): void {
    clearTimeout(this.historyTimer)
    const value = this.ip.trim()
    if (this.historyDirty && !this.legacy && validPairAddress(value)) {
      this.historyDirty = false
      this.onHistoryChange([value].concat(this.addressHistory.filter((item: string) =>
        item.toLowerCase() !== value.toLowerCase())).slice(0, 10))
    }
  }

  private updateAddress(value: string): void {
    this.ip = value
    this.historyDirty = true
    this.legacy = ''
    clearTimeout(this.historyTimer)
    this.historyTimer = setTimeout(() => this.rememberAddress(), 1000)
  }

  @Prop profiles: Array<PCProfile> = []
  onSaveComputer: (profile: PCProfile) => Promise<void> = async () => {}
  onRemoveComputer: (key: string) => void = () => {}
  onPCProbeSuccess: (key: string, host: string) => void = () => {}
  onPCProbeFailure: (key: string) => void = () => {}
  @Prop savedComputers: Array<PCInvitation> = []
  onOpenPairedPC: (grant: PCInvitation) => void = () => {}
  @Link editTesting: boolean
  @Link inputFocused: boolean
  @State private editResult: string = ''
  @State private editResultOK: boolean = false
  @State private editedHost: string = ''
  @Prop @Watch('pairingErrorChanged') pairingError: string = ''

  private pairingErrorChanged(): void {
    this.error = this.pairingError
    if (this.error.length > 0) this.clearTestResult()
  }
  @Prop initialEditKey: string = ''
  onInitialEditClose: () => void = () => {}
  @Link editOpen: boolean
  @State private editKey: string = ''
  @State private editName: string = ''
  @State private editIP: string = ''

  private computerHost(computer: PCGroup): string {
    return computerAddress(computer, this.profiles)
  }

  private computerName(computer: PCGroup): string {
    return this.profiles.find((profile: PCProfile) => profile.key === computer.key)?.name ?? computer.label
  }

  @Prop @Watch('refreshOnEntry') computers: Array<PCGroup> = []
  @Prop selectedPC: string = 'all'
  // 首页 PC 列表标题折叠功能暂时关闭，保留原逻辑以便后续恢复。
  // @State private computersCollapsed: boolean = false
  onHome: () => void = () => {}
  @Prop projectPC: string = ''
  @Prop @Watch('showProjectNotice') projectCwd: string = ''
  @State private projectNoticeDismissed: boolean = false

  private showProjectNotice(): void { this.projectNoticeDismissed = false }
  onSelectPC: (key: string) => void = () => {}
  onPair: (text: string, manual?: boolean) => void = () => {}
  onScan: () => void = () => {}
  onDebugActionsTop: (top: number) => void = () => {}
  @Prop @Watch('disabledChanged') disabled: boolean = false
  @State ip: string = ''
  @State code: string = ''
  @State phase: string = 'idle'
  @State error: string = ''
  @State private pressedPC: string = ''
  @State private refreshing: boolean = false
  @Link pendingPCs: string[]
  @Link pcProbes: PCProbeResult[]
  private refreshTimer: number = -1
  private refreshGeneration: number = 0
  private refreshEntryStarted: boolean = false

  private refreshOnEntry(): void {
    if (this.disabled || this.editOpen || !nativeLifecycle.foreground ||
      this.computers.length === 0 || this.probe !== null || this.refreshEntryStarted) return
    this.refreshEntryStarted = true
    this.refreshComputers(false)
  }

  private manualProbe: boolean = false
  private notifyProbeFailure: boolean = true
  private probePending: string[] = []
  private probeFailures: string[] = []
  private probeTotal: number = 0
  private refreshComputers(manual: boolean = true, quiet: boolean = false): void {
    this.manualProbe = manual
    this.notifyProbeFailure = !quiet
    this.probeFailures = []
    clearTimeout(this.refreshTimer)
    const generation = ++this.refreshGeneration
    const keys = this.computers.map((computer: PCGroup) => computer.key)
    this.probeTotal = keys.length
    this.probePending = keys
    this.pendingPCs = manual ? keys.slice() : []
    this.refreshing = manual && keys.length > 0
    if (keys.length === 0) {
      if (manual) promptAction.showToast({ message: '暂无已配对电脑' })
      return
    }
    this.refreshTimer = setTimeout(() => {
      if (generation !== this.refreshGeneration) return
      this.pcProbes = this.pcProbes.filter((probe: PCProbeResult) => !this.probePending.includes(probe.key))
      this.refreshGeneration++
      for (const key of this.probePending.slice()) this.finishPCRefresh(key, TIMEOUT_MESSAGE)
    }, LIST_REFRESH_MS)
    this.computers.forEach((computer: PCGroup) => this.testComputer(computer, generation, quiet))
  }

  private computerStatusColor(computer: PCGroup): string {
    const status = pcConnectionStatus(computer, this.computerHost(computer), this.pcProbes, this.pendingPCs)
    return status === 'connected' ? '#31a577' : status === 'connecting' ? '#e6a23c' : '#d7353e'
  }

  private finishPCRefresh(key: string, reason: string = ''): void {
    if (reason) this.probeFailures.push(reason)
    this.probePending = this.probePending.filter((pending: string) => pending !== key)
    this.pendingPCs = this.pendingPCs.filter((pending: string) => pending !== key)
    if (this.probePending.length > 0) return
    this.refreshing = false
    clearTimeout(this.refreshTimer)
    const failed = this.probeFailures.length
    if (this.notifyProbeFailure && this.probeTotal > 0 && failed === this.probeTotal && !this.disabled) {
      const message = isNetworkOffline() ? OFFLINE_MESSAGE
        : this.probeFailures.some((item: string) => item.includes('超时')) ? TIMEOUT_MESSAGE
        : failed === 1 && this.probeFailures[0].includes('授权') ? '电脑授权失效，请重新配对'
        : failed === 1 ? '无法连接电脑，请检查 VPN 或电脑服务'
        : `${failed} 台电脑连接失败，请检查网络或电脑服务`
      promptAction.showToast({ message })
    }
  }

  @State private testingPC: string = ''
  @State private testResult: string = ''
  @State private resultOpen: boolean = false
  @State private testedHost: string = ''
  @State private testedName: string = ''
  @State private testResultOK: boolean = false
  @State private copyFeedback: string = ''

  private clearTestResult(): void {
    this.testResult = ''
    this.resultOpen = false
    this.copyFeedback = ''
  }

  private dismissAddressInput(): void {
    this.getUIContext().getFocusController().clearFocus()
    this.historyOpen = false
    this.inputFocused = false
  }
  private probe: http.HttpRequest | null = null
  private probeTimeout: number = -1
  private pcListScroller: ListScroller = new ListScroller()

  private cancelProbe(): void {
    clearTimeout(this.probeTimeout)
    const socket = this.probe
    this.probe = null
    this.testingPC = ''
    this.editTesting = false
    socket?.destroy()
  }

  private testComputer(computer: PCGroup, generation: number = 0, quiet: boolean = false): void {
    const silent = generation !== 0
    if (!silent) {
      this.cancelProbe()
      this.dismissAddressInput()
      this.clearTestResult()
      this.error = ''
    }
    const host = this.computerHost(computer)
    if (!host) {
      if (silent) this.finishPCRefresh(computer.key, '缺少电脑地址')
      else promptAction.showToast({ message: '缺少电脑地址' })
      return
    }
    const socket = http.createHttp()
    if (!silent) { this.probe = socket; this.testingPC = computer.key }
    const finish = (result: string, reachable: boolean = false): void => {
      if (silent) {
        socket.destroy()
        if (generation !== this.refreshGeneration) return
      } else {
        if (this.probe !== socket) return
        this.cancelProbe()
      }
      const probe: PCProbeResult = { key: computer.key, host, reachable }
      this.pcProbes = this.pcProbes.filter((item: PCProbeResult) => item.key !== computer.key).concat([probe])
      if (reachable) this.onPCProbeSuccess(computer.key, host)
      else this.onPCProbeFailure(computer.key)
      if (silent) { this.finishPCRefresh(computer.key, reachable ? '' : result); return }
      if (!reachable) promptAction.showToast({ message: networkToast(result) })
      this.testedHost = host
      this.testedName = this.computerName(computer)
      this.testResult = result
      this.testResultOK = reachable
    }
    if (computer.address) {
      const deadline = Date.now() + NETWORK_TIMEOUT_MS
      const runLookup = (retried: boolean): void => {
        const started = Date.now()
        void lookupPC(host, computer.secure, deadline, quiet)
          .then((pc: PCAddress) => finish(pc.pcId === computer.key ? 'PC 探测连接成功' : '该地址属于另一台电脑', pc.pcId === computer.key))
          .catch((cause: Error) => {
            const elapsed = Date.now() - started
            const left = deadline - Date.now()
            const msg = cause.message
            const retryable = !this.manualProbe && silent && !retried && !isNetworkOffline() && elapsed < 1000 && left >= 700 &&
              !msg.includes('超时') && !/^HTTP [0-9]{3}$/.test(msg) && msg !== '电脑身份无效'
            if (retryable) {
              setTimeout(() => {
                if (generation !== this.refreshGeneration) return
                runLookup(true)
              }, 300)
              return
            }
            finish(msg)
          })
      }
      runLookup(false)
      return
    }
    const url = 'http://' + (/^\[.*\]:\d+$|^[^:]+:\d+$/.test(host) ? host : host + ':7330') + '/healthz'
    const started = Date.now()
    withinNetworkTimeout(socket.request(url, { method: http.RequestMethod.GET, connectTimeout: NETWORK_TIMEOUT_MS, readTimeout: NETWORK_TIMEOUT_MS, maxRedirects: 0 }))
      .then((response: http.HttpResponse) => {
        if (!silent && this.probe !== socket) return
        const message = pcHealthMessage(response.responseCode, typeof response.result === 'string' ? response.result : JSON.stringify(response.result))
        const valid = message === 'PC 探测连接成功'
        if (!quiet) {
          debugLog.pcProbe(url, this.computerName(computer), message, valid, {
            stage: 'http', elapsedMs: Date.now() - started, timeoutMs: NETWORK_TIMEOUT_MS, online: !isNetworkOffline(), httpStatus: response.responseCode
          })
        }
        finish(message, valid)
      }).catch((cause: Error) => {
        if (silent || this.probe === socket) {
          const timedOut = cause?.message?.includes('超时') === true
          const toast = isNetworkOffline() ? OFFLINE_MESSAGE : timedOut ? TIMEOUT_MESSAGE : '无法连接电脑，请检查 VPN 或电脑服务'
          if (!quiet) {
            debugLog.pcProbe(url, this.computerName(computer), toast, false, {
              stage: 'http', elapsedMs: Date.now() - started, timeoutMs: NETWORK_TIMEOUT_MS, online: !isNetworkOffline(), timedOut, reason: describeNetworkError(cause?.message || '')
            })
          }
          finish(toast)
        }
      })
  }

  private discovery: number = 0
  private pcAddress: PCAddress | null = null
  @State private pcDigits: number = 6
  private pcCodeDialog = new CustomDialogController({
    builder: PairingInputDialog({ digits: this.pcDigits, value: $code, error: $error, onCancel: () => this.stop(), onVerify: () => {
      const pc = this.pcAddress
      if (!pc || this.code.length !== this.pcDigits) return
      const invitation: PCInvitation = { version: 1, scope: 'pc', pcId: pc.pcId, wsUrl: pc.wsUrl,
        code: this.code, expiresAt: new Date(Date.now() + 120000).toISOString() }
      this.stop()
      this.onPair(JSON.stringify(invitation), true)
    } }), autoCancel: false, customStyle: true
  })
  private legacy: string = ''
  private verifyDialog: CustomDialogController = new CustomDialogController({
    builder: PairingInputDialog({ value: $code, error: $error, onCancel: () => { this.error = ''; this.stop() }, onVerify: () => { this.error = ''; this.verifyDialog.close(); this.phase = 'verifying'; this.loadingDialog.open(); this.send('verify') } }),
    autoCancel: false, customStyle: true
  })
  private loadingDialog: CustomDialogController = new CustomDialogController({ builder: LoadingDialog({ onCancel: () => this.stop() }), autoCancel: false, customStyle: true })
  private socket: webSocket.WebSocket | null = null
  private verifyTimer: number = -1
  private timer: number = -1
  private requestId: string = ''
  private host: string = ''
  private unsubscribe: (() => void) | null = null
  aboutToAppear(): void {
    const initial = this.computers.find((item: PCGroup) => item.key === this.initialEditKey)
    if (initial !== undefined) {
      this.editName = this.computerName(initial); this.editIP = this.computerHost(initial); this.editKey = initial.key; this.editOpen = true
    }
    nativeLifecycle.detailBack = this.editorBack
    this.unsubscribe = nativeLifecycle.subscribe(() => {
      if (!nativeLifecycle.foreground) {
        this.refreshEntryStarted = false
        this.stopRefresh(); this.stop()
      } else this.refreshOnEntry()
    })
  }
  aboutToDisappear(): void { this.inputFocused = false; if (nativeLifecycle.detailBack === this.editorBack) nativeLifecycle.detailBack = null; this.unsubscribe?.(); this.unsubscribe = null; clearTimeout(this.historyTimer); clearTimeout(this.blurTimer); this.stopRefresh(); this.stop() }
  private readonly editorBack: () => boolean = () => {
    if (!this.editOpen) return false
    this.closeEditor()
    return true
  }
  private disabledChanged(): void { if (this.disabled) this.stop(); else this.refreshOnEntry() }
  private stopRefresh(): void {
    this.cancelProbe()
    clearTimeout(this.refreshTimer)
    this.refreshGeneration++
    this.probePending = []
    this.pendingPCs = []
    this.refreshing = false
  }
  private stop(): void {
    clearTimeout(this.verifyTimer)
    this.discovery++
    this.pcAddress = null
    this.pcCodeDialog.close()
    if (this.timer >= 0) clearTimeout(this.timer)
    this.timer = -1
    const socket = this.socket
    this.socket = null
    if (socket !== null) socket.close().catch(() => {})
    this.verifyDialog.close()
    this.loadingDialog.close()
    this.phase = 'idle'
    this.requestId = ''
  }
  private fail(message: string): void {
    this.stop()
    this.clearTestResult()
    const formatted = networkToast(message)
    this.error = formatted
    promptAction.showToast({ message: formatted })
  }
  private send(kind: string): void {
    if (!nativeLifecycle.foreground) return
    if (kind === 'verify') {
      clearTimeout(this.verifyTimer)
      this.verifyTimer = setTimeout(() => this.fail(TIMEOUT_MESSAGE), NETWORK_TIMEOUT_MS)
    }
    const frame = new QuickFrame()
    frame.type = kind
    frame.requestId = this.requestId
    frame.payload.code = kind === 'verify' ? this.code : ''
    const socket = this.socket
    const failed = (): void => {
      if (this.socket === socket) this.fail(kind === 'verify' ? '验证码配对连接已断开，请重新获取验证码' : '已连接电脑，但未能获取验证码。请检查电脑端配对窗口后重试')
    }
    if (!socket) { failed(); return }
    socket.send(JSON.stringify(frame)).then((sent: boolean) => { if (!sent) failed() }).catch(failed)
  }
  private async start(): Promise<void> {
    if (!nativeLifecycle.foreground) return
    this.rememberAddress(); this.dismissAddressInput(); this.clearTestResult()
    this.stop(); this.error = ''; this.code = ''
    if (this.legacy.length > 0) { this.onPair(this.legacy); return }
    const match = /^(\[[0-9a-fA-F:]+\]|(?:\d{1,3}\.){3}\d{1,3})(?::([0-9]{1,5}))?$/.exec(this.ip.trim())
    if (match === null || (!match[1].startsWith('[') && !match[1].split('.').every((v: string) => Number(v) <= 255)) || (match[2] && (Number(match[2]) < 1 || Number(match[2]) > 65535))) { this.fail('请输入有效的 IP 地址或配对信息'); return }
    const deadline = Date.now() + NETWORK_TIMEOUT_MS
    const attempt = this.discovery
    this.phase = 'connecting'
    this.loadingDialog.open()
    if (this.savedComputers.length > 0) {
      try {
        const found = await lookupPC(this.ip.trim(), false, deadline, false)
        if (attempt !== this.discovery) return
        const saved = this.savedComputers.find((item: PCInvitation) => item.pcId === found.pcId && !!item.deviceId && !!item.token)
        if (saved) {
          const candidate: PCInvitation = {
            version: saved.version, scope: saved.scope, pcId: saved.pcId, code: '', expiresAt: '',
            deviceId: saved.deviceId, token: saved.token, pcName: saved.pcName, pcOS: saved.pcOS, wsUrl: found.wsUrl
          }
          const conn = new PCConnection(candidate)
          try {
            const verified = await conn.connect(deadline)
            conn.close()
            if (attempt !== this.discovery) return
            this.loadingDialog.close()
            this.phase = 'idle'
            this.onOpenPairedPC(verified)
            return
          } catch (authCause) {
            conn.close()
            if (attempt !== this.discovery) return
            const authMsg = (authCause as Error).message
            if (authMsg !== 'authorization_failed') {
              this.fail(authMsg === OFFLINE_MESSAGE ? OFFLINE_MESSAGE : authMsg.includes('超时') ? TIMEOUT_MESSAGE : '无法连接电脑，请检查 VPN 或电脑服务')
              return
            }
            // Saved authorization was revoked or rotated; fall through to 6-digit pairing.
          }
        }
      } catch (lookupCause) {
        if (attempt !== this.discovery) return
        const lookupMsg = (lookupCause as Error).message
        if (lookupMsg === OFFLINE_MESSAGE || lookupMsg === TIMEOUT_MESSAGE || remainingTimeout(deadline) <= 0) {
          this.fail(lookupMsg === OFFLINE_MESSAGE ? OFFLINE_MESSAGE : TIMEOUT_MESSAGE)
          return
        }
      }
    }
    try {
      const pc = await findPairingPC(this.ip.trim(), deadline)
      if (attempt !== this.discovery) return
      this.pcDigits = 6
      this.pcAddress = pc
      this.phase = 'code'
      this.loadingDialog.close()
      this.pcCodeDialog.open()
      return
    } catch (cause) {
      if (attempt !== this.discovery) return
      const msg = (cause as Error).message
      if (msg === OFFLINE_MESSAGE || msg === TIMEOUT_MESSAGE || remainingTimeout(deadline) <= 0) {
        this.fail(msg === OFFLINE_MESSAGE ? OFFLINE_MESSAGE : TIMEOUT_MESSAGE)
        return
      }
    }
    this.loadingDialog.close()
    this.host = match[1]
    const socket = webSocket.createWebSocket()
    this.socket = socket; this.phase = 'connecting'; this.loadingDialog.open()
    const address = `${this.host}:${match[2] || '7330'}`
    const unavailable = `连接失败（${address}）。请核对电脑 IP、确认远程服务已开启，并检查手机网络`
    let opened = false
    const interrupted = (): void => {
      if (this.socket !== socket) return
      this.fail(this.requestId.length > 0 ? '验证码配对连接已断开，请重新获取验证码' :
        opened ? '已连接电脑，但未能获取验证码。请检查电脑端配对窗口后重试' : unavailable)
    }
    this.timer = setTimeout(() => {
      if (this.socket !== socket) return
      this.fail(TIMEOUT_MESSAGE)
    }, remainingTimeout(deadline))
    socket.on('open', (err: BusinessError) => {
      if (this.socket !== socket) return
      if (err !== null && err !== undefined) { interrupted(); return }
      opened = true
      this.send('begin')
    })
    socket.on('error', interrupted)
    socket.on('close', interrupted)
    socket.on('message', (_err: BusinessError, value: string | ArrayBuffer) => {
      if (this.socket !== socket) return
      if (typeof value !== 'string') { this.fail('配对响应无效'); return }
      try {
        const frame = JSON.parse(value) as QuickFrame
        if (frame.version !== 1) { this.fail('配对响应无效'); return }
        if (frame.type === 'ready') {
          const ttl = Date.parse(frame.payload.expiresAt) - Date.now()
          if (!frame.requestId || !Number.isFinite(ttl) || ttl <= 0 || ttl > 125000) { this.fail('配对已失效'); return }
          this.requestId = frame.requestId; this.phase = 'code'; this.loadingDialog.close(); this.verifyDialog.open(); clearTimeout(this.timer)
          this.timer = setTimeout(() => this.fail('验证码已过期，请重新连接'), ttl)
        } else if (frame.type === 'paired' && this.requestId.length > 0 && frame.requestId === this.requestId) {
          // Replace only the address host; the existing pairing parser validates all remaining fields.
          frame.payload.wsUrl = frame.payload.wsUrl.replace(/^(wss?:\/\/)(\[[^\]]+\]|[^/:]+)/, `$1${this.host}`)
          const text = JSON.stringify(frame.payload)
          this.stop(); this.onPair(text)
        } else if (frame.type === 'error') {
          clearTimeout(this.verifyTimer)
          if (frame.payload.code === 'invalid_code' || frame.payload.code === 'target_required') {
            this.error = frame.payload.code === 'invalid_code' ? '验证码不正确' : '请先在 PC 选择会话'; promptAction.showToast({ message: this.error }); this.phase = 'code'; this.loadingDialog.close(); this.verifyDialog.open()
          } else this.fail(frame.payload.code === 'busy' ? 'PC 正在处理其他配对，请稍后重试' : '配对已失效，请重试')
        } else this.fail('配对响应无效')
      } catch (_) { this.fail('配对响应无效') }
    })
    socket.connect(`ws://${address}/quick-pair/v1`).then((started: boolean) => { if (!started) interrupted() }).catch(interrupted)
  }
  private async paste(): Promise<void> {
    try {
      const data = await pasteboard.getSystemPasteboard().getData()
      this.acceptInput(data.getPrimaryText() || '')
    } catch (_) { this.fail('无法读取剪贴板，请使用系统粘贴') }
  }
  private acceptInput(text: string): void {
      const value = text.trim()
      try {
        const pc = pcInvitation(value)
        if (pc) { this.legacy = value; this.ip = pc.wsUrl.split('/')[2]; return }
      } catch (_) { this.fail('电脑配对码无效或已过期'); return }
      const parsed = decodePairingPayload(value)
      if (parsed.ok && parsed.payload !== null) {
        const match = /^wss?:\/\/(\[[^\]]+\]|[^/:]+)/.exec(parsed.payload.wsUrl)
        if (match !== null) { this.legacy = value; this.ip = match[1]; return }
      }
      const match = /^(\[[0-9a-fA-F:]+\]|(?:\d{1,3}\.){3}\d{1,3})(?::([0-9]{1,5}))?$/.exec(value)
      if (match !== null && (!match[2] || (Number(match[2]) > 0 && Number(match[2]) <= 65535)) && (match[1].startsWith('[') || match[1].split('.').every((v: string) => Number(v) <= 255))) {
        this.legacy = ''; this.updateAddress(value); return
      }
      this.legacy = ''; this.fail(parsed.error?.code === 'expired' ? '配对凭证已过期，请重新配对' : '请输入有效的 IP 地址或配对信息')
  }
  private testEditedAddress(): void {
    this.dismissAddressInput()
    this.cancelProbe()
    const input = this.editIP.trim()
    if (!validPairAddress(input) && !validComputerIP(input)) return
    const host = validComputerIP(input) && input.includes(':') && !input.startsWith('[') ? '[' + input + ']' : input
    const socket = http.createHttp()
    this.probe = socket
    this.editTesting = true
    this.editResult = ''
    this.copyFeedback = ''
    const computer = this.computers.find((item: PCGroup) => item.key === this.editKey)
    if (computer?.address) {
      const done = (ok: boolean, reason: string = '该地址属于另一台电脑'): void => {
        if (this.probe !== socket) return
        this.cancelProbe()
        this.editedHost = host
        this.editResultOK = ok
        this.editResult = ok ? 'PC 探测连接成功' : reason
        if (!ok) promptAction.showToast({ message: reason })
      }
      void lookupPC(host, computer.secure, Date.now() + NETWORK_TIMEOUT_MS).then((pc: PCAddress) => done(pc.pcId === computer.key)).catch((cause: Error) => done(false, networkToast(cause.message)))
      return
    }
    const url = 'http://' + (/^\[.*\]:\d+$|^[^:]+:\d+$/.test(host) ? host : host + ':7330') + '/healthz'
    const finish = (message: string, ok: boolean): void => {
      if (this.probe !== socket) return
      debugLog.pcProbe(url, this.editName, message, ok)
      this.cancelProbe()
      if (!ok && this.editOpen) promptAction.showToast({ message })
      if (this.editOpen) { this.editedHost = host; this.editResult = message; this.editResultOK = ok }
    }
    withinNetworkTimeout(socket.request(url, { method: http.RequestMethod.GET, connectTimeout: NETWORK_TIMEOUT_MS, readTimeout: NETWORK_TIMEOUT_MS, maxRedirects: 0 }))
      .then((response: http.HttpResponse) => {
        const message = pcHealthMessage(response.responseCode, typeof response.result === 'string' ? response.result : JSON.stringify(response.result))
        finish(message, message === 'PC 探测连接成功')
      }).catch((cause: Error) => finish(cause?.message?.includes('超时') ? TIMEOUT_MESSAGE : '无法连接电脑，请检查 VPN 或电脑服务', false))
  }

  private closeEditor(): void {
    this.cancelProbe()
    this.setEditorOpen(false)
    if (this.initialEditKey.length > 0) this.onInitialEditClose()
  }

  private setEditorOpen(open: boolean): void {
    this.getUIContext().animateTo({ duration: 220, curve: Curve.EaseOut }, () => {
      this.editOpen = open
    })
  }

  @Builder
  private editComputer(): void {
    Column({ space: 10 }) {
      Row() {
        Button({ type: ButtonType.Normal }) {
          Image($r('app.media.nav_back')).width(iconSize(this.baseFont, 1.15)).height(iconSize(this.baseFont, 1.15))
        }.width(36).height(36).padding(0).backgroundColor($r('app.color.surface')).borderRadius(22)
          .accessibilityText('返回').onClick(() => this.closeEditor())
        Text('编辑连接').fontSize(fontH1(this.baseFont)).fontWeight(FontWeight.Medium).layoutWeight(1).textAlign(TextAlign.Center)
        HomeButton({ onOpen: () => { this.closeEditor(); this.onHome() } })
      }.width('100%').height(48).padding({ left: 16, right: 16 }).alignItems(VerticalAlign.Center)
      Column({ space: 8 }) {
        Column() {
          Row({ space: 12 }) {
            Text('名称').fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium)
            TextInput({ text: this.editName, placeholder: '请输入 PC 名称' })
              .layoutWeight(1).height(46).padding(0).backgroundColor(Color.Transparent)
              .textAlign(TextAlign.End).fontSize(fontBase(this.baseFont)).placeholderFont({ size: fontBase(this.baseFont) }).fontColor(SECONDARY).maxLength(255)
              .onChange((value: string) => { this.editName = value; this.editResult = '' }).enabled(!this.editTesting)
          }.width('100%')
          Divider().color($r('app.color.border'))
          Row({ space: 12 }) {
            Text('IP地址').fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium)
            TextInput({ text: this.editIP, placeholder: '请输入 IP 地址' })
              .layoutWeight(1).height(46).padding(0).backgroundColor(Color.Transparent)
              .textAlign(TextAlign.End).fontSize(fontBase(this.baseFont)).placeholderFont({ size: fontBase(this.baseFont) }).fontColor(SECONDARY)
              .onChange((value: string) => { this.editIP = value; this.editResult = '' }).enabled(!this.editTesting)
          }.width('100%')
        }.width('100%').padding({ left: 14, right: 14 }).borderRadius(16)
          .backgroundColor($r('app.color.surface')).border({ width: 1, color: $r('app.color.border') })
        Blank().layoutWeight(1)
        if (this.editResult.length > 0) {
          this.resultCard(this.editResult, this.editedHost, this.editResultOK)
        }
        Button({ type: ButtonType.Normal }) {
          Row({ space: 6 }) {
            Image($r('app.media.test_connect_in_button')).width(iconSize(this.baseFont, 1.1)).height(iconSize(this.baseFont, 1.1))
            Text('测试连接').fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium).fontColor($r('app.color.wide_secondary_text'))
          }.alignItems(VerticalAlign.Center)
        }.width('100%').height(48).borderRadius(ACTION_BUTTON_RADIUS).attributeModifier(wideSecondary)
          .enabled(!this.refreshing && !this.editTesting && (validPairAddress(this.editIP.trim()) || validComputerIP(this.editIP.trim())))
          .onClick(() => this.onRequireAccount(() => this.testEditedAddress()))
          .onAreaChange((_previous: Area, current: Area) => this.onDebugActionsTop(Number(current.globalPosition.y)))
        Button('确认', { type: ButtonType.Normal }).width('100%').height(48).borderRadius(ACTION_BUTTON_RADIUS).fontSize(fontH2(this.baseFont)).attributeModifier(widePrimary)
          .enabled(!this.editTesting && this.editName.trim().length > 0 && (validPairAddress(this.editIP.trim()) || validComputerIP(this.editIP.trim()))).onClick(() => {
            const ip = this.editIP.trim()
            this.editTesting = true
            void this.onSaveComputer({ key: this.editKey, name: this.editName.trim(),
              ip: validComputerIP(ip) && ip.includes(':') && !ip.startsWith('[') ? '[' + ip + ']' : ip }).then(() => this.closeEditor()).catch(() => {
              this.editedHost = ip; this.editResultOK = false; this.editResult = '保存失败，请检查电脑地址格式后重试'
            }).finally(() => { this.editTesting = false })
          })
      }.width('100%').layoutWeight(1).padding({ left: 20, right: 20, bottom: 16 })
    }.width('100%').height('100%').backgroundColor(PAGE_BACKGROUND).transition(pageSlide())
  }

  @Builder
  private computerActions(computer: PCGroup): void {
    Row() {
      Button({ type: ButtonType.Normal }) {
        if (this.testingPC === computer.key) {
          LoadingProgress().width(20).height(20).color(PRIMARY)
        } else {
          Image($r('app.media.test_connect_in_button')).width(20).height(20)
        }
      }.width(54).height('100%').padding(0).borderRadius(0).backgroundColor($r('app.color.surface_subtle'))
        .accessibilityText('测试连接').onClick(() => {
          this.pcListScroller.closeAllSwipeActions()
          if (!this.refreshing && this.testingPC.length === 0) this.onRequireAccount(() => this.testComputer(computer))
        })
      Button({ type: ButtonType.Normal }) {
        Image($r('app.media.pc_action_more')).width(18).height(18)
      }.width(54).height('100%').padding(0).borderRadius(0).backgroundColor('#ff8a30').accessibilityText('编辑电脑').onClick(() => {
        this.stopRefresh()
        this.resultOpen = false
        this.editResult = ''
        this.editName = this.computerName(computer)
        this.editIP = this.computerHost(computer)
        this.editKey = computer.key
        this.setEditorOpen(true)
      })
      Button({ type: ButtonType.Normal }) {
        Image($r('app.media.pc_action_delete')).width(18).height(18)
      }.width(54).height('100%').padding(0).borderRadius(0).backgroundColor('#ff3141').accessibilityText('删除电脑')
        .onClick(() => AlertDialog.show({
          title: '删除本地配对',
          message: '删除后需重新配对此电脑下的会话。',
          primaryButton: { value: '取消', action: () => {} },
          secondaryButton: { value: '删除', action: () => this.onRemoveComputer(computer.key) }
        }))
    }
  }

  private copyIP(host: string): void {
    const data = pasteboard.createData(pasteboard.MIMETYPE_TEXT_PLAIN, host)
    pasteboard.getSystemPasteboard().setData(data).then(() => {
      this.copyFeedback = '已复制'
    }).catch(() => { this.copyFeedback = '复制失败' })
  }

  @Builder
  private resultCard(message: string, host: string, ok: boolean): void {
    Column({ space: 4 }) {
      Text(message).width('100%').fontSize(fontCaption(this.baseFont)).fontWeight(FontWeight.Medium)
        .fontColor(ok ? $r('app.color.success') : $r('app.color.danger'))
      Row({ space: 6 }) {
        Text('IP：' + host).fontSize(fontCaption(this.baseFont)).fontColor(ok ? $r('app.color.success') : $r('app.color.danger'))
          .constraintSize({ maxWidth: '75%' })
        Button({ type: ButtonType.Normal }) { Image($r('app.media.copy')).width(22).height(22) }.padding(0).width(32).height(32).fontSize(fontBase(this.baseFont))
          .fontColor(PRIMARY).backgroundColor(Color.Transparent).accessibilityText('复制 IP')
          .onClick(() => this.copyIP(host))
        if (this.copyFeedback.length > 0) Text(this.copyFeedback).fontSize(fontCaption(this.baseFont)).fontColor(SECONDARY)
      }.width('100%').alignItems(VerticalAlign.Center)
      Text('端口：' + (/:(\d+)$/.exec(host)?.[1] ?? (this.computers.some((pc: PCGroup) => !!pc.address && (pc.key === this.editKey || this.computerHost(pc) === host)) ? '8766' : '7330'))).width('100%').fontSize(fontCaption(this.baseFont)).fontColor(ok ? $r('app.color.success') : $r('app.color.danger'))
    }.width('100%').padding({ left: 16, right: 16, top: 12, bottom: 12 }).borderRadius(15)
      .backgroundColor(ok ? $r('app.color.badge_success_surface') : $r('app.color.surface_danger')).border({ width: 1, color: ok ? $r('app.color.border') : $r('app.color.border') })
  }

  @Builder
  private connectionDetails(): void {
    Column({ space: 16 }) {
      Row({ space: 12 }) {
        Text(this.testedName + ' · 连接测试').fontSize(fontH1(this.baseFont)).fontWeight(FontWeight.Medium)
          .layoutWeight(1).maxLines(1).wordBreak(WordBreak.BREAK_ALL).textOverflow({ overflow: TextOverflow.Ellipsis })
        Button({ type: ButtonType.Normal }) { Image($r('app.media.drawer_close')).width(20).height(20) }
          .accessibilityText('关闭').padding(0).width(36).height(36).borderRadius(18).backgroundColor($r('app.color.surface')).onClick(() => { this.resultOpen = false })
      }.width('100%').alignItems(VerticalAlign.Center)
      Scroll() {
        this.resultCard(this.testResult, this.testedHost, this.testResultOK)
      }.width('100%').constraintSize({ maxHeight: 200 })
    }.width('100%').padding({ left: 16, right: 16, top: 4, bottom: 12 })
  }

  @Builder
  private pairingInput(): void {
    Column({ space: 4 }) {
      Column({ space: 6 }) {
        Row() {
          TextInput({ text: this.ip, placeholder: '请输入IP' }).layoutWeight(1).height(44).backgroundColor($r('app.color.surface'))
            .fontSize(fontBase(this.baseFont)).placeholderFont({ size: fontBase(this.baseFont) })
            .enabled(this.phase === 'idle' && !this.disabled).onChange((value: string) => this.updateAddress(value))
            .onFocus(() => { clearTimeout(this.blurTimer); this.historyOpen = true; this.inputFocused = true })
            .onBlur(() => {
              this.rememberAddress()
              this.inputFocused = false
              this.blurTimer = setTimeout(() => { this.historyOpen = false }, 250)
            })
            .onPaste((value: string, event: PasteEvent) => { event.preventDefault?.(); this.acceptInput(value) })
          PasteButton({ icon: PasteIconStyle.LINES, buttonType: ButtonType.Normal })
            .width(34).height(34).backgroundColor($r('app.color.surface')).iconColor(PRIMARY).enabled(this.phase === 'idle' && !this.disabled)
            .onClick((_event: ClickEvent, result: PasteButtonOnClickResult) => { if (result === PasteButtonOnClickResult.SUCCESS) void this.paste() })
        }.width('100%').padding({ left: 8, right: 8 }).backgroundColor($r('app.color.surface')).border({ width: 1, color: $r('app.color.border') }).borderRadius(15)
        if (this.historyOpen && this.matchingAddresses().length > 0) {
          Column() {
            Scroll() {
              Column() {
                ForEach(this.matchingAddresses(), (address: string) => {
                  Button({ type: ButtonType.Normal }) {
                    Text(address).width('100%').fontSize(fontBase(this.baseFont)).fontColor(PRIMARY)
                  }.width('100%').height(44).padding({ left: 14, right: 14 })
                    .backgroundColor(Color.Transparent).onClick(() => {
                      this.updateAddress(address)
                      this.dismissAddressInput()
                    })
                }, (address: string) => address)
              }.width('100%')
            }.width('100%').constraintSize({ maxHeight: 132 })
            Divider().color($r('app.color.border'))
            Button('清空历史', { type: ButtonType.Normal }).height(44).fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium)
              .fontColor(SECONDARY).backgroundColor(Color.Transparent).onClick(() => {
                clearTimeout(this.historyTimer)
                this.historyDirty = false
                this.onHistoryChange([])
                this.historyOpen = false
              })
          }.width('100%').alignItems(HorizontalAlign.End).borderRadius(12)
            .border({ width: 1, color: $r('app.color.border') }).backgroundColor($r('app.color.surface')).clip(true)
          }
      }.width('100%').margin({ top: 5, bottom: 6 }).onAreaChange((_previous: Area, current: Area) => {
        this.addressTop = Number(current.globalPosition.y)
        this.addressBottom = this.addressTop + Number(current.height)
      })
      if (!this.accountAuthorized) {
        Button({ type: ButtonType.Normal, buttonStyle: ButtonStyleMode.TEXTUAL }) {
          Row({ space: 8 }) {
            Text('使用 AI 会话前需授权华为账号').fontSize(fontCaption(this.baseFont)).fontColor(SECONDARY).layoutWeight(1)
            Text('去登录').fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium).fontColor(PRIMARY)
          }.width('100%').alignItems(VerticalAlign.Center)
        }.width('100%').constraintSize({ minHeight: 44 }).padding({ left: 0, right: 0 })
          .onClick(() => this.onRequireAccount(() => {}))
      }
      Text('请与 PC 配对窗口核对；手机所在网络需要能访问此地址。不同路由器共用宽带不代表设备能够互通。').fontSize(fontCaption(this.baseFont)).fontColor(SECONDARY).width('100%')
    }.width('100%')
  }

  @Builder
  private pairingActions(): void {
    Column({ space: 8 }) {
      Button('连接', { type: ButtonType.Normal }).fontSize(fontH2(this.baseFont)).attributeModifier(widePrimary).width('100%').height(46).borderRadius(ACTION_BUTTON_RADIUS).enabled(!this.disabled && this.phase === 'idle').onClick(() => this.onRequireAccount(() => this.start()))
        .onAreaChange((_previous: Area, current: Area) => this.onDebugActionsTop(Number(current.globalPosition.y)))
      Button({ type: ButtonType.Normal }) {
        Row({ space: 6 }) {
          Image($r('app.media.pair_scan')).width(iconSize(this.baseFont, 1.05)).height(iconSize(this.baseFont, 1.05))
          Text('扫描二维码').fontSize(fontH2(this.baseFont)).fontWeight(FontWeight.Medium).fontColor($r('app.color.wide_secondary_text'))
        }.alignItems(VerticalAlign.Center)
      }.width('100%').height(46)
        .borderRadius(ACTION_BUTTON_RADIUS).attributeModifier(wideSecondary)
        .enabled(!this.disabled && this.phase === 'idle')
        .onClick(() => { this.dismissAddressInput(); this.clearTestResult(); this.error = ''; this.onScan() })
    }.width('100%')
  }

  @Builder
  private computerHeading(): void {
    Row() {
      /* 首页 PC 列表标题折叠功能暂时关闭：
      Button({ type: ButtonType.Normal }) {
        Text('全部电脑').width('100%').textAlign(TextAlign.Start)
          .fontSize(fontH2(this.baseFont)).fontWeight(FontWeight.Medium).fontColor($r('app.color.text'))
      }.layoutWeight(1).height(44).padding(0).borderRadius(0).stateEffect(false)
        .stateStyles({
          normal: { .backgroundColor(Color.Transparent) },
          pressed: { .backgroundColor($r('app.color.surface_blue')) }
        })
        .accessibilityDescription(this.computersCollapsed ? '已收起' : '已展开')
        .onClick(() => { this.computersCollapsed = !this.computersCollapsed })
      if (!this.computersCollapsed) {
      */
      Text('全部电脑').layoutWeight(1).height(44).textAlign(TextAlign.Start)
        .fontSize(fontH2(this.baseFont)).fontWeight(FontWeight.Medium).fontColor($r('app.color.text'))
      Stack() {
        if (!this.refreshing) {
          Button('刷新', { type: ButtonType.Normal }).constraintSize({ minWidth: 48 }).height(44).padding({ left: 8, right: 8 })
            .fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium).fontColor(PRIMARY).borderRadius(12).stateEffect(false)
            .stateStyles({ normal: { .backgroundColor(Color.Transparent) }, pressed: { .backgroundColor($r('app.color.surface_blue')) } })
            .accessibilityText('刷新电脑状态').enabled(this.testingPC.length === 0)
            .onClick(() => this.onRequireAccount(() => this.refreshComputers()))
        }
      }.constraintSize({ minWidth: 48 }).height(44)
      /* } */
    }.width('100%').alignItems(VerticalAlign.Center)
  }

  @Builder
  private pairingFeedback(message: string, result: boolean, warning: boolean): void {
    Row({ space: 8 }) {
      Text(message).layoutWeight(1).fontSize(fontCaption(this.baseFont)).maxLines(3).textOverflow({ overflow: TextOverflow.Ellipsis })
        .fontColor(warning ? $r('app.color.warning') : result && this.testResultOK ? $r('app.color.success') : $r('app.color.danger'))
      if (result) {
        Button('查看详情', { type: ButtonType.Normal }).padding({ left: 6, right: 6 }).height(44).fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium)
          .fontColor(PRIMARY).backgroundColor(Color.Transparent).onClick(() => { this.resultOpen = true })
      }
      Button('×', { type: ButtonType.Normal }).width(44).height(44).padding(0).fontSize(20)
        .fontColor(warning ? $r('app.color.warning') : result && this.testResultOK ? $r('app.color.success') : $r('app.color.danger'))
        .backgroundColor(Color.Transparent).accessibilityText('关闭提示').onClick(() => {
          if (result) this.clearTestResult()
          else if (warning) this.projectNoticeDismissed = true
          else this.error = ''
        })
    }.width('100%').padding({ left: 14, right: 4 }).margin({ bottom: 12 }).alignItems(VerticalAlign.Center).borderRadius(14)
      .backgroundColor(warning ? $r('app.color.surface_warning') : result && this.testResultOK ? $r('app.color.badge_success_surface') : $r('app.color.surface_danger'))
      .border({ width: 1, color: warning ? $r('app.color.border') : result && this.testResultOK ? $r('app.color.border') : $r('app.color.border') })
      .shadow({ radius: 8, color: '#20345326', offsetY: 3 })
  }

  build() {
    Stack({ alignContent: Alignment.Bottom }) {
      if (this.editOpen) {
        this.editComputer()
      } else {
        Column() {
          if (this.computers.length > 0 /* && !this.computersCollapsed */) {
            Refresh({ refreshing: $$this.refreshing }) {
            List({ scroller: this.pcListScroller }) {
              ListItem() { Text('连接 Claude 会话').fontSize(fontH2(this.baseFont)).fontWeight(FontWeight.Medium).width('100%') }.padding({ top: 16, bottom: 12 })
              ListItem() { this.pairingInput() }.padding({ bottom: 10 })
              ListItem() { this.pairingActions() }.padding({ bottom: 24 })
              ListItem() { this.computerHeading() }
              ForEach(this.computers, (computer: PCGroup) => {
                ListItem() {
                  Row({ space: 8 }) {
                    Row({ space: 10 }) {
                      Image($r('app.media.pc_status')).width(26).height(24)
                        .objectFit(ImageFit.Contain)
                        .fillColor(this.computerStatusColor(computer))
                      Column({ space: 3 }) {
                        Row({ space: 6 }) {
                          Text(this.computerName(computer)).fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium)
                            .maxLines(1).wordBreak(WordBreak.BREAK_ALL).textOverflow({ overflow: TextOverflow.Ellipsis }).flexShrink(1)
                          Text(this.computerHost(computer).replace(/^(\[[^\]]+\]|[^:]+):\d+$/, '$1')).fontSize(fontCaption(this.baseFont)).fontColor(SECONDARY)
                            .maxLines(1).flexShrink(0)
                        }.width('100%').constraintSize({ minHeight: 20 }).alignItems(VerticalAlign.Center)
                        if (computer.projects.length > 0) {
                          DirectoryTags({ projects: computer.projects })
                        }
                      }.layoutWeight(1).alignItems(HorizontalAlign.Start)
                    }.layoutWeight(1).constraintSize({ minHeight: 44 }).onTouch((event: TouchEvent) => {
                      if (event.type === TouchType.Down) this.pressedPC = computer.key
                      if (event.type === TouchType.Up || event.type === TouchType.Cancel) this.pressedPC = ''
                    }).onClick(() => this.onSelectPC(computer.key))
                  }.width('100%').padding({ left: 16, right: 16, top: 8, bottom: 8 })
                    .backgroundColor(this.pressedPC === computer.key ? $r('app.color.surface_blue') : Color.Transparent)
                }.swipeAction({ end: this.computerActions(computer) }).border({ width: { top: 1 }, color: $r('app.color.border') }).clip(true)
              }, (computer: PCGroup) => computer.key)
              ListItem() { Divider().color($r('app.color.border')) }
            }.width('100%').height('100%').scrollBar(BarState.Auto)
            }.width('100%').layoutWeight(1).onRefreshing(() => {
              if (this.pendingPCs.length > 0) return
              this.refreshing = false
              if (!this.disabled && this.probe === null) this.onRequireAccount(() => this.refreshComputers())
            })
          } else {
            Text('连接 Claude 会话').fontSize(fontH2(this.baseFont)).fontWeight(FontWeight.Medium).width('100%').margin({ top: 16, bottom: 12 })
            Column({ space: 10 }) {
              this.pairingInput()
              this.pairingActions()
            }.width('100%')
            if (this.computers.length > 0) {
              Blank()
              this.computerHeading()
            }
          }
        }.width('100%').height('100%')
          .onClick((event: ClickEvent) => {
            if (event.windowY < this.addressTop || event.windowY > this.addressBottom) this.dismissAddressInput()
          })
          .onAppear(() => this.refreshOnEntry())
          .bindSheet($$this.resultOpen, this.connectionDetails(), { detents: [SheetSize.FIT_CONTENT, SheetSize.LARGE], showClose: false, dragBar: true, backgroundColor: $r('app.color.drawer'), maskColor: $r('app.color.drawer_mask') })
        if (this.error.length > 0 && this.phase === 'idle') {
          this.pairingFeedback(this.error, false, false)
        } else if (this.testResult.length > 0) {
          this.pairingFeedback(this.testResultOK ? 'PC 探测成功' : 'PC 探测失败', true, false)
        } else if (this.projectCwd.length > 0 && !this.projectNoticeDismissed) {
          this.pairingFeedback('请扫描目标电脑和目录下新会话的配对码：\n' +
            [this.projectPC, this.projectCwd].filter((value: string) => value.length > 0).join('\n'), false, true)
        }
      }
    }.width('100%').layoutWeight(1)
  }
}
