// Pure helpers that read a PR preview's (or, by session, a staging visit's) browser-console entries live from
// Cloudflare's Workers Observability query endpoint (#4682). One home for three callers (#4855): the status Worker
// (GET /api/status/logs and the `read_console_logs` Claude tool, which bundle this file — proven by a
// cloudflare_module build in #4855's plan run), scripts/preview-console.mjs, which the fix bot runs before a
// diagnosis, and scripts/check-log.mjs (#5334), which comments one visit's errors on a ticket. Plain JS + JSDoc so bare node can load
// it; no Nitro globals, no dependencies. Unit-tested in pocs/status/tests/cf-logs-core.test.ts.
// Step 1 (crouton-feedback) writes each browser entry as console.log({ src: 'browser-console', level, msg, path, t,
// session, repeat?, ua }), so Cloudflare files every entry under its own level `log`; the browser's level lives only
// in the logged object's `level` key, which is what the level filter uses.

/** @typedef {'log'|'info'|'warn'|'error'} LogLevel */
/** @typedef {{ t: number, level: string, msg: string, path: string, session: string, repeat: number }} LogEntry */
/** @typedef {{ app: string, key: string, level?: LogLevel, minutes: number }} LogsParams */

export const LOGS_LIMIT = 200
export const MAX_MINUTES = 10080 // 7 days, what Cloudflare keeps
/** @type {readonly LogLevel[]} */
const LEVELS = ['log', 'info', 'warn', 'error']

/**
 * `<app>-pr<N>` for a PR key, `<app>-staging` for `staging`; anything else (including `main`) → null.
 * parseLogsParams stays PR-only (#5334).
 * @param {string} app
 * @param {string} key
 * @returns {string | null}
 */
export function workerNameFor(app, key) {
  return /^pr\d+$/.test(key) || key === 'staging' ? `${app}-${key}` : null
}

/**
 * @param {Record<string, unknown>} query
 * @returns {{ data: LogsParams, error: null } | { data: null, error: string }}
 */
export function parseLogsParams(query) {
  const app = query.app
  if (typeof app !== 'string' || !/^[a-z0-9-]+$/.test(app)) return { data: null, error: 'Invalid app' }
  const key = typeof query.key === 'string' ? query.key : ''
  if (!/^pr\d+$/.test(key)) return { data: null, error: 'Only PR previews (key=pr<N>) keep browser logs' }
  /** @type {LogLevel | undefined} */
  let level
  if (query.level !== undefined && query.level !== '') {
    if (typeof query.level !== 'string' || !/** @type {readonly string[]} */ (LEVELS).includes(query.level)) return { data: null, error: 'Invalid level' }
    level = /** @type {LogLevel} */ (query.level)
  }
  const n = Number(query.minutes)
  const minutes = query.minutes === undefined || !Number.isFinite(n) ? 60 : Math.min(MAX_MINUTES, Math.max(1, Math.round(n)))
  return { data: { app, key, ...(level ? { level } : {}), minutes }, error: null }
}

/**
 * Request body for POST /accounts/<id>/workers/observability/telemetry/query. Cloudflare cannot sort raw events,
 * so newest-first happens in mapLogsResponse. `session` narrows it to one browser visit (#5334).
 * @param {{ worker: string, level?: string, session?: string, from: number, to: number, limit?: number }} opts
 */
export function buildLogsQuery({ worker, level, session, from, to, limit = LOGS_LIMIT }) {
  /** @type {Array<{ key: string, operation: string, type: string, value: string }>} */
  const filters = [
    { key: '$metadata.service', operation: 'eq', type: 'string', value: worker },
    { key: 'src', operation: 'eq', type: 'string', value: 'browser-console' }
  ]
  if (level) filters.push({ key: 'level', operation: 'eq', type: 'string', value: level })
  if (session) filters.push({ key: 'session', operation: 'eq', type: 'string', value: session })
  return {
    queryId: 'status-browser-logs',
    view: 'events',
    dry: true,
    limit,
    timeframe: { from, to },
    parameters: { filterCombination: 'and', filters }
  }
}

/** @param {unknown} v @returns {v is Record<string, any>} */
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v)

/** @param {unknown} src @returns {Record<string, any> | null} */
function sourceOf(src) {
  if (isObj(src)) return src
  if (typeof src !== 'string') return null
  try {
    const parsed = JSON.parse(src)
    return isObj(parsed) ? parsed : null
  } catch {
    return null
  }
}

const UNEXPECTED = 'Unexpected answer from Cloudflare'

/**
 * Cloudflare's answer → entries newest first. Never throws; an unknown shape gives [] plus an error text.
 * @param {unknown} json
 * @returns {{ entries: LogEntry[], error: string | null }}
 */
export function mapLogsResponse(json) {
  if (!isObj(json)) return { entries: [], error: UNEXPECTED }
  const failure = answerError(json)
  if (failure !== null) return { entries: [], error: failure }
  const events = json.result?.events?.events
  if (!Array.isArray(events)) return { entries: [], error: UNEXPECTED }
  const entries = /** @type {LogEntry[]} */ (events.map(toEntry).filter(e => e !== null))
  entries.sort((a, b) => b.t - a.t)
  return { entries, error: null }
}

/** @param {unknown} e @returns {string} */
const messageOf = e => (isObj(e) && typeof e.message === 'string' ? e.message : String(e))

/**
 * Cloudflare's own failure text (success:false or a non-empty errors[]), else null.
 * @param {Record<string, any>} json
 * @returns {string | null}
 */
function answerError(json) {
  /** @type {unknown[]} */
  const errors = Array.isArray(json.errors) ? json.errors : []
  if (json.success !== false && !errors.length) return null
  return errors.map(messageOf).join('; ') || 'Cloudflare answered with an error'
}

/** @param {unknown} v @returns {string} */
const str = v => String(v ?? '')
/** @param {unknown} v @param {number} fallback @returns {number} */
const finiteOr = (v, fallback) => (Number.isFinite(v) ? Number(v) : fallback)

/**
 * One Cloudflare event → a browser entry, or null when it is not one.
 * @param {unknown} ev
 * @returns {LogEntry | null}
 */
function toEntry(ev) {
  if (!isObj(ev)) return null
  const s = sourceOf(ev.source)
  if (!s || s.src !== 'browser-console') return null
  return {
    t: finiteOr(s.t, Number(ev.timestamp) || 0),
    level: str(s.level),
    msg: str(s.msg),
    path: str(s.path),
    session: str(s.session),
    repeat: finiteOr(s.repeat, 1)
  }
}

/**
 * Cloudflare's own error text from an ofetch rejection (JSON body on `.data`), else the error's message.
 * @param {unknown} e
 * @returns {string}
 */
export function cfErrorText(e) {
  const errs = /** @type {any} */ (e)?.data?.errors
  if (Array.isArray(errs) && errs.length) {
    const text = errs.map(x => (isObj(x) && typeof x.message === 'string' ? x.message : '')).filter(Boolean).join('; ')
    if (text) return text
  }
  return e instanceof Error ? e.message : String(e)
}

/**
 * Replaces every occurrence of the token with `[redacted]`, so an echoed token never reaches the answer.
 * @template {string | null} T
 * @param {T} text
 * @param {string} token
 * @returns {T}
 */
export function scrub(text, token) {
  if (text === null || !token) return text
  return /** @type {T} */ (text.split(token).join('[redacted]'))
}
