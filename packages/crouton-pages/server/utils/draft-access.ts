/**
 * May the signed-in caller see a DRAFT page at its own address? (#5383)
 *
 * True only for a caller who may edit pages in this team (`pages:edit`).
 * Any failure (no session, no auth package, auth error) answers false so the
 * draft stays a 404 — never a 401/403 that would reveal it exists.
 *
 * Lives outside the page route on purpose: the route's own #4108 action is
 * `admin:access` (admin-only pages); this is a separate status rule.
 */
export async function canEditPageDraft(event: any, teamId: string): Promise<boolean> {
  try {
    const { getServerSession } = await import('@fyit/crouton-auth/server/utils/useServerAuth')
    const session = await getServerSession(event)
    if (!session?.user) return false
    const { can } = await import('@fyit/crouton-auth/server/utils/team-auth')
    return Boolean(await can(teamId, session.user.id, 'pages:edit', event))
  } catch {
    return false
  }
}
