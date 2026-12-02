/** Apply a shared-link prefill (/auth/login?email=…&password=…) to the login form state.
 *  A pre-filled password only comes from the one-tap preview/review link, so it also
 *  ticks "remember me": a browser-session cookie is dropped when iOS Safari unloads the tab (#4615). */
export function applyLoginPrefill(
  formState: Record<string, unknown>,
  prefill: { email?: string, password?: string }
): void {
  if (prefill.email) formState.email = prefill.email
  if (prefill.password) {
    formState.password = prefill.password
    formState.rememberMe = true
  }
}
