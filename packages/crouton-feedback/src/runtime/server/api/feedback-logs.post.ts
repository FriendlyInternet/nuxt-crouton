import { defineEventHandler, getRequestHeader, readRawBody, setResponseStatus } from 'h3'
import { MAX_LOG_BODY_BYTES, parseBrowserLogs } from '../utils/browserLogs'

/**
 * Browser console receiver — `POST /api/_feedback/logs` (#4620).
 *
 * The review build's console sender posts batches here; each entry is validated,
 * redacted AGAIN (the browser is not trusted to have done it), and written as ONE
 * `console.log` object so Workers Logs can filter on `src` / `level`. Registered
 * only after the module's enable gate, so a build without the flag has no route.
 * No session required — a crash on the sign-in page must still arrive. Same-origin only.
 * Answers 204 only after every entry was written.
 */

/** The raw body — not read at all when the declared length is already over the limit. */
async function readLimitedBody(event: Parameters<typeof readRawBody>[0], declared: number): Promise<string> {
  if (declared > MAX_LOG_BODY_BYTES) return ''
  return (await readRawBody(event, 'utf8').catch(() => '')) || ''
}

export default defineEventHandler(async (event) => {
  const declaredBytes = Number(getRequestHeader(event, 'content-length')) || 0
  const result = parseBrowserLogs({
    origin: getRequestHeader(event, 'origin'),
    host: getRequestHeader(event, 'host'),
    declaredBytes,
    rawBody: await readLimitedBody(event, declaredBytes),
    ua: getRequestHeader(event, 'user-agent')
  })
  setResponseStatus(event, result.status)
  if (result.status !== 204) return { data: null, error: result.error }
  for (const line of result.lines) console.log(line)
  return null
})
