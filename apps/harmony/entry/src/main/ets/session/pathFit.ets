// 目录路径按可用宽度保留首段和完整末段，再尽量回填中间字符；兼容 / 与 \。
export type TextMeasurer = (text: string) => number

export function fitPath(path: string, width: number, measure: TextMeasurer): string {
  if (width <= 0 || measure(path) <= width) return path

  const parts: Array<string> = Array.from(path)
  const withoutTrailingSeparators = path.replace(/[\\/]+$/, '')
  const lastSeparator = Math.max(withoutTrailingSeparators.lastIndexOf('/'), withoutTrailingSeparators.lastIndexOf('\\'))
  const suffix = lastSeparator >= 0 ? path.slice(lastSeparator) : ''
  const first = path.match(/^[\\/]*[^\\/]+/)
  const firstSegment = first === null ? '' : first[0]
  if (firstSegment.length > 0 && suffix.length > 0 && firstSegment.length + suffix.length < path.length) {
    const firstSeparator = suffix.charAt(0)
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

  // 首尾目录合起来仍放不下时，从两端按宽度保留字符。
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
