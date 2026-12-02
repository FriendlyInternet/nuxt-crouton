// Pure helpers for GET /api/status/logs (#4682): read a PR preview's browser-console entries live from
// Cloudflare's Workers Observability query endpoint. No Nitro globals — unit-tested in tests/cf-logs-core.test.ts.
// Step 1 (crouton-feedback) writes each browser entry as console.log({ src: 'browser-console', level, msg, path, t,
// session, repeat?, ua }), so Cloudflare files every entry under its own level `log`; the browser's level lives only
// in the logged object's `level` key, which is what the level filter uses.

export const LOGS_LIMIT = 200
export const MAX_MINUTES = 10080 // 7 days, what Cloudflare keeps
const LEVELS = ['log', 'info', 'warn', 'error'] as const
export type LogLevel = typeof LEVELS[number]

export interface LogEntry { t: number, level: string, msg: string, path: string, session: string, repeat: number }
export interface LogsParams { app: string, key: string, level?: LogLevel, minutes: number }

/** `<app>-pr<N>` for a PR preview key; anything else (including `main`) keeps no browser logs → null. */
export function workerNameFor(app: string, key: string): string | null {
  return /^pr\d+$/.test(key) ? `${app}-${key}` : null
}

export function parseLogsParams(query: Record<string, unknown>):
  { data: LogsParams, error: null } | { data: null, error: string } {
  const app = query.app
  if (typeof app !== 'string' || !/^[a-z0-9-]+$/.test(app)) return { data: null, error: 'Invalid app' }
  const key = typeof query.key === 'string' ? query.key : ''
  if (!workerNameFor(app, key)) return { data: null, error: 'Only PR previews (key=pr<N>) keep browser logs' }
  let level: LogLevel | undefined
  if (query.level !== undefined && query.level !== '') {
    if (typeof query.level !== 'string' || !(LEVELS as readonly string[]).includes(query.level)) return { data: null, error: 'Invalid level' }
    level = query.level as LogLevel
  }
  const n = Number(query.minutes)
  const minutes = query.minutes === undefined || !Number.isFinite(n) ? 60 : Math.min(MAX_MINUTES, Math.max(1, Math.round(n)))
  return { data: { app, key, ...(level ? { level } : {}), minutes }, error: null }
}

/** Request body for POST /accounts/<id>/workers/observability/telemetry/query. Cloudflare cannot sort raw events,
 *  so newest-first happens in mapLogsResponse. */
export function buildLogsQuery({ worker, level, from, to, limit = LOGS_LIMIT }:
  { worker: string, level?: string, from: number, to: number, limit?: number }) {
  const filters: Array<{ key: string, operation: string, type: string, value: string }> = [
    { key: '$metadata.service', operation: 'eq', type: 'string', value: worker },
    { key: 'src', operation: 'eq', type: 'string', value: 'browser-console' }
  ]
  if (level) filters.push({ key: 'level', operation: 'eq', type: 'string', value: level })
  return {
    queryId: 'status-browser-logs',
    view: 'events',
    dry: true,
    limit,
    timeframe: { from, to },
    parameters: { filterCombination: 'and', filters }
  }
}

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v)

function sourceOf(src: unknown): Record<string, any> | null {
  if (isObj(src)) return src
  if (typeof src !== 'string') return null
  try {
    const parsed = JSON.parse(src)
    return isObj(parsed) ? parsed : null
  } catch {
    return null
  }
}

/** Cloudflare's answer → entries newest first. Never throws; an unknown shape gives [] plus an error text. */
export function mapLogsResponse(json: unknown): { entries: LogEntry[], error: string | null } {
  if (!isObj(json)) return { entries: [], error: UNEXPECTED }
  const failure = answerError(json)
  if (failure !== null) return { entries: [], error: failure }
  const events = json.result?.events?.events
  if (!Array.isArray(events)) return { entries: [], error: UNEXPECTED }
  const entries = events.map(toEntry).filter((e): e is LogEntry => e !== null)
  entries.sort((a, b) => b.t - a.t)
  return { entries, error: null }
}

const UNEXPECTED = 'Unexpected answer from Cloudflare'

const messageOf = (e: unknown): string => (isObj(e) && typeof e.message === 'string' ? e.message : String(e))

/** Cloudflare's own failure text (success:false or a non-empty errors[]), else null. */
function answerError(json: Record<string, any>): string | null {
  const errors: unknown[] = Array.isArray(json.errors) ? json.errors : []
  if (json.success !== false && !errors.length) return null
  return errors.map(messageOf).join('; ') || 'Cloudflare answered with an error'
}

const str = (v: unknown): string => String(v ?? '')
const finiteOr = (v: unknown, fallback: number): number => (Number.isFinite(v) ? Number(v) : fallback)

/** One Cloudflare event → a browser entry, or null when it is not one. */
function toEntry(ev: unknown): LogEntry | null {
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

/** Cloudflare's own error text from an ofetch rejection (JSON body on `.data`), else the error's message. */
export function cfErrorText(e: unknown): string {
  const errs = (e as any)?.data?.errors
  if (Array.isArray(errs) && errs.length) {
    const text = errs.map((x: any) => (isObj(x) && typeof x.message === 'string' ? x.message : '')).filter(Boolean).join('; ')
    if (text) return text
  }
  return e instanceof Error ? e.message : String(e)
}

/** Replaces every occurrence of the token with `[redacted]`, so an echoed token never reaches the answer. */
export function scrub(text: string | null, token: string): string | null {
  if (text === null || !token) return text
  return text.split(token).join('[redacted]')
}
