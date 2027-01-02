// Pure helpers for the To-test list (GET /api/status/totest) and its reader `loadToTest`, which the
// To-test copy writer calls (server/utils/apps-write.ts, #6148) — no Nitro auto-imports, so they unit-test.
import { isSafePath } from '../../shared/safe-path'
import type { GhGet } from './live-apps-core'

export interface ToTestItem {
  /** Only `pr` rows are built since #6148; `epic` stays because AppTodo.vue still branches on it. */
  kind: 'epic' | 'pr'
  number: number
  title: string
  url: string
  app: string | null
  what: string
  steps: string[]
  /** App path the steps point at (e.g. `/admin/bookings`), or '' when none. */
  to: string
}

/** Text under a "How to test" heading (any level, optional emoji), up to the next heading. */
export function extractHowToTest(body: string | null | undefined): string | null {
  if (!body) return null
  const lines = body.split(/\r?\n/)
  const start = lines.findIndex(l => /^#{1,6}\s+.*how to test/i.test(l))
  if (start === -1) return null
  const out: string[] = []
  for (const l of lines.slice(start + 1)) {
    if (/^#{1,6}\s/.test(l)) break
    out.push(l)
  }
  const text = out.join('\n').trim()
  return text || null
}

/** Numbered / bulleted lines of a How-to-test section, markers stripped. */
export function extractSteps(section: string | null): string[] {
  if (!section) return []
  return section
    .split('\n')
    .map(l => l.match(/^\s*(?:\d+[.)]|[-*])\s+(.*\S)\s*$/)?.[1])
    .filter((s): s is string => !!s)
}

/** First `apps/<x>` or `pocs/<x>` among changed file paths. */
export function appFromFiles(files: string[]): string | null {
  for (const f of files) {
    const m = f.match(/^(?:apps|pocs)\/([^/]+)\//)
    if (m) return m[1]!
  }
  return null
}

/** First non-empty, non-heading line of a body (the "what changed" blurb). */
export function firstParagraph(body: string | null | undefined): string {
  for (const l of (body ?? '').split(/\r?\n/)) {
    const t = l.trim()
    if (t && !t.startsWith('#') && !t.startsWith('<!--') && !t.startsWith('>')) return t.slice(0, 280)
  }
  return ''
}

/** True when any owner comment is an approval ("ok", "lgtm", "approve"). */
export function hasOwnerOk(comments: Array<{ body?: string | null, user?: { login?: string } | null }>, ownerLogin: string | undefined): boolean {
  if (!ownerLogin) return false
  return comments.some(c =>
    c.user?.login?.toLowerCase() === ownerLogin.toLowerCase()
    && /^\s*(ok|okay|lgtm|approved?)\b/i.test(c.body ?? '')
  )
}

export { isSafePath }

/** First app path (`/admin/x?y=1`) or same-host URL found in the steps, else ''. */
export function extractTargetPath(steps: string[], stagingUrl?: string | null): string {
  let host = ''
  try { host = stagingUrl ? new URL(stagingUrl).host : '' } catch { /* no host to match */ }
  for (const s of steps) {
    const re = /(https?:\/\/[^\s`'"<>)]+)|(?:^|[\s`'"(])(\/[A-Za-z0-9_\-.~%/?=&#:@+,]*)/g
    for (const m of s.matchAll(re)) {
      let path = m[2]
      if (m[1]) {
        try {
          const u = new URL(m[1])
          if (!host || u.host !== host) continue
          path = u.pathname + u.search + u.hash
        } catch { continue }
      }
      path = (path ?? '').replace(/[.,;:]+$/, '')
      if (path.length > 1 && isSafePath(path)) return path
    }
  }
  return ''
}

/** Steps about GitHub itself ("on this PR, the comment appears…") — pipeline checks, not app tests. */
export function isGithubOnly(steps: string[]): boolean {
  return steps.length > 0 && steps.every(s => /\b(on|in) (this|the) (pr|pull request|issue)\b|\bgithub\b|\bthe (pr|pull request) (comment|body|description)\b/i.test(s))
}

const REPO = 'FriendlyInternet/nuxt-crouton'
const OWNER_LOGIN = 'pmcp'

/** KV key of a team's stored To-test list copy (#6148). */
export const totestKey = (teamId: string) => `status-totest:${teamId}`

/** One stored To-test row. */
export type StoredToTest = ToTestItem & { stagingUrl: string | null, mergedAt?: string | null }

interface GhPull { number: number, title: string, body: string | null, html_url: string, merged_at: string | null }

/**
 * The To-test rows from one read of GitHub (#6148): the 30 most recently updated closed PRs; each merged
 * one with a "How to test" section whose steps are not about GitHub itself, whose comments carry no owner
 * ok and whose files touch an app. Every read is fresh; the PRs are handled side by side and the rows keep
 * GitHub's order. The staging address comes from `apps` (the stored Apps copy). Any failed read → no rows
 * and the errors joined, so no item drops out silently.
 */
export async function loadToTest(
  get: GhGet,
  apps: Array<{ app: string, stagingUrl: string | null }>
): Promise<{ rows: StoredToTest[] | null, error: string | null }> {
  const pulls = await get<GhPull[]>(`/repos/${REPO}/pulls?state=closed&sort=updated&direction=desc&per_page=30`, { fresh: true })
  if (pulls.error || !Array.isArray(pulls.data)) return { rows: null, error: pulls.error ?? 'No data from GitHub' }
  const errors: string[] = []
  const rows = await Promise.all(pulls.data.filter(p => p.merged_at).map(async (p): Promise<StoredToTest | null> => {
    const section = extractHowToTest(p.body)
    if (!section) return null
    const steps = extractSteps(section)
    if (isGithubOnly(steps)) return null
    const comments = await get<Array<{ body?: string, user?: { login?: string } }>>(`/repos/${REPO}/issues/${p.number}/comments?per_page=100`, { fresh: true })
    if (comments.error) { errors.push(`#${p.number}: ${comments.error}`); return null }
    if (hasOwnerOk(comments.data ?? [], OWNER_LOGIN)) return null
    const files = await get<Array<{ filename: string }>>(`/repos/${REPO}/pulls/${p.number}/files?per_page=100`, { fresh: true })
    if (files.error) { errors.push(`#${p.number}: ${files.error}`); return null }
    const app = appFromFiles((files.data ?? []).map(f => f.filename))
    if (!app) return null
    const stagingUrl = apps.find(a => a.app === app)?.stagingUrl ?? null
    return {
      kind: 'pr', number: p.number, title: p.title, url: p.html_url, app,
      what: firstParagraph(p.body), steps, to: extractTargetPath(steps, stagingUrl), stagingUrl, mergedAt: p.merged_at
    }
  }))
  if (errors.length) return { rows: null, error: errors.join('; ') }
  return { rows: rows.filter((r): r is StoredToTest => !!r), error: null }
}
