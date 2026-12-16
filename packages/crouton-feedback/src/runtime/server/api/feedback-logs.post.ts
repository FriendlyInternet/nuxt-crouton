import { defineEventHandler, getRequestHeader, readRawBody, setResponseStatus } from 'h3'
import { useRuntimeConfig } from 'nitropack/runtime'
import { MAX_LOG_BODY_BYTES, parseBrowserLogs } from '../utils/browserLogs'
import { reviewerGuard } from '../utils/reviewerGuard'
import type { FeedbackServerConfig } from '../sinks/types'

/**
 * Browser console receiver — `POST /api/_feedback/logs` (#4620).
 *
 * The review build's console sender posts batches here; each entry is validated,
 * redacted AGAIN (the browser is not trusted to have done it), and written as ONE
 * `console.log` object so Workers Logs can filter on `src` / `level`. Registered
 * only after the module's enable gate, so a build without the flag has no route.
 * No session required on a PR preview (#4620) — a crash on the sign-in page must still
 * arrive. On a staging review build (`stagingReview`, #5295) only a verified reviewer may
 * post (the same `reviewerGuard` as `/api/_feedback`). Same-origin only.
 * Answers 204 only after every entry was written.
 */

/** The raw body — not read at all when the declared length is already over the limit. */
async function readLimitedBody(event: Parameters<typeof readRawBody>[0], declared: number): Promise<string> {
  if (declared > MAX_LOG_BODY_BYTES) return ''
  return (await readRawBody(event, 'utf8').catch(() => '')) || ''
}

/** Headers + (size-limited) body → the validated, redacted batch. */
async function readLogs(event: Parameters<typeof readRawBody>[0]) {
  const declaredBytes = Number(getRequestHeader(event, 'content-length')) || 0
  return parseBrowserLogs({
    origin: getRequestHeader(event, 'origin'),
    host: getRequestHeader(event, 'host'),
    declaredBytes,
    rawBody: await readLimitedBody(event, declaredBytes),
    ua: getRequestHeader(event, 'user-agent')
  })
}

/** On a staging review build (#5295), why this caller is refused; null when allowed. */
async function stagingRefusal(event: Parameters<typeof readRawBody>[0]): Promise<string | null> {
  // Cast at the boundary: the monorepo resolves two h3 versions (see feedback.post.ts).
  const config = (useRuntimeConfig(event as Parameters<typeof useRuntimeConfig>[0])
    .croutonFeedback || {}) as FeedbackServerConfig
  return config.stagingReview ? reviewerGuard(event, config) : null
}

export default defineEventHandler(async (event) => {
  // Before reading the body: a refused caller costs nothing.
  const refusal = await stagingRefusal(event)
  if (refusal) {
    console.warn(`[crouton-feedback] refused logs post: ${refusal}`)
    setResponseStatus(event, 401)
    return { data: null, error: 'Not authorised' }
  }
  const result = await readLogs(event)
  setResponseStatus(event, result.status)
  if (result.status !== 204) return { data: null, error: result.error }
  for (const line of result.lines) console.log(line)
  return null
})
