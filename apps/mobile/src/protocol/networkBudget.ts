import { Capacitor } from '@capacitor/core'

export const isMobilePlatform = () => ['ios', 'android'].includes(Capacitor.getPlatform())
export const networkTimeoutMs = 1500
export const networkLimit = (original: number) => isMobilePlatform() ? Math.min(original, networkTimeoutMs) : original
export const networkDeadline = () => isMobilePlatform() ? Date.now() + networkTimeoutMs : undefined

export function remaining(deadline: number | undefined, original: number) {
  if (deadline === undefined) return original
  const left = deadline - Date.now()
  if (left <= 0) throw new Error('电脑连接超时')
  return Math.min(left, original)
}

export async function bounded<T>(task: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([task, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('电脑连接超时')), ms)
    })])
  } finally { clearTimeout(timer) }
}

export const timeoutMessage = '请求超时'
export const networkToast = (message: string) => message.includes('超时') ? timeoutMessage : message

export function networkReason(cause: unknown) {
  if (cause instanceof Error) {
    if (cause.message.includes('超时') || cause.message === '电脑请求结果未知') return timeoutMessage
    if ('code' in cause && cause.code === 'authorization_failed') return '电脑授权失效，请重新配对'
    if (cause.message === 'Invalid catalog response' || cause.message === '目录响应无效') return '目录响应无效'
    if (cause.message === '电脑请求无法发送') return '连接已断开'
  }
  return '请检查网络、VPN 或电脑服务'
}
