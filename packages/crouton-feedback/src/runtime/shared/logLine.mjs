// The log line (#5334): one human line plus a hidden marker that points a ticket at one browser visit's console
// entries in Cloudflare (app · deploy key · visit session · time window). Créer un ticket (#5159 step 4) writes it
// with formatLogLine; scripts/check-log.mjs reads it back with parseLogLine. Plain JS + JSDoc, no imports, so bare
// node can load it from source; shipped as dist/runtime/shared/logLine.mjs. Tested in test/logLine.test.ts.

/** @typedef {{ app: string, key: string, session: string, from: number, to: number }} LogLine */

const APP_RE = /^[a-z0-9-]+$/
const KEY_RE = /^(staging|pr\d+)$/
const SESSION_RE = /^[a-z0-9]{1,16}$/
const MARKER_RE = /<!--\s*crouton-log\s+(\{[\s\S]*?\})\s*-->/g

/** @param {RegExp} re @param {unknown} s */
const matches = (re, s) => typeof s === 'string' && re.test(s)

/** @param {Record<string, unknown>} v */
const validWindow = v => Number.isInteger(v.from) && Number.isInteger(v.to) && /** @type {number} */ (v.from) < /** @type {number} */ (v.to)

/** Each rule with the error it gives, checked in this order. @type {Array<[string, (v: Record<string, unknown>) => boolean]>} */
const RULES = [
  ['Invalid app', v => matches(APP_RE, v.app)],
  ['Invalid key', v => matches(KEY_RE, v.key)],
  ['Invalid session', v => matches(SESSION_RE, v.session)],
  ['Invalid window', validWindow]
]

/**
 * The first rule the value breaks, or null when it is a valid log line.
 * @param {Record<string, unknown>} v
 * @returns {string | null}
 */
function invalid(v) {
  const broken = RULES.find(([, ok]) => !ok(v))
  return broken ? broken[0] : null
}

/**
 * A JSON object from text, or null (bad JSON, or not a plain object).
 * @param {string} text
 * @returns {Record<string, unknown> | null}
 */
function readObject(text) {
  try {
    return asObject(JSON.parse(text))
  } catch {
    return null
  }
}

/** @param {unknown} v @returns {Record<string, unknown> | null} */
const asObject = v => (v && typeof v === 'object' && !Array.isArray(v) ? /** @type {Record<string, unknown>} */ (v) : null)

/** @param {number} ms */
const hhmm = ms => new Date(ms).toISOString().slice(11, 16)

/**
 * The log line: a human line, then the hidden `<!-- crouton-log {…} -->` marker. Throws on invalid input (the
 * caller builds it from known values).
 * @param {LogLine} line
 * @returns {string}
 */
export function formatLogLine({ app, key, session, from, to }) {
  const error = invalid({ app, key, session, from, to })
  if (error) throw new Error(error)
  const human = `Console log: \`${app}\` · \`${key}\` · visit \`${session}\` · ${hhmm(from)}–${hhmm(to)} UTC`
  return `${human}\n<!-- crouton-log ${JSON.stringify({ app, key, session, from, to })} -->`
}

/**
 * The newest (last) log-line marker in a text. Only the marker is read: the human line carries no date.
 * @param {string | null | undefined} body
 * @returns {{ data: LogLine, error: null } | { data: null, error: string }}
 */
export function parseLogLine(body) {
  // String(null) is 'null', which holds no marker
  const last = [...String(body).matchAll(MARKER_RE)].at(-1)
  if (!last) return { data: null, error: 'No log line' }
  const v = readObject(last[1])
  if (!v) return { data: null, error: 'Bad log line' }
  const error = invalid(v)
  if (error) return { data: null, error }
  const { app, key, session, from, to } = /** @type {LogLine} */ (/** @type {unknown} */ (v))
  return { data: { app, key, session, from, to }, error: null }
}
