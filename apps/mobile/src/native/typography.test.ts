import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_BASE_FONT_SIZE,
  MAX_BASE_FONT_SIZE,
  MIN_BASE_FONT_SIZE,
  TYPOGRAPHY_CHANGE_EVENT,
  applyBaseFontSize,
  clampBaseFontSize,
  initSystemTypography,
  type SystemFontPort,
} from './typography'

describe('system typography', () => {
  afterEach(() => {
    document.documentElement.style.removeProperty('--font-size-base')
    delete window.__ccPocketSystemFontSize
  })

  it('clamps system font size to [13, 20] and falls back for invalid numbers', () => {
    expect(clampBaseFontSize(10)).toBe(MIN_BASE_FONT_SIZE)
    expect(clampBaseFontSize(13)).toBe(13)
    expect(clampBaseFontSize(16.6)).toBe(17)
    expect(clampBaseFontSize(17)).toBe(17)
    expect(clampBaseFontSize(20)).toBe(20)
    expect(clampBaseFontSize(34)).toBe(MAX_BASE_FONT_SIZE)
    expect(clampBaseFontSize(Number.NaN)).toBe(DEFAULT_BASE_FONT_SIZE)
    expect(clampBaseFontSize(0)).toBe(DEFAULT_BASE_FONT_SIZE)
    expect(clampBaseFontSize(-5)).toBe(DEFAULT_BASE_FONT_SIZE)
  })

  it('writes --font-size-base and dispatches typography change event only when changed', () => {
    const listener = vi.fn()
    window.addEventListener(TYPOGRAPHY_CHANGE_EVENT, listener)
    try {
      expect(applyBaseFontSize(17)).toBe(17)
      expect(document.documentElement.style.getPropertyValue('--font-size-base')).toBe('17px')
      expect(listener).toHaveBeenCalledTimes(1)

      expect(applyBaseFontSize(17)).toBe(17)
      expect(listener).toHaveBeenCalledTimes(1)

      expect(applyBaseFontSize(28)).toBe(20)
      expect(document.documentElement.style.getPropertyValue('--font-size-base')).toBe('20px')
      expect(listener).toHaveBeenCalledTimes(2)
    } finally {
      window.removeEventListener(TYPOGRAPHY_CHANGE_EVENT, listener)
    }
  })

  it('syncs bootstrap, queries native port, listens for live updates, and cleans up', async () => {
    window.__ccPocketSystemFontSize = 17
    let onChanged: ((value: { size: number; category?: string }) => void) | undefined
    const remove = vi.fn().mockResolvedValue(undefined)
    const port: SystemFontPort = {
      systemFontSize: vi.fn().mockResolvedValue({ size: 19, category: 'UICTContentSizeCategoryXL' }),
      addListener: vi.fn().mockImplementation((_event, cb) => {
        onChanged = cb
        return Promise.resolve({ remove })
      }),
    }

    const dispose = initSystemTypography(port)
    expect(document.documentElement.style.getPropertyValue('--font-size-base')).toBe('17px')

    await Promise.resolve()
    await Promise.resolve()
    expect(document.documentElement.style.getPropertyValue('--font-size-base')).toBe('19px')

    onChanged?.({ size: 11, category: 'UICTContentSizeCategoryXS' })
    expect(document.documentElement.style.getPropertyValue('--font-size-base')).toBe('13px')

    dispose()
    expect(remove).toHaveBeenCalledTimes(1)

    onChanged?.({ size: 20 })
    expect(document.documentElement.style.getPropertyValue('--font-size-base')).toBe('13px')
  })
})
