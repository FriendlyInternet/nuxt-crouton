import { defineEventHandler, readBody, setResponseStatus } from 'h3'
import { useRuntimeConfig } from 'nitropack/runtime'
import { formatAnnotationMarkdown, safeUrl, type Annotation } from '../../overlay/capture'
import { resolveSink, registeredSinks } from '../sinks'
import type { FeedbackServerConfig, SinkContext } from '../sinks/types'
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

type FeedbackResult = { data: Record<string, unknown> | null, error: string | null }
type HandlerEvent = SinkContext['event']

/** Reviewer guard (utils/reviewerGuard.ts): PR preview (#3162) or staging review build (#5295). */
async function refuseReviewer(event: HandlerEvent, config: FeedbackServerConfig): Promise<FeedbackResult | null> {
  if (!config.githubPr && !config.stagingReview) return null
  const refusal = await reviewerGuard(event, config)
  if (!refusal) return null
  console.warn(`[crouton-feedback] refused feedback post: ${refusal}`)
  setResponseStatus(event, 401)
  return { data: null, error: 'Not authorised' }
}

/**
 * Read the body and keep only what a note needs. Only the note and the page are required;
 * a tap on empty space has no element, so a missing selector becomes `body` (#5409).
 * The error stays in plain words.
 */
async function readAnnotation(event: HandlerEvent): Promise<{ annotation?: Annotation, error?: string }> {
  const body = await readJson(event)
  if (!body) return { error: 'Invalid request body' }
  if (!hasNoteAndPage(body)) return { error: 'the note or the page is missing' }
  return { annotation: withSafeUrl({ ...body, cssSelector: selectorOrBody(body.cssSelector) }) }
}

/** The parsed body (`{}` when empty), or `undefined` when it cannot be read. */
async function readJson(event: HandlerEvent): Promise<FeedbackBody | undefined> {
  try {
    return (await readBody<FeedbackBody>(event)) || {}
  }
  catch {
    return undefined
  }
}

function hasNoteAndPage(body: FeedbackBody): boolean {
  return Boolean(body.commentText && body.route)
}

/** A missing or blank selector (a tap on empty space) becomes `body`. */
function selectorOrBody(selector: unknown): string {
  return typeof selector === 'string' && selector.trim() ? selector : 'body'
}

/** Hand the note to the sink; a thrown sink never surfaces internals. */
async function dispatch(
  sink: NonNullable<ReturnType<typeof resolveSink>>,
  annotation: Annotation,
  config: FeedbackServerConfig,
  event: HandlerEvent
): Promise<FeedbackResult> {
  const markdown = formatAnnotationMarkdown(annotation, { sha: config.buildSha, repo: config.githubRepository })
  try {
    const result = await sink(annotation, markdown, { config, event })
    return result.ok
      ? { data: { ok: true, ...(result.data ?? {}) }, error: null }
      : { data: null, error: result.error || 'Feedback was not sent' }
  }
  catch {
    return { data: null, error: 'Feedback dispatch failed' }
  }
}

export default defineEventHandler(async (event) => {
  // Cast at the boundary: the monorepo resolves two h3 versions, so the H3Event
  // from defineEventHandler isn't nominally identical to useRuntimeConfig's.
  const config = (useRuntimeConfig(event as Parameters<typeof useRuntimeConfig>[0])
    .croutonFeedback || {}) as FeedbackServerConfig

  const refused = await refuseReviewer(event, config)
  if (refused) return refused

  const { annotation, error } = await readAnnotation(event)
  if (!annotation) return { data: null, error }

  const sinkName = config.sink || 'webhook'
  const sink = resolveSink(sinkName)
  if (!sink) {
    return {
      data: null,
      error: `Unknown feedback sink '${sinkName}'. Available: ${registeredSinks().join(', ')}.`
    }
  }

  return dispatch(sink, annotation, config, event)
})
