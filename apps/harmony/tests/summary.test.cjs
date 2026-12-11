const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('../../mobile/node_modules/typescript')
const root = path.resolve(__dirname, '../entry/src/main/ets')
const ui = fs.readFileSync(path.join(root, 'components/MessageList.ets'), 'utf8')
function compile(source) {
  const { outputText, diagnostics } = ts.transpileModule(source, { reportDiagnostics: true,
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } })
  assert.equal(diagnostics.length, 0)
  const exports = {}
  new Function('exports', 'require', outputText)(exports, () => ({}))
  return exports
}
const { processTitle } = compile(ui.slice(0, ui.indexOf('@Component')) + '\nexport { processTitle }')
const use = (id, name, extra = {}) => ({ kind: 'block', requestId: 'turn',
  block: { id, kind: 'tool_use', toolUseId: id, toolClass: 'builtin', toolName: name, mcpServer: '', ...extra } })
const result = (id, isError) => ({ kind: 'block', requestId: 'turn', block: { id: 'r-' + id, kind: 'tool_result', toolUseId: id, isError } })
const thinking = { kind: 'block', requestId: 'turn', block: { id: 'think', kind: 'thinking', thinking: '想法' } }
const group = blocks => ({ kind: 'activity', requestId: 'turn', blocks })

test('process title matches PC tool, command, file and failure counts', () => {
  assert.equal(processTitle(group([
    use('t1', 'Bash'), result('t1', false),
    use('t2', 'Read'), result('t2', false),
    use('t3', 'Bash'), result('t3', true),
    use('t4', 'Edit', { preview: '/src/a.ts\n@@' }), result('t4', false),
    use('t5', 'Edit', { titleSummary: '/src/a.ts' }), result('t5', false),
    use('t6', 'Write', { preview: '/src/b.ts' }),
  ])), '执行过程 · 6 次工具调用 · 2 个命令 · 改动 1 个文件 · 1 个失败')
})

test('process title stays plain without tool statistics and keeps thinking out of the counts', () => {
  assert.equal(processTitle(group([thinking])), '执行过程')
  assert.equal(processTitle(group([thinking, use('t1', 'Bash')])), '执行过程 · 1 次工具调用 · 1 个命令')
  assert.equal(processTitle(group([use('t1', 'Edit', { preview: '/x' }), result('t1', false)])), '执行过程 · 1 次工具调用 · 改动 1 个文件')
})
