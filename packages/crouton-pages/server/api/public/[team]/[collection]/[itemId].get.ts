/**
 * Public Collection Item Detail Endpoint
 *
 * Returns a single item from a collection that is exposed via a published
 * collection-binder page with visibility: 'public'.
 *
 * No authentication required. A plain, uncached handler on purpose (#4427): nitro's
 * cached handler makes concurrent identical requests share one promise, which hangs
 * on Cloudflare Workers (see the list endpoint, #5473), and a saved edit would stay
 * stale for minutes. Test: test/public-list-concurrent.test.ts
 * The item rules live in server/utils/binder-item.ts (shared with the page route, #5296).
 *
 * GET /api/public/[team]/[collection]/[itemId]
 */
import { eq, or } from 'drizzle-orm'
import { publicBinderConfigs, shownByAnyBinder } from '../../../../utils/public-binders'
import { stripInternalFields } from '../../../../utils/strip-internal-fields'
import { findBinderItem } from '../../../../utils/binder-item'

export default defineEventHandler(async (event) => {
  const teamParam = getRouterParam(event, 'team')
  const collectionParam = getRouterParam(event, 'collection')
  const itemId = getRouterParam(event, 'itemId')

  if (!teamParam || !collectionParam || !itemId) {
    throw createError({ status: 400, statusText: 'Missing required parameters' })
  }

  try {
    const database = useDB()

    // ── 1. Resolve team by ID or slug (no auth required) ──
    const authSchema = await import('@fyit/crouton-auth/server/database/schema/auth')

    const team = await database
      .select({ id: authSchema.organization.id as any, slug: authSchema.organization.slug as any })
      .from(authSchema.organization as any)
      .where(
        or(
          eq(authSchema.organization.id as any, teamParam),
          eq(authSchema.organization.slug as any, teamParam)
        )
      )
      .limit(1)
      .then((rows: Array<{ id: string; slug: string }>) => rows[0])

    if (!team) {
      throw createError({ status: 404, statusText: 'Not found' })
    }

    // ── 2. The published, public collection-binder pages of this collection ──
    // Shared lookup (#4426): server/utils/public-binders.ts
    const binderConfigs = await publicBinderConfigs(database, team.id, collectionParam)

    if (binderConfigs.length === 0) {
      throw createError({ status: 404, statusText: 'Not found' })
    }

    // ── 3–5. Item must exist, not be members-only (#3380), and be published ──
    // Shared with the binder item page route (#5296): server/utils/binder-item.ts
    const item = await findBinderItem({ event, database, authSchema, teamId: team.id, collection: collectionParam, itemId, isPublic: true })
    // isPublic: true never returns null; narrowed for the type only
    // Not shown by any public binder's filter → not public (#4426)
    if (!item || !shownByAnyBinder(binderConfigs, item as Record<string, unknown>)) {
      throw createError({ status: 404, statusText: 'Not found' })
    }

    // ── 6. Strip internal fields and return ──
    const data = stripInternalFields(item as Record<string, unknown>)

    return {
      data,
      meta: {
        teamId: team.id,
        teamSlug: team.slug,
        collection: collectionParam
      }
    }
  } catch (error: any) {
    if (error.statusCode) throw error
    console.error('[crouton-pages] Public collection item error:', error)
    throw createError({ status: 500, statusText: 'Internal server error' })
  }
})
