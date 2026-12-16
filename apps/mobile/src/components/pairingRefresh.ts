import { createContext, type RefObject } from 'react'

export const PairingRefresh = createContext<{
  action: RefObject<(() => Promise<void>) | null>
  setEnabled: (enabled: boolean) => void
} | null>(null)
