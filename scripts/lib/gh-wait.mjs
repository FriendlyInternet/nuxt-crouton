// gh-wait (#4639): the decisions behind the `gh` stand-in (scripts/gh-wait/gh) that waits out
// GitHub's rate limit instead of failing the job. Pure helpers + one runner whose side effects
// (exec, sleep, clock, output) are injected, like ghFactory in scripts/handoff-exec.mjs.
// Node core only — the setup action copies this file and rate-limit.mjs to $RUNNER_TEMP/gh-wait/lib.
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
