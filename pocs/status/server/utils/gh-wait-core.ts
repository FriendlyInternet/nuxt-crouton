// The GitHub limit banner's rules (#4909), pure so they unit-test. A CI job that is waiting for
// GitHub's rate limit POSTs a signed report to /api/gh-wait; the inbox page shows "Waiting for GitHub
// until HH:MM" from the stored reports whose own `until` is still ahead.
//
// Rule that must hold: a wait shows only when its report was signed with the key derived from the
// Worker's webhook secret (deriveWaitKey), and only until that wait's own `until`. An unsigned or
// wrongly signed report stores nothing; an ended wait is dropped here even if KV still holds it.
import { createHmac } from 'node:crypto'
import { verifySignature } from './webhook-core'

export const WAIT_KEY_LABEL = 'gh-wait-report'
export const WAIT_KEY_PREFIX = 'gh-wait'
const RUN_URL = 'https://github.com/FriendlyInternet/nuxt-crouton/actions/runs/'
const PAST_SLACK_MS = 60_000
const FUTURE_MAX_MS = 65 * 60_000
const CONTROL_CHARS = /[\x00-\x1f\x7f]/

export interface WaitValue {
  run_id: string
  run_attempt: string
  workflow: string
  job: string
  leg: string
  counter: string | null
  secondary: boolean
  until: string
}

export interface WaitJob { workflow: string, job: string, counter: string | null, until: string, runUrl: string }
export interface ActiveWaits { until: string | null, jobs: WaitJob[] }

export interface ParsedReport {
  data: { key: string, value: WaitValue, ttlSec: number } | null
  error: string | null
  status: 200 | 400 | 401
}

/** The signing key CI uses for wait reports: HMAC-SHA256(webhook secret, "gh-wait-report") as hex. */
export function deriveWaitKey(secret: string): string {
  return createHmac('sha256', secret).update(WAIT_KEY_LABEL).digest('hex')
}

const bad = (error: string): ParsedReport => ({ data: null, error, status: 400 })
const isLabel = (v: unknown): v is string => typeof v === 'string' && v.length <= 100 && !CONTROL_CHARS.test(v)
const isDigits = (v: unknown): v is string => typeof v === 'string' && /^\d+$/.test(v)

const isLeg = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{16}$/.test(v)
const isCounter = (v: unknown): boolean => v === null || (typeof v === 'string' && v.length <= 40)

/** The body as an object, or null when it is not JSON or not a plain object. */
function readObject(rawBody: string): Record<string, unknown> | null {
  try {
    const body: unknown = JSON.parse(rawBody)
    return body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : null
  } catch {
    return null
  }
}

/** The first field check that fails, in order, or null when every id/label field is fine. */
function fieldError(b: Record<string, unknown>): string | null {
  const checks: Array<[boolean, string]> = [
    [isDigits(b.run_id), 'run_id must be digits'],
    [isDigits(b.run_attempt), 'run_attempt must be digits'],
    [isLeg(b.leg), 'leg must be 16 hex characters'],
    [isLabel(b.workflow), 'workflow must be a short plain string'],
    [isLabel(b.job), 'job must be a short plain string'],
    [isCounter(b.counter ?? null), 'counter must be a short string or null']
  ]
  return checks.find(([ok]) => !ok)?.[1] ?? null
}

/** `until` as ms when it is an ISO time within [now − 60 s, now + 65 min], else an error. */
function untilCheck(until: unknown, nowMs: number): { ms: number, error: string | null } {
  const ms = typeof until === 'string' ? Date.parse(until) : Number.NaN
  if (Number.isNaN(ms)) return { ms, error: 'until must be an ISO time' }
  const inRange = ms >= nowMs - PAST_SLACK_MS && ms <= nowMs + FUTURE_MAX_MS
  return { ms, error: inRange ? null : 'until is out of range' }
}

/** Check the signature, then every field; on success the KV key, the value to store and its ttl. */
export function parseWaitReport(rawBody: string, header: string | undefined, secret: string, nowMs: number): ParsedReport {
  if (!secret) return { data: null, error: 'webhook secret is not set on this Worker', status: 401 }
  if (!verifySignature(rawBody, header, deriveWaitKey(secret))) return { data: null, error: 'bad signature', status: 401 }
  const b = readObject(rawBody)
  if (!b) return bad('body is not a JSON object')
  const fieldErr = fieldError(b)
  if (fieldErr) return bad(fieldErr)
  const until = untilCheck(b.until, nowMs)
  if (until.error) return bad(until.error)
  const untilMs = until.ms
  const value: WaitValue = {
    run_id: b.run_id as string,
    run_attempt: b.run_attempt as string,
    workflow: b.workflow as string,
    job: b.job as string,
    leg: b.leg as string,
    counter: (b.counter ?? null) as string | null,
    secondary: !!b.secondary,
    until: b.until as string
  }
  return {
    data: {
      key: `${WAIT_KEY_PREFIX}:${value.run_id}:${value.run_attempt}:${value.job}:${value.leg}`,
      value,
      ttlSec: Math.max(60, Math.ceil((untilMs - nowMs) / 1000) + 120)
    },
    error: null,
    status: 200
  }
}

/** The waits still ahead of `nowMs`, soonest first; `until` is the latest one. runUrl is always built from run_id. */
export function activeWaits(values: unknown[], nowMs: number): ActiveWaits {
  const jobs: Array<WaitJob & { ms: number }> = []
  for (const v of values) {
    if (!v || typeof v !== 'object') continue
    const w = v as Partial<WaitValue>
    const ms = typeof w.until === 'string' ? Date.parse(w.until) : Number.NaN
    if (Number.isNaN(ms) || ms <= nowMs || !isDigits(w.run_id)) continue
    jobs.push({
      workflow: String(w.workflow ?? ''),
      job: String(w.job ?? ''),
      counter: typeof w.counter === 'string' ? w.counter : null,
      until: w.until as string,
      runUrl: `${RUN_URL}${w.run_id}`,
      ms
    })
  }
  jobs.sort((a, b) => a.ms - b.ms)
  const last = jobs[jobs.length - 1]
  return { until: last ? last.until : null, jobs: jobs.map(({ ms: _ms, ...j }) => j) }
}
