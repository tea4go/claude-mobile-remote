import { memo } from 'react'
import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { FONT_SIZE_BODY, FONT_SIZE_H1, FONT_SIZE_H2, FONT_SIZE_SUB } from './ui'

interface MessageMarkdownProps {
  text: string
  wrapCode?: boolean
}

// 安全约束（B1）：不启用 rehype-raw，raw HTML 一律按纯文本转义；
// 不使用 dangerouslySetInnerHTML；禁用 img 以避免加载远程资源；
// URL 由 react-markdown 内建过滤，javascript: 等协议不会产出可执行 href。
const DISALLOWED_ELEMENTS = ['img']

const codeBlockStyle: React.CSSProperties = {
  margin: '12px 0',
  padding: '12px 14px',
  background: 'var(--code-block-bg, #f6f8fa)',
  color: 'var(--detail-text, #1f2937)',
  // 与表格同理：正文区无气泡背景，偏白底色下光靠底色差很容易看不出
  // 代码块边界，因此补一条网格线。
  border: '1px solid var(--table-border, #e3e6ec)',
  borderRadius: 10,
  overflowX: 'auto',
  whiteSpace: 'pre',
  fontSize: FONT_SIZE_BODY,
  lineHeight: 1.55,
}

const inlineCodeStyle: React.CSSProperties = {
  padding: '2px 6px',
  marginInline: 2,
  background: 'var(--code-inline-bg, #e6ebf6)',
  color: 'var(--code-inline-text, #7b92be)',
  borderRadius: 6,
  fontSize: FONT_SIZE_SUB,
  lineHeight: 1.4,
  wordBreak: 'break-all',
}

// 表格必须自己提供底色：正文区没有气泡背景，单元格透明时页面底色会
// 直接透上来，表格就和背景糊成一片。外层容器负责画圆角边框，内层 table
// 用 border-collapse: collapse + border-style: hidden 消除最外圈单元格边框，
// 避免圆角裁切边框或与外框叠成双线。
const TABLE_LINE = 'var(--table-border, #e3e6ec)'

const tableWrapStyle: React.CSSProperties = {
  overflowX: 'auto',
  margin: '10px 0',
  background: 'var(--table-bg, #fff)',
  border: `1px solid ${TABLE_LINE}`,
  borderRadius: 10,
  boxShadow: 'var(--card-shadow, 0 1px 2px rgba(15, 23, 42, 0.05))',
}

const tableCellStyle: React.CSSProperties = {
  border: `1px solid ${TABLE_LINE}`,
  padding: '8px 10px',
  whiteSpace: 'nowrap',
  color: 'var(--detail-text, #1f2937)',
}

const components: Components = {
  // 外链统一新窗口打开并阻断 referrer 与 window.opener。
  a: ({ children, href }) => (
    <a href={href} target="_blank" rel="noreferrer noopener">
      {children}
    </a>
  ),
  // 段落保留软换行，贴合 Claude 流式文本的原始排版。
  h1: ({ children }) => <h1 style={{ margin: '20px 0 8px', fontSize: FONT_SIZE_H1, fontWeight: 600, lineHeight: 1.4 }}>{children}</h1>,
  h2: ({ children }) => <h2 style={{ margin: '20px 0 8px', fontSize: FONT_SIZE_H2, fontWeight: 600, lineHeight: 1.4 }}>{children}</h2>,
  h3: ({ children }) => <h3 style={{ margin: '16px 0 6px', fontSize: FONT_SIZE_BODY, fontWeight: 600, lineHeight: 1.45 }}>{children}</h3>,
  h4: ({ children }) => <h4 style={{ margin: '16px 0 6px', fontSize: FONT_SIZE_BODY, fontWeight: 600, lineHeight: 1.45 }}>{children}</h4>,
  p: ({ children }) => <p style={{ margin: '0 0 10px', lineHeight: 1.65, whiteSpace: 'pre-wrap' }}>{children}</p>,
  pre: ({ children }) => <pre style={codeBlockStyle}>{children}</pre>,
  // 代码块由 pre 提供容器样式，只给行内代码加背景。
  code: ({ children, className }) =>
    className === undefined ? (
      <code style={inlineCodeStyle}>{children}</code>
    ) : (
      <code className={className}>{children}</code>
    ),
  table: ({ children }) => (
    <div style={tableWrapStyle}>
      <table style={{ borderCollapse: 'collapse', borderStyle: 'hidden', minWidth: '100%', fontSize: FONT_SIZE_BODY, background: 'var(--table-bg, #fff)', color: 'var(--detail-text, #1f2937)' }}>
        {children}
      </table>
    </div>
  ),
  th: ({ children }) => (
    <th style={{ ...tableCellStyle, background: 'var(--table-header-bg, #f5f7fa)', color: 'var(--detail-text, #1f2937)' }}>{children}</th>
  ),
  td: ({ children }) => <td style={tableCellStyle}>{children}</td>,
  // 列表属于正文，保持随宽度自然折行；只有表格和代码块走横向滚动。
  ul: ({ children }) => <ul style={{ margin: '6px 0 10px', paddingLeft: 20 }}>{children}</ul>,
  ol: ({ children }) => <ol style={{ margin: '6px 0 10px', paddingLeft: 20 }}>{children}</ol>,
}

const wrappedCodeComponents: Components = {
  ...components,
  pre: ({ children }) => <pre style={{ ...codeBlockStyle, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{children}</pre>,
}

// Claude 文本的受限 Markdown 渲染（B1）：只支持 Markdown 文本、GFM
// 表格/删除线和代码块；HarmonyOS NEXT 复用同一受限语法语义，不复用本组件。
// 普通消息的表格和代码块横向滚动，工具详情单独开启代码折行。
function MessageMarkdown({ text, wrapCode }: MessageMarkdownProps) {
  return (
    <div className="message-markdown">
      <Markdown
        remarkPlugins={[remarkGfm]}
        disallowedElements={DISALLOWED_ELEMENTS}
        components={wrapCode ? wrappedCodeComponents : components}
      >
        {text}
      </Markdown>
    </div>
  )
}

export default memo(MessageMarkdown)
