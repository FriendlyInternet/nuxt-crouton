/**
 * Session expiry — what happens when a call from this page answers 401 (#5966).
 *
 * Pure (no Nuxt imports) so it can be unit-tested; the client plugin
 * `auth-401-redirect.client.ts` wires the real lookups in.
 *
 * Why `window.fetch`: since Nuxt 4.6 the `$fetch` used by pages, components and
 * `useFetch` is a fixed import from `#build/fetch`, read from `globalThis.$fetch`
 * before any plugin runs — so replacing `globalThis.$fetch` in a plugin is
 * invisible to them. ofetch looks up `globalThis.fetch` on every call, so a
 * wrapper around `window.fetch` sees every call, however it is written.
 */

export interface SessionCheckResult {
  data?: { session?: unknown } | null
  error?: unknown
}

export interface SessionExpiryDeps {
  /** This site's origin (e.g. `window.location.origin`). */
  origin: string
  /** Someone is signed in on this page right now. */
  isSignedIn: () => boolean
  /** The login window is already open. */
  isLoginOpen: () => boolean
  /** The current address: pathname + search + hash. */
  currentAddress: () => string
  /** Ask the server (bypassing the cookie cache) whether the session still exists. */
  checkSession: () => Promise<SessionCheckResult>
  /** Clear the signed-in state on this page (no server sign-out). */
  clearState: () => void
  /** Go to the login, coming back to `address` afterwards. */
  redirect: (address: string) => unknown
  debug?: boolean
}

/** Only a 401 from this site, outside `/api/auth/`, can mean the login ended. */
export function isWatched401(url: string, origin: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(url, origin)
  }
  catch {
    return false
  }
  if (parsed.origin !== new URL(origin).origin) return false
  return !parsed.pathname.startsWith('/api/auth/')
}

/**
 * Build the 401 handler. Do nothing unless: the 401 is watched, someone is
 * signed in, the login window is closed and no check is running. Then confirm
 * with the server; only "no error and no session" clears state and redirects.
 * Never throws.
 */
export function createSessionExpiryHandler(deps: SessionExpiryDeps): (url: string) => Promise<void> {
  let checking = false

  return async function onUnauthorized(url: string): Promise<void> {
    if (checking || !safely(() => worthChecking(url, deps))) return
    checking = true
    try {
      await confirmAndRedirect(url, deps)
    }
    catch {
      // A failed check (network) or redirect never breaks the caller.
    }
    finally {
      checking = false
    }
  }
}

/** Run a predicate; a throw counts as "no". */
function safely(fn: () => boolean): boolean {
  try {
    return fn()
  }
  catch {
    return false
  }
}

/** A watched 401, someone signed in, and the login window still closed. */
function worthChecking(url: string, deps: SessionExpiryDeps): boolean {
  return isWatched401(url, deps.origin) && deps.isSignedIn() && !deps.isLoginOpen()
}

/** Only "no error and no session" means the login is gone. */
function isSessionGone(result: SessionCheckResult | null | undefined): boolean {
  if (!result || result.error) return false
  return result.data?.session == null
}

async function confirmAndRedirect(url: string, deps: SessionExpiryDeps): Promise<void> {
  // Remember where we are BEFORE waiting: the page may move meanwhile.
  const address = deps.currentAddress()
  if (!isSessionGone(await deps.checkSession())) return
  if (deps.debug) console.log(`[@crouton/auth] 401 on ${url}: session is gone, opening login`)
  deps.clearState()
  await deps.redirect(address)
}

/** The login path the auth modal router turns into the login window. */
export const STANDARD_LOGIN_PATH = '/auth/login'

export interface LoginOpeners {
  /** Open the login window over the page, coming back to `address` afterwards. */
  openWindow: (address: string) => unknown
  /** Navigate to `loginPath?redirect=address`. */
  navigate: (loginPath: string, address: string) => unknown
}

/**
 * Send someone whose login ended to the login. With the standard
 * `/auth/login` the window opens directly, WITHOUT a navigation: a navigation
 * counts as leaving the page, so `useLeaveGuard` would ask "unsaved changes"
 * first and the login window would wait behind that question. Any other login
 * path is a real page, so it is navigated to.
 */
export function openLogin(loginPath: string, address: string, openers: LoginOpeners): unknown {
  if (loginPath === STANDARD_LOGIN_PATH) return openers.openWindow(address)
  return openers.navigate(loginPath, address)
}

/** The URL of a fetch input: a string, a `URL` or a `Request`. */
function urlOf(input: unknown): string {
  if (input instanceof URL) return input.href
  const url = (input as { url?: unknown }).url
  return typeof url === 'string' ? url : String(input)
}

/**
 * Wrap a fetch so a 401 calls `onUnauthorized` — without changing the answer
 * and without making the caller wait for the check. Returns the SAME promise.
 */
export function wrapFetch<F extends (input: any, init?: any) => Promise<{ status: number }>>(
  orig: F,
  onUnauthorized: (url: string) => unknown
): F {
  const wrapped = (input: unknown, init?: unknown) => {
    const p = orig(input, init)
    p.then(
      (r) => {
        if (r?.status === 401) {
          try {
            void Promise.resolve(onUnauthorized(urlOf(input))).catch(() => {})
          }
          catch {
            // never let the side check reach the caller
          }
        }
      },
      () => {}
    )
    return p
  }
  return wrapped as F
}
