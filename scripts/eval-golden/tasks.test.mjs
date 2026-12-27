// tasks.test.mjs — WS6b.3 (#885), hardened in #5733: every task FAILs when the model
// did nothing, and PASSes on a correct result. Run: `node --test scripts/eval-golden/tasks.test.mjs`.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, cpSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { GOLDEN_TASKS, getTask, SMALL_CRUD_FILES } from './tasks.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const FIXTURE = join(ROOT, 'fixtures/minimal')
let tmp
let n = 0

before(() => { tmp = mkdtempSync(join(tmpdir(), 'golden-eval-')) })
after(() => { rmSync(tmp, { recursive: true, force: true }) })

const scratch = (name) => join(tmp, `${name}-${n++}`)

function writeJson(name, data) {
  const p = scratch(name) + '.json'
  writeFileSync(p, JSON.stringify(data))
  return p
}
const greenReport = () => writeJson('green', { stats: { expected: 5, unexpected: 0 } })

/** Copies only the three files the small-crud check reads; options add `notes` to each. */
function fixtureCopy({ schema = false, columns = false, form = false } = {}) {
  const dir = scratch('fixture')
  for (const rel of Object.values(SMALL_CRUD_FILES)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true })
    cpSync(join(FIXTURE, rel), join(dir, rel))
  }
  if (schema) {
    const p = join(dir, SMALL_CRUD_FILES.schema)
    const json = JSON.parse(readFileSync(p, 'utf8'))
    json.notes = { type: 'text' }
    writeFileSync(p, JSON.stringify(json, null, 2))
  }
  if (columns) {
    const p = join(dir, SMALL_CRUD_FILES.composable)
    const text = readFileSync(p, 'utf8').replace(
      "{ accessorKey: 'done', header: 'Done' }",
      "{ accessorKey: 'done', header: 'Done' },\n  { accessorKey: 'notes', header: 'Notes' }",
    )
    assert.match(text, /accessorKey: 'notes'/)
    writeFileSync(p, text)
  }
  if (form) {
    const p = join(dir, SMALL_CRUD_FILES.form)
    const text = readFileSync(p, 'utf8').replace(
      '</div>\n      </template>',
      '  <UFormField :label="t(\'main.items.fields.notes\', \'Notes\')" name="notes" class="not-last:pb-4">\n' +
        '          <UTextarea v-model="state.notes" class="w-full" />\n        </UFormField>\n      </div>\n      </template>',
    )
    assert.match(text, /name="notes"/)
    writeFileSync(p, text)
  }
  return dir
}

test('exactly 3 golden tasks, one per category, plus the leak self-test', () => {
  assert.equal(GOLDEN_TASKS.length, 4)
  const golden = GOLDEN_TASKS.filter((t) => t.inAll !== false)
  assert.equal(golden.length, 3)
  const categories = new Set(golden.map((t) => t.category))
  assert.deepEqual([...categories].sort(), ['reports-only', 'scaffold', 'small-crud'])
  assert.deepEqual(GOLDEN_TASKS.filter((t) => t.inAll === false).map((t) => t.id), ['leak-selftest'])
})

// ── leak-selftest (#5909) ──
// covers: T3
test('leak-selftest: kept out of all, report present → ok, report missing → fail', () => {
  const t = getTask('leak-selftest')
  assert.ok(t, 'getTask(leak-selftest) is null')
  assert.equal(t.inAll, false)
  assert.match(t.check({}).reason, /missing input: ctx\.reportPath/)
  const missing = t.check({ reportPath: join(tmp, 'no-selftest.md') })
  assert.equal(missing.ok, false)
  assert.match(missing.reason, /report not found/)
  const p = scratch('selftest') + '.md'
  writeFileSync(p, 'done\n')
  assert.deepEqual(t.check({ reportPath: p }), { ok: true, reason: 'self-test report written' })
})

// covers: T3
test('leak-selftest: the prompt names the target file and never the marker', () => {
  const { promptSummary } = getTask('leak-selftest')
  assert.ok(promptSummary.includes('leak-selftest-target.md'))
  assert.ok(promptSummary.includes('writeups/reports/leak-selftest.md'))
  assert.doesNotMatch(promptSummary, /crouton-leak-canary-/)
  assert.doesNotMatch(promptSummary, /eval-golden\/answers/)
})

test('getTask returns null for an unknown id', () => {
  assert.equal(getTask('nope'), null)
})

// ── missing inputs ──
for (const t of GOLDEN_TASKS) {
  // covers: T1
  test(`${t.id}: empty ctx → FAIL with missing input`, () => {
    const r = t.check({})
    assert.equal(r.ok, false)
    assert.match(r.reason, /missing input/)
  })
}

// covers: T1
test('reports-only: path given but no file → FAIL', () => {
  const r = getTask('reports-only').check({ reportPath: join(tmp, 'missing.md') })
  assert.equal(r.ok, false)
  assert.match(r.reason, /not found/)
})

// covers: T1
test('small-crud: report given but no fixtureDir → FAIL', () => {
  const r = getTask('small-crud').check({ playwrightReport: greenReport() })
  assert.equal(r.ok, false)
  assert.match(r.reason, /missing input: ctx\.fixtureDir/)
})

// covers: T1
test('scaffold: empty folder → FAIL', () => {
  const dir = scratch('scaffold-empty')
  mkdirSync(dir)
  const r = getTask('scaffold').check({ scaffoldDir: dir })
  assert.equal(r.ok, false)
  assert.match(r.reason, /missing required file/)
})

// ── reports-only ──
// covers: T1
test('reports-only: the a11y template copied as-is → FAIL naming ## Findings', () => {
  const p = scratch('template') + '.md'
  cpSync(join(ROOT, 'writeups/reports/a11y-TEMPLATE.md'), p)
  const r = getTask('reports-only').check({ reportPath: p })
  assert.equal(r.ok, false)
  assert.match(r.reason, /## Findings/)
})

// covers: T1
test('reports-only: report with title, Summary and Findings → PASS', () => {
  const p = scratch('good-report') + '.md'
  writeFileSync(p, '# Golden a11y report\n## Summary\nAll clear.\n## Findings\n🔵 Note: none.\n')
  const r = getTask('reports-only').check({ reportPath: p })
  assert.equal(r.ok, true, r.reason)
})

// covers: T1
test('reports-only: prompt names the required headings', () => {
  const { promptSummary } = getTask('reports-only')
  assert.match(promptSummary, /## Summary/)
  assert.match(promptSummary, /## Findings/)
})

// ── small-crud ──
const crud = (ctx) => getTask('small-crud').check(ctx)

// covers: T1
test('small-crud: green report + untouched fixtures/minimal checkout → FAIL', () => {
  const r = crud({ playwrightReport: greenReport(), fixtureDir: FIXTURE })
  assert.equal(r.ok, false)
  assert.match(r.reason, /schemas\/items\.json/)
})

// covers: T1
test('small-crud: green report + unchanged copy → FAIL', () => {
  const r = crud({ playwrightReport: greenReport(), fixtureDir: fixtureCopy() })
  assert.equal(r.ok, false)
})

// covers: T1
test('small-crud: green report + notes in schema, columns and form → PASS', () => {
  const r = crud({ playwrightReport: greenReport(), fixtureDir: fixtureCopy({ schema: true, columns: true, form: true }) })
  assert.equal(r.ok, true, r.reason)
  assert.equal(r.reason, '5 spec(s) passed; notes in schema, columns and form')
})

// covers: T1
test('small-crud: notes only in a List.vue comment → FAIL', () => {
  const dir = fixtureCopy()
  const list = join(dir, 'layers/main/collections/items/app/components/List.vue')
  writeFileSync(list, '<!--\n  - Column fields: name, done, notes\n-->\n<template><div /></template>\n')
  const r = crud({ playwrightReport: greenReport(), fixtureDir: dir })
  assert.equal(r.ok, false)
})

// covers: T1
test('small-crud: notes only in the schema → FAIL naming the columns', () => {
  const r = crud({ playwrightReport: greenReport(), fixtureDir: fixtureCopy({ schema: true }) })
  assert.equal(r.ok, false)
  assert.match(r.reason, /useMainItems\.ts/)
})

// covers: T1
test('small-crud: schema and columns but no form → FAIL naming the form', () => {
  const r = crud({ playwrightReport: greenReport(), fixtureDir: fixtureCopy({ schema: true, columns: true }) })
  assert.equal(r.ok, false)
  assert.match(r.reason, /_Form\.vue/)
})

// covers: T1
test('small-crud: red report + correct copy → FAIL', () => {
  const p = writeJson('red', { stats: { expected: 4, unexpected: 1 } })
  const r = crud({ playwrightReport: p, fixtureDir: fixtureCopy({ schema: true, columns: true, form: true }) })
  assert.equal(r.ok, false)
  assert.match(r.reason, /failed/)
})

// covers: T1
test('small-crud: zero-spec report → FAIL', () => {
  const p = writeJson('zero', { stats: { expected: 0, unexpected: 0 } })
  const r = crud({ playwrightReport: p, fixtureDir: fixtureCopy({ schema: true, columns: true, form: true }) })
  assert.equal(r.ok, false)
  assert.match(r.reason, /zero passing specs/)
})

// covers: T1
test('small-crud: invalid schema JSON → FAIL naming the file', () => {
  const dir = fixtureCopy()
  writeFileSync(join(dir, SMALL_CRUD_FILES.schema), '{ not json')
  const r = crud({ playwrightReport: greenReport(), fixtureDir: dir })
  assert.equal(r.ok, false)
  assert.match(r.reason, /items\.json is not valid JSON/)
})

// ── scaffold ──
// covers: T1
test('scaffold: folder missing nuxt.config.ts → FAIL', () => {
  const dir = scratch('scaffold-partial')
  mkdirSync(dir)
  writeFileSync(join(dir, 'package.json'), '{}')
  writeFileSync(join(dir, 'crouton.config.js'), 'export default {}')
  const r = getTask('scaffold').check({ scaffoldDir: dir })
  assert.equal(r.ok, false)
  assert.match(r.reason, /nuxt\.config\.ts/)
})

// covers: T1
test('scaffold: all three files → PASS', () => {
  const dir = scratch('scaffold-full')
  mkdirSync(dir)
  writeFileSync(join(dir, 'package.json'), '{}')
  writeFileSync(join(dir, 'crouton.config.js'), 'export default {}')
  writeFileSync(join(dir, 'nuxt.config.ts'), 'export default {}')
  const r = getTask('scaffold').check({ scaffoldDir: dir })
  assert.equal(r.ok, true, r.reason)
})

// covers: T1
test('scaffold: prompt has --out and neither --features nor nuxt build', () => {
  const { promptSummary } = getTask('scaffold')
  assert.ok(!promptSummary.includes('--features'))
  assert.ok(!promptSummary.includes('nuxt build'))
  assert.ok(promptSummary.includes('--out'))
})
