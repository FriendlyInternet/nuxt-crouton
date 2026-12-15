/**
 * Site owner e-mail (#5192) — `CROUTON_OWNER_EMAIL`, a server-only env var.
 *
 * - Under `signup: 'invite'` that e-mail may sign up without an invitation.
 * - In a `defaultTeamSlug` app that e-mail becomes the team's owner, instead
 *   of "whoever joins first".
 *
 * Read at RUN TIME on every call (never cached at module load or in
 * `createAuth`): on the Cloudflare preset Worker secrets are copied into
 * `process.env` per request. Deliberately NOT read through runtime config, so
 * the address never lands in (public) runtime config or the browser.
 *
 * Pure — no Nuxt imports — so it is unit-testable on its own.
 */

/** The owner e-mail, trimmed and lower-cased, or undefined when unset/blank. */
export function getOwnerEmail(): string | undefined {
  return process.env.CROUTON_OWNER_EMAIL?.trim().toLowerCase() || undefined
}

/** Case-insensitive compare; false when either side is missing. */
export function isOwnerEmail(email: string | null | undefined, ownerEmail: string | null | undefined): boolean {
  if (!email || !ownerEmail) return false
  return email.trim().toLowerCase() === ownerEmail.trim().toLowerCase()
}

/**
 * Role for someone joining the default team.
 * - Owner e-mail set → `owner` only for that e-mail, everyone else `member`.
 * - Not set → the first member is `owner` (the pre-#5192 rule).
 */
export function defaultTeamRole(input: {
  email: string | null | undefined
  ownerEmail: string | null | undefined
  memberCount: number
}): 'owner' | 'member' {
  if (input.ownerEmail) return isOwnerEmail(input.email, input.ownerEmail) ? 'owner' : 'member'
  return input.memberCount === 0 ? 'owner' : 'member'
}

let warnedNoOwner = false

/**
 * Worth checking for "nobody can create the first account": no owner e-mail,
 * a default team, and the warning not given yet (warn once).
 */
export function mayWarnNoOwner(ownerEmail: string | undefined, slug: string | undefined): boolean {
  return !ownerEmail && !!slug && !warnedNoOwner
}

export function markWarnedNoOwner(): void {
  warnedNoOwner = true
}
