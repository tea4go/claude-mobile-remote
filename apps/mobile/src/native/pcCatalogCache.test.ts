import { expect, it } from 'vitest'
import { decodePCCatalog, mergePCCatalog } from './pcCatalogCache'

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

it('refreshes visible directories and retains unresolved created sessions and absent directories', () => {
  expect(mergePCCatalog({
    directories: [
      { path: '/a', sessions: ['old', 'created', 'move'].map(session) },
      { path: '/b', sessions: ['keep', 'other-move'].map(session) },
    ],
    unresolved: [],
  }, {
    directories: [
      { path: '/a', sessions: [session('fresh')] },
      { path: '/c', sessions: ['move', 'other-move'].map(session) },
    ],
    unresolved: ['created'],
  })).toEqual({
    directories: [
      { path: '/a', sessions: ['fresh', 'created'].map(session) },
      { path: '/b', sessions: [session('keep')] },
      { path: '/c', sessions: ['move', 'other-move'].map(session) },
    ],
    unresolved: ['created'],
  })
})
