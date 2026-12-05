/**
 * The real Activité recorder for the page tools (#4843). A Claude call has no
 * session, so the connection's person is looked up by `userId` and named on the
 * entry (else Activité would show "claude"). Calls crouton-events' `crouton:activity`
 * hook WITHOUT `event`, so the listener awaits the write and never looks up a
 * session. Never throws: the page is already saved.
 *
 * Only `import type` statically — crouton-auth and drizzle are loaded on call —
 * so a test can load this file without crouton-auth or Nitro.
 */
import type { PagesToolActivityInput, PagesToolDeps } from './tools'

/** The collection the Pages admin and Activité know pages by. */
const PAGES_COLLECTION = 'pagesPages'

async function userName(userId: string): Promise<string | undefined> {
  const { user } = await import('@fyit/crouton-auth/server/database/schema/auth')
  const { eq } = await import('drizzle-orm')
  const [row] = await (useDB() as any)
    .select({ name: user.name, email: user.email })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1) as Array<{ name: string | null, email: string | null }>
  return row ? (row.name || row.email || undefined) : undefined
}

export function pagesActivityDeps(): NonNullable<PagesToolDeps['activity']> {
  return {
    record: async ({ teamId, operation, itemId, before, after, userId }: PagesToolActivityInput) => {
      try {
        const name = await userName(userId)
        await useNitroApp().hooks.callHook('crouton:activity', {
          teamId,
          operation,
          collection: PAGES_COLLECTION,
          itemId,
          before,
          after,
          actor: name ? { userId, name } : { userId },
          source: 'claude'
        })
      } catch {
        // the page is saved; Activité is best-effort
      }
    }
  }
}
