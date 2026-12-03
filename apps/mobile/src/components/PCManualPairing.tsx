import { useEffect, useRef, useState } from 'react'
import { Button, Input } from 'antd-mobile'
import { findPCInvitation } from '../native/pcManualPairing'
import type { PCInvitation } from '../protocol/pcRemote'

export function PCManualPairing({ disabled, onPair }: {
  disabled: boolean
  onPair: (invitation: PCInvitation) => void
}) {
  const [show, setShow] = useState(false)
  const [address, setAddress] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const generation = useRef(0)
  useEffect(() => () => { generation.current++ }, [])

  async function submit() {
    if (busy || disabled) return
    const request = ++generation.current
    setBusy(true)
    setError('')
    try {
      const invitation = await findPCInvitation(address, code)
      if (request !== generation.current) return
      setCode('')
      onPair(invitation)
    } catch (cause) {
      if (request === generation.current) setError(cause instanceof Error ? cause.message : '无法连接电脑')
    } finally {
      if (request === generation.current) setBusy(false)
    }
  }

  return <div>
    <Button fill="none" disabled={disabled || busy} onClick={() => setShow(!show)}>用验证码配对电脑</Button>
    {show && <form onSubmit={event => { event.preventDefault(); void submit() }}>
      <Input aria-label="电脑 IP" placeholder="电脑 IP（默认端口 8766）" value={address} onChange={setAddress} disabled={busy || disabled} />
      <Input aria-label="八位验证码" placeholder="电脑端八位验证码" type="password" inputMode="numeric" maxLength={8}
        value={code} onChange={value => setCode(value.replace(/\D/g, ''))} disabled={busy || disabled} />
      <Button type="submit" color="primary" loading={busy} disabled={disabled || !address.trim() || code.length !== 8}>配对电脑</Button>
      {error && <p role="alert">{error}</p>}
    </form>}
  </div>
}
