/**
 * Auth 401 Redirect Plugin (#5966)
 *
 * When the login of someone signed in on this page ends, the next call that
 * answers 401 opens the login window over the page (coming back to the current
 * address), so they stay where they were after signing in. With the standard
 * `/auth/login` the window opens without a navigation, so a page with unsaved
 * changes (`useLeaveGuard`) does not ask first; another login path navigates.
 *
 * It wraps `window.fetch`, NOT `globalThis.$fetch`: since Nuxt 4.6, `$fetch` and
 * `useFetch` use a fixed import from `#build/fetch` that was read before any
 * plugin runs, so replacing `globalThis.$fetch` here is invisible to them.
 * ofetch looks up `globalThis.fetch` on every call, so this sees them all.
 *
 * Does nothing for: another site, `/api/auth/`, nobody signed in (visitors,
 * kassa helpers with a PIN), the login window already open, a check already
 * running — and when the server says the session still exists (e.g. a refused
 * helper token). The answer is always returned unchanged.
 * The decision itself lives in `utils/sessionExpiry.ts`.
 */
import { createSessionExpiryHandler, openLogin, wrapFetch, type SessionCheckResult } from '../utils/sessionExpiry'
import { resetSessionState, useSession } from '../composables/useSession'
import { useAuthModal } from '../composables/useAuthModal'

/** Read a dotted path from a config object; undefined when any step is missing. */
function pick(obj: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((o, k) => (o == null ? undefined : (o as Record<string, unknown>)[k]), obj)
}

export default defineNuxtPlugin((nuxtApp) => {
  const auth = pick(useRuntimeConfig().public, 'crouton.auth')
  const loginPath = String(pick(auth, 'ui.redirects.unauthenticated') ?? '/auth/login')
  const debug = pick(auth, 'debug') === true

  // Everything is looked up when the 401 comes in: `$authClient` is provided by
  // another plugin and is not there yet when this one starts.
  const inApp = <T>(fn: () => T): T => nuxtApp.runWithContext(fn) as T

  const handler = createSessionExpiryHandler({
    origin: window.location.origin,
    debug,
    isSignedIn: () => inApp(() => useSession().isAuthenticated.value),
    isLoginOpen: () => inApp(() => useAuthModal().state.value.open),
    currentAddress: () => window.location.pathname + window.location.search + window.location.hash,
    checkSession: async (): Promise<SessionCheckResult> => {
      const client = (nuxtApp as unknown as { $authClient?: { getSession: (opts: unknown) => Promise<SessionCheckResult> } }).$authClient
      if (!client) return { error: new Error('auth client not ready') }
      return client.getSession({ query: { disableCookieCache: true } })
    },
    clearState: () => inApp(() => resetSessionState()),
    // Standard login: open the window directly — a navigation would be held by
    // useLeaveGuard's "unsaved changes" question first. Other paths navigate.
    redirect: address => inApp(() => openLogin(loginPath, address, {
      openWindow: to => useAuthModal().open('login', to, to),
      navigate: (path, to) => navigateTo({ path, query: { redirect: to } })
    })),
  })

  window.fetch = wrapFetch(window.fetch.bind(window), handler)
})
