export interface PCInvitation {
  version: number
  scope: string
  pcId: string
  wsUrl: string
  code: string
  deviceId?: string
  token?: string
  pcName?: string
  pcOS?: string
  expiresAt: string
}

export function pcInvitation(raw: string, now: number = Date.now()): PCInvitation | null {
  let value: PCInvitation
  try { value = JSON.parse(raw) as PCInvitation } catch (_) { return null }
  if (!value || value.scope !== 'pc') return null
  if (value.version !== 1 || typeof value.pcId !== 'string' || !value.pcId ||
    typeof value.code !== 'string' || !value.code || typeof value.expiresAt !== 'string' ||
    !(Date.parse(value.expiresAt) > now) || typeof value.wsUrl !== 'string' ||
    !/^wss?:\/\/(?:[a-zA-Z0-9.-]+|\[[a-fA-F0-9:]+\])(?::[0-9]{1,5})?\/pc$/.test(value.wsUrl)) {
    throw new Error('电脑配对码无效或已过期')
  }
  return { version: 1, scope: 'pc', pcId: value.pcId, wsUrl: value.wsUrl, code: value.code, expiresAt: value.expiresAt }
}
