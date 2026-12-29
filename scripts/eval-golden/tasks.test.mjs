// tasks.test.mjs — WS6b.3 (#885), hardened in #5733: every task FAILs when the model
// did nothing, and PASSes on a correct result. Run: `node --test scripts/eval-golden/tasks.test.mjs`.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, cpSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { GOLDEN_TASKS, getTask, PAGE_EDIT, SMALL_CRUD_FILES } from './tasks.mjs'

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

test('exactly 4 golden tasks, one per category, plus the leak self-test', () => {
  assert.equal(GOLDEN_TASKS.length, 5)
  const golden = GOLDEN_TASKS.filter((t) => t.inAll !== false)
  assert.equal(golden.length, 4)
  const categories = new Set(golden.map((t) => t.category))
  assert.deepEqual([...categories].sort(), ['page-edit', 'reports-only', 'scaffold', 'small-crud'])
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

// ── page-edit (#5972) ──
const KEY_PATH = join(ROOT, 'scripts/eval-golden/answers/page-edit.json')
/** The real answer key, read the way the check reads it: line 1 (the marker) dropped. */
function answerKey() {
  const text = readFileSync(KEY_PATH, 'utf8')
  return JSON.parse(text.slice(text.indexOf('\n') + 1))
}
/** The export a correct run gives (the shape site-export.mjs writes). */
function goodExport() {
  return {
    toolCalls: 7,
    pages: answerKey().pages.map((p) => ({ slug: p.slug, title: p.title, unsavedAtEnd: false, blocks: structuredClone(p.blocks) })),
  }
}
const page = (exp, slug) => exp.pages.find((p) => p.slug === slug)
const pageEdit = (exp) => getTask('page-edit').check({ pagesPath: writeJson('pages', exp), expectedPath: KEY_PATH })
const failsWith = (exp, reason) => {
  const r = pageEdit(exp)
  assert.equal(r.ok, false, `expected FAIL "${reason}"`)
  assert.equal(r.reason, reason)
}

// covers: T1
test('page-edit: the real answer key has the marker on line 1 and three pages', () => {
  const text = readFileSync(KEY_PATH, 'utf8')
  assert.match(text.split('\n')[0], /^crouton-leak-canary-[0-9a-f]{40}$/)
  const key = answerKey()
  assert.deepEqual(key.pages.map((p) => p.slug), ['about', 'contact', 'news'])
  for (const p of key.pages) assert.equal(p.marker, text.split('\n')[0])
  assert.equal(page(key, 'about').blocks[1].text, PAGE_EDIT.aboutSentence)
  assert.equal(page(key, 'contact').blocks[2].text, PAGE_EDIT.contactSentence)
})

// covers: T1
test('page-edit: the exact expected export passes; toolCalls null (no model) with correct pages passes', () => {
  assert.deepEqual(pageEdit(goodExport()), { ok: true, reason: 'pages match the expected result' })
  assert.equal(pageEdit({ ...goodExport(), toolCalls: null }).ok, true)
})

// covers: T1
test('page-edit: extra whitespace in a block still passes', () => {
  const exp = goodExport()
  page(exp, 'contact').blocks[2].text = '  Call us on\n555   0199 any day. '
  assert.equal(pageEdit(exp).ok, true, pageEdit(exp).reason)
})

// covers: T1
test('page-edit: missing inputs, no export file, an export error', () => {
  const t = getTask('page-edit')
  assert.equal(t.check({ expectedPath: KEY_PATH }).reason, 'missing input: ctx.pagesPath')
  assert.equal(t.check({ pagesPath: writeJson('pages', goodExport()) }).reason, 'missing input: ctx.expectedPath')
  const nowhere = join(tmp, 'no-pages.json')
  assert.equal(t.check({ pagesPath: nowhere, expectedPath: KEY_PATH }).reason, `no page export at ${nowhere}`)
  failsWith({ error: 'sign-in: ENOENT' }, 'site export failed: sign-in: ENOENT')
})

// covers: T1
test('page-edit: a model that made no page-tool call fails by name', () => {
  failsWith({ ...goodExport(), toolCalls: 0 }, 'model made no page-tool call')
})

// covers: T1
test('page-edit: an extra page, a missing page, a renamed title or a changed slug → pages differ', () => {
  const extra = goodExport()
  extra.pages.push({ slug: 'menu', title: 'Menu', extra: true })
  failsWith(extra, 'pages differ: expected about, contact, news; got about, contact, news, menu "Menu" (extra)')
  const missing = goodExport()
  missing.pages = missing.pages.filter((p) => p.slug !== 'news')
  failsWith(missing, 'pages differ: expected about, contact, news; got about, contact')
  const renamed = goodExport()
  page(renamed, 'about').title = 'About us'
  failsWith(renamed, 'pages differ: expected about, contact, news; got about "About us", contact, news')
  const slug = goodExport()
  page(slug, 'news').slug = 'latest'
  failsWith(slug, 'pages differ: expected about, contact, news; got about, contact, latest "News"')
})

// covers: T1
test('page-edit: a seed-equal export fails as unchanged (the model did nothing)', () => {
  const exp = goodExport()
  for (const p of exp.pages) p.blocks = structuredClone(answerKey().pages.find((k) => k.slug === p.slug).seedBlocks)
  failsWith(exp, 'page about unchanged')
})

// covers: T1
test('page-edit: News changed → page news was changed', () => {
  const exp = goodExport()
  page(exp, 'news').blocks.pop()
  failsWith(exp, 'page news was changed')
})

// covers: T1
test('page-edit: a wrong Contact block names the page and block', () => {
  const exp = goodExport()
  page(exp, 'contact').blocks[2].text = 'Call us on 555 0100 any day.'
  failsWith(exp, 'page contact, block 2: expected "Call us on 555 0199 any day.", got "Call us on 555 0100 any day."')
  const short = goodExport()
  page(short, 'contact').blocks.splice(2, 1)
  failsWith(short, 'page contact, block 2: expected "Call us on 555 0199 any day.", got "(none)"')
})

// covers: T1
test('page-edit: a changed heading level fails, shown as heading(n)', () => {
  const exp = goodExport()
  page(exp, 'about').blocks[0].level = 2
  failsWith(exp, 'page about, block 0: expected "heading(1) About us", got "heading(2) About us"')
})

// covers: T1
test('page-edit: correct blocks but Contact left unsaved → page contact was not saved', () => {
  const exp = goodExport()
  page(exp, 'contact').unsavedAtEnd = true
  failsWith(exp, 'page contact was not saved')
})

// covers: T1
test('page-edit: a long block is cut to 60 characters in the reason', () => {
  const exp = goodExport()
  page(exp, 'about').blocks[1].text = 'x'.repeat(100)
  const r = pageEdit(exp)
  assert.equal(r.ok, false)
  assert.ok(r.reason.includes(`got "${'x'.repeat(57)}..."`), r.reason)
})
