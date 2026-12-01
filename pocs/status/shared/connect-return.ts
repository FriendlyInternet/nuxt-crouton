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

/** The authorize address to return to after the emailed link, or null when there is none or it is unsafe. */
export function connectReturnPath(query: RouteQuery): string | null {
  const sig = query.sig
  if (!sig || (Array.isArray(sig) && !sig.some(Boolean))) return null

  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (SIGNING_KEYS.has(key) || value == null) continue
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item != null) params.append(key, item)
    }
  }

  // `prompt=login` would send the fresh authorize request straight back to the login page
  const prompts = params.getAll('prompt')
  if (prompts.length) {
    params.delete('prompt')
    const rest = prompts.flatMap(p => p.split(' ')).filter(p => p && p !== 'login')
    if (rest.length) params.set('prompt', rest.join(' '))
  }

  const path = `/api/auth/oauth2/authorize?${params}`
  return isSafePath(path, REDIRECT_MAX) ? path : null
}
