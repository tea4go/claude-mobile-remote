import { Capacitor } from '@capacitor/core'
import { Toast } from 'antd-mobile'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { expect, test, vi } from 'vitest'
import { PCEditor, PCList, PCConnectionFeedback, type PCFeedback } from './PCManagement'
import PairingForm from './PairingForm'
import ProjectSessionList from './ProjectSessionList'
import type { PCProbeResults } from './pcGroups'
import { createInitialState } from '../session/reducer'
const session = { sessionId: 'a', pcId: 'pc', pcName: 'Mac', wsUrl: 'ws://10.0.0.1:8765/ws', pairToken: 'fixture', expiresAt: '2099-01-01T00:00:00Z', name: 'a', lastConnectedAt: null, status: 'connected' as const, runtimeState: { ...createInitialState(), connection: 'disconnected' as const } }
test('PC 目录只展示末级名称，兼容 Windows、UNC、末尾分隔符和 Unix 路径', () => {
  const paths = ['/Users/test/run1/', 'C:\\Users\\test\\code\\whale-term', '\\\\server\\share\\folder\\', 'C:\\Users\\test\\AppData\\releases\\712bffe6fe4944d68fed7e9c6fae0dcf', '/']
  render(<PCList sessions={paths.map((projectCwd, index) => ({ ...session, sessionId: `${index}`, runtimeState: { ...session.runtimeState, projectCwd } }))} onSelect={vi.fn()} onEdit={vi.fn()} onRemove={vi.fn()} onTest={vi.fn()}/> )
  for (const name of ['run1', 'whale-term', 'folder', '712bffe6fe4944d68fed7e9c6fae0dcf', '/']) expect(screen.getByText(name)).toBeInTheDocument()
  expect(screen.queryByText(paths[1]!)).not.toBeInTheDocument()
})
test('长列表的测试摘要在固定操作上方，详情自动打开且可关闭后重开', async () => {
  let finish!: (results: { sessionId: string; ok: boolean; message: string; port: string; token: string }[]) => void
  const probe = vi.fn(() => new Promise<Parameters<typeof finish>[0]>(resolve => { finish = resolve }))
  function Page() {
    const [feedback, setFeedback] = useState<PCFeedback | null>(null)
    return <PairingForm iosDesign initialError={null} projectCwd="/work/target" onSubmit={vi.fn()} onScan={vi.fn()} pcFeedback={<PCConnectionFeedback feedback={feedback}/>} pcList={<PCList sessions={Array.from({ length: 30 }, (_, index) => ({ ...session, pcId: `${index}`, pcName: `PC ${index}`, sessionId: `${index}` }))} onSelect={vi.fn()} onEdit={vi.fn()} onRemove={vi.fn()} onTest={probe} onFeedback={setFeedback}/>}/>
  }
  render(<Page/>)
  fireEvent.click(screen.getByRole('button', { name: '测试连接 PC 0' }))
  const footer = document.querySelector('.quick-pair-ios__footer') as HTMLElement
  expect(within(footer).queryByText('正在测试 PC 0…')).not.toBeInTheDocument()
  expect(within(footer).queryByText('/work/target')).not.toBeInTheDocument()
  finish([{ sessionId: 'a', ok: true, message: '认证成功', port: '8765', token: '••••1234' }, { sessionId: 'b', ok: false, message: '连接失败', port: '8766', token: '••••5678' }])
  const dialog = await screen.findByRole('dialog', { name: 'PC 0 · 连接测试' })
  expect(within(dialog).getByText('端口：8765')).toBeInTheDocument()
  expect(within(dialog).getByText('连接失败')).toBeInTheDocument()
  expect(within(footer).getByRole('status')).toHaveTextContent(/^PC 探测失败查看详情$/)
  expect(document.querySelector('.pairing-pc-list')).not.toContainElement(within(footer).getByRole('status'))
  fireEvent.click(within(dialog).getByRole('button', { name: '关闭' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  fireEvent.click(within(footer).getByRole('button', { name: '查看详情' }))
  expect(await screen.findByRole('dialog', { name: 'PC 0 · 连接测试' })).toBeInTheDocument()
})
test('离页取消测试，不发布迟到的结果', async () => {
  let finish!: (results: []) => void
  const feedback = vi.fn()
  const probe = vi.fn((_pc: unknown, _ip: string, _signal: AbortSignal) => new Promise<[]>(resolve => { finish = resolve }))
  const view = render(<PCList sessions={[session]} onSelect={vi.fn()} onEdit={vi.fn()} onRemove={vi.fn()} onTest={probe} onFeedback={feedback}/> )
  fireEvent.click(screen.getByRole('button', { name: '测试连接 Mac' }))
  view.unmount()
  expect(probe.mock.calls[0]?.[2].aborted).toBe(true)
  finish([])
  await Promise.resolve()
  expect(feedback.mock.calls.map(([value]) => value?.testing)).toEqual([true, undefined])
})
test('测试异常显示可重试的摘要，不回显异常内容', async () => {
  render(<PCList sessions={[session]} onSelect={vi.fn()} onEdit={vi.fn()} onRemove={vi.fn()} onTest={vi.fn(async () => { throw new Error('private-transport-detail') })}/> )
  fireEvent.click(screen.getByRole('button', { name: '测试连接 Mac' }))
  expect(await screen.findByText('测试未完成，请重试')).toBeInTheDocument()
  expect(screen.getByRole('status')).toHaveTextContent(/^PC 探测失败查看详情$/)
  expect(document.body.textContent).not.toContain('private-transport-detail')
})
test('PC 项点击切换、测试不切换，状态只跟随 HTTP 探测', async () => {
  const select = vi.fn(), probe = vi.fn(async () => [{ sessionId: '', ok: true, port: '7330', token: '', message: 'PC 服务连接成功' }])
  const props = { sessions: [session], onSelect: select, onEdit: vi.fn(), onRemove: vi.fn(), onTest: probe }
  const view = render(<PCList {...props}/>)
  expect(screen.getByText('不可用')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '测试连接 Mac' }))
  await waitFor(() => expect(screen.getByText('可用')).toBeInTheDocument())
  expect(select).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Mac'))
  expect(select).toHaveBeenCalledWith('pc:pc')
  view.rerender(<PCList {...props} sessions={[{ ...session, runtimeState: { ...session.runtimeState, connection: 'connected' } }]}/> )
  expect(screen.getByText('可用')).toBeInTheDocument()
})

test('会话列表使用配对首页的 PC 探测结果，地址变更后不沿用旧结果', async () => {
  const probe = vi.fn(async () => [{ sessionId: '', ok: true, port: '7330', token: '', message: 'PC 服务连接成功' }])
  function Pages() {
    const [results, setResults] = useState<PCProbeResults>({})
    const [host, setHost] = useState('10.0.0.1')
    const [showList, setShowList] = useState(false)
    const sessions = [{ ...session, wsUrl: `ws://${host}:8765/ws` }]
    return <>
      {showList ? <ProjectSessionList sessions={sessions} pcProbeResults={results} onOpen={vi.fn()} onRemove={vi.fn()} onRename={vi.fn()} />
        : <PCList sessions={sessions} probeResults={results} onProbeResultsChange={setResults} onSelect={() => setShowList(true)}
          onEdit={vi.fn()} onRemove={vi.fn()} onTest={probe} onFeedback={vi.fn()} />}
      <button onClick={() => setHost('10.0.0.2')}>更改地址</button>
    </>
  }
  render(<Pages />)
  fireEvent.click(screen.getByRole('button', { name: '测试连接 Mac' }))
  await waitFor(() => expect(screen.getByText('可用')).toBeInTheDocument())
  fireEvent.click(screen.getByText('Mac'))
  expect(within(screen.getByLabelText('当前电脑 Mac')).getByText('已连接')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '更改地址' }))
  expect(within(screen.getByLabelText('当前电脑 Mac')).getByText('未连接')).toBeInTheDocument()
})
test('编辑必填、检测输入 IP、修改后清空结果、确认才保存', async () => {
  const save = vi.fn(async () => {}), probe = vi.fn(async (_pc: unknown, _ip: string, _signal: AbortSignal) => [{ sessionId: 'a', ok: true, port: '8765', token: '••••', message: '认证成功' }])
  render(<PCEditor pc={{ key: 'pc:pc', label: 'Mac', legacy: false, sessions: [session] }} onBack={vi.fn()} onSave={save} onTest={probe}/>)
  fireEvent.change(screen.getByRole('textbox', { name: 'PC 名称' }), { target: { value: '' } })
  fireEvent.click(screen.getByText('确认')); expect(screen.getByRole('alert')).toHaveTextContent('请输入 PC 名称')
  fireEvent.change(screen.getByRole('textbox', { name: 'PC 名称' }), { target: { value: 'Work' } })
  fireEvent.change(screen.getByRole('textbox', { name: 'PC IP地址' }), { target: { value: '10.0.0.2' } })
  fireEvent.click(screen.getByText('测试连接'))
  await screen.findByText('认证成功')
  expect(probe.mock.calls[0]?.[1]).toBe('10.0.0.2')
  expect(save).not.toHaveBeenCalled()
  fireEvent.change(screen.getByRole('textbox', { name: 'PC IP地址' }), { target: { value: '10.0.0.3' } })
  expect(screen.queryByText('认证成功')).not.toBeInTheDocument()
  fireEvent.click(screen.getByText('确认'))
  await waitFor(() => expect(save).toHaveBeenCalledWith({ name: 'Work', ip: '10.0.0.3' }))
})


test('退出中的配对页面不会自动重新打开测试抽屉', async () => {
  render(<div inert><PCConnectionFeedback feedback={{ pcName: 'Mac', ip: '10.0.0.1', testing: false, results: [{ sessionId: '', ok: true, port: '7330', token: '', message: 'PC 服务连接成功' }] }}/></div>)
  await Promise.resolve()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

test('最新的本地错误替换 PC 检测摘要', async () => {
  const result = { sessionId: '', ok: true, port: '7330', token: '', message: 'PC 服务连接成功' }
  function Page() {
    const [feedback, setFeedback] = useState<PCFeedback | null>(null)
    return <PairingForm iosDesign initialError={null} onSubmit={vi.fn()} pcFeedback={<PCConnectionFeedback feedback={feedback}/>} pcList={<PCList sessions={[session]} onSelect={vi.fn()} onEdit={vi.fn()} onRemove={vi.fn()} onTest={vi.fn(async () => [result])} onFeedback={setFeedback}/>}/>
  }
  render(<Page/>)
  fireEvent.click(screen.getByRole('button', { name: '测试连接 Mac' }))
  const dialog = await screen.findByRole('dialog', { name: 'Mac · 连接测试' })
  expect(within(dialog).getByText('IP：10.0.0.1')).toBeInTheDocument()
  expect(within(dialog).getByText('端口：7330')).toBeInTheDocument()
  fireEvent.click(within(dialog).getByRole('button', { name: '关闭' }))
  fireEvent.click(screen.getByRole('button', { name: '连接' }))
  expect(screen.getByText('请输入有效的 IP 地址或配对信息')).toBeInTheDocument()
  expect(screen.queryByText('Mac：PC 探测成功')).not.toBeInTheDocument()
})

test('刷新期间显示 loading，完成后只更新电脑状态', async () => {
  let finish!: (value: { sessionId: string; ok: boolean; port: string; token: string; message: string }[]) => void
  const onFeedback = vi.fn()
  const onTest = vi.fn(() => new Promise<Parameters<typeof finish>[0]>(resolve => { finish = resolve }))
  render(<PCList sessions={[session]} onSelect={vi.fn()} onEdit={vi.fn()} onRemove={vi.fn()} onTest={onTest} onFeedback={onFeedback}/> )
  const refresh = screen.getByRole('button', { name: '刷新电脑状态' })
  fireEvent.click(refresh)
  expect(refresh).toBeDisabled()
  expect(refresh.querySelector('.pc-testing')).not.toBeNull()
  finish([{ sessionId: '', ok: true, port: '7330', token: '', message: 'PC 服务连接成功' }])
  await waitFor(() => expect(refresh).toBeEnabled())
  expect(screen.getByText('可用')).toBeInTheDocument()
  expect(onFeedback).not.toHaveBeenCalled()
})

test('进入配对列表时自动批量检测，不显示加载', async () => {
  let finish!: (results: { sessionId: string; ok: boolean; message: string; port: string; token: string }[]) => void
  const probe = vi.fn(() => new Promise<Parameters<typeof finish>[0]>(resolve => { finish = resolve }))
  const foregroundEvents = new EventTarget()
  const props = { foregroundEvents, refreshOnEntry: true, sessions: [session], onSelect: vi.fn(), onEdit: vi.fn(), onRemove: vi.fn(), onTest: probe }
  const view = render(<PCList {...props} disabled/>)
  expect(probe).not.toHaveBeenCalled()
  view.rerender(<PCList {...props}/>)
  expect(probe).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('button', { name: '刷新电脑状态' }).querySelector('.pc-testing')).toBeNull()
  expect(screen.getByRole('button', { name: '测试连接 Mac' }).querySelector('.pc-testing')).toBeNull()
  finish([{ sessionId: '', ok: true, message: '连接成功', port: '7330', token: '' }])
  expect(await screen.findByText('可用')).toBeInTheDocument()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  act(() => foregroundEvents.dispatchEvent(new Event('resume')))
  expect(probe).toHaveBeenCalledTimes(2)
})

test('iOS 目录标签按最近活动排序，最多两个，窄屏只显示完整标签', () => {
  let rowWidth = 94
  const width = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains('pc-directory-tags__clip')) return 158
    return this.tagName === 'EM' ? 50 : 40
  })
  const available = vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(() => rowWidth)
  const select = vi.fn()
  const sessions = [
    ['oldest', '2026-11-16T09:00:00Z'],
    ['old', '2026-11-17T09:00:00Z'],
    ['new', '2026-11-19T09:00:00Z'],
    ['middle', '2026-11-18T09:00:00Z'],
  ].map(([name, lastActivityAt]) => ({
    ...session, sessionId: name!, runtimeState: { ...session.runtimeState, projectCwd: `/work/${name}`, lastActivityAt: lastActivityAt! },
  }))
  const props = { pairingHome: true, selectedPC: 'pc:pc', sessions, onSelect: select, onEdit: vi.fn(), onRemove: vi.fn(), onTest: vi.fn() }
  try {
    const view = render(<PCList {...props} />)
    expect(screen.getByRole('button', { name: /^Mac/ })).toHaveAttribute('aria-pressed', 'true')
    const visibleTags = () => [...view.container.querySelectorAll('.pc-directory-tags > .pc-directory-tags__clip em > span')].map(tag => tag.textContent)
    const ellipsis = () => view.container.querySelector('.pc-directory-tags > .pc-directory-tags__ellipsis')
    expect(visibleTags()).toEqual(['new'])
    expect(ellipsis()).toBeNull()
    rowWidth = 110
    view.rerender(<PCList {...props} />)
    expect(visibleTags()).toEqual(['new', 'middle'])

    rowWidth = 200
    view.rerender(<PCList {...props} />)
    expect(visibleTags()).toEqual(['new', 'middle'])
    expect(ellipsis()).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /^Mac/ }))
    expect(select).toHaveBeenCalledWith('pc:pc')
  } finally {
    width.mockRestore()
    available.mockRestore()
  }
})

test('新版首页按钮先于列表，标题折叠且测试摘要可独立关闭', async () => {
  function Page() {
    const [feedback, setFeedback] = useState<PCFeedback | null>(null)
    return <PairingForm iosDesign revisedHome initialError={null} onSubmit={vi.fn()} onScan={vi.fn()}
      onDismissPCFeedback={() => setFeedback(null)}
      pcFeedback={<PCConnectionFeedback feedback={feedback} autoOpen={false} />}
      pcList={<PCList pairingHome revisedHome sessions={[session]} onSelect={vi.fn()} onEdit={vi.fn()} onRemove={vi.fn()}
        onTest={async () => [{ sessionId: 'a', ok: true, message: '测试通过', port: '8765', token: '' }]} onFeedback={setFeedback} />} />
  }
  render(<Page />)
  const title = screen.getByRole('button', { name: '全部电脑' })
  expect(title.textContent).toBe('全部电脑')
  const scan = screen.getByRole('button', { name: '扫描二维码' })
  const pull = title.closest('.adm-pull-to-refresh')
  expect(pull).toContainElement(screen.getByRole('heading', { name: '连接 Claude 会话' }))
  expect(pull).toContainElement(scan)
  expect(pull).toContainElement(screen.getByLabelText('PC IP'))
  expect(pull?.querySelector('[aria-label="刷新连接状态"]')).toBeInTheDocument()
  expect(scan.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '刷新电脑状态' }))
  expect(title).toHaveAttribute('aria-expanded', 'true')
  await waitFor(() => expect(screen.getByRole('button', { name: '刷新电脑状态' })).toBeEnabled())
  fireEvent.click(title)
  expect(title).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByRole('button', { name: '测试连接 Mac' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: '刷新电脑状态' })).not.toBeInTheDocument()
  fireEvent.click(title)
  fireEvent.click(screen.getByRole('button', { name: '测试连接 Mac' }))
  expect(await screen.findByText('Mac：PC 探测成功')).toBeInTheDocument()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '关闭提示' }))
  expect(screen.queryByText('Mac：PC 探测成功')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: '测试连接 Mac' })).toBeInTheDocument()
})

test('新版首页删除最后一台电脑后不再渲染列表，并保留连接与扫码', () => {
  function Page({ sessions }: { sessions: typeof session[] }) {
    return <PairingForm iosDesign revisedHome initialError={null} onSubmit={vi.fn()} onScan={vi.fn()}
      pcList={<PCList pairingHome revisedHome sessions={sessions} onSelect={vi.fn()} onEdit={vi.fn()}
        onRemove={vi.fn()} onTest={vi.fn()} />} />
  }

  const view = render(<Page sessions={[session]} />)
  expect(screen.getByLabelText('已配对电脑')).toBeInTheDocument()
  view.rerender(<Page sessions={[]} />)
  expect(screen.queryByLabelText('已配对电脑')).not.toBeInTheDocument()
  expect(view.container.querySelector('.quick-pair-ios__pc-scroll')).toBeEmptyDOMElement()
  expect(screen.getByRole('button', { name: '连接' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: '扫描二维码' })).toBeInTheDocument()
})


test('会话列表电脑提供编辑入口且不提供电脑删除入口', () => {
  const edit = vi.fn()
  const { container } = render(<ProjectSessionList sessions={[session]} onEditPC={edit} onOpen={vi.fn()} onRemove={vi.fn()} onRename={vi.fn()} />)
  const card = container.querySelector('.project-session-list__pc')!
  fireEvent.click(within(card as HTMLElement).getByLabelText('编辑电脑'))
  expect(edit).toHaveBeenCalledWith('pc:pc')
  expect(within(card as HTMLElement).queryByLabelText('删除')).not.toBeInTheDocument()
})


test('已有会话连接时检测结果只显示 PC 探测失败', async () => {
  const connected = { ...session, runtimeState: { ...session.runtimeState, connection: 'connected' as const } }
  render(<PCList sessions={[connected]} onSelect={vi.fn()} onEdit={vi.fn()} onRemove={vi.fn()} onTest={vi.fn(async () => [{ sessionId: '', ok: false, port: '7330', token: '', message: 'PC 探测连接失败：HTTP 404' }])} />)
  fireEvent.click(screen.getByRole('button', { name: '测试连接 Mac' }))
  expect(await screen.findByText('PC 探测失败')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '查看详情' }))
  expect(await screen.findByText('PC 探测连接失败：HTTP 404')).toBeInTheDocument()
})


test('PC 状态不受会话连接影响，首页与会话列表共用探测结果', () => {
  const connected = { ...session, runtimeState: { ...session.runtimeState, connection: 'connected' as const } }
  const results: PCProbeResults = { 'pc:pc': { ip: '10.0.0.1', ok: false } }
  const props = { sessions: [connected], probeResults: results, onSelect: vi.fn(), onEdit: vi.fn(), onRemove: vi.fn(), onTest: vi.fn() }
  const view = render(<PCList {...props} />)
  expect(screen.getByText('不可用')).toBeInTheDocument()
  view.rerender(<ProjectSessionList sessions={[connected]} pcProbeResults={results} onOpen={vi.fn()} onRemove={vi.fn()} onRename={vi.fn()} />)
  expect(within(screen.getByLabelText('当前电脑 Mac')).getByText('未连接')).toBeInTheDocument()
  view.rerender(<ProjectSessionList sessions={[connected]} pcProbeResults={{ 'pc:pc': { ip: '10.0.0.1', ok: true } }} onOpen={vi.fn()} onRemove={vi.fn()} onRename={vi.fn()} />)
  expect(within(screen.getByLabelText('当前电脑 Mac')).getByText('已连接')).toBeInTheDocument()
})

test('仅有 PC 级授权时首页可打开电脑、测试、刷新并移除本机配对', async () => {
  const open = vi.fn()
  const edit = vi.fn()
  const remove = vi.fn().mockResolvedValue(undefined)
  const probe = vi.fn().mockResolvedValue([{ sessionId: '', ok: true, port: '8766', token: '', message: '目录已同步' }])
  render(<PCList revisedHome pairingHome sessions={[]}
    catalogComputers={[{ id: 'pc', name: 'Test Mac', address: '192.0.2.1', directories: ['/repo/recent', '/repo/older'], open, edit, remove, test: probe }]}
    onSelect={vi.fn()} onEdit={vi.fn()} onRemove={vi.fn()} onTest={vi.fn()} />)

  const computer = screen.getByRole('button', { name: /^Test Mac/ })
  expect(within(computer).getByText('192.0.2.1')).toBeInTheDocument()
  expect(computer.querySelector('.pc-directory-tags__clip')).toHaveTextContent('recentolder')
  fireEvent.click(screen.getByRole('button', { name: '测试连接 Test Mac' }))
  await screen.findByText('目录已同步')
  fireEvent.click(screen.getByRole('button', { name: '关闭' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(open).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '刷新电脑状态' }))
  await waitFor(() => expect(screen.getByRole('button', { name: '刷新电脑状态' })).toBeEnabled())
  expect(probe).toHaveBeenCalledTimes(2)
  fireEvent.click(screen.getByRole('img', { name: '编辑电脑' }))
  expect(edit).toHaveBeenCalledOnce()
  fireEvent.click(screen.getByRole('img', { name: '删除' }))
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '删除' }))
  await waitFor(() => expect(remove).toHaveBeenCalledOnce())
  fireEvent.click(screen.getByRole('button', { name: /^Test Mac/ }))
  expect(open).toHaveBeenCalledOnce()
})

test.each(['ios', 'android'])('%s 手动刷新失败只提示一次，重试成功静默', async os => {
  vi.useFakeTimers()
  const platform = vi.spyOn(Capacitor, 'getPlatform').mockReturnValue(os)
  const toast = vi.spyOn(Toast, 'show')
  try {
    const probe = vi.fn().mockImplementationOnce(() => new Promise(() => {})).mockResolvedValue([{ ok: true }])
    render(<PCList sessions={[session]} onSelect={vi.fn()} onEdit={vi.fn()} onRemove={vi.fn()} onTest={probe}/>)
    const button = screen.getByRole('button', { name: '刷新电脑状态' })
    fireEvent.click(button)
    await act(() => vi.advanceTimersByTimeAsync(2499))
    expect(button).toBeDisabled()
    await act(() => vi.advanceTimersByTimeAsync(1))
    expect(button).toBeEnabled()
    expect(toast).toHaveBeenCalledExactlyOnceWith('连接超时，请检查网络、VPN 或电脑服务')
    fireEvent.click(button)
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(probe).toHaveBeenCalledTimes(2)
    expect(toast).toHaveBeenCalledTimes(1)
  } finally {
    Toast.clear()
    platform.mockRestore()
    toast.mockRestore()
    vi.useRealTimers()
  }
})

test('iOS 首页多台电脑同时探测，1.5 秒内每次进入与回前台失败均汇总一次提示且不转圈', async () => {
  vi.useFakeTimers()
  const os = vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('ios')
  const toast = vi.spyOn(Toast, 'show')
  const foregroundEvents = new EventTarget()
  const probe = vi.fn(() => new Promise<never>(() => {}))
  try {
    render(<PCList foregroundEvents={foregroundEvents} revisedHome pairingHome refreshOnEntry sessions={[]}
      catalogComputers={[1, 2, 3].map(id => ({ id: String(id), name: 'PC ' + id, address: '192.0.2.' + id, directories: [], open: vi.fn(), test: probe }))}
      onSelect={vi.fn()} onEdit={vi.fn()} onRemove={vi.fn()} onTest={vi.fn()} />)
    expect(probe).toHaveBeenCalledTimes(3)
    expect(screen.getByRole('button', { name: '刷新电脑状态' })).toBeEnabled()
    await act(() => vi.advanceTimersByTimeAsync(2500))
    expect(toast).toHaveBeenCalledTimes(1)
    expect(toast).toHaveBeenLastCalledWith('连接超时，请检查网络、VPN 或电脑服务')
    act(() => { foregroundEvents.dispatchEvent(new Event('resume')) })
    expect(probe).toHaveBeenCalledTimes(6)
    expect(screen.getByRole('button', { name: '刷新电脑状态' })).toBeEnabled()
    await act(() => vi.advanceTimersByTimeAsync(2500))
    expect(toast).toHaveBeenCalledTimes(2)
    expect(toast).toHaveBeenLastCalledWith('连接超时，请检查网络、VPN 或电脑服务')
    fireEvent.click(screen.getByRole('button', { name: '刷新电脑状态' }))
    await act(() => vi.advanceTimersByTimeAsync(2500))
    expect(toast).toHaveBeenCalledTimes(3)
    expect(toast).toHaveBeenLastCalledWith('连接超时，请检查网络、VPN 或电脑服务')
    expect(screen.getByRole('button', { name: '刷新电脑状态' })).toBeEnabled()
  } finally {
    Toast.clear()
    toast.mockRestore()
    os.mockRestore()
    vi.useRealTimers()
  }
})

test('iOS 首页批量探测只要有任意一台成功就不弹错误 Toast，全部失败才弹一次', async () => {
  vi.useFakeTimers()
  const os = vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('ios')
  const toast = vi.spyOn(Toast, 'show')
  const okProbe = vi.fn(async () => [{ sessionId: '', ok: true, port: '8766', token: '', message: '电脑连接成功' }])
  const failProbe = vi.fn(() => new Promise<never>(() => {}))
  try {
    render(<PCList revisedHome pairingHome refreshOnEntry sessions={[]}
      catalogComputers={[
        { id: 'ok-pc', name: 'PC OK', address: '192.0.2.1', directories: [], open: vi.fn(), test: okProbe },
        { id: 'bad-pc', name: 'PC Bad', address: '192.0.2.2', directories: [], open: vi.fn(), test: failProbe },
      ]}
      onSelect={vi.fn()} onEdit={vi.fn()} onRemove={vi.fn()} onTest={vi.fn()} />)
    await act(() => vi.advanceTimersByTimeAsync(2500))
    expect(toast).not.toHaveBeenCalled()
    // 手动点刷新，仍然一台成功一台失败 -> 依旧不弹 Toast
    fireEvent.click(screen.getByRole('button', { name: '刷新电脑状态' }))
    await act(() => vi.advanceTimersByTimeAsync(2500))
    expect(toast).not.toHaveBeenCalled()
  } finally {
    Toast.clear()
    toast.mockRestore()
    os.mockRestore()
    vi.useRealTimers()
  }
})

test('停留首页时定时静默轮询走轻量 ping 感知 PC 断开与恢复，不触发重探活、不弹 Toast 且进入下级页面（inert）后停止轮询', async () => {
  vi.useFakeTimers()
  const os = vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('ios')
  const toast = vi.spyOn(Toast, 'show')
  const fullProbe = vi.fn().mockResolvedValue([{ sessionId: '', ok: true, port: '8766', token: '', message: '电脑连接成功' }])
  const lightPing = vi.fn()
    .mockResolvedValueOnce([{ sessionId: '', ok: true, port: '8766', token: '', message: '电脑服务在线' }])
    .mockResolvedValueOnce([{ sessionId: '', ok: false, port: '8766', token: '', message: '无法连接电脑服务' }])
    .mockResolvedValueOnce([{ sessionId: '', ok: true, port: '8766', token: '', message: '电脑服务在线' }])
  try {
    const view = render(<div data-testid="home-wrapper"><PCList revisedHome pairingHome refreshOnEntry sessions={[]}
      catalogComputers={[
        { id: 'home-pc', name: 'Office Mac', address: '192.0.2.1', directories: [], open: vi.fn(), test: fullProbe, ping: lightPing },
      ]}
      onSelect={vi.fn()} onEdit={vi.fn()} onRemove={vi.fn()} onTest={vi.fn()} /></div>)
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(fullProbe).not.toHaveBeenCalled()
    expect(lightPing).toHaveBeenCalledTimes(1)
    const icon = () => document.querySelector('.pairing-pc-item__select > span') as HTMLElement
    expect(icon().style.color).toBe('rgb(49, 165, 119)')
    // PC 断开远程服务后，5 秒轮询走轻量 ping 自动静默更新为未连接且不弹 Toast
    await act(() => vi.advanceTimersByTimeAsync(5000))
    expect(fullProbe).not.toHaveBeenCalled()
    expect(lightPing).toHaveBeenCalledTimes(2)
    expect(icon().style.color).toBe('rgb(215, 53, 62)')
    expect(toast).not.toHaveBeenCalled()
    // PC 恢复远程服务后，下一轮 5 秒轻量 ping 自动恢复在线
    await act(() => vi.advanceTimersByTimeAsync(5000))
    expect(lightPing).toHaveBeenCalledTimes(3)
    expect(icon().style.color).toBe('rgb(49, 165, 119)')
    // 进入下级页面后首页处于 inert 状态，停止轮询
    view.getByTestId('home-wrapper').setAttribute('inert', '')
    await act(() => vi.advanceTimersByTimeAsync(10000))
    expect(lightPing).toHaveBeenCalledTimes(3)
  } finally {
    Toast.clear()
    toast.mockRestore()
    os.mockRestore()
    vi.useRealTimers()
  }
})

test('新版首页左滑探测完成后重置滑动容器，点击 PC 条目仍可正常进入会话列表', async () => {
  const open = vi.fn()
  const probe = vi.fn(async () => [{ sessionId: '', ok: true, port: '8766', token: '', message: '电脑连接成功，目录已同步' }])
  render(<PCList revisedHome pairingHome sessions={[]}
    catalogComputers={[{
      id: 'home-pc',
      name: 'Office Mac',
      address: '192.0.2.1',
      directories: ['/work/app'],
      open,
      test: probe,
      remove: vi.fn(),
    }]}
    onSelect={vi.fn()} onEdit={vi.fn()} onRemove={vi.fn()} onTest={vi.fn()} />)
  const beforeSwipe = document.querySelector('.pairing-pc-swipe')
  fireEvent.click(screen.getByRole('img', { name: '测试连接 Office Mac' }))
  await waitFor(() => expect(probe).toHaveBeenCalledOnce())
  await waitFor(() => expect(document.querySelector('.pairing-pc-swipe')).not.toBe(beforeSwipe))
  fireEvent.click(screen.getByRole('button', { name: /^Office Mac/ }))
  expect(open).toHaveBeenCalledOnce()
})
