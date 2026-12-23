import type { ReactNode } from 'react'
import type { PCGrant, PCInvitation } from '../protocol/pcRemote'
import MiddleEllipsisPath from './MiddleEllipsisPath'
import QuickPairForm from './QuickPairForm'
import SessionIcon from './SessionIcon'
import { useState } from 'react'
import { PairingLoading } from './PairingFeedback'
import { Button, TextArea } from 'antd-mobile'
import { parsePairingInput } from '../protocol/pairing'
import { safeNetworkTarget } from '../protocol/diagnostics'

interface PairingFormProps {
  onPCPair?: (invitation: PCInvitation | PCGrant) => void
  pairedComputers?: PCGrant[]
  pcList?: ReactNode
  pcFeedback?: ReactNode
  revisedHome?: boolean
  onDismissPCFeedback?: () => void
  iosDesign?: boolean
  target?: string | null
  initialError: string | null
  onSubmit: (json: string) => void
  onScan?: () => void
  progress?: string | null
  saving?: boolean
  onCancel?: () => void
  onDismissError?: () => void
  compactPaths?: boolean
  projectPC?: string
  projectCwd?: string | null
}

// 配对页：标题、说明、原始 JSON 多行输入、连接按钮与就地错误（设计 §8）。
export default function PairingForm({ onPCPair, pairedComputers, iosDesign = false, target = null, initialError, onSubmit, onScan, progress = null, saving = false, onCancel, onDismissError, projectCwd = null, projectPC, compactPaths, pcList, pcFeedback, revisedHome, onDismissPCFeedback }: PairingFormProps) {
  const [manual, setManual] = useState(false)
  const [json, setJson] = useState('')
  const [emptyError, setEmptyError] = useState(false)

  const error = emptyError ? '请输入配对 JSON 或 Fragment' : initialError
  const parsed = json.trim() === '' ? null : parsePairingInput(json, 0)
  const displayedTarget = parsed?.ok ? safeNetworkTarget(parsed.value.wsUrl) : json.trim() === '' ? target : null

  if (iosDesign) return <div className="pairing-form"><QuickPairForm heading={<h2>连接 Claude 会话</h2>} onPCPair={onPCPair} pairedComputers={pairedComputers} iosDesign revisedHome={revisedHome} onDismissPCFeedback={onDismissPCFeedback} externalFeedbackKey={initialError || projectCwd} pcList={pcList} pcFeedback={pcFeedback} onDismissFeedback={onDismissError} disabled={progress !== null || saving} onPair={onSubmit} onScan={onScan} feedback={<>{initialError && <div className="pairing-notice pairing-notice--error" role="alert">{initialError}</div>}{!initialError && projectCwd && <div className="pairing-notice pairing-notice--warning">请扫描目标电脑和目录下新会话的配对码：{projectPC && <div>目标电脑：{projectPC}</div>}<div className="pairing-notice__path">{compactPaths ? <MiddleEllipsisPath path={projectCwd} /> : projectCwd}</div></div>}</>}/>{progress && <PairingLoading message={progress}/>}</div>

  return (
    <div className="pairing-form">
      <h2 style={{ margin: 0 }}>连接 Claude 会话</h2>
      <Button fill="none" disabled={progress !== null || saving} onClick={() => setManual(!manual)}>{manual ? '通过 PC IP 快速连接' : '导入配对信息'}</Button>
      {pcList}
      {pcFeedback}
      {!manual && <QuickPairForm disabled={progress !== null || saving} onPair={onSubmit} />}
      {manual && <><p style={{ margin: 0, color: '#666' }}>粘贴配对 JSON 或完整 #pair Fragment</p>
      <div className="pairing-form__input"><TextArea
        data-testid="pairing-json"
        value={json}
        onChange={(value) => {
          setJson(value)
          setEmptyError(false)
        }}
        placeholder='{"version":1,...}'
        rows={6}
      /></div></>}
      <div className="pairing-form__target" data-testid="pairing-target" style={{ overflowWrap: 'anywhere' }}>
        <strong>目标 PC 地址（IP / 主机名及端口）</strong>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}><SessionIcon name="target" size="1.05em" style={{ color: "var(--detail-text)" }} /><span>{displayedTarget ?? '粘贴或扫码后显示目标地址'}</span></div>
        <small>请与 PC 配对窗口核对；手机所在网络需要能访问此地址。不同路由器共用宽带不代表设备能够互通。</small>
      </div>
      {error !== null && (
        <div data-testid="pairing-error" style={{ color: '#e00' }}>
          {error}
        </div>
      )}
      {progress !== null && <div role="status">{progress}</div>}
      {progress !== null && <Button disabled={saving} onClick={onCancel}>取消连接</Button>}
      {manual && <Button
        disabled={progress !== null || saving}
        color="primary"
        className="pairing-form__primary"
        onClick={() => {
          if (json.trim() === '') {
            setEmptyError(true)
            return
          }
          onSubmit(json)
        }}
      >
        连接
      </Button>}
      {onScan && <Button className="pairing-form__scan" disabled={progress !== null || saving} color="primary" fill="outline" onClick={onScan}><SessionIcon name="scan" size="1.1em" /><span>扫描二维码</span></Button>}
    </div>
  )
}
