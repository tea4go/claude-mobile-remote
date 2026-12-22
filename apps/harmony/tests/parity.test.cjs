const { test, afterEach } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('../../mobile/node_modules/typescript')
const root = path.resolve(__dirname, '../entry/src/main/ets')
const modules = new Map()
const sockets = []
class Socket {
  callbacks = {}; frames = []
  on(name, callback) { this.callbacks[name] = callback }
  connect(url, callback) { this.url = url; callback(null, true) }
  send(frame) { this.frames.push(JSON.parse(frame)); return Promise.resolve(true) }
  close() { return Promise.resolve(true) }
  emit(name, value) { this.callbacks[name]?.(null, value) }
  wire(frame) { this.emit('message', JSON.stringify(frame)) }
}
function load(name) {
  const file = path.resolve(root, name.endsWith('.ets') ? name : name + '.ets')
  if (modules.has(file)) return modules.get(file).exports
  const output = ts.transpileModule(fs.readFileSync(file, 'utf8'), { fileName: file.replace('.ets', '.ts'), reportDiagnostics: true,
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } })
  assert.equal(output.diagnostics?.filter(d => d.category === ts.DiagnosticCategory.Error).length, 0, file)
  const module = { exports: {} }; modules.set(file, module)
  const requireModule = (id) => {
    if (id === '@kit.NetworkKit') return { webSocket: { createWebSocket() { const socket = new Socket(); sockets.push(socket); return socket } } }
    if (id.startsWith('@kit.')) return {}
    return load(path.relative(root, path.resolve(path.dirname(file), id)))
  }
  vm.runInThisContext(`(function(require,module,exports){${output.outputText}\n})`, { filename: file })(requireModule, module, module.exports)
  return module.exports
}
const fixtures = load('debug/fixtures')
const { decodeServerMessage } = load('protocol/decode')
const { decodePairingPayload } = load('protocol/pairing')
const { createInitialHarmonySessionState, ConnectionStage } = load('session/model')
const reducer = load('session/reducer')
const { encodeCache, decodeCache, CACHE_BYTES, CACHE_AGE } = load('session/cache')
const { validateAttachments } = load('session/attachments')
const { NotificationGate } = load('session/notifications')
const pairing = { version: 1, wsUrl: 'ws://example.test/ws', sessionId: 'session-1', pairToken: 'synthetic-test-only', expiresAt: '2099-01-01T00:00:00Z' }
const attachment = { name: 'demo.png', mediaType: 'image/png', data: 'AQID' }
test('active tool-only turns can be cancelled and stale progress cannot target a completed turn', () => {
  const { sessionCancelTarget } = load('session/model')
  const state = createInitialHarmonySessionState()
  state.turnStatus = 'running'
  state.progressRequestId = 'tool-turn'
  assert.equal(sessionCancelTarget(state), 'tool-turn')
  state.turnStatus = 'completed'
  assert.equal(sessionCancelTarget(state), '')
})
test('PC directories and sessions follow the latest activity including new empty sessions', () => {
  const { orderPCProjects } = load('session/pcCatalog')
  const projects = [
    { path: '/alpha', sessions: [{ sessionId: 'old', title: '', lastModified: 5 }, { sessionId: 'new', title: '', lastModified: 30 }] },
    { path: '/beta', sessions: [{ sessionId: 'other', title: '', lastModified: 40 }] },
    { path: '/empty', sessions: null },
  ]
  const ordered = orderPCProjects(projects)
  assert.deepEqual(ordered.map(project => project.path), ['/beta', '/alpha', '/empty'])
  assert.deepEqual(ordered[1].sessions.map(session => session.sessionId), ['new', 'old'])
  assert.deepEqual(projects[0].sessions.map(session => session.sessionId), ['old', 'new'])
})
const stores = []
afterEach(() => { stores.splice(0).forEach(store => store.disconnect()) })
function envelope(type, payload = {}, version = 4, seq = 0) { return { version, type, sessionId: 'session-1', commandId: '', requestId: '', seq, payload } }
function snapshot() { const value = JSON.parse(fixtures.PRETURN_SNAPSHOT_MESSAGE); value.version = 4; return value }
function event(kind, seq, extra = {}) {
  return { seq, kind, sessionId: 'session-1', requestId: 'r1', source: 'mobile', text: '', sessionStatus: '', turnStatus: '', error: null, ...extra }
}
function eventWire(value, version = 4) { return { ...envelope('event', { event: value }, version, value.seq), requestId: value.requestId } }
function readyStore(version = 4) {
  const store = load('session/store').createSessionStore(); stores.push(store)
  store.connectWithPairing(pairing)
  const socket = sockets.at(-1); socket.emit('open', {})
  socket.wire(envelope('hello_ack', {}, version)); socket.wire(envelope('subscribed', {}, version)); socket.wire({ ...snapshot(), version })
  assert.equal(store.getState().connection, ConnectionStage.READY)
  return { store, socket }
}
test('pairing retries once via the same PC and uses the route that returned a valid snapshot', () => {
  const log = load('debug/log').debugLog
  log.clear()
  const store = load('session/store').createSessionStore()
  stores.push(store)
  store.connectWithPairing(pairing, true)
  const original = sockets.at(-1)
  original.callbacks.error({ code: 2302001, message: `test failure ${pairing.pairToken}` })

  const alternate = sockets.at(-1)
  assert.notEqual(alternate, original)
  const fallbackUrl = 'ws://example.test:7330/session/v1'
  assert.equal(alternate.url, fallbackUrl + '?toolTitles=1')
  alternate.emit('open', {})
  assert.equal(alternate.frames[0].sessionId, pairing.sessionId)
  assert.equal(alternate.frames[0].payload.pairToken, pairing.pairToken)
  alternate.wire(envelope('hello_ack'))
  alternate.wire(envelope('subscribed'))
  alternate.wire(snapshot())
  assert.equal(store.getState().connection, ConnectionStage.READY)
  assert.equal(store.getState().pairing.wsUrl, fallbackUrl)
  const failure = log.list().find(entry => entry.code === 'socket_event_error')
  const fallback = log.list().find(entry => entry.code === 'socket_open')
  assert.ok(failure.detail.includes('ws://example.test:80/ws'))
  assert.match(failure.detail, /阶段=CONNECTING .*系统错误码=2302001 .*test failure/)
  assert.ok(fallback.detail.includes(fallbackUrl))
  assert.match(fallback.detail, /阶段=AUTHENTICATING/)
  assert.notEqual(failure.detail.split(' ')[1], fallback.detail.split(' ')[1])
  assert.ok(!log.text().includes(pairing.pairToken))
})
test('pairing reports the actual failed stage on the fallback route without exposing the system error', () => {
  const store = load('session/store').createSessionStore()
  stores.push(store)
  store.connectWithPairing(pairing, true)
  sockets.at(-1).callbacks.error({ code: 200, message: 'socket error' })
  const alternate = sockets.at(-1)
  alternate.emit('open', {})
  alternate.callbacks.error({ code: 200, message: 'socket error' })
  const error = store.getState().lastError
  assert.equal(error.code, '200')
  assert.match(error.message, /ws:\/\/example.test:7330.*配对验证未完成/)
  assert.doesNotMatch(error.message, /socket error|synthetic-test-only/)
})
test('existing self checks remain valid', () => assert.equal(load('debug/selfCheck').runSelfChecks().length, 8))
test('whole Markdown copy uses visible text and keeps code and table content', () => {
  const { markdownVisibleText } = load('session/markdown')
  assert.equal(markdownVisibleText('# **标题**\n\n[链接](https://example.test) &amp; 文本\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n```ts\nconst x = 1\n```'),
    '标题\n\n链接 & 文本\n\nA\tB\n1\t2\n\nconst x = 1')
})
test('Markdown selection projection maps rendered cells and code to one text buffer', () => {
  const { markdownBlocks, markdownSelectionProjection } = load('session/markdown')
  const projection = markdownSelectionProjection(markdownBlocks('**前**\n\n| A | B |\n| --- | --- |\n| 中 | 🐳 |\n\n```\nx\ny\n```'))
  assert.equal(projection.text, '前\n\nA\tB\n中\t🐳\n\nx\ny')
  assert.deepEqual(projection.segments.map(item => item.text), ['前', 'A', 'B', '中', '🐳', 'x\ny'])
  for (const item of projection.segments) assert.equal(projection.text.slice(item.start, item.end), item.text)
  assert.deepEqual(projection.segments.slice(1, 5).map(item => [item.row, item.column]), [[0, 0], [0, 1], [1, 0], [1, 1]])
})
test('selection boundary adjustments preserve emoji, combining characters and a nonempty range', () => {
  const { selectionBoundaries, moveSelectionBoundary } = load('ui/textSelectionLayout')
  const value = 'A👨‍👩‍👧‍👦e\u0301🇨🇳B'
  const boundaries = selectionBoundaries(value)
  assert.deepEqual(boundaries.map((offset, index) => value.slice(offset, boundaries[index + 1])).slice(0, -1),
    ['A', '👨‍👩‍👧‍👦', 'e\u0301', '🇨🇳', 'B'])
  for (let offset = -2; offset <= value.length + 2; offset++) {
    for (const edge of ['start', 'end']) {
      const [start, end] = moveSelectionBoundary(value, 1, value.length - 1, edge, offset)
      assert.ok(boundaries.includes(start) && boundaries.includes(end))
      assert.ok(start < end)
    }
  }
})
test('one active message owns selection and background teardown removes its callback', () => {
  const { messageSelection } = load('ui/messageSelection')
  const { nativeLifecycle } = load('native/lifecycle')
  const closed = []
  nativeLifecycle.active(true)
  nativeLifecycle.setAccountAuthorized(true)
  const first = { close: () => closed.push('first'), refresh() {}, contains: () => false }
  const second = { close: () => closed.push('second'), refresh() {}, contains: () => true }
  try {
    messageSelection.open(first)
    messageSelection.open(second)
    assert.deepEqual(closed, ['first'])
    messageSelection.release(first)
    messageSelection.outside(0, 0)
    assert.deepEqual(closed, ['first'])
    nativeLifecycle.active(false)
    assert.deepEqual(closed, ['first', 'second'])
    assert.equal(messageSelection.close(), false)
  } finally { messageSelection.close(); nativeLifecycle.active(true) }
})
test('lazy feed publishes streamed text/status changes and keeps attachment bytes out of render keys', () => {
  const { FeedDataSource, feedRenderKey } = load('ui/feedDataSource')
  const source = new FeedDataSource()
  let notifications = 0; const changed = []
  const listener = { onDataReloaded: () => { notifications++ }, onDataChange: (index) => { changed.push(index) } }
  source.registerDataChangeListener(listener); source.registerDataChangeListener(listener)
  const first = { kind: 'claude', requestId: 'r', source: 'mobile', text: '一', status: 'streaming', error: null }
  source.replace([first])
  const key = feedRenderKey(source.getData(0), 0)
  source.replace([{ ...first, text: '一二', status: 'done' }])
  assert.equal(notifications, 1); assert.deepEqual(changed, [0]); assert.equal(source.totalCount(), 1)
  assert.equal(source.getData(0).text, '一二')
  assert.notEqual(feedRenderKey(source.getData(0), 0), key)
  const input = { kind: 'input', source: 'mobile', requestId: 'r', text: '', status: 'accepted', attachments: [{ ...attachment, data: 'synthetic-base64-must-not-enter-key' }] }
  assert.equal(feedRenderKey(input, 0).includes(input.attachments[0].data), false)
  source.unregisterDataChangeListener(listener); source.replace([])
  assert.equal(notifications, 1); assert.equal(source.totalCount(), 0)
})
test('streaming feed updates only the last projected row and preserves activity groups', () => {
  const { FeedDataSource } = load('ui/feedDataSource')
  const source = new FeedDataSource(); const changes = []; let reloads = 0
  source.registerDataChangeListener({ onDataReloaded: () => { reloads++ }, onDataChange: index => changes.push(index) })
  const block = { kind: 'block', requestId: 'r', block: { id: 'tool', kind: 'thinking', thinking: '处理中' } }
  const first = { kind: 'claude', requestId: 'r', source: 'mobile', text: 'A', status: 'streaming', error: null }
  source.replace([block, first]); const activity = source.getData(0)
  source.replace([block, { ...first, text: 'AB' }])
  assert.equal(source.getData(0), activity)
  assert.equal(source.getData(1).text, 'AB')
  assert.deepEqual(changes, [1]); assert.equal(reloads, 1)
})
test('streaming delta leaves the prior session state and message unchanged', () => {
  const state = createInitialHarmonySessionState()
  state.connection = ConnectionStage.READY; state.sessionId = 'session-1'; state.seqBase = 0
  const input = { kind: 'input', requestId: 'r1', source: 'mobile', text: 'hello', status: 'accepted' }
  const reply = { kind: 'claude', requestId: 'r1', source: 'mobile', text: 'a', status: 'streaming', error: null }
  state.messages = [input, reply]
  const next = reducer.reduceHarmonySessionState(state, reducer.eventReceived(event('text_delta', 1, { text: 'b', turnStatus: 'running' })))
  assert.equal(state.messages[1].text, 'a'); assert.equal(next.messages[1].text, 'ab')
  assert.notEqual(next.messages, state.messages); assert.equal(input.processingStarted, undefined); assert.equal(next.messages[0].processingStarted, true)
})
test('accepted attachments enter the feed in the same immutable state update', () => {
  let state = createInitialHarmonySessionState()
  state.connection = ConnectionStage.READY; state.sessionId = 'session-1'; state.sessionStatus = 'ready'
  state = reducer.reduceHarmonySessionState(state, reducer.commandStarted('send', 'send_attachments', '图片', ''))
  const next = reducer.reduceHarmonySessionState(state, reducer.commandAccepted('send', 'request', [attachment]))
  assert.equal(state.messages.length, 0)
  assert.equal(next.messages.length, 1)
  assert.equal(next.messages[0].status, 'accepted')
  assert.deepEqual(next.messages[0].attachments, [attachment])
})
test('cache pruning matches the latest UTF-8 suffix without repeatedly serializing discarded messages', () => {
  const state = createInitialHarmonySessionState()
  state.messages = Array.from({ length: 200 }, (_, index) => ({ kind: 'claude', requestId: `r${index}`, source: 'mobile',
    text: '中🐳"\\\n'.repeat(7000), status: 'done', error: null }))
  const encoded = encodeCache('多字节会话', state, 100)
  const value = JSON.parse(encoded)
  assert.ok(Buffer.byteLength(encoded) <= CACHE_BYTES)
  assert.equal(value.timeline.at(-1).requestId, 'r199')
  assert.ok(value.timeline.length > 0 && value.timeline.length < 200)
  const missing = 200 - value.timeline.length - 1
  value.timeline.unshift(state.messages[missing])
  assert.ok(Buffer.byteLength(JSON.stringify(value)) > CACHE_BYTES, 'must keep the largest newest suffix that fits')
  assert.equal(state.messages.length, 200, 'must not mutate the live feed')
})
test('UTF-8 pairing accepts Chinese and emoji in full QR URL', () => {
  const value = { ...pairing, pcName: '张的电脑 🐳' }
  const raw = 'https://example.test/#pair=' + Buffer.from(JSON.stringify(value)).toString('base64url')
  assert.equal(decodePairingPayload(raw).payload.pcName, value.pcName)
  assert.equal(decodePairingPayload('#pair=_w').ok, false)
})
test('pairing rejects expiry and malformed JSON primitives', () => {
  assert.equal(decodePairingPayload(JSON.stringify({ ...pairing, expiresAt: '2020-01-01' })).error.code, 'expired')
  assert.equal(decodePairingPayload('[]').ok, false)
  assert.equal(decodePairingPayload('{"version":1,"wsUrl":7}').ok, false)
})
test('v4 tool results preserve bounded output and reject v3 output', () => {
  const wire = eventWire(event('content_block', 1, { block: { id: 'b', kind: 'tool_result', toolUseId: 't', isError: false, output: '构建完成', truncated: true } }))
  assert.equal(decodeServerMessage(JSON.stringify(wire)).payload.event.block.output, '构建完成')
  wire.version = 3; assert.throws(() => decodeServerMessage(JSON.stringify(wire)))
  wire.version = 4; wire.payload.event.block.output = '中'.repeat(5462)
  assert.throws(() => decodeServerMessage(JSON.stringify(wire)))
})
test('v2/v3/v4 snapshots and v3 display metadata are accepted', () => {
  for (const version of [2, 3, 4]) {
    const wire = snapshot(); wire.version = version
    if (version >= 3) wire.payload.snapshot.projectCwd = '/project'
    assert.equal(decodeServerMessage(JSON.stringify(wire)).version, version)
  }
})
test('v11 restores a completed input and reply once, including after reconnect', () => {
  const wire = snapshot()
  wire.version = 11
  Object.assign(wire.payload.snapshot.turn, {
    status: 'completed', requestId: 'recent', source: 'terminal', inputText: '最近提问', message: '最近回复',
  })
  assert.throws(() => decodeServerMessage(JSON.stringify({ ...wire, version: 10 })), /invalid current input/)
  const snap = decodeServerMessage(JSON.stringify(wire)).payload.snapshot
  const action = reducer.snapshotReceived(snap)
  let state = reducer.reduceHarmonySessionState(createInitialHarmonySessionState(), action)
  state = reducer.reduceHarmonySessionState(state, action)
  assert.deepEqual(state.messages.map(message => [message.kind, message.text]), [['input', '最近提问'], ['claude', '最近回复']])
  wire.payload.snapshot.turn.status = 'idle'
  assert.throws(() => decodeServerMessage(JSON.stringify(wire)), /invalid current input/)
})
test('client negotiates v15 through v14 and v13 and older hosts without command replay', () => {
  const client = new (load('protocol/client').ProtocolClient)(pairing)
  client.connect(); sockets.at(-1).emit('open', {})
  assert.equal(sockets.at(-1).frames[0].version, 16)
  sockets.at(-1).wire(envelope('error', { code: 'unsupported_version', message: 'version', expectedVersion: 14 }, 14))
  sockets.at(-1).emit('open', {}); assert.equal(sockets.at(-1).frames[0].version, 14)
  sockets.at(-1).wire(envelope('error', { code: 'unsupported_version', message: 'version', expectedVersion: 13 }, 13))
  sockets.at(-1).emit('open', {}); assert.equal(sockets.at(-1).frames[0].version, 13)
  sockets.at(-1).wire(envelope('error', { code: 'unsupported_version', message: 'version', expectedVersion: 12 }, 12))
  sockets.at(-1).emit('open', {}); assert.equal(sockets.at(-1).frames[0].version, 12)
  assert.equal(sockets.at(-1).url, pairing.wsUrl)
  sockets.at(-1).wire(envelope('error', { code: 'unsupported_version', message: 'version', expectedVersion: 11 }, 11))
  sockets.at(-1).emit('open', {}); assert.equal(sockets.at(-1).frames[0].version, 11)
  sockets.at(-1).wire(envelope('error', { code: 'unsupported_version', message: 'version', expectedVersion: 10 }, 10))
  sockets.at(-1).emit('open', {}); assert.equal(sockets.at(-1).frames[0].version, 10)
  sockets.at(-1).wire(envelope('error', { code: 'unsupported_version', message: 'version', expectedVersion: 3 }, 3))
  sockets.at(-1).emit('open', {}); assert.equal(sockets.at(-1).frames[0].version, 3)
  sockets.at(-1).wire(envelope('error', { code: 'unsupported_version', message: 'version', expectedVersion: 2 }, 2))
  sockets.at(-1).emit('open', {}); assert.equal(sockets.at(-1).frames[0].version, 2)
  client.close()
})
test('client rejects another Session event', () => {
  const { store, socket } = readyStore()
  const value = eventWire(event('turn_started', 1, { text: 'hello', turnStatus: 'running' }))
  value.sessionId = value.payload.event.sessionId = 'session-2'
  socket.wire(value); assert.equal(store.getState().connection, ConnectionStage.PROTOCOL_ERROR)
})
test('v8 displays terminal images and rejects images on older versions', () => {
  const image = { name: 'image-1', mediaType: 'image/gif', data: 'R0lGODlhAQABAAAAAA==' }
  const wire = eventWire(event('turn_started', 1, { source: 'terminal', text: '查看', turnStatus: 'running', images: [image], imagesOmitted: 1 }), 8)
  assert.deepEqual(decodeServerMessage(JSON.stringify(wire)).payload.event.images, [image])
  assert.throws(() => decodeServerMessage(JSON.stringify({ ...wire, version: 7 })))
  let state = createInitialHarmonySessionState()
  state.seqBase = 0
  state = reducer.reduceHarmonySessionState(state, reducer.eventReceived(wire.payload.event))
  assert.equal(state.messages[0].attachments[0].data, image.data)
  assert.match(state.messages[0].text, /1 张图片未能同步/)
})
test('v8 queue updates stay decodable while image support is enabled', () => {
  const queue = [{ requestId: 'queued', source: 'terminal', preview: 'next' }]
  const wire = eventWire(event('queue_changed', 1, { requestId: '', source: '', queue }), 8)
  const decoded = decodeServerMessage(JSON.stringify(wire)).payload.event
  const state = reducer.reduceHarmonySessionState(createInitialHarmonySessionState(), reducer.eventReceived(decoded))
  assert.equal(state.queuedRequests[0].requestId, 'queued')
  assert.throws(() => decodeServerMessage(JSON.stringify({ ...wire, version: 7 })))
})
test('attachment limits reject oversized, combined, invalid and traversal names', () => {
  assert.equal(validateAttachments([attachment]), '')
  assert.notEqual(validateAttachments([{ ...attachment, name: '../file' }]), '')
  assert.notEqual(validateAttachments(Array(5).fill(attachment)), '')
  const data = Buffer.alloc(4 * 1024 * 1024).toString('base64')
  assert.equal(validateAttachments([{ ...attachment, data }]), '')
  assert.notEqual(validateAttachments(Array(3).fill({ ...attachment, data })), '')
  assert.notEqual(validateAttachments([{ ...attachment, data: '!' }]), '')
})
test('attachment acceptance carries preview and transformed PC echo stays connected', () => {
  const { store, socket } = readyStore(); let accepted
  store.setSendListener(value => { accepted = value })
  assert.equal(store.sendAttachments('看图', [attachment]), true)
  const frame = socket.frames.at(-1)
  assert.equal(frame.payload.kind, 'send_attachments')
  socket.wire({ ...envelope('command_result', { accepted: true, code: '', message: '' }), commandId: frame.commandId, requestId: 'r1' })
  assert.equal(accepted, true)
  socket.wire(eventWire(event('turn_started', store.getState().seqBase + 1, { text: '看图\n[PC 临时附件路径]', turnStatus: 'running' })))
  assert.equal(store.getState().connection, ConnectionStage.READY)
  assert.equal(store.getState().messages[0].attachments[0].name, 'demo.png')
})
test('event before attachment result does not duplicate input', () => {
  const { store, socket } = readyStore()
  store.sendAttachments('', [attachment]); const frame = socket.frames.at(-1)
  socket.wire(eventWire(event('turn_started', store.getState().seqBase + 1, { text: '[PC path]', turnStatus: 'running' })))
  socket.wire({ ...envelope('command_result', { accepted: true, code: '', message: '' }), commandId: frame.commandId, requestId: 'r1' })
  assert.equal(store.getState().messages.filter(message => message.kind === 'input').length, 1)
  assert.equal(store.getState().messages[0].attachments.length, 1)
})
test('rejection and disconnect report failure without resending attachment', () => {
  const { store, socket } = readyStore(); const results = []
  store.setSendListener(value => results.push(value))
  store.sendAttachments('x', [attachment]); const frame = socket.frames.at(-1)
  socket.wire({ ...envelope('command_result', { accepted: false, code: 'unsupported_command', message: 'old server' }), commandId: frame.commandId })
  assert.deepEqual(results, [false])
  store.sendAttachments('x', [attachment]); socket.emit('close', { code: 1006, reason: '' })
  assert.deepEqual(results, [false, false])
  store.reconnect(); assert.equal(sockets.at(-1).frames.length, 0)
})
test('cache strips credentials, bytes and execution state; restores static content', () => {
  const state = createInitialHarmonySessionState()
  state.pairing = pairing; state.sessionId = pairing.sessionId; state.sessionStatus = 'ready'
  state.pendingCommand = { commandId: 'c', kind: 'send_text', text: 'execute me', targetId: '' }
  state.messages = [ { kind: 'input', source: 'mobile', requestId: 'r', text: 'hello', status: 'accepted', attachments: [attachment] },
    { kind: 'claude', source: 'mobile', requestId: 'r', text: '回复', status: 'streaming', error: null } ]
  const encoded = encodeCache(pairing.sessionId, state, 100)
  assert.equal(encoded.includes(pairing.pairToken), false); assert.equal(encoded.includes(attachment.data), false)
  assert.equal(encoded.includes('pendingCommand'), false)
  const restored = decodeCache(encoded, pairing.sessionId, 101)
  assert.equal(restored.messages[1].status, 'done'); assert.equal(restored.canSend, false)
  assert.equal(restored.pendingCommand, null); assert.equal(restored.pairing, null)
})
test('cache rejects wrong Session, corrupt, future, expired and invalid nested messages', () => {
  const state = createInitialHarmonySessionState(); const encoded = encodeCache('s', state, 100)
  assert.equal(decodeCache(encoded, 'other', 101), null)
  assert.equal(decodeCache('broken', 's', 101), null)
  assert.equal(decodeCache(encoded, 's', 99), null)
  assert.equal(decodeCache(encoded, 's', 101 + CACHE_AGE), null)
  const value = JSON.parse(encoded); value.timeline = [{ kind: 'input', requestId: 'r', text: 1 }]
  assert.equal(decodeCache(JSON.stringify(value), 's', 101).messages.length, 0)
})
test('cache keeps latest 200 and respects UTF-8 byte budget', () => {
  const state = createInitialHarmonySessionState()
  state.messages = Array.from({ length: 220 }, (_, index) => ({ kind: 'claude', requestId: `r${index}`, source: 'mobile', text: '中'.repeat(5000), status: 'done', error: null }))
  const encoded = encodeCache('s', state, 100)
  assert.ok(Buffer.byteLength(encoded) <= CACHE_BYTES)
  const value = decodeCache(encoded, 's', 101)
  assert.ok(value.messages.length <= 200); assert.equal(value.messages.at(-1).requestId, 'r219')
})
test('offline restore corrects the matching question, reply and steps in an older cache', () => {
  const state = createInitialHarmonySessionState()
  const question = { kind: 'input', requestId: 'r', source: 'terminal', status: 'accepted', text: 'question' }
  const unrelated = { ...question, requestId: 'old', text: 'earlier question' }
  const reply = { kind: 'claude', requestId: 'r', source: 'terminal', status: 'done', text: 'reply', error: null }
  const step = { kind: 'block', requestId: 'r', block: { id: 'step', kind: 'thinking', thinking: 'planning' } }
  const cache = { version: 1, sessionId: 's', savedAt: 100, messages: [reply, step, unrelated, question] }
  const restored = decodeCache(JSON.stringify(cache), 's', 101)
  assert.equal(restored.connection, 'DISCONNECTED')
  assert.deepEqual(restored.messages.map(item => item.kind === 'block' ? item.block.id : item.text),
    ['earlier question', 'question', 'reply', 'step'])
  state.messages = cache.messages
  assert.deepEqual(decodeCache(encodeCache('s', state, 101), 's', 102).messages, restored.messages)
})

test('step data uses a separate budget, with MCP identity, original anchors and message times', () => {
  const state = createInitialHarmonySessionState()
  const inputAt = '2026-11-26T06:01:00.123Z', replyAt = '2026-11-26T06:02:00Z'
  const reply = { kind: 'claude', requestId: 'r', source: 'terminal', status: 'done', text: 'before', messageAt: replyAt, error: null }
  state.messages = [
    { kind: 'input', requestId: 'r', source: 'terminal', status: 'accepted', text: 'question', messageAt: inputAt }, reply,
    { kind: 'block', requestId: 'r', block: { id: 'thinking', kind: 'thinking', thinking: 'THINKING'.repeat(100000) } },
    { ...reply, text: 'between' },
    { kind: 'block', requestId: 'r', block: { id: 'agent', kind: 'tool_use', toolUseId: 'agent', toolClass: 'builtin', toolName: 'Agent', mcpServer: '' } },
    ...Array.from({ length: 220 }, (_, index) => ({ kind: 'block', requestId: 'r', block: { id: 's' + index,
      kind: 'tool_use', toolUseId: 'c' + index, toolClass: 'mcp', mcpServer: 'local', toolName: 'search',
      parentToolUseId: 'agent', preview: 'PRIVATE_ARGUMENTS', detailAvailable: true } })),
    { ...reply, text: 'after' },
    { kind: 'block', requestId: 'r', block: { id: 'result', kind: 'tool_result', toolUseId: 'agent', isError: false, output: 'PRIVATE_RESULT' } },
  ]
  state.subagentTasks = [{ requestId: 'r', toolUseId: 'agent', status: 'completed', summary: 'PRIVATE_SUBAGENT' }]
  const encoded = encodeCache('s', state, 100)
  assert.doesNotMatch(encoded, /THINKING|PRIVATE_ARGUMENTS|PRIVATE_RESULT|PRIVATE_SUBAGENT/)
  const cache = JSON.parse(encoded)
  assert.deepEqual(cache.timeline.map(item => item.kind), ['input', 'claude', 'steps', 'claude', 'steps', 'claude'])
  assert.equal(cache.steps[0].items.length, 200)
  const restored = decodeCache(encoded, 's', 101)
  assert.equal(restored.messages[0].messageAt, inputAt)
  assert.equal(restored.messages[1].messageAt, replyAt)
  assert.equal(restored.messages[2].block.thinking, '')
  assert.equal(restored.messages[4].block.toolUseId, 'agent')
  assert.equal(restored.messages[4].cachedAgentStatus, 'completed')
  assert.equal(restored.messages[5].block.mcpServer, 'local')
  assert.equal(restored.messages[5].block.parentToolUseId, 'agent')
  assert.equal(restored.messages.at(-1).text, 'after')
})

test('v15 message times survive disk and a later truncated v14 snapshot keeps observed step positions', () => {
  const inputAt = '2026-11-26T06:01:02.123456789Z'
  const firstAt = '2026-11-26T06:02:00Z'
  const finalAt = '2026-11-26T06:03:00Z'
  const { store, socket } = readyStore(15)
  socket.wire(eventWire(event('turn_started', 1, { text: 'question', turnStatus: 'running', messageAt: inputAt }), 15))
  socket.wire(eventWire(event('text_delta', 2, { text: 'first', messageAt: firstAt }), 15))
  socket.wire(eventWire(event('content_block', 3, { block: { kind: 'thinking', id: 'step', thinking: 'body' } }), 15))
  socket.wire(eventWire(event('text_delta', 4, { text: 'final', messageAt: finalAt }), 15))
  const persisted = decodeCache(encodeCache(pairing.sessionId, store.getState(), 100), pairing.sessionId, 101)
  assert.deepEqual(persisted.messages.filter(item => item.kind === 'claude').map(item => item.messageAt), [firstAt, finalAt])
  const value = snapshot().payload.snapshot
  value.queuedRequests = []
  value.turn = { ...value.turn, status: 'running', source: 'mobile', requestId: 'r1', inputText: 'question', message: 'firstfinal',
    display: { truncated: true, items: [{ text: 'first' }, { text: 'final' }] } }
  const recovered = reducer.reduceHarmonySessionState(persisted, reducer.snapshotReceived(value))
  assert.deepEqual(recovered.messages.map(item => item.kind === 'block' ? item.block.id : item.text),
    ['question', '[较早的执行过程未同步]', 'first', 'step', 'final'])
  assert.equal(recovered.messages[0].messageAt, inputAt)
  assert.equal(recovered.messages.at(-1).messageAt, finalAt)
})

test('a legacy snapshot fills an unanswered turn before the next cached turn', () => {
  const state = createInitialHarmonySessionState()
  state.messages = [
    { kind: 'input', requestId: 'old', source: 'terminal', status: 'accepted', text: 'original question' },
    { kind: 'input', requestId: 'next', source: 'terminal', status: 'accepted', text: 'next question' },
    { kind: 'claude', requestId: 'next', source: 'terminal', status: 'done', text: 'next reply', error: null },
  ]
  const value = snapshot().payload.snapshot
  value.turn = { ...value.turn, requestId: 'old', source: 'terminal', status: 'completed', message: 'original reply' }
  value.queuedRequests = []
  const cached = decodeCache(encodeCache(value.sessionId, state, 100), value.sessionId, 101)
  const recovered = reducer.reduceHarmonySessionState(cached, reducer.snapshotReceived(value))
  assert.deepEqual(recovered.messages.map(item => item.text), ['original question', 'original reply', 'next question', 'next reply'])
})
test('reconnect preserves cached prior turns and snapshot replaces current request', () => {
  let state = createInitialHarmonySessionState(); state.sessionId = pairing.sessionId
  state.messages = [{ kind: 'claude', requestId: 'old', source: 'mobile', text: '旧轮', status: 'done', error: null },
    { kind: 'claude', requestId: 'r1', source: 'mobile', text: '旧快照', status: 'done', error: null }]
  state = reducer.reduceHarmonySessionState(state, reducer.startConnect(pairing))
  assert.equal(state.messages.length, 2)
  const value = decodeServerMessage(JSON.stringify(snapshot())).payload.snapshot
  value.turn = { status: 'running', requestId: 'r1', source: 'mobile', message: '新快照', error: null, pendingAction: null }
  state = reducer.reduceHarmonySessionState(state, reducer.snapshotReceived(value))
  assert.equal(state.messages.length, 2); assert.equal(state.messages[1].text, '新快照')
})
test('notifications are private, deduplicated and foreground Session suppressed', () => {
  const gate = new NotificationGate(); gate.seed('session-1', 5)
  assert.equal(gate.accept(event('turn_completed', 5), true, false, ''), '')
  assert.equal(gate.accept(event('turn_completed', 6), true, true, 'session-1'), '')
  assert.equal(gate.accept(event('turn_completed', 6), true, false, ''), '')
  assert.equal(gate.accept(event('turn_completed', 7, { text: 'private message' }), true, false, ''), '本轮已完成')
  assert.equal(gate.accept(event('turn_failed', 8), false, false, ''), '')
})
test('Markdown preserves code, tables, headings and safe links without executing HTML', () => {
  const { markdownBlocks, inlineMarkdown } = load('session/markdown')
  const blocks = markdownBlocks('# Title\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n```ts\nconst x = 1\n```\n- item')
  assert.deepEqual(blocks.map(item => item.kind), ['heading', 'table', 'code', 'text'])
  assert.equal(blocks[1].rows[1][1], '2'); assert.equal(blocks[2].text, 'const x = 1')
  assert.equal(inlineMarkdown('[unsafe](javascript:alert(1))').some(item => item.style === 'link'), false)
  assert.equal(inlineMarkdown('[docs](https://example.test)').at(-1).url, 'https://example.test')
  assert.equal(inlineMarkdown('<script>bad</script>')[0].text, '<script>bad</script>')
})
test('pairing rejects nonstring ids and repairs legacy UTF-8 machine names', () => {
  assert.equal(decodePairingPayload(JSON.stringify({ ...pairing, sessionId: 12 })).ok, false)
  const pcName = Buffer.from('我的电脑').toString('latin1')
  assert.equal(decodePairingPayload(JSON.stringify({ ...pairing, pcName })).payload.pcName, '我的电脑')
})
test('manual disconnect releases pending send without automatic replay', () => {
  const { store } = readyStore(); let result = null
  store.setSendListener(accepted => { result = accepted })
  store.sendText('pending'); store.disconnect()
  assert.equal(result, false); assert.equal(store.getState().pendingCommand, null)
})
test('late send failure from an old socket cannot close a reconnected Session', async () => {
  const { store, socket } = readyStore(); let reject
  socket.send = () => new Promise((_resolve, fail) => { reject = fail })
  store.sendText('old send'); store.reconnect()
  const current = sockets.at(-1); current.emit('open', {})
  current.wire(envelope('hello_ack')); current.wire(envelope('subscribed')); current.wire(snapshot())
  reject(new Error('old socket')); await new Promise(resolve => setImmediate(resolve))
  assert.equal(store.getState().connection, ConnectionStage.READY)
})
test('cached blocks and answers remain display-only and validate against wire schema', () => {
  const state = createInitialHarmonySessionState()
  state.messages = [{ kind: 'block', requestId: 'r', block: { id: 'b', kind: 'tool_result', toolUseId: 't', isError: false, output: 'safe output', truncated: true } },
    { kind: 'answer', requestId: 'r', answers: [{ questionId: 'q', header: '', question: 'pick', values: ['yes'] }] }]
  const restored = decodeCache(encodeCache('s', state, 100), 's', 101)
  assert.equal(restored.messages.length, 2)
  assert.equal(restored.messages[0].block.output, undefined)
  assert.equal(restored.pendingAction, null)
})

test('a second command cannot replace an unconfirmed attachment send', () => {
  const { store, socket } = readyStore(); const results = []
  store.setSendListener(value => results.push(value))
  store.sendAttachments('image', [attachment]); const frame = socket.frames.at(-1)
  assert.equal(store.cancelTurn('r1'), false)
  assert.equal(store.getState().pendingCommand.commandId, frame.commandId)
  socket.wire({ ...envelope('command_result', { accepted: true, code: '', message: '' }), commandId: frame.commandId, requestId: 'r1' })
  assert.deepEqual(results, [true]); assert.equal(store.getState().messages[0].attachments.length, 1)
})
test('sequence failure unlocks the pending draft without replay', () => {
  const { store, socket } = readyStore(); const results = []
  store.setSendListener(value => results.push(value)); store.sendText('keep draft')
  socket.wire(eventWire(event('turn_started', store.getState().seqBase + 2, { text: 'keep draft', turnStatus: 'running' })))
  assert.equal(store.getState().connection, ConnectionStage.PROTOCOL_ERROR)
  assert.equal(store.getState().pendingCommand, null); assert.deepEqual(results, [false])
  store.reconnect(); assert.equal(sockets.at(-1).frames.length, 0)
})
test('explicit disconnect releases management busy state and does not replay it', () => {
  const { store } = readyStore(); const results = []
  store.setManagementListener(value => results.push(value))
  assert.equal(store.createSession(), true); store.disconnect()
  assert.equal(results.length, 1); assert.equal(results[0].code, 'result_unknown')
  store.reconnect(); const socket = sockets.at(-1); socket.emit('open', {})
  socket.wire(envelope('hello_ack')); socket.wire(envelope('subscribed')); socket.wire(snapshot())
  assert.equal(socket.frames.some(frame => frame.type === 'create_session'), false)
  assert.equal(store.createSession(), true)
})
test('permission mode snapshots and changes use existing contracts across all versions', () => {
  for (const version of [2, 3, 4]) {
    const wire = snapshot(); wire.version = version; wire.payload.snapshot.permissionMode = 'plan'
    assert.equal(decodeServerMessage(JSON.stringify(wire)).payload.snapshot.permissionMode, 'plan')
    wire.payload.snapshot.permissionMode = 'invalid'
    assert.throws(() => decodeServerMessage(JSON.stringify(wire)))
  }
  const { store, socket } = readyStore()
  assert.equal(store.getState().permissionMode, 'default')
  assert.equal(store.setPermissionMode('acceptEdits'), true)
  const frame = socket.frames.at(-1)
  assert.equal(frame.payload.kind, 'set_permission_mode'); assert.equal(frame.payload.permissionMode, 'acceptEdits')
  assert.equal(store.getState().permissionMode, 'default')
  socket.wire(eventWire(event('permission_mode_changed', store.getState().seqBase + 1, { requestId: '', permissionMode: 'acceptEdits', turnStatus: 'idle' })))
  socket.wire({ ...envelope('command_result', { accepted: true, code: '', message: '' }), commandId: frame.commandId, requestId: pairing.sessionId })
  assert.equal(store.getState().connection, ConnectionStage.READY); assert.equal(store.getState().permissionMode, 'acceptEdits')
  assert.equal(store.getState().pendingCommand, null)
  assert.equal(decodeCache(encodeCache(pairing.sessionId, store.getState(), 100), pairing.sessionId, 101).permissionMode, 'default')
})
test('permission mode rejection preserves current mode and active approval', () => {
  const { store, socket } = readyStore()
  const action = { actionId: 'a', requestId: 'r1', kind: 'tool_approval', toolName: 'Bash', preview: '', allowSessionAvailable: true }
  socket.wire(eventWire(event('action_required', store.getState().seqBase + 1, { pendingAction: action, turnStatus: 'waiting' })))
  assert.equal(store.setPermissionMode('plan'), true); const frame = socket.frames.at(-1)
  socket.wire({ ...envelope('command_result', { accepted: false, code: 'rejected', message: '' }), commandId: frame.commandId })
  assert.equal(store.getState().permissionMode, 'default'); assert.equal(store.getState().pendingAction.actionId, 'a')
  assert.throws(() => decodeServerMessage(JSON.stringify(eventWire(event('permission_mode_changed', 1)))))
})

test('ordinary permission resolution without answers keeps the connection ready', () => {
  const { store, socket } = readyStore()
  const action = { actionId: 'a', requestId: 'r1', kind: 'tool_approval', toolName: 'Bash', preview: '', allowSessionAvailable: true }
  socket.wire(eventWire(event('action_required', store.getState().seqBase + 1, { pendingAction: action, turnStatus: 'waiting' })))
  socket.wire(eventWire(event('action_resolved', store.getState().seqBase + 1, { turnStatus: 'running' })))
  assert.equal(store.getState().connection, ConnectionStage.READY)
  assert.equal(store.getState().pendingAction, null)
})

test('cleared display cache is not recreated by connection-only changes', () => {
  const gate = new (load('session/cache').CacheWriteGate)()
  const { store } = readyStore()
  const initial = encodeCache(pairing.sessionId, store.getState(), 100)
  assert.equal(gate.changed(pairing.sessionId, initial), true)
  // Clearing records the current projection, as AppShell does before removing files.
  gate.changed(pairing.sessionId, initial)
  store.disconnect()
  assert.equal(gate.changed(pairing.sessionId, encodeCache(pairing.sessionId, store.getState(), 101)), false)
  const changed = { ...store.getState(), sessionTitle: 'New visible content' }
  assert.equal(gate.changed(pairing.sessionId, encodeCache(pairing.sessionId, changed, 102)), true)
})
test('reconnect snapshot preserves cancelled turn status', () => {
  const value = decodeServerMessage(JSON.stringify(snapshot())).payload.snapshot
  value.turn = { status: 'cancelled', requestId: 'r1', source: 'mobile', message: 'partial', error: null, pendingAction: null }
  const state = reducer.reduceHarmonySessionState(createInitialHarmonySessionState(), reducer.snapshotReceived(value))
  assert.equal(state.messages[0].status, 'cancelled')
})

const { debugLog } = load('debug/log')
function decodeObject(value) { return decodeServerMessage(JSON.stringify(value)) }
test('v5/v6 progress, diagnostic and pong decode with strict metadata', () => {
  const progress = { phase: 'thinking', startedAt: 1000, updatedAt: 2000, outputTokens: 5, tokensKnown: true, tokensEstimated: false }
  for (const version of [5, 6]) {
    assert.deepEqual(decodeObject(eventWire(event('turn_progress', 1, { progress }), version)).payload.event.progress, progress)
    assert.equal(decodeObject(eventWire(event('session_diagnostic', 2, { diagnostic: { code: 'api_retry', httpStatus: 429 } }), version)).payload.event.diagnostic.code, 'api_retry')
  }
  assert.throws(() => decodeObject(eventWire(event('turn_progress', 1, { progress }), 4)))
  assert.throws(() => decodeObject(eventWire(event('turn_progress', 1, { progress: { ...progress, updatedAt: 0 } }), 6)))
  assert.throws(() => decodeObject(eventWire(event('session_diagnostic', 1, { diagnostic: { code: 'api_retry', attempt: 1000001 } }), 6)))
  assert.equal(decodeObject(envelope('pong', {}, 6)).type, 'pong')
  assert.throws(() => decodeObject(envelope('pong', {}, 5)))
  assert.throws(() => decodeObject({ toString() { return '' } }))
})
function readyV6() {
  const store = load('session/store').createSessionStore(); stores.push(store)
  store.connectWithPairing(pairing)
  const socket = sockets.at(-1); socket.emit('open', {})
  socket.wire(envelope('hello_ack', {}, 6)); socket.wire(envelope('subscribed', {}, 6))
  const snap = snapshot(); snap.version = 6; socket.wire(snap)
  return { store, socket }
}
test('heartbeat timeout marks disconnected without sending a user command', async t => {
  debugLog.clear()
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 100000 })
  const { store, socket } = readyV6()
  t.mock.timers.tick(10000)
  assert.equal(socket.frames.at(-1).type, 'ping')
  await Promise.resolve()
  t.mock.timers.tick(2500)
  assert.match(debugLog.text(), /ping_send_result .*发送回调=成功/)
  assert.match(debugLog.text(), /heartbeat_timeout .*等待上限=2500ms/)
  assert.match(debugLog.text(), /socket_error .*错误=heartbeat_timeout/)
  assert.doesNotMatch(debugLog.text(), /value=0/)
  assert.equal(store.getState().connection, ConnectionStage.DISCONNECTED)
  assert.equal(store.getState().lastError.code, 'heartbeat_timeout')
  assert.equal(socket.frames.some(frame => frame.type === 'command'), false)
  store.disconnect()
})
test('pong keeps ready, wrong session pong disconnects and close cancels probes', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 100000 })
  const { store, socket } = readyV6()
  t.mock.timers.tick(10000); socket.wire(envelope('pong', {}, 6))
  assert.equal(store.getState().connection, ConnectionStage.READY)
  t.mock.timers.tick(10000); socket.wire({ ...envelope('pong', {}, 6), sessionId: 'other' })
  assert.equal(store.getState().connection, ConnectionStage.PROTOCOL_ERROR)
  const count = socket.frames.length; t.mock.timers.tick(30000); assert.equal(socket.frames.length, count)
  store.disconnect()
})
test('manual refresh joins an in-flight heartbeat and completes on pong', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 100000 })
  const { store, socket } = readyV6()
  t.mock.timers.tick(10000)
  let results = 0
  store.checkConnection(() => { results += 1 })
  assert.equal(socket.frames.filter(frame => frame.type === 'ping').length, 1)
  assert.equal(results, 0)
  socket.wire(envelope('pong', {}, 6))
  assert.equal(results, 1)
  t.mock.timers.tick(10000)
  socket.wire(envelope('pong', {}, 6))
  assert.equal(results, 1)
  const legacy = readyStore()
  legacy.store.checkConnection(() => { results += 1 })
  assert.equal(results, 2)
  assert.equal(legacy.socket.frames.some(frame => frame.type === 'ping'), false)
})
test('connection phase deadline fails before pairing is accepted', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 100000 })
  const store = load('session/store').createSessionStore(); stores.push(store)
  store.connectWithPairing(pairing); t.mock.timers.tick(10000)
  assert.equal(store.getState().connection, ConnectionStage.DISCONNECTED)
  assert.equal(store.getState().lastError.code, 'connect_timeout')
  store.disconnect()
})
test('progress updates and clears with turn lifecycle without extra feed messages', () => {
  const { store, socket } = readyV6()
  socket.wire(eventWire(event('turn_started', 1, { text: 'demo', turnStatus: 'running' }), 6))
  socket.wire(eventWire(event('turn_progress', 2, { progress: { phase: 'working', startedAt: 1000, updatedAt: 1000, outputTokens: 0, tokensKnown: false, tokensEstimated: false } }), 6))
  assert.equal(store.getState().progress.phase, 'working')
  const count = store.getState().messages.length
  socket.wire(eventWire(event('session_diagnostic', 3, { diagnostic: { code: 'receive_failed' } }), 6))
  assert.equal(store.getState().messages.length, count)
  assert.ok(debugLog.text().includes('receive_failed'))
  socket.wire(eventWire(event('turn_completed', 4, { turnStatus: 'completed' }), 6))
  assert.equal(store.getState().progress, undefined)
})
test('logs remain bounded when hidden and target strips secret paths and userinfo', () => {
  debugLog.setEnabled(true); debugLog.clear()
  for (let i = 0; i < 210; i++) debugLog.record('ping', i)
  assert.equal(debugLog.list().length, 200)
  assert.equal(debugLog.list()[0].detail, '等待上限=209ms')
  assert.equal(debugLog.target('wss://example.test:443/private?token=secret'), 'wss://example.test:443')
  assert.equal(debugLog.target('wss://user:secret@example.test/ws'), '目标地址不可显示')
  debugLog.setEnabled(false); debugLog.record('ready'); assert.equal(debugLog.list()[0].code, 'ready'); assert.equal(debugLog.list().length, 200)
  debugLog.setEnabled(true)
})
test('offline demo streams, cancels and resets without pairing or persistence', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 100000 })
  const before = sockets.length
  const demo = new (load('session/demo').DemoController)(() => {})
  assert.equal(demo.state.pairing, null)
  demo.send('hello'); const id = demo.state.messages[0].requestId
  t.mock.timers.tick(500); assert.ok(demo.state.messages[1].text.length > 0)
  assert.equal(demo.cancel(id), true); t.mock.timers.tick(5000)
  assert.equal(demo.state.messages[1].status, 'cancelled')
  demo.send('next'); demo.reset(); t.mock.timers.tick(5000)
  assert.equal(demo.state.messages.length, 0); assert.equal(sockets.length, before)
  demo.dispose()
})
test('offline approvals allow/deny, question and dispose ignore late callbacks', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 100000 })
  const demo = new (load('session/demo').DemoController)(() => {})
  for (const decision of ['allow_once', 'deny']) {
    demo.reset(); demo.send('演示审批'); t.mock.timers.tick(500)
    assert.equal(demo.state.pendingAction.kind, 'tool_approval')
    assert.equal(demo.resolve({ mode: 'decision', actionId: 'wrong', decision }), false)
    demo.resolve({ mode: 'decision', actionId: demo.state.pendingAction.actionId, decision })
    for (let i = 0; i < 40; i++) t.mock.timers.tick(80)
    assert.equal(demo.state.canSend, true)
    assert.ok(demo.state.messages[1].text.includes(decision === 'deny' ? '拒绝' : '允许'))
  }
  demo.reset(); demo.send('演示问答'); t.mock.timers.tick(500)
  demo.resolve({ mode: 'answers', actionId: demo.state.pendingAction.actionId, answers: [{ questionId: 'demo-question', values: ['中文'] }] })
  const text = demo.state.messages[1].text; demo.dispose(); t.mock.timers.tick(5000)
  assert.equal(demo.state.messages[1].text, text)
})
test('v7 negotiates v6/v5/v4 and retains progress only on capable versions', () => {
  for (const version of [6, 5, 4]) {
    const store = load('session/store').createSessionStore(); stores.push(store)
    store.connectWithPairing(pairing); sockets.at(-1).emit('open', {})
    sockets.at(-1).wire(envelope('error', { code: 'unsupported_version', message: 'version', expectedVersion: version }, version))
    const socket = sockets.at(-1); socket.emit('open', {})
    assert.equal(socket.frames[0].version, version)
    socket.wire(envelope('hello_ack', {}, version)); socket.wire(envelope('subscribed', {}, version))
    const snap = snapshot(); snap.version = version; socket.wire(snap)
    assert.equal(store.getState().connection, ConnectionStage.READY)
    store.disconnect()
  }
})
test('network loss marks operation unknown, releases management and ignores old events', () => {
  const { store, socket } = readyV6()
  let result
  store.setManagementListener(value => { result = value })
  assert.equal(store.createSession(), true)
  store.networkLost()
  assert.equal(store.getState().connection, ConnectionStage.DISCONNECTED)
  assert.equal(result.code, 'result_unknown')
  socket.wire(eventWire(event('turn_started', 1, { text: 'late', turnStatus: 'running' }), 6))
  assert.equal(store.getState().messages.length, 0)
})
test('authentication, subscription and snapshot deadlines are distinct and cleaned on close', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 100000 })
  for (const phase of ['auth_timeout', 'subscribe_timeout', 'snapshot_timeout']) {
    const store = load('session/store').createSessionStore(); stores.push(store)
    store.connectWithPairing(pairing); const socket = sockets.at(-1); socket.emit('open', {})
    if (phase !== 'auth_timeout') socket.wire(envelope('hello_ack', {}, 6))
    if (phase === 'snapshot_timeout') socket.wire(envelope('subscribed', {}, 6))
    t.mock.timers.tick(phase === 'snapshot_timeout' ? 10000 : 8000)
    assert.equal(store.getState().lastError.code, phase)
    store.disconnect()
  }
})

test('Markdown parses real multiline headings, rules, quotes, lists and task nesting', () => {
  const { markdownBlocks } = load('session/markdown')
  const blocks = markdownBlocks('# C#\n\nSubtitle\n---\n\n> **quote**\n>\n> - nested\n\n3. first\n   continuation\n   - [x] child\n4. second\n\n- [ ] todo\n\n***')
  assert.equal(blocks[0].text, 'C#')
  assert.equal(blocks[1].kind, 'heading'); assert.equal(blocks[1].level, 2)
  assert.equal(blocks[2].quote, 1); assert.equal(blocks[2].text, '**quote**')
  assert.equal(blocks[3].marker, '•'); assert.equal(blocks[3].quote, 1)
  assert.equal(blocks[4].marker, '3.'); assert.equal(blocks[4].text, 'first\ncontinuation')
  assert.equal(blocks[5].indent, 2); assert.equal(blocks[5].marker, '☑'); assert.equal(blocks[5].text, 'child')
  assert.equal(blocks[6].marker, '4.'); assert.equal(blocks[7].marker, '☐')
  assert.equal(blocks[8].kind, 'rule')
})
test('Markdown combines emphasis and preserves underscores in identifiers and escaped punctuation', () => {
  const { inlineMarkdown } = load('session/markdown')
  for (const input of ['***both***', '**bold *both***', '*italic **both***', '~~deleted **bold**~~']) {
    const parts = inlineMarkdown(input)
    assert.ok(parts.some(part => part.bold), input)
    if (input.includes('both')) assert.ok(parts.some(part => part.bold && part.italic), input)
    else assert.ok(parts.some(part => part.bold && part.strike), input)
    assert.ok(!parts.map(part => part.text).join('').includes('*'), input)
  }
  assert.equal(inlineMarkdown('some_file_name \\*literal\\*').map(part => part.text).join(''), 'some_file_name *literal*')
})
test('Markdown inline code supports variable fences and protects literal syntax and entities', () => {
  const { inlineMarkdown } = load('session/markdown')
  const parts = inlineMarkdown('`` `x` **literal** &amp; `` and &amp; &#x1F433;')
  assert.equal(parts[0].text, '`x` **literal** &amp;'); assert.equal(parts[0].code, true)
  assert.equal(parts[1].text, ' and & 🐳')
})
test('Markdown fences preserve source through streaming, mixed markers, indentation and CRLF', () => {
  const { markdownBlocks } = load('session/markdown')
  const blocks = markdownBlocks('~~~~ts\r\nconst x = `literal`\r\n~~~\r\n~~~~\r\n\r\n```js\r\nincomplete')
  assert.equal(blocks[0].kind, 'code'); assert.equal(blocks[0].language, 'ts')
  assert.equal(blocks[0].text, 'const x = `literal`\n~~~')
  assert.equal(blocks[1].text, 'incomplete'); assert.equal(blocks[1].kind, 'code')
  assert.equal(markdownBlocks('    one\n    two')[0].text, 'one\ntwo')
  assert.equal(markdownBlocks('```\n\n```')[0].text, '')
})
test('Markdown tables align columns, preserve escaped/code pipes and normalize missing cells', () => {
  const { markdownBlocks } = load('session/markdown')
  const blocks = markdownBlocks('| Left | Center | Right |\n| :--- | :---: | ---: |\n| a\\|b | `c|d` | 3 |\n| short |\n\nafter')
  assert.equal(blocks[0].kind, 'table')
  assert.deepEqual(blocks[0].alignments, ['left', 'center', 'right'])
  assert.deepEqual(blocks[0].rows[1], ['a|b', '`c|d`', '3'])
  assert.deepEqual(blocks[0].rows[2], ['short', '', ''])
  assert.equal(blocks[1].text, 'after')
})
test('Markdown links handle nested parentheses, titles, emphasis and safe autolinks', () => {
  const { inlineMarkdown } = load('session/markdown')
  const parts = inlineMarkdown('[**docs**](https://example.test/a_(b) "title") https://example.test. <a@example.test>')
  assert.equal(parts[0].text, 'docs'); assert.equal(parts[0].bold, true)
  assert.equal(parts[0].url, 'https://example.test/a_(b)')
  assert.ok(parts.some(part => part.url === 'https://example.test'))
  assert.ok(parts.some(part => part.url === 'mailto:a@example.test'))
})
test('Markdown never opens unsafe URLs or turns remote images/HTML into resources', () => {
  const { inlineMarkdown, safeMarkdownUrl } = load('session/markdown')
  for (const target of ['javascript:alert(1)', 'data:text/html,hello', 'file:///private/test', '//example.test', 'java&#x73;cript:alert(1)', 'https://example.test/\u0000']) {
    assert.equal(inlineMarkdown(`[label](${target})`).some(part => part.url.length > 0), false, target)
  }
  assert.equal(safeMarkdownUrl('HTTPS://example.test'), 'HTTPS://example.test')
  assert.equal(safeMarkdownUrl('https://'), '')
  assert.equal(inlineMarkdown('before ![private](https://example.test/image.png) after').map(part => part.text).join(''), 'before  after')
  assert.equal(inlineMarkdown('<script>alert(1)</script>')[0].text, '<script>alert(1)</script>')
})
test('Markdown retains partial streaming syntax and bounds deeply nested input', () => {
  const { markdownBlocks, inlineMarkdown } = load('session/markdown')
  assert.equal(inlineMarkdown('**partial').map(part => part.text).join(''), '**partial')
  assert.equal(inlineMarkdown('[partial](https://').map(part => part.text).join(''), '[partial](https://')
  const blocks = markdownBlocks('> '.repeat(100) + 'deep')
  assert.ok(blocks.length > 0); assert.ok(blocks.every(block => block.quote <= 13))
})


test('v7 snapshot restores current input before reply once; v6 rejects the new field', () => {
  const wire = snapshot(); wire.version = 7
  wire.payload.snapshot.turn = { status: 'running', requestId: 'current', source: 'terminal', inputText: '电脑上的问题', message: '正在回答', error: null, pendingAction: null }
  const decoded = decodeServerMessage(JSON.stringify(wire)).payload.snapshot
  let state = reducer.reduceHarmonySessionState(createInitialHarmonySessionState(), reducer.snapshotReceived(decoded))
  assert.deepEqual(state.messages.map(item => item.kind), ['input', 'claude'])
  assert.equal(state.messages[0].text, '电脑上的问题')
  state = reducer.reduceHarmonySessionState(state, reducer.snapshotReceived(decoded))
  assert.equal(state.messages.filter(item => item.kind === 'input').length, 1)
  wire.version = 6
  assert.throws(() => decodeServerMessage(JSON.stringify(wire)))
})


test('v7 snapshot racing same turn_started merges once and rejects a duplicate', () => {
  const wire = snapshot(); wire.version = 7
  wire.payload.snapshot.turn = { status: 'running', requestId: 'r1', source: 'terminal', inputText: '安全问题', message: '', error: null, pendingAction: null }
  const decoded = decodeServerMessage(JSON.stringify(wire)).payload.snapshot
  let state = reducer.reduceHarmonySessionState(createInitialHarmonySessionState(), reducer.snapshotReceived(decoded))
  const images = [{ name: 'image-1', mediaType: 'image/gif', data: 'R0lGODlhAQABAAAAAA==' }]
  state = reducer.reduceHarmonySessionState(state, reducer.eventReceived(event('turn_started', 1, { source: 'terminal', text: '安全问题', turnStatus: 'running', images })))
  assert.notEqual(state.connection, ConnectionStage.PROTOCOL_ERROR)
  assert.deepEqual(state.messages.map(item => item.kind), ['input', 'claude'])
  assert.deepEqual(state.messages[0].attachments, images)
  state = reducer.reduceHarmonySessionState(state, reducer.eventReceived(event('turn_started', 2, { source: 'terminal', text: '安全问题', turnStatus: 'running' })))
  assert.equal(state.connection, ConnectionStage.PROTOCOL_ERROR)
})

test('project grouping isolates PCs and exact directories while preserving order', () => {
  const { groupSessions } = load('session/projectGroups')
  const record = (id, pcId, projectCwd, status = 'connected') => ({ sessionId: id, pcId, pcName: pcId, wsUrl: 'ws://example/ws', projectCwd, status })
  const groups = groupSessions([record('a', 'pc1', '/a/demo'), record('b', 'pc1', '/b/demo'), record('c', 'pc2', '/a/demo'), record('d', 'pc1', '/a/demo', 'disconnected')])
  assert.equal(groups.length, 2)
  assert.equal(groups[0].projects.length, 2)
  assert.deepEqual(groups[0].projects[0].sessions.map(x => x.sessionId), ['a', 'd'])
  assert.equal(groups[0].connected, 2)
  assert.notEqual(groups[0].projects[0].key, groups[1].projects[0].key)
})

test('Windows folders show the leaf name while grouping by full path', () => {
  const { groupSessions } = load('session/projectGroups')
  const base = { pcId: 'pc', wsUrl: 'ws://example/ws' }
  const projects = groupSessions([
    { ...base, sessionId: 'a', projectCwd: 'C:\\work\\demo\\' },
    { ...base, sessionId: 'b', projectCwd: '//server/share/demo' },
  ])[0].projects
  assert.deepEqual(projects.map(project => project.title), ['demo', 'demo'])
  assert.notEqual(projects[0].key, projects[1].key)
})

test('project pairing checks exact PC and cwd and rewrites only a validated child host', () => {
  const { projectMatches, createdPairingAddress } = load('session/projectPairing')
  const item = { ...pairing, pcId: 'pc-a' }
  assert.equal(projectMatches('pc-a', '/one/demo', item, '/one/demo'), true)
  assert.equal(projectMatches('pc-b', '/one/demo', item, '/one/demo'), false)
  assert.equal(projectMatches('pc-a', '/one/demo', item, '/two/demo'), false)
  assert.equal(projectMatches('', '/one/demo', item, '/one/demo'), false)
  assert.equal(createdPairingAddress('ws://10.0.0.4:100/ws', 'ws://10.0.0.1:200/child'), 'ws://10.0.0.4:200/child')
  assert.equal(createdPairingAddress('ws://10.0.0.4/ws', 'wss://example.test/child'), null)
  assert.equal(createdPairingAddress('ws://example/ws', 'ws://user@host/ws'), null)
  assert.equal(createdPairingAddress('ws://[2001:db8::1]:10/a', 'ws://old:20?route=1'), 'ws://[2001:db8::1]:20/?route=1')
})

test('unchanged list projection preserves identity to avoid redundant regrouping', () => {
  const { updateDisplayRecord } = load('session/records')
  const record = { sessionId: 'a', wsUrl: 'ws://example/ws', preview: 'summary', runtimeStatus: '进行中', unread: false }
  const list = [record]
  assert.equal(updateDisplayRecord(list, 'a', undefined, undefined, undefined, undefined, 'summary', '进行中', false), list)
  const next = updateDisplayRecord(list, 'a', undefined, undefined, undefined, undefined, 'new', '进行中', false)
  assert.notEqual(next, list)
  assert.equal(list[0].preview, 'summary')
  assert.equal(next[0].preview, 'new')
})

test('tool results resolve names only within the same turn', () => {
  const { toolNamesByTurn, toolNameForResult } = load('session/stepIndex')
  const index = toolNamesByTurn([{ kind: 'block', requestId: 'first', block: { kind: 'tool_use', toolUseId: 'same', toolName: 'Read' } }, { kind: 'block', requestId: 'second', block: { kind: 'tool_use', toolUseId: 'same', toolName: 'Write' } }])
  assert.equal(toolNameForResult(index, 'first', 'same'), 'Read')
  assert.equal(toolNameForResult(index, 'second', 'same'), 'Write')
  assert.equal(toolNameForResult(index, 'third', 'same'), '')
})

test('activity groups keep contiguous steps isolated by turn', () => {
  const { projectFeed } = load('ui/feedDataSource')
  const step = (id, requestId) => ({ kind: 'block', requestId, block: { kind: 'thinking', id, thinking: id } })
  const input = { kind: 'input', requestId: 'a', text: 'hello', source: 'mobile', status: '' }
  const rows = projectFeed([step('1', 'a'), step('2', 'a'), input, step('3', 'a'), step('4', 'b')])
  assert.deepEqual(rows.map(row => row.kind), ['activity', 'input', 'activity', 'activity'])
  assert.equal(rows[0].blocks.length, 2)
})

test('offline child tools and parent results stay in their original turn even if the parent was evicted', () => {
  const { projectSubagentBlocks } = load('session/stepIndex')
  const { projectFeed } = load('ui/feedDataSource')
  const parent = { kind: 'block', requestId: 'r', block: { kind: 'tool_use', id: 'actual', toolUseId: 'agent', toolName: 'Agent' } }
  const result = { kind: 'block', requestId: 'r', block: { kind: 'tool_result', id: 'res', toolUseId: 'agent', isError: false } }
  const children = Array.from({ length: 100 }, (_, index) => ({ kind: 'block', requestId: 'r', block: {
    kind: 'tool_use', id: 's' + index, toolUseId: 'read' + index, toolName: 'Read', parentToolUseId: 'agent',
  } }))
  const reply = { kind: 'claude', requestId: 'r', text: 'original body', source: 'terminal', status: 'done', error: null }
  const later = { kind: 'input', requestId: 'another', text: 'next question', source: 'terminal', status: '' }
  const withoutParent = projectSubagentBlocks([result, ...children, reply, later], [])
  const rows = projectFeed(withoutParent)
  assert.deepEqual(rows.map(row => row.kind), ['claude', 'activity', 'input'])
  assert.equal(rows[1].blocks.length, 1)
  assert.equal(rows[1].blocks[0].block.toolUseId, 'agent')
  assert.equal(withoutParent.filter(item => item.block?.parentToolUseId === 'agent').length, 100)
  const restored = projectFeed(projectSubagentBlocks([result, ...children, parent, reply, later], []))
  assert.deepEqual(restored.map(row => row.kind), ['activity', 'claude', 'input'])
  assert.deepEqual(restored[0].blocks, [parent])
})

test('unfinished tool status is scoped to turn and never fakes completion', () => {
  const { toolStatusesByTurn } = load('session/stepIndex')
  const key = (requestId, toolUseId) => JSON.stringify([requestId, toolUseId])
  const use = requestId => ({ kind: 'block', requestId, block: { kind: 'tool_use', toolUseId: 'same', toolName: 'Read' } })
  const statuses = toolStatusesByTurn([use('running'), use('cancelled'), use('done'), { kind: 'claude', requestId: 'cancelled', status: 'cancelled' }, { kind: 'claude', requestId: 'done', status: 'done' }, { kind: 'block', requestId: 'done', block: { kind: 'tool_result', toolUseId: 'other', isError: false } }])
  assert.equal(statuses.get(key('running', 'same')), '进行中')
  assert.equal(statuses.get(key('cancelled', 'same')), '已中断')
  assert.equal(statuses.get(key('done', 'same')), '结果未收到')
})

test('virtual list projection filters PCs and collapses only its exact project', () => {
  const { groupSessions } = load('session/projectGroups')
  const { projectListRows } = load('ui/projectListDataSource')
  const record = (id, pcId, projectCwd) => ({ sessionId: id, pcId, pcName: pcId, wsUrl: 'ws://example/ws', projectCwd, status: 'connected' })
  const groups = groupSessions([record('a', 'one', '/a'), record('b', 'one', '/b'), record('c', 'two', '/a')])
  assert.deepEqual(projectListRows(groups, 'one', [groups[0].projects[0].key]).map(row => row.key), ['pc:one', 'project:' + groups[0].projects[0].key, 'project:' + groups[0].projects[1].key, 'session:b'])
  assert.equal(projectListRows(groups, 'all', []).filter(row => row.kind === 'session').length, 3)
  assert.deepEqual(projectListRows(groups, 'all', []).filter(row => row.kind === 'project')
    .map(row => [row.pc.key, row.showDivider]), [['one', false], ['one', true], ['two', false]])
  const probes = [{ key: 'one', host: 'example', reachable: false }]
  const state = (pending = [], profiles = []) => projectListRows(groups, 'all', [], pending, profiles, probes)
    .filter(row => row.kind === 'pc').map(row => [row.key, row.pcStatus])
  assert.deepEqual(state(['one']), [['pc:one', 'connecting'], ['pc:two', 'disconnected']])
  assert.deepEqual(state(), [['pc:one', 'disconnected'], ['pc:two', 'disconnected']])
  assert.deepEqual(state([], [{ key: 'one', ip: 'new-address' }]), [['pc:one', 'disconnected'], ['pc:two', 'disconnected']])
})

test('pairing commit restores previous records after failure or invalidation', async () => {
  const { commitPairingRecords } = load('session/pairingCommit')
  const old = [{ sessionId: 'old' }], next = [{ sessionId: 'new' }]
  const writes = []
  const store = { async saveRecords(records) { writes.push(records); if (writes.length === 1) throw Error('disk') } }
  assert.equal(await commitPairingRecords(store, next, old, () => true), 'failed')
  assert.equal(writes[1], old)
  writes.length = 0
  const good = { async saveRecords(records) { writes.push(records) } }
  assert.equal(await commitPairingRecords(good, next, old, () => false), 'cancelled')
  assert.equal(writes[1], old)
  assert.equal(await commitPairingRecords({ async saveRecords() { throw Error('disk') } }, next, old, () => true), 'rollback_failed')
  assert.equal(await commitPairingRecords(good, next, old, () => true), 'saved')
})

test('PC card tokens expose only the approved segments', () => {
  const { maskPairToken } = load('session/projectGroups')
  assert.equal(maskPairToken('12345hidden6789'), '12345***6789')
  assert.equal(maskPairToken('123456789'), '***')
  assert.equal(maskPairToken(''), '***')
})

test('session previews normalize whitespace and bound displayed length', () => {
  const { sessionPreview } = load('session/projectGroups')
  assert.equal(sessionPreview('  hello\n  world  '), 'hello world')
  assert.equal(sessionPreview('a'.repeat(100000)), 'a'.repeat(100))
  assert.equal(sessionPreview('  \n'), '')
})

test('escaped multiline input is displayed without changing code or isolated escapes', () => {
  const { inputDisplayText } = load('session/inputDisplay')
  assert.equal(inputDisplayText('first\\n\\nsecond\\nthird `x\\ny`'), 'first\n\nsecond\nthird `x\\ny`')
  assert.equal(inputDisplayText('example \\n'), 'example \\n')
  assert.equal(inputDisplayText('real\nline\\nexample'), 'real\nline\\nexample')
})

test('v9 snapshot restores interleaved text and tools with strict validation', () => {
  const wire = snapshot(); wire.version = 9
  wire.payload.snapshot.turn = { ...wire.payload.snapshot.turn, status: 'completed', requestId: 'r', source: 'mobile', message: '前后', display: { items: [{ text: '前' }, { block: { id: 'b', kind: 'thinking', thinking: '思考' } }, { text: '后' }], truncated: false } }
  const decoded = decodeServerMessage(JSON.stringify(wire)).payload.snapshot
  let state = createInitialHarmonySessionState()
  state.messages = [{ kind: 'claude', requestId: 'r', source: 'mobile', text: '旧', status: 'done', error: null }, { kind: 'block', requestId: 'r', block: { id: 'old', kind: 'thinking', thinking: '旧' } }]
  state = reducer.reduceHarmonySessionState(state, reducer.snapshotReceived(decoded))
  assert.deepEqual(state.messages.map(m => m.kind === 'claude' ? m.text : m.block.id), ['前', 'b', '后'])
  wire.version = 8; assert.throws(() => decodeServerMessage(JSON.stringify(wire)))
  wire.version = 9; wire.payload.snapshot.turn.display.items.push({ text: 'x', block: { id: 'b', kind: 'thinking', thinking: 'x' } }); assert.throws(() => decodeServerMessage(JSON.stringify(wire)))
})

test('v10 restores referenced images from PC after restart without caching bytes', () => {
  const store = load('session/store').createSessionStore(); stores.push(store)
  store.connectWithPairing(pairing); let socket = sockets.at(-1); socket.emit('open', {})
  socket.wire(envelope('hello_ack', {}, 10)); socket.wire(envelope('subscribed', {}, 10))
  let snap = snapshot(); snap.version = 10; socket.wire(snap)
  const file = { name: 'note.txt', mediaType: 'text/plain', data: 'aGVsbG8=' }
  assert.equal(store.sendAttachments('查看', [attachment, file]), true)
  const command = socket.frames.at(-1)
  socket.wire({ ...envelope('command_result', { accepted: true, code: '', message: '', imageRefs: ['img:0', ''] }, 10), commandId: command.commandId, requestId: 'r' })
  const cache = encodeCache(pairing.sessionId, store.getState(), 100)
  assert.equal(cache.includes(attachment.data), false); assert.equal(cache.includes(file.data), false)
  const restored = decodeCache(cache, pairing.sessionId, 101)
  assert.deepEqual(restored.messages[0].attachments.map(item => item.ref || ''), ['img:0', ''])
  const next = load('session/store').createSessionStore(); stores.push(next); next.restoreDisplay(restored); next.connectWithPairing(pairing)
  socket = sockets.at(-1); socket.emit('open', {}); socket.wire(envelope('hello_ack', {}, 10)); socket.wire(envelope('subscribed', {}, 10)); socket.wire(snap)
  assert.equal(socket.frames.at(-1).type, 'image_get'); assert.equal(socket.frames.at(-1).payload.ref, 'img:0')
  socket.wire(envelope('image_result', { ref: 'img:0', image: attachment }, 10))
  assert.equal(next.getState().messages[0].attachments[0].data, attachment.data)
  assert.equal(next.getState().messages[0].attachments[1].name, 'note.txt')
  assert.equal(encodeCache(pairing.sessionId, next.getState(), 102).includes(attachment.data), false)
  assert.throws(() => decodeServerMessage(JSON.stringify(envelope('image_result', { ref: 'x', image: { ...attachment, data: '!' } }, 10))))
})
test('long turn folds its execution history without changing order or final reply', () => {
  const { projectFeed, collapseLongTurns } = load('ui/feedDataSource')
  const messages = [{ kind: 'input', requestId: 'r', source: 'mobile', text: '执行', status: 'accepted' }]
  for (let i = 0; i < 8; i++) {
    messages.push({ kind: 'block', requestId: 'r', block: { id: 'b' + i, kind: 'thinking', thinking: '步骤' } })
    messages.push({ kind: 'claude', requestId: 'r', source: 'mobile', text: '文本' + i, status: 'done', error: null })
  }
  const rows = projectFeed(messages)
  const collapsed = collapseLongTurns(rows, new Set())
  assert.deepEqual(collapsed.map(row => row.kind), ['input', 'collapsed', 'claude'])
  assert.equal(collapsed[2].text, '文本7')
  const expanded = collapseLongTurns(rows, new Set(['r']))
  assert.deepEqual(expanded.slice(2), rows.slice(1))
})
test('v10 image restore ignores mismatched results and advances after an expired image', () => {
  const state = createInitialHarmonySessionState(); state.sessionId = pairing.sessionId
  state.messages = [{ kind: 'input', source: 'mobile', requestId: 'r', text: '', status: 'accepted', attachments: [
    { ...attachment, data: '', ref: 'gone:0' }, { ...attachment, name: 'b.png', data: '', ref: 'good:1' }
  ] }]
  const store = load('session/store').createSessionStore(); stores.push(store); store.restoreDisplay(state); store.connectWithPairing(pairing)
  const socket = sockets.at(-1); socket.emit('open', {}); socket.wire(envelope('hello_ack', {}, 10)); socket.wire(envelope('subscribed', {}, 10))
  const snap = snapshot(); snap.version = 10; socket.wire(snap)
  assert.equal(socket.frames.at(-1).payload.ref, 'gone:0')
  socket.wire(envelope('image_result', { ref: 'good:1', image: attachment }, 10))
  assert.equal(store.getState().messages[0].attachments[1].data, '')
  socket.wire(envelope('image_result', { ref: 'gone:0' }, 10))
  assert.equal(socket.frames.at(-1).payload.ref, 'good:1')
  socket.wire(envelope('image_result', { ref: 'good:1', image: attachment }, 10))
  assert.equal(store.getState().messages[0].attachments[0].data, '')
  assert.equal(store.getState().messages[0].attachments[1].data, attachment.data)
})

test('session activity time follows the iOS local calendar format', () => {
  const { formatActivityTime } = load('ui/activityTime')
  const now = new Date(2026, 10, 19, 12)
  const stamp = (day, year = 2026) => new Date(year, 10, day, 9, 5).toISOString()
  assert.equal(formatActivityTime(stamp(19), now), '09:05')
  assert.equal(formatActivityTime(stamp(18), now), '昨天09:05')
  assert.equal(formatActivityTime(stamp(17), now), '星期二')
  assert.equal(formatActivityTime(stamp(15), now), '11月15日')
  assert.equal(formatActivityTime(stamp(15, 2025), now), '2025年11月15日')
  assert.equal(formatActivityTime('', now), '')
})

test('list turn status follows a snapshot and terminal event even without a reply', () => {
  const { sessionTurnStatusLabel } = load('session/model')
  const idle = decodeServerMessage(JSON.stringify(snapshot())).payload.snapshot
  let state = reducer.reduceHarmonySessionState(createInitialHarmonySessionState(), reducer.snapshotReceived(idle))
  assert.equal(sessionTurnStatusLabel(state), '')
  const running = { ...idle, turn: { ...idle.turn, status: 'running', requestId: 'req-1', source: '' } }
  state = reducer.reduceHarmonySessionState(state, reducer.snapshotReceived(running))
  assert.equal(state.messages.length, 0)
  assert.equal(sessionTurnStatusLabel(state), '进行中')
  const { encodeCache, decodeCache } = load('session/cache')
  const now = Date.now()
  const saved = encodeCache(state.sessionId, state, now)
  const restored = decodeCache(saved, state.sessionId, now)
  assert.equal(sessionTurnStatusLabel(restored), '进行中')
  assert.equal(restored.turnStatus, null)
  assert.equal(restored.canSend, false)
  assert.equal(sessionTurnStatusLabel(reducer.reduceHarmonySessionState(restored, reducer.snapshotReceived(idle))), '已完成')
  const legacy = JSON.parse(saved)
  delete legacy.listStatus
  legacy.timeline.push({ kind: 'claude', text: '已回复', requestId: 'req-1', source: 'terminal', status: 'done' })
  assert.equal(sessionTurnStatusLabel(decodeCache(JSON.stringify(legacy), state.sessionId, now)), '已完成')
  state = reducer.reduceHarmonySessionState(state, reducer.eventReceived(event('turn_completed', state.seqBase + 1, {
    requestId: 'req-1', turnStatus: 'cancelled',
  })))
  assert.equal(sessionTurnStatusLabel(state), '已中断')
})

test('queued phone input is shown once after confirmed steering and leaves the active reply intact', () => {
  const reduce = reducer.reduceHarmonySessionState
  let state = reduce(createInitialHarmonySessionState(), reducer.eventReceived(
    event('turn_started', 1, { requestId: 'active', text: 'first', turnStatus: 'running' })))
  state = reduce(state, reducer.commandStarted('send', 'send_text', 'follow-up', ''))
  state = reduce(state, reducer.commandAccepted('send', 'queued'))
  assert.equal(state.messages.some(row => row.requestId === 'queued'), false)
  const applied = event('input_steered', 2, { requestId: 'queued', source: 'mobile', text: 'follow-up' })
  assert.throws(() => decodeServerMessage(JSON.stringify(eventWire(applied, 11))), /requires v12/)
  state = reduce(state, reducer.eventReceived(decodeServerMessage(JSON.stringify(eventWire(applied, 12))).payload.event))
  state = reduce(state, reducer.eventReceived({ ...applied, seq: 3 }))
  assert.deepEqual(state.messages.filter(row => row.requestId === 'queued').map(row => row.kind), ['input'])
  assert.equal(state.messages.find(row => row.kind === 'claude').requestId, 'active')
})

test('v14 keeps five subagents and their children across a foreground start and reconnect', () => {
  const session = load('session/model')
  const { store, socket } = readyStore(14)
  const send = (kind, seq, fields) => socket.wire(eventWire(event(kind, seq, fields), 14))
  send('turn_started', 1, { text: 'first', turnStatus: 'running' })
  const tasks = Array.from({ length: 5 }, (_, index) => ({ requestId: 'r1', toolUseId: 'agent-' + index, status: 'running' }))
  tasks.forEach((task, index) => send('subagent_task', index + 2, { source: '', subagentTask: task }))
  send('turn_completed', 7, { turnStatus: 'completed' })
  assert.equal(session.hasRunningSubagents(store.getState()), true)
  send('queue_changed', 8, { requestId: '', source: '', queue: [{ requestId: 'queued', source: 'mobile', preview: 'queued' }] })
  send('turn_started', 9, { requestId: 'next', text: 'next', turnStatus: 'running' })
  send('text_delta', 10, { source: 'terminal', text: 'continuation', model: 'actual-model' })
  const child = { id: 'child-row', kind: 'tool_use', toolUseId: 'child', toolClass: 'builtin', toolName: 'Read', parentToolUseId: 'agent-0', detailAvailable: true }
  send('content_block', 11, { block: child })
  const state = store.getState()
  assert.equal(state.progressRequestId, 'next')
  assert.equal(state.messages.find(message => message.kind === 'claude' && message.requestId === 'r1' && message.text === 'continuation').model, 'actual-model')
  assert.equal(state.messages.filter(message => message.kind === 'claude' && message.status === 'streaming').at(-1).requestId, 'next')
  assert.equal(state.queuedRequests[0].requestId, 'queued')
  const recovery = { ...snapshot().payload.snapshot, subagentTasks: [{ ...tasks[0], blocks: [child] }] }
  assert.throws(() => decodeServerMessage(JSON.stringify(envelope('snapshot', { connectionStatus: 'connected', snapshot: recovery }, 13))))
  const recovered = decodeServerMessage(JSON.stringify(envelope('snapshot', { connectionStatus: 'connected', snapshot: recovery }, 14))).payload.snapshot
  const restored = reducer.reduceHarmonySessionState(createInitialHarmonySessionState(), reducer.snapshotReceived(recovered))
  assert.equal(session.hasRunningSubagents(restored), true)
  const { projectSubagentBlocks } = load('session/stepIndex')
  const projected = projectSubagentBlocks(restored.messages, restored.subagentTasks)
  assert.equal(restored.messages.filter(message => message.kind === 'block').length, 0)
  assert.equal(projected.filter(message => message.kind === 'block').length, 2)
  assert.equal(load('ui/feedDataSource').projectFeed(projected)[0].blocks.length, 1)
})

test('restores a long turn with legacy truncated display and keeps earlier background steps in their turn', () => {
  const cached = createInitialHarmonySessionState()
  cached.sessionId = 'session-1'
  cached.messages = [
    { kind: 'input', requestId: 'first', source: 'terminal', text: 'first question', status: '' },
    { kind: 'claude', requestId: 'first', source: 'terminal', text: 'first reply', status: 'done', error: null },
    { kind: 'claude', requestId: 'active', source: 'terminal', text: 'cached reply', status: 'done', error: null },
    { kind: 'input', requestId: 'active', source: 'terminal', text: 'second question', status: '' },
  ]
  const value = snapshot().payload.snapshot
  value.turn = { ...value.turn, status: 'running', source: 'terminal', requestId: 'active', inputText: 'second question',
    message: 'active reply', display: { truncated: true, items: [] } }
  value.subagentTasks = [{ requestId: 'first', toolUseId: 'agent', status: 'running' }]
  value.queuedRequests = [{ requestId: 'queued', source: 'mobile', preview: 'waiting' }]
  value.queueDepth = 1
  const { projectSubagentBlocks } = load('session/stepIndex')
  const apply = (state, action) => reducer.reduceHarmonySessionState(state, action)
  let state = apply(cached, reducer.snapshotReceived(value))
  state = apply(state, reducer.snapshotReceived(value))
  state = apply(state, reducer.eventReceived(event('text_delta', value.seq + 1, { requestId: 'first', text: ' continued' })))
  assert.deepEqual(projectSubagentBlocks(state.messages, state.subagentTasks).map(message => message.kind === 'block' ? message.block.id : message.text),
    ['first question', 'first reply continued', 'agent', 'second question', '[较早的执行过程未同步]', 'active reply'])
  assert.equal(state.progressRequestId, 'active')
  assert.equal(state.queuedRequests[0].requestId, 'queued')
})

test('late background text keeps its position when the next command is accepted before it starts', () => {
  const { store, socket } = readyStore(14)
  socket.wire(eventWire(event('turn_started', 1, { text: 'previous question', turnStatus: 'running' }), 14))
  socket.wire(eventWire(event('text_delta', 2, { text: 'previous reply' }), 14))
  socket.wire(eventWire(event('turn_completed', 3, { turnStatus: 'completed' }), 14))

  store.sendText('next question')
  const command = socket.frames.at(-1)
  socket.wire({ ...envelope('command_result', { accepted: true, code: '', message: '' }, 14), commandId: command.commandId, requestId: 'next' })
  socket.wire(eventWire(event('text_delta', 4, { text: ' continued' }), 14))
  assert.deepEqual(store.getState().messages.map(item => item.text), ['previous question', 'previous reply continued', 'next question'])
  assert.equal(store.getState().turnStatus, 'completed')
})

test('turn elapsed format matches mobile across minute and hour boundaries', () => {
  const { formatTurnElapsed } = load('ui/activityTime')
  assert.deepEqual([-1, 0, 59, 60, 125, 3600, 3661].map(seconds => formatTurnElapsed(seconds * 1000, 0)),
    ['0s', '0s', '59s', '1min', '2min 5s', '1h', '1h 1min 1s'])
})

test('v14 tool detail request matches the session and stays independent of queue commands', async () => {
  const { store, socket } = readyStore(14)
  const details = store.getToolDetail('r1', 'read')
  const request = socket.frames.at(-1)
  assert.equal(request.type, 'tool_detail_get')
  assert.equal(request.requestId, 'r1')
  assert.equal(request.payload.toolUseId, 'read')
  store.sendText('queued input')
  assert.equal(socket.frames.at(-1).type, 'command')
  socket.wire({ ...envelope('tool_detail_result', { toolUseId: 'read', detail: { output: 'raw\n  bytes' } }, 14),
    commandId: request.commandId, requestId: 'r1' })
  assert.equal((await details).output, 'raw\n  bytes')
  const pending = store.getToolDetail('r1', 'read')
  store.disconnect()
  await assert.rejects(pending, /连接已断开/)
})

test('v16 steering wait survives snapshots and leaves only one input after processing', () => {
  const reduce = reducer.reduceHarmonySessionState
  const item = { requestId: 'queued', source: 'terminal', preview: 'follow-up' }
  const active = { ...snapshot().payload.snapshot.turn, requestId: 'active', status: 'running',
    source: 'terminal', message: 'first', inputText: 'question' }
  const view = { ...snapshot().payload.snapshot, seq: 1, turn: active, queuedRequests: [item], queueDepth: 1 }
  let state = reduce(createInitialHarmonySessionState(), reducer.snapshotReceived(view))
  const pending = event('input_steer_pending', 2, { requestId: item.requestId, source: item.source, text: item.preview })
  assert.throws(() => decodeServerMessage(JSON.stringify(eventWire(pending, 15))), /requires v16/)
  state = reduce(state, reducer.eventReceived(decodeServerMessage(JSON.stringify(eventWire(pending, 16))).payload.event))
  assert.deepEqual(state.steeringRequests, [item])
  assert.equal(state.queuedRequests.length, 0)
  assert.equal(state.messages.some(message => message.requestId === item.requestId), false)

  const frame = envelope('snapshot', { connectionStatus: 'subscribed',
    snapshot: { ...view, seq: 2, queuedRequests: [], queueDepth: 0, steeringRequests: [item] } }, 16, 2)
  frame.requestId = 'active'
  assert.throws(() => decodeServerMessage(JSON.stringify({ ...frame, version: 15 })), /invalid steering snapshot/)
  state = reduce(createInitialHarmonySessionState(), reducer.snapshotReceived(decodeServerMessage(JSON.stringify(frame)).payload.snapshot))
  assert.deepEqual(state.steeringRequests, [item])
  const processing = { ...pending, kind: 'input_steered', seq: 3 }
  state = reduce(state, reducer.eventReceived(processing))
  state = reduce(state, reducer.eventReceived({ ...processing, seq: 4 }))
  assert.equal(state.steeringRequests.length, 0)
  assert.equal(state.messages.filter(message => message.requestId === item.requestId).length, 1)
  assert.equal(state.messages.find(message => message.kind === 'claude').requestId, 'active')
})


test('PC health logs paths and session identifiers without URL credentials', () => {
  const { pcHealthMessage } = load('session/pcHealth')
  const { DebugLog } = load('debug/log')
  assert.equal(pcHealthMessage(200, '{"service":"claude-mobile-remote","version":1}'), 'PC 探测连接成功')
  assert.match(pcHealthMessage(404, ''), /HTTP 404/)
  assert.match(pcHealthMessage(200, '{}'), /响应不兼容/)
  assert.match(pcHealthMessage(200, 'bad'), /响应不兼容/)
  const log = new DebugLog()
  log.pcProbe('http://example:7330/healthz', 'PC', 'ok', true)
  log.connection(1, 'ws://user:password@example/ws?token=secret#fragment', 'ready', 0, 'pong', 0, '', 'session-a')
  assert.match(log.text(), /http:\/\/example:7330\/healthz/)
  assert.match(log.text(), /ws:\/\/example\/ws/)
  assert.doesNotMatch(log.text(), /user|password|secret|fragment/)
  log.pcProbe('http://user:password@example:7330/healthz?token=secret', 'PC', 'ok', true)
  assert.doesNotMatch(log.text(), /user|password|secret/)
  assert.match(log.text(), /\[session\]: session-a/)
})

test('PC history keeps image bytes and tool results in the originating turn', () => {
  const { historyFeed } = load('session/pcHistory')
  const rows = historyFeed([
    { id: 'input', role: 'user', text: '', attachments: [attachment] },
    { id: 'tool', role: 'assistant', text: '', blocks: [{ id: 'a', kind: 'tool_use', toolUseId: 't' }] },
    { id: 'result', role: 'user', text: '', blocks: [{ id: 'b', kind: 'tool_result', toolUseId: 't' }] },
    { id: 'answer', role: 'assistant', text: 'done' },
  ])
  assert.deepEqual(rows.map(row => row.kind), ['input', 'block', 'block', 'claude'])
  assert.equal(rows[0].attachments[0].data, attachment.data)
  assert.equal(rows[1].requestId, rows[2].requestId)
})

test('PC history keeps message time, model and recorded provider', () => {
  const { historyFeed } = load('session/pcHistory')
  const rows = historyFeed([
    { id: 'u', role: 'user', text: 'hi', messageAt: '2026-12-09T06:38:14.000Z' },
    { id: 'a', role: 'assistant', text: 'yo', messageAt: '2026-12-09T06:38:17.000Z', model: 'm-1', provider: 'Prov' },
  ])
  assert.equal(rows[0].messageAt, '2026-12-09T06:38:14.000Z')
  assert.equal(rows[1].model, 'm-1')
  assert.equal(rows[1].provider, 'Prov')
  assert.equal(rows[1].messageAt, '2026-12-09T06:38:17.000Z')
})

test('directory paths keep the first and last segments, including Windows paths', () => {
  const { fitPath } = load('session/pathFit')
  const measure = (value) => Array.from(value).length
  const cases = [
    ['/Users/person/project/test-connect', '/Users/.../test-connect'],
    ['/home/person/work/data', '/home/.../data'],
    ['C:\\Users\\person\\work\\data', 'C:\\...\\data'],
    ['\\\\server\\share\\dir\\project', '\\\\server\\...\\project'],
  ]
  for (const [path, compact] of cases) {
    assert.equal(fitPath(path, measure(path), measure), path)
    assert.equal(fitPath(path, measure(compact), measure), compact)
    const wider = fitPath(path, measure(compact) + 2, measure)
    assert.equal(measure(wider), measure(compact) + 2)
    const narrow = fitPath(path, 8, measure)
    assert.ok(narrow.includes('...'))
    assert.ok(measure(narrow) <= 8)
    assert.ok(path.endsWith(narrow.split('...')[1]))
  }
})

test('message time uses local day labels and minute precision and rejects invalid values', () => {
  const { formatMessageTime } = load('ui/activityTime')
  const at = new Date(2026, 11, 9, 14, 38, 17).toISOString()
  assert.equal(formatMessageTime(at, new Date(2026, 11, 9)), '14:38')
  assert.equal(formatMessageTime(at, new Date(2026, 11, 10)), '昨天 14:38')
  assert.equal(formatMessageTime(at, new Date(2026, 11, 11)), '12月09日 14:38')
  assert.equal(formatMessageTime(''), '')
  assert.equal(formatMessageTime('invalid'), '')
})

test('PC catalog can finish after history and stale replies cannot settle another request', async () => {
  const requests = new (load('protocol/pcRequests').PCRequests)()
  const catalog = requests.wait('catalog', 500)
  const history = requests.wait('history', 500)
  requests.finish('history', 'messages')
  assert.equal(await history, 'messages')
  requests.finish('history', 'late')
  requests.finish('catalog', 'directories')
  assert.equal(await catalog, 'directories')
  const abandoned = requests.wait('old', 500)
  requests.disconnect()
  await assert.rejects(abandoned, /断开/)
  const next = requests.wait('new', 500)
  requests.finish('old', 'stale')
  requests.finish('new', 'new history')
  assert.equal(await next, 'new history')
})

test('PC initial snapshot reconciles clock skew, restores history and keeps the longer reply and real model', () => {
  const { mergeHistory } = load('session/pcHistory')
  const rows = [{ id: 'u', role: 'user', text: '继续', messageAt: '2026-12-11T01:00:01Z' },
    { id: 'a', role: 'assistant', text: '执行中', model: 'recorded-model' },
    { id: 'b', role: 'assistant', text: '完整回答', model: '<synthetic>', provider: 'recorded-provider' }]
  const live = [{ kind: 'input', requestId: 'turn', text: '继续', messageAt: '2026-12-11T01:00:00Z' },
    { kind: 'claude', requestId: 'turn', text: '[较早的执行过程未同步]', status: 'streaming' },
    { kind: 'claude', requestId: 'turn', text: '完整', status: 'streaming' }]
  const baseline = new Set(rows.map(row => row.id))
  const feed = mergeHistory(rows, live, baseline)
  assert.deepEqual(feed.map(row => row.text), ['继续', '执行中', '完整回答'])
  assert.equal(feed[2].model, 'recorded-model'); assert.equal(feed[2].provider, 'recorded-provider')
  assert.equal(feed[2].status, 'streaming'); assert.equal(live[2].text, '完整')
  const previous = { ...rows[0], id: 'old' }
  assert.equal(mergeHistory([previous, ...rows], live, baseline).filter(row => row.kind === 'input').length, 3)
  assert.equal(mergeHistory([{ ...rows[0], messageAt: '2026-12-11T01:01:00Z' }, ...rows.slice(1)], live, baseline)
    .filter(row => row.kind === 'input').length, 2)
})

test('PC first page merges a completed initial turn that finished after the history read', () => {
  const { mergeHistory } = load('session/pcHistory')
  const rows = [{ id: 'u', role: 'user', text: '天气', messageAt: '2026-12-11T01:00:01Z' },
    { id: 'a', role: 'assistant', text: '墨尔本', model: 'real-model' }]
  const live = [{ kind: 'input', requestId: 'turn', text: '天气', messageAt: '2026-12-11T01:00:00Z' },
    { kind: 'claude', requestId: 'turn', text: '墨尔本 12 月正值夏季', status: 'done', error: null }]
  const feed = mergeHistory(rows, live, new Set(rows.map(row => row.id)))
  assert.equal(feed.filter(row => row.kind === 'input').length, 1)
  assert.equal(feed.filter(row => row.kind === 'claude').length, 1)
  assert.equal(feed[1].text, '墨尔本 12 月正值夏季')
  assert.equal(feed[1].model, 'real-model')
  assert.equal(feed[1].status, 'done')
  const pageWithoutReply = mergeHistory(rows.slice(0, 1), live, new Set(['u']))
  assert.equal(pageWithoutReply.filter(row => row.kind === 'input').length, 1)
  assert.deepEqual(pageWithoutReply.filter(row => row.kind === 'claude').map(row => row.text), ['墨尔本 12 月正值夏季'])
})

test('PC real model is scoped to the current turn and not carried across compaction', () => {
  const { historyFeed } = load('session/pcHistory')
  const rows = historyFeed([{ id: 'tool', role: 'assistant', text: '', model: 'real' },
    { id: 'a', role: 'assistant', text: 'a', model: '<synthetic>' }, { id: 'c', role: 'compact', text: '' },
    { id: 'b', role: 'assistant', text: 'b', model: '<synthetic>' }, { id: 't', role: 'assistant', text: '', model: 'other' },
    { id: 'u', role: 'user', text: 'next' }, { id: 'd', role: 'assistant', text: 'd' }])
  assert.deepEqual(rows.filter(row => row.kind === 'claude').map(row => row.model), ['real', undefined, undefined])
})

test('PC live and stored replies overlap only after baseline and preserve the phone image', () => {
  const { mergeHistory } = load('session/pcHistory')
  const rows = [{ id: 'old', role: 'user', text: 'repeat' }, { id: 'old-answer', role: 'assistant', text: 'ok' },
    { id: 'new', role: 'user', text: 'repeat', attachments: [attachment] }, { id: 'new-answer', role: 'assistant', text: 'ok' }]
  const live = [{ kind: 'input', source: 'mobile', requestId: 'turn', text: 'repeat', status: 'accepted' },
    { kind: 'claude', source: 'mobile', requestId: 'turn', text: 'ok', status: 'done', error: null }]
  const feed = mergeHistory(rows, live, new Set(['old-answer']))
  assert.equal(feed.length, 4)
  assert.equal(feed[2].attachments[0].name, 'demo.png')
  assert.equal(feed[3].requestId, 'turn')
})

test('PC cancelled snapshot stops only the matching subagent timer', () => {
  const snap = snapshot().payload.snapshot
  snap.turn.status = 'cancelled'
  snap.turn.requestId = 'a'
  snap.turn.source = 'mobile'
  snap.subagentTasks = ['a', 'b'].map(id => ({ requestId: id, toolUseId: id, status: 'running' }))
  const state = reducer.reduceHarmonySessionState(createInitialHarmonySessionState(), reducer.snapshotReceived(load('protocol/decode').decodePCSnapshot(snap)))
  assert.deepEqual(state.subagentTasks.map(task => task.status), ['cancelled', 'running'])
})

test('creating in an unlisted PC directory immediately exposes the empty session and keeps other projects', () => {
  const { withCreatedSession } = load('session/pcCatalog')
  const before = [{ path: '/recent', sessions: null }]
  const after = withCreatedSession(before, '/other/empty', 'draft', 91)
  assert.deepEqual(after, [{ path: '/other/empty', sessions: [{ sessionId: 'draft', title: '新会话', lastModified: 91 }] }, ...before])
  assert.deepEqual(withCreatedSession(after, '/other/empty', 'draft', 91), after)
})

test('sending from PC history scrolls to the newest message after a frame for text and attachments', () => {
  const page = fs.readFileSync(path.join(root, 'pages/SessionPage.ets'), 'utf8')
  assert.match(page, /onSend: \(\) => this\.send\(\)/)
  const body = page.match(/  private send\(\): void \{([\s\S]*?)\n  \}/)[1]
  const lifecycle = {}, bottom = Symbol('bottom')
  const send = new Function('FeedbackFrame', 'nativeLifecycle', 'Edge', `return function() {${body}}`)(
    class { constructor(fn) { this.run = fn } }, lifecycle, { Bottom: bottom })
  for (const draft of [{ text: 'hello' }, { attachments: [attachment] }]) {
    const actions = []; let frame
    const page = { pcTurns: true, atBottom: false, backHandler() {}, onSend: () => actions.push(draft),
      getUIContext: () => ({ postFrameCallback: value => { frame = value } }), scroller: { scrollEdge: edge => actions.push(edge) } }
    lifecycle.detailBack = page.backHandler
    send.call(page); assert.deepEqual(actions, [draft]); frame.run(); assert.deepEqual(actions, [draft, bottom])
    send.call(page); lifecycle.detailBack = null; frame.run(); assert.deepEqual(actions, [draft, bottom, draft])
  }
})

test('PC streaming process keeps all text, last six parts and unfinished older tools', () => {
  const { projectPCTurns } = load('ui/feedDataSource')
  const use = i => ({ kind: 'block', requestId: 'live', block: { kind: 'tool_use', id: `use${i}`, toolUseId: `t${i}` } })
  const done = i => ({ kind: 'block', requestId: 'live', block: { kind: 'tool_result', id: `result${i}`, toolUseId: `t${i}`, isError: false } })
  const text = { kind: 'claude', requestId: 'history', text: '进度', status: 'done', model: '真实模型' }
  const stream = { kind: 'claude', requestId: 'live', text: '', status: 'streaming' }
  const short = projectPCTurns([text, use(1), done(1), stream])[0]
  assert.equal(short.parts.length, 2); assert.deepEqual(short.parts[1].inlineStatuses, ['已完成'])
  const steps = Array.from({ length: 13 }, (_, i) => i === 2 ? [use(i)] : [use(i), done(i)]).flat()
  const long = projectPCTurns([{ ...text, requestId: 'live' }, ...steps, stream])[0]
  assert.equal(long.parts[0].blocks.length, 13, 'summary links all steps')
  assert.equal(long.parts[1].text, text.text); assert.equal(long.last.model, '真实模型')
  assert.deepEqual(long.parts[2].blocks.map(row => row.block.toolUseId), ['t2', 't7', 't8', 't9', 't10', 't11', 't12'])
  assert.equal(long.parts[2].inlineStatuses[0], '进行中')
  const completed = projectPCTurns([text, ...steps, { ...stream, text: '结论', status: 'done' }])[0]
  assert.equal(completed.parts[0].inlineStatuses, undefined); assert.equal(completed.final.text, '结论')
})

test('PC turn panel keeps history and live tools together until compression', () => {
  const { historyFeed } = load('session/pcHistory')
  const { projectPCTurns } = load('ui/feedDataSource')
  const messages = historyFeed([{ role: 'user', id: 'u', text: 'start' },
    { role: 'assistant', id: 'a', text: 'first' }])
  messages.push({ kind: 'block', requestId: 'live', block: { kind: 'thinking', id: 't', thinking: 'private' } },
    { kind: 'compact', requestId: 'boundary' }, ...historyFeed([{ role: 'assistant', id: 'z', text: 'after' }]))
  const rows = projectPCTurns(messages)
  assert.deepEqual(rows.map(row => row.kind), ['input', 'turn', 'compact', 'claude'])
  assert.equal(rows[1].parts[0].blocks[0].requestId, 'live')
  assert.equal(rows[1].final, undefined)
  assert.equal(rows[1].parts[0].timeline[0].text, 'first')
  const { encodeCache, decodeCache } = load('session/cache')
  const state = load('session/model').createInitialHarmonySessionState()
  state.messages = messages
  const encoded = encodeCache('pc-session', state, 100)
  assert.equal(encoded.includes('private'), false)
  assert.deepEqual(decodeCache(encoded, 'pc-session', 101).messages.map(item => item.kind), messages.map(item => item.kind))
})

test('PC catalog reveals a directory that gained a session or started running', () => {
  const { newlyRevealedProjects } = load('session/pcCatalog')
  const alpha = { path: '/a', sessions: [{ sessionId: 'one', title: '', lastModified: 1 }] }
  const beta = { path: '/b', sessions: [{ sessionId: 'two', title: '', lastModified: 2 }] }
  assert.deepEqual(newlyRevealedProjects([alpha, beta], [alpha, { ...beta, sessions: [...beta.sessions, { sessionId: 'new', title: '', lastModified: 3 }] }]), ['/b'])
  assert.deepEqual(newlyRevealedProjects([alpha, beta], [alpha, { ...beta, sessions: [{ ...beta.sessions[0], status: 'processing' }] }]), ['/b'])
  assert.deepEqual(newlyRevealedProjects([alpha, beta], [{ ...alpha, sessions: [{ ...alpha.sessions[0], status: 'processing' }] }, beta]), ['/a'])
  assert.deepEqual(newlyRevealedProjects([{ ...alpha, sessions: [{ ...alpha.sessions[0], status: 'processing' }] }, beta],
    [{ ...alpha, sessions: [{ ...alpha.sessions[0], status: 'complete' }] }, beta]), [])
})

test('PC session list animates the running status icon like iOS', () => {
  const source = fs.readFileSync(path.join(root, 'pages/PCCatalogPage.ets'), 'utf8')
  assert.match(source, /SessionStatusIcon\(\{ status: visibleSessionStatus\(item\.status/)
  assert.match(source, /iterations: -1/)
  assert.match(source, /\.rotate\(\{ angle: this\.angle \}\)/)
})

test('PC mixed text and tools preserve UTF-16 order and keep the conclusion outside the drawer', () => {
  const { historyFeed } = load('session/pcHistory')
  const { projectPCTurns } = load('ui/feedDataSource')
  const messages = historyFeed([{ role: 'assistant', id: 'a', text: '查🔎\n写入\n完成',
    textBlockPositions: [[0, 3], [1, 2], [2, 2]], blocks: [
      { kind: 'thinking', id: 't', thinking: '计划' },
      { kind: 'tool_use', id: 'w', toolUseId: 'w', toolName: 'Write' }
    ] }])
  const turn = projectPCTurns(messages)[0]
  assert.deepEqual(turn.parts[0].timeline.map(row => row.text || row.blocks[0].block.id), ['查🔎', 't', '写入', 'w'])
  assert.equal(turn.final.text, '完成')
  assert.equal(turn.parts.length, 2)
})

test('PC cached active icons stay interrupted until directory synchronization', () => {
  const { visibleSessionStatus } = load('session/pcCatalog')
  for (const value of ['processing', 'needCheck', 'need_check']) {
    assert.equal(visibleSessionStatus(value, false), 'interrupted')
    assert.equal(visibleSessionStatus(value, true), value === 'need_check' ? 'needCheck' : value)
  }
  assert.equal(visibleSessionStatus('complete', false), 'complete')
})

test('host card and directory groups share a single refresh scroller', () => {
  const ui = fs.readFileSync(path.join(root, 'pages/PCCatalogPage.ets'), 'utf8')
  const list = ui.slice(ui.indexOf('Refresh({ refreshing: $$this.refreshing })'), ui.indexOf('.onRefreshing(() => this.pullCatalog()'))
  assert.match(list, /List\(\{ scroller: this.catalogScroller \}\)[\s\S]+当前主机[\s\S]+editComputerButton\(\)[\s\S]+ListItemGroup/)
  assert.equal(list.match(/\bList\(/g).length, 1)
})

test('PC settings drawer distinguishes offline cache, sync failure and terminal sessions', () => {
  const page = fs.readFileSync(path.join(root, 'pages/SessionPage.ets'), 'utf8')
  const method = page.slice(page.indexOf('  private settingsNotice'), page.indexOf('  private showReconnect'))
  const js = ts.transpile('class Drawer { ' + method + ' }', { target: ts.ScriptTarget.ES2022 })
  const drawer = vm.runInNewContext(js + '\nnew Drawer()', { ConnectionStage })
  drawer.pcTurns = true
  drawer.state = createInitialHarmonySessionState()
  assert.equal(drawer.settingsNotice(), '连接电脑后可查看会话详情')
  drawer.state.messages = [{ kind: 'input' }]
  assert.equal(drawer.settingsNotice(), '离线 · 当前显示已缓存的消息')
  drawer.syncFailed = true
  drawer.managementFeedback = '无法同步会话状态，请重新连接'
  assert.equal(drawer.settingsNotice(), drawer.managementFeedback)
  drawer.syncFailed = false
  drawer.state.connection = ConnectionStage.PROTOCOL_ERROR
  assert.equal(drawer.settingsNotice(), '会话状态异常，请重新连接')
  drawer.state.connection = ConnectionStage.READY
  drawer.state.sessionStatus = 'stopped'
  assert.equal(drawer.settingsNotice(), '会话已停止，无法继续发送消息')
})

test('tool row uses host summary before full first preview line', () => {
  const source = fs.readFileSync(path.join(root, 'components/MessageList.ets'), 'utf8')
  const js = ts.transpile(source.slice(source.indexOf('function blockTitle'), source.indexOf('function visibleSteps')))
  const title = vm.runInNewContext(js + '\nblockTitle')
  const tool = { kind: 'tool_use', toolClass: 'builtin', toolName: 'Bash', titleSummary: '检查构建', preview: 'command\nnext' }
  assert.equal(title(tool), 'Bash · 检查构建')
  assert.equal(title({ ...tool, titleSummary: '' }), 'Bash · command')
  assert.equal(title({ ...tool, toolName: 'Read', titleSummary: '/path/file' }), 'Read · /path/file')
  assert.equal(title({ ...tool, titleSummary: '', preview: 'a'.repeat(60) }), 'Bash · ' + 'a'.repeat(60))
})

test('wide actions resolve both themes and preserve destructive controls', () => {
  const read = file => fs.readFileSync(path.join(root, file), 'utf8')
  const style = read('components/WideButton.ets')
  for (const mode of ['base', 'dark']) {
    const colors = JSON.parse(read('../resources/' + mode + '/element/color.json')).color
    for (const [, name] of style.matchAll(/app\.color\.(wide_\w+)/g)) {
      assert.equal(colors.filter(c => c.name === name).length, 1, mode + '/' + name)
    }
  }
  assert.match(style, /applyPressedAttribute[\s\S]*wide_pressed.*wide_secondary_pressed/)
  const actions = ['pages/QuickPairForm.ets', 'pages/PCCatalogPage.ets', 'components/PendingSummary.ets'].map(read).join('\n')
  assert.match(actions, /Text\('新建会话'\).*\n.*\n.*attributeModifier\(widePrimary\).*accessibilityText\('新建会话'\)/)
  for (const label of ['连接', '确认', '使用这个目录', '本次允许', '提交回答']) {
    assert.ok(actions.split('\n').some(line => line.includes("Button('" + label + "'") && line.includes('attributeModifier(widePrimary)')), label)
  }
  for (const label of ['扫描二维码', '测试连接', '本会话允许']) {
    assert.match(actions.split("'" + label + "'")[1].split('.enabled(')[0], /attributeModifier\(wideSecondary\)/)
  }
  assert.match(actions, /Button\('拒绝'.*app\.color\.danger/)
})

test('outline icons keep their SVG strokes and theme-specific interiors', () => {
  const sources = ['components', 'pages'].flatMap(dir => fs.readdirSync(path.join(root, dir))
    .filter(file => file.endsWith('.ets')).map(file => fs.readFileSync(path.join(root, dir, file), 'utf8'))).join('\n')
  for (const icon of ['nav_back', 'copy', 'directory_expand', 'directory_collapse', 'test_connect_in_button',
    'pair_scan', 'drawer_close', 'setting', 'list_group', 'composer_send']) {
    assert.doesNotMatch(sources, new RegExp('app\\.media\\.' + icon + "'[^\\n]*\\.fillColor"))
    for (const theme of ['base', 'dark']) {
      const svg = fs.readFileSync(path.join(root, '../resources', theme, 'media', icon + '.svg'), 'utf8')
      assert.match(svg, /stroke="#[0-9a-f]{6}"/i, icon)
      assert.doesNotMatch(svg, /currentColor/)
      if (icon.startsWith('directory_')) assert.ok(svg.includes(theme === 'base' ? '#F8F8F8' : '#1B1B1B'))
    }
  }
})

test('catalog groups swipe rows and settings share outlined selection colors', () => {
  const read = file => fs.readFileSync(path.join(root, file), 'utf8')
  const group = read('pages/PCCatalogPage.ets').split('ListItemGroup({ header: this.header(project.path) })')[1].split('}, (project: Project)')[0]
  assert.match(group, /swipeAction[\s\S]*topLeft: index === 0[\s\S]*bottomLeft: index \+ 1 === project.sessions[\s\S]*session_divider/)
  assert.doesNotMatch(group, /margin\(\{ top:/)
  const status = read('components/StatusBar.ets')
  assert.match(status, /Row\(\{ space: 10 \}\) \{\s*this.statusRow\('电脑连接'.*\s*this.statusRow\('会话状态'/)
  assert.match(status, /Circle\(\).*tagColor/)
  for (const [file, count] of [['pages/SessionPage.ets', 2], ['components/PendingSummary.ets', 1]]) {
    for (const key of ['selection_bg', 'selection_border', 'selection_text']) {
      assert.equal(read(file).split('app.color.' + key).length - 1, count)
    }
  }
})
