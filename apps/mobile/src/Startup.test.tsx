import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import Startup from './Startup'
import { resetLegacyCache } from './native/resetLegacyCache'

vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: () => 'ios', isNativePlatform: () => true },
}))
vi.mock('./native/capacitorPorts', () => ({ createCapacitorPairingPorts: () => ({}) }))
vi.mock('./native/sessionCache', () => ({ nativeSessionCache: {} }))
vi.mock('./native/resetLegacyCache', () => ({ resetLegacyCache: vi.fn() }))
vi.mock('./App', () => ({ default: () => <button>扫描二维码</button> }))

it('opens the pairing home with a dismissible notice after clearing old data', async () => {
  vi.mocked(resetLegacyCache).mockResolvedValue(true)
  render(<Startup />)

  expect(await screen.findByText('旧版的缓存已清理，请重新配对')).toBeInTheDocument()
  expect(screen.getByText('扫描二维码')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '确认' }))
  await waitFor(() => expect(screen.queryByRole('button', { name: '确认' })).toBeNull())
  expect(screen.getByRole('button', { name: '扫描二维码' })).toBeEnabled()
})
