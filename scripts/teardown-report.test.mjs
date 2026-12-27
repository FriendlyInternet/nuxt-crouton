/**
 * #5901 — the teardown PR comment is built from what happened, in four words.
 *
 *   node --test scripts/teardown-report.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildReport, readResults } from './teardown-report.mjs'

const WORKFLOW = readFileSync(new URL('../.github/workflows/teardown-on-removal.yml', import.meta.url), 'utf8')

test('T11: each status prints exactly one of the four words', () => {
  const results = [
    { type: 'worker', name: 'foo', status: 'deleted' },
    { type: 'd1', name: 'foo-db', status: 'absent' },
    { type: 'bucket', name: 'foo-blob', status: 'left', reason: 'Cloudflare refused: not empty' },
    { type: 'kv', name: 'foo-kv', status: 'not-deleted' },
  ]
  const { body, bad } = buildReport({ apps: ['foo'], plan: [{ app: 'foo', notes: ['a note'] }], resultsByApp: { foo: { aborted: null, results } }, runUrl: 'https://run' })
  assert.ok(body.includes('- deleted: worker `foo`'))
  assert.ok(body.includes('- not found under this name: database `foo-db`'))
  assert.ok(body.includes('- left: bucket `foo-blob` — Cloudflare refused: not empty'))
  assert.ok(body.includes('- NOT DELETED: storage `foo-kv`'))
  assert.ok(body.includes('- ℹ a note'))
  assert.equal(bad, true)
  assert.ok(body.startsWith('🔴 **Issue — removing `foo` left something behind.** Check the run: https://run'))
})

test('T11: an app with no results file is NOT DELETED with a red headline', () => {
  const { body, bad } = buildReport({ apps: ['foo'], resultsByApp: { foo: null }, runUrl: 'https://run' })
  assert.ok(body.includes('- NOT DELETED: no results'))
  assert.ok(body.startsWith('🔴'))
  assert.equal(bad, true)
})

test('T11: an aborted teardown says nothing was removed', () => {
  const { body } = buildReport({ apps: ['foo'], resultsByApp: { foo: { aborted: 'D1 export failed for foo-db', results: [] } } })
  assert.ok(body.includes('- NOT DELETED: nothing was removed — D1 export failed for foo-db'))
  assert.ok(body.startsWith('🔴'))
})

test('T11: all deleted, with branches → Done and "branches removed:"', () => {
  const results = [{ type: 'worker', name: 'foo', status: 'deleted' }, { type: 'address', name: 'foo.pmcp.dev', status: 'deleted' }]
  const { body, bad } = buildReport({
    apps: ['foo'],
    resultsByApp: { foo: { aborted: null, results } },
    branchesByApp: { foo: { removed: ['`feat/foo`'], kept: ['`epic/1-foo` (open PR #2)'], failed: false } },
  })
  assert.equal(bad, false)
  assert.ok(body.startsWith('✅ **Done — `foo` was removed from Cloudflare**'))
  assert.ok(body.includes('- branches removed: `feat/foo`'))
  assert.ok(body.includes('- branches kept: `epic/1-foo` (open PR #2)'))
})

test('T11: a failed branch delete turns the headline red', () => {
  const { body } = buildReport({
    apps: ['foo'],
    resultsByApp: { foo: { aborted: null, results: [{ type: 'worker', name: 'foo', status: 'deleted' }] } },
    branchesByApp: { foo: { removed: [], kept: ['`feat/foo` (delete failed: 403)'], failed: true } },
  })
  assert.ok(body.startsWith('🔴'))
})

test('T11: nothing found → its own red headline, never Done', () => {
  const results = [{ type: 'worker', name: 'foo', status: 'absent' }]
  const { body, bad } = buildReport({ apps: ['foo'], resultsByApp: { foo: { aborted: null, results } }, runUrl: 'https://run' })
  assert.equal(bad, true)
  assert.ok(body.startsWith('🔴 **Issue — nothing was found for `foo` under the names it deployed with, so nothing was removed.**'))
  assert.ok(!body.includes('Done'))
})

test('T12: the workflow writes a results file and builds the comment with teardown-report.mjs', () => {
  assert.match(WORKFLOW, /scripts\/teardown-app\.mjs [^\n]*--results "\$RUNNER_TEMP\/results\/\$app\.json"/)
  assert.match(WORKFLOW, /scripts\/teardown-report\.mjs/)
  const script = WORKFLOW.slice(WORKFLOW.indexOf('name: Delete branches + comment on the removing PR'), WORKFLOW.indexOf('name: Fail if anything was not deleted'))
  assert.ok(script.includes('buildReport('))
  assert.ok(!script.includes("'✓ deleted'"))
  assert.ok(!script.includes('Done —'))
})

test('T12: readResults reads a written file and gives null for a missing app', () => {
  const dir = mkdtempSync(join(tmpdir(), 'teardown-results-'))
  writeFileSync(join(dir, 'foo.json'), JSON.stringify({ app: 'foo', aborted: null, results: [] }))
  const out = readResults(dir, ['foo', 'bar'])
  assert.deepEqual(out.foo, { app: 'foo', aborted: null, results: [] })
  assert.equal(out.bar, null)
})
