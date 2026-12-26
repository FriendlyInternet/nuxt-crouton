#!/usr/bin/env node
/**
 * deploy-failure-report — the decision behind the post-merge deploy watchdog
 * (.github/workflows/report-failed-deploy.yml, #340). Pure + unit-tested (mirrors
 * scripts/packages-guard.mjs / scripts/deploy-detect.mjs); the workflow's github-script does
 * only the GitHub I/O (find the rolling ticket, fetch failed-job logs) and then acts on the
 * decision returned here.
 *
 * Fixes the noise that produced #1617/#1548/#1535 — three separate 🔴 tickets for what was
 * two self-healed CF flakes + one already-fixed migration (#1639):
 *   1. Rolling dedup — one ticket per workflow[+app], commented on re-failure, not one-per-run.
 *   2. Transient-flake classification — a CF infra blip (D1 7429, fetch-failed) is labeled
 *      `transient-infra` and does NOT @-ping; a real regression pings loudly as before.
 *   3. Honest attribution — a non-`push` run (e.g. workflow_dispatch) caveats that the commit
 *      shown is the branch tip at run time, not necessarily the cause (the #1617 misattribution).
 *   4. Stopped, not replaced (#5809) — a cancelled/timed-out staging deploy with no newer push run
 *      is reported on the same ticket with its own wording and run marker.
 */

// Signatures that mean "the runner/Cloudflare hiccuped", not "the code is broken". Drawn from
// the real failing logs of #1548 (D1 overloaded 7429) and #1535 (fetch failed / connectivity).
export const TRANSIENT_SIGNATURES = [
  /\[code: 7429\]/,
  /D1 DB is overloaded/i,
  /Requests queued for too long/i,
  /A fetch request failed/i,
  /likely due to a connectivity issue/i,
  /\bfetch failed\b/i,
  /\bECONNRESET\b/,
  /\bETIMEDOUT\b/,
  /\bEAI_AGAIN\b/,
  /socket hang up/i,
  /\b50[234]\b[^\n]+(gateway|unavailable|timeout|time-out)/i
]

// Signatures of a genuine, code-caused failure. These WIN over a transient match (a run can
// print a connectivity warning and still have died on a real error) so we never mislabel a
// real regression as a flake. From #1620 (NOT NULL constraint) + the usual build/type errors.
export const HARD_SIGNATURES = [
  /constraint failed/i,
  /SQLITE_/,
  /error TS\d+/,
  /Type error:/i,
  /Cannot find module/i,
  /Cannot resolve/i,
  /No migrations present/i,
  /No schema files found/i,
  /is not defined/,
  /SyntaxError/,
  /Could not load/i,
  // Playwright test failures (#4784): a failed assertion beats a `fetch failed` line in the
  // same E2E log, so a real red test is never filed as a network hiccup.
  /\bexpect\(.*\)\..*failed/,
  /^\s*\d+ failed\b/m,
  /\d+\) \[\w+\] ›/
]

// Workflows watched on `main` beyond the deploys (#4784): a red CI/E2E run on main opens (or
// adds to) one rolling "main is red" ticket, which closes itself once those jobs pass again.
export const MAIN_WATCH = ['CI', 'E2E']
export const isMainWatch = name => MAIN_WATCH.includes(String(name))
export const MAIN_RED_LABEL = 'post-merge-red'

// The staging deploys (#5809): a push run of one of these that was cancelled or hit its time
// limit, with no newer push run on main after it, leaves sites on old code — so it is reported.
// Only these two re-run main's newest code (deploy-app.yml `ref`, #5761).
export const STAGING_DEPLOYS = ['Deploy Apps (Cloudflare Workers)', 'Deploy POCs (preview)']
export const STOPPED = ['cancelled', 'timed_out']
export const stoppedMarker = id => `<!-- run:${id}:stopped -->`

/**
 * Does a stopped staging deploy need a report? PURE (#5809).
 *   run: { id, name, event, head_branch, conclusion }
 *   runs: [{ id, name, event, head_branch }] of the workflow's recent runs, or null when the list
 *         could not be read (→ report rather than stay silent).
 * True only for a cancelled/timed-out push run on main of a staging deploy that no newer push run
 * of the same workflow on main followed (whatever that newer run's status or conclusion).
 */
export function cancelledNeedsReport({ run, runs }) {
  if (!run || !STOPPED.includes(run.conclusion)) return false
  if (run.event !== 'push' || run.head_branch !== 'main' || !STAGING_DEPLOYS.includes(run.name)) return false
  if (!Array.isArray(runs)) return true
  return !runs.some(r => Number(r.id) > Number(run.id) && r.name === run.name && r.event === 'push' && r.head_branch === 'main')
}

export const STOPPED_RECHECK_MS = 60000

/**
 * The workflow's check for a stopped run (#5809): read the workflow's recent push runs on main
 * (`listRuns`, the GitHub call), and if nothing replaced the run yet, wait a minute for a queued
 * newer run to appear and read again. A list that cannot be read counts as "not replaced".
 * Lives here, not in the workflow, so it is tested and the inline script does not grow (#3452).
 */
export async function stoppedNeedsReport({ run, listRuns, wait = ms => new Promise(r => setTimeout(r, ms)), log = () => {} }) {
  const read = async () => {
    try { return (await listRuns()).map(r => ({ id: r.id, name: r.name, event: r.event, head_branch: r.head_branch })) }
    catch (e) { log(`could not list runs of ${run.name}: ${e.message}`); return null }
  }
  let runs = await read()
  if (cancelledNeedsReport({ run, runs })) { await wait(STOPPED_RECHECK_MS); runs = await read() }
  return cancelledNeedsReport({ run, runs })
}

// Lines that end a failed job but say nothing about why (checked on run 46654013917).
const NOISE_LINES = [
  /Process completed with exit code/,
  /ELIFECYCLE/,
  /\.(png|webm|zip)\s*$/,
  /^\s*Error Context:/,
  /^\s*\d+ failed\b/
]
const ERROR_LINE = /error|Error|✘|FAIL|failed/

/**
 * The line a failed job stopped on: the last non-noise line mentioning an error, else the last
 * non-noise line, else ''. Strips ANSI colours and the leading log timestamp; capped at 200.
 */
export function lastErrorLine(logText = '') {
  const lines = String(logText).split(/\r?\n/)
    .map(l => l.replace(/\x1b\[[0-9;]*m/g, '').replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z\s?/, '').trim())
    .filter(l => l && !NOISE_LINES.some(re => re.test(l)))
  const hit = [...lines].reverse().find(l => ERROR_LINE.test(l)) ?? lines[lines.length - 1] ?? ''
  return hit.slice(0, 200)
}

// Hidden record of which jobs failed, so recovery knows what must pass before closing.
export const failedJobsMarker = names => `<!-- failed-jobs: ${names.join('|')} -->`

/** Union of job names across every failed-jobs marker in `text` (ticket body + comments). */
export function parseFailedJobs(text = '') {
  const set = new Set()
  for (const m of String(text).matchAll(/<!-- failed-jobs: (.*?) -->/g)) {
    for (const n of m[1].split('|')) if (n.trim()) set.add(n.trim())
  }
  return set
}

/** Classify failed-job log text. A hard signature always wins; unknown → treated as real. */
export function classifyLogs(text = '') {
  const s = String(text)
  const hard = HARD_SIGNATURES.find(re => re.test(s))
  if (hard) return { transient: false, reason: `hard-failure signature ${hard}` }
  const soft = TRANSIENT_SIGNATURES.find(re => re.test(s))
  if (soft) return { transient: true, reason: `transient signature ${soft}` }
  return { transient: false, reason: null }
}

/** App/poc slug from a per-app workflow path; the generic deploy-apps/pocs workflows carry none. */
export function slugFromPath(path = '') {
  const raw = (String(path).match(/deploy-([a-z0-9-]+)\.yml$/) || [])[1] || null
  return raw === 'apps' || raw === 'pocs' ? null : raw
}

// Markers: one rolling ticket per (workflow, slug); each occurrence records its run id so a
// re-run of the SAME failed run doesn't double-log.
export const keyMarker = (workflowName, slug) => `<!-- failed-deploy key:${workflowName}|${slug || '-'} -->`
export const runMarker = runId => `<!-- run:${runId} -->`

const shortSha = sha => String(sha || '').slice(0, 7)
const firstLine = msg => String(msg || '').split('\n')[0]

function attribution(run) {
  const sha = shortSha(run.head_sha)
  const url = `https://github.com/${run.repoFullName}/commit/${run.head_sha}`
  const msg = firstLine(run.head_commit?.message)
  const line = `- **Commit at run time:** [\`${sha}\`](${url})${msg ? ` — ${msg}` : ''}`
  // A push deploy's head_sha IS the merge that triggered it. A workflow_dispatch (or any
  // non-push) run's head_sha is just the branch tip when it ran — NOT necessarily the cause
  // (the #1617 trap: a manual prod deploy blamed on an unrelated `[skip ci]` commit).
  if (run.event === 'push') {
    // A re-run of a staging push deploy checks out main, not this commit (deploy-app.yml, #5761).
    const attempt = Number(run.run_attempt)
    if (attempt > 1 && STAGING_DEPLOYS.includes(run.name)) {
      return `${line}\n  - ↻ _started again (attempt ${attempt}): it built main's newest code, not this commit._`
    }
    return line
  }
  return `${line}\n  - ⚠️ _\`${run.event}\` run — this commit is the branch tip at run time, not necessarily the cause._`
}

const jobLines = failedJobs => failedJobs.map(j =>
  `- **${j.name}** — ${j.lastErrorLine ? `\`${String(j.lastErrorLine).replace(/`/g, "'")}\`` : '_no error line found_'}`)

function occurrence(run, classification, failedJobs = null, { list = true } = {}) {
  const tag = classification.transient ? '🟡 likely transient infra' : '🔴 likely a real failure'
  const lines = [
    `${tag} · [failing run](${run.html_url}) · \`${run.event}\``,
    attribution(run),
    classification.reason ? `- _Signal: ${classification.reason}_` : '- _Signal: unrecognised — treat as real._'
  ]
  // CI/E2E: each occurrence lists its failed jobs and records them for recovery (#4784).
  if (failedJobs) {
    if (list && failedJobs.length) lines.push('- **Failed jobs:**', ...jobLines(failedJobs).map(l => `  ${l}`))
    lines.push(failedJobsMarker(failedJobs.map(j => j.name)))
  }
  lines.push(runMarker(run.id))
  return lines.join('\n')
}

// Ticket wording per kind of watched workflow: the deploys (#340) and CI/E2E on main (#4784).
// `ping` is the loud (real failure) variant, `quiet` the transient one.
const WORDING = {
  deploy: {
    commentPrefix: 'new failure on this deploy',
    mention: { ping: (n, b) => `🔴 **@pmcp — a post-merge deploy failed: \`${n}\` broke on \`${b}\`.**`, quiet: (n, b) => `🟡 **Post-merge deploy hiccup (likely transient): \`${n}\` on \`${b}\`.**` },
    intro: {
      ping: `The change is already merged, so this ticket exists so the breakage isn't lost.`,
      quiet: `Looks like a transient CF/runner blip that usually self-heals on the next deploy — recorded here (no ping) so a *recurring* flake still shows as a pattern.`
    },
    steps: n => [`1. Reproduce: re-run \`${n}\` or run the app's deploy locally and watch for the same error.`,
      `2. Fix the cause on a branch, open a PR (\`Closes #<this>\`), and confirm the deploy goes green.`],
    footer: `<sub>🤖 **Claude Code** · agent pipeline (CI) · _post-merge deploy watchdog (#340, #1639)_</sub>`
  },
  main: {
    commentPrefix: 'new failure on main',
    mention: { ping: (n, b) => `🔴 **@pmcp — main is red: \`${n}\` failed on \`${b}\`.**`, quiet: (n, b) => `🟡 **Main hiccup (likely transient): \`${n}\` on \`${b}\`.**` },
    intro: {
      ping: `Every PR merged from now on lands on a broken main. This ticket closes itself once every failed job below passes in a later run on main.`,
      quiet: `Looks like a transient runner/network blip — recorded here (no ping) so a *recurring* flake still shows as a pattern. Closes itself once the failed jobs pass on main.`
    },
    steps: n => [`1. Reproduce: re-run the failed jobs of \`${n}\` on main and watch for the same error.`,
      `2. Fix the cause on a branch, open a PR (\`Closes #<this>\`), and confirm those jobs pass on main.`],
    footer: `<sub>🤖 **Claude Code** · agent pipeline (CI) · _post-merge main watchdog (#4784)_</sub>`
  }
}

// A stopped staging deploy that nothing replaced (#5809) — no "fail" wording: it did not fail.
const STOPPED_WORDING = {
  commentPrefix: 'this deploy stopped and no newer deploy replaced it',
  mention: { ping: (n, b) => `🔴 **@pmcp — a post-merge deploy stopped: \`${n}\` on \`${b}\` ended without finishing and no newer deploy followed.**` },
  intro: `Sites this deploy would have updated may still show older code. The next deploy on main catches them up (#5761); until then, start one by hand.`,
  steps: n => [`1. Start \`${n}\` again from main ("Run workflow"), or re-run this run: a re-run builds main's newest code.`,
    `2. Confirm it goes green. If it hit its time limit, find the slow step in the run.`],
  footer: `<sub>🤖 **Claude Code** · agent pipeline (CI) · _post-merge deploy watchdog (#340, #1639, #5809)_</sub>`
}

function stoppedOccurrence(run) {
  return [
    `⏹ stopped, not replaced · [stopped run](${run.html_url}) · \`${run.event}\``,
    attribution(run),
    `- _Conclusion: \`${run.conclusion}\`_`,
    stoppedMarker(run.id)
  ].join('\n')
}

/** The report for a stopped staging deploy (#5809): always pings, never `transient-infra`. */
function decideStopped({ run, existing, appLabel }) {
  const slug = slugFromPath(run.path)
  const w = STOPPED_WORDING
  const { commentPrefix } = w
  if (existing) {
    if (String(existing.text || '').includes(stoppedMarker(run.id))) {
      return { action: 'skip', reason: `stopped run ${run.id} already recorded on #${existing.number}`, ping: false }
    }
    return { action: 'comment', issueNumber: existing.number, ping: true, commentPrefix, body: stoppedOccurrence(run) }
  }
  const title = `⏹ ${run.name} stopped on ${run.head_branch} and was not replaced (post-merge)`
  const body = [
    w.mention.ping(run.name, run.head_branch),
    '',
    w.intro,
    '',
    '## Occurrences',
    '',
    stoppedOccurrence(run),
    '',
    '## 🧪 How to verify the fix',
    ...w.steps(run.name),
    '',
    w.footer,
    keyMarker(run.name, slug)
  ].join('\n')
  return { action: 'create', title, body, labels: reportLabels({ transient: false }, appLabel, false), ping: true, commentPrefix }
}

function reportLabels(classification, appLabel, main) {
  return ['type:fix', 'meta:agents', classification.transient && 'transient-infra', appLabel, main && MAIN_RED_LABEL].filter(Boolean)
}

/** The `## Failed jobs` section of a new CI/E2E ticket (empty for deploys). */
function failedJobsSection(jobs) {
  if (!jobs) return []
  return ['## Failed jobs', '', ...(jobs.length ? jobLines(jobs) : ['_could not list the failed jobs — see the run_']), '']
}

/**
 * Decide what to do with a failed post-merge deploy run. PURE.
 *   run: { id, name, event, path, head_sha, head_commit, html_url, head_branch, repoFullName,
 *          conclusion?, run_attempt? } — a stopped staging deploy takes its own path (#5809)
 *   classification: from classifyLogs()
 *   existing: { number, text } for the open rolling ticket, or null. `text` = its body + all
 *             comments joined (used to skip an already-recorded run id).
 *   appLabel: a resolved existing `app:`/`poc:` label name, or null.
 *   failedJobs: [{ name, lastErrorLine }] of the run's failed jobs — used for CI/E2E only.
 * Returns a `commentPrefix` the workflow puts before a pinging comment.
 */
export function decideReport({ run, classification, existing = null, appLabel = null, failedJobs = [] }) {
  // A cancelled/timed-out staging deploy (the workflow already checked nothing replaced it, #5809).
  if (STOPPED.includes(run.conclusion) && STAGING_DEPLOYS.includes(run.name)) return decideStopped({ run, existing, appLabel })
  const slug = slugFromPath(run.path)
  const ping = !classification.transient
  const main = isMainWatch(run.name)
  const w = main ? WORDING.main : WORDING.deploy
  const { commentPrefix } = w
  const jobs = main ? failedJobs : null
  const labels = reportLabels(classification, appLabel, main)
  const tone = ping ? 'ping' : 'quiet'

  if (existing) {
    if (String(existing.text || '').includes(runMarker(run.id))) {
      return { action: 'skip', reason: `run ${run.id} already recorded on #${existing.number}`, ping: false }
    }
    return { action: 'comment', issueNumber: existing.number, ping, commentPrefix, body: occurrence(run, classification, jobs) }
  }

  const title = `🚨 ${run.name} failed on ${run.head_branch} (post-merge)`
  const body = [
    w.mention[tone](run.name, run.head_branch),
    '',
    w.intro[tone],
    '',
    ...failedJobsSection(jobs),
    '## Occurrences',
    '',
    occurrence(run, classification, jobs, { list: false }),
    '',
    '## 🧪 How to verify the fix',
    ...w.steps(run.name),
    '',
    w.footer,
    keyMarker(run.name, slug)
  ].join('\n')

  return { action: 'create', title, body, labels, ping, commentPrefix }
}

/**
 * Decide whether a SUCCESSFUL CI/E2E run on main closes its "main is red" ticket. PURE.
 *   run: { id, name, conclusion, head_sha, html_url, repoFullName }
 *   jobs: [{ name, conclusion }] of this run
 *   ticket: { number, text } (body + all comments) of the open rolling ticket, or null
 * Closes only when every job the ticket recorded as failed ran AND passed in this run — a
 * partial CI run (path-filtered jobs come back `skipped`) is not proof main is fixed.
 */
export function decideRecovery({ run, jobs = [], ticket = null }) {
  if (!isMainWatch(run?.name)) return { action: 'none', reason: `${run?.name} is not watched for recovery` }
  if (run.conclusion !== 'success') return { action: 'none', reason: `run concluded ${run.conclusion}` }
  if (!ticket) return { action: 'none', reason: 'no open ticket' }
  const text = String(ticket.text || '')
  if (!text.includes(keyMarker(run.name, null))) return { action: 'none', reason: `#${ticket.number} is not the ${run.name} ticket` }
  const failed = [...parseFailedJobs(text)]
  if (!failed.length) return { action: 'none', reason: `#${ticket.number} records no failed jobs` }
  const passed = new Set(jobs.filter(j => j.conclusion === 'success').map(j => j.name))
  const missing = failed.filter(n => !passed.has(n))
  if (missing.length) return { action: 'none', reason: `not yet green in this run: ${missing.join(', ')}` }
  const url = `https://github.com/${run.repoFullName}/commit/${run.head_sha}`
  const comment = [
    `✅ main is green again at [\`${shortSha(run.head_sha)}\`](${url}) — [run](${run.html_url}): ${failed.map(n => `**${n}**`).join(', ')} passed.`,
    '',
    `<sub>🤖 **Claude Code** · agent pipeline (CI) · _post-merge main watchdog (#4784)_</sub>`,
    runMarker(run.id)
  ].join('\n')
  return { action: 'close', issueNumber: ticket.number, comment }
}
