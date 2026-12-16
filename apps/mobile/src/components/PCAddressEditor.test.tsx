import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { verifyPCGrantAddress } from '../native/pcManualPairing'
import { PCAddressEditor } from './PCAddressEditor'

vi.mock('../native/pcManualPairing', async original => ({
  ...await original<typeof import('../native/pcManualPairing')>(),
  verifyPCGrantAddress: vi.fn(),
}))

beforeEach(() => {
  vi.mocked(verifyPCGrantAddress).mockReset()
})

it('saves a valid edited IP immediately without requiring live connection verification', async () => {
  const grant = { pcId: 'pc', displayName: '客厅', wsUrl: 'ws://192.0.2.10:8766/pc', deviceId: 'device', token: 'fixture' }
  const onSave = vi.fn().mockResolvedValue(undefined)
  render(<PCAddressEditor grant={grant} onSave={onSave} onClose={vi.fn()} />)

  const input = screen.getByRole('textbox', { name: 'PC IP地址' })
  expect(input).toHaveValue('192.0.2.10:8766')
  fireEvent.change(input, { target: { value: '192.0.2.11' } })
  fireEvent.click(screen.getByRole('button', { name: '确认' }))

  await waitFor(() => expect(onSave).toHaveBeenCalledWith({ ...grant, wsUrl: 'ws://192.0.2.11:8766/pc' }))
  expect(verifyPCGrantAddress).not.toHaveBeenCalled()
})

it('rejects invalid IP format locally and leaves the editor open', async () => {
  const grant = { pcId: 'pc', wsUrl: 'ws://192.0.2.10:8766/pc', deviceId: 'device', token: 'fixture' }
  const onSave = vi.fn().mockResolvedValue(undefined)
  render(<PCAddressEditor grant={grant} onSave={onSave} onClose={vi.fn()} />)

  const input = screen.getByRole('textbox', { name: 'PC IP地址' })
  fireEvent.change(input, { target: { value: 'not-an-ip' } })
  fireEvent.click(screen.getByRole('button', { name: '确认' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('请输入有效 IP，可附带端口')
  expect(onSave).not.toHaveBeenCalled()
  expect(verifyPCGrantAddress).not.toHaveBeenCalled()
})

it('probes via verifyPCGrantAddress without saving and saves edited name and port directly', async () => {
  const grant = { pcId: 'pc', pcName: 'Mac', wsUrl: 'ws://192.0.2.10:8766/pc', deviceId: 'device', token: 'fixture' }
  const updated = { ...grant, wsUrl: 'ws://192.0.2.10:9999/pc' }
  vi.mocked(verifyPCGrantAddress).mockResolvedValue(updated)
  const save = vi.fn().mockResolvedValue(undefined)
  render(<PCAddressEditor grant={grant} onSave={save} onClose={vi.fn()} />)
  fireEvent.change(screen.getByRole('textbox', { name: 'PC 名称' }), { target: { value: '书房' } })
  fireEvent.change(screen.getByRole('textbox', { name: 'PC IP地址' }), { target: { value: '192.0.2.10:9999' } })
  fireEvent.click(screen.getByRole('button', { name: /测试连接/ }))
  await screen.findByText('电脑连接成功')
  expect(verifyPCGrantAddress).toHaveBeenCalledTimes(1)
  expect(save).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '确认' }))
  await waitFor(() => expect(save).toHaveBeenCalledWith({ ...updated, displayName: '书房' }))
  expect(verifyPCGrantAddress).toHaveBeenCalledTimes(1)
})
