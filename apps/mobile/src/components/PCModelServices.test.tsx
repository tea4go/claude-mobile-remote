import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import type { PCRemoteConnection } from '../protocol/pcRemote'
import PCModelServices from './PCModelServices'

it('opens from the composer icon, refreshes desktop choices and switches within the session', async () => {
  const services = [{ id: 'a', name: 'First', model: 'one' }, { id: 'b', name: 'Second', model: 'two' }]
  const request = vi.fn(async ({ serviceId }: { serviceId?: string }) => ({ services, selectedId: serviceId || 'a' }))
  const connection = { request } as unknown as PCRemoteConnection
  render(<PCModelServices connection={connection} directory="/project" sessionId="session" />)

  fireEvent.click(screen.getByRole('button', { name: '模型服务' }))
  expect(await screen.findByRole('button', { name: /Second/ })).toBeTruthy()
  expect(screen.getByRole('button', { name: /First/ })).toHaveAttribute('aria-pressed', 'true')

  const before = request.mock.calls.length
  fireEvent.click(screen.getByRole('button', { name: '刷新模型服务' }))
  await waitFor(() => expect(request.mock.calls.length).toBeGreaterThan(before))
  expect(request).toHaveBeenCalledWith({ type: 'model_services', directory: '/project', sessionId: 'session' })

  fireEvent.click(await screen.findByRole('button', { name: /Second/ }))
  await waitFor(() => expect(request).toHaveBeenCalledWith({
    type: 'select_model_service', serviceId: 'b', directory: '/project', sessionId: 'session',
  }))
  // 切换成功后抽屉关闭，入口仍可用。
  await waitFor(() => expect(screen.queryByRole('button', { name: /Second/ })).not.toBeInTheDocument())
  fireEvent.click(screen.getByRole('button', { name: '模型服务' }))
  expect(await screen.findByRole('button', { name: /Second/ })).toHaveAttribute('aria-pressed', 'true')
})
