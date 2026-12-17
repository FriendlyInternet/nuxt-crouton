import type { H3Event } from 'h3'
import type { Annotation } from '../../overlay/capture'

/** Server-side feedback config (populated from module options + env in #965). */
export interface FeedbackServerConfig {
  /** Which built-in sink receives a sent annotation. */
  sink?: string
  /** Generic webhook destination (the `webhook` sink). */
  webhookUrl?: string
  /**
   * The app's name (#5350) — build-time only (`CROUTON_FEEDBACK_APP_NAME`). On a staging
   * review build it is the new issue's `app:` label and the log line's app.
   */
  appName?: string
  /** Build-time commit for the note's `Build:` line (#5359) — `CROUTON_FEEDBACK_BUILD_SHA` or git HEAD. */
  buildSha?: string
  /** `owner/repo` — links the note's `Build:` line to the commit (#5359). */
  githubRepository?: string
  // Slack/Discord/GitHub routing fields are added by #964/#965.
  /** Staging review build (#5295): both feedback routes require a verified reviewer. Build-time only. */
  stagingReview?: boolean
  /** Per-PR preview build (#5415), from `CROUTON_FEEDBACK_REVIEW_PR`. Build-time only. */
  previewBuild?: boolean
  /** Comma list of emails allowed to post when the reviewer guard runs (#3162, #5295). */
  reviewerEmails?: string
  [key: string]: unknown
}

/** What a sink reports back to the dispatcher. */
export interface SinkResult {
  ok: boolean
  /** Safe, user-facing message on failure — never echo a token/secret. */
  error?: string
  /** Optional extra data surfaced to the client (e.g. a comment URL). */
  data?: Record<string, unknown>
}

/** Context handed to a sink: the resolved config + the request event. */
export interface SinkContext {
  config: FeedbackServerConfig
  event: H3Event
}

/**
 * A feedback destination. Given the structured annotation and its pre-rendered
 * Markdown, deliver it somewhere and report success/failure. The dispatcher
 * (`/api/_feedback`) resolves one by name and calls it.
 *
 * (The conceptual contract is `(annotation, markdown) => result`; `ctx` carries
 * the config + event a real sink needs — e.g. per-request env on Workers.)
 */
export type FeedbackSink = (
  annotation: Annotation,
  markdown: string,
  ctx: SinkContext
) => Promise<SinkResult>
