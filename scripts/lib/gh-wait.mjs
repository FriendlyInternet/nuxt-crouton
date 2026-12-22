// gh-wait (#4639): the decisions behind the `gh` stand-in (scripts/gh-wait/gh) that waits out
// GitHub's rate limit instead of failing the job. Pure helpers + one runner whose side effects
// (exec, sleep, clock, output) are injected, like ghFactory in scripts/handoff-exec.mjs.
// Node core only — the setup action copies this file and rate-limit.mjs to $RUNNER_TEMP/gh-wait/lib,
// so it must not import any other repo file (the save step imports the copy, #4776).
// waitOnLimit (#4718) hooks the same decisions into an actions/github-script Octokit client.
// #4776: every call also counts itself (recordCall → $RUNNER_TEMP/gh-wait/calls.log); the job's last
// step sums the log (saveCalls) into a tiny artifact whose name holds the numbers.
// #4966: each limit refusal that waited or gave up also leaves one line (recordRefusal) that saveCalls prints.
// #4920: every wait is also reported to the status app (reportWait) just before the sleep.
// #5543: a read GitHub answered with a 5xx is repeated after 10/30/60 s; writes never (isReadOnlyGh).
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { dirname, join } from 'node:path'
import { fromGhStderr, serverErrorFromGhStderr } from './rate-limit.mjs'

// ── wait reports to the status app (#4920) ──────────────────────────────────────────────────
// A waiting job sends one signed POST to the status app (pocs/status /api/gh-wait, #4909) before it
// sleeps. Signed with a key derived from STATUS_WEBHOOK_SECRET — the secret itself is never stored;
// the setup action writes only the derived key (report.key, mode 0600). Reporting never fails a job,
// never adds more than timeoutMs (3 s) to a wait, never calls GitHub and is not counted (recordCall).
export const WAIT_KEY_LABEL = 'gh-wait-report'
const DEFAULT_STATUS_URL = 'https://status.pmcp.dev/api/gh-wait'

/** The report key: HMAC-SHA256(secret, 'gh-wait-report') as hex — the status app derives the same. */
export function deriveWaitKey(secret) {
  return createHmac('sha256', String(secret)).update(WAIT_KEY_LABEL).digest('hex')
}

/** Write deriveWaitKey(secret) to path, readable by the owner only. The setup action calls it. */
export function writeReportKey(path, secret) {
  writeFileSync(path, deriveWaitKey(secret), { mode: 0o600 })
}

// The derived key from $GH_WAIT_REPORT_FILE, or null when reporting is off here.
function reportKey(env, readFile) {
  if (env.NODE_TEST_CONTEXT || env.VITEST) return null
  if (env.GITHUB_ACTIONS !== 'true' || !env.GITHUB_RUN_ID || !env.GH_WAIT_LEG || !env.GH_WAIT_REPORT_FILE) return null
  try { return String(readFile(env.GH_WAIT_REPORT_FILE) ?? '').trim() || null } catch { return null }
}

// The marker file's stored { job: untilMs } map; {} when missing or unreadable.
function readMarker(path, readFile) {
  try {
    const v = JSON.parse(readFile(path))
    return v && typeof v === 'object' ? v : {}
  } catch { return {} }
}

// True when the marker already holds this job's wait (end time within 60 s).
function sameWait(stored, untilMs) {
  if (stored == null) return false
  const prev = Number(stored)
  return Number.isFinite(prev) && Math.abs(prev - untilMs) <= 60000
}

// The receiver's body (#4909 gh-wait-core.ts): string ids, names cut to 100, exactly this key order.
export function waitBody(env, { counter, untilMs, secondary }) {
  return JSON.stringify({
    run_id: String(env.GITHUB_RUN_ID),
    run_attempt: String(env.GITHUB_RUN_ATTEMPT || '1'),
    workflow: String(env.GITHUB_WORKFLOW || '').slice(0, 100),
    job: String(env.GITHUB_JOB || '').slice(0, 100),
    leg: env.GH_WAIT_LEG,
    counter: counter?.resource ?? null,
    secondary: !!secondary,
    until: new Date(untilMs).toISOString(),
  })
}

// POST body signed with key; throws 'timeout' after timeoutMs even if fetch ignores the signal,
// and `HTTP <n>` on a non-2xx answer.
async function postSigned(url, key, body, { fetchImpl, timeoutMs }) {
  const sig = createHmac('sha256', key).update(body).digest('hex')
  const ctrl = new AbortController()
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => { ctrl.abort(); reject(new Error('timeout')) }, timeoutMs)
  })
  try {
    const res = await Promise.race([
      Promise.resolve().then(() => fetchImpl(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-hub-signature-256': `sha256=${sig}` },
        body,
        signal: ctrl.signal,
      })),
      timeout,
    ])
    if (!res?.ok) throw new Error(`HTTP ${res?.status ?? '?'}`)
  } finally {
    clearTimeout(timer)
  }
}

const failReason = (err) => (err?.name === 'AbortError' ? 'timeout' : String(err?.message || err))

/**
 * Tell the status app this job waits for GitHub's limit until untilMs.
 * Returns 'skipped' (not set up here) | 'already-reported' (same wait, ±60 s) | 'sent' | 'failed'.
 * Never throws; a failure writes one note line (never the key).
 */
export async function reportWait(env, wait = {}, deps = {}) {
  const {
    fetchImpl = fetch,
    readFile = (p) => readFileSync(p, 'utf8'),
    writeFile = writeFileSync,
    note = () => {},
    timeoutMs = 3000,
  } = deps
  try {
    const e = env || {}
    const key = reportKey(e, readFile)
    if (!key) return 'skipped'
    const job = String(e.GITHUB_JOB || '')
    const markerPath = join(dirname(e.GH_WAIT_REPORT_FILE), 'reported.json')
    const marker = readMarker(markerPath, readFile)
    if (sameWait(marker[job], wait.untilMs)) return 'already-reported'
    await postSigned(e.GH_WAIT_STATUS_URL || DEFAULT_STATUS_URL, key, waitBody(e, wait), { fetchImpl, timeoutMs })
    quietly(() => writeFile(markerPath, JSON.stringify({ ...marker, [job]: wait.untilMs })))
    return 'sent'
  } catch (err) {
    quietly(() => note(`gh-wait: could not tell the status app about this wait (${failReason(err)})`))
    return 'failed'
  }
}

// ── call counting (#4776) ───────────────────────────────────────────────────────────────────
const COUNTERS = ['core', 'graphql', 'search', 'other']

/** First 12 hex characters of the token's SHA-256; 'none' without a token. The token is never kept. */
export function fingerprint(token) {
  return token ? createHash('sha256').update(String(token)).digest('hex').slice(0, 12) : 'none'
}

/** A counter name from an x-ratelimit-resource value: core | graphql | search, anything else other. */
export function counterName(resource) {
  const r = resource == null ? '' : String(resource).trim()
  return COUNTERS.slice(0, 3).includes(r) ? r : 'other'
}

const logDir = (env) => (env?.RUNNER_TEMP ? join(env.RUNNER_TEMP, 'gh-wait') : null)

/**
 * Append one line {c,t,n,p,r} to $RUNNER_TEMP/gh-wait/calls.log. Writes nothing when RUNNER_TEMP is
 * unset or the folder is missing (never creates it); a failing write is swallowed — counting never
 * changes a call's result, output or exit code.
 */
export function recordCall(env, { counter, token, n = 1, paged = false, refused = false } = {}) {
  try {
    const dir = logDir(env)
    if (!dir || !existsSync(dir)) return
    const line = { c: counterName(counter), t: fingerprint(token), n: Number(n) || 0, p: paged ? 1 : 0, r: refused ? 1 : 0 }
    appendFileSync(join(dir, 'calls.log'), `${JSON.stringify(line)}\n`)
  } catch { /* a count is a record, never a reason to fail */ }
}

// ── refusal lines (#4966) ───────────────────────────────────────────────────────────────────
// One line per try that waited or gave up for a limit: { x: 1, cmd, why, k, res, probes, d, s }.
// It never carries the count keys n/c/t/p/r, so totals (even an older sumCalls) ignore it.

/** The stand-in's command words: the first two args that are bare lower-case words (`issue view`, `api`). */
export function cmdFromArgs(args) {
  return (args || []).map(String).filter((a) => /^[a-z][a-z-]*$/.test(a)).slice(0, 2).join(' ')
}

/** `METHOD /path` with the query dropped and digits replaced by N. */
export function cmdFromRequest(method, url) {
  return `${String(method || 'GET').toUpperCase()} ${String(url ?? '').split('?')[0].replace(/\d+/g, 'N')}`
}

/** Which of GitHub's own limit wordings the text carries; secondary first so it is never read as hourly. */
export function limitWording(text) {
  const s = String(text || '')
  if (/secondary rate limit/i.test(s)) return 'secondary'
  if (/RATE_LIMITED/.test(s)) return 'RATE_LIMITED'
  if (/rate limit already exceeded/i.test(s)) return 'already exceeded'
  if (/rate limit exceeded/i.test(s)) return 'rate limit exceeded'
  if (/HTTP 429/.test(s)) return 'HTTP 429'
  return null
}

/** A counter (parseLimitHeaders shape) as the refusal line keeps it; null stays null. */
export function probeView(p) {
  return p ? { status: p.status ?? null, left: p.remaining ?? null, limit: p.limit ?? null, reset: p.reset ?? null } : null
}

/** Append one refusal line to calls.log. Same guards as recordCall: never throws, never creates the folder. */
export function recordRefusal(env, { cmd = null, why = null, k = 'hourly', res = null, probes = {}, d = null, s = null } = {}) {
  try {
    const dir = logDir(env)
    if (!dir || !existsSync(dir)) return
    const line = { x: 1, cmd, why, k, res, probes, d, s }
    appendFileSync(join(dir, 'calls.log'), `${JSON.stringify(line)}\n`)
  } catch { /* a record, never a reason to fail */ }
}

/** The refusal line for one decision (wait | give-up); probes/res already chosen by the caller. */
export function refusalInfo({ cmd, raw, reason, res, probes, d, t }) {
  return {
    cmd, why: limitWording(raw), k: isSecondaryLimit(reason) ? 'secondary' : 'hourly', res, probes,
    d: d.kind, s: d.kind === 'wait' ? Math.round((d.untilMs - t) / 1000) : null,
  }
}

const hhmmss = (sec) => new Date(sec * 1000).toISOString().slice(11, 19)

// `core 4600/5000 left reset 20:50:00 UTC (HTTP 403)` for one probe.
function probePart(name, p) {
  let s = `${name} ${p?.left ?? '?'}/${p?.limit ?? '?'} left`
  if (p?.reset != null) s += ` reset ${hhmmss(p.reset)} UTC`
  if (p?.status != null && p.status !== 200) s += ` (HTTP ${p.status})`
  return s
}

/** One printed refusal line: `gh-wait refused: <who> — <k> limit (<why>), <probes> → waited N s | gave up`. */
export function refusalLine(l) {
  const cmd = String(l?.cmd ?? '?')
  const who = /^[A-Z]+ /.test(cmd) ? cmd : `gh ${cmd}`
  const parts = Object.entries(l?.probes || {}).map(([n, p]) => probePart(n, p))
  const then = l?.d === 'wait' ? `waited ${l?.s ?? '?'} s` : 'gave up'
  return `gh-wait refused: ${who} — ${l?.k ?? '?'} limit (${l?.why ?? '?'}), ${parts.length ? parts.join(', ') : 'no counter'} → ${then}`
}

/** The counter a gh invocation hits, from its args: graphql | search | core for `gh api`, other otherwise. */
export function ghArgsCounter(args) {
  const a = (args || []).map(String)
  if (a[0] !== 'api') return 'other'
  if (a.includes('graphql')) return 'graphql'
  if (a.some((x) => x.startsWith('search/') || x.startsWith('/search/'))) return 'search'
  return 'core'
}

const safe = (v) => String(v ?? '').replace(/[^A-Za-z0-9-]/g, '-')

/** gh-calls_<workflow>_<job>_a<attempt>_c<core>_g<graphql>_s<search>_o<other>_p<paged>_r<refused>_w<w>_x<rand> */
export function callsArtifactName(t, rand) {
  return `gh-calls_${t.workflow}_${t.job}_a${t.attempt}_c${t.core}_g${t.graphql}_s${t.search}_o${t.other}_p${t.paged}_r${t.refused}_w${t.w}_x${rand}`
}

// `owner/repo/.github/workflows/<file>.yml@ref` → `<file>`.
function workflowFromRef(ref) {
  const m = String(ref || '').match(/\/([^/@]+?)\.ya?ml(@|$)/)
  return m ? safe(m[1]) : 'unknown'
}

// Run fn; a failure is swallowed (a missing file means no upload, never a failed job).
function quietly(fn) {
  try { fn() } catch { /* the count is a record */ }
}

// The parsed lines of calls.log; a missing log or a line that is not JSON is skipped.
function readCallLines(dir) {
  let text = ''
  quietly(() => { if (dir) text = readFileSync(join(dir, 'calls.log'), 'utf8') })
  return text.split('\n').flatMap((raw) => {
    try { return raw.trim() ? [JSON.parse(raw)] : [] } catch { return [] }
  })
}

// Totals per counter; lines made with the job's own token (fingerprint jobFp) go to `w` only.
function sumCalls(lines, jobFp) {
  const t = { core: 0, graphql: 0, search: 0, other: 0, paged: 0, refused: 0, w: 0 }
  for (const l of lines) {
    if (l?.x) continue // a refusal line (#4966), not a call
    const n = Number(l?.n) || 0
    if (jobFp && l?.t === jobFp) { t.w += n; continue }
    t[counterName(l?.c)] += n
    t.paged += l?.p ? n : 0
    t.refused += l?.r ? n : 0
  }
  return t
}

/**
 * The save step (#4776): sum calls.log (missing = zeros) into calls.json, write `name=<artifact name>`
 * to $GITHUB_OUTPUT and print the ::notice:: line. Calls made with JOB_TOKEN go to `w` only.
 * deps: { rand: () => 8 hex chars, writeOut: (line) => void }. Returns { totals, name }.
 */
export function saveCalls(env, deps = {}) {
  const { rand = () => randomBytes(4).toString('hex'), writeOut = (s) => process.stdout.write(s) } = deps
  const dir = logDir(env)
  const t = {
    workflow: workflowFromRef(env.GITHUB_WORKFLOW_REF), job: safe(env.GITHUB_JOB) || 'unknown',
    attempt: safe(env.GITHUB_RUN_ATTEMPT) || '1',
    ...sumCalls(readCallLines(dir), env.JOB_TOKEN ? fingerprint(env.JOB_TOKEN) : null),
  }
  const name = callsArtifactName(t, rand())
  quietly(() => dir && writeFileSync(join(dir, 'calls.json'), `${JSON.stringify(t)}\n`))
  quietly(() => env.GITHUB_OUTPUT && appendFileSync(env.GITHUB_OUTPUT, `name=${name}\n`))
  writeOut(`::notice::GitHub calls this job (App): core ${t.core}, graphql ${t.graphql}, search ${t.search}, other ${t.other} (paged ${t.paged}, refused ${t.refused}); with the job's own token: ${t.w}\n`)
  const refusals = readCallLines(dir).filter((l) => l?.x)
  for (const l of refusals.slice(0, 20)) writeOut(`${refusalLine(l)}\n`)
  if (refusals.length > 20) writeOut(`… and ${refusals.length - 20} more\n`)
  return { totals: t, name }
}

// A gh refusal caused by a rate limit. fromGhStderr covers the REST wording seen on 30 Nov
// (`gh: API rate limit exceeded for installation ID … (HTTP 403)`), the secondary limit and 429;
// GraphQL may word it "API rate limit already exceeded" or answer with type RATE_LIMITED.
export function isLimitRefusal(stderr) {
  const s = String(stderr || '')
  return fromGhStderr(s) || /API rate limit already exceeded|RATE_LIMITED/i.test(s)
}

export function isSecondaryLimit(stderr) {
  return /secondary rate limit/i.test(String(stderr || ''))
}

// Parse the header block `gh api -i` prints (on an error response too). Whole header lines only:
// every response also carries `Access-Control-Expose-Headers: …, Retry-After, …, X-RateLimit-Reset, …`,
// which a substring search would misread.
export function parseLimitHeaders(text) {
  const t = String(text || '')
  const num = (name) => {
    const m = t.match(new RegExp(`^${name}:[ \\t]*(\\d+)[ \\t]*\\r?$`, 'im'))
    return m ? Number(m[1]) : null
  }
  const status = t.match(/^HTTP\/[\d.]+[ \t]+(\d{3})\b/m)
  const resource = t.match(/^x-ratelimit-resource:[ \t]*([\w-]+)[ \t]*\r?$/im)
  return {
    status: status ? Number(status[1]) : null,
    limit: num('x-ratelimit-limit'),
    remaining: num('x-ratelimit-remaining'),
    used: num('x-ratelimit-used'),
    reset: num('x-ratelimit-reset'),
    resource: resource ? resource[1] : null,
    retryAfter: num('retry-after'),
  }
}

const hasHeaders = (p) => !!p && (p.status != null || p.reset != null)
const refused = (p) => p.status === 403 || p.status === 429

// The counter that refused: a probe that was itself refused, else one with nothing left.
// When two qualify, the later reset (waiting for both is the safe choice). Null when none.
export function pickCounter(rest, graphql) {
  const probes = [rest, graphql].filter(hasHeaders)
  let cands = probes.filter(refused)
  if (!cands.length) cands = probes.filter((p) => p.remaining === 0)
  if (!cands.length) return null
  return cands.reduce((a, b) => ((b.reset ?? 0) > (a.reset ?? 0) ? b : a))
}

// pass | wait(untilMs) | give-up(resetIso). `attempt` = secondary-limit waits already made.
export function decideWait({ stderr, counter, now, budgetEnd, attempt = 0 }) {
  if (!isLimitRefusal(stderr)) return { kind: 'pass' }
  let untilMs
  if (isSecondaryLimit(stderr)) {
    untilMs = now + (counter?.retryAfter ? counter.retryAfter * 1000 : 60000 * 2 ** attempt)
  } else if (counter?.reset != null) {
    untilMs = Math.max(counter.reset * 1000 + 5000, now)
  } else {
    untilMs = now + 60000
  }
  if (untilMs > budgetEnd) {
    const resetMs = !isSecondaryLimit(stderr) && counter?.reset != null ? counter.reset * 1000 : untilMs
    return { kind: 'give-up', resetIso: new Date(resetMs).toISOString() }
  }
  return { kind: 'wait', untilMs }
}

const hhmm = (ms) => new Date(ms).toISOString().slice(11, 16)
const show = (v) => (v == null ? '?' : v)

export function limitLine(counter, untilMs) {
  const at = hhmm(counter?.reset != null ? counter.reset * 1000 : untilMs)
  if (!counter) return `GitHub limit (counter unknown) — waiting until ${at} UTC`
  return `GitHub limit (${show(counter.resource)}, ${show(counter.limit)}/h, ${show(counter.remaining)} left, ${show(counter.used)} used) — waiting until ${at} UTC`
}

export function secondaryLine(waitMs) {
  return `GitHub secondary limit — waiting ${Math.round(waitMs / 1000)} s`
}

export function giveUpLine(resetIso) {
  return `GitHub limit until ${resetIso.slice(11, 16)} UTC — longer than this job can wait`
}

// Read stdin only when an argument asks for it (`-` or `…@-`); otherwise never touch it.
export function needsStdin(args) {
  return args.some((a) => a === '-' || String(a).endsWith('@-'))
}

export async function readStdinIfNeeded(args, readAll) {
  return needsStdin(args) ? readAll() : null
}

// ── server errors (#5543) ───────────────────────────────────────────────────────────────────
// A read GitHub answered with a 5xx is tried again after 10, 30 and 60 s. A call that may have written
// something is never repeated — it may have worked despite the error.
export const SERVER_WAITS = [10, 30, 60]

const READ_SUBCOMMANDS = new Set([
  'issue view', 'issue list', 'pr view', 'pr list', 'pr diff', 'pr checks', 'run view', 'run list',
])
// `gh api` flags that only shape a read. true = the flag takes the next arg as its value.
const API_READ_FLAGS = new Map([
  ['--jq', true], ['-q', true], ['--template', true], ['-t', true], ['--header', true], ['-H', true],
  ['-X', true], ['--method', true], ['--paginate', false], ['--slurp', false], ['--include', false], ['-i', false],
])

/** True only for a call that cannot write: a read subcommand, or `gh api` (not graphql) with read flags only. */
export function isReadOnlyGh(args) {
  const a = (args || []).map(String)
  if (READ_SUBCOMMANDS.has(`${a[0]} ${a[1]}`)) return true
  return a[0] === 'api' && apiArgsAreRead(a)
}

// Walks a `gh api` argument list; false at the first positional `graphql` or flag that may write.
function apiArgsAreRead(a) {
  for (let i = 1; i < a.length; i++) {
    const step = apiArgStep(a[i], a[i + 1])
    if (step < 0) return false
    i += step
  }
  return true
}

// One `gh api` argument: -1 = may write, else how many following args it consumed as its value.
function apiArgStep(arg, next) {
  if (!arg.startsWith('-') || arg === '-') return arg === 'graphql' ? -1 : 0
  const f = splitFlag(arg, next)
  if (!API_READ_FLAGS.has(f.name)) return -1 // also rejects joined short flags like -fbody=x or -iXPOST
  if (METHOD_FLAGS.has(f.name) && String(f.value).toUpperCase() !== 'GET') return -1
  return f.used
}

const METHOD_FLAGS = new Set(['-X', '--method'])

// A flag's name, its value (joined with `=` on a long flag, or the next arg) and how many args that used.
function splitFlag(arg, next) {
  const eq = arg.startsWith('--') ? arg.indexOf('=') : -1
  if (eq > 0) return { name: arg.slice(0, eq), value: arg.slice(eq + 1), used: 0 }
  const takesNext = API_READ_FLAGS.get(arg) === true
  return { name: arg, value: takesNext ? (next ?? '') : null, used: takesNext ? 1 : 0 }
}

/** `GitHub server error (HTTP 503) — trying again in 10 s` — the status is the first HTTP 5xx in stderr. */
export function serverErrorLine(stderr, sec) {
  const m = /\bHTTP (5\d\d)\b/.exec(String(stderr || ''))
  return `GitHub server error (HTTP ${m ? m[1] : '5xx'}) — trying again in ${sec} s`
}

/** The next 5xx wait for a passed-through try, or null: { ms, line }. */
export function serverWait({ r, args, serverTry, now, budgetEnd }) {
  const stderr = String(r.stderr || '')
  if (r.code === 0 || !serverErrorFromGhStderr(stderr) || !isReadOnlyGh(args)) return null
  if (serverTry >= SERVER_WAITS.length) return null
  const sec = SERVER_WAITS[serverTry]
  const ms = sec * 1000
  if (now() + ms > budgetEnd) return null
  return { ms, line: `::warning::${serverErrorLine(stderr, sec)}` }
}

/**
 * Run `$GH_WAIT_REAL <args>`; on a rate-limit refusal wait for the refusing counter and retry with
 * the same stdin, within GH_WAIT_MAX_MIN minutes. A refused try's output never reaches the caller.
 * #5543: a read-only call (isReadOnlyGh) GitHub answered with a 5xx is repeated after 10/30/60 s,
 * within the same budget; writes never. These waits are not reported to the status app.
 * exec(cmd, args, stdinBytes|null) → Promise<{ code, stdout, stderr }> (Buffers or strings).
 * Returns the exit code to use.
 */
export async function runGhWait({ args, stdinBytes = null, env = {}, exec, sleep, now, writeOut, writeErr, appendSummary = () => {}, report = reportWait }) {
  if (!env.GH_WAIT_REAL) {
    writeErr('gh-wait: GH_WAIT_REAL not set\n')
    return 2
  }
  const budgetEnd = now() + budgetMinutes(env.GH_WAIT_MAX_MIN) * 60000
  const note = makeNote(writeErr, appendSummary)
  let attempt = 0
  let serverTry = 0
  const token = env.GH_TOKEN || env.GITHUB_TOKEN
  const counter = ghArgsCounter(args)
  const paged = args.includes('--paginate')
  const onTry = (refused) => recordCall(env, { counter, token, paged, refused })
  for (;;) {
    const r = await exec(env.GH_WAIT_REAL, args, stdinBytes)
    const step = await nextStep({ r, env, exec, now, budgetEnd, attempt, onTry, args })
    if (step.kind === 'pass') {
      const sw = serverWait({ r, args, serverTry, now, budgetEnd })
      if (sw) {
        note(sw.line)
        await sleep(sw.ms)
        serverTry++
        continue
      }
    }
    if (step.kind !== 'wait') return finishTry(step, r, { writeOut, writeErr, note })
    note(step.line)
    await report(env, { counter: step.counter, untilMs: step.untilMs, secondary: step.secondary }, { note })
    await sleep(step.ms)
    if (step.secondary) attempt++
  }
}

// GH_WAIT_MAX_MIN as minutes; 20 when unset or not a number.
export function budgetMinutes(raw) {
  const n = Number(raw)
  return raw !== undefined && raw !== '' && Number.isFinite(n) ? n : 20
}

export function makeNote(writeErr, appendSummary) {
  return (line) => {
    writeErr(`${line}\n`)
    try { appendSummary(`${line}\n`) } catch { /* the summary is a record, never a reason to fail */ }
  }
}

// The counter in the shape parseLimitHeaders returns, from an Octokit headers object (lower-case
// keys). Missing or blank headers become null.
export function counterFromHeaders(status, headers) {
  const h = headers || {}
  const num = (name) => {
    const v = h[name]
    if (v == null || String(v).trim() === '') return null
    const n = Number(String(v).trim())
    return Number.isFinite(n) ? n : null
  }
  const resource = h['x-ratelimit-resource']
  return {
    status: status ?? null,
    limit: num('x-ratelimit-limit'),
    remaining: num('x-ratelimit-remaining'),
    used: num('x-ratelimit-used'),
    reset: num('x-ratelimit-reset'),
    resource: resource != null && String(resource).trim() !== '' ? String(resource).trim() : null,
    retryAfter: num('retry-after'),
  }
}

const MARK = Symbol.for('gh-wait.waitOnLimit')

// A GraphQL 200 answer that refuses for a rate limit: its RATE_LIMITED error entry, else null.
function graphqlLimitError(options, res) {
  if (!String(options?.url || '').endsWith('/graphql')) return null
  const errors = res?.data?.errors
  if (!Array.isArray(errors)) return null
  return errors.find((e) => e?.type === 'RATE_LIMITED' || /rate limit/i.test(e?.message || '')) || null
}

// A REST error refused for a rate limit as { counter, reason, raw }; null for any other error.
// raw = GitHub's own text, before our marker words are added (#4966).
function restRefusal(e) {
  if (e?.status !== 403 && e?.status !== 429) return null
  const counter = counterFromHeaders(e.status, e.response?.headers)
  const raw = `${e.message} (HTTP ${e.status})`
  let reason = raw
  if (counter.remaining === 0) reason += ' API rate limit exceeded'
  if (counter.retryAfter != null && counter.remaining !== 0) reason += ' secondary rate limit'
  return { counter, reason, raw }
}

// A GraphQL 200 answer refused for a rate limit as { counter, reason, raw }; null otherwise.
function graphqlRefusal(options, res) {
  const ge = graphqlLimitError(options, res)
  return ge ? { counter: counterFromHeaders(res.status, res.headers), reason: `${ge.message || ''} RATE_LIMITED`, raw: `${ge.type || ''} ${ge.message || ''}` } : null
}

// One try: { refusal|null, headers, settle } — settle() returns the answer or throws the error, unchanged.
async function tryOnce(request, options) {
  try {
    const res = await request(options)
    return { refusal: graphqlRefusal(options, res), headers: res?.headers, settle: () => res }
  } catch (e) {
    return { refusal: restRefusal(e), headers: e?.response?.headers, settle: () => { throw e } }
  }
}

/**
 * #4718: make an Octokit client (actions/github-script's `github`) wait out GitHub's rate limit.
 * A request refused for a limit (REST 403/429, or a GraphQL 200 with a RATE_LIMITED error) is
 * retried with the same options after the time decideWait gives, within GH_WAIT_MAX_MIN minutes;
 * anything else, or a refusal past the budget, comes back unchanged after one call.
 * Marks the client so a second call adds no second wait. Returns true.
 */
export function waitOnLimit(github, deps = {}) {
  const {
    sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
    now = Date.now,
    env = process.env,
    writeErr = (s) => process.stderr.write(s),
    appendSummary = (s) => { if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, s) },
    report = reportWait,
  } = deps
  if (github[MARK]) return true
  github[MARK] = true
  const minutes = budgetMinutes(env.GH_WAIT_MAX_MIN)
  writeErr(`gh-wait: this step waits for GitHub's limit (budget ${minutes} min)\n`)
  const note = makeNote(writeErr, appendSummary)
  // #4776: the token is read once (github.auth() → { token }) and only its fingerprint is used.
  let tokenP
  const token = () => (tokenP ??= Promise.resolve().then(() => github.auth?.()).then((a) => a?.token, () => undefined))
  const record = async (headers, refused) => {
    try { recordCall(env, { counter: headers?.['x-ratelimit-resource'], token: await token(), refused }) } catch { /* never fail a call */ }
  }
  github.hook.wrap('request', (request, options) => retryOnLimit(request, options, { sleep, now, note, minutes, record, report, env }))
  return true
}

// The wait loop behind waitOnLimit: same options every try, decided by decideWait.
async function retryOnLimit(request, options, { sleep, now, note, minutes, record = async () => {}, report = reportWait, env = {} }) {
  const budgetEnd = now() + minutes * 60000
  let attempt = 0
  for (;;) {
    const { refusal, headers, settle } = await tryOnce(request, options)
    await record(headers, !!refusal)
    if (!refusal) return settle()
    const t = now()
    const d = decideWait({ stderr: refusal.reason, counter: refusal.counter, now: t, budgetEnd, attempt })
    if (d.kind !== 'pass') {
      const res = refusal.counter?.resource ?? null
      recordRefusal(env, refusalInfo({
        cmd: cmdFromRequest(options?.method, options?.url), raw: refusal.raw, reason: refusal.reason,
        res, probes: { [res ?? 'unknown']: probeView(refusal.counter) }, d, t,
      }))
    }
    if (d.kind === 'give-up') note(`::error::${giveUpLine(d.resetIso)}`)
    if (d.kind !== 'wait') return settle()
    const secondary = isSecondaryLimit(refusal.reason)
    note(`::warning::${secondary ? secondaryLine(d.untilMs - t) : limitLine(refusal.counter, d.untilMs)}`)
    await report(env, { counter: refusal.counter, untilMs: d.untilMs, secondary }, { note })
    await sleep(Math.max(0, d.untilMs - t))
    if (secondary) attempt++
  }
}

// Ask both counters with headers (a refused probe costs nothing) and pick the refusing one.
// #4776: each probe is counted (core for the REST probe, graphql for the rateLimit query).
async function findCounter(exec, env) {
  const real = env.GH_WAIT_REAL, repo = env.GITHUB_REPOSITORY
  const token = env.GH_TOKEN || env.GITHUB_TOKEN
  const probe = async (probeArgs, counter) => {
    let r = null
    try { r = await exec(real, probeArgs, null) } catch { r = null }
    recordCall(env, { counter, token })
    try { return r ? parseLimitHeaders(String(r.stdout || '')) : null } catch { return null }
  }
  const rest = await probe(['api', '-i', repo ? `repos/${repo}` : 'rate_limit'], 'core')
  const graphql = await probe(['api', '-i', 'graphql', '-f', 'query={rateLimit{remaining}}'], 'graphql')
  // #4966: both raw probe results travel along — pickCounter drops them when both show room left.
  return { counter: pickCounter(rest, graphql), probes: { core: rest, graphql } }
}

// What to do after one try: pass | give-up | wait({ ms, line, secondary, counter, untilMs }).
// onTry(refused) counts the try (#4776) — called before the probes, so the log keeps call order.
async function nextStep({ r, env, exec, now, budgetEnd, attempt, onTry = () => {}, args = [] }) {
  const stderr = String(r.stderr || '')
  const pass = r.code === 0 || !isLimitRefusal(stderr)
  onTry(!pass)
  if (pass) return { kind: 'pass' }
  const { counter, probes } = await findCounter(exec, env)
  const t = now()
  const d = decideWait({ stderr, counter, now: t, budgetEnd, attempt })
  if (d.kind !== 'pass') {
    recordRefusal(env, refusalInfo({
      cmd: cmdFromArgs(args), raw: stderr, reason: stderr, res: counter?.resource ?? null,
      probes: { core: probeView(probes.core), graphql: probeView(probes.graphql) }, d, t,
    }))
  }
  if (d.kind !== 'wait') return d
  const secondary = isSecondaryLimit(stderr)
  const line = `::warning::${secondary ? secondaryLine(d.untilMs - t) : limitLine(counter, d.untilMs)}`
  return { kind: 'wait', ms: Math.max(0, d.untilMs - t), line, secondary, counter, untilMs: d.untilMs }
}

// Pass: the try's own output and code. Give-up: the try's stderr (never its stdout) + the ::error:: line.
function finishTry(step, r, { writeOut, writeErr, note }) {
  if (step.kind === 'give-up') {
    writeErr(r.stderr)
    note(`::error::${giveUpLine(step.resetIso)}`)
    return r.code || 1
  }
  writeOut(r.stdout)
  writeErr(r.stderr)
  return r.code
}
