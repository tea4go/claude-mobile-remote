import { Capacitor } from '@capacitor/core'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import App from './App'
import { pcGrants } from './native/pcGrants'
import { PCRemoteConnection } from './protocol/pcRemote'

vi.mock('@capacitor/preferences', () => ({ Preferences: { get: async () => ({ value: null }), set: vi.fn() } }))

it.each(['ios', 'android'])('animates PC routes and allows editing during a pending home refresh on %s', async (platform) => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  vi.spyOn(Capacitor, 'getPlatform').mockReturnValue(platform)
  const grant = { pcId: 'nav', pcName: '导航测试', wsUrl: 'ws://192.0.2.2:8766/pc', deviceId: 'device', token: 'fixture' }
  vi.spyOn(pcGrants, 'list').mockResolvedValue([grant])
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  let opens = 0
  vi.spyOn(PCRemoteConnection, 'connect').mockImplementation(async () => {
    const first = ++opens === 1
    return { grant, connection: {
      close: vi.fn(), onDisconnect: vi.fn(),
      request: async () => { if (first) await pending; return { directories: [] } },
    } as unknown as PCRemoteConnection }
  })
  try {
    const { container } = render(<App cache={null} experience={null} />)
    const route = (key: string, direction: string) => expect(
      container.querySelector(`[data-mobile-page="${key}"].mobile-page--enter-${direction}`),
    ).toBeInTheDocument()
    const back = () => fireEvent.click(screen.getByText('编辑连接').closest('.adm-nav-bar')!.querySelector('.adm-nav-bar-back')!)
    const ready = () => waitFor(() => expect(container.querySelector('[inert]')).toBeNull())
    await waitFor(() => expect(screen.getByRole('button', { name: '刷新电脑状态' })).toBeDisabled())
    fireEvent.click(await screen.findByLabelText('编辑电脑'))
    route('pc-address', 'forward')
    back()
    route('pairing', 'back')
    await act(async () => release())
    await ready()
    expect(screen.queryByText('用验证码配对电脑')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /^导航测试/ }))
    route('pc-remote', 'forward')
    await ready()
    fireEvent.click(await screen.findByLabelText('编辑电脑'))
    route('pc-address', 'forward')
    back()
    route('pc-list', 'back')
    await ready()
    fireEvent.click(screen.getByLabelText('返回首页'))
    route('pairing', 'back')
  } finally {
    release()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
})
