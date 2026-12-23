/**
 * Public Collection List Endpoint
 *
 * Returns items from a collection that is exposed via a published
 * collection-binder page with visibility: 'public'.
 *
 * No authentication required.
 *
 * Plain (uncached) handler on purpose (#5473): nitro's defineCachedEventHandler
 * makes concurrent identical requests await ONE shared promise. On Cloudflare
 * Workers a request awaiting a promise another request created is cancelled once
 * that request finishes, so it never answers — the page menu and a collection
 * block asking for the same list at the same time left the block loading forever.
 * (Test: test/public-list-concurrent.test.ts.)
 *
 * Leaves `blocks` fields out (column and translations, #5645); the item endpoint keeps them.
 * (Test: test/public-list-blocks.test.ts.)
 *
 * GET /api/public/[team]/[collection]
 *
 * Query params:
 * - sort: Field name to sort by (default: createdAt)
 * - order: 'asc' or 'desc' (default: desc)
 */
import { eq, or } from 'drizzle-orm'
import { resolveQueryRegistry } from '@fyit/crouton-core/shared/utils/query-registry'
import { publicBinderConfigs, shownByAnyBinder } from '../../../utils/public-binders'
import { blocksFieldNames, omitBlocksFields, stripInternalFields } from '../../../utils/strip-internal-fields'
import { appQueryRegistry } from '../../../lib/app-query-registry.js'

export default defineEventHandler(async (event) => {
  const teamParam = getRouterParam(event, 'team')
  const collectionParam = getRouterParam(event, 'collection')

  if (!teamParam || !collectionParam) {
    throw createError({ status: 400, statusText: 'Missing required parameters' })
  }

  const query = getQuery(event)
  const sortField = (query.sort as string) || 'createdAt'
  const sortOrder = (query.order as string) === 'asc' ? 'asc' : 'desc'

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

    // ── 3. Get items from the query registry ──
    // Package-owned collections (#2309) + the app's generated registry, app winning on a clash.
    // appQueryRegistry() returns null for apps that haven't generated a registry yet (#4845).
    const registry = resolveQueryRegistry(appQueryRegistry())

    const collectionQueries = registry[collectionParam]
    if (!collectionQueries?.getAll) {
      throw createError({ status: 404, statusText: 'Not found' })
    }

    // Members-only rows must never be served anonymously (#3380) — refuse before any query
    const access = await collectionQueries.access?.()
    if (access?.list === 'own') {
      throw createError({ status: 404, statusText: 'Not found' })
    }

    // ── 4. Fetch all items for this team ──
    const getAllFn = await collectionQueries.getAll()
    const items = await getAllFn(team.id)

    if (!Array.isArray(items)) {
      throw createError({ status: 404, statusText: 'Not found' })
    }

    // ── 5. Filter to published items (if collection has a status field) ──
    let filtered = items
    if (filtered.length > 0 && 'status' in filtered[0]) {
      filtered = filtered.filter((item: any) => item.status === 'published')
    }

    // Only the items at least one public binder shows (`config.filter`, #4426)
    filtered = filtered.filter((item: any) => shownByAnyBinder(binderConfigs, item))

    // ── 6. Sort ──
    filtered.sort((a: any, b: any) => {
      const aVal = a[sortField]
      const bVal = b[sortField]
      if (aVal == null && bVal == null) return 0
      if (aVal == null) return 1
      if (bVal == null) return -1
      if (aVal < bVal) return sortOrder === 'asc' ? -1 : 1
      if (aVal > bVal) return sortOrder === 'asc' ? 1 : -1
      return 0
    })

    // ── 7. Strip internal fields; leave `blocks` fields out (column and translations, #5645) ──
    // The item endpoint keeps them.
    const blocksNames = blocksFieldNames(
      (useAppConfig() as { croutonCollections?: Record<string, unknown> }).croutonCollections,
      collectionParam
    )
    const data = filtered.map((item: Record<string, unknown>) =>
      omitBlocksFields(stripInternalFields(item), blocksNames))

    return {
      data,
      meta: {
        teamId: team.id,
        teamSlug: team.slug,
        collection: collectionParam,
        total: data.length
      }
    }
  } catch (error: any) {
    if (error.statusCode) throw error
    console.error('[crouton-pages] Public collection list error:', error)
    throw createError({ status: 500, statusText: 'Internal server error' })
  }
})
