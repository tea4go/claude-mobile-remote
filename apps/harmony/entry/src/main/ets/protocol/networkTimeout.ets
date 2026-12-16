export const NETWORK_TIMEOUT_MS: number = 2000
export const LIST_REFRESH_MS: number = NETWORK_TIMEOUT_MS

// A connection attempt shares a deadline across sequential requests.
export function remainingTimeout(deadline: number): number {
  return deadline > 0 ? Math.max(0, Math.min(NETWORK_TIMEOUT_MS, deadline - Date.now())) : NETWORK_TIMEOUT_MS
}

export async function withinNetworkTimeout<T>(operation: Promise<T>): Promise<T> {
  let timer: number = -1
  const timeout = new Promise<T>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('网络请求超时')), NETWORK_TIMEOUT_MS)
  })
  try { return await Promise.race([operation, timeout]) }
  finally { clearTimeout(timer) }
}

// Only display known local descriptions. Remote errors may contain private data.
export function networkReason(message: string): string {
  switch (message) {
    case 'timeout':
    case '电脑请求超时':
    case '网络请求超时':
    case '目录验证超时': return '请求超时（2 秒）'
    case '电脑未连接':
    case '电脑连接已断开': return '电脑连接已断开'
    case '电脑请求失败': return '请求发送失败，请检查网络'
    case 'authorization_failed': return '设备授权无效，请重新配对'
    case 'session_read_only': return '会话只读'
    case 'session_deleted': return '会话已删除'
    case 'directory_unavailable': return '目录不可用'
    case 'catalog_unavailable': return '电脑未返回有效目录'
    case '配对失败': return '配对信息无效'
    default: return '电脑未能处理请求，请检查电脑端服务'
  }
}
