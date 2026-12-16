import type { PermissionMode } from '../protocol/types'
import type { CSSProperties } from 'react'

// 应用正文使用 antd-mobile 的字号变量，而不是在组件里写死 px。
// 这样主题或宿主环境调整字号时，普通内容、辅助信息和控件会一起变化。
export const FONT_SIZE_BODY = 'var(--adm-font-size-9)'
export const FONT_SIZE_SECONDARY = 'var(--adm-font-size-7)'
export const FONT_SIZE_COMPACT = 'var(--adm-font-size-6)'

// 共享视觉常量：按钮尺寸集中一处，避免各组件抄出不一致的内边距与字号。
// antd-mobile 的默认档按中文字号偏大（17px 字 + 7px 上下内边距），
// 这里用行内样式覆盖，保持点按区域可用但不再抢视觉。

// 行内次要操作：取消、重命名、审批决议等跟随文字排布的按钮。
export const COMPACT_BUTTON_STYLE: CSSProperties = {
  fontSize: FONT_SIZE_COMPACT,
  lineHeight: 1.4,
  padding: '4px 12px',
  borderRadius: 6,
}

// 独占一行的主操作：配对页连接、列表新增配对。比行内按钮高一档，
// 仍明显小于 antd-mobile 默认档。
export const BLOCK_BUTTON_STYLE: CSSProperties = {
  fontSize: FONT_SIZE_BODY,
  lineHeight: 1.4,
  padding: '8px 12px',
  borderRadius: 8,
}

export const PAGE_BACKGROUND = 'var(--detail-bg)'
export const SESSION_BACKGROUND = PAGE_BACKGROUND

// 导航与输入栏共用详情页底色。
export const GLASS_SURFACE_STYLE: CSSProperties = {
  background: PAGE_BACKGROUND, color: 'var(--detail-text)',
  backdropFilter: 'blur(20px) saturate(180%)',
  WebkitBackdropFilter: 'blur(20px) saturate(180%)',
} as CSSProperties

// 抽屉内的分区容器跟随控件配色。
export const GLASS_PANEL_STYLE: CSSProperties = {
  background: 'var(--detail-control)',
  border: '1px solid var(--page-border)',
  borderRadius: 10,
  padding: '10px 12px',
}

// 抽屉遮罩：必须比 antd-mobile 默认档淡得多。抽屉自身开了
// backdropFilter，而遮罩就在它背后——默认的 rgba(0,0,0,0.55) 会被采样
// 进模糊结果，把整个抽屉染成灰面（这正是「玻璃做不出来」的原因）。
// 遮罩仍然存在，因此点击拦截与 onMaskClick 行为不变。
export const DRAWER_MASK_STYLE: CSSProperties = {
  background: 'rgba(15, 23, 42, 0.16)',
}

// 底部抽屉的容器：活动详情与待处理事项共用，限高后由内部自行滚动。
// 抽屉与页面共享主题色。
export const DRAWER_SHEET_STYLE: CSSProperties = {
  background: PAGE_BACKGROUND, color: 'var(--detail-text)',
  borderTop: '1px solid rgba(255, 255, 255, 0.75)',
  boxShadow: '0 -12px 40px rgba(15, 23, 42, 0.12)',
  borderTopLeftRadius: 28,
  borderTopRightRadius: 28,
  maxHeight: 'min(86dvh, calc(100dvh - 48px))',
  minHeight: 'min(42dvh, 320px)',
  display: 'flex',
  flexDirection: 'column',
} as CSSProperties

// 抽屉标题行：左右各留一个图标位，标题居中。分隔线取极淡的冷灰，
// 在透亮玻璃上不留脏边。
export const DRAWER_HEADER_STYLE: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  padding: '12px 12px 8px',
  borderBottom: '1px solid rgba(15, 23, 42, 0.06)',
}

// 抽屉标题行上的返回/关闭按钮：点按区域 32px，视觉只有一个符号。
export const ICON_BUTTON_STYLE: CSSProperties = {
  width: 44,
  height: 44,
  flexShrink: 0,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  border: 'none',
  background: 'none',
  color: 'var(--detail-text)',
  fontSize: 24,
  fontFamily: 'inherit',
  lineHeight: 1,
  cursor: 'pointer',
}

export const PERMISSION_OPTIONS = [
  { label: '默认', value: 'default' },
  { label: '自动接受编辑', value: 'acceptEdits' },
  { label: '计划', value: 'plan' },
  { label: '绕过权限', value: 'bypassPermissions' },
] satisfies Array<{ label: string; value: PermissionMode }>
