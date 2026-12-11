import { expect, it, vi } from 'vitest'
import { directoriesByActivity, decodePCCatalog, refreshedPCCache, detailKey, loadDetail, saveDetail, removePCCatalogCache } from './pcCatalogCache'

vi.mock('@capacitor/preferences', () => {
  const data = new Map<string, string>()
  return { Preferences: {
    set: async ({ key, value }: { key: string; value: string }) => data.set(key, value),
    get: async ({ key }: { key: string }) => ({ value: data.get(key) ?? null }),
    keys: async () => ({ keys: [...data.keys()] }),
    remove: async ({ key }: { key: string }) => data.delete(key),
  } }
})

const session = (sessionId: string) => ({ sessionId, title: sessionId, lastModified: 1 })

it('stores only summary fields and deduplicates session IDs', () => {
  expect(decodePCCatalog({
    directories: [
      { path: '/a', sessions: [{ ...session('a'), text: 'private' }] },
      { path: '/b', sessions: [session('a')] },
    ],
    unresolved: null,
    token: 'fixture',
  })).toEqual({
    directories: [{ path: '/a', sessions: [session('a')] }, { path: '/b', sessions: [] }],
    unresolved: [],
  })
})

it('drops missing sessions and creation IDs on a successful refresh', () => {
  const catalog = { directories: [{ path: '/a', sessions: [session('live')] }], unresolved: ['gone'] }
  const previous = { directories: [{ path: '/b', sessions: [session('gone')] }], unresolved: [] }
  expect(refreshedPCCache({ catalog: previous, created: ['gone', 'live'] }, catalog)).toEqual({ catalog, created: ['live'] })
})

it('restores visible text across reads and clears it when forgetting its PC', async () => {
  const key = detailKey('pc', '/work', 'one')
  await saveDetail(key, [{ kind: 'input', requestId: 'one', text: 'hello', source: 'mobile', status: null },
    { kind: 'block', requestId: 'one', block: { kind: 'thinking', id: 't', thinking: 'private' } }])
  expect(await loadDetail(key)).toMatchObject([{ kind: 'input', text: 'hello' }, { kind: 'block', block: { kind: 'thinking', thinking: '' } }])
  await removePCCatalogCache('pc')
  expect(await loadDetail(key)).toEqual([])
})

it('puts an active desktop directory first even before the transcript gets a modification time', () => {
  const rows = directoriesByActivity({ unresolved: [], directories: [
    { path: '/older', sessions: [session('old')] },
    { path: '/active', sessions: [{ ...session('running'), lastModified: 0, status: 'processing' }] },
  ] })
  expect(rows.map(row => row.path)).toEqual(['/active', '/older'])
})
