/**
 * Contract for scripts/deploy-failure-report.mjs (#1639). Proves the watchdog decision:
 *   • classifies the real #1548 (D1 7429) / #1535 (fetch failed) logs as transient, and the
 *     #1620 (NOT NULL constraint) log as a real failure (hard signature wins),
 *   • dedups: an existing rolling ticket → comment (or skip an already-recorded run), else create,
 *   • transient → no @-ping + `transient-infra` label; and
 *   • a workflow_dispatch run caveats its commit attribution (the #1617 misattribution).
 *   • a stopped staging deploy is reported only when no newer push run replaced it (#5809)
 *
 *   node --test scripts/deploy-failure-report.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import {
  classifyLogs, slugFromPath, decideReport, runMarker, keyMarker,
  lastErrorLine, parseFailedJobs, failedJobsMarker, decideRecovery, isMainWatch,
  cancelledNeedsReport, stoppedNeedsReport, stoppedMarker, STOPPED_RECHECK_MS
} from './deploy-failure-report.mjs'

const runBase = {
  id: 999, name: 'Deploy Apps (Cloudflare Workers)', event: 'push', path: '.github/workflows/deploy-apps.yml',
  head_sha: 'abcdef1234567890', head_commit: { message: 'fix(x): thing\n\nbody' },
  html_url: 'https://github.com/O/R/actions/runs/999', head_branch: 'main', repoFullName: 'O/R'
}

// ── classifyLogs (against the real failure signatures) ────────────────────────
test('#1548 D1-overload log → transient', () => {
  const log = '✘ [ERROR] A request to the Cloudflare API (…/d1/…/query) failed.\n  D1 DB is overloaded. Requests queued for too long. [code: 7429]'
  assert.equal(classifyLogs(log).transient, true)
})

test('#1535 fetch-failed log → transient', () => {
  const log = '▲ [WARNING] A fetch request failed, likely due to a connectivity issue.\n✘ [ERROR] fetch failed'
  assert.equal(classifyLogs(log).transient, true)
})

test('#1620 NOT NULL constraint log → NOT transient (real failure)', () => {
  const log = '✘ [ERROR] NOT NULL constraint failed: __new_sales_printers.locationId: SQLITE_CONSTRAINT'
  assert.equal(classifyLogs(log).transient, false)
})

test('a hard signature wins even when a transient one is also present', () => {
  const log = 'A fetch request failed, likely due to a connectivity issue.\n… error TS2345: Type error: nope'
  assert.equal(classifyLogs(log).transient, false)
})

test('an unrecognised failure is treated as real (not silently transient)', () => {
  assert.equal(classifyLogs('some brand new error nobody has seen').transient, false)
})

// ── slugFromPath ──────────────────────────────────────────────────────────────
test('generic deploy-apps/pocs workflows carry no slug; a per-app one does', () => {
  assert.equal(slugFromPath('.github/workflows/deploy-apps.yml'), null)
  assert.equal(slugFromPath('.github/workflows/deploy-pocs.yml'), null)
  assert.equal(slugFromPath('.github/workflows/deploy-velo.yml'), 'velo')
})

// ── decideReport: dedup ───────────────────────────────────────────────────────
test('no existing ticket → create (with the rolling key marker)', () => {
  const d = decideReport({ run: runBase, classification: { transient: false, reason: null } })
  assert.equal(d.action, 'create')
  assert.match(d.body, new RegExp(keyMarker('Deploy Apps (Cloudflare Workers)', null).replace(/[()|]/g, '\\$&')))
  assert.match(d.body, new RegExp(runMarker(999)))
})

test('an existing rolling ticket → comment the new occurrence (not a new issue)', () => {
  const d = decideReport({ run: runBase, classification: { transient: false, reason: null }, existing: { number: 42, text: 'prior body with other run' } })
  assert.equal(d.action, 'comment')
  assert.equal(d.issueNumber, 42)
  assert.match(d.body, new RegExp(runMarker(999)))
})

test('an already-recorded run id on the ticket → skip (no duplicate occurrence)', () => {
  const existing = { number: 42, text: `body… ${runMarker(999)} …` }
  const d = decideReport({ run: runBase, classification: { transient: false, reason: null }, existing })
  assert.equal(d.action, 'skip')
})

// ── decideReport: transient handling ──────────────────────────────────────────
test('transient failure → no ping + transient-infra label', () => {
  const d = decideReport({ run: runBase, classification: { transient: true, reason: 'x' } })
  assert.equal(d.action, 'create')
  assert.equal(d.ping, false)
  assert.ok(d.labels.includes('transient-infra'))
  assert.match(d.body, /likely transient/i)
})

test('real failure → ping + no transient-infra label', () => {
  const d = decideReport({ run: runBase, classification: { transient: false, reason: null }, appLabel: 'app:fanfare' })
  assert.equal(d.ping, true)
  assert.ok(!d.labels.includes('transient-infra'))
  assert.ok(d.labels.includes('app:fanfare'))
  assert.match(d.body, /@pmcp/)
})

// ── decideReport: honest attribution ──────────────────────────────────────────
test('a push run states the commit plainly', () => {
  const d = decideReport({ run: { ...runBase, event: 'push' }, classification: { transient: false, reason: null } })
  assert.doesNotMatch(d.body, /not necessarily the cause/)
})

test('a workflow_dispatch run caveats the attribution (the #1617 trap)', () => {
  const d = decideReport({ run: { ...runBase, event: 'workflow_dispatch' }, classification: { transient: false, reason: null } })
  assert.match(d.body, /not necessarily the cause/)
})

// ── CI / E2E on main (#4784) ───────────────────────────────────────────────────────────
// Real shape of run 46654013917 (E2E on main, 1 Dec): two failed jobs.
const e2eRun = { ...runBase, id: 46654013917, name: 'E2E', path: '.github/workflows/e2e.yml',
  html_url: 'https://github.com/O/R/actions/runs/46654013917' }
const e2eJobs = [
  { name: 'E2E (with-sales)', lastErrorLine: 'Error: element(s) not found' },
  { name: 'E2E Gate', lastErrorLine: '##[error]E2E Gate FAILED — not every job succeeded or skipped:' }
]
const real = { transient: false, reason: null }

test('T1 E2E failure on main, no ticket → create a pinging "main is red" ticket with jobs + marker + label', () => {
  const d = decideReport({ run: e2eRun, classification: real, failedJobs: e2eJobs })
  assert.equal(d.action, 'create')
  assert.equal(d.title, '🚨 E2E failed on main (post-merge)')
  assert.match(d.body, /main is red: `E2E` failed on `main`/)
  assert.match(d.body, /- \*\*E2E \(with-sales\)\*\* — `Error: element\(s\) not found`/)
  assert.match(d.body, /- \*\*E2E Gate\*\* — `##\[error\]E2E Gate FAILED/)
  assert.ok(d.body.includes(failedJobsMarker(['E2E (with-sales)', 'E2E Gate'])))
  assert.ok(d.body.includes(keyMarker('E2E', null)))
  assert.match(d.body, /confirm those jobs pass on main/)
  assert.ok(d.labels.includes('post-merge-red'))
  assert.equal(d.ping, true)
  assert.match(d.body, /@pmcp/)
})

test('T2 second E2E failure with the ticket open → comment, its jobs join the set', () => {
  const first = decideReport({ run: e2eRun, classification: real, failedJobs: e2eJobs })
  const run2 = { ...e2eRun, id: 46677051250 }
  const d = decideReport({ run: run2, classification: real, existing: { number: 7, text: first.body },
    failedJobs: [{ name: 'E2E (velo)', lastErrorLine: 'Error: boom' }] })
  assert.equal(d.action, 'comment')
  assert.equal(d.issueNumber, 7)
  assert.equal(d.commentPrefix, 'new failure on main')
  assert.ok(d.body.includes(failedJobsMarker(['E2E (velo)'])))
  assert.match(d.body, /E2E \(velo\)\*\* — `Error: boom`/)
  assert.deepEqual([...parseFailedJobs(first.body + '\n' + d.body)].sort(), ['E2E (velo)', 'E2E (with-sales)', 'E2E Gate'])
})

test('T3 CI and E2E key separately; a deploy keeps its wording, prefix and labels', () => {
  assert.notEqual(keyMarker('CI', null), keyMarker('E2E', null))
  const ci = decideReport({ run: { ...e2eRun, name: 'CI', path: '.github/workflows/ci.yml' }, classification: real,
    failedJobs: [{ name: 'Typecheck (velo)', lastErrorLine: 'error TS2345: nope' }] })
  const e2e = decideReport({ run: e2eRun, classification: real, failedJobs: e2eJobs })
  assert.ok(ci.body.includes(keyMarker('CI', null)) && !ci.body.includes(keyMarker('E2E', null)))
  assert.ok(e2e.body.includes(keyMarker('E2E', null)) && !e2e.body.includes(keyMarker('CI', null)))
  assert.equal(ci.title, '🚨 CI failed on main (post-merge)')
  const dep = decideReport({ run: runBase, classification: real, failedJobs: e2eJobs })
  assert.equal(dep.commentPrefix, 'new failure on this deploy')
  assert.ok(!dep.labels.includes('post-merge-red'))
  assert.match(dep.body, /a post-merge deploy failed/)
  assert.doesNotMatch(dep.body, /failed-jobs|main is red|## Failed jobs/)
  assert.equal(isMainWatch('Deploy Docs'), false)
})

test('T3b a transient CI/E2E failure does not ping but is still tracked for recovery', () => {
  const d = decideReport({ run: e2eRun, classification: { transient: true, reason: 'x' }, failedJobs: e2eJobs })
  assert.equal(d.ping, false)
  assert.doesNotMatch(d.body, /@pmcp/)
  assert.ok(d.labels.includes('post-merge-red') && d.labels.includes('transient-infra'))
  assert.ok(d.body.includes(failedJobsMarker(['E2E (with-sales)', 'E2E Gate'])))
})

test('T4 lastErrorLine: last matching line, timestamp + ANSI stripped, noise skipped, fallback', () => {
  assert.equal(lastErrorLine('2026-12-01T13:20:01.123Z Error: one\n2026-12-01T13:20:02.123Z Error: two\n2026-12-01T13:20:03.123Z done'), 'Error: two')
  assert.equal(lastErrorLine('\x1b[36;1mError: coloured\x1b[0m'), 'Error: coloured')
  assert.equal(lastErrorLine('step one\nstep two\n\n'), 'step two')
  assert.equal(lastErrorLine(''), '')
  assert.equal(lastErrorLine('x'.repeat(300)).length, 200)
  // Real tails of run 46654013917 (the issue's rule alone would pick "Process completed…").
  const withSales = [
    '2026-12-01T13:20:01.1234567Z     Error: element(s) not found',
    '2026-12-01T13:20:01.1234567Z     test-results/foo-chromium/test-failed-2.png',
    '2026-12-01T13:20:01.1234567Z     Error Context: test-results/foo/error-context.md',
    '2026-12-01T13:20:01.1234567Z   1 failed',
    '2026-12-01T13:20:01.1234567Z  ELIFECYCLE  Command failed with exit code 1.',
    '2026-12-01T13:20:01.1234567Z ##[error]Process completed with exit code 1.'
  ].join('\n')
  assert.equal(lastErrorLine(withSales), 'Error: element(s) not found')
  const gate = [
    '2026-12-01T13:20:01.1234567Z \x1b[36;1mecho "checking"\x1b[0m',
    '2026-12-01T13:20:01.1234567Z ##[error]E2E Gate FAILED — not every job succeeded or skipped:',
    '2026-12-01T13:20:01.1234567Z ##[error]Process completed with exit code 1.'
  ].join('\n')
  assert.equal(lastErrorLine(gate), '##[error]E2E Gate FAILED — not every job succeeded or skipped:')
})

test('T5 a failed Playwright test beats a network line in the same log → real, not transient', () => {
  const log = [
    '  1) [chromium] › e2e/crud.spec.ts:10:5 › saves a record',
    '    Error: expect(locator).toBeVisible() failed',
    '  1 failed',
    'TypeError: fetch failed',
    'connect ETIMEDOUT 1.2.3.4:443'
  ].join('\n')
  assert.equal(classifyLogs(log).transient, false)
  assert.equal(classifyLogs('    1 failed\n[WebServer] fetch failed').transient, false)
})

test('T5b the new test-failure signatures leave the Cloudflare hiccups transient', () => {
  assert.equal(classifyLogs('✘ [ERROR] A request to the Cloudflare API (…/d1/…/query) failed.\n  D1 DB is overloaded. Requests queued for too long. [code: 7429]').transient, true)
  assert.equal(classifyLogs('▲ [WARNING] A fetch request failed, likely due to a connectivity issue.\n✘ [ERROR] fetch failed').transient, true)
})

test('T6 decideRecovery closes only when every recorded failed job passed in a green run on main', () => {
  const ticketText = decideReport({ run: e2eRun, classification: real, failedJobs: e2eJobs }).body
  const ticket = { number: 7, text: ticketText }
  const green = { id: 46696089304, name: 'E2E', conclusion: 'success', head_sha: 'feedface12345678',
    html_url: 'https://github.com/O/R/actions/runs/46696089304', repoFullName: 'O/R' }
  const ok = j => ({ name: j, conclusion: 'success' })

  const close = decideRecovery({ run: green, jobs: [ok('E2E (with-sales)'), ok('E2E Gate'), ok('E2E (velo)')], ticket })
  assert.equal(close.action, 'close')
  assert.equal(close.issueNumber, 7)
  assert.match(close.comment, /main is green again at \[`feedfac`\]\(https:\/\/github\.com\/O\/R\/commit\/feedface12345678\)/)
  assert.match(close.comment, /\[run\]\(https:\/\/github\.com\/O\/R\/actions\/runs\/46696089304\)/)

  // failed job absent from (or skipped in) the green run → stays open
  assert.equal(decideRecovery({ run: green, jobs: [ok('E2E Gate')], ticket }).action, 'none')
  assert.equal(decideRecovery({ run: green, jobs: [ok('E2E Gate'), { name: 'E2E (with-sales)', conclusion: 'skipped' }], ticket }).action, 'none')
  // one failed job still failing → stays open
  assert.equal(decideRecovery({ run: green, jobs: [ok('E2E Gate'), { name: 'E2E (with-sales)', conclusion: 'failure' }], ticket }).action, 'none')
  // a job added by a later failure comment must also pass
  const grown = { number: 7, text: ticketText + '\n' + failedJobsMarker(['E2E (velo)']) }
  assert.equal(decideRecovery({ run: green, jobs: [ok('E2E (with-sales)'), ok('E2E Gate')], ticket: grown }).action, 'none')
  // a CI success never closes the E2E ticket
  assert.equal(decideRecovery({ run: { ...green, name: 'CI' }, jobs: [ok('E2E (with-sales)'), ok('E2E Gate')], ticket }).action, 'none')
  // a deploy run never closes anything; nor does a failed run or a missing ticket
  assert.equal(decideRecovery({ run: { ...green, name: 'Deploy Docs' }, jobs: [], ticket }).action, 'none')
  assert.equal(decideRecovery({ run: { ...green, conclusion: 'failure' }, jobs: [ok('E2E Gate'), ok('E2E (with-sales)')], ticket }).action, 'none')
  assert.equal(decideRecovery({ run: green, jobs: [], ticket: null }).action, 'none')
})

// ── Corpus checks on the real workflow + label files (Node core only: node-checks has no install) ──
const WF_DIR = new URL('../.github/workflows/', import.meta.url)
const watchdog = readFileSync(new URL('report-failed-deploy.yml', WF_DIR), 'utf8')

test('T7 every watched workflow name matches the name: of a real workflow file', () => {
  const block = /^\s+workflows:\n((?:\s+- .*\n)+)/m.exec(watchdog)?.[1] || ''
  const watched = [...block.matchAll(/-\s+"([^"]+)"/g)].map(m => m[1])
  const real = new Set(readdirSync(WF_DIR).filter(f => /\.ya?ml$/.test(f))
    .map(f => /^name:\s*["']?(.+?)["']?\s*$/m.exec(readFileSync(new URL(f, WF_DIR), 'utf8'))?.[1]).filter(Boolean))
  assert.ok(watched.includes('CI') && watched.includes('E2E'), `watched: ${watched}`)
  assert.equal(watched.length, 5)
  for (const n of watched) assert.ok(real.has(n), `"${n}" is not the name: of any .github/workflows file — it would never fire`)
})

test('T8 labels.yml declares post-merge-red', () => {
  const labels = readFileSync(new URL('../.github/labels.yml', import.meta.url), 'utf8')
  assert.match(labels, /^\s*-\s*name:\s*["']?post-merge-red["']?\s*$/m)
})

// The job `if:` rules, evaluated on event payloads. Translates the few GitHub expression forms the
// file uses (contains(fromJSON('[..]'), x), ==, &&, ||, !) to JS and runs the REAL condition text.
function jobIf(job) {
  const m = new RegExp(`^  ${job}:\\n    if: >\\n((?:      .*\\n)+)`, 'm').exec(watchdog)
  assert.ok(m, `no if: for job ${job}`)
  const js = m[1].replace(/\s+/g, ' ').trim()
    .replace(/contains\(fromJSON\('([^']*)'\), ([\w.]+)\)/g, "JSON.parse('$1').includes($2)")
  assert.doesNotMatch(js, /contains|fromJSON|\$\{\{/)
  return wr => Function('github', `return (${js})`)({ event: { workflow_run: wr } })
}
const report = jobIf('report')
const recover = jobIf('recover')
const ev = (name, event, conclusion, head_branch = 'main') => ({ name, event, conclusion, head_branch })

test('report job: CI/E2E only from push/dispatch on main; deploys exactly as before', () => {
  assert.equal(report(ev('E2E', 'push', 'failure')), true)
  assert.equal(report(ev('CI', 'workflow_dispatch', 'failure')), true)
  assert.equal(report(ev('E2E', 'pull_request', 'failure')), false, 'a fork PR whose branch is called main')
  assert.equal(report(ev('CI', 'push', 'failure', 'feature')), false)
  assert.equal(report(ev('CI', 'push', 'success')), false)
  // deploys: any event on main, as today
  assert.equal(report(ev('Deploy Docs', 'push', 'failure')), true)
  assert.equal(report(ev('Deploy Apps (Cloudflare Workers)', 'workflow_dispatch', 'failure')), true)
  assert.equal(report(ev('Deploy POCs (preview)', 'pull_request', 'failure')), true)
  assert.equal(report(ev('Deploy Docs', 'push', 'failure', 'x')), false)
})

test('recover job: only a green CI/E2E push/dispatch run on main; never deploys', () => {
  assert.equal(recover(ev('E2E', 'push', 'success')), true)
  assert.equal(recover(ev('CI', 'workflow_dispatch', 'success')), true)
  assert.equal(recover(ev('CI', 'pull_request', 'success')), false)
  assert.equal(recover(ev('E2E', 'push', 'failure')), false)
  assert.equal(recover(ev('E2E', 'push', 'success', 'feature')), false)
  assert.equal(recover(ev('Deploy Docs', 'push', 'success')), false)
})

// ── #5809: a stopped staging deploy that nothing replaced ────────────────────────────────────────
const APPS = 'Deploy Apps (Cloudflare Workers)'
const POCS = 'Deploy POCs (preview)'
const stoppedRun = { ...runBase, id: 100, conclusion: 'cancelled' }
const other = (id, extra = {}) => ({ id, name: APPS, event: 'push', head_branch: 'main', ...extra })

test('#5809 T1 cancelledNeedsReport: only an unreplaced stopped push deploy of apps/POCs on main', () => {
  for (const name of [APPS, POCS]) {
    for (const conclusion of ['cancelled', 'timed_out']) {
      const run = { ...stoppedRun, name, conclusion }
      // a newer run of the same workflow, whatever its state → replaced
      for (const extra of [{ status: 'queued' }, { status: 'in_progress' }, { conclusion: 'success' }, { conclusion: 'failure' }]) {
        assert.equal(cancelledNeedsReport({ run, runs: [other(101, { name, ...extra }), other(99, { name })] }), false, `${name} ${conclusion} ${JSON.stringify(extra)}`)
      }
      // none newer: only older runs, or newer runs of other workflows / events / branches
      assert.equal(cancelledNeedsReport({ run, runs: [other(99, { name }), other(50, { name })] }), true)
      const otherName = name === APPS ? POCS : APPS
      assert.equal(cancelledNeedsReport({ run, runs: [other(200, { name: otherName }), other(201, { name, event: 'workflow_dispatch' }), other(202, { name, head_branch: 'x' })] }), true)
      assert.equal(cancelledNeedsReport({ run, runs: [] }), true)
      // run list unreadable → report, not silence
      assert.equal(cancelledNeedsReport({ run, runs: null }), true)
    }
  }
  // two stopped in a row → only the newest reports
  const runs = [other(101, { conclusion: 'cancelled' }), other(100, { conclusion: 'cancelled' })]
  assert.equal(cancelledNeedsReport({ run: { ...stoppedRun, id: 100 }, runs }), false)
  assert.equal(cancelledNeedsReport({ run: { ...stoppedRun, id: 101 }, runs }), true)
  // not a stopped staging push run on main → false
  assert.equal(cancelledNeedsReport({ run: { ...stoppedRun, conclusion: 'failure' }, runs: [] }), false)
  for (const name of ['Deploy Docs', 'CI', 'E2E']) assert.equal(cancelledNeedsReport({ run: { ...stoppedRun, name }, runs: [] }), false, name)
  for (const event of ['workflow_dispatch', 'pull_request']) assert.equal(cancelledNeedsReport({ run: { ...stoppedRun, event }, runs: [] }), false, event)
  assert.equal(cancelledNeedsReport({ run: { ...stoppedRun, head_branch: 'x' }, runs: [] }), false)
})

const noComments = s => s.replace(/<!--[\s\S]*?-->/g, '')

test('#5809 T2 decideReport for a stopped run: pinging ticket with its own wording, no "fail"', () => {
  const d = decideReport({ run: stoppedRun, classification: { transient: true, reason: 'ignored' }, appLabel: 'app:x' })
  assert.equal(d.action, 'create')
  assert.equal(d.ping, true)
  assert.ok(!d.labels.includes('transient-infra'))
  assert.ok(d.labels.includes('app:x'))
  assert.ok(d.body.includes(keyMarker(APPS, null)))
  assert.ok(d.body.includes(stoppedMarker(100)))
  assert.ok(!d.body.includes(runMarker(100)))
  assert.match(d.body, /@pmcp/)
  assert.match(d.body, /- _Conclusion: `cancelled`_/)
  assert.equal(d.title, `⏹ ${APPS} stopped on main and was not replaced (post-merge)`)
  for (const t of [d.title, noComments(d.body), d.commentPrefix]) assert.doesNotMatch(t, /fail/i)
  const timedOut = decideReport({ run: { ...stoppedRun, name: POCS, conclusion: 'timed_out', path: '.github/workflows/deploy-pocs.yml' }, classification: real })
  assert.doesNotMatch(noComments(timedOut.body), /fail/i)

  const c = decideReport({ run: stoppedRun, classification: real, existing: { number: 42, text: 'prior' } })
  assert.equal(c.action, 'comment')
  assert.equal(c.issueNumber, 42)
  assert.equal(c.ping, true)
  assert.equal(c.commentPrefix, 'this deploy stopped and no newer deploy replaced it')
  assert.match(c.body, /^⏹ stopped, not replaced · \[stopped run\]/)
  assert.ok(c.body.includes(stoppedMarker(100)))
  assert.doesNotMatch(noComments(c.body), /fail/i)
})

test('#5809 T3 dedup: the same stopped run is skipped; the same id failing later is still reported', () => {
  const existing = { number: 42, text: `body ${stoppedMarker(100)}` }
  assert.equal(decideReport({ run: stoppedRun, classification: real, existing }).action, 'skip')
  const failed = decideReport({ run: { ...stoppedRun, conclusion: 'failure' }, classification: real, existing })
  assert.equal(failed.action, 'comment')
  assert.equal(failed.ping, true)
  assert.equal(failed.commentPrefix, 'new failure on this deploy')
  assert.ok(failed.body.includes(runMarker(100)))
})

test('#5809 T4 a re-run staging push deploy says it built main\'s newest code', () => {
  const line = /it built main's newest code, not this commit/
  assert.match(decideReport({ run: { ...runBase, run_attempt: 2 }, classification: real }).body, line)
  assert.match(decideReport({ run: { ...runBase, name: POCS, run_attempt: 3 }, classification: real }).body, /attempt 3/)
  assert.doesNotMatch(decideReport({ run: { ...runBase, run_attempt: 1 }, classification: real }).body, line)
  assert.doesNotMatch(decideReport({ run: runBase, classification: real }).body, line)
  assert.doesNotMatch(decideReport({ run: { ...runBase, name: 'Deploy Docs', run_attempt: 2 }, classification: real }).body, line)
  assert.doesNotMatch(decideReport({ run: { ...runBase, name: 'CI', run_attempt: 2 }, classification: real }).body, line)
  assert.doesNotMatch(decideReport({ run: { ...runBase, event: 'workflow_dispatch', run_attempt: 2 }, classification: real }).body, line)
})

test('#5809 T5 report job: a stopped push deploy of apps/POCs on main starts it; nothing else stopped does', () => {
  assert.equal(report(ev(APPS, 'push', 'cancelled')), true)
  assert.equal(report(ev(POCS, 'push', 'timed_out')), true)
  const no = [ev('Deploy Docs', 'push', 'cancelled'), ev('CI', 'push', 'cancelled'), ev('E2E', 'push', 'cancelled'),
    ev(APPS, 'workflow_dispatch', 'cancelled'), ev(POCS, 'pull_request', 'cancelled'), ev(APPS, 'push', 'cancelled', 'x')]
  for (const e of no) assert.equal(report(e), false, JSON.stringify(e))
  for (const e of [...no, ev(APPS, 'push', 'cancelled'), ev(POCS, 'push', 'timed_out')]) assert.equal(recover(e), false)
})

test('#5809 T6 report script lists push runs of this workflow and checks a stopped run before reading logs', () => {
  const rep = watchdog.slice(watchdog.indexOf('  report:'), watchdog.indexOf('  recover:'))
  assert.match(rep, /listWorkflowRuns\(\{[^}]*workflow_id: wr\.workflow_id/)
  assert.match(rep, /listWorkflowRuns\(\{[^}]*event: 'push'/)
  const check = rep.indexOf('stoppedNeedsReport({')
  assert.ok(check > 0 && check < rep.indexOf('listJobsForWorkflowRun'), 'the stopped check runs before any log fetch')
  assert.match(rep, /if \(!stopped\) \{ try \{/)
})

test('#5809 T6b stoppedNeedsReport: reads, waits 60 s if nothing replaced it, reads again', async () => {
  const run = stoppedRun
  const waits = []
  const wait = async ms => { waits.push(ms) }
  // replaced at once → no wait, false
  let calls = 0
  assert.equal(await stoppedNeedsReport({ run, wait, listRuns: async () => { calls++; return [other(101)] } }), false)
  assert.deepEqual([calls, waits.length], [1, 0])
  // a newer run appears during the wait → false after one 60 s wait
  calls = 0
  assert.equal(await stoppedNeedsReport({ run, wait, listRuns: async () => (++calls === 1 ? [other(99)] : [other(101), other(99)]) }), false)
  assert.deepEqual([calls, waits], [2, [STOPPED_RECHECK_MS]])
  assert.equal(STOPPED_RECHECK_MS, 60000)
  // still nothing newer → true
  assert.equal(await stoppedNeedsReport({ run, wait, listRuns: async () => [other(99)] }), true)
  // the list cannot be read → logged and reported
  const logs = []
  assert.equal(await stoppedNeedsReport({ run, wait, log: m => logs.push(m), listRuns: async () => { throw new Error('403') } }), true)
  assert.match(logs[0], /403/)
})

test('recover job finds the ticket by label (no 30-day window) and stops before any other call', () => {
  const rec = watchdog.slice(watchdog.indexOf('  recover:'))
  assert.match(rec, /labels: MAIN_RED_LABEL, state: 'open'/)
  assert.doesNotMatch(rec, /since/)
  const listIdx = rec.indexOf('issues.listForRepo')
  const stopIdx = rec.indexOf('if (!found)')
  assert.ok(listIdx > 0 && stopIdx > listIdx && rec.indexOf('listJobsForWorkflowRun') > stopIdx && rec.indexOf('listComments') > stopIdx)
})
