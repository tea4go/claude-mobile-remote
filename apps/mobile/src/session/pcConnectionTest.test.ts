import { afterEach, expect, test, vi } from 'vitest'
import { pingPCService, testPCConnection } from './pcConnectionTest'
import { Capacitor, CapacitorHttp } from '@capacitor/core'
vi.mock('@capacitor/core', async (original) => ({ ...await original<typeof import('@capacitor/core')>(), CapacitorHttp: { get: vi.fn() } }))
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers() })
test('使用 HTTP 固定入口并核对服务标识，不发送凭证', async () => {
  const fetcher = vi.fn(async () => ({ status: 200, json: async () => ({ service: 'claude-mobile-remote', version: 1 }) }))
  vi.stubGlobal('fetch', fetcher)
  expect(await testPCConnection('10.0.0.2', new AbortController().signal)).toMatchObject({ ok: true })
  expect(fetcher).toHaveBeenCalledWith('http://10.0.0.2:7330/healthz', expect.objectContaining({ cache: 'no-store' }))
})
test('旧服务或其他服务不能误报在线', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ status: 200, json: async () => ({ service: 'other', version: 1 }) })))
  expect(await testPCConnection('10.0.0.2', new AbortController().signal)).toMatchObject({ ok: false, message: expect.stringContaining('兼容') })
})
test('取消及超时不等待迟到的网络结果', async () => {
  vi.useFakeTimers(); vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})))
  const controller = new AbortController()
  const cancelled = testPCConnection('10.0.0.2', controller.signal); controller.abort()
  expect(await cancelled).toMatchObject({ message: '测试已取消' })
  const timed = testPCConnection('10.0.0.2', new AbortController().signal)
  await vi.advanceTimersByTimeAsync(3000)
  expect(await timed).toMatchObject({ ok: false, message: expect.stringContaining('超时') })
})

test('原生平台使用 Capacitor HTTP，传递超时并校验响应', async () => {
  vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true)
  const get = vi.spyOn(CapacitorHttp, 'get').mockResolvedValue({ status: 200, data: { service: 'claude-mobile-remote', version: 1 }, headers: {}, url: '' })
  expect(await testPCConnection('10.0.0.2', new AbortController().signal)).toMatchObject({ ok: true })
  expect(get).toHaveBeenCalledWith(expect.objectContaining({ url: 'http://10.0.0.2:7330/healthz', connectTimeout: 3000, readTimeout: 3000 }))
})

test('区分 HTTP 状态和网络异常，不记录异常原文', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ status: 404 })))
  expect(await testPCConnection('10.0.0.2', new AbortController().signal)).toMatchObject({ reason: 'http_status', httpStatus: 404, message: expect.stringContaining('HTTP 404') })
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('secret-token') }))
  const failure = await testPCConnection('10.0.0.2', new AbortController().signal)
  expect(failure.reason).toBe('network_error')
  expect(failure.message).not.toContain('secret-token')
})

test.each(['ios', 'android'])('%s 原生 HTTP 卡住时 1.5 秒结束探测', async os => {
  vi.useFakeTimers()
  vi.spyOn(Capacitor, 'getPlatform').mockReturnValue(os)
  vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true)
  vi.mocked(CapacitorHttp.get).mockImplementation(() => new Promise(() => {}))
  const task = testPCConnection('192.0.2.1', new AbortController().signal)
  await vi.advanceTimersByTimeAsync(1500)
  expect(await task).toMatchObject({ reason: 'timeout', message: '连接超时，请检查网络、VPN 或电脑服务' })
})

test('pingPCService 通过 HTTP GET /pc 校验 pcId 与版本，服务关闭或 pcId 不匹配返回失败', async () => {
  const fetcher = vi.fn()
    .mockResolvedValueOnce({ status: 200, json: async () => ({ pcId: 'pc-1', version: 1 }) })
    .mockResolvedValueOnce({ status: 200, json: async () => ({ pcId: 'other-pc', version: 1 }) })
    .mockResolvedValueOnce({ status: 503 })
  vi.stubGlobal('fetch', fetcher)
  expect(await pingPCService('ws://10.0.0.2:8766/pc', 'pc-1', new AbortController().signal)).toMatchObject({ ok: true, port: '8766' })
  expect(fetcher).toHaveBeenCalledWith('http://10.0.0.2:8766/pc', expect.objectContaining({ cache: 'no-store' }))
  expect(await pingPCService('ws://10.0.0.2:8766/pc', 'pc-1', new AbortController().signal)).toMatchObject({ ok: false, reason: 'invalid_response' })
  expect(await pingPCService('ws://10.0.0.2:8766/pc', 'pc-1', new AbortController().signal)).toMatchObject({ ok: false, reason: 'http_status', httpStatus: 503 })
})
