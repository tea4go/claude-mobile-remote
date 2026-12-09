import { expect, test } from 'vitest'
import { formatMessageTime } from './messageTime'

test('消息时间按本地 yyyy-MM-dd HH:mm:ss 展示', () => {
  expect(formatMessageTime(new Date(2026, 11, 9, 14, 38, 17).toISOString())).toBe('2026-12-09 14:38:17')
})

test('缺失或无效时间不展示', () => {
  expect(formatMessageTime()).toBe('')
  expect(formatMessageTime('invalid')).toBe('')
})
