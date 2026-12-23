// Test native orchestration using Node adapters. Device APIs still require DevEco/device validation.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const vm = require('node:vm')
const crypto = require('node:crypto')
const { promisify } = require('node:util')
const ts = require('../../mobile/node_modules/typescript')
const root = path.resolve(__dirname, '../entry/src/main/ets')
const keys = new Map(), handles = new Map(); let handle = 0
const tags = { HUKS_TAG_ALGORITHM: 1, HUKS_TAG_KEY_SIZE: 2, HUKS_TAG_PURPOSE: 3, HUKS_TAG_PADDING: 4, HUKS_TAG_BLOCK_MODE: 5, HUKS_TAG_NONCE: 6, HUKS_TAG_ASSOCIATED_DATA: 7, HUKS_TAG_AE_TAG: 8 }
const huks = {
  HuksTag: tags, HuksKeyAlg: { HUKS_ALG_AES: 1 }, HuksKeySize: { HUKS_AES_KEY_SIZE_256: 256 },
  HuksKeyPurpose: { HUKS_KEY_PURPOSE_ENCRYPT: 1, HUKS_KEY_PURPOSE_DECRYPT: 2 }, HuksKeyPadding: { HUKS_PADDING_NONE: 0 }, HuksCipherMode: { HUKS_MODE_GCM: 1 },
  isKeyItemExist: async alias => keys.has(alias), generateKeyItem: async alias => { keys.set(alias, crypto.randomBytes(32)) },
  initSession: async (alias, options) => { const id = ++handle; handles.set(id, { alias, options }); return { handle: id } },
  finishSession: async (id, options) => {
    const key = keys.get(handles.get(id).alias); handles.delete(id)
    const get = tag => options.properties.find(item => item.tag === tag)?.value
    const encrypt = get(tags.HUKS_TAG_PURPOSE) === 1
    const operation = encrypt ? crypto.createCipheriv('aes-256-gcm', key, get(tags.HUKS_TAG_NONCE)) : crypto.createDecipheriv('aes-256-gcm', key, get(tags.HUKS_TAG_NONCE))
    operation.setAAD(get(tags.HUKS_TAG_ASSOCIATED_DATA))
    if (!encrypt) operation.setAuthTag(get(tags.HUKS_TAG_AE_TAG))
    const bytes = Buffer.concat([operation.update(options.inData), operation.final(), ...(encrypt ? [operation.getAuthTag()] : [])])
    return { outData: new Uint8Array(bytes) }
  }, abortSession: async id => { handles.delete(id) },
}
const fileIo = {
  access: async file => { try { await fs.promises.access(file); return true } catch (error) { if (error.code === 'ENOENT') return false; throw error } },
  mkdir: fs.promises.mkdir, listFile: fs.promises.readdir,
  async stat(value) { const stat = typeof value === 'number' ? await promisify(fs.fstat)(value) : await fs.promises.stat(value); return { size: stat.size, mtime: stat.mtimeMs / 1000 } },
  readText: file => fs.promises.readFile(file, 'utf8'),
  OpenMode: { CREATE: fs.constants.O_CREAT, WRITE_ONLY: fs.constants.O_WRONLY, TRUNC: fs.constants.O_TRUNC },
  open: async (file, mode) => ({ fd: await promisify(fs.open)(file, mode) }),
  write: async (fd, data) => (await promisify(fs.write)(fd, Buffer.from(data))).bytesWritten,
  fsync: promisify(fs.fsync), close: file => promisify(fs.close)(file.fd), rename: fs.promises.rename, unlink: fs.promises.unlink,
}
const util = {
  TextEncoder: class { encodeInto(text) { return new TextEncoder().encode(text) } },
  TextDecoder: { create: () => ({ decodeWithStream: bytes => new TextDecoder('utf-8', { fatal: true }).decode(bytes) }) },
  Base64Helper: class { encodeToStringSync(bytes) { return Buffer.from(bytes).toString('base64') } decodeSync(text) { return new Uint8Array(Buffer.from(text, 'base64')) } },
}
const cryptoFramework = {
  createRandom: () => ({ generateRandomSync: count => ({ data: new Uint8Array(crypto.randomBytes(count)) }) }),
  createMd: () => { const hash = crypto.createHash('sha256'); return { update: async blob => { hash.update(blob.data) }, digest: async () => ({ data: new Uint8Array(hash.digest()) }) } },
}
function loader(overrides = {}) {
  const modules = new Map()
  function load(name) {
    const file = path.resolve(root, name.endsWith('.ets') ? name : name + '.ets')
    if (modules.has(file)) return modules.get(file).exports
    const output = ts.transpileModule(fs.readFileSync(file, 'utf8'), { fileName: file.replace('.ets', '.ts'), compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } })
    const module = { exports: {} }; modules.set(file, module)
    const kits = { '@kit.CoreFileKit': { fileIo }, '@kit.ArkTS': { util }, '@kit.ArkUI': { FrameCallback: class {} }, '@kit.CryptoArchitectureKit': { cryptoFramework }, '@kit.UniversalKeystoreKit': { huks }, ...overrides }
    vm.runInThisContext(`(function(require,module,exports,$r){${output.outputText}\n})`, { filename: file })(id => {
      if (id === '@ohos.fileio') return overrides[id] ?? { chmod: fs.promises.chmod }
      if (id === '@jg/push') return overrides[id]
      if (id.startsWith('@kit.')) return kits[id] ?? {}
      return load(path.relative(root, path.resolve(path.dirname(file), id)))
    }, module, module.exports, name => name)
    return module.exports
  }
  return load
}
const pairing = { version: 1, wsUrl: 'ws://example.test/ws', sessionId: '测试/session', pairToken: 'synthetic-credential-only', expiresAt: '2099-01-01T00:00:00Z' }
test('native/page work starts only after the feedback frame and cannot run twice', () => {
  const { FeedbackFrame } = loader()('ui/feedbackFrame')
  let calls = 0
  const frame = new FeedbackFrame(() => { calls++ })
  assert.equal(calls, 0)
  frame.onFrame(0); assert.equal(calls, 0)
  frame.onIdle(0); frame.onIdle(0); assert.equal(calls, 1)
})
async function storageTest(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmr-native-'))
  const load = loader(); const { NativeStorage } = load('native/storage')
  try { await run(new NativeStorage({ filesDir: dir }), dir, load) } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}
test('PC migration alerts only for existing legacy data and runs once', async () => {
  await storageTest(async store => {
    assert.equal(await store.migrateLegacySessions(), false)
    assert.equal(await store.migrateLegacySessions(), false)
  })
  await storageTest(async (store, dir, load) => {
    await store.saveRecords([load('session/records').createSessionRecord(pairing)])
    assert.equal(await store.migrateLegacySessions(), true)
    assert.equal(fs.existsSync(path.join(dir, 'cmr/records.json')), false)
    assert.deepEqual(fs.readdirSync(path.join(dir, 'cmr/pairing')), [])
    assert.equal(await store.migrateLegacySessions(), false)
  })
})
test('pairing persists encrypted token and UTF-8 metadata; reload works', async () => storageTest(async (store, dir, load) => {
  const record = load('session/records').createSessionRecord({ ...pairing, pcName: '中文机器' }); record.name = '本地名称'
  await store.saveRecords([record])
  assert.equal(fs.readFileSync(path.join(dir, 'cmr/records.json'), 'utf8').includes(pairing.pairToken), false)
  const vault = path.join(dir, 'cmr/pairing'); const files = fs.readdirSync(vault)
  assert.match(files[0], /^[a-f0-9]{64}\.json$/)
  const encrypted = fs.readFileSync(path.join(vault, files[0]), 'utf8')
  assert.equal(encrypted.includes(pairing.pairToken), false)
  const records = await store.loadRecords()
  assert.equal(records[0].pairToken, pairing.pairToken); assert.equal(records[0].pcName, '中文机器'); assert.equal(records[0].name, '本地名称')
  assert.equal(record.pairToken, pairing.pairToken)
}))
test('tampered token fails closed while retaining list entry for rescan', async () => storageTest(async (store, dir, load) => {
  await store.saveRecords([load('session/records').createSessionRecord(pairing)])
  const vault = path.join(dir, 'cmr/pairing'); const file = path.join(vault, fs.readdirSync(vault)[0])
  const envelope = JSON.parse(fs.readFileSync(file, 'utf8')); envelope.data = Buffer.alloc(40).toString('base64'); fs.writeFileSync(file, JSON.stringify(envelope))
  const records = await store.loadRecords()
  assert.equal(records[0].pairToken, ''); assert.equal(records[0].status, 'needsPairing')
}))
test('one malformed saved record cannot block other valid pairings', async () => storageTest(async (store, dir, load) => {
  await store.saveRecords([load('session/records').createSessionRecord(pairing)])
  const file = path.join(dir, 'cmr/records.json'); const records = JSON.parse(fs.readFileSync(file, 'utf8'))
  records.unshift({ ...records[0], sessionId: 'malformed', capabilities: 7 }); fs.writeFileSync(file, JSON.stringify(records))
  const restored = await store.loadRecords()
  assert.equal(restored.length, 1); assert.equal(restored[0].sessionId, pairing.sessionId)
}))
test('delete pairing removes secure token and cannot resurrect after queued writes', async () => storageTest(async (store, dir, load) => {
  const record = load('session/records').createSessionRecord(pairing)
  const saving = store.saveRecords([record]); const removing = store.saveRecords([])
  await Promise.all([saving, removing]); assert.deepEqual(await store.loadRecords(), [])
  assert.deepEqual(fs.readdirSync(path.join(dir, 'cmr/pairing')), [])
}))
test('cache file read/write/delete/clear serial order and expired data', async () => storageTest(async (store, dir, load) => {
  const { encodeCache } = load('session/cache'), { createInitialHarmonySessionState } = load('session/model')
  const state = createInitialHarmonySessionState(); state.messages = [{ kind: 'claude', source: 'mobile', requestId: 'r', text: '中文回复', status: 'done', error: null }]
  await store.writeCache('s', encodeCache('s', state, Date.now()))
  assert.equal((await store.readCache('s')).messages[0].text, '中文回复')
  assert.equal(await store.readCache('other'), null)
  await Promise.all([store.writeCache('s', encodeCache('s', state, Date.now())), store.removeCache('s')])
  assert.equal(await store.readCache('s'), null)
  await Promise.all([store.writeCache('s', encodeCache('s', state, Date.now())), store.clearCache()])
  assert.equal(await store.readCache('s'), null)
  await assert.rejects(store.writeCache('s', encodeCache('s', state, 1)))
}))
test('cache total quota evicts oldest files and corrupted cache cannot load', async () => storageTest(async (store, dir, load) => {
  const { encodeCache, CACHE_TOTAL } = load('session/cache'), { createInitialHarmonySessionState } = load('session/model')
  const state = createInitialHarmonySessionState(); state.messages = [{ kind: 'claude', source: 'mobile', requestId: 'r', text: 'x'.repeat(1800000), status: 'done', error: null }]
  for (let i = 0; i < 13; i++) await store.writeCache(`s${i}`, encodeCache(`s${i}`, state, Date.now()))
  const dirpath = path.join(dir, 'cmr/display')
  assert.ok(fs.readdirSync(dirpath).reduce((sum, name) => sum + fs.statSync(path.join(dirpath, name)).size, 0) <= CACHE_TOTAL)
  assert.ok(await store.readCache('s12'))
  const name = crypto.createHash('sha256').update('s12').digest('hex') + '.json'
  fs.writeFileSync(path.join(dirpath, name), '{invalid')
  assert.equal(await store.readCache('s12'), null)
}))
test('pending disk flush yields to UI timers and flags retain serial read-after-write order', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmr-async-storage-'))
  let release, entered
  const flushing = new Promise(resolve => { entered = resolve })
  const gate = new Promise(resolve => { release = resolve })
  const load = loader({ '@kit.CoreFileKit': { fileIo: { ...fileIo, fsync: async fd => { entered(); await gate; await fileIo.fsync(fd) } } } })
  const { NativeStorage } = load('native/storage')
  const store = new NativeStorage({ filesDir: dir })
  try {
    const saving = store.setNotificationsEnabled(true)
    await flushing
    await new Promise(resolve => setTimeout(resolve, 0))
    assert.equal(fs.existsSync(path.join(dir, 'cmr/notifications')), false, 'unflushed bytes must not replace the live file')
    const reading = store.readNotificationsEnabled()
    release(); await saving
    assert.equal(await reading, true)
    await Promise.all([store.setPushConsent(true), store.setPushConsent(false)])
    assert.equal(await store.readPushConsent(), false)
    assert.equal(fs.statSync(path.join(dir, 'cmr')).mode & 0o777, 0o700)
    assert.equal(fs.statSync(path.join(dir, 'cmr/notifications')).mode & 0o777, 0o600)
  } finally { release(); fs.rmSync(dir, { recursive: true, force: true }) }
})
test('short writes complete; a failed write preserves the prior value and releases the queue', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmr-storage-failure-'))
  let fail = false, writes = 0
  const load = loader({ '@kit.CoreFileKit': { fileIo: { ...fileIo, write: async (fd, data) => {
    if (fail) throw new Error('synthetic write failure')
    writes++
    return fileIo.write(fd, Buffer.from(data).subarray(0, 3))
  } } } })
  const store = new (load('native/storage').NativeStorage)({ filesDir: dir })
  try {
    await store.setNotificationsEnabled(true)
    assert.ok(writes > 1)
    fail = true
    await assert.rejects(store.setNotificationsEnabled(false), /synthetic write failure/)
    assert.equal(await store.readNotificationsEnabled(), true)
    fail = false
    await store.setNotificationsEnabled(false)
    assert.equal(await store.readNotificationsEnabled(), false)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})
test('failed private-directory initialization cannot be bypassed by later queued operations', async () => {
  const load = loader({ '@kit.CoreFileKit': { fileIo: { ...fileIo, access: async () => { throw new Error('synthetic permission failure') } } } })
  const store = new (load('native/storage').NativeStorage)({ filesDir: '/unused-synthetic' })
  await assert.rejects(store.readNotificationsEnabled(), /storage initialization failed/)
  await assert.rejects(store.setNotificationsEnabled(true), /storage initialization failed/)
})
test('cold notification survives the Account Kit gate and resume requires fresh authorization', () => {
  const { nativeLifecycle } = loader()('native/lifecycle')
  const calls = []
  nativeLifecycle.attach({}, { parameters: { cmrSessionId: 's1' } })
  const remove = nativeLifecycle.subscribe(() => calls.push(nativeLifecycle.foreground))

  nativeLifecycle.active(true)
  assert.equal(nativeLifecycle.foreground, false)
  nativeLifecycle.setAccountAuthorized(true)
  assert.equal(nativeLifecycle.foreground, true)
  nativeLifecycle.active(false)
  nativeLifecycle.setAccountAuthorized(true)
  assert.equal(nativeLifecycle.foreground, false)
  nativeLifecycle.active(true)
  assert.equal(nativeLifecycle.foreground, false)
  nativeLifecycle.setAccountAuthorized(true)
  remove()
  nativeLifecycle.active(false)

  assert.deepEqual(calls, [false, true, false, false, true])
  assert.equal(nativeLifecycle.pendingSessionId, 's1')
})
function speechEnvironment(permission = 0) {
  let callbacks; const calls = []
  const load = loader({
    '@kit.AbilityKit': { abilityAccessCtrl: { GrantStatus: { PERMISSION_GRANTED: 0 }, createAtManager: () => ({ requestPermissionsFromUser: async () => ({ authResults: [permission] }) }) } },
    '@kit.CoreSpeechKit': { speechRecognizer: { createEngine: async () => ({
      setListener(value) { callbacks = value }, startListening() { calls.push('start') }, finish() { calls.push('finish') }, cancel() { calls.push('cancel') }, shutdown() { calls.push('shutdown') },
    }) } },
  })
  return { SpeechDraft: load('native/speech').SpeechDraft, calls, listener: () => callbacks }
}
test('speech produces draft only; cancellation releases microphone and ignores late result', async () => {
  const env = speechEnvironment(); const speech = new env.SpeechDraft(); const values = []
  await speech.start({}, (...value) => values.push(value))
  env.listener().onResult('x', { result: '测试', isLast: false })
  assert.equal(values.at(-1)[0], '测试')
  await speech.cancel(); const count = values.length
  env.listener().onResult('x', { result: 'late', isLast: false })
  assert.equal(values.length, count); assert.ok(env.calls.includes('shutdown'))
})
test('speech denied permission reports failure and never starts microphone', async () => {
  const env = speechEnvironment(-1); const speech = new env.SpeechDraft(); const values = []
  await speech.start({}, (...value) => values.push(value))
  assert.equal(values.at(-1)[1], false); assert.match(values.at(-1)[2], /麦克风权限未获授权/); assert.equal(env.calls.length, 0)
})
test('notification removal during pending WantAgent creation prevents late publication', async () => {
  let resolveAgent; const published = []
  const load = loader({
    '@kit.AbilityKit': { wantAgent: { OperationType: { START_ABILITY: 1 }, WantAgentFlags: { UPDATE_PRESENT_FLAG: 1 }, getWantAgent: () => new Promise(resolve => { resolveAgent = resolve }) } },
    '@kit.NotificationKit': { notificationManager: { SlotType: {}, ContentType: {}, publish: async value => published.push(value), cancel: async () => {} } },
  })
  const notifier = new (load('native/notifications').LocalNotifications)({ abilityInfo: { bundleName: 'test', name: 'EntryAbility' } })
  notifier.enabled = true
  const sending = notifier.event({ kind: 'turn_completed', sessionId: 's', seq: 1 })
  await Promise.resolve()
  await notifier.remove('s'); resolveAgent({}); await sending
  assert.equal(published.length, 0)
})

test('failed notification cancellation still prevents late publication', async () => {
  let resolveAgent; const published = []
  const load = loader({
    '@kit.AbilityKit': { wantAgent: { OperationType: {}, WantAgentFlags: {}, getWantAgent: () => new Promise(resolve => { resolveAgent = resolve }) } },
    '@kit.NotificationKit': { notificationManager: { SlotType: {}, ContentType: {}, publish: async value => published.push(value), cancel: async () => { throw new Error('platform unavailable') } } },
  })
  const notifier = new (load('native/notifications').LocalNotifications)({ abilityInfo: {} }); notifier.enabled = true
  const sending = notifier.event({ kind: 'turn_completed', sessionId: 's', seq: 1 }); await Promise.resolve()
  await assert.rejects(notifier.remove('s')); resolveAgent({}); await sending
  assert.equal(published.length, 0)
})
test('notification publication is ordered and opening a Session preserves the sequence floor', async () => {
  let resolveAgent; let calls = 0; const published = []
  const load = loader({
    '@kit.AbilityKit': { wantAgent: { OperationType: {}, WantAgentFlags: {}, getWantAgent: () => ++calls === 1 ? new Promise(resolve => { resolveAgent = resolve }) : Promise.resolve({}) } },
    '@kit.NotificationKit': { notificationManager: { SlotType: {}, ContentType: {}, publish: async value => published.push(value.content.normal.text), cancel: async () => {} } },
  })
  const notifier = new (load('native/notifications').LocalNotifications)({ abilityInfo: {}, resourceManager: { getStringSync: name => { assert.equal(name, 'app.string.app_name'); return 'ccPocket' } } }); notifier.enabled = true
  const first = notifier.event({ kind: 'turn_completed', sessionId: 's', seq: 1 }); await Promise.resolve()
  const second = notifier.event({ kind: 'turn_failed', sessionId: 's', seq: 2 })
  assert.equal(calls, 1); resolveAgent({}); await Promise.all([first, second])
  assert.deepEqual(published, ['本轮已完成', '会话发生错误'])
  await notifier.dismiss('s'); await notifier.event({ kind: 'turn_failed', sessionId: 's', seq: 2 })
  assert.equal(published.length, 2)
})
test('speech finishing an older microphone cannot finish a newly started draft', async () => {
  const env = speechEnvironment(); const speech = new env.SpeechDraft()
  await speech.start({}, () => {})
  const stopping = speech.stop()
  await speech.cancel()
  await speech.start({}, () => {})
  await stopping
  // Old finish may run before cancel; the current recognition still accepts new results.
  let observed = ''
  await speech.start({}, text => { observed = text })
  env.listener().onResult('current', { result: 'new draft', isLast: false })
  assert.equal(observed, 'new draft')
  await speech.cancel()
})
test('concurrent speech starts keep only the latest listener', async () => {
  const env = speechEnvironment(); const speech = new env.SpeechDraft(); const first = [], second = []
  await Promise.all([speech.start({}, text => first.push(text)), speech.start({}, text => second.push(text))])
  env.listener().onResult('current', { result: 'latest', isLast: false })
  assert.equal(first.length, 0); assert.equal(second.at(-1), 'latest')
  assert.equal(env.calls.filter(value => value === 'start').length, 1)
  await speech.cancel()
})

test('display preferences persist asynchronously in the private serial store', async () => storageTest(async (store) => {
  assert.equal(await store.readDisplayPreferences(), null)
  const one = JSON.stringify({ selectedPC: 'pc-one', debugEnabled: true })
  const two = JSON.stringify({ selectedPC: null, debugEnabled: false })
  await Promise.all([store.writeDisplayPreferences(one), store.writeDisplayPreferences(two)])
  assert.equal(await store.readDisplayPreferences(), two)
  await assert.rejects(store.writeDisplayPreferences('x'.repeat(16385)))
}))

test('Harmony push registers scoped routes, retries uncertain PUT and removes them', async () => {
  const calls = []; let state = ''; let consent = false; let notifications = true; let failPut = true; let initialized = 0
  const storage = { readPushState: async () => state, writePushState: async v => { state = v }, readPushConsent: async () => consent, setPushConsent: async v => { consent = v }, readNotificationsEnabled: async () => notifications }
  const sdk = { setDebug() {}, setAppKey() {}, setChannel() {}, setCallBackMsg() {}, init: async () => { initialized++ }, turnOnPush() {}, turnOffPush: async () => {}, getRegistrationId: async () => '0123456789ab', setClickWant: async () => {} }
  const http = { RequestMethod: { PUT: 'PUT', DELETE: 'DELETE' }, createHttp: () => ({ request: async (_url, options) => { const body = JSON.parse(options.extraData); calls.push({ method: options.method, body }); if (options.method === 'PUT' && failPut) { failPut = false; throw Error('timeout') } return { responseCode: 204 } }, destroy() {} }) }
  const load = loader({ '@jg/push': { JPushInterface: sdk, CallBackMsg: class {} }, '@kit.NotificationKit': { notificationManager: { isNotificationEnabled: async () => true } }, '@kit.NetworkKit': { http } })
  const { SessionPush } = load('native/push'); const push = new SessionPush({}, storage)
  await push.initialize(); await push.syncSessions([{ sessionId: 'fixture-session', pairToken: 'fixture-pairing', expiresAt: new Date(Date.now() + 60000).toISOString() }])
  assert.equal(initialized, 0); await push.setEnabled(true)
  assert.equal(calls[0].body.platform, 'hmos'); assert.equal(calls[0].body.topic, 'cmr_c0ffbb23aa5fec6594bfcf4b6b452eb0')
  assert.equal(JSON.parse(state).applied.length, 1); assert.equal(push.ready, false)
  await push.refresh(); assert.equal(push.ready, true); assert.equal(push.session(calls[0].body.topic), 'fixture-session')
  const token = crypto.randomUUID()
  const target = 'cmr_' + crypto.createHash('sha256').update('cmr-push-v1\0pc:device\0' + token).digest('hex').slice(0, 32)
  await push.syncSessions([], [{ deviceId: 'device', token }])
  assert.equal(calls.at(-1).body.topic, target)
  assert.equal(push.session(target), 'pc:device')
  await push.syncSessions([], [])
  assert.equal(push.session(target), '')
  assert.equal(calls.at(-1).method, 'DELETE')
  await push.setEnabled(false); assert.equal(calls.at(-1).method, 'DELETE'); assert.equal(push.session(calls[0].body.topic), '')
  push.dispose()
})

function speechDraft(authorization, createEngine) {
  const load = loader({
    '@kit.AbilityKit': { abilityAccessCtrl: {
      GrantStatus: { PERMISSION_GRANTED: 0 },
      createAtManager: () => ({ requestPermissionsFromUser: async () => ({ authResults: [await authorization()] }) }),
    } },
    '@kit.CoreSpeechKit': { speechRecognizer: { createEngine } },
  })
  return new (load('native/speech').SpeechDraft)()
}

test('first microphone grant starts a single system recording and returns editable text', async () => {
  let grant
  const authorization = new Promise(resolve => { grant = resolve })
  let callbacks, recording, stopped, shutdown
  const speech = speechDraft(() => authorization, async () => ({
    setListener: listener => { callbacks = listener },
    startListening: options => { recording = options },
    finish: id => { stopped = id },
    cancel: () => {},
    shutdown: () => { shutdown = true },
  }))
  const updates = []
  const startup = speech.start({}, (...update) => updates.push(update))
  await Promise.resolve()
  assert.equal(recording, undefined)
  grant(0)
  await startup
  assert.equal(recording.extraParams.recognitionMode, 0)
  callbacks.onResult(recording.sessionId, { result: '测试草稿', isLast: false })
  assert.deepEqual(updates.at(-1), ['测试草稿', true, ''])
  await speech.stop()
  assert.equal(stopped, recording.sessionId)
  callbacks.onComplete(recording.sessionId, '')
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(shutdown, true)
  assert.deepEqual(updates.at(-1), ['测试草稿', false, ''])
})

test('microphone rejection and speech service errors have different messages', async () => {
  const denied = speechDraft(() => -1, async () => assert.fail('engine must wait for permission'))
  const unavailable = speechDraft(() => 0, async () => { throw { code: 1002200001 } })
  let last
  const listener = (...update) => { last = update }
  await denied.start({}, listener)
  assert.match(last[2], /麦克风权限未获授权/)
  await unavailable.start({}, listener)
  assert.match(last[2], /无法启动系统语音识别.*1002200001/)
})

test('cancel while authorization is pending prevents recording after grant', async () => {
  let grant
  const authorization = new Promise(resolve => { grant = resolve })
  const speech = speechDraft(() => authorization, async () => assert.fail('cancelled recording must not start'))
  const startup = speech.start({}, () => {})
  await Promise.resolve()
  await speech.cancel()
  grant(0)
  await startup
})

test('PC address changes require the same PC and a matching successful device authorization', async () => {
  let identity = 'another-pc', rejectAuth = false, attempts = 0, closed = 0
  const socket = () => {
    const listeners = {}
    return {
      on(name, callback) { listeners[name] = callback },
      async connect(_url, options) { assert.equal(options, undefined); attempts++; queueMicrotask(() => listeners.open()); return true },
      async send(raw) {
        const request = JSON.parse(raw)
        assert.equal(request.type, 'auth')
        queueMicrotask(() => listeners.message(null, JSON.stringify({ version: 1, requestId: request.requestId,
          error: rejectAuth ? 'authorization_failed' : undefined })))
        return true
      },
      async close() { closed++ },
    }
  }
  const { verifyPCAddress } = loader({ '@kit.NetworkKit': {
    http: { RequestMethod: { GET: 'GET' }, createHttp: () => ({
      request: async () => ({ responseCode: 200, result: JSON.stringify({ version: 1, pcId: identity }) }), destroy() {} }) },
    webSocket: { createWebSocket: socket },
  } })('native/pcLookup')
  const grant = { wsUrl: 'ws://old.test:8766/pc', pcId: 'paired-pc', deviceId: 'device', token: crypto.randomUUID() }
  await assert.rejects(verifyPCAddress('new.test:9000', grant))
  assert.equal(attempts, 0)
  identity = grant.pcId
  rejectAuth = true
  await assert.rejects(verifyPCAddress('new.test:9000', grant))
  rejectAuth = false
  assert.equal((await verifyPCAddress('new.test:9000', grant)).wsUrl, 'ws://new.test:9000/pc')
  assert.equal(closed, 2)
})

test('PC scan waits for authentication and initial catalog, reuses grants, and reports connection failures', async () => {
  let mode = 'reuse', requests = [], closed = 0
  const { pairPC } = loader({ '@kit.BasicServicesKit': { deviceInfo: { marketName: 'Phone' } }, '@kit.NetworkKit': {
    webSocket: { createWebSocket: () => {
      const listeners = {}
      return {
        on(name, callback) { listeners[name] = callback },
        async connect(_url, options) { assert.equal(options, undefined); queueMicrotask(() => mode === 'offline' ? listeners.error({ code: 2301007, message: 'private detail' }) : listeners.open()); return true },
        async send(raw) {
          const req = JSON.parse(raw); requests.push(req)
          const data = req.type === 'pair' ? { deviceId: 'new-device', token: 'new-token' } :
            req.type === 'catalog' ? { directories: [{ path: '/work', sessions: [] }] } : { pcName: 'Desktop' }
          const error = (mode === 'fallback' && req.type === 'auth') ? 'authorization_failed' :
            (mode === 'catalog_error' && req.type === 'catalog') ? 'catalog_unavailable' : undefined
          queueMicrotask(() => listeners.message(null, JSON.stringify({ version: 1, requestId: req.requestId, data, error })))
          return true
        },
        async close() { closed++ },
      }
    } },
  } })('native/pcPairing')
  const invitation = { version: 1, scope: 'pc', pcId: 'pc', wsUrl: 'ws://pc.test/pc', code: 'one-time', expiresAt: '' }
  const saved = { ...invitation, deviceId: 'old-device', token: 'old-token' }
  const reused = await pairPC(invitation, saved)
  assert.equal(reused.grant.deviceId, 'old-device')
  assert.equal(reused.directories.length, 1)
  assert.deepEqual(requests.map(req => req.type), ['auth', 'catalog'])
  assert.equal(requests[0].deviceName, 'Phone')
  assert.equal(requests[0].devicePlatform, 'harmony')
  mode = 'fallback'; requests = []
  const paired = await pairPC(invitation, saved)
  assert.equal(paired.grant.deviceId, 'new-device')
  assert.equal(paired.directories.length, 1)
  assert.deepEqual(requests.map(req => req.type), ['auth', 'pair', 'catalog'])
  assert.equal(requests[1].deviceName, 'Phone')
  assert.equal(requests[1].devicePlatform, 'harmony')
  mode = 'catalog_error'; requests = []
  await assert.rejects(pairPC(invitation, saved), /无法读取电脑目录/)
  mode = 'offline'
  await assert.rejects(pairPC(invitation), /无法连接电脑/)
  assert.equal(closed, 5)
})

test('home PC connections authenticate, heartbeat, report disconnect and reconnect within budget', async () => {
  const sockets = [], requests = [], statuses = []
  const socketFactory = () => {
    const listeners = {}
    const socket = {
      on(name, callback) { listeners[name] = callback },
      async connect() { queueMicrotask(() => listeners.open(null, {})); return true },
      async send(raw) {
        const request = JSON.parse(raw); requests.push(request)
        queueMicrotask(() => listeners.message(null, JSON.stringify({ version: 1, requestId: request.requestId,
          error: request.type === 'ping' ? 'unknown_request' : undefined, data: request.type === 'auth' ? { pcName: 'Desktop', pcOS: 'macOS' } : undefined })))
        return true
      },
      async close() { return true },
      disconnect() { listeners.close(null, { code: 1006, reason: '' }) },
    }
    sockets.push(socket)
    return socket
  }
  const { PCHomeConnectionManager } = loader({
    '@kit.BasicServicesKit': { deviceInfo: { marketName: 'Phone' } },
    '@kit.NetworkKit': { webSocket: { createWebSocket: socketFactory } },
  })('native/pcConnection')
  const grant = { version: 1, scope: 'pc', pcId: 'pc', wsUrl: 'ws://pc.test/pc', code: '', expiresAt: '', deviceId: 'device', token: 'token' }
  const manager = new PCHomeConnectionManager((pcId, connected) => statuses.push([pcId, connected]))
  manager.sync([grant], true)
  assert.equal(sockets.length, 0)
  manager.probeSucceeded('pc')
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.deepEqual(requests[0], { version: 1, type: 'auth', requestId: requests[0].requestId, pcId: 'pc', deviceId: 'device', token: 'token', deviceName: 'Phone', devicePlatform: 'harmony', applicationHeartbeat: true })
  assert.deepEqual(statuses.at(-1), ['pc', true])
  await manager.entries.get('pc').connection.ping()
  assert.equal(requests.at(-1).type, 'ping')
  sockets[0].disconnect()
  assert.deepEqual(statuses.at(-1), ['pc', false])
  await new Promise(resolve => setTimeout(resolve, 1040))
  assert.equal(sockets.length, 2)
  assert.deepEqual(statuses.at(-1), ['pc', true])
  sockets[1].disconnect()
  await new Promise(resolve => setTimeout(resolve, 1040))
  assert.equal(sockets.length, 3)
  assert.deepEqual(statuses.at(-1), ['pc', true])
  manager.sync([grant], false)
  assert.deepEqual(statuses.at(-1), ['pc', false])
  manager.sync([grant], true)
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(sockets.length, 3)
  manager.probeSucceeded('pc')
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(sockets.length, 4)
  manager.close()
})

test('home PC connection cancellation prevents retry after removal or catalog handoff', async () => {
  const sockets = [], statuses = []
  const socketFactory = () => {
    const listeners = {}
    const socket = {
      on(name, callback) { listeners[name] = callback },
      async connect() { queueMicrotask(() => listeners.open(null, {})); return true },
      async send(raw) { const request = JSON.parse(raw); queueMicrotask(() => listeners.message(null, JSON.stringify({ version: 1, requestId: request.requestId, data: {} }))); return true },
      async close() { return true },
      disconnect() { listeners.close(null, { code: 1006, reason: '' }) },
    }
    sockets.push(socket); return socket
  }
  const { PCHomeConnectionManager } = loader({
    '@kit.BasicServicesKit': { deviceInfo: { productModel: 'Tablet' } },
    '@kit.NetworkKit': { webSocket: { createWebSocket: socketFactory } },
  })('native/pcConnection')
  const grant = { version: 1, scope: 'pc', pcId: 'pc', wsUrl: 'ws://pc.test/pc', code: '', expiresAt: '', deviceId: 'device', token: 'token' }
  const manager = new PCHomeConnectionManager((pcId, connected) => statuses.push([pcId, connected]))
  manager.sync([grant], true)
  assert.equal(sockets.length, 0)
  manager.suspend('pc')
  manager.probeSucceeded('pc')
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(sockets.length, 0)
  manager.resume('pc')
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(sockets.length, 1)
  manager.suspend('pc')
  assert.deepEqual(statuses.at(-1), ['pc', false])
  sockets[0].disconnect()
  await new Promise(resolve => setTimeout(resolve, 1040))
  assert.equal(sockets.length, 1)
  manager.resume('pc')
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(sockets.length, 2)
  manager.remove('pc')
  await new Promise(resolve => setTimeout(resolve, 1040))
  assert.equal(sockets.length, 2)
  manager.close()
})

test('AppShell owns probe-gated home PC connections across lifecycle and catalog navigation', () => {
  const shellSource = fs.readFileSync(path.join(root, 'pages/AppShell.ets'), 'utf8')
  const pairingSource = fs.readFileSync(path.join(root, 'pages/PairingPage.ets'), 'utf8')
  assert.match(pairingSource, /onPCProbeSuccess: this\.onPCProbeSuccess/)
  assert.match(shellSource, /private homeConnections: PCHomeConnectionManager/)
  assert.match(shellSource, /const homeVisible = this\.view === 'pairing' && !this\.demoOpen && !this\.demoOpening/)
  assert.match(shellSource, /this\.homeConnections\.sync\(this\.pcComputers, this\.alive && this\.nativeReady && this\.foreground && \(homeVisible \|\| this\.pcPair !== null\)\)/)
  assert.match(shellSource, /this\.homeConnections\.sync\(this\.pcComputers, false\)/)
  assert.match(shellSource, /onPCProbeSuccess: \(pcId: string, _host: string\) => \{ if \(this\.pcComputers\.some[\s\S]*?this\.homeConnections\.probeSucceeded\(pcId\)/)
  assert.match(shellSource, /this\.homeConnections\.suspend\(pc\.pcId\); this\.pcPair = target/)
  assert.match(shellSource, /if \(pcId\) this\.homeConnections\.resume\(pcId\)/)
  assert.match(shellSource, /this\.homeConnections\.remove\(key\)/)
  assert.match(shellSource, /this\.pcComputers = await this\.storage\.saveComputer\(updated\)[\s\S]*?this\.syncHomeConnections\(\)/)
  assert.match(shellSource, /this\.homeConnections\.close\(\)/)
})

// Run the production page's event handlers with native services replaced.
// ArkUI's declarative builders are compiled separately by the SDK build.
function pcPageForTest() {
  const filename = path.join(root, 'pages/PCCatalogPage.ets')
  const logic = fs.readFileSync(filename, 'utf8').split('  @Builder ')[0]
    .replace(/@Component\s+struct SessionStatusIcon[\s\S]*?(?=@Component\s+export struct PCCatalogPage)/, '')
    .replace(/  private renameDialog: CustomDialogController = new CustomDialogController\([\s\S]*?\n  \}\)/, '  private renameDialog = { open() {}, close() {} }')
    .replace('@Component\nexport struct', 'export class').replace(/@StorageProp\([^)]+\) /g, '').replace(/@(State|Prop) /g, '') + '\n}'
  const output = ts.transpileModule(logic, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } })
  const module = { exports: {} }, load = loader()
  vm.runInThisContext('(function(require,module,exports,Scroller){ const NavPathStack = class { pushPathByName() {} pop() {} clear() {} }; const CustomDialogController = class { open() {} close() {} };' + output.outputText + '\n})', { filename })(id => {
    if (id === '../native/speech') return { SpeechDraft: class {} }
    if (id === '@kit.BasicServicesKit') return { deviceInfo: { marketName: 'Test phone' } }
    if (id.startsWith('../components/') || id.startsWith('@kit.') || id === './SessionPage') return {}
    return load(id.slice(3))
  }, module, module.exports, class {})
  const page = new module.exports.PCCatalogPage()
  page.toasts = []
  page.toast = message => page.toasts.push(message)
  page.testLifecycle = load('native/lifecycle').nativeLifecycle
  page.getUIContext = () => ({ animateTo: (_options, update) => update() })
  return page
}

test('PC picker follows server parent paths, drops stale replies, and creates in a new sibling directory', async () => {
  const page = pcPageForTest()
  page.testLifecycle.active(true)
  page.testLifecycle.setAccountAuthorized(true)
  page.ready = page.browseEnabled = page.choosingDirectory = true
  page.invitation = { pcId: 'pc', deviceId: 'device' }
  const requests = []
  page.send = req => new Promise((resolve, reject) => requests.push({ req, resolve, reject }))
  page.open = (directory, sessionId) => { page.opened = { directory, sessionId } }
  page.refresh = async () => {}
  const respond = (path, parent, entries = []) => requests.at(-1).resolve(JSON.stringify({ data: { currentPath: path, parentPath: parent, entries } }))
  const home = page.browse()
  assert.equal(requests[0].req.type, 'browse_directory')
  assert.equal(requests[0].req.directory, undefined)
  respond('/home/me', '/home')
  await home
  const parent = page.browse(page.listing.parentPath)
  assert.equal(requests.at(-1).req.directory, '/home')
  respond('/home', '/', [{ name: 'other', path: '/home/other' }])
  await parent
  const sibling = page.browse(page.listing.entries[0].path)
  respond('/home/other', '/home')
  await sibling
  const bad = page.browse('/unavailable')
  requests.at(-1).reject(new Error('directory_unavailable'))
  await bad
  assert.equal(page.browseFailed, true)
  const old = page.browse('/')
  const stale = requests.at(-1)
  page.leavePicker()
  stale.resolve(JSON.stringify({ data: { currentPath: '/', parentPath: '', entries: [] } }))
  await old
  assert.equal(page.listing, null)
  const jump = page.browse('/home/other')
  respond('/home/other', '/home')
  await jump
  const create = page.create(page.listing.currentPath)
  assert.equal(requests.at(-1).req.directory, '/home/other')
  requests.at(-1).resolve(JSON.stringify({ data: { directory: '/home/other', sessionId: 'new' } }))
  await create
  assert.deepEqual(page.opened, { directory: '/home/other', sessionId: 'new' })
  assert.equal(page.projects[0].sessions[0].sessionId, 'new')
})

test('rescanning the paired PC at a new address reuses its grant and only enables browsing from auth', async () => {
  const page = pcPageForTest()
  const saved = { version: 1, scope: 'pc', pcId: 'desktop', wsUrl: 'ws://old.test/pc',
    code: '', expiresAt: '', deviceId: 'mobile', token: crypto.randomUUID() }
  page.invitation = { version: 1, scope: 'pc', pcId: 'desktop', wsUrl: 'ws://new.test/pc',
    code: 'unused', expiresAt: '2099-01-01T00:00:00Z' }
  page.savedComputers = [saved]
  page.socket = {}
  let savedAgain, request
  page.saveGrant = async grant => { savedAgain = grant }
  page.send = async req => { request = req; return JSON.stringify({ data: { directoryBrowsing: true, modelServices: true, pcName: 'Desktop', pcOS: 'windows' } }) }
  page.refresh = async () => {}
  await page.authenticate(page.socket)
  assert.equal(request.type, 'auth')
  assert.equal(request.deviceId, saved.deviceId)
  assert.equal(request.code, undefined)
  assert.equal(savedAgain.deviceId, saved.deviceId)
  assert.equal(savedAgain.wsUrl, page.invitation.wsUrl)
  assert.equal(page.browseEnabled, true)
  assert.equal(page.modelServicesAvailable, true)
  assert.equal(page.pcOS, 'windows')
  assert.equal(savedAgain.pcOS, 'windows')
  page.send = async () => JSON.stringify({ data: {} })
  await page.authenticate(page.socket)
  assert.equal(page.browseEnabled, false)
  assert.equal(page.modelServicesAvailable, false)
  clearInterval(page.poll)
})

test('initial PC history keeps reading pure-step pages until readable content arrives', async () => {
  const page = pcPageForTest()
  page.ready = true
  page.invitation = { pcId: 'history-loop', deviceId: 'device' }
  page.selected = 'session'
  page.directory = '/work'
  page.toast = () => {}
  const pages = [
    { messages: [{ id: 's1', role: 'assistant', text: '', blocks: [{ id: 'b1', kind: 'tool_use', toolUseId: 't1' }] }], before: 'b1' },
    { messages: [{ id: 'u1', role: 'user', text: 'hello', messageAt: '2026-12-09T06:38:14.000Z' }], before: '' },
  ]
  const requests = []
  page.send = async req => {
    assert.equal(req.type, 'history')
    requests.push({ ...req })
    return JSON.stringify({ data: pages.shift() })
  }
  await page.history(false)
  assert.equal(requests.length, 2)
  assert.equal(requests[1].before, 'b1')
  const messages = page.display.messages
  assert.equal(messages.some(message => message.kind === 'input' && message.text === 'hello'), true)
  assert.equal(page.earlierAvailable, false)
})

test('PC model services report capability, map choices and reject when unavailable', async () => {
  const page = pcPageForTest()
  page.selected = 'session'
  page.directory = '/work'
  const sent = []
  page.send = async req => {
    sent.push(req)
    return JSON.stringify({ data: {
      services: [{ id: 'a', name: 'First', model: 'one' }, { id: 'b', name: 'Second', model: 'two' }],
      selectedId: req.serviceId ?? 'a',
    } })
  }
  page.ready = true
  page.modelServicesAvailable = true
  const list = await page.loadModelServices()
  assert.deepEqual(sent[0], { type: 'model_services', version: 1, requestId: '', sessionId: 'session', directory: '/work' })
  assert.equal(list.services.length, 2)
  assert.equal(list.selectedId, 'a')
  const selected = await page.selectModelService('b')
  assert.equal(sent[1].type, 'select_model_service')
  assert.equal(sent[1].serviceId, 'b')
  assert.equal(selected.selectedId, 'b')
  page.modelServicesAvailable = false
  await assert.rejects(page.loadModelServices(), /模型服务不可用/)
})

test('title suggestions preserve input edited while the host was generating a title', async () => {
  const page = pcPageForTest()
  page.editing = 'session'
  page.editPath = '/project'
  page.editedTitle = 'original'
  let respond
  page.send = req => {
    assert.equal(req.type, 'suggest_title')
    assert.equal(req.sessionId, 'session')
    return new Promise(resolve => { respond = resolve })
  }
  const waiting = page.suggestTitle()
  page.editedTitle = 'my edit'
  respond(JSON.stringify({ type: 'title_suggested', sessionId: 'session', data: 'suggestion' }))
  await waiting
  assert.equal(page.editedTitle, 'my edit')
  assert.equal(page.suggesting, false)
})

test('manual PC pairing asks the host for a six-digit code before opening the input dialog', async () => {
  const listeners = {}
  const socket = {
    on(name, callback) { listeners[name] = callback },
    async connect(url) {
      assert.equal(url, 'ws://192.0.2.1:8766/pc')
      queueMicrotask(() => listeners.open())
      return true
    },
    async send(raw) {
      const request = JSON.parse(raw)
      assert.equal(request.type, 'request_pair_code')
      queueMicrotask(() => listeners.message(null, JSON.stringify({
        version: 1, requestId: request.requestId, data: { pcId: 'pc-test' },
      })))
      return true
    },
    async close() {},
  }
  const { findPairingPC } = loader({ '@kit.NetworkKit': {
    webSocket: { createWebSocket: () => socket },
  } })('native/pcLookup')
  const pc = await findPairingPC('192.0.2.1')
  assert.equal(pc.digits, 6)
  assert.equal(pc.pcId, 'pc-test')
})

test('refresh replaces sessions in an expanded PC directory after a desktop change', async () => {
  const page = pcPageForTest()
  page.ready = true
  page.invitation.pcId = 'catalog-refresh-test'
  page.expanded = ['/work']
  const older = { sessionId: 'a', title: 'first', lastModified: 1 }
  const newer = { sessionId: 'b', title: 'second', lastModified: 2 }
  page.projects = [{ path: '/work', sessions: [newer, older, { ...older, sessionId: 'deleted' }] }]
  const renamed = { ...older, title: 'renamed', status: 'needCheck', lastModified: 3 }
  page.send = async () => JSON.stringify({ data: { directories: [{ path: '/work', sessions: [newer, renamed] }] } })
  await page.refresh()
  assert.deepEqual(page.projects[0].sessions, [renamed, newer])
  assert.deepEqual(page.expanded, ['/work'])
})


test('a manual catalog pull joins the current read and degrades cleanly if that socket fails', async () => {
  const page = pcPageForTest()
  page.testLifecycle.active(true); page.testLifecycle.setAccountAuthorized(true)
  page.mounted = page.ready = true
  let reads = 0, connects = 0, closes = 0, fail
  page.socket = { close: async () => { closes++ } }
  page.connect = () => { connects++ }
  page.send = () => new Promise((_, reject) => { reads++; fail = reject })
  const active = page.refresh(false)
  page.pullCatalog(); page.pullCatalog()
  assert.equal(page.refreshing, true); assert.equal(reads, 1)
  fail(new Error('timeout')); await active
  assert.equal(connects, 0); assert.equal(closes, 1); assert.equal(page.ready, false); assert.equal(page.refreshing, false)
  assert.equal(page.toasts.length, 1)
  page.socket = { close: async () => { closes++ } }; page.ready = true
  const automatic = page.refresh(false)
  fail(new Error('timeout')); await automatic
  assert.equal(connects, 0); assert.equal(closes, 1, 'background polling must not trigger a reconnect loop')
})

test('PC detail and directory browsing require a current Account Kit authorization', async () => {
  const page = pcPageForTest()
  page.testLifecycle.active(true)
  let requested = 0
  page.onRequireAccount = () => { requested++ }
  page.open('/work', 'session', 'title')
  await page.browse()
  assert.equal(requested, 2)
  assert.equal(page.selected, '')
  assert.equal(page.browsing, false)
})

test('PC history previews the first tool page and stops after the second pure-tool page', async () => {
  const page = pcPageForTest()
  page.ready = true
  page.selected = 'pure-tools'
  const limits = []
  page.send = async req => {
    limits.push(req.limit)
    if (limits.length === 2) assert.equal(page.display.messages[0].kind, 'block')
    assert.ok(limits.length <= 2)
    const id = 'step-' + limits.length
    return JSON.stringify({ data: { before: id, messages: [{ id, role: 'assistant', text: '',
      blocks: [{ id, kind: 'thinking', thinking: '' }] }] } })
  }
  await page.history(false)
  assert.deepEqual(limits, [8, 100])
  assert.equal(page.earlierAvailable, true)
})

test('PC title request rejects at five seconds', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const page = pcPageForTest()
  page.socket = { send: async () => true }
  const rejected = assert.rejects(page.send(page.request('suggest_title')), /超时/)
  t.mock.timers.tick(2500)
  await rejected
})

for (const browsing of [false, true]) {
  test(`resuming the ${browsing ? 'directory browser' : 'recent picker'} preserves view while probing and validates on create`, async t => {
    t.mock.timers.enable({ apis: ['setInterval'] })
    const page = pcPageForTest()
    const lifecycle = page.testLifecycle
    lifecycle.active(true); lifecycle.setAccountAuthorized(true)
    page.invitation = { pcId: 'picker', deviceId: 'device', token: crypto.randomUUID() }
    const requests = []
    const listing = { currentPath: '/other', entries: [{ name: 'child', path: '/other/child' }] }
    page.send = async req => {
      requests.push(req.type)
      const data = req.type === 'auth' ? { directoryBrowsing: true } : req.type === 'catalog' ? { directories: [{ path: '/work', sessions: [] }] } :
        req.type === 'browse_directory' ? listing : { directory: req.directory, sessionId: 'new' }
      return JSON.stringify({ data })
    }
    let connected
    page.connect = () => { page.socket = { async close() {} }; connected = page.authenticate(page.socket) }
    page.aboutToAppear()
    await Promise.resolve(); await connected
    assert.deepEqual(requests, ['auth', 'catalog'])
    page.choosingDirectory = true
    if (browsing) await page.browse('/other')
    const before = page.listing
    page.pathInput = '/draft'; page.hiddenDirectories = true
    requests.length = 0
    lifecycle.active(false); lifecycle.active(true)
    assert.equal(page.ready, true, 'background suspend keeps confirmed state until foreground probe settles')
    assert.deepEqual(requests, [])
    lifecycle.setAccountAuthorized(true); await connected
    t.mock.timers.tick(10000)
    assert.deepEqual(requests, ['auth', 'catalog'])
    assert.equal(page.ready, true)
    assert.deepEqual(page.onlinePaths, ['/work'])
    assert.equal(page.listing, before)
    assert.equal(page.pathInput, '/draft'); assert.equal(page.hiddenDirectories, true)
    assert.equal(page.browsing, browsing); assert.equal(page.choosingDirectory, true)
    page.open = (_path, id) => { page.opened = id }
    await page.create(browsing ? '/other' : '/work')
    assert.deepEqual(requests.slice(2, browsing ? 4 : 3), browsing ? ['browse_directory', 'create'] : ['create'])
    assert.equal(page.opened, 'new')
  })
}

test('a removed recent directory cannot create after reconnect; leaving the picker reconciles the list', async () => {
  const page = pcPageForTest()
  page.ready = page.choosingDirectory = true
  page.onlinePaths = ['/old']
  page.stop()
  page.ready = true
  const reads = []
  page.toast = () => {}
  page.send = async req => { reads.push(req.type); return JSON.stringify({ data: { directories: [] } }) }
  await page.create('/old')
  assert.deepEqual(reads, ['catalog'])
  assert.equal(page.choosingDirectory, true)
  page.leavePicker()
  assert.deepEqual(reads, ['catalog', 'catalog'])
  assert.equal(page.choosingDirectory, false)
})

test('backgrounding PC pages keeps the session and picker until authorized reconnect', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const page = pcPageForTest()
  const lifecycle = page.testLifecycle
  lifecycle.active(true)
  lifecycle.setAccountAuthorized(true)
  let connects = 0
  page.connect = () => { connects++ }
  page.aboutToAppear()
  await Promise.resolve()
  const before = connects
  page.selected = 'session'
  page.directory = '/work'
  page.choosingDirectory = true
  page.browsing = true
  page.requestedPath = '/work/child'
  lifecycle.active(false)
  lifecycle.active(true)
  assert.equal(connects, before)
  lifecycle.setAccountAuthorized(true)
  assert.equal(connects, before + 1)
  assert.equal(page.selected, 'session')
  assert.equal(page.directory, '/work')
  assert.equal(page.choosingDirectory, true)
  assert.equal(page.browsing, true)
  assert.equal(page.requestedPath, '/work/child')
})

test('PC detail drops the oldest of eleven previews and retains its draft', () => {
  const page = pcPageForTest()
  page.testLifecycle.active(true)
  page.testLifecycle.setAccountAuthorized(true)
  page.invitation = { pcId: 'pc', deviceId: 'device' }
  page.speech.cancel = async () => {}
  for (let i = 0; i < 11; i++) {
    page.open('/work', 's' + i, 'title')
    page.live.sessionId = 's' + i
    page.changeDraft('draft' + i, [])
    page.back()
  }
  page.open('/work', 's0', 'title')
  assert.notEqual(page.live.sessionId, 's0')
  assert.equal(page.draft.text, 'draft0')
  page.back()
  page.open('/work', 's10', 'title')
  assert.equal(page.live.sessionId, 's10')
})

test('PC foreground and manual reconnect rebuild the socket catalog before history and subscribe', async t => {
  const page = pcPageForTest()
  const lifecycle = page.testLifecycle
  lifecycle.active(true); lifecycle.setAccountAuthorized(true)
  page.invitation = { pcId: 'resume', deviceId: 'device', token: crypto.randomUUID() }
  page.selected = 'session'
  page.directory = '/work'
  const requests = []
  let connected, release
  page.send = async req => {
    requests.push(req.type)
    if (req.type === 'catalog') await new Promise(resolve => { release = resolve })
    if (req.type === 'subscribe') return JSON.stringify({ data: { sessionId: 'session', seq: 1, sessionStatus: 'ready', sessionError: null, queueDepth: 0, queuedRequests: null, turn: { requestId: '', status: 'idle', source: '', message: '', pendingAction: null, error: null } } })
    if (req.type === 'history') return JSON.stringify({ data: { messages: [], before: '' } })
    return JSON.stringify({ data: { directories: [{ path: '/work', sessions: [{ sessionId: 'session' }] }] } })
  }
  page.connect = () => { page.socket = { async close() {} }; connected = page.authenticate(page.socket) }
  page.aboutToAppear()
  t.after(() => { if (release) release(); page.stop(); page.unsubscribeLifecycle() })
  await new Promise(resolve => setImmediate(resolve))
  for (const action of ['initial', 'foreground', 'manual']) {
    if (action === 'foreground') {
      lifecycle.active(false); lifecycle.active(true)
      assert.deepEqual(requests, [])
      lifecycle.setAccountAuthorized(true)
    } else if (action === 'manual') { page.stop(); page.connect() }
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(requests, ['auth', 'catalog'], action)
    release()
    await connected
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(requests, ['auth', 'catalog', 'subscribe', 'history'], action)
    requests.length = 0
  }
})

test('failed and superseded PC catalogs cannot start restoring detail', async () => {
  const page = pcPageForTest()
  page.invitation = { pcId: 'resume', deviceId: 'device', token: crypto.randomUUID() }
  page.selected = 'session'
  page.socket = { async close() {} }
  let restores = 0
  page.loadDetail = () => { restores++ }
  page.send = async req => {
    if (req.type === 'catalog') throw new Error('catalog_unavailable')
    return '{"data":{}}'
  }
  await assert.rejects(page.authenticate(page.socket), /catalog_unavailable/)
  assert.equal(page.ready, false)
  page.send = async req => {
    if (req.type === 'catalog') { page.stop(); page.socket = {} }
    return '{"data":{"directories":[]}}'
  }
  await page.authenticate(page.socket)
  assert.equal(restores, 0)
  assert.equal(page.ready, false)
})

test('PC reconnect shares two seconds across authentication, catalog and detail', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 10000 })
  const page = pcPageForTest()
  page.socket = { send: async () => true }
  page.connectionDeadline = Date.now() + 2000
  t.mock.timers.tick(1400)
  for (const type of ['catalog', 'history', 'subscribe']) {
    const pending = page.send(page.request(type))
    const rejected = assert.rejects(pending, /超时/)
    t.mock.timers.tick(599)
    assert.equal(page.replies.pending.size, 1)
    t.mock.timers.tick(1)
    await rejected
    page.connectionDeadline = Date.now() + 600
  }
})

test('home probes start together, stay silent on success, and report failure on both manual and silent refresh', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const source = fs.readFileSync(path.join(root, 'pages/QuickPairForm.ets'), 'utf8')
  const methods = ['refreshComputers', 'finishPCRefresh', 'testComputer'].map(name => {
    const start = source.indexOf('  private ' + name + '(')
    return source.slice(start, source.indexOf('\n  }', start) + 4)
  })
  const js = ts.transpile('class Home { ' + methods.join('\n') + ' }', { target: ts.ScriptTarget.ES2022 })
  const { TIMEOUT_MESSAGE, OFFLINE_MESSAGE, networkToast } = loader()('protocol/networkTimeout')
  const calls = []
  const messages = []
  const probeSuccesses = []
  const home = vm.runInNewContext(js + '\nnew Home()', {
    promptAction: { showToast: ({ message }) => messages.push(message) },
    setTimeout, clearTimeout, LIST_REFRESH_MS: 1500, NETWORK_TIMEOUT_MS: 1500, TIMEOUT_MESSAGE, OFFLINE_MESSAGE,
    isNetworkOffline: () => false, networkToast,
    http: { createHttp: () => ({ destroy() {} }) },
    lookupPC: host => new Promise((resolve, reject) => calls.push({ resolve: () => resolve({ pcId: host }), reject }))
  })
  home.computerHost = pc => pc.key
  home.onPCProbeSuccess = (key, host) => probeSuccesses.push([key, host])
  home.refreshGeneration = 0
  home.probePending = []
  home.pendingPCs = []
  home.computers = ['a', 'b'].map(key => ({ key, address: key }))
  home.pcProbes = []
  home.refreshComputers()
  assert.equal(calls.length, 2)
  home.refreshComputers()
  calls[0].resolve(); calls[1].resolve(); await Promise.resolve()
  assert.equal(home.pcProbes.length, 0)
  calls[3].resolve(); await Promise.resolve()
  assert.equal(home.refreshing, true)
  calls[2].resolve(); await Promise.resolve()
  assert.equal(home.refreshing, false)
  assert.equal(home.pcProbes.length, 2)
  assert.deepEqual(probeSuccesses, [['b', 'b'], ['a', 'a']])
  assert.equal(messages.length, 0, 'successful refresh must be silent')
  home.refreshComputers()
  calls[4].resolve(); await Promise.resolve()
  t.mock.timers.tick(1499)
  assert.equal(home.refreshing, true)
  t.mock.timers.tick(1)
  assert.equal(home.refreshing, false)
  assert.equal(home.pendingPCs.length, 0)
  calls[5].resolve(); await Promise.resolve()
  assert.equal(home.pcProbes.length, 1)
  assert.equal(home.pcProbes[0].key, 'a')
  // Partial success (1 succeeded, 1 timed out): stay silent so status icons communicate per-PC state.
  assert.equal(messages.length, 0)
  // Manual refresh where ALL PCs fail shows 1 Toast.
  home.refreshComputers()
  t.mock.timers.tick(1500)
  assert.equal(messages.length, 1)
  assert.equal(messages[0], TIMEOUT_MESSAGE)
  // Silent foreground refresh keeps refreshing=false and pendingPCs=[] (no yellow flash),
  // stays silent on success, and STILL shows 1 Toast when ALL probes fail.
  home.refreshComputers(false)
  assert.equal(home.refreshing, false)
  assert.equal(home.pendingPCs.length, 0)
  calls[8].resolve(); calls[9].resolve(); await Promise.resolve()
  assert.equal(messages.length, 1)
  home.refreshComputers(false)
  assert.equal(home.refreshing, false)
  assert.equal(home.pendingPCs.length, 0)
  t.mock.timers.tick(1500)
  assert.equal(messages.length, 2)
  assert.equal(messages[1], TIMEOUT_MESSAGE)
})

test('offline catalog pull stops at 1.5 seconds even when a connection is already pending', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const page = pcPageForTest()
  page.testLifecycle.active(true); page.testLifecycle.setAccountAuthorized(true)
  page.mounted = true
  page.socket = { close: async () => {} }
  page.connect = () => {}
  page.refreshing = true
  page.pullCatalog()
  t.mock.timers.tick(2499)
  assert.equal(page.refreshing, true)
  t.mock.timers.tick(1)
  assert.equal(page.refreshing, false)
  assert.equal(page.toasts.length, 1)
  assert.equal(page.toasts[0], '连接超时，请检查网络、VPN 或电脑服务')
  assert.equal(page.manualRefreshPending, false)
})

test('HTTP timeout covers the whole request even if the native client never resolves', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { withinNetworkTimeout } = loader()('protocol/networkTimeout')
  let completed = false
  const result = withinNetworkTimeout(new Promise(() => {})).finally(() => { completed = true })
  const rejected = assert.rejects(result, /超时/)
  t.mock.timers.tick(2499)
  await Promise.resolve()
  assert.equal(completed, false)
  t.mock.timers.tick(1)
  await rejected
})

test('catalog failure interrupts cached active rows until an identical successful refresh', async () => {
  const page = pcPageForTest()
  page.testLifecycle.active(true); page.testLifecycle.setAccountAuthorized(true)
  page.mounted = page.ready = true
  page.socket = {}
  page.invitation = { pcId: 'pc' }
  const sessions = ['processing', 'need_check', 'complete'].map(status => ({ sessionId: status, status }))
  const success = async () => JSON.stringify({ data: { directories: [{ path: '/work', sessions }] } })
  const { visibleSessionStatus } = loader()('session/pcCatalog')
  const statuses = () => sessions.map(({ sessionId }) => {
    const item = page.projects[0].sessions.find(row => row.sessionId === sessionId)
    return visibleSessionStatus(item.status, page.isProjectSynced('/work'))
  })
  page.send = success
  await page.refresh(false)
  assert.deepEqual(statuses(), ['processing', 'needCheck', 'complete'])
  for (const fail of [async () => { throw new Error('timeout') }, async () => '{"data":{}}']) {
    page.send = fail
    await page.refresh(false)
    assert.equal(page.ready, true)
    assert.deepEqual(statuses(), ['interrupted', 'interrupted', 'complete'])
  }
  page.send = success
  await page.refresh(false)
  assert.deepEqual(statuses(), ['processing', 'needCheck', 'complete'])
})

test('a stalled online catalog pull ends at 2.5s without waiting for background reconnection', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const page = pcPageForTest()
  page.testLifecycle.active(true); page.testLifecycle.setAccountAuthorized(true)
  page.mounted = page.ready = true
  page.socket = { close: async () => {} }
  page.send = () => new Promise(() => {})
  let attempts = 0
  page.connect = () => { attempts++ }
  page.pullCatalog()
  t.mock.timers.tick(2500)
  assert.equal(page.refreshing, false)
  assert.equal(page.manualRefreshPending, false)
  assert.equal(page.ready, false)
  assert.equal(attempts, 0)
  assert.deepEqual(page.toasts, ['连接超时，请检查网络、VPN 或电脑服务'])
})

test('catalog pull is silent on success, hides unknown remote errors and never swallows repeated failures', async () => {
  const page = pcPageForTest()
  page.testLifecycle.active(true); page.testLifecycle.setAccountAuthorized(true)
  page.mounted = page.ready = true
  page.socket = { close: async () => {} }
  page.invitation = { pcId: 'pc' }
  page.send = async () => JSON.stringify({ data: { directories: [] } })
  page.pullCatalog()
  await new Promise(resolve => setImmediate(resolve))
  await page.refresh(false)
  assert.deepEqual(page.toasts, [])
  page.connect = () => {}
  page.send = async () => { throw new Error('private response') }
  page.pullCatalog()
  await new Promise(resolve => setImmediate(resolve))
  page.reportConnection('连接失败')
  assert.equal(page.toasts.length, 2)
  assert.match(page.toasts[0], /刷新失败/)
  assert.doesNotMatch(page.toasts[0], /private/)
  assert.match(page.toasts[1], /连接电脑失败/)
})

test('repeated offline foreground wake-ups each show one timeout toast within 2.5s wake budget', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 10000 })
  const page = pcPageForTest()
  const lifecycle = page.testLifecycle
  lifecycle.active(true); lifecycle.setAccountAuthorized(true)
  page.invitation = { pcId: 'pc', wsUrl: 'ws://pc.test:8766/pc' }
  let initialDone = false
  page.connect = (deadline, silent) => {
    page.silentAttempt = silent
    page.socket = { close: async () => {} }
    if (!initialDone) { initialDone = true; page.ready = true; return }
    page.retry = setTimeout(() => {
      page.reportConnection('连接超时，请检查网络、VPN 或电脑服务')
      page.stop()
    }, Math.max(0, deadline - Date.now()))
  }
  page.aboutToAppear()
  await Promise.resolve()
  assert.equal(page.ready, true)
  lifecycle.active(false); lifecycle.active(true); lifecycle.setAccountAuthorized(true)
  assert.equal(page.ready, true)
  t.mock.timers.tick(2999)
  assert.equal(page.toasts.length, 0)
  t.mock.timers.tick(1)
  assert.equal(page.ready, false)
  assert.equal(page.toasts.length, 1)
  assert.equal(page.toasts[0], '连接超时，请检查网络、VPN 或电脑服务')
  // Second offline wake-up must ALSO show a Toast (never suppressed by previous failure).
  lifecycle.active(false); lifecycle.active(true); lifecycle.setAccountAuthorized(true)
  t.mock.timers.tick(3000)
  assert.equal(page.toasts.length, 2)
  assert.equal(page.toasts[1], '连接超时，请检查网络、VPN 或电脑服务')
  clearInterval(page.catalogTimer)
  clearInterval(page.heartbeatTimer)
})

test('structured debugLog records diagnostics without leaking secrets and SessionStatusIcon animates both busy states', () => {
  const { debugLog } = loader()('debug/log')
  debugLog.clear()
  debugLog.connection(1, 'ws://pc.test:8766/pc?token=secret-token', 'catalog', 1502, 'connect_timeout', 1500, '', 's1', {
    timeoutMs: 1500, online: true, closeCode: 1006, reason: '等待电脑响应超时'
  })
  const output = debugLog.text()
  assert.match(output, /阶段=catalog/)
  assert.match(output, /耗时=1502ms/)
  assert.match(output, /等待上限=1500ms/)
  assert.match(output, /\[网络\]: 在线/)
  assert.match(output, /\[关闭码\]: 1006/)
  assert.match(output, /\[原因\]: 等待电脑响应超时/)
  assert.doesNotMatch(output, /secret-token/)
  const pageSource = fs.readFileSync(path.join(root, 'pages/PCCatalogPage.ets'), 'utf8')
  assert.match(pageSource, /this\.status !== 'processing' && this\.status !== 'needCheck'/)
})

test('buildPCWsUrl formats edited PC addresses offline without probing and storage overwrites pcId in place', () => {
  const { buildPCWsUrl } = loader()('native/pcLookup')
  assert.equal(buildPCWsUrl('ws://192.0.2.10:8766/pc', '192.0.2.20'), 'ws://192.0.2.20:8766/pc')
  assert.equal(buildPCWsUrl('ws://192.0.2.10:8766/pc', '192.0.2.20:9999'), 'ws://192.0.2.20:9999/pc')
  assert.equal(buildPCWsUrl('wss://192.0.2.10:8766/pc', '192.0.2.20'), 'wss://192.0.2.20:8766/pc')
  assert.equal(buildPCWsUrl('ws://192.0.2.10:8766/pc', '[::1]'), 'ws://[::1]:8766/pc')
  assert.throws(() => buildPCWsUrl('ws://192.0.2.10:8766/pc', 'bad host'), /有效/)
  const shellSource = fs.readFileSync(path.join(root, 'pages/AppShell.ets'), 'utf8')
  assert.doesNotMatch(shellSource, /verifyPCAddress\(/)
  assert.match(shellSource, /buildPCWsUrl\(pc\.wsUrl, profile\.ip\)/)
  assert.match(shellSource, /item\.key === result\.grant\.pcId \? \{ key: item\.key, name: item\.name, ip: authority \}/)
})

test('DebugPanel back and right-swipe closes only the panel without navigating underlying pages', () => {
  const shellSource = fs.readFileSync(path.join(root, 'pages/AppShell.ets'), 'utf8')
  const pcSource = fs.readFileSync(path.join(root, 'pages/PCCatalogPage.ets'), 'utf8')
  const debugBackIndex = shellSource.indexOf('if (this.debugOpen) { this.debugOpen = false; return true }')
  const pcBackIndex = shellSource.indexOf('if (this.pcPair !== null)')
  assert.ok(debugBackIndex > 0 && pcBackIndex > 0 && debugBackIndex < pcBackIndex, 'debugOpen must take priority over pcPair in onBack')
  assert.match(shellSource, /\.enabled\(!this\.debugOpen\)\s*\n\s*\.hitTestBehavior\(this\.debugOpen \? HitTestMode\.None : HitTestMode\.Default\)/)
  assert.match(pcSource, /\.onBackPressed\(\(\) => \{\s*\n\s*if \(nativeLifecycle\.debugBack\?\.\(\)\) return true/)
})

test('openDetail subscribes before history and wake check hands off stalled sockets after 600ms without error toast', async t => {
  const page = pcPageForTest()
  page.testLifecycle.active(true); page.testLifecycle.setAccountAuthorized(true)
  page.mounted = page.ready = true
  page.invitation = { pcId: 'pc', wsUrl: 'ws://pc.test:8766/pc' }
  page.directory = '/project'
  page.selected = 's1'
  const order = []
  page.send = async (req) => {
    order.push(req.type)
    if (req.type === 'subscribe') {
      return JSON.stringify({ data: { sessionId: 's1', seq: 1, sessionStatus: 'ready', sessionError: null, queueDepth: 0, queuedRequests: null, turn: { requestId: '', status: 'idle', source: '', message: '', pendingAction: null, error: null } } })
    }
    return JSON.stringify({ data: { messages: [], before: '' } })
  }
  await page.openDetail(page.generation)
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(order, ['subscribe', 'history'])

  // Silent background history refresh suppresses toast on failure
  page.send = async () => { throw new Error('电脑请求超时') }
  await page.readHistory(false, false, true)
  assert.deepEqual(page.toasts, [])

  // Half-open wake check hands off silently instead of showing error toast
  let handedOffDeadline = 0
  let closed = false
  page.socket = { close: async () => { closed = true } }
  page.connect = (deadline, silent) => { if (silent) handedOffDeadline = deadline }
  page.refresh = async () => { throw new Error('电脑请求超时') }
  const wakeDeadline = Date.now() + 3000
  await page.checkConnection(wakeDeadline, true)
  assert.equal(closed, true)
  assert.equal(handedOffDeadline, wakeDeadline)
  assert.deepEqual(page.toasts, [])
})

test('Harmony 12-17 parity: single-select auto-advance, right-aligned AI disclaimer, silent model preload, and event-driven home probes', () => {
  const pendingSource = fs.readFileSync(path.join(root, 'components/PendingSummary.ets'), 'utf8')
  const listSource = fs.readFileSync(path.join(root, 'components/MessageList.ets'), 'utf8')
  const sessionSource = fs.readFileSync(path.join(root, 'pages/SessionPage.ets'), 'utf8')
  const pairSource = fs.readFileSync(path.join(root, 'pages/QuickPairForm.ets'), 'utf8')
  assert.match(pendingSource, /this\.current < ask\.questions\.length - 1/)
  assert.doesNotMatch(pendingSource, /Text\(question\.question\)\.copyOption/)
  assert.doesNotMatch(listSource, /if \(index === 0\)\s*\{\s*Text\('内容均由AI生成，仅供参考'\)/)
  assert.match(listSource, /Text\('内容均由AI生成，仅供参考'\)\.fontSize\(fontCaption\(this\.baseFont\)\)\.fontColor\(\$r\('app\.color\.text_secondary'\)\)\.maxLines\(1\)\.flexShrink\(0\)/)
  assert.match(listSource, /Text\(this\.replyModelDetails\(message\)\)[\s\S]*?\.flexShrink\(1\)/)
  assert.match(listSource, /this\.messageTime\(message\.messageAt\)[\s\S]*?\.flexShrink\(0\)/)
  assert.match(sessionSource, /if \(this\.modelsOpen\) promptAction\.showToast/)
  assert.doesNotMatch(pairSource, /HOME_POLL_INTERVAL_MS|pollTimer|this\.refreshComputers\(false, true\)/)
  assert.match(pairSource, /\.onAppear\(\(\) => this\.refreshOnEntry\(\)\)/)
  assert.match(pairSource, /else this\.refreshOnEntry\(\)/)
  assert.match(pairSource, /onRefreshing\(\(\) =>/)
  assert.match(pairSource, /if \(reachable\) this\.onPCProbeSuccess\(computer\.key, host\)/)
})

test('decodePCSnapshot tolerates long sessionTitle, multiline titleSummary, and extra host fields like iOS', () => {
  const { decodePCSnapshot } = loader()('protocol/decode')
  const snap = decodePCSnapshot({
    sessionId: '1fa86192-b6e4-43f2-aef0-2093037c6619',
    sessionStatus: 'ready',
    sessionError: null,
    seq: 42,
    queueDepth: 0,
    queuedRequests: null,
    sessionTitle: '请用 AskUserQuestion 一次性问我 3 个问题：' + '超长标题'.repeat(30),
    extraHostField: 'future-compatible',
    turn: {
      status: 'completed',
      requestId: 'req-1',
      source: 'terminal',
      message: '写入操作没有执行成功',
      error: null,
      pendingAction: null,
      display: {
        truncated: false,
        items: [
          { block: { id: 'b1', kind: 'tool_use', toolUseId: 'tu-1', toolClass: 'builtin', toolName: 'Bash', titleSummary: 'printf "hello\\nworld"\necho ok', detailAvailable: true } },
          { text: '写入操作没有执行成功', model: 'deepseek-v4.1-flash-1214', provider: 'deepseek', messageAt: '2026-12-17T16:16:00+08:00' },
        ],
      },
    },
  })
  assert.equal(snap.sessionId, '1fa86192-b6e4-43f2-aef0-2093037c6619')
  assert.equal(snap.seq, 42)
  assert.equal(snap.turn.display.items.length, 2)
  assert.equal(snap.turn.display.items[0].block.toolName, 'Bash')
  assert.equal(snap.turn.display.items[1].text, '写入操作没有执行成功')
})

test('drawer accepts the grabber and title row, leaving content scrolling alone', () => {
  const { startsOnDrawerHeader } = loader()('ui/drawerDrag')
  for (const y of [0, 10, 32, 64]) assert.equal(startsOnDrawerHeader(y), true)
  for (const y of [-1, 65, 160]) assert.equal(startsOnDrawerHeader(y), false)
})

test('drawer consumes expanded height before allowing a downward dismissal', () => {
  const { drawerDestination } = loader()('ui/drawerDrag')
  assert.equal(drawerDestination(-55, false, 0), 'collapse')
  assert.equal(drawerDestination(-56, false, 0), 'expand')
  assert.equal(drawerDestination(30, true, 320), 'expand')
  assert.equal(drawerDestination(100, true, 320), 'collapse')
  assert.equal(drawerDestination(391, true, 320), 'collapse')
  assert.equal(drawerDestination(392, true, 320), 'dismiss')
  assert.equal(drawerDestination(72, false, 0), 'dismiss')
})

test('PC notification opens only a unique waiting session after authentication', async () => {
  for (const count of [0, 1, 2]) {
    const page = pcPageForTest()
    page.testLifecycle.active(true)
    page.testLifecycle.setAccountAuthorized(true)
    page.invitation = { pcId: 'notice' + count, deviceId: 'device', token: crypto.randomUUID() }
    page.pendingNotice = true
    page.mounted = true
    page.socket = {}
    const sessions = Array.from({ length: count }, (_, i) => ({ sessionId: 's' + i, title: 'question', status: 'needCheck', lastModified: 5 }))
    page.send = async () => JSON.stringify({ data: { directories: [{ path: '/work', sessions }] } })
    const opened = []
    page.open = (path, id) => opened.push([path, id])
    await page.authenticate(page.socket)
    assert.deepEqual(opened, count === 1 ? [['/work', 's0']] : [])
    assert.equal(page.pendingNotice, false)
  }
})
