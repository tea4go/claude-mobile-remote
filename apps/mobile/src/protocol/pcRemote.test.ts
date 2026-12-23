import { Capacitor } from '@capacitor/core'
import { networkDeadline, remaining } from './networkBudget'
import { debugLog } from '../debug/log'
import { describe, expect, it, vi } from 'vitest'
import { parsePCInvitation, PCRemoteConnection } from './pcRemote'

class FakeSocket extends EventTarget {
  readyState = 0
  send = vi.fn()
  open() {
    this.readyState = 1
    this.dispatchEvent(new Event('open'))
  }
  reply(payload: object) {
    this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ version: 1, ...payload }) }))
  }
  close() {
    this.readyState = 3
    this.dispatchEvent(new Event('close'))
  }
}

const address = { pcId: 'pc', wsUrl: 'ws://192.0.2.1:8766/pc' }
const invitation = { ...address, code: 'test-pairing-code' }
const grant = { ...address, deviceId: 'device', token: 'fixture' }

describe('PC remote protocol', () => {
  it('recognizes PC invites and checks their validity before connecting', () => {
    const payload = { ...invitation, version: 1, scope: 'pc', expiresAt: new Date(10000).toISOString() }
    expect(parsePCInvitation(JSON.stringify(payload), 0)).toEqual(invitation)
    expect(parsePCInvitation('{"scope":"session"}')).toBeNull()
    expect(() => parsePCInvitation(JSON.stringify(payload), 10000)).toThrow()
    expect(() => parsePCInvitation(JSON.stringify({ ...payload, wsUrl: address.wsUrl + '?secret=1' }), 0)).toThrow()
  })

  it('keeps the authenticated socket open when a single request times out', async () => {
    vi.useFakeTimers()
    const socket = new FakeSocket()
    try {
      const connecting = PCRemoteConnection.connect(grant, undefined, () => socket as unknown as WebSocket)
      socket.open()
      socket.reply({ requestId: 'auth', data: null })
      const { connection } = await connecting
      const timedOut = expect(connection.request({ type: 'catalog' })).rejects.toThrow('电脑请求结果未知')
      await vi.advanceTimersByTimeAsync(3000)
      await timedOut
      expect(socket.readyState).toBe(1)
      const next = connection.request({ type: 'catalog' })
      socket.reply({ requestId: '1', data: 'late' })
      socket.reply({ requestId: '2', data: 'current' })
      await expect(next).resolves.toBe('current')
    } finally {
      socket.close()
      vi.useRealTimers()
    }
  })

  it('applies a title event only to its requested session', async () => {
    const socket = new FakeSocket()
    const connecting = PCRemoteConnection.connect(grant, undefined, () => socket as unknown as WebSocket)
    socket.open()
    socket.reply({ requestId: 'auth', data: null })
    const { connection } = await connecting
    const result = connection.request({ type: 'suggest_title', sessionId: 'current', directory: '/example' })
    socket.reply({ type: 'title_suggested', requestId: '1', sessionId: 'other', data: '错误标题' })
    socket.reply({ type: 'title_suggested', requestId: '1', sessionId: 'current', data: '会话标题' })
    await expect(result).resolves.toBe('会话标题')
    connection.close()
  })

  it('pairs once and authenticates a new connection with the device grant', async () => {
    debugLog.clear()
    for (const credential of [invitation, grant]) {
      const socket = new FakeSocket()
      const onEvent = vi.fn()
      const changed = vi.fn()
      const connecting = PCRemoteConnection.connect(credential, onEvent, () => socket as unknown as WebSocket, changed)
      socket.open()
      const pairing = credential === invitation
      expect(JSON.parse(socket.send.mock.calls[0][0])).toEqual({
        version: 1, pcId: 'pc', watchCatalog: true, deviceName: '浏览器', devicePlatform: 'web', requestId: pairing ? 'pair' : 'auth', type: pairing ? 'pair' : 'auth',
        ...(pairing ? { code: invitation.code } : { deviceId: grant.deviceId, token: grant.token }),
      })
      socket.reply({ requestId: pairing ? 'pair' : 'auth', data: pairing ? { ...grant, pcName: "Test Mac" } : { pcName: "Renamed Mac" } })
      const { connection, grant: received } = await connecting
      expect(received).toEqual({ ...grant, pcName: pairing ? "Test Mac" : "Renamed Mac" })
      const catalog = connection.request({ type: 'catalog' })
      const directories = [{ path: '/example', sessions: [] }]
      socket.reply({ type: 'catalog_changed' })
      expect(changed).toHaveBeenCalledOnce()
      socket.reply({ type: 'event', sessionId: 'sid', data: { seq: 12 } })
      socket.reply({ requestId: '1', data: { directories } })
      await expect(catalog).resolves.toEqual({ directories })
      expect(onEvent).toHaveBeenCalledWith('sid', { seq: 12 })
      const pending = connection.request({ type: 'catalog' })
      socket.close()
      await expect(pending).rejects.toThrow('电脑连接已断开')
    }
    const entries = debugLog.getSnapshot().entries
    expect(entries.map(entry => entry.stage)).toEqual(expect.arrayContaining(['socket', 'pair', 'auth', 'catalog']))
    expect(entries.map(entry => entry.code)).toContain('pc_request_closed')
    const exported = debugLog.exportText()
    for (const privateValue of [grant.token, invitation.code, '/example', 'Test Mac']) {
      expect(exported).not.toContain(privateValue)
    }
  })
})

it.each(['ios', 'android'])('%s shares a 2.5-second deadline across connect, auth and catalog', async os => {
  vi.useFakeTimers()
  const platform = vi.spyOn(Capacitor, 'getPlatform').mockReturnValue(os)
  const socket = new FakeSocket()
  try {
    const deadline = networkDeadline()
    const connecting = PCRemoteConnection.connect(grant, undefined, () => socket as unknown as WebSocket, undefined, undefined, deadline)
    await vi.advanceTimersByTimeAsync(1100)
    socket.open()
    await vi.advanceTimersByTimeAsync(600)
    socket.reply({ requestId: 'auth', data: null })
    const { connection } = await connecting
    const result = connection.request({ type: 'catalog' }, undefined, remaining(deadline, 15000))
    const rejected = expect(result).rejects.toThrow('电脑请求结果未知')
    await vi.advanceTimersByTimeAsync(800)
    await rejected
    const long = expect(connection.request({ type: 'catalog' }, undefined, 15000)).rejects.toThrow('电脑请求结果未知')
    await vi.advanceTimersByTimeAsync(2500)
    await long
    const timeoutEntry = debugLog.getSnapshot().entries.findLast(entry => entry.code === 'pc_request_timeout')
    expect(timeoutEntry).toMatchObject({
      stage: 'catalog',
      timeoutMs: 2500,
      readyState: 1,
      online: true,
      reason: expect.stringContaining('同步目录等待响应超时'),
    })
  } finally {
    socket.close()
    platform.mockRestore()
    vi.useRealTimers()
  }
})

it('transfers event handlers without replacing the authenticated socket', async () => {
  const socket = new FakeSocket()
  const homeEvent = vi.fn()
  const pageEvent = vi.fn()
  const homeCatalog = vi.fn()
  const pageCatalog = vi.fn()
  const connecting = PCRemoteConnection.connect(grant, homeEvent, () => socket as unknown as WebSocket, homeCatalog)
  socket.open()
  socket.reply({ requestId: 'auth', data: null })
  const { connection } = await connecting
  connection.setHandlers(pageEvent, pageCatalog)
  socket.reply({ type: 'event', sessionId: 'sid', data: { seq: 1 } })
  socket.reply({ type: 'catalog_changed' })
  expect(homeEvent).not.toHaveBeenCalled()
  expect(homeCatalog).not.toHaveBeenCalled()
  expect(pageEvent).toHaveBeenCalledWith('sid', { seq: 1 })
  expect(pageCatalog).toHaveBeenCalledOnce()
  expect(connection.connected).toBe(true)
  connection.close()
})

it('ping treats both pong reply and legacy unknown_request as live', async () => {
  const socket = new FakeSocket()
  const connecting = PCRemoteConnection.connect(grant, undefined, () => socket as unknown as WebSocket)
  socket.open()
  socket.reply({ requestId: 'auth', data: null })
  const { connection } = await connecting
  const p1 = connection.ping(600)
  const req1 = JSON.parse(socket.send.mock.calls.at(-1)![0] as string)
  expect(req1.type).toBe('ping')
  socket.reply({ requestId: req1.requestId, data: { pong: true } })
  await expect(p1).resolves.toBeUndefined()

  const p2 = connection.ping(600)
  const req2 = JSON.parse(socket.send.mock.calls.at(-1)![0] as string)
  socket.reply({ requestId: req2.requestId, error: 'unknown_request' })
  await expect(p2).resolves.toBeUndefined()
  connection.close()
})
