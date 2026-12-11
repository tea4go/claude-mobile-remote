import { Preferences } from '@capacitor/preferences'
import type { PCCatalog } from '../protocol/pcRemote'

export interface PCCatalogCache {
  catalog?: PCCatalog
  created: string[]
}

const key = (pcId: string) => 'cmr.pc-catalog.v1.' + encodeURIComponent(pcId)

export function decodePCCatalog(value: unknown): PCCatalog | undefined {
  if (!value || typeof value !== 'object') return
  const { directories, unresolved } = value as Partial<PCCatalog>
  if (directories !== null && !Array.isArray(directories)) return
  if (unresolved != null && (!Array.isArray(unresolved) || unresolved.some(id => typeof id !== 'string'))) return
  const clean: NonNullable<PCCatalog['directories']> = []
  const ids = new Set<string>()
  for (const directory of directories ?? []) {
    if (!directory || typeof directory.path !== 'string' || !directory.path ||
        (directory.sessions !== null && !Array.isArray(directory.sessions))) return
    const sessions = []
    for (const session of directory.sessions ?? []) {
      if (!session || typeof session.sessionId !== 'string' || !session.sessionId ||
          typeof session.title !== 'string' || !Number.isFinite(session.lastModified)) return
      if (ids.has(session.sessionId)) continue
      ids.add(session.sessionId)
      const { sessionId, title, lastModified, status } = session
      sessions.push({ sessionId, title, lastModified, ...((status === 'complete' || status === 'interrupted' ||
        status === 'processing' || status === 'needCheck') ? { status } : {}) })
    }
    clean.push({ path: directory.path, sessions })
  }
  return { directories: clean, unresolved: unresolved ?? [] }
}

export function refreshedPCCache(previous: PCCatalogCache, catalog: PCCatalog): PCCatalogCache {
  const ids = new Set((catalog.directories ?? []).flatMap(directory => (directory.sessions ?? []).map(session => session.sessionId)))
  return { catalog, created: previous.created.filter(id => ids.has(id)) }
}

export async function readPCCatalogCache(pcId: string): Promise<PCCatalogCache> {
  const { value } = await Preferences.get({ key: key(pcId) })
  if (value === null) return { created: [] }
  try {
    const parsed = JSON.parse(value) as Partial<PCCatalogCache> | null
    return {
      catalog: decodePCCatalog(parsed?.catalog),
      created: Array.isArray(parsed?.created) ? [...new Set(parsed.created.filter(id => typeof id === 'string' && !!id))] : [],
    }
  } catch { return { created: [] } }
}

export async function writePCCatalogCache(pcId: string, cache: PCCatalogCache): Promise<void> {
  const catalog = decodePCCatalog(cache.catalog)
  if (catalog) {
    const active = new Set((catalog.directories ?? []).flatMap(directory =>
      (directory.sessions ?? []).map(session => detailKey(pcId, directory.path, session.sessionId))))
    const { keys } = await Preferences.keys()
    await Promise.all(keys.filter(key => key.startsWith(detailPrefix(pcId)) && !active.has(key)).map(removeDetail))
  }
  await Preferences.set({ key: key(pcId), value: JSON.stringify({
    catalog,
    created: cache.created,
  }) })
}

export function directoriesByActivity(catalog?: PCCatalog) {
  return (catalog?.directories ?? []).map(directory => ({
    ...directory,
    active: directory.sessions?.some(session => session.status === 'processing' || session.status === 'needCheck') ?? false,
    lastActivity: (directory.sessions ?? []).reduce((latest, session) => Math.max(latest, session.lastModified), 0),
  })).sort((a, b) => Number(b.active) - Number(a.active) || b.lastActivity - a.lastActivity || a.path.localeCompare(b.path))
}

export async function removePCCatalogCache(pcId: string): Promise<void> {
  const prefix = detailPrefix(pcId)
  const { keys } = await Preferences.keys()
  await Promise.all(keys.filter(item => item.startsWith(prefix)).map(key => Preferences.remove({ key })))
  await Preferences.remove({ key: key(pcId) })
}

const detailPrefix = (pcId: string) => 'cmr.pc-detail.v1.' + encodeURIComponent(pcId) + ':'
export const detailKey = (pcId: string, directory: string, id: string) =>
  detailPrefix(pcId) + JSON.stringify([directory, id])
export const removeDetail = (key: string) => Preferences.remove({ key })

type Message = import('../session/reducer').Message
export async function saveDetail(key: string, messages: Message[]) {
  const visible = messages.flatMap((message): Message[] => {
    if (message.kind === 'compact') return [message]
    if (message.kind === 'input') return [{ ...message, attachments: undefined }]
    if (message.kind === 'claude') return [{ ...message, error: null }]
    if (message.kind === 'block') {
      const { block, requestId } = message
      if (block.kind === 'thinking') return [{ kind: 'block', requestId, cachedSummaryOnly: true, block: { kind: 'thinking', id: block.id, thinking: '' } }]
      if (block.kind === 'tool_use') {
        const { id, kind, toolUseId, toolClass, toolName, mcpServer, parentToolUseId } = block
        return [{ kind: 'block', requestId, cachedSummaryOnly: true, block: { id, kind, toolUseId, toolClass, toolName, mcpServer, parentToolUseId } }]
      }
    }
    return []
  })
  await Preferences.set({ key, value: JSON.stringify(visible) })
}
export async function loadDetail(key: string): Promise<Message[]> {
  const { value } = await Preferences.get({ key })
  const rows: unknown = JSON.parse(value ?? '[]')
  return Array.isArray(rows) ? rows.filter(row => row && ((row.kind === 'compact' && typeof row.requestId === 'string') || (typeof row.text === 'string' &&
    (row.kind === 'claude' || row.kind === 'input')) || (row.kind === 'block' &&
    (row.block?.kind === 'thinking' || row.block?.kind === 'tool_use')))) : []
}
