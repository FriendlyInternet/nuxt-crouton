// gh-wait (#4639): the decisions behind the `gh` stand-in (scripts/gh-wait/gh) that waits out
// GitHub's rate limit instead of failing the job. Pure helpers + one runner whose side effects
// (exec, sleep, clock, output) are injected, like ghFactory in scripts/handoff-exec.mjs.
// Node core only — the setup action copies this file and rate-limit.mjs to $RUNNER_TEMP/gh-wait/lib.
// waitOnLimit (#4718) hooks the same decisions into an actions/github-script Octokit client.
import { appendFileSync } from 'node:fs'
import { fromGhStderr } from './rate-limit.mjs'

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

/**
 * Run `$GH_WAIT_REAL <args>`; on a rate-limit refusal wait for the refusing counter and retry with
 * the same stdin, within GH_WAIT_MAX_MIN minutes. A refused try's output never reaches the caller.
 * exec(cmd, args, stdinBytes|null) → Promise<{ code, stdout, stderr }> (Buffers or strings).
 * Returns the exit code to use.
 */
export async function runGhWait({ args, stdinBytes = null, env = {}, exec, sleep, now, writeOut, writeErr, appendSummary = () => {} }) {
  if (!env.GH_WAIT_REAL) {
    writeErr('gh-wait: GH_WAIT_REAL not set\n')
    return 2
  }
  const budgetEnd = now() + budgetMinutes(env.GH_WAIT_MAX_MIN) * 60000
  const note = makeNote(writeErr, appendSummary)
  let attempt = 0
  for (;;) {
    const r = await exec(env.GH_WAIT_REAL, args, stdinBytes)
    const step = await nextStep({ r, env, exec, now, budgetEnd, attempt })
    if (step.kind !== 'wait') return finishTry(step, r, { writeOut, writeErr, note })
    note(step.line)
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

// A REST error refused for a rate limit as { counter, reason }; null for any other error.
function restRefusal(e) {
  if (e?.status !== 403 && e?.status !== 429) return null
  const counter = counterFromHeaders(e.status, e.response?.headers)
  let reason = `${e.message} (HTTP ${e.status})`
  if (counter.remaining === 0) reason += ' API rate limit exceeded'
  if (counter.retryAfter != null && counter.remaining !== 0) reason += ' secondary rate limit'
  return { counter, reason }
}

// A GraphQL 200 answer refused for a rate limit as { counter, reason }; null otherwise.
function graphqlRefusal(options, res) {
  const ge = graphqlLimitError(options, res)
  return ge ? { counter: counterFromHeaders(res.status, res.headers), reason: `${ge.message || ''} RATE_LIMITED` } : null
}

// One try: { refusal|null, settle } — settle() returns the answer or throws the error, unchanged.
async function tryOnce(request, options) {
  try {
    const res = await request(options)
    return { refusal: graphqlRefusal(options, res), settle: () => res }
  } catch (e) {
    return { refusal: restRefusal(e), settle: () => { throw e } }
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
  } = deps
  if (github[MARK]) return true
  github[MARK] = true
  const minutes = budgetMinutes(env.GH_WAIT_MAX_MIN)
  writeErr(`gh-wait: this step waits for GitHub's limit (budget ${minutes} min)\n`)
  const note = makeNote(writeErr, appendSummary)
  github.hook.wrap('request', (request, options) => retryOnLimit(request, options, { sleep, now, note, minutes }))
  return true
}

// The wait loop behind waitOnLimit: same options every try, decided by decideWait.
async function retryOnLimit(request, options, { sleep, now, note, minutes }) {
  const budgetEnd = now() + minutes * 60000
  let attempt = 0
  for (;;) {
    const { refusal, settle } = await tryOnce(request, options)
    if (!refusal) return settle()
    const t = now()
    const d = decideWait({ stderr: refusal.reason, counter: refusal.counter, now: t, budgetEnd, attempt })
    if (d.kind === 'give-up') note(`::error::${giveUpLine(d.resetIso)}`)
    if (d.kind !== 'wait') return settle()
    const secondary = isSecondaryLimit(refusal.reason)
    note(`::warning::${secondary ? secondaryLine(d.untilMs - t) : limitLine(refusal.counter, d.untilMs)}`)
    await sleep(Math.max(0, d.untilMs - t))
    if (secondary) attempt++
  }
}

// Ask both counters with headers (a refused probe costs nothing) and pick the refusing one.
async function findCounter(exec, real, repo) {
  const probe = async (probeArgs) => {
    try { return parseLimitHeaders(String((await exec(real, probeArgs, null)).stdout || '')) } catch { return null }
  }
  const rest = await probe(['api', '-i', repo ? `repos/${repo}` : 'rate_limit'])
  const graphql = await probe(['api', '-i', 'graphql', '-f', 'query={rateLimit{remaining}}'])
  return pickCounter(rest, graphql)
}

// What to do after one try: pass | give-up | wait({ ms, line, secondary }).
async function nextStep({ r, env, exec, now, budgetEnd, attempt }) {
  const stderr = String(r.stderr || '')
  if (r.code === 0 || !isLimitRefusal(stderr)) return { kind: 'pass' }
  const counter = await findCounter(exec, env.GH_WAIT_REAL, env.GITHUB_REPOSITORY)
  const t = now()
  const d = decideWait({ stderr, counter, now: t, budgetEnd, attempt })
  if (d.kind !== 'wait') return d
  const secondary = isSecondaryLimit(stderr)
  const line = `::warning::${secondary ? secondaryLine(d.untilMs - t) : limitLine(counter, d.untilMs)}`
  return { kind: 'wait', ms: Math.max(0, d.untilMs - t), line, secondary }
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
