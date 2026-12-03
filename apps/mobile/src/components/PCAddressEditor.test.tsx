import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { verifyPCGrantAddress } from '../native/pcManualPairing'
import { PCAddressEditor } from './PCAddressEditor'

vi.mock('../native/pcManualPairing', () => ({ verifyPCGrantAddress: vi.fn() }))

it('only saves a verified address and leaves the editor open on failure', async () => {
  const grant = { pcId: 'pc', wsUrl: 'ws://192.0.2.10:8766/pc', deviceId: 'device', token: 'fixture' }
  const updated = { ...grant, wsUrl: 'ws://192.0.2.11:8766/pc' }
  vi.mocked(verifyPCGrantAddress).mockRejectedValueOnce(new Error('无法连接电脑')).mockResolvedValueOnce(updated)
  const onSave = vi.fn().mockResolvedValue(undefined)
  render(<PCAddressEditor grant={grant} onSave={onSave} onClose={vi.fn()} />)

  const input = screen.getByRole('textbox', { name: '电脑 IP' })
  expect(input).toHaveValue('192.0.2.10:8766')
  fireEvent.change(input, { target: { value: '192.0.2.11' } })
  fireEvent.click(screen.getByRole('button', { name: '验证并保存' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('无法连接电脑')
  expect(onSave).not.toHaveBeenCalled()
  expect(input).toHaveValue('192.0.2.11')

  fireEvent.click(screen.getByRole('button', { name: '验证并保存' }))
  await waitFor(() => expect(onSave).toHaveBeenCalledWith(updated))
})
