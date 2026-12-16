import { calendarDaysAgo } from './activityTime'

export function formatMessageTime(value?: string, now = new Date()): string {
  if (!value) return ''
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`
  const age = calendarDaysAgo(date, now)
  if (age === 0) return time
  if (age === 1) return `昨天 ${time}`
  return `${pad(date.getMonth() + 1)}月${pad(date.getDate())}日 ${time}`
}
