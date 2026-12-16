import { expect, test } from 'vitest'
import { formatMessageTime } from './messageTime'

test('本地时间只保留时分，跨年昨天也显示昨天，其他日期只加月日', () => {
  const now = new Date(2026, 0, 1, 9, 0)
  expect(formatMessageTime(new Date(2026, 0, 1, 8, 5, 17).toISOString(), now)).toBe('08:05')
  expect(formatMessageTime(new Date(2025, 11, 31, 23, 59, 59).toISOString(), now)).toBe('昨天 23:59')
  expect(formatMessageTime(new Date(2025, 0, 2, 6, 7, 8).toISOString(), now)).toBe('01月02日 06:07')
})

test('缺失或无效时间不展示', () => {
  expect(formatMessageTime()).toBe('')
  expect(formatMessageTime('invalid')).toBe('')
})
