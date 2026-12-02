export interface PCHealthResponse { service?: string; version?: number }
export function pcHealthMessage(status: number, response: string): string {
  if (status !== 200) return `PC 探测连接失败：HTTP ${status}`
  try {
    const body: PCHealthResponse = JSON.parse(response) as PCHealthResponse
    if (body !== null && body.service === 'claude-mobile-remote' && body.version === 1) return 'PC 探测连接成功'
  } catch (_) {}
  return 'PC 探测连接失败：响应不兼容'
}
