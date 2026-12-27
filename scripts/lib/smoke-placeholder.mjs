/**
 * smoke-placeholder.mjs — the retry rule for Cloudflare's own "not here yet" 404 (#5868).
 *
 * Right after a new Worker is deployed, Cloudflare can answer a request with its own
 * placeholder 404 page (`<html class="no-js ie6 oldie">`) before the app is reachable.
 * That page never comes from the app, so the deployed smoke asks again on the sign-in
 * delays, for at most SMOKE_PLACEHOLDER_BUDGET_MS (default 60s) across the whole smoke.
 * An app's own 404, a 401 or a 500 is NOT a placeholder and still fails at once.
 * Pure, no I/O — smoke-deployed.mjs runs its CLI on import, so the rule lives here.
 */

export const PLACEHOLDER_MARKER = 'class="no-js ie6 oldie"'
export const PLACEHOLDER_BUDGET_MS = 60000

/** True only for a 404 whose body is Cloudflare's placeholder page. */
export function isCloudflarePlaceholder({ status, text } = {}) {
  return status === 404 && String(text ?? '').includes(PLACEHOLDER_MARKER)
}

/** Total wait allowed per smoke; SMOKE_PLACEHOLDER_BUDGET_MS="<digits>" overrides, garbage → default. */
export function placeholderBudgetMs(env = process.env) {
  const raw = String(env.SMOKE_PLACEHOLDER_BUDGET_MS ?? '').trim()
  return /^\d+$/.test(raw) ? Number(raw) : PLACEHOLDER_BUDGET_MS
}

/** 'retry' | 'done' for one answer. */
export function placeholderRetryDecision({ placeholder, attempt, maxAttempts, waitedMs, nextDelayMs, budgetMs }) {
  if (placeholder && attempt < maxAttempts && waitedMs + nextDelayMs <= budgetMs) return 'retry'
  return 'done'
}
