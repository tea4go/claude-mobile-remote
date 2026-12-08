import { SecureStorage } from '@aparajita/capacitor-secure-storage'
import { readPCName, type PCGrant } from '../protocol/pcRemote'

const prefix = 'cmr.pc-grant.v1.'

async function readGrant(key: string): Promise<PCGrant | null> {
  const value = await SecureStorage.get(key, false, false)
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const grant = value as Partial<PCGrant>
  if (typeof grant.pcId !== 'string' || typeof grant.wsUrl !== 'string' ||
      typeof grant.deviceId !== 'string' || typeof grant.token !== 'string') return null
  return { pcId: grant.pcId, wsUrl: grant.wsUrl, deviceId: grant.deviceId, token: grant.token, displayName: readPCName(grant.displayName), pcOS: typeof grant.pcOS === "string" ? grant.pcOS : undefined, pcName: readPCName(grant.pcName) }
}

export const pcGrants = {
  async get(pcId: string): Promise<PCGrant | null> {
    const grant = await readGrant(prefix + encodeURIComponent(pcId))
    return grant?.pcId === pcId ? grant : null
  },
  async list(): Promise<PCGrant[]> {
    const keys = await SecureStorage.keys(false)
    const grants = await Promise.all(keys.filter(key => key.startsWith(prefix)).map(readGrant))
    return grants.filter(grant => grant !== null)
  },
  async remove(pcId: string) {
    await SecureStorage.remove(prefix + encodeURIComponent(pcId), false)
  },
  async save(grant: PCGrant) {
    await SecureStorage.set(prefix + encodeURIComponent(grant.pcId), { ...grant }, false, false)
  },
}
