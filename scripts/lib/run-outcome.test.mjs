import { test } from 'node:test'
import assert from 'node:assert/strict'
import { classify, classifyComment, joinRuns, median, summarizeRuns, legacyClassifyComment, NOTE_MARKER } from './run-outcome.mjs'
import { buildRecord, writeRecord, conclusionOf, runMatchesSubject } from '../eval-ledger/record-run.mjs'
import { subjectFromLog } from '../eval-ledger/backfill.mjs'
import { validate } from '../eval-ledger/schema.mjs'

const win = { start: '2026-11-03T10:00:00Z', end: '2026-11-03T10:30:00Z' }
const at = '2026-11-03T10:10:00Z'
const note = (id, extra = '') => ({ id, created_at: at, user: { login: 'nuxt-harness[bot]' }, body: `${NOTE_MARKER}\n> 🤖 ${extra}` })
const agent = (id, body = 'my plan') => ({ id, created_at: at, user: { login: 'nuxt-harness[bot]' }, body })

test('1. run note + work-run breadcrumb (both marked) only → nothing', () => {
  const r = classify({ comments: [note(1, 'run note'), note(2, '<!-- work-run:5 -->')] }, win)
  assert.deepEqual(r.produced, ['nothing'])
})

test('2. planner’s own unmarked plan comment → comment with its id', () => {
  const r = classify({ comments: [note(1), agent(7, '<!-- pipeline-plan:v1 --> plan')] }, win)
  assert.deepEqual(r.produced, ['comment'])
  assert.deepEqual(r.produced_ids, [7])
})

test('3. commit pushed, no comment → commit', () => {
  const r = classify({ commits: [{ sha: 'abcdef123456', commit: { committer: { date: at } } }] }, win)
  assert.deepEqual(r.produced, ['commit'])
  assert.deepEqual(r.produced_ids, ['abcdef1'])
})

test('items outside the run window are not counted', () => {
  const r = classify({ comments: [{ ...agent(1), created_at: '2026-11-03T09:00:00Z' }] }, win)
  assert.deepEqual(r.produced, ['nothing'])
})

test('verdict comments and reviews count as verdict', () => {
  assert.equal(classifyComment({ user: { login: 'nuxt-harness[bot]' }, body: `${NOTE_MARKER}<!-- plan-review-verdict:no-go -->` }), 'verdict')
  assert.deepEqual(classify({ reviews: [{ id: 3, submitted_at: at }] }, win).produced, ['verdict'])
})

test('5. overlapping runs share; an exact run-link comment is credited only to its run', () => {
  const a = { run_id: 1, start: '2026-11-03T10:00:00Z', end: '2026-11-03T10:30:00Z' }
  const b = { run_id: 2, start: '2026-11-03T10:20:00Z', end: '2026-11-03T10:50:00Z' }
  const comments = [{ id: 10, body: 'x https://github.com/o/r/actions/runs/2' }, { id: 11, body: 'plain' }]
  const ja = joinRuns(a, [a, b], comments)
  assert.deepEqual(ja.overlap, ['2'])
  assert.equal(ja.attribution, 'shared')
  assert.deepEqual(ja.excludeIds, [10])
  const jb = joinRuns(b, [a, b], comments)
  assert.deepEqual(jb.overlap, ['1'])
  assert.deepEqual(jb.exactMine, [10])
  assert.equal(joinRuns(a, [a], []).attribution, 'exact')
})

test('8. revise no-op note (marked) only → nothing; success note + commit → commit', () => {
  assert.deepEqual(classify({ comments: [note(1, 'Revise produced no change')] }, win).produced, ['nothing'])
  const r = classify({ comments: [note(2, 'Revised')], commits: [{ sha: 'a'.repeat(40), commit: { author: { date: at } } }] }, win)
  assert.deepEqual(r.produced, ['commit'])
})

test('9. resolver "ended without resolving" note only → nothing', () => {
  assert.deepEqual(classify({ comments: [note(1, 'the resolver ended without resolving anything (#3002)')] }, win).produced, ['nothing'])
})

test('10. interpreter comment from interpret-act in the window → comment on that run’s record', async () => {
  const env = { REPO: 'o/r', RUN_ID: '9', RUN_ATTEMPT: '1', WORKFLOW_FILE: 'on-comment.yml', STAGE: 'interpret', ISSUE: '42', NEEDS_JSON: '{"interpret-act":{"result":"success"}}' }
  const api = async (p) => {
    if (p.includes('/actions/runs/9')) return { run_started_at: '2026-11-03T10:00:00Z' }
    if (p.includes('/pulls?')) return []
    if (p.includes('/issues/42/comments')) return [agent(77, 'Here is my reading of your comment.')]
    return []
  }
  const rec = await buildRecord({ env, api, listRecords: async () => [], rlEnd: { remaining: 3700, reset: 5 }, now: new Date('2026-11-03T10:30:00Z') })
  assert.deepEqual(rec.produced, ['comment'])
  assert.deepEqual(rec.produced_ids, [77])
  assert.equal(rec.api_calls, null) // no start read → null + reason
  assert.equal(rec.api_calls_reason, 'start-read-failed')
})

test('11. api_calls + token kind flow into the record', async () => {
  const env = { REPO: 'o/r', RUN_ID: '9', RUN_ATTEMPT: '1', WORKFLOW_FILE: 'plan-review.yml', STAGE: 'plan-review', ISSUE: '1', TOKEN_KIND: 'app', RL_START: '{"remaining":4000,"reset":5}', NEEDS_JSON: '{}' }
  const api = async (p) => (p.includes('/actions/runs/') ? { run_started_at: '2026-11-03T10:00:00Z' } : [])
  const rec = await buildRecord({ env, api, listRecords: async () => [], rlEnd: { remaining: 3700, reset: 5 } })
  assert.equal(rec.api_calls, 300)
  assert.equal(rec.token, 'app')
  assert.deepEqual(rec.produced, ['nothing'])
  const rec2 = await buildRecord({ env: { ...env, TOKEN_KIND: '' }, api, listRecords: async () => [], rlEnd: { remaining: 1, reset: 6 } })
  assert.equal(rec2.token, 'github_token')
  assert.equal(rec2.api_calls_reason, 'reset-window-changed')
})

test('median ignores nulls; weekly summary counts missing records', () => {
  assert.equal(median([300, null, 100, undefined, 200]), 200)
  assert.equal(median([null]), null)
  const s = summarizeRuns(
    [{ id: 1, workflow: 'w' }, { id: 2, workflow: 'w' }, { id: 3, workflow: 'w' }],
    [{ run_id: '1', produced: ['nothing'], api_calls: 100 }, { run_id: '2', produced: ['comment'], api_calls: null }],
  )
  assert.deepEqual(s.w, { runs: 3, produced: 1, nothing: 1, shared: 0, missing: 1, unknown: 0, api_calls_median: 100 })
})

test('6. two parallel writes land on distinct paths', async () => {
  const puts = []
  const fetchImpl = async (url, init) => {
    const method = init?.method || 'GET'
    if (method === 'PUT') { puts.push(url); return { status: 201, json: async () => ({}) } }
    return { status: 200, json: async () => ({}) } // branch exists
  }
  const base = { repo: 'o/r', token: 't', fetchImpl, sleep: async () => {} }
  const mk = (id) => ({ run_id: id, attempt: '1', workflow: 'w.yml', started_at: '2026-11-03T10:00:00Z' })
  const [a, b] = await Promise.all([writeRecord({ ...base, record: mk('1') }), writeRecord({ ...base, record: mk('2') })])
  assert.notEqual(a, b)
  assert.equal(new Set(puts).size, 2)
})

test('write: 409 is retried; an unreachable API throws (caller exits 0)', async () => {
  let n = 0
  const flaky = async (url, init) => {
    if ((init?.method || 'GET') === 'PUT') return { status: ++n < 3 ? 409 : 201, json: async () => ({}) }
    return { status: 200, json: async () => ({}) }
  }
  await writeRecord({ repo: 'o/r', token: 't', fetchImpl: flaky, sleep: async () => {}, record: { run_id: '1', attempt: '1', workflow: 'w', started_at: '2026-11-03T10:00:00Z' } })
  assert.equal(n, 3)
  await assert.rejects(writeRecord({ repo: 'o/r', token: 't', fetchImpl: async () => { throw new Error('down') }, record: { run_id: '1', attempt: '1', started_at: '2026-11-03' } }))
})

// T7 (#3253): `epics/<n>.json` is rewritten on a hand retry. GitHub needs the file's sha to update it.
function contentsApi({ existingSha = null, rejectShaless = false } = {}) {
  const puts = []
  const fetchImpl = async (url, init) => {
    const method = init?.method || 'GET'
    if (method === 'GET' && url.includes('/contents/')) {
      return existingSha ? { status: 200, json: async () => ({ sha: existingSha }) } : { status: 404, json: async () => ({}) }
    }
    if (method === 'PUT') {
      const body = JSON.parse(init.body)
      puts.push(body)
      if (rejectShaless && !body.sha) return { status: 422, json: async () => ({ message: 'sha wasn\'t supplied' }) }
      return { status: 200, json: async () => ({}) }
    }
    return { status: 200, json: async () => ({}) } // branch exists
  }
  return { puts, fetchImpl }
}
const epicRecord = { epic: 7, runs: 8 }
test('T7. overwrite: an existing file\'s sha is sent on the PUT; a new file (404) gets none', async () => {
  const a = contentsApi({ existingSha: 'abc' })
  await writeRecord({ repo: 'o/r', token: 't', record: epicRecord, path: 'epics/7.json', message: 'm', overwrite: true, fetchImpl: a.fetchImpl, sleep: async () => {} })
  assert.equal(a.puts.at(-1).sha, 'abc')
  const b = contentsApi()
  await writeRecord({ repo: 'o/r', token: 't', record: epicRecord, path: 'epics/7.json', message: 'm', overwrite: true, fetchImpl: b.fetchImpl, sleep: async () => {} })
  assert.equal('sha' in b.puts.at(-1), false)
})
test('T7. a file that already exists (422 without sha) fails without overwrite and is updated with it', async () => {
  const a = contentsApi({ existingSha: 'abc', rejectShaless: true })
  await assert.rejects(writeRecord({ repo: 'o/r', token: 't', record: epicRecord, path: 'epics/7.json', message: 'm', fetchImpl: a.fetchImpl, sleep: async () => {} }), /HTTP 422/)
  assert.equal(a.puts.length, 3)
  const b = contentsApi({ existingSha: 'abc', rejectShaless: true })
  assert.equal(await writeRecord({ repo: 'o/r', token: 't', record: epicRecord, path: 'epics/7.json', message: 'm', overwrite: true, fetchImpl: b.fetchImpl, sleep: async () => {} }), 'epics/7.json')
  assert.equal(b.puts.length, 1)
})
test('T7. overwrite re-reads the sha on a 409 retry, so a parallel writer\'s update is picked up', async () => {
  let sha = 'one'; let n = 0; const puts = []
  const fetchImpl = async (url, init) => {
    const method = init?.method || 'GET'
    if (method === 'GET' && url.includes('/contents/')) return { status: 200, json: async () => ({ sha }) }
    if (method === 'PUT') { puts.push(JSON.parse(init.body).sha); if (++n === 1) { sha = 'two'; return { status: 409, json: async () => ({}) } } return { status: 200, json: async () => ({}) } }
    return { status: 200, json: async () => ({}) }
  }
  await writeRecord({ repo: 'o/r', token: 't', record: epicRecord, path: 'epics/7.json', message: 'm', overwrite: true, fetchImpl, sleep: async () => {} })
  assert.deepEqual(puts, ['one', 'two'])
})

test('record-run CLI exits 0 even when the API is unreachable', async () => {
  const { spawnSync } = await import('node:child_process')
  const r = spawnSync(process.execPath, ['scripts/eval-ledger/record-run.mjs'], {
    env: { ...process.env, REPO: 'o/r', RUN_ID: '1', GH_TOKEN: 't', DATA_TOKEN: 't', GITHUB_API_URL: 'http://127.0.0.1:9' },
    encoding: 'utf8',
  })
  assert.equal(r.status, 0)
  assert.match(r.stdout, /run record skipped/)
})

test('conclusionOf: cancelled/failure win; skipped-only is skipped', () => {
  assert.equal(conclusionOf('{"a":{"result":"success"},"b":{"result":"cancelled"}}'), 'cancelled')
  assert.equal(conclusionOf('{"a":{"result":"failure"}}'), 'failure')
  assert.equal(conclusionOf('{"a":{"result":"skipped"}}'), 'skipped')
  assert.equal(conclusionOf('garbage'), 'unknown')
})

test('7. backfill: legacy rule + subject from log; nothing rows keep the run URL', async () => {
  assert.deepEqual(subjectFromLog('  ISSUE: 123\n', 'main'), { issue: 123, pr: null })
  assert.deepEqual(subjectFromLog('', 'work-45'), { issue: 45, pr: null })
  assert.deepEqual(subjectFromLog('nothing here', 'main'), { issue: null, pr: null })
  // old comments carry no marker: the legacy rule recognises the workflow's own notes by header text
  assert.equal(legacyClassifyComment({ user: { login: 'nuxt-harness[bot]' }, body: '> 🤖 **pi.dev harness** · agent pipeline (CI) · _revision (#2446)_\n\nx' }), null)
  assert.equal(legacyClassifyComment({ user: { login: 'nuxt-harness[bot]' }, body: 'real plan text' }), 'comment')
  const env = { REPO: 'o/r', RUN_ID: '5', RUN_ATTEMPT: '1', WORKFLOW_FILE: 'work-issue-pidev.yml', STAGE: 'backfill', RULE: 'legacy', SOURCE: 'backfill', ISSUE: '123', NEEDS_JSON: '{}' }
  const api = async (p) => (p.includes('/actions/runs/') ? { run_started_at: '2026-10-25T10:00:00Z' } : p.includes('/issues/123/comments') ? [{ id: 1, created_at: '2026-10-25T10:05:00Z', user: { login: 'nuxt-harness[bot]' }, body: '> 🤖 **pi.dev harness** · _revision (#2446)_' }] : [])
  const rec = await buildRecord({ env, api, listRecords: async () => [], rlEnd: { error: 'backfill' }, now: new Date('2026-10-25T10:30:00Z') })
  assert.equal(rec.source, 'backfill')
  assert.equal(rec.rule, 'legacy')
  assert.deepEqual(rec.produced, ['nothing'])
  assert.equal(rec.ref, 'https://github.com/o/r/actions/runs/5')
})

// ── through the real record builder (bot filter, PR-by-branch lookup, overlap exclusion) ──
let runsList = []
const mkApi = (comments) => async (p) => {
  if (p.includes('/actions/runs/')) return { run_started_at: '2026-11-03T10:00:00Z' }
  if (p.includes('/actions/workflows/')) return { workflow_runs: runsList }
  if (p.includes('/pulls?')) return [{ number: 99 }]
  if (p.endsWith('/issues/42')) return { number: 42, title: 'Fix the thing' }
  if (p.includes('/issues/42/')) return comments
  return []
}
const base = { REPO: 'o/r', RUN_ID: '9', RUN_ATTEMPT: '1', WORKFLOW_FILE: 'plan-review.yml', STAGE: 'plan-review', ISSUE: '42', NEEDS_JSON: '{}' }
const build = (env, comments, listRecords = async () => []) =>
  buildRecord({ env: { ...base, ...env }, api: mkApi(comments), listRecords, rlEnd: { remaining: 1, reset: 5 }, now: new Date('2026-11-03T10:30:00Z') })

test('buildRecord: marked notes only → nothing; a human’s comment is not agent output', async () => {
  const human = { id: 3, created_at: at, user: { login: 'someone' }, body: 'hi' }
  assert.deepEqual((await build({}, [note(1), note(2), human])).produced, ['nothing'])
})

test('buildRecord: the agent’s own unmarked comment is never lost (with the PR looked up by branch)', async () => {
  const rec = await build({}, [note(1), agent(7, 'the plan')])
  assert.deepEqual(rec.produced, ['comment'])
  assert.deepEqual(rec.produced_ids, [7])
  assert.equal(rec.pr, 99)
  assert.match(rec.model, /^claude-/) // default tier from the models file
})

test('buildRecord: an overlapping sibling run’s comment is excluded from this run', async () => {
  const sibling = async () => [{ workflow: 'plan-review.yml', issue: 42, run_id: '8', started_at: '2026-11-03T09:50:00Z', ended_at: '2026-11-03T10:20:00Z' }]
  const rec = await build({}, [agent(7, 'sibling plan')], sibling)
  assert.deepEqual(rec.overlap, ['8'])
})

test('buildRecord: an in-flight same-workflow run (no record yet) is flagged as overlap', async () => {
  runsList = [{ id: 8, head_branch: 'work-42', run_started_at: '2026-11-03T10:05:00Z', updated_at: '2026-11-03T10:40:00Z' }, { id: 9, head_branch: 'work-42', run_started_at: '2026-11-03T10:00:00Z', updated_at: '2026-11-03T10:30:00Z' }, { id: 7, head_branch: 'work-42', run_started_at: '2026-11-03T08:00:00Z', updated_at: '2026-11-03T08:30:00Z' }]
  try {
    const rec = await build({}, [agent(7, 'x')])
    assert.deepEqual(rec.overlap, ['8']) // not itself, not the run that ended before this one began
    assert.equal(rec.attribution, 'shared')
  } finally { runsList = [] }
})

test('overlap needs the same issue/PR: overlapping runs on different issues are not flagged, same issue are', async () => {
  const win = { run_started_at: '2026-11-03T10:05:00Z', updated_at: '2026-11-03T10:40:00Z' }
  try {
    runsList = [{ id: 8, head_branch: 'work-77', pull_requests: [{ number: 5 }], ...win }]
    const other = await build({}, [])
    assert.deepEqual(other.overlap, [])
    assert.equal(other.attribution, 'exact')
    assert.deepEqual(other.produced, ['nothing']) // a run that made nothing still records nothing
    runsList = [{ id: 8, head_branch: 'work-42', ...win }]
    const mine = await build({}, [])
    assert.deepEqual(mine.overlap, ['8'])
    // the other side of the pair (run 8 on the same issue, seeing run 9) flags too
    runsList = [{ id: 9, head_branch: 'work-42', run_started_at: '2026-11-03T10:00:00Z', updated_at: '2026-11-03T10:30:00Z' }]
    const peer = await buildRecord({ env: { ...base, RUN_ID: '8' }, api: async (p) => p.includes('/actions/runs/') ? { run_started_at: win.run_started_at } : p.includes('/actions/workflows/') ? { workflow_runs: runsList } : p.includes('/pulls?') ? [{ number: 99 }] : [], listRecords: async () => [], rlEnd: { remaining: 1, reset: 5 }, now: new Date('2026-11-03T10:40:00Z') })
    assert.deepEqual(peer.overlap, ['9'])
  } finally { runsList = [] }
})

// ── real-shaped in-flight runs (#3364): agent runs all report head_branch main, pull_requests [] ──
const real = (id, event, display_title, start = '2026-11-03T10:05:00Z', end = '2026-11-03T10:40:00Z') =>
  ({ id, event, display_title, head_branch: 'main', pull_requests: [], run_started_at: start, updated_at: end })

test('T1. two overlapping workflow_dispatch runs of work-issue-pidev on #42 flag each other (both sides)', async () => {
  const env = { WORKFLOW_FILE: 'work-issue-pidev.yml', STAGE: 'plan' }
  try {
    runsList = [real(8, 'workflow_dispatch', '#42 · build'), real(9, 'workflow_dispatch', '#42 · plan', '2026-11-03T10:00:00Z', '2026-11-03T10:30:00Z')]
    const a = await build({ ...env, RUN_ID: '9' }, [])
    assert.deepEqual(a.overlap, ['8'])
    assert.equal(a.attribution, 'shared')
    const b = await build({ ...env, RUN_ID: '8' }, [])
    assert.deepEqual(b.overlap, ['9'])
    assert.equal(b.attribution, 'shared')
  } finally { runsList = [] }
})

test('T2. two overlapping issue_comment runs of on-comment on #42 (title = the issue title) flag each other', async () => {
  const env = { WORKFLOW_FILE: 'on-comment.yml', STAGE: 'interpret' }
  try {
    runsList = [real(8, 'issue_comment', 'Fix the thing'), real(9, 'issue_comment', 'Fix the thing', '2026-11-03T10:00:00Z', '2026-11-03T10:30:00Z')]
    const a = await build({ ...env, RUN_ID: '9' }, [])
    assert.deepEqual(a.overlap, ['8'])
    assert.equal(a.attribution, 'shared')
    const b = await build({ ...env, RUN_ID: '8' }, [])
    assert.deepEqual(b.overlap, ['9'])
    assert.equal(b.attribution, 'shared')
  } finally { runsList = [] }
})

test('T3. overlapping runs on a different ticket are not flagged (#77, #420, another title, a comment run citing #42)', async () => {
  try {
    for (const [wf, r] of [
      ['work-issue-pidev.yml', real(8, 'workflow_dispatch', '#77 · plan')],
      ['work-issue-pidev.yml', real(8, 'workflow_dispatch', '#420 · plan')],
      ['on-comment.yml', real(8, 'issue_comment', 'Another issue')],
      ['on-comment.yml', real(8, 'issue_comment', 'Follow-up to the thing (#42)')],
    ]) {
      runsList = [r]
      const rec = await build({ WORKFLOW_FILE: wf }, [])
      assert.deepEqual(rec.overlap, [], r.display_title)
      assert.equal(rec.attribution, 'exact', r.display_title)
    }
  } finally { runsList = [] }
})

test('T3. runMatchesSubject: #N on a word boundary for dispatch runs, exact title for comment runs, branch/PR fallback', () => {
  const ctx = { subjects: [42, 99], title: 'Fix the thing', branch: 'work-42', pr: 99 }
  const r = (event, display_title, extra = {}) => ({ event, display_title, head_branch: 'main', pull_requests: [], ...extra })
  assert.equal(runMatchesSubject(r('workflow_dispatch', '#42 · plan'), ctx), true)
  assert.equal(runMatchesSubject(r('workflow_dispatch', 'build-review #99'), ctx), true) // the PR number counts too
  assert.equal(runMatchesSubject(r('workflow_dispatch', 'fix-ci #42'), ctx), true)
  assert.equal(runMatchesSubject(r('workflow_dispatch', '#420 · plan'), ctx), false)
  assert.equal(runMatchesSubject(r('workflow_dispatch', '#77 · plan'), ctx), false)
  assert.equal(runMatchesSubject(r('issue_comment', 'Fix the thing'), ctx), true)
  assert.equal(runMatchesSubject(r('issue_comment', 'Follow-up to the thing (#42)'), ctx), false)
  assert.equal(runMatchesSubject(r('issue_comment', 'Fix the thing'), { ...ctx, title: null }), false)
  assert.equal(runMatchesSubject(r('workflow_run', 'Build review (workflow run)'), ctx), false) // known gap: no number
  assert.equal(runMatchesSubject(r('workflow_run', 'x', { head_branch: 'work-42' }), ctx), true)
  assert.equal(runMatchesSubject(r('workflow_run', 'x', { pull_requests: [{ number: 99 }] }), ctx), true)
})

test('the unmarked auto-merge note from the real PR #3308 is the reason every workflow note carries the marker', () => {
  const real = { id: 5, created_at: at, user: { login: 'nuxt-harness[bot]' }, body: '<!-- automerge-ci-missing -->\n⏸️ **Not auto-merged — `CI Gate` never reported.**' }
  assert.equal(classifyComment(real), 'comment') // unmarked: indistinguishable from agent output
  assert.equal(classifyComment({ ...real, body: real.body.replace('\n', '\n<!-- pipeline-note -->\n') }), null)
})

test('tierModel reads the tier from the models file, unknown when unreadable', async () => {
  const { tierModel } = await import('../eval-ledger/record-run.mjs')
  assert.match(tierModel('review'), /^claude-/)
  assert.equal(tierModel('review', '/nonexistent.json'), 'unknown')
})

test('backfill: skipped runs are not recorded; listing pages past 100', async () => {
  const { isRecordable, listAllRuns } = await import('../eval-ledger/backfill.mjs')
  assert.equal(isRecordable({ conclusion: 'skipped' }), false)
  assert.equal(isRecordable({ conclusion: 'success' }), true)
  const pages = []
  const get = async (p) => { pages.push(p); const n = Number(/&page=(\d+)/.exec(p)[1]); return { workflow_runs: Array.from({ length: n < 3 ? 100 : 5 }, (_, i) => ({ id: n * 1000 + i })) } }
  assert.equal((await listAllRuns(get, 'o/r', 'w.yml', 'a', 'b')).length, 205)
  assert.equal(pages.length, 3)
})

// ── commit lookup through buildRecord (cases 3, 8, 9 end to end, not hand-built lists) ──
const commitAt = (sha, date) => ({ sha, commit: { committer: { date } } })
const mkApiCommits = ({ comments = [], prCommits = [], branchCommits = [], pr = true }) => async (p) => {
  if (p.includes('/actions/runs/')) return { run_started_at: '2026-11-03T10:00:00Z' }
  if (p.includes('/pulls?')) return pr ? [{ number: 99 }] : []
  if (p.includes('/pulls/99/commits')) return prCommits
  if (p.includes('/commits?sha=')) return branchCommits
  if (p.includes('/issues/')) return comments
  return []
}
const buildC = (opts) => buildRecord({ env: { ...base }, api: mkApiCommits(opts), listRecords: async () => [], rlEnd: { remaining: 1, reset: 5 }, now: new Date('2026-11-03T10:30:00Z') })

test('3 (buildRecord). commit on the PR, no comment → commit', async () => {
  const rec = await buildC({ prCommits: [commitAt('abcdef123456', at)] })
  assert.deepEqual(rec.produced, ['commit'])
  assert.deepEqual(rec.produced_ids, ['abcdef1'])
})

test('3 (buildRecord). no PR yet: the branch’s commits since the run start count', async () => {
  const rec = await buildC({ pr: false, branchCommits: [commitAt('1234567abcdef', at)] })
  assert.deepEqual(rec.produced, ['commit'])
})

test('3 (buildRecord). a commit from before the run is not this run’s output', async () => {
  const rec = await buildC({ prCommits: [commitAt('abcdef123456', '2026-11-03T08:00:00Z')] })
  assert.deepEqual(rec.produced, ['nothing'])
})

test('8 (buildRecord). revise no-op note only → nothing; note + commit → commit', async () => {
  assert.deepEqual((await buildC({ comments: [note(1, 'Revise produced no change')] })).produced, ['nothing'])
  const rec = await buildC({ comments: [note(2, 'Revised')], prCommits: [commitAt('abcdef123456', at)] })
  assert.deepEqual(rec.produced, ['commit'])
})

test('9 (buildRecord). resolver "ended without resolving" note only → nothing', async () => {
  const rec = await buildC({ comments: [note(1, 'the resolver ended without resolving anything (#3002)')] })
  assert.deepEqual(rec.produced, ['nothing'])
})

test('buildRecord: the agent’s own reply without the marker is kept; with the marker it would be dropped', async () => {
  const kept = await buildC({ comments: [agent(5, 'Answer to your question')] })
  assert.deepEqual(kept.produced, ['comment'])
  const dropped = await buildC({ comments: [agent(6, `${NOTE_MARKER}\nAnswer to your question`)] })
  assert.deepEqual(dropped.produced, ['nothing'])
})

// #4317: a fix-ci record names why the run pushed no fix, and the precheck verdict.
test('buildRecord (fix-ci): a guard refusal is recorded as no_commit_reason guard-refused, with the precheck', async () => {
  const needs = {
    fixbot: { result: 'success', outputs: { proceed: 'true', mode: 'fix', precheck: 'still-red' } },
    fix: { result: 'success', outputs: { go: 'true', moved: 'false', refused: 'true', committed: 'true' } },
  }
  const env = { ...base, WORKFLOW_FILE: 'fix-ci-on-failure.yml', STAGE: 'fix-ci', PR: '42', ISSUE: '', NEEDS_JSON: JSON.stringify(needs) }
  const rec = await buildRecord({ env, api: mkApi([]), listRecords: async () => [], rlEnd: { remaining: 1, reset: 5 }, now: new Date('2026-11-03T10:30:00Z') })
  assert.equal(rec.no_commit_reason, 'guard-refused')
  assert.equal(rec.precheck, 'still-red')
  // validate keeps both fields (the record is what validate returned)
  assert.equal(validate(rec).record.no_commit_reason, 'guard-refused')
  assert.equal(validate(rec).record.precheck, 'still-red')
})

test('buildRecord: a non-fix-ci stage writes neither no_commit_reason nor precheck', async () => {
  const needs = { fixbot: { result: 'success', outputs: { proceed: 'false', skip_reason: 'blocked', precheck: 'still-red' } } }
  const rec = await buildRecord({ env: { ...base, NEEDS_JSON: JSON.stringify(needs) }, api: mkApi([]), listRecords: async () => [], rlEnd: { remaining: 1, reset: 5 }, now: new Date('2026-11-03T10:30:00Z') })
  assert.ok(!('no_commit_reason' in rec))
  assert.ok(!('precheck' in rec))
})

// ── #5122: a ticket rewrite counts as an edit, not "nothing" ──
const rewrite = (id, nums = '5013,5014') => ({
  id, created_at: at, user: { login: 'nuxt-harness[bot]' },
  body: `${NOTE_MARKER}\n<!-- ticket-rewrite:${nums} -->\n> 🤖 **pi.dev harness** · agent pipeline (CI) · _ticket rewrite (#3787)_\n\n🔁 Rewrote #5013, #5014 from the review; checking again.`,
})

test('#5122 T1 a rewrite note → produced edit, its tickets in produced_refs, its id in produced_ids', () => {
  assert.equal(classifyComment(rewrite(5)), 'edit')
  const r = classify({ comments: [note(1, 'run note'), rewrite(5)] }, win)
  assert.deepEqual(r.produced, ['edit'])
  assert.deepEqual(r.produced_refs, ['#5013', '#5014'])
  assert.deepEqual(r.produced_ids, [5])
})

test('#5122 T2 a plain pipeline note (no rewrite marker) → nothing, produced_refs []', () => {
  const r = classify({ comments: [note(1, '🔁 Rewrote #5013 from the review; checking again.')] }, win)
  assert.deepEqual(r.produced, ['nothing'])
  assert.deepEqual(r.produced_refs, [])
})

test('#5122 T3 buildRecord with a rewrite note on the epic writes produced edit + produced_refs', async () => {
  const env = { REPO: 'o/r', RUN_ID: '9', RUN_ATTEMPT: '1', WORKFLOW_FILE: 'ticket-revise.yml', STAGE: 'ticket-revise', ISSUE: '4605', NEEDS_JSON: '{}' }
  const api = async (p) => {
    if (p.includes('/actions/runs/9')) return { run_started_at: '2026-11-03T10:00:00Z' }
    if (p.includes('/pulls?')) return []
    if (p.includes('/issues/4605/comments')) return [rewrite(88, '5013')]
    return []
  }
  const rec = await buildRecord({ env, api, listRecords: async () => [], rlEnd: { remaining: 3700, reset: 5 }, now: new Date('2026-11-03T10:30:00Z') })
  assert.deepEqual(rec.produced, ['edit'])
  assert.deepEqual(rec.produced_refs, ['#5013'])
  assert.deepEqual(rec.produced_ids, [88])
})

// ── #5478: per-run token split from the pi job's `usage` output ──
const workNeeds = (usage) => JSON.stringify({ 'work-pi': { result: 'success', outputs: usage === undefined ? {} : { usage } }, record: { result: 'success', outputs: {} } })

// covers: T5
test('#5478 T5: buildRecord stores work-pi usage as tokens + turns, and validate keeps them', async () => {
  const usage = JSON.stringify({ input: 110, output: 25, cacheRead: 1000, cacheWrite: 50, turns: 2 })
  const rec = await build({ WORKFLOW_FILE: 'work-issue-pidev.yml', STAGE: 'work', NEEDS_JSON: workNeeds(usage) }, [])
  assert.deepEqual(rec.tokens, { input: 110, output: 25, cache_read: 1000, cache_write: 50 })
  assert.equal(rec.turns, 2)
  assert.equal(rec.cost_usd, null)
  const v = validate(rec)
  assert.equal(v.ok, true)
  assert.deepEqual(v.record.tokens, { input: 110, output: 25, cache_read: 1000, cache_write: 50 })
  assert.equal(v.record.turns, 2)
})

// covers: T6
test('#5478 T6: missing or unparsable usage → tokens null (never zeros); validate nulls a negative or missing part', async () => {
  const missing = await build({ WORKFLOW_FILE: 'work-issue-pidev.yml', STAGE: 'work', NEEDS_JSON: workNeeds(undefined) }, [])
  assert.equal(missing.tokens, null)
  assert.equal(missing.turns, null)
  const junk = await build({ WORKFLOW_FILE: 'work-issue-pidev.yml', STAGE: 'work', NEEDS_JSON: workNeeds('{not json') }, [])
  assert.equal(junk.tokens, null)
  const neg = validate({ ts: '2026-11-03T10:30:00Z', flow: 'f', harness: 'pi', model: 'm', tokens: { input: -1, output: 0, cache_read: 0, cache_write: 0 } })
  assert.equal(neg.record.tokens, null)
  const part = validate({ ts: '2026-11-03T10:30:00Z', flow: 'f', harness: 'pi', model: 'm', tokens: { input: 1, output: 2, cache_read: 3 } })
  assert.equal(part.record.tokens, null)
  const extra = validate({ ts: '2026-11-03T10:30:00Z', flow: 'f', harness: 'pi', model: 'm', tokens: { input: 1, output: 2, cache_read: 3, cache_write: 4, secret: 'x' } })
  assert.deepEqual(extra.record.tokens, { input: 1, output: 2, cache_read: 3, cache_write: 4 })
  const legacy = validate({ ts: '2026-11-03T10:30:00Z', flow: 'f', harness: 'pi', model: 'm' })
  assert.equal('tokens' in legacy.record, false) // rows that never had the key keep their shape
})
