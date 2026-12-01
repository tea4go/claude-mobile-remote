import { abilityAccessCtrl, common } from '@kit.AbilityKit'
import { speechRecognizer } from '@kit.CoreSpeechKit'
import { BusinessError } from '@kit.BasicServicesKit'

// Audio and recognition are bound to one draft generation; late callbacks cannot edit another Session.
export class SpeechDraft {
  private engine: speechRecognizer.SpeechRecognitionEngine | null = null
  private generation: number = 0
  private sessionId: string = ''
  private timer: number = -1
  private listener: ((text: string, active: boolean, error: string) => void) | null = null
  private text: string = ''
  private finishing: boolean = false
  async start(context: common.UIAbilityContext, listener: (text: string, active: boolean, error: string) => void): Promise<void> {
    const cancelling = this.cancel()
    const generation = this.generation
    await cancelling
    if (generation !== this.generation) return
    this.listener = listener; this.text = ''; this.finishing = false
    listener('', true, '')
    let startupError = '无法获取麦克风授权状态，请重试'
    try {
      const permission = await abilityAccessCtrl.createAtManager().requestPermissionsFromUser(context, ['ohos.permission.MICROPHONE'])
      if (generation !== this.generation) return
      if (permission.authResults[0] !== abilityAccessCtrl.GrantStatus.PERMISSION_GRANTED) {
        await this.complete('麦克风权限未获授权，请在系统设置中允许麦克风访问')
        return
      }
      startupError = '无法启动系统语音识别，请检查设备语音服务'
      const engine = await speechRecognizer.createEngine({ language: 'zh-CN', online: 1 })
      if (generation !== this.generation) { engine.shutdown(); return }
      this.engine = engine
      this.sessionId = 'cmr-speech-' + generation + '-' + Date.now()
      const id = this.sessionId
      const callbacks: speechRecognizer.RecognitionListener = {
        onStart: (_id: string, _message: string) => {},
        onEvent: (_id: string, _code: number, _message: string) => {},
        onResult: (_id: string, result: speechRecognizer.SpeechRecognitionResult) => {
          if (generation !== this.generation) return
          this.text = result.result
          this.listener?.(this.text, true, '')
          if (result.isLast) void this.complete('')
        },
        onComplete: (_id: string, _message: string) => { if (generation === this.generation) void this.complete('') },
        onError: (_id: string, code: number, _message: string) => {
          if (generation === this.generation) void this.complete(`系统语音识别失败（${code}）`)
        },
      }
      engine.setListener(callbacks)
      // In recording mode the speech engine owns the microphone.
      engine.startListening({ sessionId: id,
        audioInfo: { audioType: 'pcm', sampleRate: 16000, soundChannel: 1, sampleBit: 16 },
        extraParams: { recognitionMode: 0, vadBegin: 5000, vadEnd: 3000, maxAudioDuration: 60000 } })
      if (generation !== this.generation) return
      this.timer = setTimeout(() => { void this.stop() }, 60000)
    } catch (error) {
      const code = (error as BusinessError)?.code
      if (generation === this.generation) {
        await this.complete(typeof code === 'number' ? `${startupError}（${code}）` : startupError)
      }
    }
  }
  async stop(): Promise<void> {
    if (this.finishing) return
    this.finishing = true
    if (this.engine === null) { await this.cancel(); return }
    if (this.timer >= 0) clearTimeout(this.timer)
    try { this.engine?.finish(this.sessionId) } catch (_) { await this.complete('语音识别停止失败') }
    if (this.engine !== null) this.timer = setTimeout(() => { void this.complete('') }, 5000)
  }
  async cancel(): Promise<void> {
    this.listener?.('', false, '')
    this.listener = null
    await this.release()
  }
  private async complete(error: string): Promise<void> {
    const listener = this.listener; this.listener = null
    const text = this.text
    const releasing = this.release()
    const generation = this.generation
    await releasing
    if (generation === this.generation) listener?.(text, false, error)
  }
  private async release(): Promise<void> {
    this.generation += 1
    if (this.timer >= 0) clearTimeout(this.timer)
    this.timer = -1
    this.finishing = false
    const engine = this.engine; this.engine = null
    try { engine?.cancel(this.sessionId) } catch (_) {}
    try { engine?.shutdown() } catch (_) {}
  }
}
