const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('../../mobile/node_modules/typescript')
const root = path.resolve(__dirname, '../entry/src/main/ets')
const ui = fs.readFileSync(path.join(root, 'components/MessageList.ets'), 'utf8')
const component = ui.split('export struct MessageList {')[1].split('  @Builder')[0]
const touch = { Down: 0, Move: 1, Up: 2, Cancel: 3 }
const align = { START: 'start', END: 'end' }
function compile(source, imports = () => ({})) {
  const { outputText, diagnostics } = ts.transpileModule(source, { reportDiagnostics: true,
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } })
  assert.equal(diagnostics.length, 0)
  const exports = {}
  new Function('exports', 'require', 'Scroller', 'TouchType', 'ScrollAlign', outputText)(exports, imports, class {}, touch, align)
  return exports
}
const steps = compile(fs.readFileSync(path.join(root, 'session/stepIndex.ets'), 'utf8'))
const feed = compile(fs.readFileSync(path.join(root, 'ui/feedDataSource.ets'), 'utf8'), () => steps)
const { MessageList } = compile(ui.slice(0, ui.indexOf('function blockTitle')) + 'export class MessageList {' +
  component.replace(/@(State|Prop|Link) |@(Watch|StorageProp)\([^)]+\) /g, '') + '}', id => {
    if (id.endsWith('feedDataSource')) return feed
    if (id.endsWith('stepIndex')) return steps
    if (id.endsWith('feedbackFrame')) return { FeedbackFrame: class { constructor(action) { this.action = action } } }
    if (id === '@kit.ArkUI') return { LengthMetrics: { vp: value => value } }
    return {}
  })
function list() {
  const view = new MessageList(), frames = [], scrolls = []
  let y = 25, calls = 0
  view.pcTurns = view.mounted = view.earlierAvailable = true
  view.selectedActivity = null
  view.viewportHeight = 400
  view.onEarlier = () => { calls++ }
  view.getUIContext = () => ({ postFrameCallback: frame => frames.push(frame) })
  view.scroller = { currentOffset: () => ({ yOffset: y }), isAtEnd: () => false,
    getItemRect: () => ({ y: -35, height: 480 }), scrollToIndex: (...args) => scrolls.push(args) }
  return { view, calls: () => calls, scrolls, frame: () => frames.splice(0).forEach(f => f.action()),
    edge: value => { y = value; view.updateEdges() },
    finger: (type, ...points) => view.historyTouch({ type: touch[type], touches: points.map(y => ({ y })) }),
    rows: messages => { view.messages = messages; view.messagesChanged() } }
}
const input = id => ({ kind: 'input', requestId: id, source: 'terminal', text: id, status: '' })
const reply = (id, text) => ({ kind: 'claude', requestId: id, source: 'terminal', text, status: 'done', error: null })

test('each top entry loads once, independent of touch, and never while loading or offline', () => {
  const p = list()
  p.edge(0); p.edge(0.5); p.edge(-4); assert.equal(p.calls(), 1)
  p.view.loadingEarlier = true; p.edge(45); p.edge(0); p.view.loadingEarlier = false; p.edge(0)
  assert.equal(p.calls(), 1)
  p.edge(45); p.edge(0); assert.equal(p.calls(), 2)
  p.view.earlierAvailable = false; p.edge(40); p.edge(1); assert.equal(p.calls(), 2)
})
test('at a still-visible top only a fresh single-finger pull of 16vp advances', () => {
  const p = list()
  p.edge(12); p.finger('Down', 0); p.edge(0); p.finger('Move', 60); assert.equal(p.calls(), 1)
  p.finger('Down', 45); p.finger('Move', 60); assert.equal(p.calls(), 1)
  p.finger('Move', 61); p.finger('Move', 90); assert.equal(p.calls(), 2)
  p.finger('Down', 45); p.finger('Move', 36); p.finger('Move', 65)
  p.finger('Down', 45); p.finger('Move', 65, 67); p.finger('Move', 75)
  p.finger('Down', 45); p.finger('Cancel'); p.finger('Move', 85)
  p.view.loadingEarlier = true; p.finger('Down', 45); p.view.loadingEarlier = false; p.finger('Move', 85)
  assert.equal(p.calls(), 2)
})
test('prepend restores the visible row and offset without counting a concurrent live append', () => {
  const p = list(), a = input('a'), b = input('b')
  p.edge(30); p.finger('Move', 0); p.rows([a, b]); p.view.firstVisible = 1
  p.rows([input('old'), a, b, input('live')]); p.frame()
  assert.deepEqual(p.scrolls, [[2, false, 'start', { extraOffset: 35 }]])
})
test('a re-keyed leading reply stays anchored by its bottom, also when it was the only row', () => {
  for (const tail of [[], [input('next')]]) {
    const p = list()
    p.edge(30); p.finger('Move', 0); p.rows([reply('partial', 'visible'), ...tail])
    p.rows([input('turn'), reply('turn', 'visible'), ...tail, input('live')]); p.frame()
    assert.deepEqual(p.scrolls, [[1, false, 'end', { extraOffset: -45 }]])
  }
})
test('touching the list cancels a pending programmatic anchor restoration', () => {
  const p = list(), a = input('a')
  p.edge(30); p.finger('Move', 0); p.rows([a]); p.rows([input('old'), a]); p.finger('Down', 20); p.frame()
  assert.deepEqual(p.scrolls, [])
})
test('loading indicator overlays the top center and does not intercept the list gesture', () => {
  assert.match(ui, /Stack\(\{ alignContent: Alignment\.Top \}\) \{\s*List\(/)
  assert.match(ui, /if \(this\.loadingEarlier\) \{\s*LoadingProgress\(\)[^\n]+\.color\(PRIMARY\)\.margin\(\{ top: 8 \}\)\s*\.hitTestBehavior\(HitTestMode\.None\)/)
})
test('历史补入和实时追加只通知新增行，不再整表重建', () => {
  const source = new feed.FeedDataSource()
  source.pcTurns = true
  const events = []
  source.registerDataChangeListener({
    onDataReloaded: () => events.push('reload'),
    onDataChange: index => events.push('change:' + index),
    onDataAdd: index => events.push('add:' + index),
  })
  const a = input('a'), b = input('b'), old = input('old'), live = input('live')
  source.replace([a, b])
  events.length = 0
  source.replace([old, a, b])
  assert.deepEqual(events, ['add:0'])
  events.length = 0
  source.replace([old, a, b, live])
  assert.deepEqual(events, ['add:3'])
  events.length = 0
  source.replace([old, a, b, reply('live', '流式')])
  assert.deepEqual(events, ['change:3'])
})
