import { useState } from 'react'
import { Button, Input, NavBar } from 'antd-mobile'
import type { PCGrant } from '../protocol/pcRemote'
import useEdgeBack from './useEdgeBack'
import { verifyPCGrantAddress } from '../native/pcManualPairing'

export function PCAddressEditor({ grant, onSave, onClose }: {
  grant: PCGrant
  onSave: (updated: PCGrant) => Promise<void>
  onClose: () => void
}) {
  const [address, setAddress] = useState(new URL(grant.wsUrl).host)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function save() {
    setBusy(true)
    setError('')
    try {
      await onSave(await verifyPCGrantAddress(grant, address))
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '保存电脑地址失败')
    } finally {
      setBusy(false)
    }
  }

  const back = busy ? undefined : onClose
  const edgeBack = useEdgeBack(back)
  return <div className="mobile-settings-page pc-address-editor" {...edgeBack}>
    <div className="mobile-safe-area-header"><NavBar onBack={back} back={busy ? null : undefined}>编辑电脑地址</NavBar></div>
    <form className="mobile-settings-content pc-address-editor__form"
      onSubmit={event => { event.preventDefault(); if (!busy && address.trim()) void save() }}>
      <Input aria-label="电脑 IP" value={address} onChange={setAddress} disabled={busy} />
      {error && <p role="alert">{error}</p>}
      <Button type="submit" color="primary" loading={busy} disabled={!address.trim() || busy}>验证并保存</Button>
      <Button disabled={busy} onClick={onClose}>取消</Button>
    </form>
  </div>
}
