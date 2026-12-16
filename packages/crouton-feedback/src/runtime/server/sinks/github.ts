import type { Annotation } from '../../overlay/capture'
import type { FeedbackServerConfig, FeedbackSink, SinkResult } from './types'
import { mintInstallationToken } from '../utils/githubApp'
import { formatLogLine } from '../../shared/logLine.mjs'

const APP_RE = /^[a-z0-9-]+$/

/** First non-empty line of the note, trimmed and cut to 80 chars; else the page. */
function issueTitle(annotation: Annotation): string {
  const first = String(annotation.commentText ?? '').split('\n').map(l => l.trim()).find(Boolean)
  return first ? first.slice(0, 80) : `Feedback from ${annotation.route}`
}

/** `app:<app>` (when known) plus the triage + check-log labels. */
function issueLabels(appName: string): string[] {
  return [...(appName ? [`app:${appName}`] : []), 'needs-triage', 'check-log']
}

/** The visit's log line (#5334), or '' when there is no app/visit or it is invalid. */
function visitLogLine(appName: string, annotation: Annotation): string {
  const visit = annotation.visit
  if (!appName || !visit) return ''
  try {
    return formatLogLine({ app: appName, key: 'staging', session: visit.session, from: visit.start, to: Date.now() })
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
 * Ported from the @fyit/crouton-devtools review bridge (#491/#519). Returns a safe
 * message on failure — never echoes a token or the private key.
 */
export const githubSink: FeedbackSink = async (annotation, markdown, { config }) => {
  const repository = typeof config.githubRepository === 'string' ? config.githubRepository.trim() : ''
  const pr = String(config.githubPr ?? '').trim()
  const creds = readCreds(config)
  // Staging review build: a new issue per note, never a PR comment (#5350).
  const issueMode = config.stagingReview === true

  if (!creds || !repository || (!issueMode && !pr)) return { ok: false, error: NOT_CONFIGURED }

  // Prefer a short-lived App installation token; fall back to the interim PAT.
  let token: string
  try {
    token = 'pat' in creds ? creds.pat : await mintInstallationToken(creds)
  }
  catch {
    return { ok: false, error: 'Failed to authenticate as the GitHub App' }
  }

  const headers = githubHeaders(token)
  try {
    if (issueMode) return await openIssue(repository, headers, annotation, markdown, config)
    const res = await $fetch<{ html_url: string }>(
      `https://api.github.com/repos/${repository}/issues/${pr}/comments`,
      { method: 'POST', headers, body: { body: markdown } }
    )
    return { ok: true, data: { commentUrl: res.html_url } }
  }
  catch (err) {
    return { ok: false, error: safeError(err) }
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

/** Staging review mode (#5350): one new issue per note, with labels and the visit's log line. */
async function openIssue(
  repository: string,
  headers: Record<string, string>,
  annotation: Annotation,
  markdown: string,
  config: FeedbackServerConfig
): Promise<SinkResult> {
  const rawApp = String(config.appName ?? '').trim()
  const appName = APP_RE.test(rawApp) ? rawApp : ''
  const logLine = visitLogLine(appName, annotation)
  const res = await $fetch<{ html_url: string, number: number }>(
    `https://api.github.com/repos/${repository}/issues`,
    {
      method: 'POST',
      headers,
      body: {
        title: issueTitle(annotation),
        body: logLine ? `${markdown}\n\n${logLine}` : markdown,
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
