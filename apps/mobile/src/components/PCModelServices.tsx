import { networkToast, isMobilePlatform, networkReason } from '../protocol/networkBudget'
import { useEffect, useRef, useState } from 'react'
import { Button, Toast } from 'antd-mobile'
import { CloseOutline } from 'antd-mobile-icons'
import type { PCRemoteConnection } from '../protocol/pcRemote'
import BottomDrawer from './BottomDrawer'
import SessionIcon from './SessionIcon'
import { ICON_BUTTON_STYLE } from './ui'
import './PCModelServices.css'

interface ServiceList {
  selectedId: string
  services: { id: string; name: string; model: string }[]
}

// 入口是输入栏内附件左侧的图标按钮；服务列表与切换都在同一个底部抽屉里完成。
export default function PCModelServices({ connection, directory, sessionId }: {
  connection: PCRemoteConnection; directory: string; sessionId: string
}) {
  const [open, setOpen] = useState(false)
  const openRef = useRef(false)
  openRef.current = open
  const [revision, refresh] = useState(0)
  const [result, setResult] = useState<ServiceList>()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    connection.onModelServicesChanged = () => refresh(n => n + 1)
    return () => { connection.onModelServicesChanged = undefined }
  }, [connection])
  useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    connection.request({ type: 'model_services', directory, sessionId }).then(data => {
      if (active) setResult(data as ServiceList)
    }).catch(cause => {
      if (!active) return
      setError('读取模型服务失败')
      // 未打开模型抽屉时的后台静默预加载失败不弹全局 Toast，避免重连成功后误报。
      if (openRef.current && isMobilePlatform()) Toast.show(networkToast('读取模型服务失败：' + networkReason(cause)))
    })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [connection, directory, sessionId, revision])

  async function select(serviceId: string) {
    setSaving(true)
    setError('')
    try {
      const data = await connection.request({ type: 'select_model_service', directory, sessionId, serviceId })
      setResult(data as ServiceList)
      setOpen(false)
    } catch (cause) {
      setError('切换失败，请刷新后重试')
      if (isMobilePlatform()) Toast.show(networkToast('切换模型失败：' + networkReason(cause)))
    }
    finally { setSaving(false) }
  }

  return <>
    <Button
      aria-label="模型服务"
      className="composer-icon-button"
      data-testid="model-services-toggle"
      fill="none"
      style={ICON_BUTTON_STYLE}
      onClick={() => {
        setOpen(true)
        if (error !== '' && !loading) refresh(n => n + 1)
      }}
    >
      <SessionIcon name="chooseModel" size={20} />
    </Button>
    <BottomDrawer visible={open} compact onMaskClick={() => setOpen(false)}>
      <div className="mobile-sheet-header mobile-sheet-header--bordered">
        <h3 className="mobile-sheet-title">模型服务</h3>
        <Button size="mini" fill="none" className="model-services-refresh" aria-label="刷新模型服务" disabled={saving || loading} onClick={() => refresh(n => n + 1)}>刷新</Button>
        <button type="button" className="mobile-sheet-close" aria-label="关闭" onClick={() => setOpen(false)}><CloseOutline aria-hidden="true" /></button>
      </div>
      <div className="model-services-list">
        {error !== '' && <p role="alert" className="model-services-status">{error}</p>}
        {result === undefined && error === '' && <p role="status" className="model-services-status">{loading ? '正在读取…' : '暂无数据'}</p>}
        {result?.services.length === 0 && <p className="model-services-status">电脑上暂无可用服务</p>}
        {result?.services.map(item => (
          <button
            type="button"
            key={item.id}
            className={`model-service-row${item.id === result.selectedId ? ' is-selected' : ''}`}
            disabled={saving}
            aria-pressed={item.id === result.selectedId}
            onClick={() => void select(item.id)}
          >
            <span className="model-service-text">
              <span className="model-service-name">{item.name}</span>
              {item.model !== '' && <span className="model-service-model">{item.model}</span>}
            </span>
            {item.id === result.selectedId && <span className="model-service-check" aria-label="当前使用">✓</span>}
          </button>
        ))}
        {saving && <p role="status" className="model-services-status">正在切换…</p>}
      </div>
    </BottomDrawer>
  </>
}
