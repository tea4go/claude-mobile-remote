import { isNetworkOffline } from '../protocol/networkBudget'
import { PCRemoteConnection, PCRemoteRequestError, type PCGrant } from '../protocol/pcRemote'

export type PCPresenceState = 'offline' | 'connecting' | 'online'

type ConnectPC = (grant: PCGrant) => Promise<{ connection: PCRemoteConnection; grant: PCGrant }>
type PresenceListener = (pcId: string, grant: PCGrant, state: PCPresenceState) => void

interface Entry {
  grant: PCGrant
  fingerprint: string
  generation: number
  enabled: boolean
  connecting: boolean
  terminal: boolean
  attempt: number
  connection?: PCRemoteConnection
  heartbeat?: ReturnType<typeof setInterval>
  retry?: ReturnType<typeof setTimeout>
}

const fingerprint = (grant: PCGrant) => [grant.pcId, grant.wsUrl, grant.deviceId, grant.token].join('\n')
const reconnectDelay = (attempt: number) => Math.min(30000, 1000 * 2 ** Math.min(attempt, 5))

export class PCPresenceCoordinator {
  private readonly entries = new Map<string, Entry>()
  private active = true
  private readonly changed: PresenceListener
  private readonly connectPC: ConnectPC

  constructor(changed: PresenceListener, connectPC: ConnectPC = grant => PCRemoteConnection.connect(grant, undefined, undefined, undefined, undefined, undefined, true)) {
    this.changed = changed
    this.connectPC = connectPC
  }

  setActive(active: boolean): void {
    if (this.active === active) return
    this.active = active
    if (!active) {
      for (const entry of this.entries.values()) {
        this.disconnect(entry, false, false)
      }
      return
    }
    for (const entry of this.entries.values()) {
      if (entry.enabled && !entry.terminal) this.connect(entry)
    }
  }

  networkChanged(available: boolean): void {
    for (const entry of this.entries.values()) {
      if (!available) this.disconnect(entry, false, true)
      else if (entry.enabled) this.connect(entry)
    }
  }

  activate(grant: PCGrant): void {
    const current = this.entries.get(grant.pcId)
    const nextFingerprint = fingerprint(grant)
    if (current && current.fingerprint === nextFingerprint) {
      current.enabled = true
      current.terminal = false
      current.attempt = 0
      if (current.retry) {
        clearTimeout(current.retry)
        current.retry = undefined
      }
      if (this.active && !current.connection && !current.connecting) this.connect(current)
      return
    }
    if (current) this.disconnect(current, true, false)
    const entry: Entry = { grant, fingerprint: nextFingerprint, generation: 0, enabled: true, connecting: false, terminal: false, attempt: 0 }
    this.entries.set(grant.pcId, entry)
    if (this.active) this.connect(entry)
  }

  deactivate(pcId: string): void {
    const entry = this.entries.get(pcId)
    if (!entry) return
    this.disconnect(entry, true, false)
  }

  reconcile(grants: PCGrant[]): void {
    const retained = new Set(grants.map(grant => grant.pcId))
    for (const [pcId, entry] of this.entries) {
      const grant = grants.find(item => item.pcId === pcId)
      if (!retained.has(pcId)) this.remove(pcId)
      else if (grant && fingerprint(grant) !== entry.fingerprint) {
        this.remove(pcId)
      }
    }
  }

  remove(pcId: string): void {
    const entry = this.entries.get(pcId)
    if (!entry) return
    entry.enabled = false
    this.disconnect(entry, true, false)
    this.entries.delete(pcId)
  }

  dispose(): void {
    for (const entry of this.entries.values()) this.disconnect(entry, true, false)
    this.entries.clear()
  }

  private connect(entry: Entry): void {
    if (!this.active || !entry.enabled || entry.connecting || entry.connection || entry.retry || entry.terminal || isNetworkOffline()) return
    entry.connecting = true
    const generation = ++entry.generation
    this.changed(entry.grant.pcId, entry.grant, 'connecting')
    void this.connectPC(entry.grant).then(({ connection, grant }) => {
      if (generation !== entry.generation || !this.active || !entry.enabled) {
        connection.close()
        return
      }
      entry.connecting = false
      entry.grant = grant
      entry.fingerprint = fingerprint(grant)
      entry.connection = connection
      entry.attempt = 0
      connection.onDisconnect(() => this.disconnected(entry, connection, generation))
      this.changed(grant.pcId, grant, 'online')
      this.startHeartbeat(entry)
    }).catch(cause => {
      if (generation !== entry.generation) return
      entry.connecting = false
      entry.connection = undefined
      this.changed(entry.grant.pcId, entry.grant, 'offline')
      if (cause instanceof PCRemoteRequestError && cause.code === 'authorization_failed') entry.terminal = true
      else this.scheduleRetry(entry)
    })
  }

  private disconnected(entry: Entry, connection: PCRemoteConnection, generation: number): void {
    if (entry.connection !== connection || generation !== entry.generation) return
    entry.connection = undefined
    this.clearHeartbeat(entry)
    this.changed(entry.grant.pcId, entry.grant, 'offline')
    this.scheduleRetry(entry)
  }

  private startHeartbeat(entry: Entry): void {
    this.clearHeartbeat(entry)
    entry.heartbeat = setInterval(() => {
      const connection = entry.connection
      if (!connection || !this.active || !entry.enabled) return
      if (isNetworkOffline()) { this.disconnect(entry, false, true); return }
      void connection.ping().then(() => {
        if (entry.connection === connection) this.changed(entry.grant.pcId, entry.grant, 'online')
      }).catch(() => {
        if (entry.connection === connection) {
          this.disconnected(entry, connection, entry.generation)
          connection.close()
        }
      })
    }, 5000)
  }

  private scheduleRetry(entry: Entry): void {
    if (!this.active || !entry.enabled || entry.terminal || entry.retry || isNetworkOffline()) return
    const generation = entry.generation
    const delay = reconnectDelay(entry.attempt++)
    entry.retry = setTimeout(() => {
      entry.retry = undefined
      if (generation === entry.generation) this.connect(entry)
    }, delay)
  }

  private clearHeartbeat(entry: Entry): void {
    if (entry.heartbeat) clearInterval(entry.heartbeat)
    entry.heartbeat = undefined
  }

  private disconnect(entry: Entry, disable: boolean, notifyOffline = true): void {
    entry.generation++
    entry.connecting = false
    if (disable) entry.enabled = false
    this.clearHeartbeat(entry)
    if (entry.retry) clearTimeout(entry.retry)
    entry.retry = undefined
    const connection = entry.connection
    entry.connection = undefined
    connection?.close()
    if (notifyOffline) this.changed(entry.grant.pcId, entry.grant, 'offline')
  }
}
