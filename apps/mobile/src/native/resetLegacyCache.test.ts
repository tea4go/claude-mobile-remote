import { beforeEach, expect, test, vi } from 'vitest'
import type { SessionCachePort } from './sessionCache'

const saved = vi.hoisted(() => ({ value: null as string | null, fail: false, secure: [] as string[], preferences: [] as string[] }))
vi.mock('@aparajita/capacitor-secure-storage', () => ({ SecureStorage: {
  keys: async () => [...saved.secure], remove: async (key: string) => { saved.secure = saved.secure.filter(item => item !== key) },
} }))
vi.mock('@capacitor/preferences', () => ({ Preferences: {
  get: async () => ({ value: saved.value }),
  set: async ({ value }: { value: string }) => { if (saved.fail) throw Error('storage'); saved.value = value },
  keys: async () => ({ keys: [...saved.preferences] }), remove: async ({ key }: { key: string }) => { saved.preferences = saved.preferences.filter(item => item !== key) },
} }))
import { resetLegacyCache } from './resetLegacyCache'

beforeEach(() => { saved.value = null; saved.fail = false; saved.secure = []; saved.preferences = [] })

test('旧缓存清理完成后只执行一次', async () => {
  saved.secure = ['cmr.pairing.v1.old', 'cmr.pc-grant.v1.old', 'other']
  saved.preferences = ['cmr.metadata.v1.old', 'cmr.pc-catalog.v1.old', 'cmr.pcProfiles.v1', 'other']
  const cache = { clearSessionCache: vi.fn(async () => {}) } as unknown as SessionCachePort
  expect(await resetLegacyCache(cache)).toBe(true)
  expect(saved.secure).toEqual(['other'])
  expect(saved.preferences).toEqual(['other'])
  expect(await resetLegacyCache(cache)).toBe(false)
  expect(cache.clearSessionCache).toHaveBeenCalledTimes(1)
})

test('清理失败不记录完成状态，下次可以重试', async () => {
  const clear = vi.fn().mockRejectedValueOnce(Error('disk')).mockResolvedValue(undefined)
  const cache = { clearSessionCache: clear } as unknown as SessionCachePort
  await expect(resetLegacyCache(cache)).rejects.toThrow('disk')
  expect(saved.value).toBeNull()
  expect(await resetLegacyCache(cache)).toBe(true)
})

test('标记保存失败时下次仍会清理', async () => {
  const cache = { clearSessionCache: vi.fn(async () => {}) } as unknown as SessionCachePort
  saved.fail = true
  await expect(resetLegacyCache(cache)).rejects.toThrow('storage')
  saved.fail = false
  expect(await resetLegacyCache(cache)).toBe(true)
  expect(cache.clearSessionCache).toHaveBeenCalledTimes(2)
})
