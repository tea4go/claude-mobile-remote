import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { Toast } from 'antd-mobile'
import MessageComposer from '../components/MessageComposer'
import { nativeExperience, type ExperiencePort } from './experience'

vi.mock('./experience', () => ({ nativeExperience: { addListener: vi.fn() } }))

function port() {
  let resolve!: (value: { text: string; cancelled?: boolean }) => void
  let reject!: (error: Error) => void
  const result = new Promise<{ text: string; cancelled?: boolean }>((yes, no) => { resolve = yes; reject = no })
  const fake = {
    recognize: vi.fn(() => result),
    stopSpeech: vi.fn(async () => { resolve({ text: '识别文字' }) }),
    cancelSpeech: vi.fn(async () => { resolve({ text: '' }) }),
  }
  return { fake: fake as unknown as ExperiencePort, resolve, reject }
}
describe('语音草稿', () => {
  const toast = vi.spyOn(Toast, 'show')
  beforeEach(() => { toast.mockClear() })
  afterEach(() => { act(() => Toast.clear()) })

  test('停止后等待最终识别，禁止重复停止及发送，结果只追加一次', async () => {
    const { fake, resolve } = port()
    fake.stopSpeech = vi.fn(async () => undefined)
    const onSend = vi.fn()
    render(<MessageComposer enabled experience={fake} onSend={onSend} />)
    fireEvent.click(screen.getByRole('button', { name: '语音输入' }))
    expect(screen.getByTestId('voice-input')).toHaveClass('composer-voice-recording')
    fireEvent.click(screen.getByRole('button', { name: '结束语音输入' }))
    const finishing = screen.getByRole('button', { name: '正在识别语音' })
    expect(finishing).toBeDisabled()
    expect(finishing).not.toHaveClass('composer-voice-recording')
    expect(screen.getByRole('status')).toHaveTextContent('正在识别')
    fireEvent.click(finishing)
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    expect(fake.stopSpeech).toHaveBeenCalledOnce()
    expect(onSend).not.toHaveBeenCalled()
    await act(async () => resolve({ text: '最终识别结果' }))
    expect(screen.getByRole('textbox')).toHaveValue('最终识别结果')
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '语音输入' })).toHaveAttribute('aria-pressed', 'false')
    expect(onSend).not.toHaveBeenCalled()
  })

  test('后台主动取消不提示空识别，不写入取消时的文字', async () => {
    const { fake, resolve } = port()
    render(<MessageComposer enabled experience={fake} onSend={vi.fn()} />)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '已有草稿' } })
    fireEvent.click(screen.getByRole('button', { name: '语音输入' }))
    await act(async () => resolve({ text: '取消内容', cancelled: true }))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByRole('textbox')).toHaveValue('已有草稿')
  })

  test('空识别通过 Toast 提示重试，不在输入框上方展示', async () => {
    const { fake, resolve } = port()
    render(<MessageComposer enabled experience={fake} onSend={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: '语音输入' }))
    await act(async () => resolve({ text: '  ' }))
    expect(toast).toHaveBeenCalledWith({ content: '未识别到文字，请重试' })
    expect((await screen.findByText('未识别到文字，请重试')).closest('.adm-toast-main')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '手动文字' } })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  test('空识别只发一次 Toast，原草稿仍可手动发送', async () => {
    const { fake, resolve } = port()
    const onSend = vi.fn()
    render(<MessageComposer enabled experience={fake} onSend={onSend} />)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '原草稿' } })
    fireEvent.click(screen.getByRole('button', { name: '语音输入' }))
    await act(async () => resolve({ text: '' }))
    expect(toast).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    expect(onSend).toHaveBeenCalledWith('原草稿')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  test('结束识别后禁用，迟到最终结果不会写入新页面草稿', async () => {
    const { fake, resolve } = port()
    fake.stopSpeech = vi.fn(async () => undefined)
    fake.cancelSpeech = vi.fn(async () => undefined)
    const { rerender } = render(<MessageComposer enabled experience={fake} onSend={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: '语音输入' }))
    fireEvent.click(screen.getByRole('button', { name: '结束语音输入' }))
    rerender(<MessageComposer enabled={false} experience={fake} onSend={vi.fn()} />)
    await act(async () => resolve({ text: '迟到最终结果' }))
    expect(fake.cancelSpeech).toHaveBeenCalledOnce()
    expect(screen.getByRole('textbox')).toHaveValue('')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  test('保留原草稿，点击停止追加结果，不自动发送', async () => {
    const { fake } = port()
    const onSend = vi.fn()
    render(<MessageComposer enabled experience={fake} onSend={onSend} />)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '原草稿' } })
    fireEvent.click(screen.getByRole('button', { name: '语音输入' }))
    expect(screen.getByRole('button', { name: '发送' })).toBeDisabled()
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' })
    expect(onSend).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '结束语音输入' }))
    await waitFor(() => expect(screen.getByRole('textbox')).toHaveValue('原草稿\n识别文字'))
    expect(onSend).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    expect(onSend).toHaveBeenCalledWith('原草稿\n识别文字')
  })
  test('禁用时取消，迟到结果不能写入草稿', async () => {
    const { fake, resolve } = port()
    fake.cancelSpeech = vi.fn(async () => undefined)
    const { rerender } = render(<MessageComposer enabled experience={fake} onSend={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: '语音输入' }))
    rerender(<MessageComposer enabled={false} experience={fake} onSend={vi.fn()} />)
    await act(async () => resolve({ text: '迟到文字' }))
    expect(fake.cancelSpeech).toHaveBeenCalledOnce()
    expect(screen.getByRole('textbox')).toHaveValue('')
  })
  test('切页卸载取消录音，拒绝权限不泄露原始错误', async () => {
    const first = port()
    const { unmount } = render(<MessageComposer enabled experience={first.fake} onSend={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: '语音输入' }))
    unmount()
    expect(first.fake.cancelSpeech).toHaveBeenCalledOnce()
    const second = port()
    render(<MessageComposer enabled experience={second.fake} onSend={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: '语音输入' }))
    await act(async () => second.reject(new Error('private diagnostic')))
    expect(toast).toHaveBeenCalledWith({ content: expect.stringContaining('语音不可用') })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByText('private diagnostic')).not.toBeInTheDocument()
  })
})

test('按住语音后松手结束，合成点击不会开启第二次录音', async () => {
  const { fake } = port()
  const onSend = vi.fn()
  render(<MessageComposer pcDetail enabled experience={fake} onSend={onSend} />)
  const voice = screen.getByTestId('voice-input')
  fireEvent.pointerDown(voice, { pointerId: 1, button: 0 })
  expect(fake.recognize).toHaveBeenCalledOnce()
  fireEvent.pointerUp(voice, { pointerId: 1 })
  fireEvent.click(voice, { detail: 1 })
  await waitFor(() => expect(screen.getByRole('textbox')).toHaveValue('识别文字'))
  expect(fake.recognize).toHaveBeenCalledOnce()
  expect(fake.stopSpeech).toHaveBeenCalledOnce()
  expect(onSend).not.toHaveBeenCalled()
})

test('实时结果替换预览，最终结果仅追加一次，离开时移除监听', async () => {
  const { fake, resolve } = port()
  const remove = vi.fn()
  let preview!: (value: { text: string }) => void
  Object.assign(nativeExperience!, fake, {
    addListener: async (event: string, callback: typeof preview) => {
      expect(event).toBe('speechPartial')
      preview = callback
      return { remove }
    },
  })
  const view = render(<MessageComposer pcDetail enabled onSend={vi.fn()} />)
  const editor = screen.getByRole('textbox')
  fireEvent.change(editor, { target: { value: '草稿' } })
  fireEvent.pointerDown(screen.getByTestId('voice-input'), { pointerId: 7, button: 0 })
  act(() => preview({ text: '第一版' }))
  act(() => preview({ text: '第二版' }))
  expect(editor).toHaveValue('草稿\n第二版')
  await act(async () => resolve({ text: '定稿' }))
  fireEvent.pointerUp(screen.getByTestId('voice-input'), { pointerId: 7 })
  expect(fake.recognize).toHaveBeenCalledOnce()
  expect(editor).toHaveValue('草稿\n定稿')
  view.unmount()
  await waitFor(() => expect(remove).toHaveBeenCalledOnce())
})
