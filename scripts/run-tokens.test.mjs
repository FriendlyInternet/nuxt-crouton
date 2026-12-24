// run-tokens.test.mjs — weekly tokens per run (#5667).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { weeklyRunTokens, mergeWeeks, runRunTokens } from './run-tokens.mjs'
import { hasTokens } from './lib/token-totals.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const tok = (input, output = 0, cache_read = 0, cache_write = 0) => ({ input, output, cache_read, cache_write })
const run = (stage, ended_at, tokens) => (tokens ? { stage, ended_at, tokens } : { stage, ended_at })
const UNTIL = '2026-12-29T00:00:00Z'

test('T1 — median per stage: odd count is the middle, even count is the rounded mean of the middle two', () => {
  const odd = weeklyRunTokens([
    run('plan', '2026-12-22T10:00:00Z', tok(50, 50)),
    run('plan', '2026-12-22T11:00:00Z', tok(100, 50, 25, 25)),
    run('plan', '2026-12-23T11:00:00Z', tok(900)),
  ], { until: UNTIL })
  assert.equal(odd.length, 1)
  assert.deepEqual(odd[0].stages, [{ stage: 'plan', runs: 3, withTokens: 3, median: 200 }])
  assert.deepEqual(odd[0].tokens, { input: 1050, output: 100, cache_read: 25, cache_write: 25 })

  const even = weeklyRunTokens([
    run('plan', '2026-12-22T10:00:00Z', tok(100)),
    run('plan', '2026-12-22T11:00:00Z', tok(200)),
    run('plan', '2026-12-23T11:00:00Z', tok(300)),
    run('plan', '2026-12-24T11:00:00Z', tok(900)),
  ], { until: UNTIL })
  assert.equal(even[0].stages[0].median, 250)
  const rounded = weeklyRunTokens([
    run('plan', '2026-12-22T10:00:00Z', tok(100)),
    run('plan', '2026-12-22T11:00:00Z', tok(201)),
  ], { until: UNTIL })
  assert.equal(rounded[0].stages[0].median, 151)
})

test('T2 — a run without tokens counts in runs, not in withTokens or the median', () => {
  const [row] = weeklyRunTokens([
    run('plan', '2026-12-22T10:00:00Z', tok(100)),
    run('plan', '2026-12-22T11:00:00Z'),
    run('work', '2026-12-23T11:00:00Z'),
    { ended_at: '2026-12-23T12:00:00Z', tokens: tok(7) },
  ], { until: UNTIL })
  assert.equal(row.runs, 4)
  assert.equal(row.withTokens, 2)
  assert.deepEqual(row.stages, [
    { stage: 'plan', runs: 2, withTokens: 1, median: 100 },
    { stage: 'unknown', runs: 1, withTokens: 1, median: 7 },
    { stage: 'work', runs: 1, withTokens: 0, median: null },
  ])
  // a week with no tokens at all gives no row
  assert.deepEqual(weeklyRunTokens([run('plan', '2026-12-22T10:00:00Z')], { until: UNTIL }), [])
})

test('T3 — Sunday 23:59 and Monday 00:01 fall in different weeks; the running week gives no row', () => {
  const recs = [
    run('plan', '2026-12-20T23:59:00Z', tok(1)),
    run('plan', '2026-12-21T00:01:00Z', tok(2)),
    { stage: 'plan', ended_at: 'not a date', tokens: tok(3) },
  ]
  const both = weeklyRunTokens(recs, { until: UNTIL })
  assert.deepEqual(both.map((r) => [r.from, r.week]), [['2026-12-14', '2026-W51'], ['2026-12-21', '2026-W52']])
  const mid = weeklyRunTokens(recs, { until: new Date('2026-12-24T12:00:00Z') })
  assert.deepEqual(mid.map((r) => r.from), ['2026-12-14'])
  // `ts` is used when `ended_at` is missing
  const byTs = weeklyRunTokens([{ stage: 'plan', ts: '2026-12-15T01:00:00Z', tokens: tok(4) }], { until: UNTIL })
  assert.equal(byTs[0].from, '2026-12-14')
})

test('mergeWeeks keeps existing entries and adds only new weeks, sorted by from', () => {
  const old = { week: '2026-W51', from: '2026-12-14', runs: 1, keep: true }
  const merged = mergeWeeks([old], [{ week: '2026-W51', from: '2026-12-14', runs: 99 }, { week: '2026-W50', from: '2026-12-07' }])
  assert.deepEqual(merged.map((r) => r.week), ['2026-W50', '2026-W51'])
  assert.equal(merged[1], old)
})

function recordsDir(recs) {
  const dir = mkdtempSync(join(tmpdir(), 'run-tokens-rec-'))
  recs.forEach((r, i) => {
    const day = join(dir, String(r.ended_at).slice(0, 10))
    mkdirSync(day, { recursive: true })
    writeFileSync(join(day, `${i}-1.json`), JSON.stringify(r))
  })
  return dir
}

test('T4 — runRunTokens leaves the old entry text untouched and adds the new week', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'run-tokens-out-'))
  const out = join(tmp, 'run-tokens.json')
  const oldEntry = { week: '2026-W51', from: '2026-12-14', runs: 5, withTokens: 4, tokens: tok(1, 2, 3, 4), stages: [{ stage: 'plan', runs: 5, withTokens: 4, median: 3 }] }
  const before = JSON.stringify([oldEntry], null, 2) + '\n'
  writeFileSync(out, before)
  const oldText = JSON.stringify(oldEntry, null, 2).split('\n').map((l) => '  ' + l).join('\n')
  const dir = recordsDir([run('plan', '2026-12-21T10:00:00Z', tok(10)), run('work', '2026-12-27T23:00:00Z', tok(20))])
  const { added } = runRunTokens({ recordsDir: dir, out, until: new Date('2026-12-29T00:00:00Z') })
  assert.equal(added, 1)
  const after = readFileSync(out, 'utf8')
  assert.ok(after.includes(oldText), 'old entry text unchanged')
  const rows = JSON.parse(after)
  assert.deepEqual(rows.map((r) => r.from), ['2026-12-14', '2026-12-21'])
  assert.equal(rows[1].runs, 2)
  // a second run adds nothing and writes the same bytes
  assert.equal(runRunTokens({ recordsDir: dir, out, until: new Date('2026-12-29T00:00:00Z') }).added, 0)
  assert.equal(readFileSync(out, 'utf8'), after)
})

test('T5 — the CLI exits 1 on an empty or missing records folder and does not touch --out', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'run-tokens-cli-'))
  const out = join(tmp, 'run-tokens.json')
  const before = '[\n  {"week":"2026-W51"}\n]\n'
  writeFileSync(out, before)
  const empty = mkdtempSync(join(tmpdir(), 'run-tokens-empty-'))
  for (const dir of [empty, join(tmp, 'nope')]) {
    const r = spawnSync(process.execPath, [join(HERE, 'run-tokens.mjs'), '--records-dir', dir, '--out', out], { encoding: 'utf8' })
    assert.equal(r.status, 1, r.stderr)
    assert.match(r.stderr, /run-tokens:/)
    assert.equal(readFileSync(out, 'utf8'), before)
  }
})

test('T8 — weekly.yml findings job runs the run-tokens steps in order; refresh watches the file', () => {
  const wf = readFileSync(join(ROOT, '.github/workflows/weekly.yml'), 'utf8')
  const start = wf.indexOf('\n  findings:')
  const end = wf.indexOf('\n  advisor:')
  assert.ok(start >= 0 && end > start, 'findings job found')
  const job = wf.slice(start, end)
  const order = [
    'publish loop-station-first-reviews',
    'data-pr.sh start loop-station-run-tokens',
    'node scripts/run-tokens.mjs',
    'publish loop-station-run-tokens',
    'name: Save GitHub call count',
  ].map((s) => { const i = job.indexOf(s); assert.ok(i >= 0, `missing: ${s}`); return i })
  for (let i = 1; i < order.length; i++) assert.ok(order[i - 1] < order[i], `step ${i} out of order`)
  assert.match(job, /publish loop-station-run-tokens "[^"]+" writeups\/loop-station\/run-tokens\.json/)

  const refresh = readFileSync(join(ROOT, '.github/workflows/loop-station-refresh.yml'), 'utf8')
  const paths = refresh.slice(refresh.indexOf('paths:'), refresh.indexOf('workflow_dispatch'))
  assert.match(paths, /- writeups\/loop-station\/run-tokens\.json/)
})

test('T9 — hasTokens is exported and rejects a token object missing cache_write', () => {
  assert.equal(typeof hasTokens, 'function')
  assert.ok(hasTokens(tok(1, 2, 3, 4)))
  assert.ok(!hasTokens({ input: 1, output: 2, cache_read: 3 }))
})
