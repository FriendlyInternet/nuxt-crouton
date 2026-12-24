/** #5559 — first build-review answer per PR. node --test scripts/first-reviews.test.mjs */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { firstReviews, weeklyFirstReviews, readComments, failedItems, sentBack, serialize } from './first-reviews.mjs'

const BOT = { login: 'nuxt-harness[bot]' }
let nextId = 1
const c = (pr, verdict, created_at, extra = {}) => ({
  id: nextId++,
  user: BOT,
  issue_url: `https://api.github.com/repos/o/r/issues/${pr}`,
  created_at,
  updated_at: created_at,
  body: `<!-- build-review-sha:abc -->\n<!-- build-review-verdict:${verdict} -->\n## Build review`,
  ...extra,
})

// covers: T1
test('firstReviews: no-go then go on one PR gives one no-go row', () => {
  const rows = firstReviews([c(1, 'go', '2026-11-03T10:00:00Z'), c(1, 'no-go', '2026-11-03T09:00:00Z')])
  assert.deepEqual(rows, [{ pr: 1, ts: '2026-11-03T09:00:00Z', verdict: 'no-go' }])
})

test('firstReviews: needs-owner then go gives go', () => {
  const rows = firstReviews([c(2, 'needs-owner', '2026-11-03T09:00:00Z'), c(2, 'go', '2026-11-03T10:00:00Z')])
  assert.deepEqual(rows, [{ pr: 2, ts: '2026-11-03T10:00:00Z', verdict: 'go' }])
})

test('firstReviews: a quoted marker or a person\'s comment is ignored', () => {
  const quoted = c(3, 'go', '2026-11-03T08:00:00Z', { body: 'see\n<!-- build-review-verdict:go -->' })
  const human = c(3, 'go', '2026-11-03T08:30:00Z', { user: { login: 'pmcp' } })
  const real = c(3, 'no-go', '2026-11-03T09:00:00Z')
  assert.deepEqual(firstReviews([quoted, human, real]), [{ pr: 3, ts: '2026-11-03T09:00:00Z', verdict: 'no-go' }])
})

test('firstReviews: a PR already known is not added again; new rows come oldest first', () => {
  const rows = firstReviews(
    [c(4, 'go', '2026-11-05T00:00:00Z'), c(6, 'go', '2026-11-04T00:00:00Z'), c(5, 'no-go', '2026-11-03T00:00:00Z')],
    [{ pr: 4, ts: '2026-11-01T00:00:00Z', verdict: 'no-go' }],
  )
  assert.deepEqual(rows.map(r => r.pr), [5, 6])
})

// covers: T2
const rows = [
  { pr: 1, ts: '2026-10-28T12:00:00Z', verdict: 'go' },   // week of 26 Oct: never shown
  { pr: 2, ts: '2026-11-02T00:00:00Z', verdict: 'go' },   // Monday 00:00 → week of 2 Nov
  { pr: 3, ts: '2026-11-08T23:59:59Z', verdict: 'no-go' }, // Sunday 23:59:59 → week of 2 Nov
  { pr: 4, ts: '2026-11-14T15:00:00Z', verdict: 'go' },   // Saturday → week of 9 Nov
]

test('weeklyFirstReviews: a Wednesday readUntil leaves that week out', () => {
  const w = weeklyFirstReviews({ readUntil: '2026-11-11T12:00:00Z', rows })
  assert.deepEqual(w, [{ week: '2026-W45', from: '2026-11-02', reviewed: 2, approved: 1 }])
})

test('weeklyFirstReviews: Monday 06:30 includes last week; Sunday 23:59:59 counts; oldest first', () => {
  const w = weeklyFirstReviews({ readUntil: '2026-11-16T06:30:00Z', rows })
  assert.deepEqual(w, [
    { week: '2026-W45', from: '2026-11-02', reviewed: 2, approved: 1 },
    { week: '2026-W46', from: '2026-11-09', reviewed: 1, approved: 1 },
  ])
  assert.ok(!w.some(x => x.from === '2026-10-26'))
})

test('weeklyFirstReviews: a full week with no answers shows 0', () => {
  const w = weeklyFirstReviews({ readUntil: '2026-11-23T00:00:00Z', rows })
  assert.deepEqual(w.at(-1), { week: '2026-W47', from: '2026-11-16', reviewed: 0, approved: 0 })
})

// covers: T3
const page = (n, from, t) => Array.from({ length: n }, (_, i) => ({ id: from + i, updated_at: t(i) }))

test('readComments: pages with since = last updated_at, drops repeats, stops on a short page', async () => {
  const paths = []
  const p1 = page(100, 1, i => `2026-11-01T00:00:${String(Math.floor(i / 2)).padStart(2, '0')}Z`)
  const last = p1.at(-1).updated_at
  const p2 = [p1.at(-1), ...page(5, 101, () => '2026-11-02T00:00:00Z')]
  const pages = [p1, p2]
  const { comments, calls } = await readComments({
    since: '2026-10-26T00:00:00Z', repo: 'o/r', gh: (p) => { paths.push(p); return pages.shift() },
  })
  assert.equal(calls, 2)
  assert.equal(comments.length, 105)
  assert.doesNotMatch(paths.join(' '), /[?&]page=/)
  assert.match(paths[1], new RegExp(`since=${encodeURIComponent(last)}`))
  assert.match(paths[0], /sort=updated&direction=asc&per_page=100/)
})

test('readComments: a full page that does not move forward throws', async () => {
  const same = page(100, 1, () => '2026-11-01T00:00:00Z')
  await assert.rejects(
    readComments({ since: '2026-10-26T00:00:00Z', repo: 'o/r', gh: () => same }),
    /page did not move forward at 2026-11-01T00:00:00Z/,
  )
})

// covers: T4
test('the committed file gives 98 approved of 133 reviewed for the week of 14 Dec', () => {
  const f = JSON.parse(readFileSync(new URL('../writeups/loop-station/first-reviews.json', import.meta.url), 'utf8'))
  const w = weeklyFirstReviews(f).find(x => x.from === '2026-12-14')
  assert.deepEqual([w.approved, w.reviewed], [98, 133])
  assert.equal(new Set(f.rows.map(r => r.pr)).size, f.rows.length)
})

// covers: T5
const wf = f => readFileSync(new URL(`../.github/workflows/${f}`, import.meta.url), 'utf8')

test('weekly.yml findings job publishes first-reviews.json after findings, before the call count', () => {
  const y = wf('weekly.yml')
  const job = y.slice(y.indexOf('\n  findings:'), y.indexOf('\n  advisor:'))
  assert.match(job, /issues: read/)
  const findingsPr = job.indexOf('publish loop-station-findings')
  const start = job.indexOf('data-pr.sh start loop-station-first-reviews')
  const run = job.indexOf('node scripts/first-reviews.mjs')
  const publish = job.indexOf('publish loop-station-first-reviews "chore(loop-station): record first build-review answers" writeups/loop-station/first-reviews.json')
  const save = job.indexOf('name: Save GitHub call count')
  assert.ok(findingsPr > 0 && findingsPr < start && start < run && run < publish && publish < save)
})

// covers: T7 (#5682)
const checklist = [
  '<!-- build-review-sha:abc -->',
  '<!-- build-review-verdict:no-go -->',
  '## Build review',
  '- ✅ **1. Closes the issue** — yes',
  '- ✅ **2. Scope** — fine, but see the old line `- ❌ **2. Scope** — x` quoted here',
  '- ✅ **3. Tests** — ok',
  '- ✅ **4. Docs** — ok',
  '- ❌ **5. Evidence** — none',
  '- ❌ **6. Real entry point** — helper only',
  '- ✅ **7. Lean** — ok',
  '> - ❌ **7. Lean** — a quoted earlier review',
].join('\n')

test('failedItems: ❌ on 5 and 6 gives ["5","6"]; a ❌ quoted inside evidence or a quote block is not counted', () => {
  assert.deepEqual(failedItems(checklist), ['5', '6'])
  assert.deepEqual(failedItems('- ❌ **6. a**\n- ✅ **6. again**\n- ❌ **10. not an id**'), ['6'])
  assert.deepEqual(failedItems(''), [])
})

test('firstReviews: a no-go row carries failed, a go row has no failed key; a plan quoting the marker is no review', () => {
  const plan = c(9, 'no-go', '2026-11-03T08:00:00Z', { body: '## Plan\n\nquoting:\n<!-- build-review-verdict:no-go -->\n- ❌ **1. x** — y' })
  const rows = firstReviews([plan, c(9, 'no-go', '2026-11-03T09:00:00Z', { body: checklist }), c(10, 'go', '2026-11-03T10:00:00Z')])
  assert.deepEqual(rows, [
    { pr: 9, ts: '2026-11-03T09:00:00Z', verdict: 'no-go', failed: ['5', '6'] },
    { pr: 10, ts: '2026-11-03T10:00:00Z', verdict: 'go' },
  ])
  assert.ok(!('failed' in rows[1]))
})

// covers: T8 (#5682)
const say = (n, body, created_at, user = { login: 'pmcp', type: 'User' }) => ({
  id: nextId++, user, body, created_at, updated_at: created_at, issue_url: `https://api.github.com/repos/o/r/issues/${n}`,
})

test('sentBack: owner **Worker:** line and "not ok" count; bot, plain Worker:, chat and ok do not; repeats count once', () => {
  const worker = say(20, '> 🤖 chat\n\n**Worker:** please also fix the docs', '2026-11-04T10:00:00Z')
  const notOk = say(21, 'Not ok: the button is wrong', '2026-11-04T09:00:00Z')
  const comments = [
    worker, notOk,
    say(22, '**Worker:** from a bot', '2026-11-04T11:00:00Z', { login: 'pmcp', type: 'Bot' }),
    say(23, 'Worker: plain', '2026-11-04T12:00:00Z'),
    say(24, 'claiming this ticket for the orange chat', '2026-11-04T13:00:00Z'),
    say(25, 'ok', '2026-11-04T14:00:00Z'),
    say(26, 'looks fine\nnot ok later in the text', '2026-11-04T15:00:00Z'),
    { ...worker, id: nextId++ }, // the same comment read twice (next day's re-read)
  ]
  const first = sentBack(comments)
  assert.deepEqual(first, [{ n: 21, ts: '2026-11-04T09:00:00Z' }, { n: 20, ts: '2026-11-04T10:00:00Z' }])
  assert.deepEqual(sentBack(comments, first), [])
})

test('serialize: go rows keep the old bytes; failed and sentBack are written one per line', () => {
  const text = serialize({
    readUntil: '2026-12-22T00:00:00Z',
    rows: [{ pr: 1, ts: 't1', verdict: 'go' }, { pr: 2, ts: 't2', verdict: 'no-go', failed: ['6'] }],
    sentBack: [{ n: 3, ts: 't3' }],
  })
  assert.match(text, /\n {4}\{"pr":1,"ts":"t1","verdict":"go"\},\n/)
  assert.match(text, /\n {4}\{"pr":2,"ts":"t2","verdict":"no-go","failed":\["6"\]\}\n/)
  assert.deepEqual(JSON.parse(text).sentBack, [{ n: 3, ts: 't3' }])
})

test('loop-station-refresh.yml watches first-reviews.json', () => {
  assert.match(wf('loop-station-refresh.yml'), /paths:[\s\S]*- writeups\/loop-station\/first-reviews\.json/)
})
