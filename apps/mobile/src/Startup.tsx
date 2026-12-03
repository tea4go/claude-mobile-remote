import { useEffect, useState } from 'react'
import { Capacitor } from '@capacitor/core'
import { Dialog } from 'antd-mobile'
import App from './App'
import { createCapacitorPairingPorts } from './native/capacitorPorts'
import { nativeSessionCache } from './native/sessionCache'
import { resetLegacyCache } from './native/resetLegacyCache'

const native = Capacitor.isNativePlatform() ? createCapacitorPairingPorts() : null
let reset: Promise<boolean> | undefined

function startReset() {
  if (!reset) {
    reset = resetLegacyCache(nativeSessionCache!).catch(error => {
      reset = undefined
      throw error
    })
  }
  return reset
}

export default function Startup() {
  const [state, setState] = useState<'loading' | 'ready' | 'welcome' | 'error'>(
    Capacitor.getPlatform() === 'ios' && nativeSessionCache ? 'loading' : 'ready',
  )
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (state !== 'loading') return
    let active = true
    void startReset().then(cleared => {
      if (active) setState(cleared ? 'welcome' : 'ready')
    }).catch(() => { if (active) setState('error') })
    return () => { active = false }
  }, [state, attempt])

  if (state === 'ready' || state === 'welcome') return <>
    <App native={native} />
    <Dialog
      visible={state === 'welcome'}
      content="旧版的缓存已清理，请重新配对"
      actions={[{ key: 'confirm', text: '确认' }]}
      onAction={() => setState('ready')}
    />
  </>
  return <main style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', textAlign: 'center', padding: 24 }}>
    {state === 'loading' ? <p>正在准备</p> : <div>
      <p role="alert">历史缓存清理失败，请重试</p>
      <button type="button" onClick={() => { setAttempt(value => value + 1); setState('loading') }}>重试</button>
    </div>}
  </main>
}
