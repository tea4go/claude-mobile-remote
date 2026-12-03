import { CapacitorHttp } from '@capacitor/core'
import { validPairingAddress } from './recentPairingAddresses'
import { PCRemoteConnection, type PCAddress, type PCGrant, type PCInvitation } from '../protocol/pcRemote'

export async function findPCInvitation(address: string, code: string): Promise<PCInvitation> {
  if (!validPairingAddress(address.trim()) || !/^\d{8}$/.test(code)) throw new Error('请输入有效的电脑 IP 和八位验证码')
  return { ...await findPCAddress(address, 'ws:'), code }
}

async function findPCAddress(address: string, protocol: string): Promise<PCAddress> {
  const target = address.trim()
  if (!validPairingAddress(target)) throw new Error('请输入有效的电脑 IP')
  const url = new URL(`${protocol === 'wss:' ? 'https:' : 'http:'}//${target}/pc`)
  if (!/\]:\d+$|^[^:]+:\d+$/.test(target)) url.port = '8766'
  let response
  try {
    response = await CapacitorHttp.get({ url: url.href, connectTimeout: 4000, readTimeout: 4000, disableRedirects: true })
  } catch {
    throw new Error('无法连接电脑，请检查网络和 PC 级远程服务')
  }
  let data: unknown = response.data
  if (typeof data === 'string') {
    try { data = JSON.parse(data) } catch { data = null }
  }
  if (response.status !== 200 || !data || typeof data !== 'object' || !('version' in data) ||
      data.version !== 1 || !('pcId' in data) || typeof data.pcId !== 'string' || !data.pcId) {
    throw new Error('电脑未返回有效的 PC 级服务信息')
  }
  url.protocol = protocol
  return { pcId: data.pcId, wsUrl: url.href }
}

export async function verifyPCGrantAddress(grant: PCGrant, address: string): Promise<PCGrant> {
  const candidate = await findPCAddress(address, new URL(grant.wsUrl).protocol)
  if (candidate.pcId !== grant.pcId) throw new Error('该地址属于另一台电脑，请检查 IP')
  const updated = { ...grant, wsUrl: candidate.wsUrl }
  const { connection, grant: verified } = await PCRemoteConnection.connect(updated)
  connection.close()
  return verified
}
