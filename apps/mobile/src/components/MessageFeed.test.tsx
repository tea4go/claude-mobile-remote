import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useRef } from 'react'
import { describe, expect, test, vi } from 'vitest'
import MessageFeed from './MessageFeed'
import { mergePCHistory } from './pcHistoryTimeline'
import type { Message } from '../session/reducer'

function claude(overrides: Partial<Extract<Message, { kind: 'claude' }>> = {}): Message {
  return {
    kind: 'claude',
    requestId: 'req-1',
    source: 'terminal',
    text: '',
    status: 'streaming',
    error: null,
    ...overrides,
  }
}

function block(b: Extract<Message, { kind: 'block' }>['block'], requestId = 'req-1'): Message {
  return { kind: 'block', requestId, block: b }
}

function input(overrides: Partial<Extract<Message, { kind: 'input' }>> = {}): Message {
  return {
    kind: 'input',
    source: 'mobile',
    requestId: 'req-1',
    text: '你好',
    status: 'accepted',
    ...overrides,
  }
}

describe('MessageFeed', () => {
  test('外部内容滚动区向上阅读时不被新消息拉到底部', () => {
    const scrollIntoView = vi.fn()
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: scrollIntoView,
    })
    function DetailFeed({ text }: { text: string }) {
      const scrollRef = useRef<HTMLDivElement>(null)
      return <div ref={scrollRef} data-testid="detail-scroll">
        <MessageFeed messages={[claude({ text })]} scrollContainerRef={scrollRef} />
      </div>
    }
    const { rerender } = render(<DetailFeed text="第一段" />)
    const scroll = screen.getByTestId('detail-scroll')
    Object.defineProperties(scroll, {
      scrollTop: { configurable: true, value: 100, writable: true },
      scrollHeight: { configurable: true, value: 1000 },
      clientHeight: { configurable: true, value: 400 },
    })
    fireEvent.scroll(scroll)
    scrollIntoView.mockClear()
    rerender(<DetailFeed text="第一段第二段" />)
    expect(scrollIntoView).not.toHaveBeenCalled()
    expect(screen.getByTestId('message-feed').style.overflowY).toBe('')
  })

  test('历史首屏定位到底部，前插一页后保留原消息的屏幕位置', () => {
    function Detail({ ids }: { ids: string[] }) {
      const ref = useRef<HTMLDivElement>(null)
      return <div ref={ref} data-message-scroll="" data-testid="scroll">
        <MessageFeed historyIds={new Set(ids)} messages={ids.map(id => input({ requestId: id }))} scrollContainerRef={ref} />
      </div>
    }
    const view = render(<Detail ids={[]} />)
    const scroll = screen.getByTestId('scroll')
    Object.defineProperties(scroll, { scrollHeight: { value: 900, configurable: true }, clientHeight: { value: 300 } })
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const index = Array.from(scroll.querySelectorAll('[data-history-id]')).indexOf(this)
      return { top: index < 0 ? 0 : index * 200 - scroll.scrollTop } as DOMRect
    })
    try {
      view.rerender(<Detail ids={['a', 'b']} />)
      expect(scroll.scrollTop).toBe(900) // jsdom does not clamp to scrollHeight - clientHeight
      fireEvent.scroll(scroll, { target: { scrollTop: 580 } })
      view.rerender(<Detail ids={['a', 'b']} />)
      expect(scroll.scrollTop).toBe(580)
      fireEvent.scroll(scroll, { target: { scrollTop: 10 } })
      view.rerender(<Detail ids={['older', 'a', 'b']} />)
      expect(scroll.scrollTop).toBe(210)
      Object.defineProperty(scroll, 'scrollHeight', { value: 1200 })
      view.rerender(<Detail ids={['turn-start', 'a', 'b']} />)
      expect(scroll.scrollTop).toBe(510)
    } finally { rect.mockRestore() }
  })

  test('流式文本变化时在底部自动滚动', () => {
    const scrollIntoView = vi.fn()
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: scrollIntoView,
    })
    const first = render(<MessageFeed messages={[claude({ text: '第一段' })]} />)
    scrollIntoView.mockClear()

    first.rerender(<MessageFeed messages={[claude({ text: '第一段第二段' })]} />)

    expect(scrollIntoView).toHaveBeenCalled()
  })

  test('用户向上阅读时新消息不强制滚到底部', () => {
    const scrollIntoView = vi.fn()
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: scrollIntoView,
    })
    const { getByTestId, rerender } = render(<MessageFeed messages={[claude({ text: '第一段' })]} />)
    const feed = getByTestId('message-feed')
    Object.defineProperties(feed, {
      scrollTop: { configurable: true, value: 100, writable: true },
      scrollHeight: { configurable: true, value: 1000 },
      clientHeight: { configurable: true, value: 400 },
    })
    fireEvent.scroll(feed)
    scrollIntoView.mockClear()

    rerender(<MessageFeed messages={[claude({ text: '第一段第二段' })]} />)

    expect(scrollIntoView).not.toHaveBeenCalled()
  })

  test('本页面手机输入展示正文与已接收', () => {
    const messages: Message[] = [
      input({ source: 'mobile', requestId: 'req-1', text: '你好', status: 'accepted' }),
    ]
    render(<MessageFeed messages={messages} />)
    expect(screen.getByText('你好')).toBeInTheDocument()
    expect(screen.getByText(/已接收/)).toBeInTheDocument()
  })

  test('结果未知的手机输入展示提示', () => {
    const messages: Message[] = [
      input({ source: 'mobile', requestId: null, text: '你好', status: 'unknown' }),
    ]
    render(<MessageFeed messages={messages} />)
    expect(screen.getByText(/结果未知/)).toBeInTheDocument()
  })

  test('PC 输入展示正文与电脑端标识（A5.1）', () => {
    const messages: Message[] = [
      input({ source: 'terminal', requestId: 'req-pc', text: '来自电脑的问题', status: null }),
    ]
    render(<MessageFeed messages={messages} />)
    expect(screen.getByText('来自电脑的问题')).toBeInTheDocument()
    expect(screen.getByText(/电脑端/)).toBeInTheDocument()
  })

  test('其他手机连接的输入只显示手机端标识，无确认状态（A5.1）', () => {
    const messages: Message[] = [
      input({ source: 'mobile', requestId: 'req-other', text: '另一台手机', status: null }),
    ]
    render(<MessageFeed messages={messages} />)
    expect(screen.getByText('另一台手机')).toBeInTheDocument()
    expect(screen.getByText(/手机端/)).toBeInTheDocument()
    expect(screen.queryByText(/已接收/)).not.toBeInTheDocument()
    expect(screen.queryByText(/结果未知/)).not.toBeInTheDocument()
  })

  // D52：回答提交后必须能在消息流里看到选了什么，包括多选。
  test('答案回显展示问题与所选取值', () => {
    const messages: Message[] = [
      {
        kind: 'answer',
        requestId: 'req-1',
        answers: [
          { questionId: 'q1', header: '框架', question: '选哪个框架？', values: ['React'] },
          { questionId: 'q2', header: '', question: '选哪些端？', values: ['iOS', 'Android'] },
        ],
      },
    ]
    render(<MessageFeed messages={messages} />)
    expect(screen.getByTestId('answer-echo').querySelector('.adm-tag')).toBeNull()
    expect(screen.getByText('你的回答')).toBeInTheDocument()
    expect(screen.getByText('框架')).toBeInTheDocument()
    expect(screen.getByText('选哪些端？')).toBeInTheDocument()
    expect(screen.getByText('React')).toBeInTheDocument()
    expect(screen.getByText('iOS')).toBeInTheDocument()
    expect(screen.getByText('Android')).toBeInTheDocument()
  })

  test('Claude 流式文本按纯文本渲染并保留换行', () => {
    const messages: Message[] = [claude({ text: '第一行\n第二行' })]
    const { container } = render(<MessageFeed messages={messages} />)
    expect(container.textContent).toContain('第一行\n第二行')
  })

  test('Turn 失败展示错误信息', () => {
    const messages: Message[] = [
      claude({ status: 'failed', error: { code: 'internal', message: 'boom' } }),
    ]
    render(<MessageFeed messages={messages} />)
    expect(screen.getByText(/boom/)).toBeInTheDocument()
  })
})

describe('MessageFeed：Markdown 渲染边界（B1）', () => {
  test('Claude 文本按 Markdown 渲染列表与代码块', () => {
    const messages: Message[] = [claude({ text: '- 步骤一\n- 步骤二\n\n```go\nfmt.Println(1)\n```' })]
    const { container } = render(<MessageFeed messages={messages} />)
    expect(container.querySelectorAll('li')).toHaveLength(2)
    expect(container.querySelector('pre code')?.textContent).toContain('fmt.Println(1)')
  })

  test('Claude 文本中的恶意 HTML 不进入 DOM', () => {
    const messages: Message[] = [claude({ text: '<img src=x onerror="x()"><script>x()</script>' })]
    const { container } = render(<MessageFeed messages={messages} />)
    expect(container.querySelector('img:not(button img)')).toBeNull()
    expect(container.querySelector('script')).toBeNull()
  })

  test('输入消息按 Markdown 渲染', () => {
    const messages: Message[] = [input({ text: '**不要加粗** 和 `不要代码`' })]
    const { container } = render(<MessageFeed messages={messages} />)
    expect(container.querySelector('strong')).toHaveTextContent('不要加粗')
    expect(container.querySelector('code')).toHaveTextContent('不要代码')
  })

  test('空 Claude 文本不渲染消息气泡', () => {
    const { container } = render(<MessageFeed messages={[claude({ text: '' })]} />)
    expect(container.querySelector('p')).toBeNull()
    // 没有任何可展示内容的占位消息整条跳过，不留下孤立的来源标记。
    expect(container.textContent).not.toContain('Claude')
  })

  test('取消与失败即使没有正文也仍然留痕', () => {
    const cancelled = render(<MessageFeed messages={[claude({ text: '', status: 'cancelled' })]} />)
    expect(cancelled.getByText('已取消')).toBeInTheDocument()
    cancelled.unmount()
    const failed = render(
      <MessageFeed
        messages={[claude({ text: '', status: 'failed', error: { code: 'internal', message: 'boom' } })]}
      />,
    )
    expect(failed.getByText(/boom/)).toBeInTheDocument()
  })
})

describe('MessageFeed：结构化活动分组（B2 §6）', () => {
  test('执行过程与最终回复合并为一块面板，点击标题打开步骤抽屉', () => {
    const messages: Message[] = []
    for (let i = 0; i < 8; i += 1) {
      messages.push(claude({ text: `过程${i}` }))
      messages.push(block({ id: `step-${i}`, kind: 'thinking', thinking: `思考${i}` }))
    }
    messages.push(claude({ text: '最终答复', status: 'done' }))
    render(<MessageFeed messages={messages} />)
    const panel = screen.getByTestId('turn-panel')
    expect(within(panel).getByText('执行过程')).toBeInTheDocument()
    expect(within(panel).getByText('执行过程')).toBeInTheDocument()
    expect(within(panel).queryByText(/\d+ 工具/)).not.toBeInTheDocument()
    expect(within(panel).getByText('最终答复')).toBeInTheDocument()
    expect(screen.getAllByText('内容均由AI生成，仅供参考')).toHaveLength(1)
    expect(within(panel).getByText('最终回答').style.borderTop).toContain('1px')
    expect(screen.queryByText('展开执行过程')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('activity-group-summary'))
    expect(screen.getAllByTestId('activity-row')).toHaveLength(8)
    expect(screen.queryByText('收起执行过程')).not.toBeInTheDocument()
  })

  test('同一轮的历史段与实时段属于同一块回复面板', () => {
    const tool = { kind: 'tool_use' as const, toolClass: 'builtin' as const, toolName: 'Bash', mcpServer: '' }
    render(<MessageFeed messages={[
      input({ requestId: 'turn-live', text: '问题' }),
      block({ ...tool, id: 'h1', toolUseId: 'hu-1' }, 'turn-history'),
      claude({ requestId: 'turn-history', text: '已完成的段落', status: 'done' }),
      block({ ...tool, id: 'l1', toolUseId: 'lu-1', toolName: 'Read' }, 'turn-live'),
      claude({ requestId: 'turn-live', text: '继续输出', status: 'streaming' }),
    ]} />)
    const panels = screen.getAllByTestId('turn-panel')
    expect(panels).toHaveLength(1)
    expect(within(panels[0]!).getAllByText('执行过程')).toHaveLength(1)
    expect(within(panels[0]!).getByText('2 工具 · 1 命令')).toBeInTheDocument()
    expect(within(panels[0]!).getByText('已完成的段落')).toBeInTheDocument()
    expect(within(panels[0]!).getByText('继续输出')).toBeInTheDocument()
    expect(within(panels[0]!).queryByText('最终回答')).not.toBeInTheDocument()
  })

  test('新的用户输入另起一块回复面板', () => {
    const tool = { kind: 'tool_use' as const, toolClass: 'builtin' as const, toolName: 'Bash', mcpServer: '' }
    render(<MessageFeed messages={[
      input({ requestId: 'first', text: '第一问' }),
      block({ ...tool, id: 't1', toolUseId: 'tu-1' }, 'first'),
      claude({ requestId: 'first', text: '第一答', status: 'done' }),
      input({ requestId: 'second', text: '第二问' }),
      block({ ...tool, id: 't2', toolUseId: 'tu-2' }, 'second'),
      claude({ requestId: 'second', text: '第二答', status: 'streaming' }),
    ]} />)
    const panels = screen.getAllByTestId('turn-panel')
    expect(panels).toHaveLength(2)
    expect(within(panels[0]!).getByText('第一答')).toBeInTheDocument()
    expect(within(panels[0]!).getByText('最终回答')).toBeInTheDocument()
    expect(within(panels[1]!).getByText('第二答')).toBeInTheDocument()
    expect(within(panels[1]!).queryByText('最终回答')).not.toBeInTheDocument()
  })

  test('已完成轮次的结构不随会话是否正在执行而变化', () => {
    const finished: Message[] = [
      block({ id: 'tool-1', kind: 'tool_use', toolUseId: 'tu-1', toolClass: 'builtin', toolName: 'Bash', mcpServer: '' }, 'done-turn'),
      claude({ requestId: 'done-turn', text: '旧回答', status: 'done' }),
    ]
    const view = render(<MessageFeed messages={finished} />)
    const idlePanel = view.getByTestId('turn-panel')
    expect(within(idlePanel).getByText('1 工具 · 1 命令')).toBeInTheDocument()
    expect(within(idlePanel).getByText('最终回答')).toBeInTheDocument()
    view.rerender(<MessageFeed messages={[
      ...finished,
      input({ requestId: 'running-turn', text: '新问题' }),
      block({ id: 'tool-2', kind: 'tool_use', toolUseId: 'tu-2', toolClass: 'builtin', toolName: 'Read', mcpServer: '' }, 'running-turn'),
      claude({ requestId: 'running-turn', text: '处理中', status: 'streaming' }),
    ]} />)
    const panels = view.getAllByTestId('turn-panel')
    expect(panels).toHaveLength(2)
    expect(within(panels[0]!).getByText('1 工具 · 1 命令')).toBeInTheDocument()
    expect(within(panels[0]!).getByText('最终回答')).toBeInTheDocument()
    expect(within(panels[1]!).queryByText('最终回答')).not.toBeInTheDocument()
  })

  test('流式执行时新步骤实时并入执行过程，回复仍留在同一面板', () => {
    const messages: Message[] = []
    for (let i = 0; i < 12; i += 1) {
      messages.push(block({ id: `step-${i}`, kind: 'thinking', thinking: `思考${i}` }))
    }
    messages.push(claude({ text: '处理中', status: 'streaming' }))
    const { rerender } = render(<MessageFeed messages={messages} />)
    expect(within(screen.getByTestId('turn-panel')).getByText('执行过程')).toBeInTheDocument()
    expect(within(screen.getByTestId('turn-panel')).queryByText(/\d+ 工具/)).not.toBeInTheDocument()
    expect(screen.queryByText('最终回答')).not.toBeInTheDocument()
    rerender(<MessageFeed messages={[
      ...messages,
      block({ id: 'tool-13', kind: 'tool_use', toolUseId: 'tu-13', toolClass: 'builtin', toolName: 'Bash', mcpServer: '' }),
    ]} />)
    const panel = screen.getByTestId('turn-panel')
    expect(within(panel).getByText('1 工具 · 1 命令')).toBeInTheDocument()
    expect(within(panel).getByText('处理中')).toBeInTheDocument()
    expect(screen.getAllByTestId('turn-panel')).toHaveLength(1)
  })

  test('只依据工具所属轮次判定未收到结果，并隔离相同工具 ID', () => {
    const use = { id: 'tool-1', kind: 'tool_use' as const, toolUseId: 'shared', toolClass: 'builtin' as const, toolName: 'Bash', mcpServer: '' }
    render(<MessageFeed messages={[
      claude({ requestId: 'old', status: 'done' }),
      { kind: 'block', requestId: 'old', block: use },
      claude({ requestId: 'new', status: 'streaming' }),
      { kind: 'block', requestId: 'new', block: { ...use, id: 'tool-2' } },
      { kind: 'block', requestId: 'new', block: { id: 'result', kind: 'tool_result', toolUseId: 'shared', isError: false } },
    ]} />)
    const groups = screen.getAllByTestId('activity-group-summary')
    expect(groups).toHaveLength(1)
    fireEvent.click(groups[0]!)
    expect(screen.getByText('结果未收到')).toBeInTheDocument()
    expect(screen.getByText('成功')).toBeInTheDocument()
  })


  test('结构化块只在正文里留一行摘要，不渲染活动内容', () => {
    const { container } = render(
      <MessageFeed
        messages={[block({ id: 'b1', kind: 'thinking', thinking: '先看现有实现' })]}
      />,
    )
    expect(screen.getByText('执行过程')).toBeInTheDocument()
    expect(screen.queryByText(/\d+ 工具/)).not.toBeInTheDocument()
    expect(container.textContent).not.toContain('只读占位')
  })

  test('思考与工具合并进同一个分组，思考不再打断连续工具', () => {
    render(
      <MessageFeed
        messages={[
          block({ id: 'b1', kind: 'thinking', thinking: '先看现有实现' }),
          block({ id: 'b2', kind: 'tool_use', toolUseId: 'tu-1', toolClass: 'builtin', toolName: 'Bash', mcpServer: '' }),
          block({ id: 'b3', kind: 'thinking', thinking: '再改代码' }),
          block({ id: 'b4', kind: 'tool_use', toolUseId: 'tu-2', toolClass: 'builtin', toolName: 'Read', mcpServer: '' }),
        ]}
      />,
    )
    expect(screen.getAllByTestId('activity-group')).toHaveLength(1)
    expect(screen.getByText('2 工具 · 1 命令')).toBeInTheDocument()
  })

  test('执行过程摘要始终位于该轮最终回复之前', () => {
    const { container } = render(
      <MessageFeed
        messages={[
          claude({ text: '开始处理', status: 'done' }),
          block({
            id: 'b2',
            kind: 'tool_use',
            toolUseId: 'tu-1',
            toolClass: 'builtin',
            toolName: 'Bash',
            mcpServer: '',
          }),
          claude({ requestId: 'req-2', text: '处理完成' }),
        ]}
      />,
    )
    const text = container.textContent ?? ''
    expect(text.indexOf('执行过程')).toBeLessThan(text.indexOf('开始处理'))
    expect(text.indexOf('开始处理')).toBeLessThan(text.indexOf('处理完成'))
  })

  test('turn_started 的空占位消息不切开活动摘要与正文', () => {
    // 真实顺序（reducer）：输入 → 空占位 → 内容块 → 带正文的另一条 Claude 消息。
    const { container } = render(
      <MessageFeed
        messages={[
          input({ text: '你好' }),
          claude({ text: '' }),
          block({ id: 'b1', kind: 'thinking', thinking: '先看清要改什么' }),
          block({
            id: 'b2',
            kind: 'tool_use',
            toolUseId: 'tu-1',
            toolClass: 'builtin',
            toolName: 'Bash',
            mcpServer: '',
          }),
          claude({ text: '执行完成' }),
        ]}
      />,
    )
    expect(screen.queryByText('Claude')).toBeNull()
    const text = container.textContent ?? ''
    expect(text.indexOf('执行过程')).toBeLessThan(text.indexOf('执行完成'))
  })

  test('工具与同一 toolUseId 的结果合并为一条活动，抽屉内显示工具名与状态', () => {
    render(
      <MessageFeed
        messages={[
          block({
            id: 'b3',
            kind: 'tool_use',
            toolUseId: 'tu-9',
            toolClass: 'builtin',
            toolName: 'Grep',
            mcpServer: '',
          }),
          block({ id: 'b4', kind: 'tool_result', toolUseId: 'tu-9', isError: false }),
        ]}
      />,
    )
    fireEvent.click(screen.getByTestId('activity-group-summary'))
    expect(screen.getAllByTestId('activity-row')).toHaveLength(1)
    expect(screen.getByText('工具：Grep')).toBeInTheDocument()
    expect(screen.getByText('成功')).toBeInTheDocument()
  })

  test('连续工具合并为一个摘要行', () => {
    render(
      <MessageFeed
        messages={[
          block({ id: 'b6', kind: 'tool_use', toolUseId: 'tu-6', toolClass: 'builtin', toolName: 'Bash', mcpServer: '', preview: 'ls' }),
          block({ id: 'b7', kind: 'tool_result', toolUseId: 'tu-6', isError: false }),
          block({ id: 'b8', kind: 'tool_use', toolUseId: 'tu-8', toolClass: 'builtin', toolName: 'Read', mcpServer: '', preview: 'README.md' }),
        ]}
      />,
    )
    expect(screen.getByText('2 工具 · 1 命令')).toBeInTheDocument()
    expect(screen.queryByText('工具：Bash')).not.toBeInTheDocument()
  })

  test('孤立工具结果不编造工具名', () => {
    render(
      <MessageFeed
        messages={[block({ id: 'b5', kind: 'tool_result', toolUseId: 'tu-x', isError: true })]}
      />,
    )
    fireEvent.click(screen.getByTestId('activity-group-summary'))
    expect(screen.getByText('工具结果')).toBeInTheDocument()
    expect(screen.getByText('失败')).toBeInTheDocument()
  })

  test('已取消的 Turn 显示已取消标记（区分于取消请求）', () => {
    render(<MessageFeed messages={[claude({ status: 'cancelled', text: '已输出一半' })]} />)
    expect(screen.getByText('已取消')).toBeInTheDocument()
    expect(screen.getByText('已输出一半')).toBeInTheDocument()
  })
})

test('发送后的图片保留预览，任意 HTML 附件不按图片加载', () => {
  render(<MessageFeed messages={[{ kind: 'input', source: 'mobile', requestId: 'r', text: '查看图片', status: 'accepted', attachments: [
    {name:'photo.png',mediaType:'image/png',data:'aGVsbG8='},
    {name:'unsafe.html',mediaType:'text/html',data:'aGVsbG8='},
  ] }]} />)
  expect(screen.getByAltText('photo.png')).toHaveAttribute('src','data:image/png;base64,aGVsbG8=')
  expect(screen.getAllByRole('img')).toHaveLength(1)
  expect(screen.queryByText('photo.png')).toBeNull()
  const file = screen.getByText('unsafe.html')
  expect(file.compareDocumentPosition(screen.getByRole('button', { name: '预览 photo.png' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
})


test('消息菜单复制各自正文，外部系统选区不改变应用选区', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
  render(<MessageFeed messages={[input({ text: '用户输入' }), claude({ text: '**回复**\n内容' })]} />)
  // This integration checks copy ownership; JSDOM has no layout for menu placement.
  fireEvent.contextMenu(screen.getByText('用户输入'), { button: 2 })
  fireEvent.click(document.querySelector('.selectable-message-menu button')!)
  await waitFor(() => expect(writeText).toHaveBeenCalledWith('用户输入'))
  const reply = screen.getByText('回复')
  fireEvent.contextMenu(reply, { button: 2 })
  const range = document.createRange()
  range.selectNodeContents(reply)
  const selection = window.getSelection()!
  selection.removeAllRanges()
  selection.addRange(range)
  fireEvent.click(document.querySelector('.selectable-message-menu button')!)
  await waitFor(() => expect(writeText).toHaveBeenCalledWith('回复\n内容'))
  selection.removeAllRanges()
})

test('后台任务快照接续旧轮次，在详情折叠子工具并接受状态更新', async () => {
  const load = vi.fn().mockResolvedValue({ input: 'printf example', output: 'example' })
  const messages = [claude({ requestId: 'foreground', text: '本轮正文' })]
  const task = {
    requestId: 'origin', toolUseId: 'parent', status: 'running' as const, summary: '后台检查',
    blocks: [{ id: 'bash', kind: 'tool_use' as const, toolUseId: 'child', parentToolUseId: 'parent',
      toolClass: 'builtin' as const, toolName: 'Bash', titleSummary: '打印示例', mcpServer: '', detailAvailable: true }],
  }
  const rendered = render(<MessageFeed messages={messages} subagentTasks={[task]} loadToolDetail={load} />)
  fireEvent.click(screen.getByTestId('activity-group-summary'))
  const panel = screen.getByRole('button', { name: /^子代理 · 后台检查/ })
  expect(panel).not.toHaveAttribute('aria-expanded')
  rendered.rerender(<MessageFeed connected={false} messages={messages} subagentTasks={[task]} loadToolDetail={load} />)
  expect(within(panel).getByRole('img', { name: '已中断' })).toBeInTheDocument()
  expect(screen.queryByRole('img', { name: '执行中' })).toBeNull()
  rendered.rerender(<MessageFeed connected messages={messages} subagentTasks={[task]} loadToolDetail={load} />)
  expect(within(panel).getByRole('img', { name: '执行中' })).toBeInTheDocument()
  expect(screen.queryByText('Bash · 打印示例')).not.toBeInTheDocument()
  fireEvent.click(panel)
  const dialog = screen.getByRole('dialog', { name: '子代理 · 后台检查' })
  const child = within(dialog).getByRole('button', { name: /^Bash · 打印示例/ })
  expect(child).toHaveAttribute('aria-expanded', 'false')
  expect(load).not.toHaveBeenCalled()
  fireEvent.click(child)
  expect(child).toHaveAttribute('aria-expanded', 'true')
  expect(await within(dialog).findByText('printf example')).toBeInTheDocument()
  expect(load.mock.calls[0]?.slice(0, 2)).toEqual(['origin', 'child'])
  expect(within(dialog).getByRole('button', { name: '复制命令' })).toBeInTheDocument()
  expect(within(dialog).getByRole('button', { name: '复制输出' })).toBeInTheDocument()
  rendered.rerender(<MessageFeed messages={[...messages, claude({ requestId: 'later', text: '下一轮正文' })]}
    subagentTasks={[{ ...task, status: 'failed' }]} loadToolDetail={load} />)
  expect(dialog).toHaveTextContent('失败')
  expect(child).toHaveAttribute('aria-expanded', 'true')
  fireEvent.click(within(dialog).getByRole('button', { name: '返回步骤' }))
  await waitFor(() => expect(screen.getByRole('button', { name: /^子代理 · 后台检查/ })).toHaveTextContent('失败'))
  expect(screen.queryByText('Bash · 打印示例')).not.toBeInTheDocument()
  expect(screen.getByText('下一轮正文')).toBeInTheDocument()
})

test('快照子代理跟随其原轮次，观察到真实步骤后改用实际位置', () => {
  const task = { requestId: 'req-1', toolUseId: 'agent', status: 'running' as const }
  const first = input({ text: '问题一' })
  const reply = claude({ text: '原轮正文', status: 'done' })
  const second = input({ requestId: 'later', text: '问题二' })
  const root = block({ id: 'root', kind: 'tool_use', toolUseId: 'agent', toolClass: 'builtin', toolName: 'Agent', mcpServer: '' })
  const load = vi.fn()
  const { rerender } = render(<MessageFeed messages={[first, reply, second]} subagentTasks={[task]} loadToolDetail={load} />)
  const precedes = (first: Element, second: Element) => Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING)
  expect(precedes(screen.getByTestId('activity-group-summary'), screen.getByText('原轮正文'))).toBe(true)
  expect(precedes(screen.getByTestId('activity-group-summary'), screen.getByText('问题二'))).toBe(true)
  rerender(<MessageFeed messages={[first, root, reply, second]} subagentTasks={[task]} loadToolDetail={load} />)
  expect(precedes(screen.getByTestId('activity-group-summary'), screen.getByText('原轮正文'))).toBe(true)
  rerender(<MessageFeed messages={[second]} subagentTasks={[task]} loadToolDetail={load} />)
  expect(precedes(screen.getByText('问题二'), screen.getByTestId('activity-group-summary'))).toBe(true)
})

test('离线缓存的子工具和父工具结果只出现在原轮次的子代理入口中', () => {
  const parentResult = block({ id: 'parent-result', kind: 'tool_result', toolUseId: 'agent', isError: false })
  const children = Array.from({ length: 100 }, (_, index) => block({
    id: 'child-' + index, kind: 'tool_use', toolUseId: 'read-' + index, parentToolUseId: 'agent',
    toolClass: 'builtin', toolName: 'Read', mcpServer: '',
  }))
  const originalText = '缓存中的原轮正文'
  const nextQuestion = '下一轮提问'
  const body = claude({ text: originalText, status: 'done' })
  const later = input({ requestId: 'later', text: nextQuestion })
  const load = vi.fn()
  const { rerender } = render(<MessageFeed messages={[parentResult, ...children, body, later]}
    connected={false} loadToolDetail={load} />)
  const summary = screen.getByTestId('activity-group-summary')
  expect(summary).toHaveTextContent('执行过程')
  expect(summary.compareDocumentPosition(screen.getByText(originalText)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(summary.compareDocumentPosition(screen.getByText(nextQuestion)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  fireEvent.click(summary)
  fireEvent.click(screen.getByRole('button', { name: /^子代理/ }))
  expect(within(screen.getByRole('dialog', { name: '子代理' })).getAllByRole('button', { name: /^Read/ })).toHaveLength(100)

  const parent = block({ id: 'actual-parent', kind: 'tool_use', toolUseId: 'agent', toolClass: 'builtin',
    toolName: 'Agent', mcpServer: '' })
  rerender(<MessageFeed messages={[parentResult, ...children, parent, body, later]} loadToolDetail={load} />)
  const actualSummary = screen.getByTestId('activity-group-summary')
  expect(actualSummary).toHaveTextContent('执行过程')
  expect(actualSummary.compareDocumentPosition(screen.getByText(originalText)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
})

test('子代理结果显示在折叠子工具上方', async () => {
  const load = vi.fn().mockResolvedValue({ output: '代理结果' })
  render(<MessageFeed loadToolDetail={load} messages={[
    block({ id: 'root', kind: 'tool_use', toolUseId: 'agent', toolClass: 'builtin', toolName: 'Agent', mcpServer: '', detailAvailable: true }),
    block({ id: 'child', kind: 'tool_use', toolUseId: 'read', parentToolUseId: 'agent', toolClass: 'builtin', toolName: 'Read', mcpServer: '' }),
  ]} />)
  fireEvent.click(screen.getByTestId('activity-group-summary'))
  fireEvent.click(screen.getByRole('button', { name: /^子代理/ }))
  const dialog = within(screen.getByRole('dialog', { name: '子代理' }))
  const result = await dialog.findByText('代理结果')
  const child = dialog.getByRole('button', { name: /^Read/ })
  expect(result.compareDocumentPosition(child) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(child).toHaveAttribute('aria-expanded', 'false')
})

test('iOS 思考详情使用消息 Markdown，并保留没有正文的工具结果提示', async () => {
  const load = vi.fn().mockResolvedValue({ input: 'color\n• Blue' })
  render(<MessageFeed loadToolDetail={load} messages={[
    block({ id: 'thinking', kind: 'thinking', thinking: '**步骤**\n\n- 检查配置' }),
    block({ id: 'ask', kind: 'tool_use', toolUseId: 'ask', toolClass: 'builtin', toolName: 'AskUserQuestion', mcpServer: '', detailAvailable: true }),
    { kind: 'answer', requestId: 'req-1', answers: [{ questionId: 'q1', header: '', question: 'color', values: ['Blue'] }] },
    block({ id: 'result', kind: 'tool_result', toolUseId: 'ask', isError: false }),
  ]} />)
  fireEvent.click(screen.getByTestId('activity-group-summary'))
  fireEvent.click(screen.getByRole('button', { name: /思考过程/ }))
  expect(screen.getByText('步骤').tagName).toBe('STRONG')
  expect(screen.getByRole('listitem')).toHaveTextContent('检查配置')
  fireEvent.click(screen.getByRole('button', { name: '返回步骤' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  fireEvent.click(screen.getByRole('button', { name: /AskUserQuestion/ }))
  expect(await screen.findByRole('heading', { name: '已提交的答案' })).toBeInTheDocument()
  expect(screen.queryByText('工具已返回，结果没有可显示的文本。')).not.toBeInTheDocument()
})

test('重新进入 PC 历史会话后可从步骤打开 Agent 详情和结果', () => {
  const messages = mergePCHistory([
    { id: 'a', role: 'assistant', text: '', blocks: [
      { kind: 'tool_use', id: 'use:t', toolUseId: 't', toolClass: 'builtin', toolName: 'Agent',
        mcpServer: '', titleSummary: '检查配置', preview: '核对配置文件' },
    ] },
    { id: 'b', role: 'user', text: '', blocks: [
      { kind: 'tool_result', id: 'result:t', toolUseId: 't', isError: false, output: '配置正确' },
    ] },
  ], [])
  render(<MessageFeed messages={messages} loadToolDetail={vi.fn()} />)
  fireEvent.click(screen.getByTestId('activity-group-summary'))
  fireEvent.click(screen.getByRole('button', { name: /检查配置/ }))
  expect(screen.getByRole('dialog')).toHaveTextContent('配置正确')
})

test('回复的厂商、模型和时间显示在正文下方', () => {
  const messageAt = new Date(new Date().setHours(14, 38, 17)).toISOString()
  render(<MessageFeed messages={[claude({ text: '回复内容', status: 'done', model: 'm-1', provider: 'Prov', messageAt })]} />)
  expect(screen.getByRole('button', { name: '复制回复' })).toBeInTheDocument()
  const time = screen.getByText('14:38')
  const meta = time.closest('.reply-meta')!
  expect(meta.textContent).toContain('Prov · m-1')
  expect(meta.previousElementSibling?.textContent).toContain('回复内容')
})

test('用户消息当天只显示本地时分并靠右', () => {
  const messageAt = new Date(new Date().setHours(14, 38, 14)).toISOString()
  render(<MessageFeed messages={[input({ messageAt })]} />)
  const time = screen.getByText('14:38')
  expect(time.tagName).toBe('TIME')
  expect((time as HTMLElement).style.textAlign).toBe('right')
})

test('PC live process keeps recent steps and old running tools visible', () => {
  const messages: Message[] = [block({ id: 'tool', kind: 'tool_use', toolUseId: 'active', toolClass: 'builtin', toolName: 'Bash', mcpServer: '' })]
  for (let i = 0; i < 12; i++) messages.push(block({ id: String(i), kind: 'thinking', thinking: String(i) }))
  messages.push(claude({ text: '处理中', status: 'streaming' }))
  render(<MessageFeed liveProcessWindow messages={messages} />)
  expect(screen.getAllByTestId('activity-row')).toHaveLength(6)
  expect(screen.getByTestId('activity-group-summary')).toBeInTheDocument()
})

test('PC 历史抽屉按 SDK 顺序显示思考、过程正文和连续工具，不重复最终回答', () => {
  const messages = mergePCHistory([
    { id: 'q', role: 'user', text: '问题' },
    { id: 'p', role: 'assistant', text: '先查资料', textBlockPositions: [[1, 4]], blocks: [
      { kind: 'thinking', id: 't', thinking: '计划步骤' },
      { kind: 'tool_use', id: 'a', toolUseId: 'a', toolName: 'Read', toolClass: 'builtin', mcpServer: '' },
      { kind: 'tool_use', id: 'b', toolUseId: 'b', toolName: 'Bash', toolClass: 'builtin', mcpServer: '' },
    ] },
    { id: 'f', role: 'assistant', text: '结论' },
  ], [])
  render(<MessageFeed liveProcessWindow messages={messages} loadToolDetail={vi.fn()} />)
  fireEvent.click(screen.getByTestId('activity-group-summary'))
  const list = screen.getByTestId('activity-list')
  expect(list.textContent).toMatch(/思考过程.*先查资料.*2 次工具调用.*Read.*Bash/)
  expect(list).not.toHaveTextContent('结论')
})

test('长提问按实测高度展开和收起', () => {
  const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(200)
  try {
    render(<MessageFeed messages={[input({ text: '长提问'.repeat(60) })]} />)
    fireEvent.click(screen.getByRole('button', { name: '更多' }))
    fireEvent.click(screen.getByRole('button', { name: '收起' }))
    expect(screen.getByRole('button', { name: '更多' }).getAttribute('aria-expanded')).toBe('false')
  } finally {
    height.mockRestore()
  }
})

test('AI 生成提示不再展示在消息流顶部，而是放在每条 Claude 回复下方第一行，复制/模型/时间在第二行', () => {
  render(<MessageFeed messages={[
    input({ requestId: 't1', text: '第一问' }),
    claude({ requestId: 't1', text: '第一答', model: 'claude-sonnet-4', messageAt: '2026-12-17T02:00:00Z' }),
    input({ requestId: 't2', text: '第二问' }),
    claude({ requestId: 't2', text: '第二答', model: 'claude-opus-4', messageAt: '2026-12-17T02:05:00Z' }),
  ]} />)
  expect(document.querySelector('.ai-notice')).toBeNull()
  const metas = Array.from(document.querySelectorAll('.reply-meta--claude'))
  expect(metas).toHaveLength(2)
  for (const meta of metas) {
    const ai = meta.firstElementChild as HTMLElement
    expect(ai).toHaveClass('reply-meta-ai')
    expect(ai.textContent).toBe('内容均由AI生成，仅供参考')
    expect(meta.lastElementChild).toHaveClass('reply-meta__row')
  }
})
