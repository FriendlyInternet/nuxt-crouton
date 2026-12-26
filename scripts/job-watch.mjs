#!/usr/bin/env node
/**
 * job-watch.mjs (#5755) — one mail when a scheduled job breaks, none while everything works.
 *
 * WHY: the status app's clock starts 12 jobs (CLOCK_JOBS). Its Clock tab shows a failed or missed
 * run, but nothing told anyone: the weekly advice failed four Mondays in a row unnoticed.
 *
 * THE RULE, per job in CLOCK_JOBS (only runs the clock started count — see isClockRun):
 *   - did not start: no clock run for its period plus 2 hours (never counted before `since`);
 *   - failed: the newest two finished clock runs failed; for a job that works only on some days
 *     (weekly / monthly rows, a digest whose `.github/digests.yml` schedule is not daily, and
 *     pipeline-review.yml) the newest one is enough. "Failed" = failure, timed_out,
 *     startup_failure, or cancelled after a job had started. A cancelled run that started no job
 *     is skipped; skipped counts as good; a run still going is not finished.
 *     A "did not start" is read twice, 60 s apart (one wait for all such jobs): GitHub can answer
 *     once with an old run list (#5774), so only a second answer without a clock run counts.
 *   - the clock stopped = every hourly job "did not start": ONE problem, ONE mail. While it lasts,
 *     and until each job's next clock run after it returns, "did not start" is saved without a mail.
 *   - the watcher itself: runs it cannot read → `watcher: broken`, one mail; the job keeps its state.
 *     The mail names the unreadable jobs; the raw error goes to the run's log only.
 *
 * MAIL ONCE (as key-canary-notify.mjs): the state sits in a hidden marker in one standing ticket.
 * A mail is due when something goes from ok to broken. Mail FIRST, save AFTER — a refused mail
 * exits 1 before the ticket is touched, so the next check retries. All ok → close the ticket.
 *
 * PURE CORE + THIN CLI: `node scripts/job-watch.mjs`
 *   env: GH_TOKEN, REPO, RESEND_API_KEY, EMAIL_FROM, EMAIL_TO, RUN_URL, GITHUB_EVENT_NAME, PRETEND_BROKEN
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { CLOCK_JOBS } from '../pocs/status/server/utils/clock-jobs.ts'
import { allPages } from './lib/epic-on-main.mjs'
import { parseDigests } from './lib/digests-config.mjs'
import { sendMail } from './lib/send-mail.mjs'

export const MARKER = '<!-- job-watch -->'
const STATE_RE = /<!-- job-watch-state: (\{[^\n]*?\}) -->/
export const CLOCK_ACTOR = 'nuxt-harness[bot]'
export const BOT_LOGIN = 'github-actions[bot]'
export const GRACE_MS = 2 * 3600_000
/** Wakes daily, works every 10 closed epics — and has no digests.yml entry to say so. */
export const HAND_PICKED_SOMETIMES = ['pipeline-review.yml']
export const DIGESTS_FILE = '.github/digests.yml'
export const TITLE = '⏰ Job watch: a scheduled job is broken'

const HOUR = 3600_000
export const PERIOD_MS = { hour: HOUR, day: 24 * HOUR, week: 7 * 24 * HOUR, month: 31 * 24 * HOUR }

// keep in step with isClockRun in pocs/status/server/utils/clock-status-core.ts
export function isClockRun(run, workflowName) {
  return run.event === 'workflow_dispatch'
    && run.actor?.login === CLOCK_ACTOR
    && (run.display_title ?? '') === workflowName
}

/** The workflow's top-level `name:` (what a clock run's title is set to). */
export function workflowName(yamlText) {
  const m = String(yamlText || '').match(/^name:\s*(.+)$/m)
  return m ? m[1].trim().replace(/^(['"])(.*)\1$/, '$2') : ''
}

const OUTCOME = { success: 'good', skipped: 'good', failure: 'failed', timed_out: 'failed', startup_failure: 'failed' }

/** → 'running' | 'good' | 'failed' | 'not-started'. `jobsStarted` matters only for a cancelled run. */
export function runOutcome(run, jobsStarted) {
  if (run.status !== 'completed') return 'running'
  if (run.conclusion === 'cancelled') return jobsStarted ? 'failed' : 'not-started'
  return OUTCOME[run.conclusion] || 'good'
}

/** A job that works only on some days: one failed run is enough to call it broken. */
export function worksSometimes(job, digests = {}) {
  if (job.every === 'week' || job.every === 'month') return true
  const schedule = digests?.[job.workflow.replace(/\.yml$/, '')]?.schedule
  if (schedule && schedule !== 'daily') return true
  return HAND_PICKED_SOMETIMES.includes(job.workflow)
}

const runsPage = (wf) => `https://github.com/${process.env.REPO || 'FriendlyInternet/nuxt-crouton'}/actions/workflows/${wf}`
const byNewest = (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)
const toMs = (now) => (typeof now === 'number' ? now : Date.parse(now))
const isFinished = (o) => o === 'good' || o === 'failed'

/** The newest clock runs that finished (good or failed), at most `max`. */
export function newestFinished(clockRuns, jobsStarted, max = 2) {
  const out = []
  for (const r of clockRuns) {
    if (out.length >= max) break
    const o = runOutcome(r, jobsStarted[r.id])
    if (isFinished(o)) out.push({ r, o })
  }
  return out
}

/** Hours since the job last started (or since it joined the clock), when that is over its period + 2 h; else null. */
function hoursWithoutStart(job, newest, t) {
  const times = [newest && Date.parse(newest.created_at), Date.parse(job.since)].filter(Number.isFinite)
  if (!times.length) return null
  const gap = t - Math.max(...times)
  return gap > PERIOD_MS[job.every] + GRACE_MS ? Math.round(gap / HOUR) : null
}

/** The failure reason when the newest finished runs say broken; else null. */
function failureOf(job, clockRuns, jobsStarted, digests) {
  const need = worksSometimes(job, digests) ? 1 : 2
  const finished = newestFinished(clockRuns, jobsStarted, need)
  if (finished.length < need || !finished.every((f) => f.o === 'failed')) return null
  const c = finished[0].r.conclusion
  return { reason: need === 1 ? `the last run failed (${c})` : `the last two runs failed (${c})`, runUrl: finished[0].r.html_url }
}

/**
 * PURE. One job → { workflow, every, about, broken, kind: 'ok'|'not-started'|'failed'|'pretend', reason, runUrl, lastClockRunAt }.
 * `jobsStarted` maps a run id → whether any of its jobs started (read only for cancelled runs).
 */
export function jobVerdict(job, runs, { now, digests = {}, jobsStarted = {}, name = '', pretend = '' } = {}) {
  const clock = (runs || []).filter((r) => isClockRun(r, name)).sort(byNewest)
  const newest = clock[0]
  const base = { workflow: job.workflow, every: job.every, about: job.about, lastClockRunAt: newest?.created_at || null }
  const verdict = (kind, reason, runUrl) => ({ ...base, broken: kind !== 'ok', kind, reason, runUrl: runUrl || runsPage(job.workflow) })

  if (pretend && pretend === job.workflow) return verdict('pretend', 'pretended for a test run', newest?.html_url)
  const hours = hoursWithoutStart(job, newest, toMs(now))
  if (hours !== null) return verdict('not-started', `did not start: no clock run for ${hours} h`, newest?.html_url)
  const failed = failureOf(job, clock, jobsStarted, digests)
  if (failed) return verdict('failed', failed.reason, failed.runUrl)
  return verdict('ok', 'works', newest?.html_url)
}

export function readMarker(body) {
  const m = String(body || '').match(STATE_RE)
  if (!m) return null
  try {
    const j = JSON.parse(m[1])
    return j && typeof j === 'object' && !Array.isArray(j) ? j : null
  } catch {
    return null
  }
}

export const writeMarker = (state) => `<!-- job-watch-state: ${JSON.stringify(state)} -->`

const isOurs = (i) => !i?.pull_request && String(i?.body || '').includes(MARKER) && i?.user?.login === BOT_LOGIN

/** The open ticket that is ours: no PR, carries the marker, opened by the workflow's bot; the oldest wins. */
export function findStandingIssue(items, log = () => {}) {
  const ours = (items || []).filter(isOurs).sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))
  if (ours.length > 1) log(`job-watch: ${ours.length} standing tickets; using #${ours[0].number}, ignoring ${ours.slice(1).map((i) => `#${i.number}`).join(', ')}`)
  return ours[0] || null
}

const CLOCK_LINE = 'The clock stopped: no scheduled job starts. Every hourly job has had no clock run for over 3 hours.'
/** Names the jobs it could not read, never the raw error (that goes to the run's log). */
function watcherLine(readErrors, total) {
  const wfs = Object.keys(readErrors)
  const it = wfs.length === 1 ? 'it' : 'them'
  return `The job watch could not read the history of ${wfs.length} of the ${total} scheduled jobs, so it is not watching ${it} now: ${wfs.join(', ')}`
}
const jobTotal = (verdicts, readErrors) => verdicts.length + Object.keys(readErrors).length
const jobLine = (v) => `${v.workflow} — ${v.about} — ${v.reason} — ${v.runUrl}`

const stable = (s) => JSON.stringify({ jobs: Object.fromEntries(Object.entries(s.jobs || {}).sort()), clock: s.clock || 'ok', clockBackAt: s.clockBackAt || null, watcher: s.watcher || 'ok' })

/** The clock's state: broken when every readable hourly job did not start; unchanged when none could be read. */
function clockState(p, verdicts) {
  const hourly = verdicts.filter((v) => v.every === 'hour')
  if (!hourly.length) return p.clock || 'ok'
  return hourly.every((v) => v.kind === 'not-started') ? 'broken' : 'ok'
}

/** Per-job state: from the verdict, or the saved one for a job that could not be read. */
function jobStates(prevJobs, verdicts, readErrors) {
  const jobs = {}
  for (const v of verdicts) jobs[v.workflow] = v.broken ? 'broken' : 'ok'
  for (const wf of Object.keys(readErrors)) if (prevJobs[wf]) jobs[wf] = prevJobs[wf]
  return jobs
}

/** The next saved state. */
export function nextState(p, verdicts, readErrors, nowIso) {
  const clock = clockState(p, verdicts)
  const clockBackAt = p.clock === 'broken' && clock === 'ok' ? nowIso : p.clockBackAt
  const watcher = Object.keys(readErrors).length ? 'broken' : 'ok'
  return { jobs: jobStates(p.jobs || {}, verdicts, readErrors), clock, ...(clockBackAt ? { clockBackAt } : {}), watcher }
}

/** "Did not start" while the clock is stopped, or before the job's first clock run after it returned: saved, not mailed. */
function isMuted(v, state) {
  if (v.kind !== 'not-started') return false
  if (state.clock === 'broken') return true
  if (!state.clockBackAt) return false
  return !(v.lastClockRunAt && Date.parse(v.lastClockRunAt) > Date.parse(state.clockBackAt))
}

/** The problems that went from ok to broken since the saved state (and are not muted). */
function freshProblems(p, state, verdicts, readErrors) {
  const prevJobs = p.jobs || {}
  const fresh = []
  if (state.clock === 'broken' && p.clock !== 'broken') fresh.push({ kind: 'clock', line: CLOCK_LINE })
  if (state.watcher === 'broken' && p.watcher !== 'broken') fresh.push({ kind: 'watcher', line: watcherLine(readErrors, jobTotal(verdicts, readErrors)) })
  for (const v of verdicts.filter((x) => x.broken && prevJobs[x.workflow] !== 'broken' && !isMuted(x, state))) {
    fresh.push({ kind: 'job', v, line: jobLine(v) })
  }
  return fresh
}

/** Every problem that stands now — the ticket body lists them all, not just the new ones. */
function standingLines(state, verdicts, readErrors) {
  const lines = []
  if (state.clock === 'broken') lines.push(CLOCK_LINE)
  if (state.watcher === 'broken') lines.push(watcherLine(readErrors, jobTotal(verdicts, readErrors)))
  for (const v of verdicts.filter((x) => state.jobs[x.workflow] === 'broken')) {
    lines.push(jobLine(v) + (isMuted(v, state) ? ' (no mail: the clock was stopped)' : ''))
  }
  for (const wf of Object.keys(readErrors).filter((x) => state.jobs[x] === 'broken')) {
    lines.push(`${wf} — broken at the last check that could read it`)
  }
  return lines
}

function renderBody(state, lines, runUrl) {
  return [
    MARKER,
    writeMarker(state),
    '> 🤖 **pi.dev harness** · agent pipeline (CI) · _job watch (#5755)_',
    '',
    '**A scheduled job needs attention:**',
    '',
    ...lines.map((l) => `- ${l}`),
    '',
    'The watch runs after every key check and once a day on GitHub\'s own timer. It mails once per change and closes this ticket by itself when every job works again.',
    '',
    runUrl ? `🔗 ${runUrl}` : '',
  ].join('\n')
}

const SUBJECT = {
  clock: () => '⏰ The clock stopped: no scheduled job starts',
  watcher: () => '⏰ The job watch cannot read some scheduled jobs',
  job: (f) => `⏰ Scheduled job broken: ${f.v.workflow}`,
}

function subjectFor(fresh) {
  return fresh.length > 1 ? `⏰ ${fresh.length} problems with scheduled jobs` : SUBJECT[fresh[0].kind](fresh[0])
}

const allWorks = (state) => state.clock === 'ok' && state.watcher === 'ok' && Object.values(state.jobs).every((s) => s === 'ok')

/**
 * PURE. `prev` is the saved state ({} when the ticket has no marker, null when there is no ticket).
 * `verdicts` are jobVerdict results for the jobs that could be read; `readErrors` maps the others to their error.
 * → { action: 'mail'|'update'|'close'|'none', state, subject, text, body }
 */
export function decide(prev, verdicts, { now, readErrors = {}, runUrl = '' } = {}) {
  const p = prev || {}
  const state = nextState(p, verdicts, readErrors, new Date(toMs(now)).toISOString())
  if (allWorks(state)) return { action: prev ? 'close' : 'none', state }

  const body = renderBody(state, standingLines(state, verdicts, readErrors), runUrl)
  const fresh = freshProblems(p, state, verdicts, readErrors)
  if (!fresh.length) return { action: prev && stable(state) === stable(p) ? 'none' : 'update', state, body }

  const text = [...fresh.map((f) => f.line), '', runUrl ? `Run: ${runUrl}` : ''].join('\n').trim()
  return { action: 'mail', state, subject: subjectFor(fresh), text, body }
}

// ── CLI ──────────────────────────────────────────────────────────────────────

function defaultGh(args, env) {
  return execFileSync('gh', args, { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 64 * 1024 * 1024 })
}

// Trim GitHub's answers to the fields this script reads, so they stay small (#5774).
// PRs stay in the issue list: allPages stops at the first short page, and isOurs drops PRs.
const ISSUES_JQ = '[.[] | {number, body, created_at, user: {login: .user.login}, pull_request}]'
const RUNS_JQ = '{workflow_runs: [.workflow_runs[] | {id, event, status, conclusion, created_at, display_title, html_url, actor: {login: .actor.login}}]}'

const HEADER = '> 🤖 **pi.dev harness** · agent pipeline (CI) · _job watch_'
const errText = (e) => String(e?.message || e).split('\n')[0]

/** The standing ticket → { issue } or { error }. */
async function readStandingIssue(ctx) {
  try {
    const items = await allPages((page) => ctx.ghJson(['api', `repos/${ctx.REPO}/issues?state=open&per_page=100&page=${page}`, '--jq', ISSUES_JQ]))
    return { issue: findStandingIssue(items, ctx.log) }
  } catch (e) {
    return { error: errText(e) }
  }
}

/** Unreadable ticket: we can't know whether we already mailed, so save nothing; mail only from the daily timer. */
async function cannotReadGitHub(ctx, error) {
  console.error(`::error::job-watch cannot read the open issues: ${error}`)
  if (ctx.env.GITHUB_EVENT_NAME !== 'schedule') return 1
  const text = `The job watch could not read the open issues: ${error}\n\n${ctx.runUrl ? `Run: ${ctx.runUrl}` : ''}`.trim()
  const failed = await sendMail({ subject: '⏰ The job watch cannot read GitHub', text }, ctx.env, ctx.fetchFn)
  if (failed) console.error(`::error::${failed}`)
  return 1
}

function readDigests(ctx) {
  try {
    return parseDigests(ctx.readFile(DIGESTS_FILE))
  } catch (e) {
    ctx.log(`job-watch: cannot read ${DIGESTS_FILE} (${errText(e)}) — only weekly/monthly rows and pipeline-review count as "some days"`)
    return {}
  }
}

/** Read /jobs only for cancelled clock runs, and only as far back as the verdict looks (two finished runs). */
async function cancelledJobsStarted(ctx, clockRuns) {
  const jobsStarted = {}
  let finished = 0
  for (const r of clockRuns) {
    if (finished >= 2) break
    if (r.status === 'completed' && r.conclusion === 'cancelled') {
      const j = await ctx.ghJson(['api', `repos/${ctx.REPO}/actions/runs/${r.id}/jobs?per_page=1`])
      jobsStarted[r.id] = (j?.total_count || 0) > 0
    }
    if (isFinished(runOutcome(r, jobsStarted[r.id]))) finished++
  }
  return jobsStarted
}

/** One job's verdict from its clock runs. Throws when GitHub can't be read. */
async function readJob(ctx, job, digests) {
  const wf = job.workflow
  const name = workflowName(ctx.readFile(`.github/workflows/${wf}`))
  const res = await ctx.ghJson(['api', `repos/${ctx.REPO}/actions/workflows/${wf}/runs?event=workflow_dispatch&actor=nuxt-harness%5Bbot%5D&per_page=100`, '--jq', RUNS_JQ])
  const runs = res?.workflow_runs || []
  const jobsStarted = await cancelledJobsStarted(ctx, runs.filter((x) => isClockRun(x, name)).sort(byNewest))
  return jobVerdict(job, runs, { now: ctx.now, digests, jobsStarted, name, pretend: ctx.env.PRETEND_BROKEN || '' })
}

async function readJobsOnce(ctx, jobs, digests) {
  const verdicts = []
  const readErrors = {}
  for (const job of jobs) {
    try {
      verdicts.push(await readJob(ctx, job, digests))
    } catch (e) {
      readErrors[job.workflow] = errText(e)
    }
  }
  return { verdicts, readErrors }
}

export const RECHECK_WAIT_MS = 60_000

/**
 * GitHub can answer once with an old run list (#5774): a job with a clock run 50 min ago read as
 * "no clock run for 49 h". So a "did not start" counts only when a second reading, after ONE wait
 * shared by all such jobs, says it too. "The clock stopped" is built from these verdicts, so it is covered.
 */
async function readAllJobs(ctx, jobs, digests) {
  const first = await readJobsOnce(ctx, jobs, digests)
  const doubtful = new Set(first.verdicts.filter((v) => v.kind === 'not-started').map((v) => v.workflow))
  if (!doubtful.size) return first
  ctx.log(`job-watch: ${[...doubtful].join(', ')} did not start — reading again in ${RECHECK_WAIT_MS / 1000} s`)
  await ctx.sleep(RECHECK_WAIT_MS)
  const second = await readJobsOnce(ctx, jobs.filter((j) => doubtful.has(j.workflow)), digests)
  const again = Object.fromEntries(second.verdicts.map((v) => [v.workflow, v]))
  return {
    verdicts: first.verdicts.filter((v) => !doubtful.has(v.workflow) || again[v.workflow]).map((v) => again[v.workflow] || v),
    readErrors: { ...first.readErrors, ...second.readErrors },
  }
}

async function saveBody(ctx, issue, body) {
  if (issue) await ctx.run(['issue', 'edit', String(issue.number), ...ctx.repo, '--body', body])
  else await ctx.run(['issue', 'create', ...ctx.repo, '--title', TITLE, '--body', body])
}

// One handler per decision → true when it went through, false when the mail was refused.
const ACTIONS = {
  none: async () => true,
  update: async (ctx, d, issue) => {
    await saveBody(ctx, issue, d.body)
    return true
  },
  // Mail FIRST; only a delivered mail saves the new state on the ticket.
  mail: async (ctx, d, issue) => {
    const failed = await sendMail(d, ctx.env, ctx.fetchFn)
    if (failed) {
      console.error(`::error::${failed} — the state is not saved, so the next check tries again.`)
      return false
    }
    await saveBody(ctx, issue, d.body)
    if (issue) await ctx.run(['issue', 'comment', String(issue.number), ...ctx.repo, '--body', `${HEADER}\n\nChanged, mailed: ${d.subject.replace(/^⏰ /, '')}`])
    return true
  },
  close: async (ctx, d, issue) => {
    const link = ctx.runUrl ? `\n\n🔗 ${ctx.runUrl}` : ''
    await ctx.run(['issue', 'comment', String(issue.number), ...ctx.repo, '--body', `${HEADER}\n\nEvery scheduled job works again. Closing.${link}`])
    await ctx.run(['issue', 'close', String(issue.number), ...ctx.repo])
    return true
  },
}

function logVerdicts(ctx, verdicts, readErrors, d) {
  for (const v of verdicts) ctx.log(`${v.workflow}: ${v.broken ? 'broken' : 'ok'} — ${v.reason}`)
  for (const [wf, e] of Object.entries(readErrors)) ctx.log(`${wf}: unreadable — ${e}`)
  ctx.log(`job-watch: ${d.action} ${JSON.stringify(d.state)}`)
}

function makeContext({ gh, fetch, readFile, env, log, now, sleep }) {
  const run = gh || ((args) => defaultGh(args, env))
  return {
    run,
    ghJson: async (args) => JSON.parse((await run(args)) || 'null'),
    fetchFn: fetch,
    readFile,
    env,
    log,
    now,
    sleep,
    REPO: env.REPO,
    repo: env.REPO ? ['-R', env.REPO] : [],
    runUrl: env.RUN_URL || '',
  }
}

/** Exit code. Injected `gh(args)`, `fetch`, `readFile`, `env`, `now` and `sleep(ms)` keep it testable. */
export async function main(argv, {
  gh,
  fetch = globalThis.fetch,
  readFile = (p) => readFileSync(p, 'utf8'),
  env = process.env,
  log = console.log,
  now = Date.now(),
  jobs = CLOCK_JOBS,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
} = {}) {
  const ctx = makeContext({ gh, fetch, readFile, env, log, now, sleep })
  const { issue, error } = await readStandingIssue(ctx)
  if (error) return cannotReadGitHub(ctx, error)
  const prev = issue ? readMarker(issue.body) || {} : null

  const { verdicts, readErrors } = await readAllJobs(ctx, jobs, readDigests(ctx))
  const d = decide(prev, verdicts, { now, readErrors, runUrl: ctx.runUrl })
  logVerdicts(ctx, verdicts, readErrors, d)

  const done = await ACTIONS[d.action](ctx, d, issue)
  return done && !Object.keys(readErrors).length ? 0 : 1
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  process.exit(await main(process.argv.slice(2)))
}
