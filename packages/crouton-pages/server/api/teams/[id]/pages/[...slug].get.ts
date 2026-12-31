/// <reference path="../../../../crouton-hooks.d.ts" />
/**
 * Get Single Page by Slug (Catch-All)
 *
 * Returns a single page for public rendering.
 * Handles single-segment slugs (regular pages) and multi-segment slugs
 * for collection binder sub-routes (e.g. /locations/abc123).
 *
 * Single-segment: finds page directly by slug.
 * Two-segment: finds the binder page by first segment, injects second segment
 * as `config.binderItemId` for the CollectionBinderRenderer to use.
 *
 * GET /api/teams/[id]/pages/[...slug]
 */
import { eq, and, or } from 'drizzle-orm'
import { homepageOrderBy } from '../../../../utils/homepage-order'
import { findBinderItemByAddress, hasSlugAddresses, itemPathSegments } from '../../../../utils/binder-item'
import { parseJsonObject, buildSlugPath } from '../../../../../app/utils/page-path'
import { binderShowsItem } from '../../../../../app/utils/binder-groups'
import { pickCollectionBinder } from '../../../../../app/utils/collection-block'
import { publicBinderRows } from '../../../../utils/public-binders'
import { canEditPageDraft } from '../../../../utils/draft-access'
import { followSavedBlocksInPages } from '../../../../utils/page-saved-blocks'

interface RequiredScope {
  resourceType?: string
  resourceId?: string
  nameRequired?: boolean
}

interface PageChrome {
  hideNav?: boolean
  hideAuthControls?: boolean
}

/** Shared lookup context threaded through the page-resolution helpers. */
interface PageLookupCtx {
  database: any
  pagesSchema: any
  sql: any
  teamId: string
  locale: string
}

/** Resolve the team by id or slug; 404 when it doesn't exist. */
async function resolveTeam(database: any, authSchema: any, teamParam: string): Promise<{ id: string, slug: string }> {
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
    throw createError({
      status: 404,
      statusText: 'Team not found'
    })
  }

  return team
}

// Localized slug for a page row: translated slug for the locale, else base.
function rowLocalizedSlug(row: any, locale: string): string {
  if (!row?.translations) return row?.slug || ''
  try {
    const tr = typeof row.translations === 'string' ? JSON.parse(row.translations) : row.translations
    return tr?.[locale]?.slug || row.slug || ''
  } catch {
    return row?.slug || ''
  }
}

// Find a page by its slug for this team, matching base slug OR the
// translated slug for the current locale.
async function findPageBySlug(ctx: PageLookupCtx, slugValue: string): Promise<any> {
  const { database, pagesSchema, sql, teamId, locale } = ctx
  const byBase = await database
    .select()
    .from(pagesSchema.pagesPages as any)
    .where(
      and(
        eq(pagesSchema.pagesPages.teamId as any, teamId),
        eq(pagesSchema.pagesPages.slug as any, slugValue)
      )
    )
    .limit(1)
    .then((rows: any[]) => rows[0])
  if (byBase) return byBase
  return database
    .select()
    .from(pagesSchema.pagesPages as any)
    .where(
      and(
        eq(pagesSchema.pagesPages.teamId as any, teamId),
        sql`json_extract(${(pagesSchema.pagesPages as any).translations}, '$.' || ${locale} || '.slug') = ${slugValue}`
      )
    )
    .limit(1)
    .then((rows: any[]) => rows[0])
}

// Fetch one page row of this team by id (any status/visibility); undefined when missing.
async function fetchPageById(ctx: PageLookupCtx, id: string): Promise<any> {
  const { database, pagesSchema, teamId } = ctx
  return database
    .select()
    .from(pagesSchema.pagesPages as any)
    .where(
      and(
        eq(pagesSchema.pagesPages.teamId as any, teamId),
        eq(pagesSchema.pagesPages.id as any, id)
      )
    )
    .limit(1)
    .then((rows: any[]) => rows[0])
}

// Walk a page's parentId chain, returning the ancestor rows
// ordered root → parent (excluding the page itself).
async function resolveAncestors(ctx: PageLookupCtx, startPage: any): Promise<any[]> {
  const ancestors: any[] = []
  const seen = new Set<string>([startPage.id])
  let parentId: string | null = startPage.parentId || null
  while (parentId && !seen.has(parentId)) {
    seen.add(parentId)
    const parent = await fetchPageById(ctx, parentId)
    if (!parent) break
    ancestors.unshift(parent)
    parentId = parent.parentId || null
  }
  return ancestors
}

/** Homepage: fetch first published root page by sort order; 404 when none. */
async function fetchHomepage(ctx: PageLookupCtx): Promise<any> {
  const { database, pagesSchema, teamId } = ctx
  const page = await database
    .select()
    .from(pagesSchema.pagesPages as any)
    .where(
      and(
        eq(pagesSchema.pagesPages.teamId as any, teamId),
        eq(pagesSchema.pagesPages.status as any, 'published'),
        eq(pagesSchema.pagesPages.depth as any, 0) // Root level only
      )
    )
    .orderBy(...homepageOrderBy(pagesSchema.pagesPages as any))
    .limit(1)
    .then((rows: any[]) => rows[0])

  if (!page) {
    throw createError({
      status: 404,
      statusText: 'No published homepage found'
    })
  }

  return page
}

/**
 * Resolve the URL slug segments to a page row.
 *
 * Returns the page plus:
 * - `fullPath`: the canonical nested slug path of the resolved page
 *   (localized), e.g. "events/summer-fair". Empty for the homepage.
 *   Returned for SEO.
 * - `binderItemId`: non-null only for collection-binder sub-routes.
 */
async function resolvePage(ctx: PageLookupCtx, slugParts: string[]): Promise<ResolvedPage> {
  if (!slugParts.length) {
    return { page: await fetchHomepage(ctx), fullPath: '', binderItemId: null, ancestors: [] }
  }

  // 1) The last segment as a page slug — it wins only when the page lives at
  // exactly this address (#4424).
  const nested = await resolveNestedPage(ctx, slugParts)
  if (nested) return nested

  // A 1-segment address that isn't a canonical page → 404. A longer one may be a
  // binder item, even when its readable slug equals a page slug (#4424).
  if (slugParts.length < 2) throw pageNotFound()
  return resolveBinderItemAddress(ctx, slugParts)
}

interface ResolvedPage { page: any, fullPath: string, binderItemId: string | null, ancestors: any[] }

function pageNotFound() {
  return createError({ status: 404, statusText: 'Page not found' })
}

/**
 * The page's localized full path (plus its ancestor rows) when its ancestor chain
 * matches `prefix`; null otherwise.
 */
async function canonicalPath(ctx: PageLookupCtx, page: any, prefix: string[]): Promise<{ fullPath: string, ancestors: any[] } | null> {
  const ancestors = await resolveAncestors(ctx, page)
  const ancestorSlugs = ancestors.map(row => rowLocalizedSlug(row, ctx.locale)).filter(Boolean)
  if (ancestorSlugs.join('/') !== prefix.join('/')) return null
  return { fullPath: [...ancestorSlugs, rowLocalizedSlug(page, ctx.locale)].filter(Boolean).join('/'), ancestors }
}

/** The page named by the last segment, when its ancestor chain matches the rest of the address. */
async function resolveNestedPage(ctx: PageLookupCtx, slugParts: string[]): Promise<ResolvedPage | null> {
  const page = await findPageBySlug(ctx, slugParts[slugParts.length - 1]!)
  if (!page) return null
  const path = await canonicalPath(ctx, page, slugParts.slice(0, -1))
  return path === null ? null : { page, ...path, binderItemId: null }
}

/**
 * 2) Collection-binder sub-route: the segment before the last is the binder page
 * (its own ancestry must match the segments before it), the last segment is the
 * item's address (slug or id). 404 for every other nesting.
 */
async function resolveBinderItemAddress(ctx: PageLookupCtx, slugParts: string[]): Promise<ResolvedPage> {
  const page = await findPageBySlug(ctx, slugParts[slugParts.length - 2]!)
  if (page?.pageType !== 'pages:collection-binder') throw pageNotFound()
  const path = await canonicalPath(ctx, page, slugParts.slice(0, -2))
  if (path === null) throw pageNotFound()
  return { page, ...path, binderItemId: slugParts[slugParts.length - 1]! }
}

/**
 * The item's canonical address per language (#5594): the full path of its main
 * binder — published, public, not noindex, filter shows the item, lowest `order`,
 * ties lowest id (`pickCollectionBinder`, the collection block's rule). No such
 * binder → the opened page. Built from stored rows (call before
 * `applyPageTranslations`). Ancestors of the main binder are fetched only when not
 * already known, once, whatever their status/visibility.
 */
async function mainBinderPaths(
  ctx: PageLookupCtx,
  collection: string,
  itemRow: Record<string, unknown>,
  openedPage: any,
  openedAncestors: any[],
  locales: string[]
): Promise<Record<string, string>> {
  const rows = (await publicBinderRows(ctx.database, ctx.teamId, collection))
    .filter(row => row.robots !== 'noindex')
  const main: any = pickCollectionBinder(rows as any[], collection, itemRow) ?? openedPage
  const byId = new Map<string, any>([openedPage, ...openedAncestors].map(row => [row.id, row]))
  let parentId: string | null = main.parentId || null
  const seen = new Set<string>([main.id])
  while (parentId && !seen.has(parentId)) {
    seen.add(parentId)
    let parent = byId.get(parentId)
    if (!parent) {
      parent = await fetchPageById(ctx, parentId)
      if (!parent) break
      byId.set(parent.id, parent)
    }
    parentId = parent.parentId || null
  }
  return Object.fromEntries(locales.map(l => [l, buildSlugPath(main, byId, l)]))
}

/**
 * Parse the page's config for scoped-visibility inputs: the stored scope
 * narrowing ({ requiredScope }) and the per-page chrome flags, echoed in the
 * 401 payload so the access gate renders with the same (hidden) chrome as
 * the unlocked page.
 */
function parseScopedPageConfig(page: any): { requiredScope: RequiredScope | null, chrome: PageChrome | undefined } {
  let requiredScope: RequiredScope | null = null
  let chrome: PageChrome | undefined
  try {
    const config = typeof page.config === 'string' ? JSON.parse(page.config) : page.config
    requiredScope = config?.requiredScope || null
    if (config?.hideNav || config?.hideAuthControls) {
      chrome = { hideNav: !!config.hideNav, hideAuthControls: !!config.hideAuthControls }
    }
  } catch {
    // Malformed config — treat as no scope restriction
  }
  return { requiredScope, chrome }
}

/**
 * Extract the page's content blocks (for scope derivation): base `content`
 * first, falling back to any locale's translations content — the embedded
 * blocks are identical across locales.
 */
function extractContentBlocks(page: any): Array<{ type?: string, attrs?: Record<string, unknown> }> {
  const docBlocks = (raw: unknown): Array<{ type?: string, attrs?: Record<string, unknown> }> => {
    try {
      const doc = typeof raw === 'string' ? JSON.parse(raw) : raw
      return Array.isArray((doc as any)?.content) ? (doc as any).content : []
    } catch {
      return []
    }
  }
  let blocks = docBlocks(page.content)
  if (!blocks.length && page.translations) {
    // Block content may live only in the translations (localized
    // editor) — any locale will do, the embedded blocks are identical.
    try {
      const tr = typeof page.translations === 'string' ? JSON.parse(page.translations) : page.translations
      for (const localeData of Object.values(tr || {})) {
        blocks = docBlocks((localeData as any)?.content)
        if (blocks.length) break
      }
    } catch {
      // Malformed translations — no blocks to derive from
    }
  }
  return blocks
}

/**
 * Derive the scope from the page's content blocks at read time
 * (crouton:pages:derive-scope — e.g. crouton-sales answers
 * ('event', eventId) for an embedded eventWorkspaceBlock, so the gate
 * redeems the event's helper PIN directly). The blocks are the source
 * of truth — nothing is stored, so there's no state to drift. A
 * derived scope outranks config.requiredScope; no answer (block
 * removed, event deleted, slug unresolvable) falls back to the
 * stored scope, then to the page's own ('page', pageId) gate.
 */
async function deriveScopeFromBlocks(
  teamId: string,
  blocks: Array<{ type?: string, attrs?: Record<string, unknown> }>,
  requiredScope: RequiredScope | null
): Promise<RequiredScope | null> {
  if (!blocks.length) return requiredScope
  try {
    const derivePayload = { teamId, blocks, result: null as { resourceType: string, resourceId: string, nameRequired?: boolean } | null }
    await useNitroApp().hooks.callHook('crouton:pages:derive-scope', derivePayload)
    if (derivePayload.result) {
      return derivePayload.result
    }
  } catch (err) {
    console.error('[crouton-pages] derive-scope hook failed:', err)
  }
  return requiredScope
}

/**
 * Check whether the request may see a scoped page: a valid scoped-access
 * token for this team (matching the required scope, when one is set), or —
 * as a fallback — a team-member session (admin preview). Any error during
 * validation denies access.
 */
async function hasScopedAccess(event: any, database: any, authSchema: any, teamId: string, requiredScope: RequiredScope | null): Promise<boolean> {
  let allowed = false
  try {
    const { validateScopedTokenFromEvent } = await import('@fyit/crouton-auth/server/utils/scoped-access')
    const access = await validateScopedTokenFromEvent(event)

    if (access && access.organizationId === teamId) {
      allowed = !requiredScope
        || ((!requiredScope.resourceType || access.resourceType === requiredScope.resourceType)
          && (!requiredScope.resourceId || access.resourceId === requiredScope.resourceId))
    }

    if (!allowed) {
      // Fall back to a team-member session (admin preview)
      const { getServerSession } = await import('@fyit/crouton-auth/server/utils/useServerAuth')
      const session = await getServerSession(event)
      if (session?.user) {
        const membership = await database
          .select({ id: authSchema.member.id as any })
          .from(authSchema.member as any)
          .where(
            and(
              eq(authSchema.member.userId as any, session.user.id),
              eq(authSchema.member.organizationId as any, teamId)
            )
          )
          .limit(1)
          .then((rows: any[]) => rows[0])
        allowed = !!membership
      }
    }
  } catch {
    allowed = false
  }
  return allowed
}

/**
 * Enforce `visibility: 'scoped'`: a valid scoped-access token for this team
 * unlocks the page (volunteers/guests — see crouton-auth grants). Team
 * members pass too, so admins can preview. The page's config may narrow the
 * required token via { requiredScope: { resourceType, resourceId? } } —
 * compared as plain strings, pages never learns what the resource is.
 * Throws 401 when access is denied.
 */
async function enforceScopedVisibility(event: any, database: any, authSchema: any, teamId: string, page: any): Promise<void> {
  const parsed = parseScopedPageConfig(page)
  const chrome = parsed.chrome
  let requiredScope = parsed.requiredScope

  const blocks = extractContentBlocks(page)
  requiredScope = await deriveScopeFromBlocks(teamId, blocks, requiredScope)

  const allowed = await hasScopedAccess(event, database, authSchema, teamId, requiredScope)

  if (!allowed) {
    // The data payload lets the client render a PIN gate instead of the
    // member login: it says which resource a credential must be redeemed
    // against — the page's requiredScope, or the page itself (so a grant
    // on ('page', pageId) makes the page self-service PIN-protectable).
    throw createError({
      status: 401,
      statusText: 'Access token required',
      data: {
        reason: 'scoped',
        teamId,
        scope: requiredScope ?? { resourceType: 'page', resourceId: page.id },
        ...(chrome ? { chrome } : {})
      }
    })
  }

  // Prevent ISR/SWR from caching token-gated page responses
  setResponseHeader(event, 'Cache-Control', 'private, no-store')
}

/**
 * Enforce `visibility: 'members' | 'admin'`: requires an authenticated team
 * member; admin pages additionally require the `admin:access` action (#4108).
 */
async function enforceMemberVisibility(event: any, database: any, authSchema: any, teamId: string, page: any): Promise<void> {
  // Members/admin-only pages require authentication
  try {
    const { getServerSession } = await import('@fyit/crouton-auth/server/utils/useServerAuth')
    const session = await getServerSession(event)

    if (!session?.user) {
      throw createError({
        status: 401,
        statusText: 'Authentication required'
      })
    }

    // Check team membership
    const membership = await database
      .select({ id: authSchema.member.id as any, role: authSchema.member.role as any })
      .from(authSchema.member as any)
      .where(
        and(
          eq(authSchema.member.userId as any, session.user.id),
          eq(authSchema.member.organizationId as any, teamId)
        )
      )
      .limit(1)
      .then((rows: any[]) => rows[0])

    if (!membership) {
      throw createError({
        status: 403,
        statusText: 'Access denied - not a team member'
      })
    }

    // Admin-only pages require the admin:access action (owner/admin by default)
    if (page.visibility === 'admin') {
      const { can } = await import('@fyit/crouton-auth/server/utils/team-auth')
      if (!(await can(teamId, session.user.id, 'admin:access', event))) {
        throw createError({
          status: 403,
          statusText: 'Access denied - admin access required'
        })
      }
    }

    // Prevent ISR/SWR from caching restricted page responses
    setResponseHeader(event, 'Cache-Control', 'private, no-store')
  } catch (authError: any) {
    if (authError.statusCode) throw authError
    throw createError({
      status: 401,
      statusText: 'Authentication required'
    })
  }
}

/**
 * Page status then visibility (hidden: direct link; scoped; members/admin).
 * Published: everyone (per visibility). Draft: only a `pages:edit` caller (utils/draft-access) in
 * this team, answered `private, no-store`; everyone else 404 (#5383).
 * Archived (or anything else): 404.
 */
async function enforcePageAccess(event: any, database: any, authSchema: any, teamId: string, page: any): Promise<void> {
  if (page.status === 'draft') {
    if (!(await canEditPageDraft(event, teamId))) {
      throw createError({
        status: 404,
        statusText: 'Page not found'
      })
    }
    setResponseHeader(event, 'Cache-Control', 'private, no-store')
  } else if (page.status !== 'published') {
    throw createError({
      status: 404,
      statusText: 'Page not found'
    })
  }
  if (page.visibility === 'scoped') {
    await enforceScopedVisibility(event, database, authSchema, teamId, page)
  } else if (page.visibility === 'members' || page.visibility === 'admin') {
    await enforceMemberVisibility(event, database, authSchema, teamId, page)
  }
}

/** The site's languages from crouton-i18n's runtime config; `[locale]` / `'en'` when absent. */
function i18nConfig(locale: string): { defaultLocale: string, supportedLocales: string[] } {
  let cfg: { defaultLocale?: string, supportedLocales?: unknown } | undefined
  try {
    cfg = (useRuntimeConfig() as { croutonI18n?: { defaultLocale?: string, supportedLocales?: unknown } }).croutonI18n
  } catch {
    cfg = undefined
  }
  const supported = Array.isArray(cfg?.supportedLocales)
    ? (cfg!.supportedLocales as unknown[]).filter((l): l is string => typeof l === 'string' && !!l)
    : []
  return {
    defaultLocale: cfg?.defaultLocale || 'en',
    supportedLocales: supported.length ? supported : [locale]
  }
}

/** The binder page's configured collection, or `null` when it has none. Never throws. */
function configCollection(page: any): string | null {
  const collection = parseJsonObject(page.config).collection
  return typeof collection === 'string' && collection ? collection : null
}

/** The binder page's configured collection; 404 when it has none. */
function binderCollection(page: any): string {
  const collection = configCollection(page)
  if (!collection) {
    throw createError({ status: 404, statusText: 'Not found' })
  }
  return collection
}

/**
 * An opted-in binder page (list or item) gets `config.slugAddresses: true` so the
 * list renderer links items by their readable slug (#5377). On read only — never
 * saved. A binder with no (or a not-opted-in) collection gets nothing.
 */
function injectSlugAddresses(page: any): void {
  if (!binderHasSlugAddresses(page)) return
  page.config = { ...parseJsonObject(page.config), slugAddresses: true }
}

/**
 * Every binder page (list or item) gets `config.binderPath`: the binder's full
 * address in the request's language, parents included (e.g. `library/articles`),
 * so the list renderer builds its item and back links from it (#4425). On read
 * only — never saved. An empty `fullPath` (a binder that is the homepage) gets
 * nothing, so the renderer falls back to the page's own slug.
 */
function injectBinderPath(page: any, fullPath: string): void {
  if (page.pageType !== 'pages:collection-binder' || !fullPath) return
  page.config = { ...parseJsonObject(page.config), binderPath: fullPath }
}

/** A binder page over a collection with opted-in readable addresses. */
function binderHasSlugAddresses(page: any): boolean {
  const collection = page.pageType === 'pages:collection-binder' ? configCollection(page) : null
  return !!collection && hasSlugAddresses(collection)
}

/**
 * 404 unless the binder's item exists for this visitor (#5296); the address may be
 * the item's readable slug (#4424). Returns the row; `null` means "not checkable"
 * (non-public binder over a collection the server query list doesn't hold) — the
 * page answers as before.
 */
async function assertBinderItem(
  event: any,
  database: any,
  authSchema: any,
  teamId: string,
  page: any,
  itemId: string,
  locale: string
): Promise<{ row: Record<string, unknown> | null, collection: string }> {
  const collection = binderCollection(page)
  const { defaultLocale } = i18nConfig(locale)
  const row = await findBinderItemByAddress({
    event, database, authSchema, teamId, collection, itemId, locale, defaultLocale, isPublic: page.visibility === 'public'
  })
  // This binder's filter must show the item (#4426); not checkable (null) → the browser decides
  if (row && !binderShowsItem(parseJsonObject(page.config), row)) {
    throw createError({ status: 404, statusText: 'Not found' })
  }
  return { row, collection }
}

/**
 * Split the slug param into nested path segments (empty or `_home` → homepage).
 * Pages are addressed hierarchically (/{parent}/{child}). A page wins only when its
 * ancestor chain matches the whole address; otherwise, when the segment before the
 * last is a collection-binder page whose own ancestors match, the last segment is a
 * binder item's address — its readable slug (opted-in collections) or its id (#4424).
 */
function splitSlugParam(slugParam: string | undefined): string[] {
  const rawSlug = (!slugParam || slugParam === '_home') ? '' : slugParam
  return rawSlug ? rawSlug.split('/').filter(Boolean) : []
}

/**
 * A resolved binder item's address data (#4424): its id, its segment per configured
 * language, and `slugAddresses: true` only for an opted-in collection.
 */
function itemMeta(row: Record<string, unknown>, collection: string, locale: string) {
  const slugAddresses = hasSlugAddresses(collection)
  return {
    itemId: row.id,
    itemPaths: itemPathSegments(row, i18nConfig(locale).supportedLocales, slugAddresses),
    ...(slugAddresses ? { slugAddresses: true as const } : {})
  }
}

/** For binder sub-routes: inject binderItemId into config (mutates the row). */
function injectBinderItemId(page: any, binderItemId: string): void {
  const existingConfig = page.config
    ? (typeof page.config === 'string' ? JSON.parse(page.config) : page.config)
    : {}
  page.config = { ...existingConfig, binderItemId }
}

/**
 * A resolved item's address meta (`itemMeta`) plus, on a public binder, its
 * canonical path per language — the main binder's address (`mainPaths`, #5594).
 * Only the stored visibility decides, never the session. No item row → `{}`.
 */
async function itemAddressMeta(
  ctx: PageLookupCtx,
  item: { row: Record<string, unknown> | null, collection: string } | null,
  page: any,
  ancestors: any[]
): Promise<Record<string, unknown>> {
  if (!item?.row) return {}
  const meta: Record<string, unknown> = itemMeta(item.row, item.collection, ctx.locale)
  if (page.visibility === 'public') {
    meta.mainPaths = await mainBinderPaths(ctx, item.collection, item.row, page, ancestors, i18nConfig(ctx.locale).supportedLocales)
  }
  return meta
}

/**
 * The read-only config the renderer needs. It fetches the item by id: inject the
 * resolved id, not the requested slug (#4424); not checkable → the requested
 * segment, as before.
 */
function injectReadConfig(
  page: any,
  binderItemId: string | null,
  item: { row: Record<string, unknown> | null } | null,
  fullPath: string
): void {
  if (binderItemId) injectBinderItemId(page, item?.row ? String(item.row.id) : binderItemId)
  injectSlugAddresses(page)
  injectBinderPath(page, fullPath)
}

/**
 * Resolve the page, enforce its access, check a binder item, translate.
 * Any non-HTTP error becomes 404.
 */
async function loadPublicPage(
  event: any,
  database: any,
  authSchema: any,
  team: { id: string, slug: string },
  slugParts: string[],
  locale: string
) {
  try {
    const pagesSchema = await import('../../../../../collections/pages/server/database/schema')
    const { sql } = await import('drizzle-orm')

    const ctx: PageLookupCtx = { database, pagesSchema, sql, teamId: team.id, locale }

    // binderItemId is non-null only for binder sub-routes.
    const { page, fullPath, binderItemId, ancestors } = await resolvePage(ctx, slugParts)

    await enforcePageAccess(event, database, authSchema, team.id, page)

    // Binder item address: the item must exist and be readable by this visitor
    // the way the renderer fetches it, after the page's own 401/403 (#5296).
    const item = binderItemId
      ? await assertBinderItem(event, database, authSchema, team.id, page, binderItemId, locale)
      : null

    // From stored rows, so before translations (#5594).
    const itemAddress = await itemAddressMeta(ctx, item, page, ancestors)

    applyPageTranslations(page, locale)
    // The current version of each saved block, in the answer only (#6054).
    await followSavedBlocksInPages(team.id, [page])
    injectReadConfig(page, binderItemId, item, fullPath)

    return {
      data: page,
      meta: {
        teamId: team.id,
        teamSlug: team.slug,
        locale,
        // Canonical nested slug path (localized), e.g. "events/summer-fair".
        // Empty for the homepage. Consumers build the URL as
        // /{team?}/{locale}/{fullPath}.
        fullPath,
        translations: page.translations,
        ...itemAddress
      }
    }
  } catch (error: any) {
    if (error.statusCode) throw error
    throw createError({
      status: 404,
      statusText: 'Page not found'
    })
  }
}

/** Resolve translations - merge translated fields over base values (mutates the row). */
function applyPageTranslations(page: any, locale: string): void {
  if (!page.translations) return
  try {
    const translations = typeof page.translations === 'string'
      ? JSON.parse(page.translations)
      : page.translations

    const localeTranslations = translations[locale] || translations['en'] || Object.values(translations)[0]

    if (localeTranslations && typeof localeTranslations === 'object') {
      const originalSlug = page.slug
      for (const [key, value] of Object.entries(localeTranslations)) {
        if (value !== null && value !== undefined) {
          page[key] = value
        }
      }
      page.baseSlug = originalSlug
    }
  } catch (e) {
    console.error('[pages] Translation parsing error:', e)
  }
}

export default defineEventHandler(async (event) => {
  const teamParam = getRouterParam(event, 'id')
  const slugParam = getRouterParam(event, 'slug')

  if (!teamParam) {
    throw createError({
      status: 400,
      statusText: 'Team ID or slug is required'
    })
  }

  const slugParts = splitSlugParam(slugParam)

  // Get locale from query parameter (for translated slug lookup)
  const locale = getQuery(event).locale as string || 'en'

  try {
    const database = useDB()

    // Resolve team
    const authSchema = await import('@fyit/crouton-auth/server/database/schema/auth')
    const team = await resolveTeam(database, authSchema, teamParam)

    return await loadPublicPage(event, database, authSchema, team, slugParts, locale)
  } catch (error: any) {
    if (error.statusCode) throw error
    console.error('[crouton-pages] Error fetching page:', error)
    throw createError({
      status: 500,
      statusText: 'Failed to fetch page'
    })
  }
})
