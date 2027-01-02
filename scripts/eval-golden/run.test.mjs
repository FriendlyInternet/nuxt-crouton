// run.test.mjs — #5733: `run.mjs --fixture-dir` reaches the small-crud check through the
// real CLI, and leaving it out fails. Run: `node --test scripts/eval-golden/run.test.mjs`.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, cpSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SMALL_CRUD_FILES } from './tasks.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
let tmp, green, fixture, ledger

before(() => {
  tmp = mkdtempSync(join(tmpdir(), 'golden-run-'))
  green = join(tmp, 'green.json')
  writeFileSync(green, JSON.stringify({ stats: { expected: 5, unexpected: 0 } }))
  ledger = join(tmp, 'ledger.jsonl')

  // A correct fixture copy: notes in the schema, the list columns and the form.
  fixture = join(tmp, 'fixture')
  for (const rel of Object.values(SMALL_CRUD_FILES)) {
    mkdirSync(dirname(join(fixture, rel)), { recursive: true })
    cpSync(join(ROOT, 'fixtures/minimal', rel), join(fixture, rel))
  }
  const schemaPath = join(fixture, SMALL_CRUD_FILES.schema)
  const schema = JSON.parse(readFileSync(schemaPath, 'utf8'))
  schema.notes = { type: 'text' }
  writeFileSync(schemaPath, JSON.stringify(schema))
  const colPath = join(fixture, SMALL_CRUD_FILES.composable)
  writeFileSync(colPath, readFileSync(colPath, 'utf8').replace(
    "{ accessorKey: 'done', header: 'Done' }",
    "{ accessorKey: 'done', header: 'Done' },\n  { accessorKey: 'notes', header: 'Notes' }",
  ))
  const formPath = join(fixture, SMALL_CRUD_FILES.form)
  writeFileSync(formPath, readFileSync(formPath, 'utf8').replace(
    '</div>\n      </template>',
    '  <UFormField label="Notes" name="notes"><UTextarea v-model="state.notes" /></UFormField>\n      </div>\n      </template>',
  ))
})
after(() => { rmSync(tmp, { recursive: true, force: true }) })

const run = (...args) => spawnSync(
  process.execPath,
  ['scripts/eval-golden/run.mjs', '--task', 'small-crud', '--playwright-report', green, ...args, '--ledger', ledger, '--dry-run'],
  { cwd: ROOT, encoding: 'utf8' },
)

// covers: T2
test('small-crud without --fixture-dir → exit 1, FAIL naming fixtureDir', () => {
  const r = run()
  assert.equal(r.status, 1, r.stderr)
  assert.match(r.stdout, /FAIL.*fixtureDir/)
})

// covers: T2
test('small-crud with --fixture-dir <correct copy> → exit 0, PASS', () => {
  const r = run('--fixture-dir', fixture)
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.match(r.stdout, /PASS/)
})

// covers: T2
test('--dry-run never writes to the ledger', () => {
  run('--fixture-dir', fixture, '--model', 'x/y', '--harness', 'pi')
  assert.equal(existsSync(ledger), false)
})

// ── page-edit (#5972): --pages-path and --expected-path reach the check through the real CLI ──
const KEY = 'scripts/eval-golden/answers/page-edit.json'
function pagesExport(which) {
  const text = readFileSync(join(ROOT, KEY), 'utf8')
  const key = JSON.parse(text.slice(text.indexOf('\n') + 1))
  const p = join(tmp, `pages-${which}.json`)
  writeFileSync(p, JSON.stringify({
    toolCalls: which === 'good' ? 5 : null,
    pages: key.pages.map((k) => ({ slug: k.slug, title: k.title, unsavedAtEnd: false, blocks: which === 'good' ? k.blocks : k.seedBlocks })),
  }))
  return p
}
const runPages = (...args) => spawnSync(
  process.execPath,
  ['scripts/eval-golden/run.mjs', '--task', 'page-edit', '--dry-run', ...args],
  { cwd: ROOT, encoding: 'utf8' },
)

// covers: T6
test('page-edit with the expected export → exit 0, PASS', () => {
  const r = runPages('--pages-path', pagesExport('good'), '--expected-path', KEY)
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.match(r.stdout, /^golden-page-edit: PASS — pages match the expected result$/m)
})

// covers: T6
test('page-edit with a seed-equal export → exit 1, FAIL page about unchanged; no paths → missing input', () => {
  const r = runPages('--pages-path', pagesExport('seed'), '--expected-path', KEY)
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.match(r.stdout, /^golden-page-edit: FAIL — page about unchanged$/m)
  const none = runPages()
  assert.equal(none.status, 1)
  assert.match(none.stdout, /FAIL — missing input: ctx\.pagesPath/)
})

// ── layout tasks (#6018): the same flags reach the layout check through the real CLI ──
// covers: T5
test('layout-reception with a seed export (no model) → exit 1, FAIL page reception: no layout', () => {
  const keyRel = 'scripts/eval-golden/answers/layout-reception.json'
  const text = readFileSync(join(ROOT, keyRel), 'utf8')
  const key = JSON.parse(text.slice(text.indexOf('\n') + 1))
  const p = join(tmp, 'pages-reception-seed.json')
  writeFileSync(p, JSON.stringify({ toolCalls: null, pages: key.pages.map((k) => ({ slug: k.slug, title: k.title, unsavedAtEnd: false, blocks: k.seedBlocks })) }))
  const r = spawnSync(process.execPath, ['scripts/eval-golden/run.mjs', '--task', 'layout-reception', '--dry-run', '--pages-path', p, '--expected-path', keyRel], { cwd: ROOT, encoding: 'utf8' })
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.match(r.stdout, /^golden-layout-reception: FAIL — page reception: no layout$/m)
})

// ── --detail-file (#6027): what a site-task run built goes to a file, never after the verdict line ──
// covers: T2
test('page-edit --detail-file writes a JSON array; the printed line is unchanged and the last output line', () => {
  const detail = join(tmp, 'detail-page-edit.json')
  const plain = runPages('--pages-path', pagesExport('seed'), '--expected-path', KEY)
  const r = runPages('--detail-file', detail, '--pages-path', pagesExport('seed'), '--expected-path', KEY)
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.equal(r.stdout, plain.stdout)
  assert.equal(r.stdout, 'golden-page-edit: FAIL — page about unchanged\n')
  assert.equal(r.stderr, '')
  const lines = JSON.parse(readFileSync(detail, 'utf8'))
  assert.ok(Array.isArray(lines) && lines.length === 4, JSON.stringify(lines))
  assert.match(lines[0], /^page about: heading "About us" · paragraph "/)
  assert.equal(lines.at(-1), 'page-tool calls: not recorded')
})

// covers: T2
test('--detail-file after --dry-run keeps --dry-run a flag; reports-only writes no detail file', () => {
  const detail = join(tmp, 'detail-reports.json')
  const report = join(tmp, 'report.md')
  writeFileSync(report, '# R\n## Summary\n## Findings\n')
  const r = spawnSync(process.execPath, ['scripts/eval-golden/run.mjs', '--task', 'reports-only', '--dry-run', '--detail-file', detail, '--report-path', report], { cwd: ROOT, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(r.stdout, 'golden-reports-only: PASS — report present with required sections\n')
  assert.equal(existsSync(detail), false)
})

// covers: T2
test('an unwritable --detail-file changes nothing: same line, same exit', () => {
  const r = runPages('--detail-file', join(tmp, 'no-such-dir', 'd.json'), '--pages-path', pagesExport('good'), '--expected-path', KEY)
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(r.stdout, 'golden-page-edit: PASS — pages match the expected result\n')
})

// covers: T3 — block-new (#6134): --block-dir, --block-path and --changed-path reach the check
test('block-new: the three new flags reach the check; each left out reads as its own reason', () => {
  const up = join(tmp, 'block-up')
  mkdirSync(join(up, 'app/components'), { recursive: true })
  writeFileSync(join(up, 'app/components/LocationsDirectory.global.vue'), '<template><div class="@container"><p class="truncate" data-row data-total /><p data-empty /><p data-loading /></div></template>\n<script setup>defineProps({ variant: String })</script>\n')
  writeFileSync(join(up, 'changed.txt'), 'fixtures/with-page-tools/app/components/LocationsDirectory.global.vue\n')
  const block = join(tmp, 'block.json')
  writeFileSync(block, JSON.stringify({ block: { id: 'locations-directory', name: 'Locations', description: 'A widget with the count', minWidth: 200, config: ['variant'] } }))
  const key = 'scripts/eval-golden/answers/block-new.json'
  const detail = join(tmp, 'detail-block.json')
  const run = (...args) => spawnSync(process.execPath, ['scripts/eval-golden/run.mjs', '--task', 'block-new', '--dry-run', ...args], { cwd: ROOT, encoding: 'utf8' })
  const r = run('--detail-file', detail, '--block-dir', up, '--block-path', block, '--changed-path', join(up, 'changed.txt'), '--expected-path', key)
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(r.stdout, 'golden-block-new: PASS — the block is registered and follows the literal rules\n')
  assert.deepEqual(JSON.parse(readFileSync(detail, 'utf8')), ['name: Locations', 'description: A widget with the count', 'minWidth: 200', 'settings: variant'])
  assert.equal(run('--block-path', block, '--changed-path', join(up, 'changed.txt'), '--expected-path', key).stdout, 'golden-block-new: FAIL — missing input: ctx.blockDir\n')
  assert.equal(run('--block-dir', up, '--changed-path', join(up, 'changed.txt'), '--expected-path', key).stdout, 'golden-block-new: FAIL — the block list was not written\n')
  const noChanged = run('--block-dir', up, '--block-path', block, '--expected-path', key)
  assert.equal(noChanged.status, 1)
  assert.equal(noChanged.stdout, 'golden-block-new: FAIL — the changed-file list was not written\n')
})
