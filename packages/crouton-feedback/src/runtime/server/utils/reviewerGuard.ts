import type { FeedbackServerConfig } from '../sinks/types'

type SessionUser = { email?: string, emailVerified?: boolean } | undefined

/** The configured reviewer list, lower-cased, blanks dropped. */
function parseReviewers(raw: unknown): string[] {
  return String(raw || '').split(',').map(e => e.trim().toLowerCase()).filter(Boolean)
}

/** The signed-in user, or `'auth unavailable'` when the auth alias throws. */
async function loadUser(event: any): Promise<SessionUser | 'auth unavailable'> {
  try {
    // Alias set by the module (#4895): crouton-auth when installed, else a throwing stub.
    const mod: any = await import('#crouton-feedback/server-auth')
    const session = await mod.getServerSession(event)
    return session?.user
  }
  catch {
    return 'auth unavailable'
  }
}

/** Null when the (verified) email is on the list, else why not. */
function listedReviewer(email: string, reviewers: string[]): string | null {
  return reviewers.includes(email.toLowerCase()) ? null : 'not a reviewer'
}

/** Why this user may not post, or null when they may. */
function checkUser(user: SessionUser, reviewers: string[]): string | null {
  if (!user?.email) return 'no session'
  return user.emailVerified === true ? listedReviewer(String(user.email), reviewers) : 'email not verified'
}

/**
 * Reviewer guard for the feedback routes. Runs when `githubPr` is set (PR
 * preview, #3162) or `stagingReview` is set (staging review build, #5295): in
 * both cases the overlay is reachable by anyone, so anyone could post. Accept
 * only a signed-in user whose email is on the build's reviewer list AND
 * verified — the review address is predictable and sign-up leaves
 * `emailVerified` false, so only the deploy seed (or a clicked magic link) can
 * produce a verified one. Fails closed: any missing piece refuses. Non-PR,
 * non-staging-review sinks are the app owner's own.
 *
 * Returns `null` when the caller may post, else a short reason (for logs only —
 * never echo it to the client).
 */
export async function reviewerGuard(event: any, config: FeedbackServerConfig): Promise<string | null> {
  const reviewers = parseReviewers(config.reviewerEmails)
  if (!reviewers.length) return 'no reviewerEmails configured'
  const user = await loadUser(event)
  if (user === 'auth unavailable') return user
  return checkUser(user, reviewers)
}
