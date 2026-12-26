// Pure helpers for the status app's GitHub reads — no Nitro auto-imports, so they unit-test.
import type { ReadAtRecord } from '../../shared/read-at'

export interface GhResult<T = unknown> {
  data: T | null
  error: string | null
  /** When GitHub was really asked (ISO); a cached answer keeps its first time (#5781). */
  fetchedAt?: string
}

/** One GitHub read made for a request, noted on `event.context.ghReads` by `ghFetch` (#5781). */
export interface GhRead {
  fetchedAt: string
  ok: boolean
}

/**
 * When an endpoint's GitHub answer was read: the oldest ok read is the age of the whole answer.
 * No ok read (or none at all) → `ok: false` at `now`, with `error` as the problem.
 */
export function readAtFromReads(reads: GhRead[], error: string | null, now: string): ReadAtRecord {
  const okTimes = reads.filter(r => r.ok).map(r => r.fetchedAt)
  if (!okTimes.length) return { at: now, ok: false, problems: error, lastOkAt: null }
  const oldest = okTimes.reduce((a, b) => (Date.parse(b) < Date.parse(a) ? b : a))
  return { at: oldest, ok: true, problems: error ?? null, lastOkAt: oldest }
}

const GH_API = 'https://api.github.com'

/** Read-only GET against the GitHub REST API. Never throws; returns { data, error }. */
export async function ghGet<T = unknown>(
  path: string,
  token: string | undefined,
  fetchImpl: typeof fetch = fetch
): Promise<GhResult<T>> {
  if (!token) return { data: null, error: 'GITHUB_TOKEN is not configured' }
  if (!path.startsWith('/')) return { data: null, error: 'GitHub path must start with /' }
  try {
    const res = await fetchImpl(`${GH_API}${path}`, {
      headers: {
        'Authorization': `Bearer ${token}`,
        'Accept': 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'crouton-status'
      }
    })
    if (!res.ok) return { data: null, error: `GitHub ${res.status} ${res.statusText}`.trim() }
    return { data: (await res.json()) as T, error: null }
  } catch (e) {
    return { data: null, error: e instanceof Error ? e.message : String(e) }
  }
}

/**
 * POST a JSON body to the GitHub REST API (the clock's workflow dispatches). Never throws.
 * Any 2xx is success (a dispatch returns 204 with no body); `status` is returned for logging.
 */
export async function ghPost(
  path: string,
  token: string | undefined,
  body: unknown,
  fetchImpl: typeof fetch = fetch
): Promise<GhResult<null> & { status: number | null }> {
  if (!token) return { data: null, error: 'GitHub token is not configured', status: null }
  if (!path.startsWith('/')) return { data: null, error: 'GitHub path must start with /', status: null }
  try {
    const res = await fetchImpl(`${GH_API}${path}`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Accept': 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'crouton-status',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body)
    })
    if (!res.ok) return { data: null, error: `GitHub ${res.status} ${res.statusText ?? ''}`.trim(), status: res.status }
    return { data: null, error: null, status: res.status }
  } catch (e) {
    return { data: null, error: e instanceof Error ? e.message : String(e), status: null }
  }
}

/** True only for a session whose email is the configured owner (fails closed). */
export function isOwnerSession(session: { user?: { email?: string | null } } | null | undefined, ownerEmail: string | undefined): boolean {
  const owner = String(ownerEmail ?? '').trim().toLowerCase()
  const email = String(session?.user?.email ?? '').trim().toLowerCase()
  return !!owner && email === owner
}
