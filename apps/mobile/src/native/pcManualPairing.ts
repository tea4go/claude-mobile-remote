import { bounded, describeNetworkError, isNetworkOffline, networkDeadline, networkLimit, remaining } from '../protocol/networkBudget'
import { CapacitorHttp } from '@capacitor/core'
import { recordConnection } from '../debug/log'
import { validPairingAddress } from './recentPairingAddresses'
import { PCRemoteConnection, type PCAddress, type PCGrant } from '../protocol/pcRemote'

function lookupURL(address: string, protocol: string) {
  const target = address.trim()
  if (!validPairingAddress(target)) throw new Error('请输入有效的电脑 IP')
  const url = new URL(`${protocol === 'wss:' ? 'https:' : 'http:'}//${target}/pc`)
  if (!/\]:\d+$|^[^:]+:\d+$/.test(target)) url.port = '8766'
  return url
}

export function buildPCGrantURL(currentWsUrl: string, address: string): string {
  const current = new URL(currentWsUrl)
  const url = lookupURL(address, current.protocol)
  url.protocol = current.protocol
  url.pathname = current.pathname || '/pc'
  return url.href
}

export async function findPCAddress(address: string, protocol: string, deadline = networkDeadline()): Promise<PCAddress> {
  const url = lookupURL(address, protocol)
  const started = Date.now()
  let limit = networkLimit(3000)
  const log = (code: string, message: string, extra?: { reason?: string; httpStatus?: number }) => recordConnection(message, url.href, Date.now() - started, {
    code, stage: 'http', timeoutMs: limit, online: !isNetworkOffline(), ...extra,
  })
  log('pc_lookup_started', '正在查询电脑服务')
  let response
  try {
    limit = remaining(deadline, networkLimit(3000))
    const task = CapacitorHttp.get({ url: url.href, connectTimeout: limit, readTimeout: limit, disableRedirects: true })
    response = await (deadline === undefined ? task : bounded(task, limit))
  } catch (cause) {
    const timedOut = cause instanceof Error && cause.message.includes('超时')
    log(timedOut ? 'pc_lookup_timeout' : 'pc_lookup_error', timedOut ? '查询电脑服务超时' : '电脑服务查询失败', { reason: describeNetworkError(cause) })
    throw new Error(timedOut ? '电脑连接超时' : '无法连接电脑，请检查网络和 PC 级远程服务')
  }
  let data: unknown = response.data
  if (typeof data === 'string') {
    try { data = JSON.parse(data) } catch { data = null }
  }
  if (response.status !== 200 || !data || typeof data !== 'object' || !('version' in data) ||
      data.version !== 1 || !('pcId' in data) || typeof data.pcId !== 'string' || !data.pcId) {
    log('pc_lookup_invalid', '电脑服务响应无效')
    throw new Error('电脑未返回有效的 PC 级服务信息')
  }
  log('pc_lookup_ok', '已找到电脑服务')
  url.protocol = protocol
  return { pcId: data.pcId, wsUrl: url.href }
}

async function probePairing(address: string, requestId: 'request_pair_code' | 'identify', deadline?: number) {
  const url = lookupURL(address, 'ws:')
  url.protocol = 'ws:'
  return await new Promise<PCAddress & { digits: number }>((resolve, reject) => {
    const limit = remaining(deadline, networkLimit(3000))
    const started = Date.now()
    const socket = new WebSocket(url.href)
    function finish(pcId?: string, timedOut = false) {
      const code = pcId ? 'pc_lookup_ok' : timedOut ? 'pc_lookup_timeout' : 'pc_lookup_error'
      recordConnection(pcId ? '已找到电脑服务' : timedOut ? '查询电脑服务超时' : '电脑服务查询失败',
        url.href, Date.now() - started, {
          code, stage: requestId, timeoutMs: limit, online: !isNetworkOffline(),
          ...(!pcId ? { reason: timedOut ? 'WebSocket 查询电脑服务超时（目标不可达、未连 VPN 或电脑未开启）' : 'WebSocket 查询电脑服务失败或连接被关闭' } : {}),
        })
      clearTimeout(timer)
      socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null
      socket.close()
      if (pcId) resolve({ pcId, wsUrl: url.href, digits: requestId === 'identify' ? 8 : 6 })
      else reject(new Error('无法查询电脑服务'))
    }
    const timer = setTimeout(() => finish(undefined, true), limit)
    socket.onerror = socket.onclose = () => finish()
    socket.onopen = () => {
      try { socket.send(JSON.stringify({ version: 1, requestId, type: requestId })) }
      catch { finish() }
    }
    socket.onmessage = event => {
      try {
        const reply = JSON.parse(event.data)
        finish(reply?.version === 1 && reply.requestId === requestId && !reply.error &&
          typeof reply.data?.pcId === 'string' ? reply.data.pcId : undefined)
      } catch { finish() }
    }
  })
}

export async function findPairingPC(address: string, deadline = networkDeadline()) {
  try {
    return await probePairing(address, 'request_pair_code', deadline)
  } catch {
    try { return { ...await findPCAddress(address, 'ws:', deadline), digits: 8 } }
    catch { return probePairing(address, 'identify', deadline) }
  }
}

export async function verifyPCGrantAddress(grant: PCGrant, address: string): Promise<PCGrant> {
  const deadline = networkDeadline()
  const candidate = await findPCAddress(address, new URL(grant.wsUrl).protocol, deadline)
  if (candidate.pcId !== grant.pcId) throw new Error('该地址属于另一台电脑，请检查 IP')
  const updated = { ...grant, wsUrl: candidate.wsUrl }
  const { connection, grant: verified } = await (deadline === undefined ? PCRemoteConnection.connect(updated) : PCRemoteConnection.connect(updated, undefined, undefined, undefined, undefined, deadline))
  connection.close()
  return verified
}
