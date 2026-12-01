import { capBytes, redactLogText, utf8Bytes } from '../../tools/console-serialize'

/**
 * Validation + redaction for `POST /api/_feedback/logs` (#4620), kept pure so it is
 * tested without a server. The route wrapper only reads the request and maps the result.
 */
export const MAX_LOG_BODY_BYTES = 64 * 1024
export const MAX_LOG_ENTRIES = 50
const LEVELS = new Set(['log', 'info', 'warn', 'error'])

export interface BrowserLogLine {
  src: 'browser-console'
  level: string
  msg: string
  path: string
  t: number
  session: string
  repeat?: number
  ua: string
}

export interface BrowserLogRequest {
  origin: string | undefined
  /** The app's own host (`host` header), e.g. `velo-pr12.workers.dev`. */
  host: string | undefined
  rawBody: string | undefined
  /** The request's `content-length`, so an oversized body is refused without reading it. */
  declaredBytes?: number
  ua: string | undefined
}

export type BrowserLogResult =
  | { status: 204, lines: BrowserLogLine[] }
  | { status: 400 | 403 | 413, error: string }

/** Same-origin only: the `Origin` header must name this app's own host. Missing → refused. */
export function isOwnOrigin(origin: string | undefined, host: string | undefined): boolean {
  if (!origin || !host) return false
  try {
    return new URL(origin).host.toLowerCase() === host.toLowerCase()
  }
  catch {
    return false
  }
}

const clean = (s: string) => capBytes(redactLogText(s))

type Entry = Record<string, any>

/** Entry rules, in order: the first failing rule's message is the 400 answer. */
const ENTRY_RULES: Array<[(e: Entry) => boolean, string]> = [
  [e => LEVELS.has(e.level), 'Unknown level'],
  [e => typeof e.msg === 'string' && typeof e.path === 'string', 'msg and path must be strings'],
  [e => Number.isFinite(e.t), 't must be a number'],
  [e => e.repeat === undefined || (Number.isInteger(e.repeat) && e.repeat >= 1), 'Invalid repeat']
]

/** The reason an entry is refused, or null when it is valid. */
export function entryError(e: unknown): string | null {
  if (!e || typeof e !== 'object') return 'Invalid entry'
  const failed = ENTRY_RULES.find(([ok]) => !ok(e as Entry))
  return failed ? failed[1] : null
}

function toLine(e: Entry, session: string, ua: string): BrowserLogLine {
  const line: BrowserLogLine = {
    src: 'browser-console',
    level: e.level,
    msg: clean(e.msg),
    path: clean(e.path.split(/[?#]/)[0]),
    t: e.t,
    session,
    ua
  }
  if (e.repeat > 1) line.repeat = e.repeat
  return line
}

/** The parsed `{ session, entries }` envelope, or the reason it is refused. */
function readEnvelope(raw: string): { body: Entry } | { error: string } {
  let body: Entry
  try {
    body = JSON.parse(raw)
  }
  catch {
    return { error: 'Invalid JSON' }
  }
  if (typeof body?.session !== 'string' || !Array.isArray(body.entries)) return { error: 'Expected { session, entries[] }' }
  if (body.entries.length > MAX_LOG_ENTRIES) return { error: 'Too many entries' }
  return { body }
}

export function parseBrowserLogs(req: BrowserLogRequest): BrowserLogResult {
  if (!isOwnOrigin(req.origin, req.host)) return { status: 403, error: 'Foreign origin' }
  const raw = req.rawBody ?? ''
  if (Math.max(req.declaredBytes ?? 0, utf8Bytes(raw)) > MAX_LOG_BODY_BYTES) return { status: 413, error: 'Body too large' }
  const env = readEnvelope(raw)
  if ('error' in env) return { status: 400, error: env.error }
  const bad = env.body.entries.map(entryError).find(Boolean)
  if (bad) return { status: 400, error: bad }
  const session = clean(env.body.session).slice(0, 64)
  const ua = clean(String(req.ua ?? '')).slice(0, 256)
  return { status: 204, lines: env.body.entries.map((e: Entry) => toLine(e, session, ua)) }
}
