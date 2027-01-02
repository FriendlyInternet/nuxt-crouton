// block-compile.test.mjs — how block-compile.mjs (#6134) composes parse, template and script compile,
// and when its CLI exits 0 or 1. Bare Node: the "Node checks" CI job runs every scripts/**/*.test.mjs
// with NO install, so this file never imports @vue/compiler-sfc; the compiler is injected (a stand-in
// here). The REAL compiler on real broken files, and the real CLI, are covered by
// scripts/eval-golden-block-compile.deps-test.mjs (run by the job that installs packages).
// Run: node --test scripts/eval-golden/block-compile.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compileErrors, main, BLOCK_ID, TYPE_LOOKUP_MESSAGES } from './block-compile.mjs'

const tmp = () => mkdtempSync(join(tmpdir(), 'eg-block-compile-'))

/** A stand-in for @vue/compiler-sfc: `script` adds a <script setup>, `scriptThrows` is compileScript's throw. */
function mockCompiler({ parseErrs = [], template = '<div />', tmplErrs = [], script = true, scriptThrows = null } = {}) {
  const calls = { compileScript: [] }
  return {
    calls,
    parse() {
      return { descriptor: { template: template == null ? null : { content: template }, script: null, scriptSetup: script ? { content: 'x' } : null }, errors: parseErrs.map((m) => ({ message: m })) }
    },
    compileTemplate() { return { errors: tmplErrs.map((m) => ({ message: m })) } },
    compileScript(descriptor, opts) {
      calls.compileScript.push(opts)
      if (scriptThrows) throw new Error(scriptThrows)
      return { content: '' }
    },
  }
}

// covers: T5
test('a script compile throw is an error; each type-lookup message is propsNotChecked instead', () => {
  const c = mockCompiler({ scriptThrows: '[vue/compiler-sfc] Unexpected token (3:0)' })
  assert.deepEqual(compileErrors('src', 'a.vue', c), { errors: ['[vue/compiler-sfc] Unexpected token (3:0)'], propsNotChecked: false })
  assert.deepEqual(c.calls.compileScript, [{ id: BLOCK_ID }])
  assert.deepEqual(TYPE_LOOKUP_MESSAGES, ['No fs option provided to `compileScript`', 'Unresolvable type reference', 'Failed to resolve'])
  for (const m of ['[@vue/compiler-sfc] No fs option provided to `compileScript` in non-Node environment.', '[@vue/compiler-sfc] Unresolvable type reference or unsupported built-in utility type', '[@vue/compiler-sfc] Failed to resolve extends base type.']) {
    assert.deepEqual(compileErrors('src', 'a.vue', mockCompiler({ scriptThrows: m })), { errors: [], propsNotChecked: true }, m)
  }
})

// covers: T5
test('no script block → compileScript is not called; parse or template errors come first', () => {
  const noScript = mockCompiler({ script: false })
  assert.deepEqual(compileErrors('src', 'a.vue', noScript), { errors: [], propsNotChecked: false })
  assert.equal(noScript.calls.compileScript.length, 0)
  const tmpl = mockCompiler({ tmplErrs: ['Element is missing end tag.'], scriptThrows: 'never reached' })
  assert.deepEqual(compileErrors('src', 'a.vue', tmpl), { errors: ['Element is missing end tag.'], propsNotChecked: false })
  assert.equal(tmpl.calls.compileScript.length, 0)
})

// covers: T5 — the CLI path with an injected compiler: exit 0 on anything the model's file causes
test('main exits 0 and writes errors for a missing file or a broken script; 1 only for our own faults', async () => {
  const d = tmp()
  const out = join(d, 'c.json')
  assert.equal(await main([join(d, 'absent.vue'), '--out', out], { importCompiler: async () => mockCompiler() }), 0)
  assert.equal(JSON.parse(readFileSync(out, 'utf8')).errors.length, 1)
  const f = join(d, 'b.vue')
  writeFileSync(f, '<script setup lang="ts">x</script>')
  assert.equal(await main([f, '--out', out], { importCompiler: async () => mockCompiler({ scriptThrows: 'Unexpected token' }) }), 0)
  assert.deepEqual(JSON.parse(readFileSync(out, 'utf8')), { errors: ['Unexpected token'], propsNotChecked: false })
  // a compiler whose parse itself throws still gives exit 0 and an entry
  const throwing = { ...mockCompiler(), parse() { throw new Error('parse boom') } }
  assert.equal(await main([f, '--out', out], { importCompiler: async () => throwing }), 0)
  assert.equal(JSON.parse(readFileSync(out, 'utf8')).errors.length, 1)
  // ours: no --out, no file argument, a missing --out folder, a compiler that does not load
  assert.equal(await main([f], { importCompiler: async () => mockCompiler() }), 1)
  assert.equal(await main(['--out', out], { importCompiler: async () => mockCompiler() }), 1)
  assert.equal(await main([f, '--out', join(d, 'no-dir', 'c.json')], { importCompiler: async () => mockCompiler() }), 1)
  const fresh = join(d, 'fresh.json')
  assert.equal(await main([f, '--out', fresh], { importCompiler: async () => { throw new Error('gone') } }), 1)
  assert.equal(existsSync(fresh), false)
})
