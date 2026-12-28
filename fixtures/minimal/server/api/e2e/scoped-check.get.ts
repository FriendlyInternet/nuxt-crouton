/**
 * e2e route (#5966) for e2e/session-expiry.smoke.spec.ts (T11): a 401 for a
 * refused helper token (`x-scoped-token`), outside `/api/auth/`. A signed-in
 * person who gets this 401 still has a session, so the login window must not open.
 */
export default defineEventHandler(async (event) => {
  await requireScopedAccess(event)
  return { ok: true }
})
