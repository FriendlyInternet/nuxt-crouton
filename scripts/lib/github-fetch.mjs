// github-fetch (#4695): `fetch` for GitHub API calls that waits out GitHub's rate limit instead of
// failing, decided exactly like the `gh` stand-in (scripts/lib/gh-wait.mjs `decideWait`). The refused
// response carries the refusing counter's own x-ratelimit-* headers, so no probe call is needed.
// Every other response is returned unchanged after one call; a refusal past the wait budget
// (GH_WAIT_MAX_MIN, 20 min when unset) is returned unchanged so the caller's own handling runs.
// Each wait is reported to the status app (reportWait, #4920) before the sleep.
// Node core only.
import { appendFileSync } from 'node:fs'
import {
  decideWait, isSecondaryLimit, limitLine, secondaryLine, giveUpLine, budgetMinutes, makeNote, recordCall, reportWait,
  recordRefusal, refusalInfo, cmdFromRequest, probeView,
} from './gh-wait.mjs'

// The token a request sends: its authorization header (any case, plain object or Headers),
// without the `Bearer ` / `token ` prefix. Undefined when there is none (#4776).
export function tokenFromInit(init) {
  try {
    const h = init?.headers
    if (!h) return undefined
    let v
    if (typeof h.get === 'function') v = h.get('authorization')
    else {
      const entries = Array.isArray(h) ? h : Object.entries(h)
      v = entries.find(([k]) => String(k).toLowerCase() === 'authorization')?.[1]
    }
    if (v == null) return undefined
    return String(v).replace(/^\s*(bearer|token)\s+/i, '').trim() || undefined
  } catch { return undefined }
}

const numHeader = (res, name) => {
  const v = res.headers.get(name)
  if (v == null || String(v).trim() === '') return null
  const n = Number(String(v).trim())
  return Number.isFinite(n) ? n : null
}

/** The counter in the shape parseLimitHeaders returns, read from a response's headers. */
export function countersFrom(res) {
  const resource = res.headers.get('x-ratelimit-resource')
  return {
    status: res.status,
    limit: numHeader(res, 'x-ratelimit-limit'),
    remaining: numHeader(res, 'x-ratelimit-remaining'),
    used: numHeader(res, 'x-ratelimit-used'),
    reset: numHeader(res, 'x-ratelimit-reset'),
    resource: resource ? String(resource).trim() : null,
    retryAfter: numHeader(res, 'retry-after'),
  }
}

/** GitHub's own text for a response: body message + (HTTP n), without our marker words (#4966). */
export async function rawReasonFrom(res) {
  let message = ''
  try {
    const text = await res.clone().text()
    try { message = String(JSON.parse(text)?.message || '') } catch { message = text.slice(0, 500) }
  } catch { message = '' }
  return `${message} (HTTP ${res.status})`
}

/** A gh-style error text for decideWait: body message + (HTTP n) + marker words from the headers. */
export async function reasonFrom(res, counter = countersFrom(res)) {
  let reason = await rawReasonFrom(res)
  if (counter.remaining === 0) reason += ' API rate limit exceeded'
  if (counter.retryAfter != null && counter.remaining !== 0) reason += ' secondary rate limit'
  return reason.trim()
}

// The path of a request URL (origin dropped); the raw string when it does not parse.
function pathOf(url) {
  try { return new URL(String(url)).pathname } catch { return String(url ?? '') }
}

export async function waitingFetch(url, init, deps = {}) {
  const {
    fetchImpl = fetch,
    sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
    now = Date.now,
    env = process.env,
    writeErr = (s) => process.stderr.write(s),
    appendSummary = (s) => { if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, s) },
    report = reportWait,
  } = deps
  const budgetEnd = now() + budgetMinutes(env.GH_WAIT_MAX_MIN) * 60000
  const note = makeNote(writeErr, appendSummary)
  let attempt = 0
  const token = tokenFromInit(init)
  // #4776: one count per try; `refused` when decideWait treated it as a limit refusal.
  const record = (res, refused) => {
    let counter = null
    try { counter = res.headers.get('x-ratelimit-resource') } catch { counter = null }
    recordCall(env, { counter, token, refused })
  }
  for (;;) {
    const res = await fetchImpl(url, init)
    if (res.status !== 403 && res.status !== 429) { record(res, false); return res }
    const counter = countersFrom(res)
    const raw = await rawReasonFrom(res)
    const reason = await reasonFrom(res, counter)
    const t = now()
    const d = decideWait({ stderr: reason, counter, now: t, budgetEnd, attempt })
    record(res, d.kind !== 'pass')
    if (d.kind === 'pass') return res
    recordRefusal(env, refusalInfo({
      cmd: cmdFromRequest(init?.method, pathOf(url)), raw, reason, res: counter.resource ?? null,
      probes: { [counter.resource ?? 'unknown']: probeView(counter) }, d, t,
    }))
    if (d.kind === 'give-up') {
      note(`::error::${giveUpLine(d.resetIso)}`)
      return res
    }
    const secondary = isSecondaryLimit(reason)
    note(`::warning::${secondary ? secondaryLine(d.untilMs - t) : limitLine(counter, d.untilMs)}`)
    await report(env, { counter, untilMs: d.untilMs, secondary }, { note })
    await sleep(Math.max(0, d.untilMs - t))
    if (secondary) attempt++
  }
}
