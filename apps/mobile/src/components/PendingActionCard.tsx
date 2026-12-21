import { useState, type CSSProperties, type ReactNode } from 'react'
import { Button, Checkbox, Radio, Space, TextArea } from 'antd-mobile'
import { CloseOutline } from 'antd-mobile-icons'
import BottomDrawer from './BottomDrawer'
import './PendingActionCard.css'
import {
  FONT_SIZE_COMPACT,
  FONT_SIZE_H2,
  FONT_SIZE_SUB,
} from './ui'
import type { ActionResolution } from '../protocol/client'
import type { ActionDecision, PendingAction, Question } from '../protocol/types'

interface PendingActionCardProps {
  status?: ReactNode
  action: PendingAction
  // 父组件的 canResolveAction：连接就绪、有待处理事项且无在途命令。
  enabled: boolean
  // 返回 false 表示命令未真正写入 WebSocket；此时不能把按钮锁死。
  onResolve: (resolution: ActionResolution) => boolean | void
}

const BODY_STYLE: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 12,
  padding: '8px 16px 12px',
  overflowY: 'auto',
  minHeight: 0,
  flex: '1 1 auto',
}

// 待处理事项自动弹出；收起只影响本地展示，可随时重新打开。
function Drawer({
  visible,
  status,
  onClose,
  children,
  footer,
}: {
  status?: ReactNode
  visible: boolean
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
}) {
  return (
    <div data-testid="pending-action" data-drawer={visible ? 'open' : 'closed'}>
      {visible ? status : <button type="button" className="pending-collapsed" aria-label="查看待处理事项" onClick={onClose}>
        {status ?? '查看待处理事项'} <span aria-hidden="true">›</span>
      </button>}
      <BottomDrawer visible={visible} compact onMaskClick={visible ? onClose : undefined}>
        <div data-testid="pending-action-card" style={BODY_STYLE}>
          {children}
        </div>
        {footer && <div className="pending-footer">{footer}</div>}
      </BottomDrawer>
    </div>
  )
}

export default function PendingActionCard({
  action,
  status,
  enabled,
  onResolve,
}: PendingActionCardProps) {
  // 提交后立即本地禁用，等 command_result 让父组件重新给出 enabled。
  const [submitted, setSubmitted] = useState(false)
  const [tab, setTab] = useState(0)
  const [answers, setAnswers] = useState<Record<string, string[]>>({})
  // 收起只影响展示，事项和已选择的答案继续保留。
  const [dismissed, setDismissed] = useState(false)
  const [submitError, setSubmitError] = useState(false)
  // 按 React “prop 变化时调整 state”模式在渲染期比较上一次的值，
  // 不用 effect，避开多余渲染。
  const [tracked, setTracked] = useState({ actionId: action.actionId, enabled })
  if (tracked.actionId !== action.actionId) {
    // 换事项就丢弃上一个事项的输入。
    setTracked({ actionId: action.actionId, enabled })
    setSubmitted(false)
    setTab(0)
    setAnswers({})
    setDismissed(false)
    setSubmitError(false)
  } else if (tracked.enabled !== enabled) {
    setTracked({ actionId: action.actionId, enabled })
    // enabled 落到假说明命令已在途或连接不可用；恢复时解除本地禁用，
    // 使被拒绝但仍在等待的事项可以重新提交。
    if (!enabled) setSubmitted(false)
    else {
      setSubmitError(false)
    }
  }

  const active = enabled && !submitted
  const close = () => setDismissed((current) => !current)
  const cancel = () => {
    if (!active) return
    const sent = onResolve({ actionId: action.actionId, decision: 'deny' })
    if (sent === false) { setSubmitError(true); return }
    setSubmitted(true)
  }


  if (action.kind === 'tool_approval') {
    const resolve = (decision: ActionDecision) => {
      if (!active) return
      const sent = onResolve({ actionId: action.actionId, decision })
      if (sent === false) {
        setSubmitError(true)
        return
      }
      setSubmitted(true)
    }
    return (
      <Drawer status={status} visible={!dismissed} onClose={close} footer={
        <div className="approval-actions">
          <Button block color="primary" disabled={!active} onClick={() => resolve('allow_once')}>本次允许</Button>
          {action.allowSessionAvailable && (
            <Button block color="primary" fill="outline" disabled={!active} onClick={() => resolve('allow_session')}>本会话允许</Button>
          )}
          <Button block color="danger" fill="outline" disabled={!active} onClick={() => resolve('deny')}>拒绝</Button>
          <Button block aria-label="收起" onClick={close}>收起</Button>
        </div>
      }>
        {submitError && <SubmitError />}
        <div className="pending-approval-header">
          <h3 className="mobile-sheet-title" style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>Claude 请求使用工具：{action.toolName}</h3>
          <button type="button" className="mobile-sheet-close" aria-label="关闭" onClick={close}><CloseOutline aria-hidden="true" /></button>
        </div>
        {/* 预览仅使用服务端下发的内容。 */}
        {action.preview !== '' && (
          <div data-testid="action-preview" style={{
            margin: 0, fontSize: FONT_SIZE_COMPACT, lineHeight: 1.55,
            color: 'var(--detail-text)', background: 'var(--detail-control)', borderRadius: 12, padding: '12px 14px',
            whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontFamily: 'monospace',
          }}>{action.preview}</div>
        )}
      </Drawer>
    )
  }

  // 自由文本答案去空白后必须非空；choice 答案只接受 options 中存在的 label。
  const valuesOf = (question: Question): string[] => {
    const raw = answers[question.questionId] ?? []
    if (question.inputType === 'text') {
      const text = (raw[0] ?? '').trim()
      return text === '' ? [] : [text]
    }
    return raw.filter((value) => question.options.some((option) => option.label === value))
  }

  const setChoice = (question: Question, values: string[]) => {
    setAnswers((current) => ({ ...current, [question.questionId]: values }))
  }

  const answered = action.questions.every((question) => valuesOf(question).length > 0)

  const submit = () => {
    if (!active || !answered) return
    const payload = action.questions.map((question) => ({
      questionId: question.questionId,
      values: valuesOf(question),
    }))
    const sent = onResolve({ actionId: action.actionId, answers: payload })
    if (sent === false) {
      setSubmitError(true)
      return
    }
    setSubmitted(true)
  }

  return (
    <Drawer status={status} visible={!dismissed} onClose={close} footer={<div className="pending-footer-actions"><Button block aria-label="收起" onClick={close}>收起</Button><Button block disabled={!active} onClick={cancel}>取消提问</Button><Button color="primary" block disabled={!active || !answered} onClick={submit}>提交</Button></div>}>
      {submitError && <SubmitError />}
      <div className="question-tabs" role="tablist">
        {action.questions.map((question, index) => (
          <button key={question.questionId} role="tab" aria-selected={tab === index}
            data-testid={`question-header-${question.questionId}`} onClick={() => setTab(index)}>
            {question.header || `问题 ${index + 1}`}
          </button>
        ))}
      </div>
      {action.questions.slice(tab, tab + 1).map((question) => (
        <div key={question.questionId} className="pending-question">
          <div style={{ fontSize: FONT_SIZE_H2, fontWeight: 600, lineHeight: 1.4, wordBreak: 'break-word' }}>{question.question || question.header}</div>
          {question.inputType === 'text' ? (
            <TextArea
              data-testid={`question-text-${question.questionId}`}
              rows={2}
              placeholder="输入你的回答"
              disabled={!active}
              value={answers[question.questionId]?.[0] ?? ''}
              onChange={(value) => setChoice(question, [value])}
            />
          ) : question.multiSelect ? (
            <Checkbox.Group
              value={valuesOf(question)}
              onChange={(values) => setChoice(question, values.map(String))}
            >
              <Space direction="vertical">
                {question.options.map((option) => (
                  <Checkbox className={valuesOf(question).includes(option.label) ? "pending-option pending-option--selected" : "pending-option"} key={option.label} value={option.label} disabled={!active}>
                    <strong>{option.label}</strong>
                    {option.description !== '' && (
                      <div className="pending-option__desc" style={{ fontSize: FONT_SIZE_SUB, color: '#888' }}>{option.description}</div>
                    )}
                  </Checkbox>
                ))}
              </Space>
            </Checkbox.Group>
          ) : (
            <Radio.Group
              value={valuesOf(question)[0] ?? ''}
              onChange={(value) => {
                setChoice(question, [String(value)])
                if (tab < action.questions.length - 1) setTab(tab + 1)
              }}
            >
              <Space direction="vertical">
                {question.options.map((option, index) => (
                  <Radio icon={checked => <span aria-hidden="true" className={checked ? 'option-number is-selected' : 'option-number'}>{index + 1}</span>}
                    className={valuesOf(question).includes(option.label) ? "pending-option pending-option--selected" : "pending-option"} key={option.label} value={option.label} disabled={!active}>
                    <strong>{option.label}</strong>
                    {option.description !== '' && (
                      <div className="pending-option__desc" style={{ fontSize: FONT_SIZE_SUB, color: '#888' }}>{option.description}</div>
                    )}
                  </Radio>
                ))}
              </Space>
            </Radio.Group>
          )}
        </div>
      ))}

    </Drawer>
  )
}

function SubmitError() {
  return (
    <div data-testid="pending-action-error" style={{ fontSize: FONT_SIZE_COMPACT, color: '#e00' }}>
      操作未成功，请重试；取消提问失败时可在电脑端处理或更新电脑端
    </div>
  )
}
