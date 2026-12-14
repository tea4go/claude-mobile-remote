import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, test, vi } from 'vitest'
import { Capacitor } from '@capacitor/core'
import type { ExperiencePort } from '../native/experience'
import MessageComposer from './MessageComposer'

describe('MessageComposer', () => {
  test('可以清除所有待发送附件并保留文本草稿', () => {
    render(<MessageComposer enabled onSend={vi.fn()} />)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '保留草稿' } })
    fireEvent.change(screen.getByTestId('file-picker'), { target: { files: [new File(['a'], 'a.txt'), new File(['b'], 'b.txt')] } })
    expect(screen.getByTestId('composer-attachments')).toHaveTextContent('a.txt')
    const permission = screen.getByRole('button', { name: '权限模式' })
    const clear = screen.getByRole('button', { name: '清除所有待发送的图片和附件' })
    expect(permission.compareDocumentPosition(clear) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '清除所有待发送的图片和附件' }))
    expect(screen.queryByTestId('composer-attachments')).not.toBeInTheDocument()
    expect(screen.getByRole('textbox')).toHaveValue('保留草稿')
  })
  test('enabled 时可输入并发送', () => {
    const onSend = vi.fn()
    render(<MessageComposer enabled onSend={onSend} />)
    const input = screen.getByRole('textbox')
    fireEvent.change(input, { target: { value: '你好' } })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    expect(onSend).toHaveBeenCalledWith('你好')
  })

  test('disabled 时输入与按钮禁用', () => {
    const onSend = vi.fn()
    render(<MessageComposer enabled={false} onSend={onSend} />)
    expect(screen.getByRole('textbox')).toBeDisabled()
    expect(screen.getByRole('button', { name: '发送' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: '输入暂不可用' }))
    expect(screen.getByRole('status')).toHaveTextContent('当前会话暂不可输入')
    expect(screen.getByRole('textbox')).not.toHaveFocus()
    expect(onSend).not.toHaveBeenCalled()
  })

  test('连接不可用时点击输入区有具体反馈，恢复后反馈消失', () => {
    const { rerender } = render(<MessageComposer enabled={false} disabledReason="连接不可用，暂时无法输入" onSend={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: '输入暂不可用' }))
    expect(screen.getByRole('status')).toHaveTextContent('连接不可用，暂时无法输入')
    rerender(<MessageComposer enabled onSend={vi.fn()} />)
    expect(screen.queryByRole('button', { name: '输入暂不可用' })).not.toBeInTheDocument()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  test('附件和权限触控保留已聚焦输入，菜单项仍可执行；外部和其他按钮不拦截', () => {
    const onPermissionModeChange = vi.fn()
    render(<MessageComposer enabled onSend={vi.fn()} onPermissionModeChange={onPermissionModeChange} />)
    const input = screen.getByRole('textbox')
    act(() => input.focus())
    const pointerDown = (target: Element) => {
      const event = new Event('pointerdown', { bubbles: true, cancelable: true })
      target.dispatchEvent(event)
      return event.defaultPrevented
    }
    expect(pointerDown(screen.getByRole('button', { name: '添加照片或文件' }))).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: '添加照片或文件' }))
    expect(pointerDown(screen.getByTestId('choose-file'))).toBe(true)
    fireEvent.click(document.body)
    expect(pointerDown(screen.getByRole('button', { name: '权限模式' }))).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: '权限模式' }))
    expect(pointerDown(screen.getByTestId('permission-option-plan'))).toBe(true)
    fireEvent.click(screen.getByTestId('permission-option-plan'))
    expect(onPermissionModeChange).toHaveBeenCalledWith('plan')
    expect(pointerDown(screen.getByRole('button', { name: '语音输入（原生能力预留）' }))).toBe(false)
    expect(pointerDown(document.body)).toBe(false)
  })

  test('空白文本不发送', () => {
    const onSend = vi.fn()
    render(<MessageComposer enabled onSend={onSend} />)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '   ' } })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    expect(onSend).not.toHaveBeenCalled()
  })

  test('发送后清空输入', () => {
    const onSend = vi.fn()
    render(<MessageComposer enabled onSend={onSend} />)
    const input = screen.getByRole('textbox') as HTMLTextAreaElement
    fireEvent.change(input, { target: { value: '你好' } })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    expect(input.value).toBe('')
  })

  test('超出 1 MiB UTF-8 字节的文本被拒绝并提示', () => {
    const onSend = vi.fn()
    render(<MessageComposer enabled onSend={onSend} />)
    // '你' UTF-8 编码 3 字节；350000 个字符 = 1050000 字节 > 1 MiB。
    const oversized = '你'.repeat(350_000)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: oversized } })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    expect(onSend).not.toHaveBeenCalled()
    expect(screen.getByText('文本超出长度上限')).toBeInTheDocument()
  })

  test('Enter 发送，Shift+Enter 保留换行', () => {
    const onSend = vi.fn()
    render(<MessageComposer enabled onSend={onSend} />)
    const input = screen.getByRole('textbox')
    fireEvent.change(input, { target: { value: '第一行' } })
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
    expect(onSend).not.toHaveBeenCalled()
    fireEvent.change(input, { target: { value: '第一行\n第二行' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onSend).toHaveBeenCalledWith('第一行\n第二行')
  })

  test('输入法组合期间确认候选词不会发送消息', () => {
    const onSend = vi.fn()
    render(<MessageComposer enabled onSend={onSend} />)
    const input = screen.getByRole('textbox')
    fireEvent.change(input, { target: { value: '长文本和拼音' } })
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 })
    expect(onSend).not.toHaveBeenCalled()
    expect(input).toHaveValue('长文本和拼音')
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onSend).toHaveBeenCalledWith('长文本和拼音')
  })

  test('附件、相机和语音入口明确标记为原生能力预留', () => {
    const onSend = vi.fn()
    render(<MessageComposer enabled onSend={onSend} />)
    expect(screen.getByTestId('attachment-toggle').querySelector('[aria-hidden="true"]')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('attachment-toggle'))
    expect(screen.getByTestId('choose-photo')).toHaveTextContent('照片')
    expect(screen.getByTestId('choose-file')).toHaveTextContent('文件')
    expect(screen.getByTestId('open-camera')).toHaveTextContent('相机')
    expect(screen.getByTestId('choose-file').closest('.mobile-drawer-sheet')).toBeTruthy()
    fireEvent.click(document.querySelector('.mobile-drawer-mask')!)
    fireEvent.click(screen.getByTestId('attachment-toggle'))
    fireEvent.click(screen.getByTestId('voice-input'))
    expect(screen.getByText('语音输入需要原生麦克风能力，当前 Web 版本暂未启用。')).toBeInTheDocument()
  })

  test('权限请求显示 PC 同步状态并保留运行中终止入口', () => {
    const onCancelTurn = vi.fn()
    render(
      <MessageComposer
        enabled
        onSend={vi.fn()}
        turnRunning
        cancelTarget="turn-1"
        cancelEnabled
        onCancelTurn={onCancelTurn}
        permissionPending
      />,
    )
    expect(screen.getByRole('button', { name: '权限请求待确认' })).toBeDisabled()
    expect(screen.queryByRole('button', { name: '发送' })).not.toBeInTheDocument()
    expect(screen.getByText(/正在等待 Claude 响应/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '取消当前 Turn' }))
    expect(onCancelTurn).toHaveBeenCalledWith('turn-1')
  })

  test('运行中可保留停止并把新输入送入既有队列', () => {
    const onSend = vi.fn()
    render(<MessageComposer enabled onSend={onSend} turnRunning cancelTarget="turn-1" cancelEnabled onCancelTurn={vi.fn()} />)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '稍后执行' } })
    expect(screen.getByRole('button', { name: '取消当前 Turn' })).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    expect(onSend).toHaveBeenCalledWith('稍后执行')
  })

  test('取消请求发出后显示简洁反馈并禁用重复点击', () => {
    render(
      <MessageComposer
        enabled
        onSend={vi.fn()}
        turnRunning
        cancelTarget="turn-1"
        cancelEnabled={false}
        onCancelTurn={vi.fn()}
      />,
    )
    const stopButton = screen.getByRole('button', { name: '取消当前 Turn' })
    expect(screen.queryByRole('button', { name: '发送' })).not.toBeInTheDocument()
    expect(stopButton).toBeDisabled()
  })

  test('空闲时也展示当前权限模式并可请求切换', () => {
    const onPermissionModeChange = vi.fn()
    render(
      <MessageComposer
        enabled
        onSend={vi.fn()}
        permissionMode="plan"
        onPermissionModeChange={onPermissionModeChange}
      />,
    )
    const selector = screen.getByRole('button', { name: '权限模式' })
    expect(selector).toHaveTextContent('')
    fireEvent.click(selector)
    const activeOption = screen.getByTestId('permission-option-plan')
    expect(activeOption).toHaveClass('composer-permission-active')
    expect(activeOption.querySelector('.composer-permission-check')).not.toBeNull()
    expect(screen.getByTestId('permission-option-default').querySelector('.composer-permission-check')).toBeNull()
    fireEvent.click(screen.getByTestId('permission-option-acceptEdits'))
    expect(onPermissionModeChange).toHaveBeenCalledWith('acceptEdits')
  })
})


describe('attachment sending', () => {
  test('separate pickers, append files, remove one, and send exact bytes without text', async () => {
    let finish!: (result: 'accepted') => void
    const onSendAttachments = vi.fn(() => new Promise<'accepted'>((resolve) => { finish = resolve }))
    const onSend = vi.fn()
    render(<MessageComposer enabled experience={null} onSend={onSend} onSendAttachments={onSendAttachments} />)
    expect(screen.getByTestId('photo-picker')).toHaveAttribute('accept', 'image/*')
    expect(screen.getByTestId('file-picker')).not.toHaveAttribute('accept')
    expect(screen.getByTestId('camera-picker')).toHaveAttribute('capture', 'environment')
    fireEvent.change(screen.getByTestId('photo-picker'), { target: { files: [new File(['pixels'], 'photo.png', { type: 'image/png' })] } })
    fireEvent.change(screen.getByTestId('file-picker'), { target: { files: [new File(['notes'], 'notes.txt')] } })
    fireEvent.click(screen.getByRole('button', { name: '移除 notes.txt' }))
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    await waitFor(() => expect(onSendAttachments).toHaveBeenCalledWith('', [{ name: 'photo.png', mediaType: 'image/png', data: btoa('pixels') }]))
    expect(onSend).not.toHaveBeenCalled()
    expect(screen.getByTestId('composer-attachments')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '发送' })).toBeDisabled()
    await act(async () => { finish('accepted') })
    expect(screen.queryByTestId('composer-attachments')).not.toBeInTheDocument()
  })

  test('点击缩略图可预览并可独立移除', async () => {
    render(<MessageComposer enabled experience={null} onSend={vi.fn()} />)
    fireEvent.change(screen.getByTestId('photo-picker'), { target: { files: [new File(['pixels'], 'photo.png', { type: 'image/png' })] } })
    const preview = await screen.findByRole('button', { name: '预览 photo.png' })
    fireEvent.click(preview)
    await waitFor(() => expect(document.querySelector('.adm-image-viewer-content img')).not.toBeNull())
    expect(document.querySelector('.adm-image-viewer-content')?.closest('.adm-mask')?.parentElement).toBe(document.body)
    fireEvent.click(screen.getByRole('button', { name: '移除 photo.png' }))
    expect(screen.queryByTestId('composer-attachments')).not.toBeInTheDocument()
  })

  test.each(['rejected', 'unknown'] as const)('%s keeps text and attachments', async (result) => {
    render(<MessageComposer enabled experience={null} onSend={vi.fn()} onSendAttachments={vi.fn(async () => result)} />)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'read file' } })
    fireEvent.change(screen.getByTestId('file-picker'), { target: { files: [new File(['document'], 'report.pdf', { type: 'application/pdf' })] } })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    await waitFor(() => expect(screen.getByText(/草稿已保留/)).toBeInTheDocument())
    expect(screen.getByRole('textbox')).toHaveValue('read file')
    expect(screen.getByTestId('composer-attachments')).toHaveTextContent('report.pdf')
  })

  test('oversize selection is rejected and does not replace existing files', () => {
    render(<MessageComposer enabled onSend={vi.fn()} />)
    fireEvent.change(screen.getByTestId('file-picker'), { target: { files: [new File(['ok'], 'ok.txt')] } })
    fireEvent.change(screen.getByTestId('file-picker'), { target: { files: [new File([new Uint8Array(4 * 1024 * 1024 + 1)], 'large.pdf')] } })
    expect(screen.getByText('附件不能为空，每个附件最多 4 MiB')).toBeInTheDocument()
    expect(screen.getByTestId('composer-attachments')).toHaveTextContent('ok.txt')
    expect(screen.queryByRole('button', { name: '移除 large.pdf' })).not.toBeInTheDocument()
  })
})

test('模型服务入口位于麦克风右侧', () => {
  render(<MessageComposer enabled onSend={vi.fn()} modelServices={<span data-testid="model-slot" />} />)
  const slot = screen.getByTestId('model-slot')
  const voice = screen.getByTestId('voice-input')
  expect(voice.compareDocumentPosition(slot) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
})

test('PC 输入框仅在空白且失焦时收起，附件抽屉可从收起态打开', () => {
  const { container } = render(<MessageComposer pcDetail enabled onSend={vi.fn()} />)
  const editor = screen.getByRole('textbox')
  const compact = () => container.querySelector('.composer-compact')
  expect(compact()).toBeTruthy()
  expect(editor).toHaveAttribute('rows', '1')
  expect(screen.queryByRole('button', { name: '发送' })).toBeNull()
  fireEvent.focus(editor)
  expect(compact()).toBeNull()
  fireEvent.change(editor, { target: { value: '测试' } })
  fireEvent.blur(editor)
  expect(compact()).toBeNull()
  fireEvent.change(editor, { target: { value: '' } })
  expect(compact()).toBeTruthy()
  fireEvent.click(screen.getByTestId('attachment-toggle'))
  expect(screen.getByTestId('choose-photo').closest('.mobile-drawer-sheet')).toBeTruthy()
})

test.each(['模型服务', '添加照片或文件'])('空输入发生 blur 后第一次点击仍可打开%s', name => {
  const model = vi.fn()
  const { container } = render(<MessageComposer pcDetail enabled onSend={vi.fn()}
    modelServices={<button data-testid="model-services-toggle" onClick={model}>模型服务</button>} />)
  const editor = screen.getByRole('textbox')
  act(() => editor.focus())
  const button = screen.getByRole('button', { name })
  fireEvent.pointerDown(button)
  act(() => editor.blur())
  fireEvent.pointerUp(button)
  expect(container.querySelector('.composer-compact')).toBeNull()
  fireEvent.click(button)
  if (name === '模型服务') expect(model).toHaveBeenCalledOnce()
  else expect(screen.getByTestId('choose-photo')).toBeInTheDocument()
  expect(container.querySelector('.composer-compact')).toBeTruthy()
})

test('iOS 照片和文件直达各自选择器，取消与超限保留已选文件，发送保留原始字节', async () => {
  const platform = vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('ios')
  const photo = { name: 'a.png', mediaType: 'image/png', data: btoa('image') }
  const file = { name: 'note.txt', mediaType: 'text/plain', data: btoa('notes') }
  const pickAttachments = vi.fn()
    .mockResolvedValueOnce({ files: [photo] })
    .mockResolvedValueOnce({ files: [] })
    .mockRejectedValueOnce({ code: 'LIMIT' })
    .mockResolvedValueOnce({ files: [file] })
  const send = vi.fn(async () => 'accepted' as const)
  try {
    render(<MessageComposer pcDetail enabled onSend={vi.fn()} onSendAttachments={send}
      experience={{ pickAttachments } as unknown as ExperiencePort} />)
    const webpage = vi.fn()
    screen.getByTestId('photo-picker').addEventListener('click', webpage)
    screen.getByTestId('file-picker').addEventListener('click', webpage)
    const choose = async (type: 'photo' | 'file') => {
      fireEvent.click(screen.getByTestId('attachment-toggle'))
      await act(async () => { fireEvent.click(screen.getByTestId('choose-' + type)) })
    }
    await choose('photo')
    expect(pickAttachments).toHaveBeenCalledWith({ source: 'photo', limit: 4 })
    await choose('file')
    expect(pickAttachments).toHaveBeenCalledWith({ source: 'file', limit: 3 })
    expect(screen.getByTestId('composer-attachments')).toHaveTextContent('a.png')
    await choose('file')
    expect(screen.getByText(/最多添加 4 个附件/)).toBeInTheDocument()
    await choose('file')
    expect(webpage).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    await waitFor(() => expect(send).toHaveBeenCalledWith('', [photo, file]))
  } finally { platform.mockRestore() }
})
