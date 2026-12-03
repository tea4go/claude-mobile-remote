import { beforeEach, expect, it, vi } from 'vitest'
import { CapacitorHttp } from '@capacitor/core'
import { PCRemoteConnection } from '../protocol/pcRemote'
import { findPCInvitation, verifyPCGrantAddress } from './pcManualPairing'

vi.mock('@capacitor/core', async original => ({
  ...await original<typeof import('@capacitor/core')>(), CapacitorHttp: { get: vi.fn() },
}))

const get = vi.mocked(CapacitorHttp.get)
beforeEach(() => {
  vi.restoreAllMocks()
  get.mockReset().mockResolvedValue({ status: 200, data: '{"version":1,"pcId":"pc"}', headers: {}, url: '' })
})

it('discovers the default PC endpoint without sending the code over HTTP', async () => {
  expect(await findPCInvitation('192.0.2.10', '01234567')).toEqual({
    wsUrl: 'ws://192.0.2.10:8766/pc', pcId: 'pc', code: '01234567',
  })
  expect(get).toHaveBeenCalledWith({
    url: 'http://192.0.2.10:8766/pc', connectTimeout: 4000, readTimeout: 4000, disableRedirects: true,
  })
})

it('rejects malformed input and responses from incompatible endpoints', async () => {
  await expect(findPCInvitation('192.0.2.10/pc', '01234567')).rejects.toThrow('请输入')
  await expect(findPCInvitation('192.0.2.10', '123456')).rejects.toThrow('请输入')
  expect(get).not.toHaveBeenCalled()
  get.mockResolvedValue({ status: 200, data: { version: 2, pcId: 'pc' }, headers: {}, url: '' })
  await expect(findPCInvitation('[2001:db8::1]:80', '01234567')).rejects.toThrow('未返回有效')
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
