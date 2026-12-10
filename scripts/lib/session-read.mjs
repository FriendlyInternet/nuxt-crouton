/**
 * session-read.mjs — read /api/auth/get-session until it names a user (#4744).
 *
 * On a first preview the Worker can answer get-session once without a user while the
 * versions published by the secret puts are still spreading. One such answer used to
 * drop the review login into an empty "Review Team" (seed) or fail the smoke with no
 * status logged. Both now retry on their existing backoff and log every empty answer
 * with its HTTP status and body keys. Kept in a lib because smoke-deployed.mjs runs
 * its CLI on import. Never prints cookies or tokens — only status, keys and a message.
 */

/** One-line summary of a get-session answer: status, body keys, and a message when there is one. */
export function describeSessionAnswer({ status, json, text, threw } = {}) {
  const isObj = !!json && typeof json === 'object' && !Array.isArray(json)
  const keys = isObj ? Object.keys(json) : []
  const out = `HTTP ${status ?? 'none'}, body keys: ${keys.length ? `[${keys.join(', ')}]` : 'none'}`
  if (threw) return `${out}, threw: ${threw?.message || threw}`
  // A JSON body speaks through message/code only; a non-JSON body through its text.
  const msg = isObj
    ? (json.message || json.code || '')
    : (json == null ? String(text || '').replace(/\s+/g, ' ').trim().slice(0, 120) : '')
  return msg ? `${out}, message: ${msg}` : out
}

function userIdOf(json) {
  return json?.user?.id || json?.session?.userId || null
}

/**
 * Up to delays.length + 1 reads of get-session. `fetchSession()` → { status, json, text }.
 * Returns { userId, json, attempts } on the first answer with a user, else
 * { userId: null, json: <last>, attempts, last: <describe string> }.
 */
export async function readSessionUser({ fetchSession, delays = [], log = () => {}, sleep } = {}) {
  const wait = sleep || (ms => new Promise(r => setTimeout(r, ms)))
  const maxAttempts = delays.length + 1
  let json = null
  let last = ''
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let answer
    try {
      answer = await fetchSession()
    } catch (e) {
      answer = { status: undefined, json: null, text: '', threw: e }
    }
    json = answer?.json ?? null
    const userId = userIdOf(json)
    if (userId) return { userId, json, attempts: attempt }
    last = describeSessionAnswer(answer || {})
    const retry = attempt < maxAttempts
    const delay = delays[attempt - 1]
    log(`get-session attempt ${attempt}/${maxAttempts}: no user (${last})${retry ? ` — retrying in ${delay / 1000}s` : ''}`)
    if (retry) await wait(delay)
  }
  return { userId: null, json, attempts: maxAttempts, last }
}
