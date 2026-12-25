// epic-blocks.test.mjs — numbers per 10 finished epics (#5682). node --test scripts/epic-blocks.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { epicBlocks, mergeBlocks, runEpicBlocks } from './epic-blocks.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const tok = (input) => ({ input, output: 0, cache_read: 0, cache_write: 0 })

// Epic k (1-based) closes on 3 Nov + k hours, so period 1's `to` is epic 10's close time.
const at = (k) => new Date(Date.parse('2026-11-03T00:00:00Z') + k * 3600e3).toISOString().replace('.000Z', 'Z')
const epic = (number, closed_at, state_reason = 'completed') => ({ id: number, number, closed_at, state_reason, labels: [{ name: 'epic' }] })
const epicsN = (count, base = 100) => Array.from({ length: count }, (_, i) => epic(base + i + 1, at(i + 1)))
const FR = (extra = {}) => ({ readUntil: '2027-01-01T00:00:00Z', rows: [], sentBack: [], ...extra })

// covers: T1
test('T1 — 23 finished epics give 2 periods; not-planned is not counted; same-second closes order by number', () => {
  const epics = epicsN(23)
  epics.push(epic(999, at(5), 'not_planned'))
  // two epics closed in the same second as epic 10: numbers 50 and 60 sort before 110
  epics[9] = epic(110, at(10)); epics.push(epic(60, at(10)), epic(50, at(10)))
  epics.splice(epics.findIndex((e) => e.number === 109), 1)
  epics.splice(epics.findIndex((e) => e.number === 108), 1)
  const p = epicBlocks({ epics, issues: epics, records: [], firstReviews: FR() })
  assert.equal(p.length, 2)
  assert.deepEqual(p[0].epics, [101, 102, 103, 104, 105, 106, 107, 50, 60, 110])
  assert.ok(!p.flatMap((x) => x.epics).includes(999))
  assert.equal(p[0].from, '2026-11-02T00:00:00Z')
  assert.equal(p[0].to, at(10))
  assert.equal(p[1].from, at(10))
  assert.equal(p[1].to, at(20))
  assert.deepEqual([p[0].n, p[1].n], [1, 2])
  // an epic closed before 2 Nov is not counted
  const early = [epic(1, '2026-11-01T12:00:00Z'), ...epicsN(10)]
  assert.ok(!epicBlocks({ epics: early, issues: [], records: [], firstReviews: FR() })[0].epics.includes(1))
})

// covers: T2
test('T2 — a review, a run and a sent-back comment at exactly `to` count there; 1 ms later in the next period', () => {
  const epics = epicsN(20)
  const to = at(10)
  const later = new Date(Date.parse(to) + 1).toISOString()
  const firstReviews = FR({
    rows: [
      { pr: 1, ts: to, verdict: 'no-go', failed: ['5', '6'] },
      { pr: 2, ts: later, verdict: 'go' },
    ],
    sentBack: [{ n: 1, ts: to }, { n: 2, ts: later }],
  })
  const records = [
    { stage: 'revise', ended_at: `${to.slice(0, -1)}.000Z` },
    { stage: 'work', ended_at: later },
    { stage: 'fix-ci', ts: later },
  ]
  const [p1, p2] = epicBlocks({ epics, issues: epics, records, firstReviews })
  assert.deepEqual([p1.reviewed, p1.approved, p1.sentBack, p1.runs, p1.repair], [1, 0, 1, 1, 1])
  assert.deepEqual(p1.failed, { 5: 1, 6: 1 })
  assert.deepEqual(p1.repairBy, { revise: 1, 'fix-ci': 0, conflict: 0, 'ticket-revise': 0 })
  assert.deepEqual([p2.reviewed, p2.approved, p2.sentBack, p2.runs, p2.repair], [1, 1, 1, 2, 1])
  assert.deepEqual(p2.failed, {})
  assert.deepEqual(Object.keys(p2.repairBy), ['revise', 'fix-ci', 'conflict', 'ticket-revise'])
})

// covers: T3
test('T3 — a saved period stays byte-identical when one of its epics is reopened and closed again', () => {
  const epics = epicsN(10)
  const saved = epicBlocks({ epics, issues: [], records: [], firstReviews: FR() })
  const savedText = JSON.stringify(saved[0], null, 2)
  // epic 105 reopened and closed again after period 1; then 10 more epics finish
  const again = epics.map((e) => (e.number === 105 ? epic(105, at(15)) : e))
  const more = [...again, ...epicsN(10, 200).map((e, i) => epic(e.number, at(20 + i)))]
  const fresh = epicBlocks({ epics: more, issues: [], records: [], firstReviews: FR(), saved })
  assert.equal(fresh.length, 1)
  assert.ok(!fresh[0].epics.includes(105))
  assert.equal(fresh[0].n, 2)
  assert.equal(fresh[0].from, saved[0].to)
  const merged = mergeBlocks(saved, fresh)
  assert.equal(merged[0], saved[0])
  assert.ok(JSON.stringify({ periods: merged }, null, 2).includes(savedText.split('\n').map((l) => `    ${l}`).join('\n').trimStart()))
})

// covers: T4
test('T4 — no period is saved when readUntil is before its `to`; periods stop at the first one not read past', () => {
  const epics = epicsN(20)
  assert.deepEqual(epicBlocks({ epics, issues: [], records: [], firstReviews: FR({ readUntil: at(9) }) }), [])
  assert.deepEqual(epicBlocks({ epics, issues: [], records: [], firstReviews: FR({ readUntil: at(10) }) }), [])
  const one = epicBlocks({ epics, issues: [], records: [], firstReviews: FR({ readUntil: at(15) }) })
  assert.deepEqual(one.map((p) => p.to), [at(10)])
})

// covers: T5
test('T5 — tickets started before 22 Dec 08:00 are left out; none gives median null; no tokens gives tokens null', () => {
  const day = (d, h = 0) => `2026-12-${d}T${String(h).padStart(2, '0')}:00:00Z`
  const epics = Array.from({ length: 10 }, (_, i) => epic(300 + i, day(23, i)))
  const ticket = (number, closed_at, extra = {}) => ({ number, closed_at, state_reason: 'completed', labels: [{ name: 'pkg:x' }], ...extra })
  const issues = [
    ...epics,
    ticket(1, day(23, 1)), // measured: work on issue, revise via pr → issue
    ticket(2, day(23, 2)), // first record before 22 Dec 08:00 → left out
    ticket(3, day(23, 3)), // no work record → left out
    ticket(4, day(23, 4), { state_reason: 'not_planned' }),
    ticket(5, day(23, 5)), // measured: 300 tokens
    ticket(6, day(23, 6)), // measured: 500 tokens
  ]
  const FROM = '2026-12-22T08:00:00Z'
  const records = [
    { stage: 'work', issue: 1, pr: 11, started_at: FROM, ended_at: day(22, 9), tokens: tok(100) },
    { stage: 'revise', pr: 11, started_at: day(22, 10), ended_at: day(22, 11), tokens: tok(50) },
    { stage: 'fix-ci', pr: 11, started_at: day(22, 12), ended_at: day(22, 12) },
    { stage: 'plan', issue: 2, started_at: '2026-12-22T07:59:59Z', ended_at: day(22, 9), tokens: tok(1) },
    { stage: 'work', issue: 2, started_at: day(22, 10), ended_at: day(22, 11), tokens: tok(1) },
    { stage: 'plan', issue: 3, started_at: day(22, 10), ended_at: day(22, 11), tokens: tok(1) },
    { stage: 'work', issue: 4, started_at: day(22, 10), ended_at: day(22, 11), tokens: tok(1) },
    { stage: 'work', issue: '5', started_at: day(22, 10), ended_at: day(22, 11), tokens: tok(300) },
    { stage: 'work', issue: 6, started_at: day(22, 10), ended_at: day(22, 11), tokens: tok(500) },
  ]
  const fr = FR({ readUntil: '2026-12-24T12:00:00Z' })
  const [p] = epicBlocks({ epics, issues, records, firstReviews: fr })
  assert.deepEqual(p.tickets, { count: 3, median: 300 }) // tickets 1 (150), 5 (300), 6 (500)
  assert.ok(p.tokens && p.tokens.input > 0)
  assert.ok(p.stages.some((s) => s.stage === 'fix-ci' && s.median === null))

  const before = records.map((r) => ({ ...r, started_at: '2026-12-21T00:00:00Z' }))
  const [q] = epicBlocks({ epics, issues, records: before, firstReviews: fr })
  assert.deepEqual(q.tickets, { count: 0, median: null })

  const noTokens = records.map(({ tokens, ...r }) => r)
  const [z] = epicBlocks({ epics, issues, records: noTokens, firstReviews: fr })
  assert.equal(z.tokens, null)
  assert.equal(z.runs, records.length)
})

// covers: T6
function recordsDir(recs) {
  const dir = mkdtempSync(join(tmpdir(), 'epic-blocks-rec-'))
  mkdirSync(join(dir, '2026-11-03'), { recursive: true })
  recs.forEach((r, i) => writeFileSync(join(dir, '2026-11-03', `${i}.json`), JSON.stringify(r)))
  return dir
}

test('T6 — empty/missing records, unreadable --first-reviews or a failing gh call: exit 1, --out untouched', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'epic-blocks-out-'))
  const out = join(tmp, 'epic-blocks.json')
  const before = '{\n  "periods": []\n}\n'
  writeFileSync(out, before)
  const fr = join(tmp, 'first-reviews.json')
  writeFileSync(fr, JSON.stringify(FR()))
  const bad = join(tmp, 'broken.json')
  writeFileSync(bad, '{ not json')
  const good = recordsDir([{ stage: 'work', ended_at: '2026-11-03T01:00:00Z' }])
  const empty = mkdtempSync(join(tmpdir(), 'epic-blocks-empty-'))
  const cli = (args) => spawnSync(process.execPath, [join(HERE, 'epic-blocks.mjs'), ...args, '--out', out], {
    encoding: 'utf8', env: { ...process.env, GITHUB_REPOSITORY: 'o/r', PATH: '' },
  })
  for (const args of [
    ['--records-dir', empty, '--first-reviews', fr],
    ['--records-dir', join(tmp, 'nope'), '--first-reviews', fr],
    ['--records-dir', good, '--first-reviews', bad],
    ['--records-dir', good, '--first-reviews', join(tmp, 'missing.json')],
    ['--records-dir', good, '--first-reviews', fr], // PATH='' so `gh api` cannot run
  ]) {
    const r = cli(args)
    assert.equal(r.status, 1, `${args.join(' ')}: ${r.stderr}`)
    assert.match(r.stderr, /epic-blocks:/)
    assert.equal(readFileSync(out, 'utf8'), before)
  }
  // the real entry point with an injected gh that fails on the second page
  let n = 0
  const gh = () => { if (n++) throw new Error('HTTP 502'); return Array.from({ length: 100 }, (_, i) => ({ id: i, updated_at: `2026-11-0${1 + (i % 2)}T00:00:00Z` })) }
  await assert.rejects(runEpicBlocks({ recordsDir: good, firstReviewsPath: fr, out, gh, repo: 'o/r' }), /HTTP 502/)
  assert.equal(readFileSync(out, 'utf8'), before)
  // an --out that is not { periods: [...] } is refused
  writeFileSync(out, '[]\n')
  await assert.rejects(runEpicBlocks({ recordsDir: good, firstReviewsPath: fr, out, gh: () => [], repo: 'o/r' }), /is not \{ "periods"/)
  assert.equal(readFileSync(out, 'utf8'), '[]\n')
  // and a good run writes the file, dropping PRs from the issue list
  writeFileSync(out, before)
  const issues = [...epicsN(10), { id: 7, number: 7, pull_request: {}, closed_at: at(1), state_reason: 'completed', labels: [{ name: 'epic' }] }]
  const res = await runEpicBlocks({ recordsDir: good, firstReviewsPath: fr, out, gh: () => issues, repo: 'o/r' })
  assert.equal(res.added, 1)
  const [period] = JSON.parse(readFileSync(out, 'utf8')).periods
  assert.equal(period.runs, 1) // the one record (3 Nov 01:00) is inside period 1
  assert.ok(!period.epics.includes(7))
})

// covers: T9
test('T9 — the committed epic-blocks.json has the nine periods of the table', () => {
  const f = JSON.parse(readFileSync(join(ROOT, 'writeups/loop-station/epic-blocks.json'), 'utf8'))
  const want = [
    ['2026-11-07T18:44:03Z', 38, 148, 342, 1140, [210, 108, 24, 0], 268, { 6: 82, 5: 80, 1: 71 }],
    ['2026-11-12T12:17:54Z', 41, 108, 264, 1082, [170, 77, 16, 1], 75, { 6: 49, 1: 41, 5: 27 }],
    ['2026-11-17T11:05:11Z', 28, 67, 157, 712, [88, 54, 14, 1], 41, { 6: 28, 5: 13, 3: 12 }],
    ['2026-11-19T20:58:23Z', 58, 86, 193, 805, [103, 65, 10, 15], 65, { 1: 11, 6: 10 }],
    ['2026-12-01T18:11:52Z', 90, 135, 356, 1519, [156, 113, 28, 59], 103, { 5: 23, 6: 21, 3: 14 }],
    ['2026-12-08T05:27:33Z', 67, 91, 234, 915, [81, 72, 17, 64], 48, { 5: 13, 6: 12, 3: 6 }],
    ['2026-12-10T05:18:10Z', 49, 67, 180, 764, [66, 37, 15, 62], 55, { 6: 8, 5: 6 }],
    ['2026-12-15T13:45:59Z', 53, 74, 122, 653, [55, 40, 3, 24], 23, { 6: 12, 1: 5, 5: 5 }],
    ['2026-12-18T07:52:09Z', 65, 87, 154, 765, [73, 41, 5, 35], 37, { 6: 15, 5: 11, 1: 6 }],
  ]
  assert.ok(f.periods.length >= 9)
  want.forEach(([to, approved, reviewed, repair, runs, by, sentBack, failed], i) => {
    const p = f.periods[i]
    assert.equal(p.n, i + 1)
    assert.equal(p.to, to)
    assert.equal(p.epics.length, 10)
    assert.deepEqual([p.approved, p.reviewed, p.repair, p.runs, p.sentBack], [approved, reviewed, repair, runs, sentBack], `period ${i + 1}`)
    assert.deepEqual(p.repairBy, { revise: by[0], 'fix-ci': by[1], conflict: by[2], 'ticket-revise': by[3] }, `period ${i + 1}`)
    for (const [id, count] of Object.entries(failed)) assert.equal(p.failed[id], count, `period ${i + 1} item ${id}`)
    assert.equal(p.tokens, null)
    assert.deepEqual(p.tickets, { count: 0, median: null })
  })
})

// covers: T10
test('T10 — weekly.yml findings runs the epic-blocks steps in order and reads first-reviews from the local branch', () => {
  const wf = readFileSync(join(ROOT, '.github/workflows/weekly.yml'), 'utf8')
  const job = wf.slice(wf.indexOf('\n  findings:'), wf.indexOf('\n  advisor:'))
  const order = [
    'publish loop-station-first-reviews "chore(loop-station): record first build-review answers" writeups/loop-station/first-reviews.json',
    'data-pr.sh start loop-station-epic-blocks',
    'git show data/loop-station-first-reviews:writeups/loop-station/first-reviews.json > "$RUNNER_TEMP/first-reviews.json"',
    'node scripts/epic-blocks.mjs --records-dir "$RUNNER_TEMP/run-records/records" --first-reviews "$RUNNER_TEMP/first-reviews.json"',
    'publish loop-station-epic-blocks "chore(loop-station): record numbers per 10 epics" writeups/loop-station/epic-blocks.json',
    'name: Save GitHub call count',
  ].map((s) => { const i = job.indexOf(s); assert.ok(i >= 0, `missing: ${s}`); return i })
  for (let i = 1; i < order.length; i++) assert.ok(order[i - 1] < order[i], `step ${i} out of order`)
  assert.doesNotMatch(job, /--first-reviews\s+"?writeups\/loop-station\/first-reviews\.json/)
  const step = job.slice(job.indexOf('name: Record numbers per 10 finished epics'), job.indexOf('name: Open epic-blocks data PR'))
  assert.match(step, /GH_TOKEN: \$\{\{ github\.token \}\}/)
  // #5683: the run-tokens steps are gone, so the epic-blocks step unpacks the run records itself.
  const unpack = step.indexOf('mkdir -p "$RUNNER_TEMP/run-records" && git archive origin/pipeline-data records | tar -x -C "$RUNNER_TEMP/run-records"')
  assert.ok(unpack >= 0, 'unpack line missing from the epic-blocks step')
  assert.ok(unpack < step.indexOf('node scripts/epic-blocks.mjs'), 'unpack must come before node scripts/epic-blocks.mjs')
})
