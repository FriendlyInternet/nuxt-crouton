import { defineEventHandler, readBody, setResponseStatus } from 'h3'
import { useRuntimeConfig } from 'nitropack/runtime'
import { formatAnnotationMarkdown, safeUrl, type Annotation } from '../../overlay/capture'
import { resolveSink, registeredSinks } from '../sinks'
import type { FeedbackServerConfig } from '../sinks/types'
import { reviewerGuard } from '../utils/reviewerGuard'

/**
 * Feedback dispatcher — `POST /api/_feedback`.
 *
 * Receives an `Annotation` from the Annotate tool, renders it to Markdown, then
 * hands both to the configured sink (webhook / slack / discord / github). The
 * sink decides where it lands; this handler only validates + dispatches.
 *
 * Config comes from server `runtimeConfig.croutonFeedback`, populated at runtime
 * from env so no credential ships in the bundle or reaches the client. Returns
 * `{ data, error }`; on failure `error` is a safe message that never echoes a
 * token or secret.
 */
type FeedbackBody = Partial<Annotation>

/**
 * Clean the page address once (#5359) so neither the note nor any sink sees a secret.
 * An unusable address is dropped, never passed through raw.
 */
function withSafeUrl(body: FeedbackBody): Annotation {
  const { url, ...rest } = withTarget(body)
  const clean = safeUrl(url)
  return (clean ? { ...rest, url: clean } : rest) as Annotation
}

/**
 * Keep `target` (#5415) only when it is exactly `'pr'` or `'issue'`; any other value
 * is removed, never passed through to a sink.
 */
function withTarget(body: FeedbackBody): FeedbackBody {
  const { target, ...rest } = body
  return target === 'pr' || target === 'issue' ? { ...rest, target } : rest
}

export default defineEventHandler(async (event) => {
  // Cast at the boundary: the monorepo resolves two h3 versions, so the H3Event
  // from defineEventHandler isn't nominally identical to useRuntimeConfig's.
  const config = (useRuntimeConfig(event as Parameters<typeof useRuntimeConfig>[0])
    .croutonFeedback || {}) as FeedbackServerConfig

  // Reviewer guard (utils/reviewerGuard.ts): PR preview (#3162) or staging review build (#5295).
  if (config.githubPr || config.stagingReview) {
    const refusal = await reviewerGuard(event, config)
    if (refusal) {
      console.warn(`[crouton-feedback] refused feedback post: ${refusal}`)
      setResponseStatus(event, 401)
      return { data: null, error: 'Not authorised' }
    }
  }

  let body: FeedbackBody
  try {
    body = await readBody<FeedbackBody>(event)
  }
  catch {
    return { data: null, error: 'Invalid request body' }
  }

  if (!body?.commentText || !body?.route || !body?.cssSelector) {
    return { data: null, error: 'Missing required fields (commentText, route, cssSelector)' }
  }

  const sinkName = config.sink || 'webhook'
  const sink = resolveSink(sinkName)
  if (!sink) {
    return {
      data: null,
      error: `Unknown feedback sink '${sinkName}'. Available: ${registeredSinks().join(', ')}.`
    }
  }

  const annotation = withSafeUrl(body)
  const markdown = formatAnnotationMarkdown(annotation, { sha: config.buildSha, repo: config.githubRepository })

  try {
    const result = await sink(annotation, markdown, { config, event })
    return result.ok
      ? { data: { ok: true, ...(result.data ?? {}) }, error: null }
      : { data: null, error: result.error || 'Feedback was not sent' }
  }
  catch {
    // A sink threw unexpectedly — never surface internals.
    return { data: null, error: 'Feedback dispatch failed' }
  }
})
