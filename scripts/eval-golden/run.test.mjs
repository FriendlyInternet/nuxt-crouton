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
