import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import BottomDrawer from './BottomDrawer'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('BottomDrawer 拖拽交互', () => {
  test('标题及空白可起拖，按钮和正文不触发拖动', () => {
    render(<BottomDrawer visible>
      <div className="mobile-sheet-header"><span>标题</span><button>关闭</button></div>
      <p>正文</p>
    </BottomDrawer>)
    const title = screen.getByText('标题')
    const sheet = title.closest('.mobile-drawer-sheet')
    for (const target of [screen.getByText('关闭'), screen.getByText('正文')]) {
      fireEvent.pointerDown(target, { pointerId: 1 })
      expect(sheet).not.toHaveClass('mobile-drawer-sheet--dragging')
    }
    for (const target of [title, title.parentElement!]) {
      fireEvent.pointerDown(target, { pointerId: 2 })
      expect(sheet).toHaveClass('mobile-drawer-sheet--dragging')
      fireEvent.pointerCancel(target, { pointerId: 2 })
    }
  })

  test('上拉超过阈值展开增高，再下拉回落至自然高度，继续下拉触发关闭', () => {
    Object.defineProperty(window, 'innerHeight', { value: 844, configurable: true })
    const onMaskClick = vi.fn()
    render(
      <BottomDrawer visible onMaskClick={onMaskClick}>
        <div>抽屉内容</div>
      </BottomDrawer>,
    )

    const handle = screen.getByTestId('drawer-drag-handle')
    const sheet = handle.closest('.mobile-drawer-sheet') as HTMLElement
    vi.spyOn(sheet, 'getBoundingClientRect').mockReturnValue({
      height: 360,
      width: 390,
      top: 484,
      bottom: 844,
      left: 0,
      right: 390,
      x: 0,
      y: 484,
      toJSON: () => ({}),
    })

    // 上拉 120px -> 展开为最高高度
    fireEvent.pointerDown(handle, { pointerId: 1, clientY: 500, button: 0, pointerType: 'touch' })
    fireEvent.pointerMove(handle, { pointerId: 1, clientY: 380 })
    fireEvent.pointerUp(handle, { pointerId: 1, clientY: 380 })
    expect(sheet).toHaveClass('mobile-drawer-sheet--expanded')
    expect(onMaskClick).not.toHaveBeenCalled()

    // 展开态下拉 120px -> 回落至自然高度而不关闭
    vi.spyOn(sheet, 'getBoundingClientRect').mockReturnValue({
      height: 776,
      width: 390,
      top: 68,
      bottom: 844,
      left: 0,
      right: 390,
      x: 0,
      y: 68,
      toJSON: () => ({}),
    })
    fireEvent.pointerDown(handle, { pointerId: 2, clientY: 100, button: 0, pointerType: 'touch' })
    fireEvent.pointerMove(handle, { pointerId: 2, clientY: 220 })
    fireEvent.pointerUp(handle, { pointerId: 2, clientY: 220 })
    expect(sheet).not.toHaveClass('mobile-drawer-sheet--expanded')
    expect(onMaskClick).not.toHaveBeenCalled()

    // 自然高度下拉 140px -> 触发收起关闭
    vi.spyOn(sheet, 'getBoundingClientRect').mockReturnValue({
      height: 360,
      width: 390,
      top: 484,
      bottom: 844,
      left: 0,
      right: 390,
      x: 0,
      y: 484,
      toJSON: () => ({}),
    })
    fireEvent.pointerDown(handle, { pointerId: 3, clientY: 500, button: 0, pointerType: 'touch' })
    fireEvent.pointerMove(handle, { pointerId: 3, clientY: 640 })
    fireEvent.pointerUp(handle, { pointerId: 3, clientY: 640 })
    expect(onMaskClick).toHaveBeenCalledOnce()
  })
})
