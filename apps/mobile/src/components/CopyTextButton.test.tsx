import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { Toast } from 'antd-mobile'

const clipboard = vi.hoisted(() => ({ copyText: vi.fn() }))
vi.mock('../native/clipboard', () => clipboard)
import CopyTextButton from './CopyTextButton'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

test('复制失败时提示用户长按选择', async () => {
  clipboard.copyText.mockRejectedValue(new Error('unavailable'))
  render(<CopyTextButton label="复制问题" text="内容" />)
  fireEvent.click(screen.getByRole('button', { name: '复制问题' }))
  expect(await screen.findByRole('status')).toHaveTextContent('复制失败，请长按文字选择复制')
})

test('图标模式复制成功后弹出 Toast、切换为勾选图标并自动复原', async () => {
  vi.useFakeTimers()
  clipboard.copyText.mockResolvedValue(undefined)
  const show = vi.spyOn(Toast, 'show').mockImplementation(() => ({ close: vi.fn() }))
  render(<CopyTextButton icon label="复制回复" text="回复正文" />)
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: '复制回复' }))
    await Promise.resolve()
  })
  expect(show).toHaveBeenCalledTimes(1)
  const arg = show.mock.calls[0]?.[0]
  expect(arg && typeof arg === 'object' && 'content' in arg).toBe(true)
  expect(screen.queryByRole('status')).toBeNull()
  const checkIcon = screen.getByTestId('copy-check-icon')
  expect(checkIcon).toHaveAttribute('stroke', 'currentColor')
  act(() => { vi.advanceTimersByTime(1800) })
  expect(screen.queryByTestId('copy-check-icon')).toBeNull()
})
