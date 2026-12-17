import type { PluginListenerHandle } from '@capacitor/core'

export const DEFAULT_BASE_FONT_SIZE = 15
export const MIN_BASE_FONT_SIZE = 13
export const MAX_BASE_FONT_SIZE = 20
export const TYPOGRAPHY_CHANGE_EVENT = 'ccpocket:typography-change'

export interface SystemFontPort {
  systemFontSize?(): Promise<{ size: number; category?: string }>
  addListener?(
    event: 'systemFontSizeChanged',
    callback: (value: { size: number; category?: string }) => void,
  ): Promise<PluginListenerHandle>
}

declare global {
  interface Window {
    __ccPocketSystemFontSize?: number
  }
}

export function clampBaseFontSize(rawSize: number): number {
  if (!Number.isFinite(rawSize) || rawSize <= 0) return DEFAULT_BASE_FONT_SIZE
  const rounded = Math.round(rawSize)
  return Math.min(MAX_BASE_FONT_SIZE, Math.max(MIN_BASE_FONT_SIZE, rounded))
}

export function applyBaseFontSize(rawSize: number, doc: Document | undefined = typeof document !== 'undefined' ? document : undefined): number {
  const clamped = clampBaseFontSize(rawSize)
  if (!doc?.documentElement) return clamped
  const nextValue = `${clamped}px`
  const previous = doc.documentElement.style.getPropertyValue('--font-size-base').trim()
  if (previous !== nextValue) {
    doc.documentElement.style.setProperty('--font-size-base', nextValue)
    if (typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') {
      window.dispatchEvent(new CustomEvent(TYPOGRAPHY_CHANGE_EVENT, { detail: { size: clamped } }))
    }
  }
  return clamped
}

export function initSystemTypography(
  port: SystemFontPort | null | undefined,
  doc: Document | undefined = typeof document !== 'undefined' ? document : undefined,
): () => void {
  let active = true
  let handle: PluginListenerHandle | null = null

  if (typeof window !== 'undefined' && typeof window.__ccPocketSystemFontSize === 'number') {
    applyBaseFontSize(window.__ccPocketSystemFontSize, doc)
  }

  if (port?.systemFontSize) {
    void port.systemFontSize().then(result => {
      if (active && result && typeof result.size === 'number') {
        applyBaseFontSize(result.size, doc)
      }
    }).catch(() => {})
  }

  if (port?.addListener) {
    void port.addListener('systemFontSizeChanged', value => {
      if (active && value && typeof value.size === 'number') {
        applyBaseFontSize(value.size, doc)
      }
    }).then(listener => {
      if (!active) {
        void listener.remove()
      } else {
        handle = listener
      }
    }).catch(() => {})
  }

  return () => {
    active = false
    if (handle) {
      const current = handle
      handle = null
      void current.remove()
    }
  }
}
