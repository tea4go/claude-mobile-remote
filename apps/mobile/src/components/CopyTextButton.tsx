import SessionIcon from './SessionIcon'
import { useEffect, useRef, useState } from 'react'
import { Toast } from 'antd-mobile'
import { CheckCircleFill } from 'antd-mobile-icons'
import { copyText } from '../native/clipboard'
import { FONT_SIZE_BODY, FONT_SIZE_COMPACT } from './ui'

const COPIED_RESET_MS = 1800

function CopyCheckIcon() {
  return <svg viewBox="0 0 16 16" width="1em" height="1em" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" data-testid="copy-check-icon" style={{ display: 'inline-block', flexShrink: 0, verticalAlign: 'middle' }}>
    <path d="M3 8.5L6.5 12L13 4.5" />
  </svg>
}

export default function CopyTextButton({ text, label, icon }: { icon?: boolean; text: string; label: string }) {
  const [feedback, setFeedback] = useState('')
  const [copied, setCopied] = useState(false)
  const resetTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => () => clearTimeout(resetTimer.current), [])

  return <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: feedback === '已复制' ? 0 : undefined }}>
    <button type="button" aria-label={label} onClick={() => {
      void copyText(text).then(() => {
        if (icon) {
          clearTimeout(resetTimer.current)
          setCopied(true)
          Toast.show({
            content: <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <CheckCircleFill style={{ color: '#31a577', fontSize: 16, flexShrink: 0 }} aria-hidden="true" />
              <span>已复制</span>
            </span>,
          })
          resetTimer.current = setTimeout(() => setCopied(false), COPIED_RESET_MS)
        } else {
          setFeedback('已复制')
        }
      }).catch(() => {
        if (icon) Toast.show('复制失败，请长按文字选择复制')
        else setFeedback('复制失败，请长按文字选择复制')
      })
    }} style={{ border: 0, background: 'transparent', color: icon ? 'inherit' : 'var(--detail-text)', fontSize: FONT_SIZE_BODY, fontWeight: 500, padding: '6px 4px', display: 'inline-flex', alignItems: 'center' }}>
      {icon ? (copied ? <CopyCheckIcon /> : <SessionIcon name="copy" size="1em" />) : '复制'}</button>
    {!icon && feedback && <span role="status" style={{ color: '#888', fontSize: FONT_SIZE_COMPACT, whiteSpace: feedback === '已复制' ? 'nowrap' : undefined }}>{feedback}</span>}
  </span>
}
