import { beforeEach, expect, it, vi } from 'vitest'
import { CapacitorHttp } from '@capacitor/core'
import { PCRemoteConnection } from '../protocol/pcRemote'
import { buildPCGrantURL, findPairingPC, findPCAddress, verifyPCGrantAddress } from './pcManualPairing'

vi.mock('@capacitor/core', async original => ({
  ...await original<typeof import('@capacitor/core')>(), CapacitorHttp: { get: vi.fn() },
}))

const get = vi.mocked(CapacitorHttp.get)
beforeEach(() => {
  vi.restoreAllMocks()
  get.mockReset().mockResolvedValue({ status: 200, data: '{"version":1,"pcId":"pc"}', headers: {}, url: '' })
})

it('discovers the default PC endpoint without sending the code over HTTP', async () => {
  expect(await findPCAddress('192.0.2.10', 'ws:')).toEqual({
    wsUrl: 'ws://192.0.2.10:8766/pc', pcId: 'pc',
  })
  expect(get).toHaveBeenCalledWith({
    url: 'http://192.0.2.10:8766/pc', connectTimeout: 3000, readTimeout: 3000, disableRedirects: true,
  })
})

it('rejects malformed input and responses from incompatible endpoints', async () => {
  await expect(findPCAddress('192.0.2.10/pc', 'ws:')).rejects.toThrow('请输入')
  expect(get).not.toHaveBeenCalled()
  get.mockResolvedValue({ status: 200, data: { version: 2, pcId: 'pc' }, headers: {}, url: '' })
  await expect(findPCAddress('[2001:db8::1]:80', 'ws:')).rejects.toThrow('未返回有效')
  expect(get).toHaveBeenCalledWith(expect.objectContaining({ url: 'http://[2001:db8::1]/pc' }))
})

const grant = { pcId: 'pc', wsUrl: 'ws://192.0.2.10:8766/pc', deviceId: 'device', token: 'fixture' }

it('verifies the saved grant at the new address and closes the probe', async () => {
  const close = vi.fn()
  const updated = { ...grant, wsUrl: 'ws://192.0.2.11:9000/pc' }
  const verified = { ...updated, pcName: 'Test Mac' }
  const connect = vi.spyOn(PCRemoteConnection, 'connect').mockResolvedValue({
    connection: { close } as unknown as PCRemoteConnection, grant: verified,
  })
  await expect(verifyPCGrantAddress(grant, '192.0.2.11:9000')).resolves.toEqual(verified)
  expect(connect).toHaveBeenCalledWith(updated)
  expect(close).toHaveBeenCalledOnce()
  expect(grant.wsUrl).toBe('ws://192.0.2.10:8766/pc')
})

it('rejects a different PC before sending the saved authorization', async () => {
  const connect = vi.spyOn(PCRemoteConnection, 'connect')
  get.mockResolvedValue({ status: 200, data: { version: 1, pcId: 'another-pc' }, headers: {}, url: '' })
  await expect(verifyPCGrantAddress(grant, '192.0.2.11')).rejects.toThrow('另一台电脑')
  expect(connect).not.toHaveBeenCalled()
})

it('does not accept the address when the saved authorization is rejected', async () => {
  vi.spyOn(PCRemoteConnection, 'connect').mockRejectedValue(new Error('授权已撤销'))
  await expect(verifyPCGrantAddress(grant, '192.0.2.11')).rejects.toThrow('授权已撤销')
})

it('uses the QR websocket endpoint when HTTP lookup fails', async () => {
  get.mockRejectedValue(new Error('unavailable'))
  const close = vi.fn()
  class Probe {
    onopen?: () => void
    onmessage?: (event: { data: string }) => void
    close = close
    constructor(url: string) {
      expect(url).toBe('ws://192.0.2.10:8766/pc')
      queueMicrotask(() => this.onopen?.())
    }
    send(raw: string) {
      const request = JSON.parse(raw)
      expect(request).toEqual({ version: 1, type: 'request_pair_code', requestId: 'request_pair_code' })
      this.onmessage?.({ data: JSON.stringify({ version: 1, requestId: request.requestId, data: { pcId: 'pc' } }) })
    }
  }
  vi.stubGlobal('WebSocket', Probe)
  try {
    await expect(findPairingPC('192.0.2.10')).resolves.toEqual({ pcId: 'pc', digits: 6, wsUrl: 'ws://192.0.2.10:8766/pc' })
    expect(close).toHaveBeenCalledOnce()
  } finally { vi.unstubAllGlobals() }
})

it('builds updated PC WebSocket URLs locally while preserving protocol and path', () => {
  expect(buildPCGrantURL('ws://192.0.2.10:8766/pc', '192.0.2.20')).toBe('ws://192.0.2.20:8766/pc')
  expect(buildPCGrantURL('ws://192.0.2.10:8766/pc', '192.0.2.20:9999')).toBe('ws://192.0.2.20:9999/pc')
  expect(buildPCGrantURL('wss://192.0.2.10:8766/pc', '192.0.2.20')).toBe('wss://192.0.2.20:8766/pc')
  expect(buildPCGrantURL('ws://192.0.2.10:8766/pc', '[::1]:9000')).toBe('ws://[::1]:9000/pc')
  expect(() => buildPCGrantURL('ws://192.0.2.10:8766/pc', 'bad host')).toThrow('请输入有效的电脑 IP')
})
