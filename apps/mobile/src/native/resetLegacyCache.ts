import { Preferences } from '@capacitor/preferences'
import { SecureStorage } from '@aparajita/capacitor-secure-storage'
import type { SessionCachePort } from './sessionCache'

const resetKey = 'cmr.pc-remote.reset.v1'

export async function resetLegacyCache(cache: SessionCachePort): Promise<boolean> {
  const { value } = await Preferences.get({ key: resetKey })
  if (value === 'true') return false
  await cache.clearSessionCache()
  const secureKeys = await SecureStorage.keys(false)
  for (const key of secureKeys.filter(item => item.startsWith('cmr.pairing.v1.') || item.startsWith('cmr.pc-grant.v1.'))) {
    await SecureStorage.remove(key, false)
  }
  const { keys } = await Preferences.keys()
  for (const key of keys.filter(item => item.startsWith('cmr.metadata.v1.') || item.startsWith('cmr.pc-catalog.v1.') ||
    item === 'cmr.pcProfiles.v1' || item === 'cmr.settings.selectedPC' || item === 'cmr.quickPair.recentAddresses')) {
    await Preferences.remove({ key })
  }
  await Preferences.set({ key: resetKey, value: 'true' })
  return true
}
