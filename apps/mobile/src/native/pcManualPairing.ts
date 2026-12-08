import { CapacitorHttp } from '@capacitor/core'
import { recordConnection } from '../debug/log'
import { validPairingAddress } from './recentPairingAddresses'
import { PCRemoteConnection, pcProbeTimeoutMs, type PCAddress, type PCGrant } from '../protocol/pcRemote'

function lookupURL(address: string, protocol: string) {
  const target = address.trim()
  if (!validPairingAddress(target)) throw new Error('请输入有效的电脑 IP')
  const url = new URL(`${protocol === 'wss:' ? 'https:' : 'http:'}//${target}/pc`)
  if (!/\]:\d+$|^[^:]+:\d+$/.test(target)) url.port = '8766'
  return url
}

export async function findPCAddress(address: string, protocol: string): Promise<PCAddress> {
  const url = lookupURL(address, protocol)
  const started = Date.now()
  const log = (code: string, message: string) => recordConnection(message, url.href, Date.now() - started, { code, stage: 'http' })
  log('pc_lookup_started', '正在查询电脑服务')
  let response
  try {
    response = await CapacitorHttp.get({ url: url.href, connectTimeout: pcProbeTimeoutMs, readTimeout: pcProbeTimeoutMs, disableRedirects: true })
  } catch {
    log('pc_lookup_error', '电脑服务查询失败')
    throw new Error('无法连接电脑，请检查网络和 PC 级远程服务')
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

async function probePairing(address: string, requestId: 'request_pair_code' | 'identify') {
  const url = lookupURL(address, 'ws:')
  url.protocol = 'ws:'
  return await new Promise<PCAddress & { digits: number }>((resolve, reject) => {
    const socket = new WebSocket(url.href)
    function finish(pcId?: string) {
      clearTimeout(timer)
      socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null
      socket.close()
      if (pcId) resolve({ pcId, wsUrl: url.href, digits: requestId === 'identify' ? 8 : 6 })
      else reject(new Error('无法查询电脑服务'))
    }
    const timer = setTimeout(() => finish(), pcProbeTimeoutMs)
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

export async function findPairingPC(address: string) {
  try {
    return await probePairing(address, 'request_pair_code')
  } catch {
    try { return { ...await findPCAddress(address, 'ws:'), digits: 8 } }
    catch { return probePairing(address, 'identify') }
  }
}

export async function verifyPCGrantAddress(grant: PCGrant, address: string): Promise<PCGrant> {
  const candidate = await findPCAddress(address, new URL(grant.wsUrl).protocol)
  if (candidate.pcId !== grant.pcId) throw new Error('该地址属于另一台电脑，请检查 IP')
  const updated = { ...grant, wsUrl: candidate.wsUrl }
  const { connection, grant: verified } = await PCRemoteConnection.connect(updated)
  connection.close()
  return verified
}
