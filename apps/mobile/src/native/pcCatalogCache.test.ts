import { expect, it } from 'vitest'
import { decodePCCatalog, refreshedPCCache } from './pcCatalogCache'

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
