import SessionIcon from './SessionIcon'
import { useState } from 'react'
import { copyText } from '../native/clipboard'
import { FONT_SIZE_BODY, FONT_SIZE_COMPACT } from './ui'

export default function CopyTextButton({ text, label, icon }: { icon?: boolean; text: string; label: string }) {
  const [feedback, setFeedback] = useState('')
  return <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: feedback === '已复制' ? 0 : undefined }}>
    <button type="button" aria-label={label} onClick={() => {
      void copyText(text).then(() => setFeedback('已复制')).catch(() => setFeedback('复制失败，请长按文字选择复制'))
    }} style={{ border: 0, background: 'transparent', color: icon ? 'inherit' : 'var(--detail-text)', fontSize: FONT_SIZE_BODY, fontWeight: 500, padding: '6px 4px', display: 'inline-flex', alignItems: 'center' }}>
      {icon ? <SessionIcon name="copy" size="1em" /> : '复制'}</button>
    {feedback && <span role="status" style={{ color: '#888', fontSize: FONT_SIZE_COMPACT, whiteSpace: feedback === '已复制' ? 'nowrap' : undefined }}>{feedback}</span>}
  </span>
}
