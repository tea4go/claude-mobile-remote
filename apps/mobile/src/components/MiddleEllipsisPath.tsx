import { useLayoutEffect, useRef, useState } from 'react'
import { TYPOGRAPHY_CHANGE_EVENT } from '../native/typography'

export function fitPath(path: string, width: number, measure: (text: string) => number): string {
  if (measure(path) <= width) return path

  const parts = Array.from(path)
  const withoutTrailingSeparators = path.replace(/[\\/]+$/, '')
  const lastSeparator = Math.max(withoutTrailingSeparators.lastIndexOf('/'), withoutTrailingSeparators.lastIndexOf('\\'))
  const suffix = lastSeparator >= 0 ? path.slice(lastSeparator) : ''
  const firstSegment = path.match(/^[\\/]*[^\\/]+/)?.[0]
  if (firstSegment && suffix && firstSegment.length + suffix.length < path.length) {
    const firstSeparator = suffix[0]!
    const compact = `${firstSegment}${firstSeparator}...${suffix}`
    if (measure(compact) <= width) {
      let prefix = firstSegment + firstSeparator
      for (const char of path.slice(prefix.length, path.length - suffix.length)) {
        if (measure(prefix + char + '...' + suffix) > width) break
        prefix += char
      }
      return prefix + '...' + suffix
    }
  }

  // When even the outer directories are too long, retain characters from both ends.
  let low = 0
  let high = parts.length - 1
  let result = '...'
  while (low <= high) {
    const count = Math.floor((low + high) / 2)
    const prefix = parts.slice(0, Math.ceil(count / 2)).join('')
    const end = parts.slice(parts.length - Math.floor(count / 2)).join('')
    const candidate = `${prefix}...${end}`
    if (measure(candidate) <= width) {
      result = candidate
      low = count + 1
    } else {
      high = count - 1
    }
  }
  return result
}

function availableWidth(element: HTMLElement, fitContent: boolean): number {
  if (!fitContent) return element.clientWidth
  const parent = element.parentElement
  if (!parent || parent.clientWidth === 0) return element.clientWidth
  const parentStyle = getComputedStyle(parent)
  const paddingX = (parseFloat(parentStyle.paddingLeft) || 0) + (parseFloat(parentStyle.paddingRight) || 0)
  const gap = parseFloat(parentStyle.columnGap) || parseFloat(parentStyle.gap) || 0
  let siblingsWidth = 0
  let visibleSiblings = 0
  for (const child of Array.from(parent.children)) {
    if (child === element) continue
    const childStyle = getComputedStyle(child)
    if (childStyle.display === 'none' || childStyle.position === 'absolute' || childStyle.position === 'fixed') continue
    const width = child.getBoundingClientRect().width || (child as HTMLElement).offsetWidth || 0
    siblingsWidth += width + (parseFloat(childStyle.marginLeft) || 0) + (parseFloat(childStyle.marginRight) || 0)
    visibleSiblings += 1
  }
  return Math.max(0, Math.floor(parent.clientWidth - paddingX - siblingsWidth - gap * visibleSiblings))
}

export default function MiddleEllipsisPath({ path, fitContent = false }: { path: string; fitContent?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null)
  const [visiblePath, setVisiblePath] = useState(path)

  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const resize = () => {
      const width = availableWidth(element, fitContent)
      if (width === 0) return
      const context = document.createElement('canvas').getContext('2d')
      if (!context) return
      const style = getComputedStyle(element)
      context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
      setVisiblePath(fitPath(path, width, text => context.measureText(text).width))
    }
    resize()
    window.addEventListener(TYPOGRAPHY_CHANGE_EVENT, resize)
    if (typeof ResizeObserver === 'undefined') {
      return () => window.removeEventListener(TYPOGRAPHY_CHANGE_EVENT, resize)
    }
    const target = fitContent && element.parentElement ? element.parentElement : element
    const observer = new ResizeObserver(resize)
    observer.observe(target)
    return () => {
      window.removeEventListener(TYPOGRAPHY_CHANGE_EVENT, resize)
      observer.disconnect()
    }
  }, [path, fitContent])

  return <span ref={ref} className="middle-ellipsis-path" title={path} aria-label={path}>
    <span aria-hidden="true">{visiblePath}</span>
  </span>
}
