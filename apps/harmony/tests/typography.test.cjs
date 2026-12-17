const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('../../mobile/node_modules/typescript')

const source = fs.readFileSync(
  path.resolve(__dirname, '../entry/src/main/ets/ui/typography.ets'),
  'utf8',
)
const transpiled = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
})
const mod = { exports: {} }
vm.runInNewContext(transpiled.outputText, { module: mod, exports: mod.exports })
const typography = mod.exports

assert.equal(typography.clampBaseFontSize(10), 13)
assert.equal(typography.clampBaseFontSize(13), 13)
assert.equal(typography.clampBaseFontSize(16), 16)
assert.equal(typography.clampBaseFontSize(20), 20)
assert.equal(typography.clampBaseFontSize(34), 20)
assert.equal(typography.clampBaseFontSize(Number.NaN), 16)
assert.equal(typography.clampBaseFontSize(0), 16)

assert.equal(typography.baseFontSizeFromScale(undefined), 16)
assert.equal(typography.baseFontSizeFromScale(1.0), 16)
assert.equal(typography.baseFontSizeFromScale(0.85), 14)
assert.equal(typography.baseFontSizeFromScale(0.7), 13)
assert.equal(typography.baseFontSizeFromScale(1.15), 18)
assert.equal(typography.baseFontSizeFromScale(1.45), 20)
assert.equal(typography.baseFontSizeFromScale(3.2), 20)

assert.equal(typography.fontH1(16), '20vp')
assert.equal(typography.fontH2(16), '18vp')
assert.equal(typography.fontTab(16), '17vp')
assert.equal(typography.fontBase(16), '16vp')
assert.equal(typography.fontSub(16), '15vp')
assert.equal(typography.fontCaption(16), '14vp')
assert.equal(typography.fontScaled(16, -2, 1.5), '21vp')
assert.equal(typography.iconSize(16, 1.05), 17)

console.log('Harmony typography test passed.')
