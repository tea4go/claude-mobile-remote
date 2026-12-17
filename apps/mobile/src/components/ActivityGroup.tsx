import './ActivityGroup.css'
import MessageMarkdown from './MessageMarkdown'
import AiNotice from './AiNotice'
import SessionIcon from './SessionIcon'
import { ActivityConnected } from './activityConnection'
import { useContext, useCallback, useId, useState, type CSSProperties, type ReactNode } from 'react'
import { Tag } from 'antd-mobile'
import { CloseOutline } from 'antd-mobile-icons'
import BottomDrawer from './BottomDrawer'
import ToolDetailPage, { ToolDetailContent, type LoadToolDetail } from './ToolDetailPage'
import type { ContentBlock, SubagentTask } from '../protocol/types'
import {
  DRAWER_HEADER_STYLE,
  GLASS_PANEL_STYLE,
  ICON_BUTTON_STYLE,
  FONT_SIZE_BODY,
  FONT_SIZE_COMPACT,
  FONT_SIZE_H1,
  FONT_SIZE_SECONDARY,
} from './ui'

type ToolUse = Extract<ContentBlock, { kind: 'tool_use' }>
type ToolResult = Extract<ContentBlock, { kind: 'tool_result' }>

// 抽屉列表里的一条活动。Thinking 与工具统一进同一个分组：思考块不再打断
// 连续工具，正文里也不会留下零散的披露行。
// `result` 变体只用于重连后孤立的 tool_result（找不到对应 tool_use）。
export type Activity =
  | { kind: 'thinking'; id: string; text: string }
  | { kind: 'tool'; id: string; requestId?: string; tool: ToolUse; result?: ToolResult; turnEnded?: boolean; subagent?: SubagentTask; answers?: string; children?: Activity[] }
  | { kind: 'result'; id: string; requestId?: string; toolName: string; result: ToolResult }

type ActivityStatus = 'interrupted' | 'running' | 'success' | 'failed' | 'cancelled' | 'missing'

// 抽屉是一个带两级视图的状态机：`view` 总是有值，因此不存在
// 「详情已开但没有目标活动」这类无效组合；关闭后保留 `view`，
// 退场动画期间不会闪回上一级。
type DrawerView = { kind: 'list' } | { kind: 'detail'; activity: Activity }

interface DrawerState {
  open: boolean
  view: DrawerView
}

const STATUS_LABEL: Record<ActivityStatus, string> = {
  interrupted: '已中断',
  running: '执行中',
  success: '成功',
  failed: '失败',
  cancelled: '已取消',
  missing: '结果未收到',
}

const STATUS_COLOR: Record<ActivityStatus, 'default' | 'success' | 'danger'> = {
  interrupted: 'default',
  running: 'default',
  success: 'success',
  failed: 'danger',
  cancelled: 'default',
  missing: 'default',
}

const STATUS_DOT_COLOR: Record<ActivityStatus, string> = {
  interrupted: '#8c9ab0',
  running: '#b88020',
  success: '#00b578',
  failed: '#ff3141',
  cancelled: '#8c9ab0',
  missing: '#b88020',
}

const ROW_DETAIL_LIMIT = 48

const MONO_FONT = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'

// 摘要行：灰色小字占满行宽、无背景与边框，右侧箭头提示可进入抽屉。
const SUMMARY_STYLE: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  width: '100%',
  padding: '4px 0',
  border: 'none',
  background: 'none',
  color: '#8c8c8c',
  fontSize: FONT_SIZE_BODY,
  fontFamily: 'inherit',
  textAlign: 'left',
  cursor: 'pointer',
}

const ROW_STYLE: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 10,
  width: '100%',
  padding: '10px 4px',
  border: 'none',
  background: 'none',
  fontFamily: 'inherit',
  textAlign: 'left',
  cursor: 'pointer',
}

const SECTION_LABEL_STYLE: CSSProperties = { fontSize: FONT_SIZE_COMPACT, color: '#8c8c8c' }

const BODY_TEXT_STYLE: CSSProperties = {
  fontSize: FONT_SIZE_SECONDARY,
  color: 'var(--detail-text)',
  whiteSpace: 'pre-wrap',
  wordBreak: 'break-word',
}

function useActivityStatus(activity?: Activity) {
  const connected = useContext(ActivityConnected)
  const status = activity ? statusOf(activity) : null
  return !connected && status === 'running' ? 'interrupted' : status
}

function statusOf(activity: Activity): ActivityStatus | null {
  if (activity.kind === 'thinking') return null
  if (activity.kind === 'result') return activity.result.isError ? 'failed' : 'success'
  if (activity.subagent) {
    return activity.subagent.status === 'completed' ? 'success' : activity.subagent.status
  }
  if (activity.result === undefined) return activity.turnEnded ? 'missing' : 'running'
  return activity.result.isError ? 'failed' : 'success'
}

function isAgent(activity: Activity): boolean {
  return activity.kind === 'tool' && activity.tool.toolClass === 'builtin' && ['Agent', 'Task'].includes(activity.tool.toolName)
}

function titleOf(activity: Activity, revised = false): string {
  if (activity.kind === 'thinking') return '思考过程'
  if (activity.kind === 'result') {
    return activity.toolName === '' ? '工具结果' : `工具结果：${activity.toolName}`
  }
  const tool = activity.tool
  if (revised && tool.toolClass === 'builtin') {
    const name = isAgent(activity) ? '子代理' : tool.toolName
    const summary = tool.titleSummary || firstLine(tool.preview || '') || activity.subagent?.summary
    return summary ? `${name} · ${summary}` : name
  }
  return tool.toolClass === 'mcp'
    ? `MCP：${tool.mcpServer} / ${tool.toolName}`
    : `工具：${tool.toolName}`
}

// 输入仍仅展示白名单 preview；v4 结果可包含有界纯文本 output。
function inputOf(activity: Activity): string {
  if (activity.kind === 'thinking') return activity.text
  if (activity.kind === 'result') return ''
  return activity.tool.preview ?? ''
}

function firstLine(text: string): string {
  const line = text.split('\n', 1)[0] ?? ''
  return line.length > ROW_DETAIL_LIMIT ? `${line.slice(0, ROW_DETAIL_LIMIT)}…` : line
}

// 标题统计沿用 PC：工具调用次数、命令数、改动文件数和失败数，没有时只显示“执行过程”。
function summaryOf(activities: Activity[]): string {
  const seen = new Set<string>()
  const files = new Set<string>()
  let tools = 0
  let commands = 0
  let failures = 0
  for (const activity of activities) {
    if (activity.kind === 'thinking') continue
    if (activity.kind === 'result') {
      if (activity.result.isError) failures += 1
      continue
    }
    if (seen.has(activity.tool.toolUseId)) continue
    seen.add(activity.tool.toolUseId)
    tools += 1
    const name = activity.tool.toolName
    if (name === 'Bash') commands += 1
    if (activity.result?.isError) failures += 1
    if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(name) && activity.result && !activity.result.isError) {
      const path = (activity.tool.titleSummary || activity.tool.preview || '').split('\n', 1)[0] ?? ''
      if (path) files.add(path)
    }
  }
  const parts: string[] = []
  if (tools > 0) parts.push(`${tools} 工具`)
  if (commands > 0) parts.push(`${commands} 命令`)
  if (files.size > 0) parts.push(`${files.size} 文件`)
  if (failures > 0) parts.push(`${failures} 失败`)
  return parts.join(' · ')
}

function processTitle(activities: Activity[]): string {
  const stats = summaryOf(activities)
  return stats ? `执行过程 · ${stats}` : '执行过程'
}

function Chevron({
  direction,
  size = 12,
  color = '#bfbfbf',
}: {
  direction: 'right' | 'left' | 'down'
  size?: number
  color?: string
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 12 12"
      aria-hidden="true"
      style={{
        flexShrink: 0,
        color,
        transform: direction === 'left' ? 'rotate(180deg)' : direction === 'down' ? 'rotate(90deg)' : undefined,
      }}
    >
      <path
        d="M4.5 2.5 8 6l-3.5 3.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function StatusDot({ status }: { status: ActivityStatus | null }) {
  return (
    <span
      aria-hidden="true"
      style={{
        width: 8,
        height: 8,
        flexShrink: 0,
        borderRadius: 4,
        background: status === null ? '#3478f6' : STATUS_DOT_COLOR[status],
      }}
    />
  )
}

// 状态跟在标题后面：详情里不再单独占一块区域，省下的高度留给输入正文。
function DrawerHeader({
  title,
  status,
  onBack,
  onClose,
}: {
  title: string
  status?: ActivityStatus | null
  onBack?: () => void
  onClose: () => void
}) {
  return (
    <div className="activity-drawer-header" style={DRAWER_HEADER_STYLE}>
      {onBack !== undefined && (
        <button type="button" aria-label="返回" className="activity-back" style={ICON_BUTTON_STYLE} onClick={onBack}>
          <Chevron direction="left" size={18} color="currentColor" />
        </button>
      )}
      <span
        style={{
          flex: 1,
          minWidth: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'flex-start',
          gap: 6,
        }}
      >
        <span style={{ fontSize: FONT_SIZE_H1, fontWeight: 600, color: 'var(--detail-text)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{title}</span>
        {status !== undefined && status !== null && (
          <Tag
            style={{ fontSize: FONT_SIZE_COMPACT, fontWeight: 500, padding: '0 5px', flexShrink: 0 }}
            color={STATUS_COLOR[status]}
          >
            {STATUS_LABEL[status]}
          </Tag>
        )}
      </span>
      <button type="button" aria-label="关闭" data-activity-drawer-close className="activity-drawer-action" style={ICON_BUTTON_STYLE} onClick={onClose}>
        <CloseOutline aria-hidden="true" />
      </button>
    </div>
  )
}

function Section({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <span style={SECTION_LABEL_STYLE}>{label}</span>
      <div style={GLASS_PANEL_STYLE}>{children}</div>
    </div>
  )
}

function ActivityStatusMark({ status }: { status: ActivityStatus }) {
  if (status === 'interrupted') return <span role="img" aria-label={STATUS_LABEL[status]}><SessionIcon name="interrupted" size={16} /></span>
  if (status === 'running') {
    return <span role="img" aria-label={STATUS_LABEL[status]} className="project-session-list__processing activity-running">
      <SessionIcon name="processing" size={16} />
    </span>
  }
  return <Tag style={{ fontSize: FONT_SIZE_COMPACT, fontWeight: 500, padding: '2px 10px', borderRadius: 999, flexShrink: 0, whiteSpace: 'nowrap' }} color={STATUS_COLOR[status]}>
    {STATUS_LABEL[status]}
  </Tag>
}

function ActivityRow({ activity, onOpen, revised }: { activity: Activity; onOpen: (id: string) => void; revised: boolean }) {
  const status = useActivityStatus(activity)
  const detail = revised && activity.kind === 'tool' && activity.tool.toolClass === 'builtin' ? '' : firstLine(inputOf(activity))
  const button = (
    <button type="button" data-testid="activity-row" className="activity-row" style={ROW_STYLE} onClick={() => onOpen(activity.id)}>
      <StatusDot status={status} />
      <span className="activity-row__label">
        <span style={{ fontSize: FONT_SIZE_BODY, color: 'var(--detail-text)', wordBreak: 'break-word' }}>{titleOf(activity, revised)}{revised && detail && ` · ${detail}`}</span>
        {!revised && detail && <span style={{ fontSize: FONT_SIZE_COMPACT, color: '#8c8c8c', wordBreak: 'break-word' }}>{detail}</span>}
      </span>
      {status !== null && (revised && isAgent(activity)
        ? <ActivityStatusMark status={status} />
        : <Tag style={{ fontSize: FONT_SIZE_COMPACT, fontWeight: 500, padding: '2px 10px', borderRadius: 999, flexShrink: 0, whiteSpace: 'nowrap' }} color={STATUS_COLOR[status]}>{revised && status === 'missing' ? '无结果' : STATUS_LABEL[status]}</Tag>)}
      <Chevron direction="right" />
    </button>
  )
  return revised ? <div className="activity-entry">{button}</div> : button
}

function detailContentProps(activity: Activity, requestId: string, load?: LoadToolDetail) {
  const tool = activity.kind === 'tool' ? activity.tool : undefined
  const result = activity.kind === 'thinking' ? undefined : activity.result
  return {
    toolName: tool?.toolName ?? (activity.kind === 'result' ? activity.toolName : undefined),
    thinking: activity.kind === 'thinking' ? activity.text : undefined,
    answers: activity.kind === 'tool' ? activity.answers : undefined,
    fallback: { input: tool?.preview, output: result?.output, outputTruncated: result?.truncated },
    // 同一轮可能由历史与实时两段 requestId 组成，优先用活动自身的轮次。
    requestId: (activity.kind === 'thinking' ? undefined : activity.requestId) ?? requestId,
    toolUseId: tool?.toolUseId ?? result?.toolUseId,
    resultId: result?.id,
    load: tool?.detailAvailable || result?.detailAvailable ? load : undefined,
  }
}

function SubtoolDetail({ activity, requestId, load }: { activity: Activity; requestId: string; load: LoadToolDetail }) {
  const [expanded, setExpanded] = useState(false)
  const contentId = useId()
  const status = useActivityStatus(activity)
  return <div className="subtool-detail">
    <button className="subtool-detail__toggle" type="button" aria-expanded={expanded} aria-controls={expanded ? contentId : undefined}
      onClick={() => setExpanded(value => !value)}>
      <span>{titleOf(activity, true)}</span>
      {status && <ActivityStatusMark status={status} />}
      <Chevron direction={expanded ? 'down' : 'right'} />
    </button>
    {expanded && <div className="subtool-detail__body" id={contentId}>
      <ToolDetailContent {...detailContentProps(activity, requestId, load)} />
    </div>}
  </div>
}

export function ActivitySummary({ activities, variant = 'inline', onOpen }: {
  activities: Activity[]
  variant?: 'inline' | 'card'
  onOpen: () => void
}) {
  const stats = summaryOf(activities)
  return <button
    type="button"
    data-testid="activity-group-summary"
    className={`activity-summary activity-summary--${variant}`}
    style={SUMMARY_STYLE}
    onClick={onOpen}
  >
    <SessionIcon name="steps" size="1.1em" style={{ color: '#3478f6' }} />
    <span style={{ flex: stats === '' ? 1 : undefined, flexShrink: 0, color: 'var(--detail-text)', fontSize: FONT_SIZE_BODY, fontWeight: 500 }}>执行过程</span>
    {stats !== '' && <span aria-hidden="true" style={{ flexShrink: 0, fontSize: FONT_SIZE_COMPACT }}>·</span>}
    {stats !== '' && <span style={{ flex: 1, fontSize: FONT_SIZE_COMPACT, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{stats}</span>}
    <Chevron direction="right" />
  </button>
}

// 工具详情显示输入预览和 v4 文本结果；旧宿主没有结果时明确提示。
function ActivityDetail({ activity }: { activity: Activity }) {
  const input = inputOf(activity)
  const result = activity.kind === 'thinking' ? undefined : activity.result
  const emptyMessage =
    activity.kind === 'result'
      ? '工具结果正文未下发，请在电脑端查看'
      : '本工具未提供输入预览'
  return (
    <div
      data-testid="activity-detail"
      style={{
        flex: 1,
        display: 'flex',
        flexDirection: 'column',
        gap: 14,
        padding: '12px 12px 20px',
        overflowY: 'auto',
      }}
    >
      {activity.kind === 'thinking' ? (
        <Section label="内容">
          <div style={{ ...BODY_TEXT_STYLE, color: input === '' ? '#8c8c8c' : BODY_TEXT_STYLE.color }}>
            {input === '' ? '本思考步骤未提供可展示内容' : input}
          </div>
        </Section>
      ) : activity.kind === 'result' ? (
        <Section label="结果">
          <div style={BODY_TEXT_STYLE}>{result?.output || emptyMessage}</div>
          {result?.truncated && <div style={SECTION_LABEL_STYLE}>结果过长，已截断，请在电脑端查看完整内容</div>}
        </Section>
      ) : (
        <><Section label="输入">
          {input === '' ? (
            <div style={{ ...BODY_TEXT_STYLE, color: '#8c8c8c' }}>本工具未提供输入预览</div>
          ) : (
            <div style={{ ...BODY_TEXT_STYLE, fontFamily: MONO_FONT }}>{input}</div>
          )}
        </Section>
        {result && <Section label="结果"><div style={{ ...BODY_TEXT_STYLE, fontFamily: MONO_FONT }}>{result.output || '此工具未返回文本内容'}</div>{result.truncated && <div style={SECTION_LABEL_STYLE}>结果过长，已截断，请在电脑端查看完整内容</div>}</Section>}</>
      )}
    </div>
  )
}

// B2 会话详情：连续的结构化活动收进一行摘要，点击从底部弹出抽屉，
// 展开不再挤占正文空间；抽屉内点击某条活动推进二级详情视图。
// 两级视图共用同一个 Popup：避开两层遮罩叠加，也不会在切换动画
// 期间同时保留两份内容。
function processGroups(items: (Activity | string)[]) {
  const groups: (Activity[] | string)[] = []
  for (const item of items) {
    const previous = groups[groups.length - 1]
    if (typeof item === 'string') groups.push(item)
    else if (item.kind === 'tool' && Array.isArray(previous) && previous[0].kind === 'tool') previous.push(item)
    else groups.push([item])
  }
  return groups
}

export default function ActivityGroup({ process, activities, variant = 'inline', requestId = '', loadToolDetail, drawerOnly = false, rows = false }: {
  activities: Activity[]
  variant?: 'inline' | 'card'
  requestId?: string
  loadToolDetail?: LoadToolDetail
  rows?: boolean
  process?: (Activity | string)[]
  drawerOnly?: boolean
}) {
  const [drawer, setDrawer] = useState<DrawerState | null>(drawerOnly ? { open: true, view: { kind: 'list' } } : null)
  const close = () => setDrawer(current => current && { ...current, open: false })
  const openList = useCallback(() => setDrawer({ open: true, view: { kind: 'list' } }), [])
  const openDetail = (activityId: string) => {
    const activity = activities.find(item => item.id === activityId)
    if (activity) setDrawer({ open: true, view: { kind: 'detail', activity } })
  }
  const summary = processTitle(activities)
  const view = drawer?.view
  const revised = loadToolDetail !== undefined
  const detail =
    view?.kind === 'detail'
      ? activities.find(item => item.id === view.activity.id) ?? view.activity
      : undefined
  const usePage = revised && drawer?.open === true && detail !== undefined
  const status = useActivityStatus(detail)

  return (
    <div
      className={rows ? 'activity-list--compact' : undefined}
      data-testid="activity-group"
      data-drawer={drawer?.open ? drawer.view.kind : 'closed'}
      style={drawerOnly ? { display: 'contents' } : { width: '100%' }}
    >
      {rows && activities.map(activity => <ActivityRow key={activity.id} activity={activity} onOpen={openDetail} revised={revised} />)}
      {!rows && !drawerOnly && <ActivitySummary activities={activities} variant={variant} onOpen={openList} />}

      <BottomDrawer
        visible={drawer?.open === true}
        covered={usePage}
        onMaskClick={close}
      >
        {drawer !== null && (revised || detail === undefined ? (
          <>
            <DrawerHeader title={summary} onClose={close} />
            <div
              data-testid="activity-list"
              className={revised ? 'activity-list--compact activity-list--drawer' : undefined}
              style={{
                position: 'relative',
                display: 'flex',
                flexDirection: 'column',
                gap: revised ? 12 : 0,
                padding: '12px 16px max(20px, env(safe-area-inset-bottom, 0px))',
                overflowY: 'auto',
              }}
            >
              {processGroups(process ?? activities).map((group, index) => {
                if (typeof group === 'string') return <div key={index} style={{ padding: '4px 4px', lineHeight: 1.6, overflowWrap: 'anywhere' }}><MessageMarkdown text={group} /></div>
                const rows = group.map(activity => <ActivityRow key={activity.id} activity={activity} onOpen={openDetail} revised={revised} />)
                if (!revised) return rows
                return group.length > 1
                  ? <details key={group[0].id} open><summary>{group.length} 次工具调用<Chevron direction="right" /></summary>{rows}</details>
                  : <div key={group[0].id} className="activity-single-card">{rows}</div>
              })}
            </div>
          </>
        ) : (
          <>
            <DrawerHeader
              title={titleOf(detail)}
              status={status}
              onBack={openList}
              onClose={close}
            />
            <ActivityDetail activity={detail} />
            <AiNotice execution />
          </>
        ))}
      </BottomDrawer>
      {usePage && <ToolDetailPage
        key={detail.id}
        title={titleOf(detail, true)}
        status={status && (isAgent(detail) ? <ActivityStatusMark status={status} /> : <Tag color={STATUS_COLOR[status]}>{revised && status === 'missing' ? '无结果' : STATUS_LABEL[status]}</Tag>)}
        {...detailContentProps(detail, requestId, loadToolDetail)}
        subtools={isAgent(detail) && detail.kind === 'tool' && loadToolDetail ? (
          <section className="subtool-list">
            <h2>子工具{detail.children?.length ? `（${detail.children.length}）` : ''}</h2>
            {detail.children?.length
              ? detail.children.map(child => <SubtoolDetail key={child.id} activity={child} requestId={requestId} load={loadToolDetail} />)
              : <p className="tool-detail-page__note">暂未收到子工具</p>}
          </section>
        ) : undefined}
        onBack={openList}
      />}
    </div>
  )
}
