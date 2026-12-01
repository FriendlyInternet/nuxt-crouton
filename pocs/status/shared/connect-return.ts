// Signed-out Claude connect (#4715). The sign-in provider sends a signed-out visitor to
// /auth/login?<the authorize query>&sig=…, and only a password sign-in can resume from there.
// The status app signs in by emailed link, so app/pages/auth/login.vue rebuilds the original
// authorize address and sends it to /signin as the return path: the link lands back on it
// signed in, and the provider continues to the consent screen.
// Not under shared/utils, so it is not auto-imported; import it explicitly.
import { isSafePath, REDIRECT_MAX } from './safe-path'

/** The provider's signing parameters; the rest is the original authorize query. */
const SIGNING_KEYS = new Set(['sig', 'exp', 'ba_iat', 'ba_pl', 'ba_param'])

export type RouteQuery = Record<string, string | null | (string | null)[] | undefined>

/** True when the query carries the provider's signature. */
function isSigned(query: RouteQuery): boolean {
  const sig = query.sig
  if (!sig || (Array.isArray(sig) && !sig.some(Boolean))) return false
  return true
}

/** The original authorize query: every non-signing parameter, repeated keys kept. */
function authorizeParams(query: RouteQuery): URLSearchParams {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (SIGNING_KEYS.has(key) || value == null) continue
    const items = (Array.isArray(value) ? value : [value]).filter((item): item is string => item != null)
    for (const item of items) params.append(key, item)
  }
  return params
}

// `prompt=login` would send the fresh authorize request straight back to the login page
function dropLoginPrompt(params: URLSearchParams): void {
  const prompts = params.getAll('prompt')
  if (prompts.length) {
    params.delete('prompt')
    const rest = prompts.flatMap(p => p.split(' ')).filter(p => p && p !== 'login')
    if (rest.length) params.set('prompt', rest.join(' '))
  }
}

/** The authorize address to return to after the emailed link, or null when there is none or it is unsafe. */
export function connectReturnPath(query: RouteQuery): string | null {
  if (!isSigned(query)) return null
  const params = authorizeParams(query)
  dropLoginPrompt(params)
  const path = `/api/auth/oauth2/authorize?${params}`
  return isSafePath(path, REDIRECT_MAX) ? path : null
}
