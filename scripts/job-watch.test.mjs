// #5755 — one mail when a scheduled job breaks, none while everything works.
// Run: node --test scripts/job-watch.test.mjs
// Every rule is driven through main() — the code path the workflow runs — against a fake GitHub
// (issues, runs, jobs) and a fake Resend; the workflow files and digests.yml are the real ones
// unless a test swaps digests.yml.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdtempSync, chmodSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CLOCK_JOBS } from '../pocs/status/server/utils/clock-jobs.ts'
import { main, workflowName, readMarker, writeMarker, MARKER, BOT_LOGIN, isClockRun, runOutcome } from './job-watch.mjs'

const root = new URL('../', import.meta.url)
const realRead = (p) => readFileSync(new URL(p, root), 'utf8')
const H = 3600_000
const NOW = Date.parse('2026-12-25T12:00:00Z')
const names = Object.fromEntries(CLOCK_JOBS.map((j) => [j.workflow, workflowName(realRead(`.github/workflows/${j.workflow}`))]))
const every = Object.fromEntries(CLOCK_JOBS.map((j) => [j.workflow, j.every]))

let nextId = 1
const iso = (t) => new Date(t).toISOString()
function clockRun(wf, at, conclusion = 'success', extra = {}) {
  const id = nextId++
  return { id, html_url: `https://github.com/o/r/actions/runs/${id}`, event: 'workflow_dispatch', status: 'completed', conclusion, created_at: iso(at), display_title: names[wf], actor: { login: 'nuxt-harness[bot]' }, ...extra }
}
const GOOD_AGE = { hour: 0.5 * H, day: 5 * H, week: 48 * H, month: 240 * H }
/** Every job ran fine recently, as seen at `at`. */
function healthyRuns(at = NOW) {
  return Object.fromEntries(CLOCK_JOBS.map((j) => [j.workflow, [clockRun(j.workflow, at - GOOD_AGE[j.every])]]))
}

/** A fake GitHub whose issues persist across checks, so a sequence of checks behaves like the real cron. */
function world({ runs = healthyRuns(), issues = [], filler = 0, digests = null } = {}) {
  const w = { runs, issues, filler, digests, jobCounts: {}, unreadable: new Set(), issuesBroken: false, mails: [], mutations: [], nextIssue: 500, firstAnswer: {}, waits: [] }
  return w
}
function issuesPage(w, page) {
  if (w.issuesBroken) throw new Error('HTTP 502: Bad Gateway')
  const filler = Array.from({ length: w.filler }, (_, i) => ({ number: i + 1, body: 'unrelated', user: { login: 'someone' }, created_at: iso(NOW - 1000 * H) }))
  const all = [...filler, ...w.issues.filter((i) => i.state === 'open')]
  return all.slice((page - 1) * 100, page * 100)
}
function workflowRuns(w, wf) {
  if (w.unreadable.has(wf)) throw new Error('HTTP 403: Resource not accessible by integration')
  if (w.firstAnswer[wf]) {
    // GitHub answering once with an old list (#5774): served on the next read only.
    const old = w.firstAnswer[wf]
    delete w.firstAnswer[wf]
    return { total_count: old.length, workflow_runs: old }
  }
  return { total_count: (w.runs[wf] || []).length, workflow_runs: w.runs[wf] || [] }
}
const API_ROUTES = [
  [/^repos\/o\/r\/issues\?state=open&per_page=100&page=(\d+)$/, (w, m) => issuesPage(w, Number(m[1]))],
  [/^repos\/o\/r\/actions\/workflows\/([^/]+)\/runs\?event=workflow_dispatch&actor=nuxt-harness%5Bbot%5D&per_page=100$/, (w, m) => workflowRuns(w, m[1])],
  [/^repos\/o\/r\/actions\/runs\/(\d+)\/jobs\?per_page=1$/, (w, m) => ({ total_count: w.jobCounts[m[1]] ?? 1, jobs: [] })],
]
// The issues and runs reads must trim with --jq (#5774); the fake runs the real jq filter on its answer.
const MUST_TRIM = [API_ROUTES[0][0], API_ROUTES[1][0]]
function fakeApi(w, args) {
  const path = args[1]
  for (const [re, handle] of API_ROUTES) {
    const m = path.match(re)
    if (!m) continue
    const input = JSON.stringify(handle(w, m))
    if (!MUST_TRIM.includes(re)) return input
    if (args[2] !== '--jq') throw new Error(`missing --jq for ${path}`)
    return execFileSync('jq', ['-c', args[3]], { input }).toString()
  }
  throw new Error(`unexpected api path ${path}`)
}
const bodyOf = (args) => args[args.indexOf('--body') + 1]
const issueOf = (w, args) => w.issues.find((i) => i.number === Number(args[2]))
const ISSUE_VERBS = {
  create: (w, args) => w.issues.push({ number: w.nextIssue++, state: 'open', body: bodyOf(args), user: { login: BOT_LOGIN }, created_at: iso(NOW) }),
  edit: (w, args) => { issueOf(w, args).body = bodyOf(args) },
  close: (w, args) => { issueOf(w, args).state = 'closed' },
  comment: () => {},
}
function fakeGh(w) {
  return (args) => {
    if (args[0] === 'api') {
      w.apiCalls = [...(w.apiCalls || []), args]
      return fakeApi(w, args)
    }
    w.mutations.push(args)
    ISSUE_VERBS[args[1]](w, args)
    return ''
  }
}
async function check(w, { now = NOW, env = {}, fetchStatus = 200, log = null } = {}) {
  const before = w.mails.length
  const mutationsBefore = w.mutations.length
  const fetch = async (url, init) => {
    const ok = fetchStatus >= 200 && fetchStatus < 300
    if (ok) w.mails.push(JSON.parse(init.body))
    return { ok, status: fetchStatus }
  }
  const readFile = (p) => (p === '.github/digests.yml' && w.digests !== null ? w.digests : realRead(p))
  const fullEnv = { REPO: 'o/r', RESEND_API_KEY: 'k', EMAIL_FROM: 'a@b', EMAIL_TO: 'c@d', GITHUB_EVENT_NAME: 'workflow_run', ...env }
  const sleep = async (ms) => { w.waits.push(ms) }
  const code = await main([], { gh: fakeGh(w), fetch, readFile, env: fullEnv, log: (l) => log?.push(l), now, sleep })
  return { code, mailed: w.mails.slice(before), mutated: w.mutations.slice(mutationsBefore) }
}
const openTickets = (w) => w.issues.filter((i) => i.state === 'open')
const savedState = (w) => readMarker(openTickets(w)[0]?.body)
/** Newest first: `conclusions[0]` is the newest run, one per period back from `at`. */
function runsOf(wf, conclusions, at = NOW) {
  const step = { hour: H, day: 24 * H, week: 7 * 24 * H, month: 30 * 24 * H }[every[wf]]
  return conclusions.map((c, i) => clockRun(wf, at - GOOD_AGE[every[wf]] - i * step, c))
}

// covers: T1
test('T1 the rule: one broken job on three checks → one mail; works again → closed, no mail; breaks again → one new mail', async () => {
  const w = world()
  assert.equal((await check(w)).mailed.length, 0, 'healthy → silent')
  assert.equal(w.mutations.length, 0, 'healthy → no ticket at all')

  w.runs['weekly.yml'] = runsOf('weekly.yml', ['failure', 'success'])
  const first = await check(w)
  assert.equal(first.mailed.length, 1)
  assert.match(first.mailed[0].subject, /^⏰ Scheduled job broken: weekly\.yml$/)
  assert.match(first.mailed[0].text, /weekly\.yml — Monday chores[^\n]*the last run failed \(failure\) — https:\/\/github\.com\/o\/r\/actions\/runs\/\d+/)
  assert.equal((await check(w)).mailed.length, 0)
  assert.equal((await check(w)).mailed.length, 0)
  assert.equal(openTickets(w).length, 1)
  assert.equal(savedState(w).jobs['weekly.yml'], 'broken')

  w.runs['weekly.yml'] = runsOf('weekly.yml', ['success', 'failure'])
  const fixed = await check(w)
  assert.equal(fixed.mailed.length, 0)
  assert.equal(openTickets(w).length, 0, 'ticket closed')
  assert.ok(fixed.mutated.some((a) => a[1] === 'close'))

  w.runs['weekly.yml'] = runsOf('weekly.yml', ['failure', 'success'])
  assert.equal((await check(w)).mailed.length, 1, 'breaks again → one new mail')
  assert.equal(openTickets(w).length, 1)
})

// covers: T2
test('T2 a refused mail saves nothing and touches no ticket; the next check mails', async () => {
  const w = world()
  w.runs['weekly.yml'] = runsOf('weekly.yml', ['failure', 'success'])
  const refused = await check(w, { fetchStatus: 500 })
  assert.equal(refused.code, 1)
  assert.deepEqual(refused.mutated, [])
  const noSettings = await check(w, { env: { RESEND_API_KEY: '' } })
  assert.equal(noSettings.code, 1)
  assert.deepEqual(noSettings.mutated, [])
  assert.equal(w.mails.length, 0)
  const next = await check(w)
  assert.equal(next.code, 0)
  assert.equal(next.mailed.length, 1)
  assert.equal(openTickets(w).length, 1)
})

// covers: T3
test('T3 hourly job: one failure between good runs → nothing; two in a row → mail', async () => {
  const w = world()
  w.runs['automerge-epic-subpr.yml'] = runsOf('automerge-epic-subpr.yml', ['success', 'failure', 'success'])
  assert.equal((await check(w)).mailed.length, 0)
  w.runs['automerge-epic-subpr.yml'] = runsOf('automerge-epic-subpr.yml', ['failure', 'success', 'failure'])
  assert.equal((await check(w)).mailed.length, 0)
  w.runs['automerge-epic-subpr.yml'] = runsOf('automerge-epic-subpr.yml', ['failure', 'failure', 'success'])
  const m = await check(w)
  assert.equal(m.mailed.length, 1)
  assert.match(m.mailed[0].text, /the last two runs failed/)
})

// covers: T4
test('T4 jobs that work only on some days: one failed last run → mail (weekly row, digests weekly:mon, pipeline-review)', async () => {
  for (const wf of ['weekly.yml', 'quality-digest.yml', 'pipeline-review.yml']) {
    const w = world()
    w.runs[wf] = runsOf(wf, ['failure', 'success'])
    const m = await check(w)
    assert.equal(m.mailed.length, 1, wf)
    assert.equal(m.mailed[0].subject, `⏰ Scheduled job broken: ${wf}`)
  }
})

// covers: T4
test('T4 the send days come from digests.yml: housekeeping weekly:mon → one failure mails; daily → nothing', async () => {
  const weeklyHk = 'housekeeping:\n  schedule: weekly:mon\n  deliver: [issue]\n'
  const dailyHk = 'housekeeping:\n  schedule: daily\n  deliver: [issue]\n'
  const a = world({ digests: weeklyHk })
  a.runs['housekeeping.yml'] = runsOf('housekeeping.yml', ['failure', 'success'])
  assert.equal((await check(a)).mailed.length, 1)
  const b = world({ digests: dailyHk })
  b.runs['housekeeping.yml'] = runsOf('housekeeping.yml', ['failure', 'success'])
  assert.equal((await check(b)).mailed.length, 0)
})

// covers: T5
test('T5 a daily job with no clock run for 27 h → mail; for 25 h → nothing', async () => {
  const late = world()
  late.runs['e2e.yml'] = [clockRun('e2e.yml', NOW - 27 * H)]
  const m = await check(late)
  assert.equal(m.mailed.length, 1)
  assert.match(m.mailed[0].text, /e2e\.yml[^\n]*did not start: no clock run for 27 h/)
  const fine = world()
  fine.runs['e2e.yml'] = [clockRun('e2e.yml', NOW - 25 * H)]
  assert.equal((await check(fine)).mailed.length, 0)
})

// covers: T17
test('T17 an old answer first, a good answer 60 s later → no mail, one wait', async () => {
  const wf = 'automerge-epic-subpr.yml'
  const w = world()
  w.firstAnswer[wf] = [clockRun(wf, NOW - 49 * H)]
  const r = await check(w)
  assert.equal(r.code, 0)
  assert.equal(r.mailed.length, 0)
  assert.deepEqual(w.waits, [60_000])
  assert.equal(openTickets(w).length, 0)
})

// covers: T17
test('T17 both answers show no clock run for two jobs → one mail naming both, one wait for both', async () => {
  const w = world()
  w.runs['automerge-epic-subpr.yml'] = [clockRun('automerge-epic-subpr.yml', NOW - 49 * H)]
  w.runs['e2e.yml'] = [clockRun('e2e.yml', NOW - 27 * H)]
  const r = await check(w)
  assert.equal(r.mailed.length, 1)
  assert.match(r.mailed[0].text, /automerge-epic-subpr\.yml[^\n]*did not start: no clock run for 49 h/)
  assert.match(r.mailed[0].text, /e2e\.yml[^\n]*did not start: no clock run for 27 h/)
  assert.deepEqual(w.waits, [60_000])
  const healthy = world()
  await check(healthy)
  assert.deepEqual(healthy.waits, [], 'nothing late → no wait')
})

// covers: T6
test('T6 the clock stops: checks after 4 h, 27 h and 8 days → one mail; it returns before the daily slots → no mail', async () => {
  const stop = NOW
  const w = world({ runs: healthyRuns(stop) })
  const at4 = await check(w, { now: stop + 4 * H, env: { GITHUB_EVENT_NAME: 'schedule' } })
  assert.equal(at4.mailed.length, 1)
  assert.equal(at4.mailed[0].subject, '⏰ The clock stopped: no scheduled job starts')
  assert.equal((await check(w, { now: stop + 27 * H })).mailed.length, 0)
  assert.equal(savedState(w).jobs['e2e.yml'], 'broken', 'saved as broken, without a mail')
  assert.equal((await check(w, { now: stop + 8 * 24 * H })).mailed.length, 0)
  assert.equal(savedState(w).jobs['weekly.yml'], 'broken')

  // The clock comes back: the hourly jobs run again; the daily ones have not had their slot yet.
  const back = stop + 8 * 24 * H + H
  for (const j of CLOCK_JOBS.filter((x) => x.every === 'hour')) w.runs[j.workflow].unshift(clockRun(j.workflow, back - 0.5 * H))
  const returned = await check(w, { now: back })
  assert.equal(returned.mailed.length, 0)
  assert.equal(savedState(w).clock, 'ok')
  assert.equal(w.mails.length, 1, 'one mail in total')

  // Then every job has its next clock run → closed, still no mail.
  const later = back + 24 * H
  for (const j of CLOCK_JOBS) w.runs[j.workflow].unshift(clockRun(j.workflow, later - 0.5 * H))
  await check(w, { now: later })
  assert.equal(openTickets(w).length, 0)
  assert.equal(w.mails.length, 1)
})

// covers: T7
test('T7 runs started by hand or by a hand-off are ignored', async () => {
  const wf = 'automerge-epic-subpr.yml'
  const byHand = (at) => clockRun(wf, at, 'failure', { actor: { login: 'pmcp' } })
  const handOff = (at) => clockRun(wf, at, 'failure', { display_title: 'automerge #123' })
  const w = world()
  w.runs[wf] = [byHand(NOW - 0.1 * H), handOff(NOW - 0.2 * H), byHand(NOW - 0.3 * H), handOff(NOW - 0.4 * H), clockRun(wf, NOW - 0.5 * H)]
  assert.equal((await check(w)).mailed.length, 0, 'their failures do not count')

  const e2e = world()
  e2e.runs['e2e.yml'] = [clockRun('e2e.yml', NOW - 1 * H, 'success', { actor: { login: 'pmcp' } }), clockRun('e2e.yml', NOW - 27 * H)]
  const m = await check(e2e)
  assert.equal(m.mailed.length, 1, 'a hand run does not count as the clock starting it')
  assert.match(m.mailed[0].text, /did not start/)
  assert.equal(isClockRun({ event: 'push', actor: { login: 'nuxt-harness[bot]' }, display_title: 'E2E' }, 'E2E'), false)
})

// covers: T8
test('T8 a job whose runs cannot be read: exit 1, one mail naming the job watch, its state kept; no mail later', async () => {
  const wf = 'automerge-epic-subpr.yml'
  const w = world()
  w.runs[wf] = runsOf(wf, ['failure', 'failure'])
  assert.equal((await check(w)).mailed.length, 1)
  assert.equal(savedState(w).jobs[wf], 'broken')

  w.unreadable.add(wf)
  const red = await check(w)
  assert.equal(red.code, 1)
  assert.equal(red.mailed.length, 1)
  assert.match(red.mailed[0].text, new RegExp(`could not read the history of 1 of the ${CLOCK_JOBS.length} scheduled jobs, so it is not watching it now: automerge-epic-subpr\\.yml`))
  assert.equal(savedState(w).watcher, 'broken')
  assert.equal(savedState(w).jobs[wf], 'broken', 'that job keeps its saved state')
  for (let i = 0; i < 2; i++) {
    const again = await check(w)
    assert.equal(again.code, 1)
    assert.equal(again.mailed.length, 0)
  }

  w.unreadable.delete(wf)
  const ok = await check(w)
  assert.equal(ok.code, 0)
  assert.equal(ok.mailed.length, 0)
  assert.equal(savedState(w).watcher, 'ok')
  assert.equal(w.mails.length, 2)
})

// covers: T12
test('T12 the standing ticket cannot be read: exit 1, nothing saved; hourly trigger → no mail; schedule → one mail', async () => {
  const w = world()
  w.runs['weekly.yml'] = runsOf('weekly.yml', ['failure', 'success'])
  w.issuesBroken = true
  const hourly = await check(w, { env: { GITHUB_EVENT_NAME: 'workflow_run' } })
  assert.equal(hourly.code, 1)
  assert.equal(hourly.mailed.length, 0)
  assert.deepEqual(hourly.mutated, [])
  const daily = await check(w, { env: { GITHUB_EVENT_NAME: 'schedule' } })
  assert.equal(daily.code, 1)
  assert.equal(daily.mailed.length, 1)
  assert.equal(daily.mailed[0].subject, '⏰ The job watch cannot read GitHub')
  assert.deepEqual(daily.mutated, [])
})

// covers: T9
test('T9 cancelled before any job started → nothing; cancelled after a job started → mail; startup_failure → mail', async () => {
  const wf = 'e2e.yml'
  const a = world()
  a.runs[wf] = runsOf(wf, ['cancelled', 'cancelled', 'success'])
  for (const r of a.runs[wf].slice(0, 2)) a.jobCounts[r.id] = 0
  assert.equal((await check(a)).mailed.length, 0)

  const b = world()
  b.runs[wf] = runsOf(wf, ['cancelled', 'cancelled', 'success'])
  for (const r of b.runs[wf].slice(0, 2)) b.jobCounts[r.id] = 3
  assert.equal((await check(b)).mailed.length, 1)

  const c = world()
  c.runs[wf] = runsOf(wf, ['startup_failure', 'startup_failure', 'success'])
  assert.equal((await check(c)).mailed.length, 1)

  assert.equal(runOutcome({ status: 'in_progress', conclusion: null }), 'running')
  assert.equal(runOutcome({ status: 'completed', conclusion: 'skipped' }), 'good')
})

// covers: T10
test('T10 the standing ticket on page 2 is found; a PR and another author\'s ticket with the marker are ignored', async () => {
  const w = world({ filler: 98 })
  w.runs['weekly.yml'] = runsOf('weekly.yml', ['failure', 'success'])
  const state = { jobs: Object.fromEntries(CLOCK_JOBS.map((j) => [j.workflow, j.workflow === 'weekly.yml' ? 'broken' : 'ok'])), clock: 'ok', watcher: 'ok' }
  w.issues.push(
    { number: 901, state: 'open', body: `${MARKER}\n${writeMarker({ jobs: {} })}`, user: { login: BOT_LOGIN }, created_at: iso(NOW - 900 * H), pull_request: { url: 'x' } },
    { number: 902, state: 'open', body: `${MARKER}\n${writeMarker({ jobs: {} })}`, user: { login: 'someone' }, created_at: iso(NOW - 900 * H) },
    { number: 903, state: 'open', body: `${MARKER}\n${writeMarker(state)}`, user: { login: BOT_LOGIN }, created_at: iso(NOW - 10 * H) },
  )
  const r = await check(w)
  assert.equal(r.mailed.length, 0, 'already broken → no mail')
  assert.ok(!r.mutated.some((a) => a[1] === 'create'), 'no second ticket')
  for (const a of r.mutated) assert.equal(a[2], '903')
})

test('pretend_broken: that job is broken for this run only', async () => {
  const w = world()
  const r = await check(w, { env: { PRETEND_BROKEN: 'weekly.yml', GITHUB_EVENT_NAME: 'workflow_dispatch' } })
  assert.equal(r.mailed.length, 1)
  assert.match(r.mailed[0].text, /weekly\.yml[^\n]*pretended for a test run/)
  await check(w)
  assert.equal(openTickets(w).length, 0, 'the next plain run closes it')
})

// covers: T11
test('T11 job-watch.yml wiring', () => {
  const y = realRead('.github/workflows/job-watch.yml')
  assert.match(y, /^name: Job watch$/m)
  assert.match(y, /workflow_run:\n\s+workflows: \['Provider key canary'\]\n\s+types: \[completed\]/)
  assert.match(y, /schedule:\n\s+- cron: '40 9 \* \* \*'/)
  assert.match(y, /workflow_dispatch:\n\s+inputs:\n\s+pretend_broken:/)
  assert.match(y, /cancel-in-progress: false/)
  assert.match(y, /timeout-minutes: 10/)
  assert.match(y, /persist-credentials: false/)
  assert.match(y, /^permissions:\n {2}contents: read\n {2}actions: read\n {2}issues: write\n\n/m)
  assert.match(y, /PRETEND_BROKEN: \$\{\{ inputs\.pretend_broken \}\}/)
  assert.match(y, /GITHUB_EVENT_NAME: \$\{\{ github\.event_name \}\}/)
  assert.match(y, /run: node scripts\/job-watch\.mjs/)
  assert.equal(workflowName(realRead('.github/workflows/pi-key-canary.yml')), 'Provider key canary', 'the workflow_run trigger matches this name')
  assert.ok(!CLOCK_JOBS.some((j) => j.workflow === 'job-watch.yml'), 'the watcher is not a clock job')
})

// A fake `gh` PROGRAM on PATH, so the real defaultGh (execFileSync) runs. Each runs answer is ~1.5 MB.
const FAKE_GH = `#!/usr/bin/env node
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const path = process.argv[3] || ''
const runs = JSON.parse(readFileSync(join(__dirname, 'runs.json'), 'utf8'))
let out
if (/\\/issues\\?/.test(path)) out = '[]'
else if (/\\/jobs\\?/.test(path)) out = '{"total_count":1,"jobs":[]}'
else {
  const wf = path.match(/workflows\\/([^/]+)\\/runs/)[1]
  out = JSON.stringify({ workflow_runs: runs[wf] || [], padding: 'x'.repeat(1500000) })
}
process.stdout.write(out)
`

// covers: T13
test('T13 the rule: the real gh call reads a 1.5 MB answer for all clock jobs → exit 0, no unreadable job', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jw-'))
  writeFileSync(join(dir, 'runs.json'), JSON.stringify(healthyRuns(NOW)))
  writeFileSync(join(dir, 'package.json'), '{"type":"commonjs"}')
  writeFileSync(join(dir, 'gh'), FAKE_GH)
  chmodSync(join(dir, 'gh'), 0o755)
  const log = []
  const fullEnv = { REPO: 'o/r', RESEND_API_KEY: 'k', EMAIL_FROM: 'a@b', EMAIL_TO: 'c@d', GITHUB_EVENT_NAME: 'workflow_run' }
  const fetch = async () => ({ ok: true, status: 200 })
  const code = await main([], { fetch, readFile: realRead, env: { ...process.env, ...fullEnv, PATH: `${dir}:${process.env.PATH}` }, log: (l) => log.push(l), now: NOW })
  assert.equal(log.filter((l) => /unreadable/.test(l)).length, 0, log.join('\n'))
  assert.equal(log.filter((l) => /: ok — /.test(l)).length, CLOCK_JOBS.length, log.join('\n'))
  assert.equal(code, 0)
})

// covers: T14
test('T14 every runs/issues read is trimmed with --jq; two standing tickets newest first → the oldest is closed, the newest stays open', async () => {
  const w = world()
  const ticket = (number, ageH) => ({ number, state: 'open', body: `${MARKER}\n${writeMarker({ jobs: { 'weekly.yml': 'broken' }, clock: 'ok', watcher: 'ok' })}`, user: { login: BOT_LOGIN }, created_at: iso(NOW - ageH * H) })
  w.issues.push(ticket(911, 1), ticket(910, 50))
  const r = await check(w)
  assert.equal(r.code, 0)
  const reads = w.apiCalls.filter((a) => /\/issues\?|\/runs\?event=/.test(a[1]))
  assert.ok(reads.length >= CLOCK_JOBS.length + 1, 'the issues page and one runs read per job')
  for (const a of reads) assert.equal(a[2], '--jq', a[1])
  assert.ok(r.mutated.some((a) => a[1] === 'close' && a[2] === '910'), 'the oldest is closed')
  assert.ok(!r.mutated.some((a) => a[2] === '911'), 'the newest is not touched')
  assert.deepEqual(openTickets(w).map((i) => i.number), [911])
})

// covers: T15
test('T15 two unreadable jobs: mail and ticket name both and say "2 of the N", no raw error; the log has it', async () => {
  const w = world()
  w.unreadable.add('automerge-epic-subpr.yml')
  w.unreadable.add('pipeline-metrics.yml')
  const log = []
  const r = await check(w, { log })
  assert.equal(r.code, 1)
  assert.equal(r.mailed.length, 1)
  const want = new RegExp(`could not read the history of 2 of the ${CLOCK_JOBS.length} scheduled jobs, so it is not watching them now: automerge-epic-subpr\\.yml, pipeline-metrics\\.yml`)
  assert.match(r.mailed[0].text, want)
  assert.doesNotMatch(r.mailed[0].text, /HTTP 403/)
  const body = openTickets(w)[0].body
  assert.match(body, want)
  assert.doesNotMatch(body, /HTTP 403/)
  for (const wf of ['automerge-epic-subpr.yml', 'pipeline-metrics.yml']) {
    assert.ok(log.some((l) => l.startsWith(`${wf}: unreadable — HTTP 403`)), wf)
  }
})

// covers: T16
test('T16 subjects: one broken + one unreadable → "2 problems"; only unreadable → the job watch cannot read', async () => {
  const a = world()
  a.runs['weekly.yml'] = runsOf('weekly.yml', ['failure', 'success'])
  a.unreadable.add('automerge-epic-subpr.yml')
  assert.equal((await check(a)).mailed[0].subject, '⏰ 2 problems with scheduled jobs')

  const b = world()
  b.unreadable.add('automerge-epic-subpr.yml')
  b.unreadable.add('pipeline-metrics.yml')
  assert.equal((await check(b)).mailed[0].subject, '⏰ The job watch cannot read some scheduled jobs')
})
