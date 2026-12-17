export const BASE_FONT_SIZE_KEY: string = 'baseFontSize'
export const DEFAULT_BASE_FONT_SIZE: number = 16
export const MIN_BASE_FONT_SIZE: number = 13
export const MAX_BASE_FONT_SIZE: number = 20

export function clampBaseFontSize(rawSize: number): number {
  if (!Number.isFinite(rawSize) || rawSize <= 0) {
    return DEFAULT_BASE_FONT_SIZE
  }
  const rounded = Math.round(rawSize)
  return Math.min(MAX_BASE_FONT_SIZE, Math.max(MIN_BASE_FONT_SIZE, rounded))
}

export function baseFontSizeFromScale(scale: number | undefined): number {
  if (scale === undefined || !Number.isFinite(scale) || scale <= 0) {
    return DEFAULT_BASE_FONT_SIZE
  }
  return clampBaseFontSize(DEFAULT_BASE_FONT_SIZE * scale)
}

export function fontH1(base: number): string {
  return `${clampBaseFontSize(base) + 4}vp`
}

export function fontH2(base: number): string {
  return `${clampBaseFontSize(base) + 2}vp`
}

export function fontTab(base: number): string {
  return `${clampBaseFontSize(base) + 1}vp`
}

export function fontBase(base: number): string {
  return `${clampBaseFontSize(base)}vp`
}

export function fontSub(base: number): string {
  return `${clampBaseFontSize(base) - 1}vp`
}

export function fontCaption(base: number): string {
  return `${clampBaseFontSize(base) - 2}vp`
}

export function fontScaled(base: number, delta: number, scale: number): string {
  const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1
  return `${Math.max(10, Math.round((clampBaseFontSize(base) + delta) * safeScale))}vp`
}

export function iconSize(base: number, ratio: number = 1.05): number {
  return Math.round(clampBaseFontSize(base) * ratio)
}
