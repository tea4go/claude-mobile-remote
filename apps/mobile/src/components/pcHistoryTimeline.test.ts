import { expect, it } from 'vitest'
import type { Message } from '../session/reducer'
import { mergePCHistory } from './pcHistoryTimeline'

const input = (requestId: string, text: string): Message =>
  ({ kind: 'input', requestId, text, source: 'terminal', status: null })
const reply = (requestId: string, text: string): Message =>
  ({ kind: 'claude', requestId, text, source: 'terminal', status: 'streaming', error: null })

it('keeps identical earlier turns and folds newly persisted text into the streaming turn', () => {
  const earlier = [{ id: 'old-input', role: 'user', text: '继续' }, { id: 'old-reply', role: 'assistant', text: '好的' }]
  const history = [...earlier, { id: 'new-input', role: 'user', text: '继续' }, { id: 'new-reply', role: 'assistant', text: '好的' }]
  const live = [input('turn', '继续'), reply('turn', '好的，开始处理')]
  expect(mergePCHistory(history, live, new Set(earlier.map(item => item.id))).map(item => item.requestId))
    .toEqual(['old-input', 'old-reply', 'turn', 'turn'])
})

it('preserves history when a repeated turn makes the overlap ambiguous or the baseline is missing', () => {
  const history = [
    { id: 'older', role: 'assistant', text: '上一条' },
    { id: 'a', role: 'user', text: '继续' },
    { id: 'b', role: 'user', text: '继续' },
  ]
  const live = [input('1', '继续'), input('2', '继续')]
  expect(mergePCHistory(history, live, new Set(['older']))).toHaveLength(5)
  expect(mergePCHistory(history.slice(1), live, new Set(['older']))).toHaveLength(4)
})

it('does not hide a persisted reply the live stream has not observed', () => {
  const history = [{ id: 'a', role: 'user', text: '继续' }, { id: 'b', role: 'assistant', text: '完整回复' }]
  expect(mergePCHistory(history, [input('1', '继续'), reply('1', '完整')], new Set())).toHaveLength(4)
})
