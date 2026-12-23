import { afterEach, describe, expect, it, vi } from 'vitest'
import { PCPresenceCoordinator } from './pcPresence'
import type { PCGrant } from '../protocol/pcRemote'

const grant: PCGrant = { pcId: 'pc', wsUrl: 'ws://192.0.2.1:8766/pc', deviceId: 'device', token: 'token' }

class FakeConnection {
  connected = true
  ping = vi.fn().mockResolvedValue(undefined)
  close = vi.fn(() => { this.connected = false; this.disconnected?.() })
  setHandlers = vi.fn()
  disconnected?: () => void
  onDisconnect(callback: () => void) { this.disconnected = callback }
}

describe('PC presence coordinator', () => {
  afterEach(() => { vi.useRealTimers() })

  it('does not connect saved grants until an HTTP probe succeeds', async () => {
    const connection = new FakeConnection()
    const connect = vi.fn().mockResolvedValue({ connection, grant })
    const presence = new PCPresenceCoordinator(vi.fn(), connect)
    presence.reconcile([grant])
    await Promise.resolve()
    expect(connect).not.toHaveBeenCalled()
    presence.activate(grant)
    await Promise.resolve()
    expect(connect).toHaveBeenCalledOnce()
    presence.dispose()
  })

  it('requires a fresh HTTP probe after a grant changes', async () => {
    const first = new FakeConnection()
    const updated = { ...grant, wsUrl: 'ws://192.0.2.2:8766/pc' }
    const second = new FakeConnection()
    const connect = vi.fn()
      .mockResolvedValueOnce({ connection: first, grant })
      .mockResolvedValueOnce({ connection: second, grant: updated })
    const presence = new PCPresenceCoordinator(vi.fn(), connect)
    presence.activate(grant)
    await Promise.resolve()
    presence.reconcile([updated])
    await Promise.resolve()
    expect(first.close).toHaveBeenCalledOnce()
    expect(connect).toHaveBeenCalledOnce()
    presence.activate(updated)
    await Promise.resolve()
    expect(connect).toHaveBeenCalledTimes(2)
    presence.dispose()
  })

  it('connects after activation, heartbeats, and reconnects after close', async () => {
    vi.useFakeTimers()
    const first = new FakeConnection()
    const second = new FakeConnection()
    const connect = vi.fn()
      .mockResolvedValueOnce({ connection: first, grant })
      .mockResolvedValueOnce({ connection: second, grant })
    const changed = vi.fn()
    const presence = new PCPresenceCoordinator(changed, connect)
    presence.activate(grant)
    await vi.runAllTicks()
    expect(connect).toHaveBeenCalledTimes(1)
    expect(changed).toHaveBeenLastCalledWith('pc', grant, 'online')
    await vi.advanceTimersByTimeAsync(5000)
    expect(first.ping).toHaveBeenCalledOnce()
    first.close()
    expect(changed).toHaveBeenLastCalledWith('pc', grant, 'offline')
    await vi.advanceTimersByTimeAsync(1000)
    expect(connect).toHaveBeenCalledTimes(2)
    presence.dispose()
  })

  it('closes sockets without reconnecting while inactive or removed', async () => {
    vi.useFakeTimers()
    const connection = new FakeConnection()
    const connect = vi.fn().mockResolvedValue({ connection, grant })
    const presence = new PCPresenceCoordinator(vi.fn(), connect)
    presence.activate(grant)
    await vi.runAllTicks()
    presence.setActive(false)
    await vi.advanceTimersByTimeAsync(60000)
    expect(connect).toHaveBeenCalledTimes(1)
    presence.setActive(true)
    await Promise.resolve()
    expect(connect).toHaveBeenCalledTimes(2)
    presence.remove('pc')
    presence.setActive(true)
    await vi.advanceTimersByTimeAsync(60000)
    expect(connect).toHaveBeenCalledTimes(2)
  })
})
