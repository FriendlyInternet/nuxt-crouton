import type { CroutonAuthClient } from '../../types/auth-client'

/**
 * Time limit for every auth-client request, in milliseconds (#5941).
 *
 * Passed once as `fetchOptions.timeout` to `createAuthClient`, so a request that
 * gets no answer (a stalled phone, a VPN) aborts with an `AbortError` instead of
 * leaving the sign-in button spinning forever. `getErrorCode` maps that error to
 * `NETWORK_TIMEOUT` (`errors.error.timeout`).
 */
export const AUTH_REQUEST_TIMEOUT_MS = 15_000

/**
 * Get the auth client, or `null` when it isn't available.
 *
 * `auth-client.client.ts` is a CLIENT-ONLY plugin, so `$authClient` is
 * `undefined` during SSR — hence the nullable return. This used to be typed
 * non-nullable, which meant TypeScript could not flag an unguarded dereference
 * and a 500-on-every-server-rendered-page shipped with a green typecheck (#1951,
 * incident in #1738/#1884). Safe to call at setup; guard before you dereference.
 *
 * Inside a code path that only ever runs client-side (an event handler,
 * `onMounted`), prefer `requireAuthClient()` — it is non-nullable and fails loudly.
 */
export function useAuthClient(): CroutonAuthClient | null {
  const nuxtApp = useNuxtApp()
  return (nuxtApp.$authClient ?? null) as unknown as CroutonAuthClient | null
}

/**
 * Get the auth client, throwing if it is unavailable.
 *
 * For CLIENT-ONLY code paths that genuinely cannot proceed without it. Call it
 * INSIDE the handler, never at composable setup — setup runs during SSR, where
 * this throws by design.
 */
export function requireAuthClient(): CroutonAuthClient {
  const client = useAuthClient()
  if (!client) {
    throw new Error(
      '[crouton-auth] auth client unavailable — it is client-only, so this ran during SSR. '
      + 'Call requireAuthClient() inside a client-only path, or use useAuthClient() and guard the null.'
    )
  }
  return client
}

/**
 * @deprecated Redundant since `useAuthClient()` became honestly nullable (#1951).
 * Use `useAuthClient()`; this is kept as an alias so existing call sites keep working.
 */
export function useAuthClientSafe(): CroutonAuthClient | null {
  return useAuthClient()
}
