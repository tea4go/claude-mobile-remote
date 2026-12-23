const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('../../mobile/node_modules/typescript')

test('快速复制按点击顺序写入，失败后仍可继续复制', async () => {
  const writes = []
  const pending = []
  const notices = []
  const pasteboard = {
    MIMETYPE_TEXT_PLAIN: 'text/plain',
    createData: (_type, text) => text,
    getSystemPasteboard: () => ({ setData: text => {
      writes.push(text)
      return new Promise((resolve, reject) => pending.push({ resolve, reject }))
    } }),
  }
  const source = fs.readFileSync(path.join(__dirname, '../entry/src/main/ets/native/clipboard.ets'), 'utf8')
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText
  const exports = {}
  vm.runInNewContext(output, { exports, require: name => name === '@kit.BasicServicesKit' ? { pasteboard } : { promptAction: { showToast: notice => notices.push(notice.message) } } })
  const first = exports.copyVisibleText('first')
  const second = exports.copyVisibleText('second')
  await Promise.resolve()
  assert.deepEqual(writes, ['first'])
  pending[0].reject(new Error('failed'))
  await first
  await Promise.resolve()
  assert.deepEqual(writes, ['first', 'second'])
  pending[1].resolve()
  await second
  assert.deepEqual(notices, ['复制失败，请重试', '已复制'])
})
