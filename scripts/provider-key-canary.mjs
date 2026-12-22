#!/usr/bin/env node
// provider-key-canary.mjs (#1327) — a provider-agnostic "is our agent key funded?" canary.
//
// WHY THIS EXISTS: the pi.dev harness runs on a metered provider key (PI_PROVIDER_KEY).
// It drained silently once (funded 2026-07-07, dry by 2026-07-10) and EVERY delegate run
// just failed at the agent step until a human noticed. Two facts from the #1327
// ecosystem-check shaped this:
//   1. Anthropic exposes NO balance / credits-remaining endpoint — you can read spend
//      (Admin cost_report), never remaining. So "poll the balance" is impossible.
//   2. We deliberately do NOT use Console auto-reload (top-ups stay manual — cost control).
// So the only proactive signal that a key is dead is to ACTUALLY CALL IT. This canary fires
// one tiny (max_tokens:1) request per configured provider and classifies the result.
//
// MULTI-PROVIDER BY DESIGN (#669): the harness is going multi-provider (OpenAI in the mix,
// etc.). Adding a provider is ONE entry in PROVIDERS below — the canary then reports which
// specific key is dry, so you top up the right one (and the harness can fail over to a
// funded provider instead of going dark).
//
// THE SUBSCRIPTION TOO (#5503): the pipeline actually runs on the Claude SUBSCRIPTION
// (CLAUDE_CODE_OAUTH_TOKEN via the Claude CLI), not on the HTTP key. On 18 Dec its weekly
// limit stopped every run, and this canary — which only called the HTTP key — said "all
// provider keys OK" for three days. So the `claude-subscription` entry asks the pinned
// Claude CLI for one word (`claude -p … --output-format stream-json --verbose`, no tools,
// one turn, empty temp cwd, a child env with ONLY the OAuth token) and reads the answer
// plus the CLI's `rate_limit_event`: limit reached → `limit`, weekly window in
// `allowed_warning` → `near-limit` (with the percentage, from
// `unifiedWindows.<window>.utilization`), refused token → `auth`, can't tell after three
// tries two minutes apart → `error` with `alerts: true`. The limit and auth checks run
// BEFORE the "answered" check: at the limit the CLI prints the notice as an assistant
// message marked `"error":"rate_limit"`, which would otherwise read as an answer.
//
// CONTRACT: prints a JSON summary to stdout (with each result's `rateLimitInfo`, never a
// token) and writes the same JSON to the file named by `--out <path>` — the workflow no
// longer pipes through `tee`, which hid a crash behind tee's exit code (#5503). In CI it
// also appends `any_alert` / `summary` to $GITHUB_OUTPUT for the log. A crash is caught and
// written as a `claude-subscription` result `{ state: 'error', alerts: true }`, so the mail
// step (scripts/key-canary-notify.mjs) never reads a crash as "all healthy". Always exits 0.

import { appendFileSync, writeFileSync, readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { resolveModel } from './resolve-pipeline-model.mjs'

// Add a provider here to cover it. `keyEnv` is the env var the workflow maps its secret to.
export const PROVIDERS = [
  {
    id: 'anthropic',
    keyEnv: 'ANTHROPIC_KEY', // ← secrets.PI_PROVIDER_KEY in CI
    probe: (key) =>
      fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': key,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: 'claude-haiku-4-5-20251001',
          max_tokens: 1,
          messages: [{ role: 'user', content: 'ping' }],
        }),
      }),
  },
  {
    id: 'openai',
    keyEnv: 'OPENAI_KEY', // ← secrets.OPENAI_KEY (add when OpenAI joins the mix)
    probe: (key) =>
      fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          max_completion_tokens: 1,
          messages: [{ role: 'user', content: 'ping' }],
        }),
      }),
  },
  // The Claude subscription every pi run uses (#5503). Probed through the Claude CLI, not HTTP.
  { id: 'claude-subscription', keyEnv: 'CLAUDE_CODE_OAUTH_TOKEN', kind: 'subscription' },
]

// Pull a human-readable message out of a provider error body (best-effort).
function firstMsg(body) {
  try {
    const j = JSON.parse(body)
    return (j.error && (j.error.message || j.error.type)) || j.message || ''
  } catch {
    return (body || '').slice(0, 160)
  }
}

// Map an HTTP status + body to a state. ORDER MATTERS: the billing check runs before the
// 429 check because OpenAI's out-of-credit error is ALSO a 429 (insufficient_quota) — we
// must not misread a dry key as a transient rate-limit.
export function classify(status, body) {
  if (status === 200) return { state: 'ok' }
  const b = (body || '').toLowerCase()
  if (/credit balance is too low|insufficient_quota|billing|not enough|payment|purchase credits/.test(b))
    return { state: 'dry', status, detail: firstMsg(body) }
  if (status === 401 || status === 403 || /invalid.*api.?key|unauthorized|authentication_error/.test(b))
    return { state: 'auth', status, detail: firstMsg(body) }
  if (status === 429) return { state: 'ratelimited', status, detail: firstMsg(body) } // transient — NOT an alert
  return { state: 'error', status, detail: firstMsg(body) }
}

// States that warrant waking a human: the key is dead (dry) or misconfigured (auth), the
// subscription's plan limit is reached or close, or its token isn't set at all (#5503).
// The subscription's "can't tell" is state `error` plus `alerts: true` on the result, so an
// HTTP key's transient `error` still never alerts.
export const ALERT_STATES = new Set(['auth', 'dry', 'limit', 'near-limit', 'missing-token'])

/** True when this result should wake a human. */
export function isAlerting(r) {
  return ALERT_STATES.has(r.state) || r.alerts === true
}

// ── The subscription probe (#5503) ───────────────────────────────────────────────────

const LIMIT_RE = /You've hit your|hit your (weekly|session|5-hour|daily)? ?limit|usage limit/i
const AUTH_RE = /invalid api key|authentication|401|oauth token (has )?expired|not logged in|please run \/login/i
const CANT_TELL = "the check can't tell whether the subscription works"

/** Read the CLI's stream-json stdout. Lines that aren't JSON are skipped. */
function parseJsonLine(line) {
  const s = line.trim()
  if (!s.startsWith('{')) return null
  try {
    const j = JSON.parse(s)
    return j && typeof j === 'object' ? j : null
  } catch {
    return null
  }
}

function textsOf(message) {
  const c = message?.content
  if (typeof c === 'string') return [c]
  if (!Array.isArray(c)) return []
  return c.filter((x) => x?.type === 'text' && typeof x.text === 'string').map((x) => x.text)
}

// One handler per stream-json line type we read; every other type is ignored.
const ABSORB = {
  assistant: (acc, j) => {
    acc.texts.push(...textsOf(j.message))
    if (j.error) acc.apiError = String(j.error)
  },
  result: (acc, j) => {
    acc.result = j
  },
  rate_limit_event: (acc, j) => {
    if (j.rate_limit_info) acc.info = j.rate_limit_info
  },
}

function parseStream(stdout) {
  const acc = { texts: [], apiError: null, result: null, info: null, sawJson: false }
  for (const line of String(stdout || '').split('\n')) {
    const j = parseJsonLine(line)
    if (!j) continue
    acc.sawJson = true
    if (Object.hasOwn(ABSORB, j.type)) ABSORB[j.type](acc, j)
  }
  return { ...acc, texts: acc.texts.join('\n') }
}

/** The used share of the window (0..1) from either place the CLI may put it, or undefined. */
function utilizationOf(info) {
  const isNum = (v) => typeof v === 'number'
  if (isNum(info?.utilization)) return info.utilization
  const w = info?.unifiedWindows || {}
  if (isNum(w[info?.rateLimitType]?.utilization)) return w[info.rateLimitType].utilization
  const weekly = Object.entries(w).find(([k, v]) => k.startsWith('seven_day') && isNum(v?.utilization))
  return weekly?.[1].utilization
}

/** The object without its undefined fields. */
function compact(o) {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined))
}

const percentOf = (info) => {
  const u = utilizationOf(info)
  return typeof u === 'number' ? Math.round(100 * u) : undefined
}
const resetsAtIso = (info) => (typeof info?.resetsAt === 'number' ? new Date(info.resetsAt * 1000).toISOString() : undefined)

// Regexes run on extracted text, never on raw JSON lines (so no JSON tail chars leak into `resets`).
function messageText(s, stdout, stderr) {
  if (!s.sawJson) return `${stdout || ''}\n${stderr || ''}`
  const res = typeof s.result?.result === 'string' ? s.result.result : ''
  return `${s.texts}\n${res}\n${stderr || ''}`
}

function isAnswered(exitCode, s) {
  return exitCode === 0 && !!s.result && s.result.is_error !== true && !s.apiError && s.texts.trim() !== ''
}

function isLimit(s, msg, answered) {
  return s.apiError === 'rate_limit' || LIMIT_RE.test(msg) || (s.info?.status === 'rejected' && !answered)
}

function isAuth(s, msg) {
  return /auth/i.test(s.apiError || '') || AUTH_RE.test(msg)
}

function limitResult(info, msg) {
  const printed = msg.match(/resets ([^\n·]+?)\s*$/m)
  return compact({
    state: 'limit',
    limit: info?.rateLimitType || limitFromText(msg),
    window: info?.rateLimitType,
    resets: printed ? printed[1] : resetsAtIso(info),
    percent: percentOf(info),
    detail: 'the plan limit is reached',
  })
}

// A five_hour warning is only logged; `rejected` with an answer runs on overage.
function answeredResult(info) {
  const window = info?.rateLimitType
  const weeklyWarning = info?.status === 'allowed_warning' && String(window).startsWith('seven_day')
  if (!weeklyWarning) return compact({ state: 'ok', window, detail: 'answered' })
  return compact({ state: 'near-limit', limit: window, window, percent: percentOf(info), resets: resetsAtIso(info), detail: 'the weekly plan limit is close' })
}

function limitFromText(msg) {
  if (/weekly/i.test(msg)) return 'seven_day'
  if (/5-hour|session/i.test(msg)) return 'five_hour'
  return 'unknown'
}

/**
 * Classify one `claude -p … --output-format stream-json --verbose` run.
 * → { state: 'ok'|'near-limit'|'limit'|'auth'|'error', limit?, resets?, percent?, window?, detail, rateLimitInfo? }
 */
export function classifySubscription(run = {}) {
  const { stdout = '', stderr = '', exitCode = null, timedOut = false, notFound = false } = run
  if (notFound) return { state: 'error', detail: 'the Claude CLI is not installed on this runner' }
  if (timedOut) return { state: 'error', detail: 'the Claude CLI did not answer in time' }
  const s = parseStream(stdout)
  const msg = messageText(s, stdout, stderr)
  const base = compact({ rateLimitInfo: s.info || undefined })
  const answered = isAnswered(exitCode, s)
  // Order matters: limit and auth before "answered" — the limit notice arrives as an assistant message.
  if (isLimit(s, msg, answered)) return { ...limitResult(s.info, msg), ...base }
  if (isAuth(s, msg)) return { state: 'auth', detail: 'the subscription token was refused', ...base }
  if (answered) return { ...answeredResult(s.info), ...base }
  return { state: 'error', detail: `no usable answer (exit ${exitCode})`, ...base }
}

/** The probe's child env: only what the CLI needs — never the API keys or GitHub tokens. */
export function subscriptionChildEnv(env = process.env) {
  const out = {}
  for (const k of ['PATH', 'HOME', 'CLAUDE_CODE_OAUTH_TOKEN', 'LANG']) if (env[k] !== undefined) out[k] = env[k]
  return out
}

/** Run `claude -p` once from an empty temp folder. → { stdout, stderr, exitCode, timedOut, notFound } */
export function runClaudeOnce({ model, timeoutMs = 90000, env = process.env } = {}) {
  const args = ['-p', 'Reply with one word: ok', '--output-format', 'stream-json', '--verbose', '--max-turns', '1', '--tools', '']
  if (model) args.push('--model', model)
  const cwd = mkdtempSync(join(tmpdir(), 'key-canary-'))
  return new Promise((resolve) => {
    let stdout = ''
    let stderr = ''
    let timedOut = false
    let done = false
    const finish = (r) => {
      if (done) return
      done = true
      clearTimeout(timer)
      try {
        rmSync(cwd, { recursive: true, force: true })
      } catch {}
      resolve({ stdout, stderr, ...r })
    }
    const child = spawn('claude', args, { cwd, env: subscriptionChildEnv(env), stdio: ['ignore', 'pipe', 'pipe'] })
    const timer = setTimeout(() => {
      timedOut = true
      child.kill('SIGKILL')
    }, timeoutMs)
    child.stdout.on('data', (d) => (stdout += d))
    child.stderr.on('data', (d) => (stderr += d))
    child.on('error', (e) => finish({ exitCode: null, timedOut: false, notFound: e.code === 'ENOENT' }))
    child.on('close', (code) => finish({ exitCode: code, timedOut, notFound: false }))
  })
}

const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms))

/** The `build` tier's model, so the probe asks the model the pipeline uses; undefined if unreadable. */
export function pipelineModel(path = '.claude/pipeline-models.json') {
  try {
    return resolveModel(JSON.parse(readFileSync(path, 'utf8')), 'build')
  } catch {
    return undefined
  }
}

/**
 * Probe the subscription, retrying ONLY on `error` (up to `attempts` tries, `gapMs` apart).
 * A final `error` carries `alerts: true` and says the check can't tell.
 */
export async function probeSubscription({ run = runClaudeOnce, sleep = sleepMs, model = pipelineModel(), attempts = 3, gapMs = 120000 } = {}) {
  let last
  for (let i = 0; i < attempts; i++) {
    if (i > 0) await sleep(gapMs)
    last = classifySubscription(await run({ model }))
    if (last.state !== 'error') return last
  }
  return { ...last, state: 'error', alerts: true, cause: last.detail, detail: CANT_TELL }
}

async function checkProvider(p, { env = process.env, probe = probeSubscription } = {}) {
  const key = env[p.keyEnv]
  if (p.kind === 'subscription') {
    if (!key) return { id: p.id, kind: p.kind, state: 'missing-token', detail: `${p.keyEnv} is not set` }
    try {
      return { id: p.id, kind: p.kind, ...(await probe()) }
    } catch (e) {
      return { id: p.id, kind: p.kind, state: 'error', alerts: true, detail: `${CANT_TELL} (${e.message})` }
    }
  }
  if (!key) return { id: p.id, state: 'unconfigured' }
  try {
    const res = await p.probe(key)
    return { id: p.id, ...classify(res.status, await res.text()) }
  } catch (e) {
    // A network/DNS error is canary-infra noise, not a key problem — surface as 'error'.
    return { id: p.id, state: 'error', detail: e.message }
  }
}

/** `probeSubscription` and `env` are injectable so tests never spawn `claude`. */
export async function runCanary(providers = PROVIDERS, { probeSubscription: probe = probeSubscription, env = process.env } = {}) {
  const results = []
  for (const p of providers) results.push(await checkProvider(p, { env, probe }))
  const alerting = results.filter(isAlerting)
  return { ok: alerting.length === 0, alerting: alerting.map((r) => r.id), results }
}

/** What a crashed canary reports: an alerting subscription error, never "all healthy". */
export function crashSummary(err) {
  return {
    ok: false,
    alerting: ['claude-subscription'],
    results: [{ id: 'claude-subscription', kind: 'subscription', state: 'error', alerts: true, detail: `canary crashed: ${err?.message ?? err}` }],
  }
}

// Run only when invoked directly (not when imported by the test).
const isMain = import.meta.url === pathToFileURL(process.argv[1] || '').href
if (isMain) {
  const argv = process.argv.slice(2)
  const outIdx = argv.indexOf('--out')
  const outFile = outIdx >= 0 ? argv[outIdx + 1] : undefined
  let summary
  try {
    summary = await runCanary()
  } catch (e) {
    summary = crashSummary(e)
  }
  const json = JSON.stringify(summary, null, 2)
  console.log(json)
  if (outFile) writeFileSync(outFile, json + '\n')
  const out = process.env.GITHUB_OUTPUT
  if (out) {
    const line = summary.ok
      ? 'all provider keys OK'
      : `⚠️ provider key(s) need attention: ${summary.results
          .filter(isAlerting)
          .map((r) => `${r.id} (${r.state})`)
          .join(', ')}`
    appendFileSync(out, `any_alert=${summary.ok ? 'false' : 'true'}\n`)
    appendFileSync(out, `summary=${line}\n`)
  }
  // Exit 0 even on a dry key or a crash: the result file says what is wrong.
  process.exit(0)
}
