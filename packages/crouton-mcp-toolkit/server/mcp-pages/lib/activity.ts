/**
 * The real Activité recorder for the page tools (#4843) — and, with
 * `collection: 'croutonRedirects'`, for the redirect tools (#5023). A Claude call has no
 * session, so the connection's person is looked up by `userId` and named on the
 * entry (else Activité would show "claude"). Calls crouton-events' `crouton:activity`
 * hook WITHOUT `event`, so the listener awaits the write and never looks up a
 * session. Never throws: the page is already saved.
 *
 * Only `import type` statically — crouton-auth and drizzle are loaded on call —
 * so a test can load this file without crouton-auth or Nitro.
 */
import type { PagesToolActivityInput, PagesToolDeps } from './tools'

/** The collection the Pages admin and Activité know pages by (the default). */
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

/** Which app connection did it (#5100): the consent row → its client's registered name. */
async function agentFor(consentId: string): Promise<{ consentId: string, clientId: string, name?: string } | undefined> {
  const { oauthConsent, oauthClient } = await import('@fyit/crouton-auth/server/database/schema/auth')
  const { eq } = await import('drizzle-orm')
  const [row] = await (useDB() as any)
    .select({ clientId: oauthConsent.clientId, name: oauthClient.name })
    .from(oauthConsent)
    .leftJoin(oauthClient, eq(oauthClient.clientId, oauthConsent.clientId))
    .where(eq(oauthConsent.id, consentId))
    .limit(1) as Array<{ clientId: string, name: string | null }>
  return row ? { consentId, clientId: row.clientId, name: row.name || undefined } : undefined
}

/** The connection, or undefined — a failed lookup never loses the entry. */
async function safeAgentFor(consentId: string | undefined): Promise<Awaited<ReturnType<typeof agentFor>>> {
  if (!consentId) return undefined
  try {
    return await agentFor(consentId)
  } catch {
    return undefined
  }
}

/** A text save's History metadata (#5108) merged with the connection (#5100); no `metadata` key when neither. */
function entryMetadata(extra: Record<string, unknown> | undefined, agent: Awaited<ReturnType<typeof agentFor>>): { metadata?: Record<string, unknown> } {
  const metadata = { ...extra, ...(agent ? { agent } : {}) }
  return Object.keys(metadata).length ? { metadata } : {}
}

/** `collection` names what changed in Activité; the page tools call it with none and get `pagesPages`. */
export function pagesActivityDeps(collection: string = PAGES_COLLECTION): NonNullable<PagesToolDeps['activity']> {
  return {
    record: async ({ teamId, operation, itemId, before, after, userId, consentId, metadata: extra }: PagesToolActivityInput) => {
      try {
        const name = await userName(userId)
        const agent = await safeAgentFor(consentId)
        await useNitroApp().hooks.callHook('crouton:activity', {
          teamId,
          operation,
          collection,
          itemId,
          before,
          after,
          actor: name ? { userId, name } : { userId },
          source: 'claude',
          ...entryMetadata(extra, agent)
        })
      } catch {
        // the page is saved; Activité is best-effort
      }
    }
  }
}
