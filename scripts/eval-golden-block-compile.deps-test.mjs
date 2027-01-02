// eval-golden-block-compile.deps-test.mjs — does the block-new compile check catch a broken component,
// and never fail the score job on one? (#6134) Uses the REAL @vue/compiler-sfc and runs the real CLI
// (scripts/eval-golden/block-compile.mjs), the way eval-golden.yml's score job runs it.
//
// It is a *.deps-test.mjs because it needs installed packages (@vue/compiler-sfc): the bare-Node job
// runs every scripts/**/*.test.mjs with no install. CI runs it in the prepare job ("Run
// scripts/*.deps-test.mjs"). The mock-compiler cases live in scripts/eval-golden/block-compile.test.mjs.
//
//   node --test scripts/eval-golden-block-compile.deps-test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as compiler from '@vue/compiler-sfc'
import { compileErrors, main, TYPE_LOOKUP_MESSAGES } from './eval-golden/block-compile.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const CLI = join(HERE, 'eval-golden', 'block-compile.mjs')
const tmp = () => mkdtempSync(join(tmpdir(), 'eg-block-compile-'))
const F = 'LocationsDirectory.global.vue'

const GOOD = `<script setup lang="ts">
const props = defineProps<{ variant?: 'widget' | 'full' }>()
const rows = computed(() => [])
</script>
<template><div :data-variant="props.variant"><p v-for="r in rows" :key="r" data-row>{{ r }}</p></div></template>
`
const BROKEN_SCRIPT = `<script setup lang="ts">
const props = defineProps<{ variant?: string }>()
function open( {
</script>
<template><div /></template>
`
const TEMPLATE_ONLY = '<template><div class="p-2">Locations</div></template>\n'
const BROKEN_TEMPLATE = '<template><div><p>{{ oops </p></div></template>\n'
const IMPORTED = `<script setup lang="ts">
import type { BlockProps } from './types'
const props = defineProps<BlockProps>()
</script>
<template><div /></template>
`
const EXTENDS_IMPORTED = `<script setup lang="ts">
import type { Base } from './types'
interface Props extends Base { limit?: number }
const props = withDefaults(defineProps<Props>(), { limit: 10 })
</script>
<template><div /></template>
`
const IMPORTED_BROKEN = IMPORTED.replace('</script>', 'const x = {\n</script>')

// covers: T5
test('a broken <script setup lang="ts"> is an error; parse() alone reports none for it', () => {
  assert.deepEqual(compiler.parse(BROKEN_SCRIPT, { filename: F }).errors, [])
  const r = compileErrors(BROKEN_SCRIPT, F, compiler)
  assert.equal(r.errors.length, 1)
  assert.match(r.errors[0], /Unexpected token/)
  assert.equal(r.propsNotChecked, false)
})

// covers: T5
test('a template-only file and a valid script give no error; a broken template gives one', () => {
  assert.deepEqual(compileErrors(TEMPLATE_ONLY, F, compiler), { errors: [], propsNotChecked: false })
  assert.deepEqual(compileErrors(GOOD, F, compiler), { errors: [], propsNotChecked: false })
  assert.ok(compileErrors(BROKEN_TEMPLATE, F, compiler).errors.length >= 1)
})

// covers: T5
test('an imported props type is not an error but propsNotChecked; a syntax error next to it still is', () => {
  assert.equal(TYPE_LOOKUP_MESSAGES.length, 3)
  assert.deepEqual(compileErrors(IMPORTED, F, compiler), { errors: [], propsNotChecked: true })
  assert.deepEqual(compileErrors(EXTENDS_IMPORTED, F, compiler), { errors: [], propsNotChecked: true })
  const r = compileErrors(IMPORTED_BROKEN, F, compiler)
  assert.equal(r.errors.length, 1)
  assert.match(r.errors[0], /Unexpected token/)
  assert.equal(r.propsNotChecked, false)
})

/** The CLI on one source (or a path that does not exist): exit code, stdout and the --out JSON. */
function cli(source, { missing = false } = {}) {
  const d = tmp()
  const file = join(d, F)
  if (!missing) writeFileSync(file, source)
  const out = join(d, 'compile.json')
  const r = spawnSync(process.execPath, [CLI, file, '--out', out], { encoding: 'utf8' })
  return { ...r, json: existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : null }
}

// covers: T5 — the score job runs bash -e: the model's file never makes this step red
test('the CLI exits 0 and writes errors for a broken script, a broken template and a missing file', () => {
  for (const [what, r] of [['broken script', cli(BROKEN_SCRIPT)], ['broken template', cli(BROKEN_TEMPLATE)], ['missing file', cli('', { missing: true })]]) {
    assert.equal(r.status, 0, `${what}: ${r.stderr}`)
    assert.ok(r.json && r.json.errors.length >= 1, `${what}: ${JSON.stringify(r.json)}`)
  }
  const good = cli(GOOD)
  assert.equal(good.status, 0, good.stderr)
  assert.deepEqual(good.json, { errors: [], propsNotChecked: false })
  const imported = cli(IMPORTED)
  assert.deepEqual(imported.json, { errors: [], propsNotChecked: true })
  assert.match(imported.stdout, /props type not checked/)
})

// covers: T5 — only our own faults exit 1
test('the CLI exits 1 for a missing --out, a missing --out folder, or a compiler that does not load', async () => {
  const d = tmp()
  const file = join(d, F)
  writeFileSync(file, GOOD)
  assert.equal(spawnSync(process.execPath, [CLI, file], { encoding: 'utf8' }).status, 1)
  assert.equal(spawnSync(process.execPath, [CLI, '--out', join(d, 'c.json')], { encoding: 'utf8' }).status, 1)
  assert.equal(spawnSync(process.execPath, [CLI, file, '--out', join(d, 'no-dir', 'c.json')], { encoding: 'utf8' }).status, 1)
  assert.equal(await main([file, '--out', join(d, 'c.json')], { importCompiler: async () => { throw new Error('gone') } }), 1)
  assert.equal(existsSync(join(d, 'c.json')), false)
})
