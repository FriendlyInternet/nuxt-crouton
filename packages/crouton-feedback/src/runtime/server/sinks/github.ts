import type { Annotation } from '../../overlay/capture'
import type { FeedbackServerConfig, FeedbackSink, SinkResult } from './types'
import { mintInstallationToken } from '../utils/githubApp'
import { formatLogLine } from '../../shared/logLine.mjs'

const APP_RE = /^[a-z0-9-]+$/
const PR_RE = /^\d+$/

/** First non-empty line of the note, trimmed and cut to 80 chars; else the page. */
function issueTitle(annotation: Annotation): string {
  const first = String(annotation.commentText ?? '').split('\n').map(l => l.trim()).find(Boolean)
  return first ? first.slice(0, 80) : `Feedback from ${annotation.route}`
}

/** `app:<app>` (when known) plus the triage + check-log labels. */
function issueLabels(appName: string): string[] {
  return [...(appName ? [`app:${appName}`] : []), 'needs-triage', 'check-log']
}

/**
 * The visit's log line (#5334), or '' when there is no app/visit or it is invalid.
 * `key` is `staging`, or `pr<N>` for a note from a per-PR preview (#5415).
 */
function visitLogLine(appName: string, annotation: Annotation, key: string): string {
  const visit = annotation.visit
  if (!appName || !visit) return ''
  try {
    return formatLogLine({ app: appName, key, session: visit.session, from: visit.start, to: Date.now() })
  }
  catch {
    return ''
  }
}

/**
 * The **github** sink — post the annotation Markdown as a comment on a GitHub
 * PR (or issue) (the `…/issues/{number}/comments` endpoint serves both).
 *
 * Auth prefers a short-lived **App installation token** (minted just-in-time from
 * the App credentials, no stored PAT); an interim `githubToken` PAT is honoured
 * only when App credentials are absent. Config (server-side `runtimeConfig`):
 *   - githubAppId / githubAppPrivateKey / githubAppInstallationId  (the App)
 *   - githubToken                                                  (interim PAT)
 *   - repository ("owner/repo") + pr (issue/PR number)
 *
 * On a staging review build (`stagingReview`, #5350) it instead opens ONE NEW ISSUE
 * per note — labelled `app:<app>`, `needs-triage`, `check-log`, with the visit's
 * log line — and never reads `pr`, so a stale PR number on the Worker is ignored.
 *
 * On a per-PR preview build (`previewBuild`, #5415) a note sent with `target: 'issue'`
 * also opens a new issue instead of a PR comment: same labels, a `From the preview of #N`
 * line, and log key `pr<N>`. A `'pr'` or missing target still comments on the PR, and
 * a build that is not a per-PR preview never writes a `pr<N>` log line.
 *
 * Ported from the @fyit/crouton-devtools review bridge (#491/#519). Returns a safe
 * message on failure — never echoes a token or the private key.
 */
export const githubSink: FeedbackSink = async (annotation, markdown, { config }) => {
  const target = readTarget(config, annotation)
  if (!target) return { ok: false, error: NOT_CONFIGURED }

  const token = await resolveToken(target.creds)
  if (!token) return { ok: false, error: 'Failed to authenticate as the GitHub App' }

  try {
    return await deliver(target, githubHeaders(token), annotation, markdown, config)
  }
  catch (err) {
    return { ok: false, error: safeError(err) }
  }
}

/**
 * Where a note goes. A staging review build (#5350) always opens a new issue; a per-PR
 * preview build (#5415) does so only for a note sent with `target: 'issue'`, and then
 * `previewPr` names the PR. Everything else is a PR comment.
 */
function routeNote(config: FeedbackServerConfig, annotation: Annotation, pr: string): { issueMode: boolean, previewPr: string } {
  if (config.stagingReview === true) return { issueMode: true, previewPr: '' }
  const previewPr = isPreviewIssue(config, annotation, pr) ? pr : ''
  return { issueMode: previewPr !== '', previewPr }
}

/** A per-PR preview build (#5415) with a PR, and a note asking for its own issue. */
function isPreviewIssue(config: FeedbackServerConfig, annotation: Annotation, pr: string): boolean {
  return annotation.target === 'issue' && pr !== '' && config.previewBuild === true
}

type Target = NonNullable<ReturnType<typeof readTarget>>

/** Open the issue or post the PR comment the route chose. */
function deliver(
  { repository, pr, route }: Target,
  headers: Record<string, string>,
  annotation: Annotation,
  markdown: string,
  config: FeedbackServerConfig
): Promise<SinkResult> {
  return route.issueMode
    ? openIssue(repository, headers, annotation, markdown, config, route.previewPr)
    : commentOnPr(repository, pr, headers, markdown)
}

/** The PR (or issue) number from config, trimmed; '' when unset. */
function readPr(config: FeedbackServerConfig): string {
  return String(config.githubPr ?? '').trim()
}

/** A repository, plus a PR when the note is a PR comment (an issue needs none). */
function hasDestination(repository: string, route: { issueMode: boolean }, pr: string): boolean {
  return repository !== '' && (route.issueMode || pr !== '')
}

/** `owner/repo` from config, trimmed; '' when unset. */
function readRepository(config: FeedbackServerConfig): string {
  return typeof config.githubRepository === 'string' ? config.githubRepository.trim() : ''
}

/** Repository, PR, credentials and route for a note, or null when the sink is not configured. */
function readTarget(config: FeedbackServerConfig, annotation: Annotation) {
  const repository = readRepository(config)
  const pr = readPr(config)
  const creds = readCreds(config)
  const route = routeNote(config, annotation, pr)
  if (!creds || !hasDestination(repository, route, pr)) return null
  return { repository, pr, creds, route }
}

/** Post the note as a comment on the PR (or issue) `pr`. */
async function commentOnPr(repository: string, pr: string, headers: Record<string, string>, markdown: string): Promise<SinkResult> {
  const res = await $fetch<{ html_url: string }>(
    `https://api.github.com/repos/${repository}/issues/${pr}/comments`,
    { method: 'POST', headers, body: { body: markdown } }
  )
  return { ok: true, data: { commentUrl: res.html_url } }
}

/** A short-lived App installation token, else the interim PAT; '' when minting fails. */
async function resolveToken(creds: Creds): Promise<string> {
  try {
    return 'pat' in creds ? creds.pat : await mintInstallationToken(creds)
  }
  catch {
    return ''
  }
}

const NOT_CONFIGURED = 'GitHub sink not configured: set the App credentials '
  + '(NUXT_CROUTON_FEEDBACK_GITHUB_APP_ID / _PRIVATE_KEY / _INSTALLATION_ID) '
  + 'or the interim NUXT_CROUTON_FEEDBACK_GITHUB_TOKEN, plus '
  + 'NUXT_CROUTON_FEEDBACK_GITHUB_REPOSITORY and _GITHUB_PR.'

type Creds = { appId: string, privateKey: string, installationId: string } | { pat: string }

/** The App credentials when all three are set, else null. */
function readAppCreds(config: FeedbackServerConfig): Creds | null {
  const { githubAppId: appId, githubAppPrivateKey: privateKey, githubAppInstallationId: installationId }
    = config as Record<string, string | undefined>
  return appId && privateKey && installationId ? { appId, privateKey, installationId } : null
}

/** App credentials when all three are set, else the interim PAT, else null. */
function readCreds(config: FeedbackServerConfig): Creds | null {
  const pat = config.githubToken as string | undefined
  return readAppCreds(config) ?? (pat ? { pat } : null)
}

function githubHeaders(token: string): Record<string, string> {
  return {
    'Authorization': `Bearer ${token}`,
    'Accept': 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'crouton-feedback'
  }
}

/** The configured app name when it is a safe label/log-line value, else ''. */
function safeAppName(config: FeedbackServerConfig): string {
  const rawApp = String(config.appName ?? '').trim()
  return APP_RE.test(rawApp) ? rawApp : ''
}

/** Log key: `staging`, `pr<N>` for a preview note (#5415), or '' for a non-numeric PR. */
function logKey(previewPr: string): string {
  if (!previewPr) return 'staging'
  return PR_RE.test(previewPr) ? `pr${previewPr}` : ''
}

/** The note, then `From the preview of #N` (preview notes only), then the visit's log line. */
function issueBody(markdown: string, appName: string, annotation: Annotation, previewPr: string): string {
  const key = logKey(previewPr)
  const logLine = key ? visitLogLine(appName, annotation, key) : ''
  const parts = [markdown]
  if (previewPr) parts.push(`From the preview of #${previewPr}`)
  if (logLine) parts.push(logLine)
  return parts.join('\n\n')
}

/**
 * Staging review mode (#5350), or a preview note sent to an issue (#5415, `previewPr`
 * set): one new issue per note, with labels and the visit's log line.
 */
async function openIssue(
  repository: string,
  headers: Record<string, string>,
  annotation: Annotation,
  markdown: string,
  config: FeedbackServerConfig,
  previewPr: string
): Promise<SinkResult> {
  const appName = safeAppName(config)
  const res = await $fetch<{ html_url: string, number: number }>(
    `https://api.github.com/repos/${repository}/issues`,
    {
      method: 'POST',
      headers,
      body: {
        title: issueTitle(annotation),
        body: issueBody(markdown, appName, annotation, previewPr),
        labels: issueLabels(appName)
      }
    }
  )
  return { ok: true, data: { issueUrl: res.html_url, issueNumber: res.number } }
}

/** The HTTP status of a failed request, if any. */
function httpStatus(err: unknown): number | undefined {
  const e = (err ?? {}) as { response?: { status?: number }, statusCode?: number }
  return e.response?.status ?? e.statusCode
}

/** A safe failure message: the HTTP status only, never a token or body. */
function safeError(err: unknown): string {
  const status = httpStatus(err)
  return `GitHub API request failed${status ? ` (${status})` : ''}`
}
