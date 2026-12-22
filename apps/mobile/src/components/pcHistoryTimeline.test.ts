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
    .toEqual(['old-input', 'old-input', 'turn', 'turn'])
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

it('keeps timestamp and provider attached to the original reply after a switch', () => {
  const at = '2026-12-09T01:02:03Z'
  const result = mergePCHistory([{ id: 'one', role: 'assistant', text: 'first', messageAt: at, model: 'model', provider: 'original' },
    { id: 'two', role: 'assistant', text: 'second' }], [])
  expect(result[0]).toMatchObject({ messageAt: at, model: 'model', provider: 'original' })
  expect(result[1]).toHaveProperty('provider', undefined)
})

it('keeps the compact separator between pre- and post-compaction replies', () => {
  const messages = mergePCHistory([
    { id: 'before', role: 'assistant', text: 'before' },
    { id: 'boundary', role: 'compact', text: '' },
    { id: 'after', role: 'assistant', text: 'after' },
  ], [])
  expect(messages.map(message => [message.kind, message.requestId])).toEqual([
    ['claude', 'before'], ['compact', 'boundary'], ['claude', 'boundary'],
  ])
})

it('restores omitted steps when opening a turn already present in the initial history page', () => {
  const at = '2026-12-11T01:00:00Z'
  const rows = [{ role: 'user', id: 'u', text: '问题', messageAt: at },
    { role: 'assistant', id: 'a', text: '早期回复' }, { role: 'assistant', id: 'b', text: '当前回复' }]
  const live = [{ ...input('live', '问题'), messageAt: at }, reply('live', '[较早的执行过程未同步]'), reply('live', '当前回复…')]
  expect(mergePCHistory(rows, live, new Set(rows.map(row => row.id))).map(row => 'text' in row && row.text))
    .toEqual(['问题', '早期回复', '当前回复…'])
})

it('keeps the longer persisted text once the input timestamp confirms the turn', () => {
  const at = '2026-12-11T01:00:00Z'
  const rows = [{ role: 'user', id: 'u', text: '问题', messageAt: at },
    { role: 'assistant', id: 'a', text: '完整回答' }]
  const live = [{ ...input('live', '问题'), messageAt: at }, reply('live', '完整')]
  expect(mergePCHistory(rows, live).map(row => 'text' in row && row.text)).toEqual(['问题', '完整回答'])
})

it('joins the initial snapshot with a slightly later transcript timestamp and retains the tool model', () => {
  const rows = [{ id: 'u', role: 'user', text: '问题', messageAt: '2026-12-11T01:00:01Z' },
    { id: 'a', role: 'assistant', text: '', model: 'actual-model' },
    { id: 'b', role: 'assistant', text: '回答', model: '<synthetic>' }]
  const live = [{ ...input('t', '问题'), messageAt: '2026-12-11T01:00:00Z' }, reply('t', '回答')]
  const merged = mergePCHistory(rows, live, new Set(['u', 'a', 'b']))
  expect(merged).toHaveLength(2)
  expect(merged[1]).toMatchObject({ model: 'actual-model' })
})

it('deduplicates repeated prompt when the latest persisted turn is still streaming without text reply', () => {
  const prompt = '请你询问我三个问题，AskUserQuestion'
  const rows = [
    { id: 'u1', role: 'user', text: prompt, messageAt: '2026-12-21T02:50:00Z' },
    { id: 'a1', role: 'assistant', text: '需要继续测下一个场景吗？', messageAt: '2026-12-21T02:50:30Z' },
    { id: 'u2', role: 'user', text: prompt, messageAt: '2026-12-21T05:44:00Z' },
    { id: 'a2', role: 'assistant', text: '', blocks: [{ id: 'b1', kind: 'tool_use' as const, toolUseId: 't1', toolClass: 'builtin' as const, toolName: 'AskUserQuestion', mcpServer: '', detailAvailable: false }] },
  ]
  const live = [input('live-turn', prompt), reply('live-turn', '')]
  const merged = mergePCHistory(rows, live, new Set(rows.map(row => row.id)))
  const inputs = merged.filter(message => message.kind === 'input')
  expect(inputs).toHaveLength(2)
})
