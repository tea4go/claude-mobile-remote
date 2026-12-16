export function formatActivityTime(value: string, now: Date = new Date()): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const year = date.getFullYear()
  const monthDay = `${date.getMonth() + 1}月${date.getDate()}日`
  if (year !== now.getFullYear()) return `${year}年${monthDay}`
  // Calendar-day arithmetic avoids daylight-saving changes affecting day boundaries.
  const dayNumber = (d: Date): number => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000
  const daysAgo = dayNumber(now) - dayNumber(date)
  const time = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
  if (daysAgo === 0) return time
  if (daysAgo === 1) return `昨天${time}`
  const daysSinceMonday = (now.getDay() + 6) % 7
  if (daysAgo > 1 && daysAgo <= daysSinceMonday) return `星期${'日一二三四五六'.charAt(date.getDay())}`
  return monthDay
}

export function formatMessageTime(value: string, now: Date = new Date()): string {
  const date = new Date(value)
  if (!value || Number.isNaN(date.getTime())) return ''
  const day = (d: Date): number => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000
  const age = day(now) - day(date)
  const time = String(date.getHours()).padStart(2, '0') + ':' + String(date.getMinutes()).padStart(2, '0')
  if (age === 0) return time
  if (age === 1) return '昨天 ' + time
  return String(date.getMonth() + 1).padStart(2, '0') + '月' + String(date.getDate()).padStart(2, '0') + '日 ' + time
}

export function formatTurnElapsed(now: number, startedAt: number): string {  const total = Math.max(0, Math.floor((now - startedAt) / 1000))
  if (total < 60) return `${total}s`
  const parts: string[] = []
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor(total / 60) % 60
  const seconds = total % 60
  if (hours > 0) parts.push(`${hours}h`)
  if (minutes > 0) parts.push(`${minutes}min`)
  if (seconds > 0) parts.push(`${seconds}s`)
  return parts.join(' ')
}

export function formatPCActivityTime(value: string, now: Date = new Date()): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const day = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000
  const age = day(now) - day(date)
  const pad = (n: number) => String(n).padStart(2, '0')
  if (age === 0 || age === 1) return `${pad(date.getHours())}:${pad(date.getMinutes())}`
  if ((age >= 2 && age <= 6) || date.getFullYear() === now.getFullYear()) return `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
  return String(date.getFullYear())
}
