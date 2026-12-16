import type { PCGrant } from '../protocol/pcRemote'
import { buildPCGrantURL, verifyPCGrantAddress } from '../native/pcManualPairing'
import { validPairingAddress } from '../native/recentPairingAddresses'
import HomeButton from './HomeButton'
import { PCEditor } from './PCManagement'

export function PCAddressEditor({ grant, onSave, onClose, onHome }: {
  grant: PCGrant
  onSave: (updated: PCGrant) => Promise<void>
  onClose: () => void
  onHome?: () => void
}) {
  const address = new URL(grant.wsUrl)
  const name = grant.displayName || grant.pcName || address.hostname
  return <PCEditor compactFeedback pc={{ key: grant.pcId, label: name, legacy: false, sessions: [] }}
    address={{ initial: address.host, validate: validPairingAddress }} onBack={onClose}
    homeButton={onHome && <HomeButton onClick={onHome} />}
    onTest={async (_, ip) => {
      try {
        await verifyPCGrantAddress(grant, ip)
        return [{ sessionId: '', token: '', port: '', ok: true, message: '电脑连接成功' }]
      } catch (failure) {
        return [{ sessionId: '', token: '', port: '', ok: false, message: failure instanceof Error ? failure.message : '连接失败' }]
      }
    }}
    onSave={async profile => {
      const wsUrl = profile.ip === address.host ? grant.wsUrl : buildPCGrantURL(grant.wsUrl, profile.ip)
      const updated = wsUrl === grant.wsUrl ? grant : { ...grant, wsUrl }
      await onSave(profile.name === name ? updated : { ...updated, displayName: profile.name })
    }} />
}
