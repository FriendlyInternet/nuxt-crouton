/**
 * Does a collection-binder item exist for this visitor? (#5296)
 *
 * A binder item address (`/{team}/{locale}/{binder}/{itemId}`) used to answer 200
 * with an empty "item unavailable" page for any made-up id. This helper decides
 * the same way the renderer would fetch the item:
 *
 * - public binder → the public item endpoint's rules: the collection must be in the
 *   server query list, `list: 'own'` is refused before any query (#3380), the row
 *   must exist for this team and, when it has a `status`, be published.
 * - any other visibility → the team `?ids=` route's rules: a team-member session,
 *   the row must exist for this team, and on a `list: 'own'` collection only the
 *   member's own rows (or with the collection's permission).
 *
 * Returns the row; throws 404 when the item does not exist or this visitor could not
 * fetch it; returns `null` when the item cannot be checked — a non-public binder over
 * a collection the server query list does not hold (the list only carries collections
 * a package chose to expose publicly, and the team route does not use it).
 *
 * The page route uses `findBinderItemByAddress` (#4424): the same rules, but the
 * address segment may be a slug for collections with an opted-in `slug` field.
 */
import { and, eq } from 'drizzle-orm'
import { resolveQueryRegistry } from '@fyit/crouton-core/shared/utils/query-registry'
import type { CollectionQueries } from '@fyit/crouton-core/shared/utils/query-registry'
import { appQueryRegistry } from '../lib/app-query-registry.js'

export interface FindBinderItemOptions {
  event: any
  database: any
  authSchema: any
  teamId: string
  collection: string
  itemId: string
  isPublic: boolean
}

type Access = Awaited<ReturnType<NonNullable<CollectionQueries['access']>>>
type Row = Record<string, unknown>

function notFound(): never {
  throw createError({ status: 404, statusText: 'Not found' })
}

/** Rethrow an HTTP error as-is; anything else (a failed lookup) becomes 404. */
function rethrowAsNotFound(error: any): never {
  if (error?.statusCode) throw error
  notFound()
}

/** The collection's query entry, or null when the server query list doesn't hold it. */
function registryEntry(collection: string): CollectionQueries | null {
  // Package-owned collections (#2309) + the app's generated registry, app winning on a clash.
  // appQueryRegistry() returns null for apps that haven't generated a registry yet (#4845).
  const entry = resolveQueryRegistry(appQueryRegistry())[collection]
  return entry?.getByIds ? entry : null
}

async function loadAccess(entry: CollectionQueries): Promise<Access> {
  return entry.access ? entry.access() : undefined
}

/** `list: 'own'` — members see only their own rows (#3148). */
function isOwnList(access: Access): boolean {
  return access?.list === 'own'
}

function isUnpublished(item: Row): boolean {
  return 'status' in item && item.status !== 'published'
}

async function fetchRow(entry: CollectionQueries, teamId: string, itemId: string): Promise<Row> {
  const fn = await entry.getByIds()
  const items = await fn(teamId, [itemId])
  const item = Array.isArray(items) ? items[0] : undefined
  if (!item) notFound()
  return item as Row
}

type RowFetcher = (entry: CollectionQueries, teamId: string, itemId: string) => Promise<Row>

/**
 * An item by its address segment (#4424): for an opted-in collection (`getBySlug`),
 * its slug in the current locale, then in the default locale, then its id. Without
 * `getBySlug`, by id only — exactly as `fetchRow`. Never passes an ownerId: the
 * owner check runs on the row found, as it does for an id.
 */
async function fetchRowByAddress(
  entry: CollectionQueries,
  teamId: string,
  segment: string,
  locale: string,
  defaultLocale: string
): Promise<Row> {
  const found = entry.getBySlug ? await findBySlug(entry.getBySlug, teamId, segment, locale, defaultLocale) : null
  return found ?? fetchRow(entry, teamId, segment)
}

/** The slug in the current locale, then in the default locale; null when neither matches. */
async function findBySlug(
  getBySlug: NonNullable<CollectionQueries['getBySlug']>,
  teamId: string,
  segment: string,
  locale: string,
  defaultLocale: string
): Promise<Row | null> {
  const bySlug = await getBySlug()
  const locales = locale === defaultLocale ? [locale] : [locale, defaultLocale]
  for (const loc of locales) {
    const found = await bySlug(teamId, loc, segment)
    if (found) return found as Row
  }
  return null
}

/** Public binder: the public item endpoint's rules. */
async function findPublicItem(
  entry: CollectionQueries,
  access: Access,
  teamId: string,
  itemId: string,
  fetch: RowFetcher = fetchRow
): Promise<Row> {
  // Members-only rows must never be served anonymously (#3380) — refuse before any query
  if (isOwnList(access)) notFound()
  const item = await fetch(entry, teamId, itemId)
  if (isUnpublished(item)) notFound()
  return item
}

async function sessionUserId(event: any): Promise<string> {
  const { getServerSession } = await import('@fyit/crouton-auth/server/utils/useServerAuth')
  const session = await getServerSession(event)
  const userId = session?.user?.id
  if (!userId) notFound()
  return userId
}

async function isTeamMember(database: any, authSchema: any, teamId: string, userId: string): Promise<boolean> {
  const rows = await database
    .select({ id: authSchema.member.id as any })
    .from(authSchema.member as any)
    .where(
      and(
        eq(authSchema.member.userId as any, userId),
        eq(authSchema.member.organizationId as any, teamId)
      )
    )
    .limit(1)
  return rows.length > 0
}

/** The signed-in team member's user id; 404 for no session, no membership, or any lookup error. */
async function requireMemberUserId(event: any, database: any, authSchema: any, teamId: string): Promise<string> {
  try {
    const userId = await sessionUserId(event)
    if (!(await isTeamMember(database, authSchema, teamId, userId))) notFound()
    return userId
  } catch (error: any) {
    rethrowAsNotFound(error)
  }
}

/** The permission that lets a member read others' rows: the declared `action`, else `collections:manage`. */
function manageAction(access: Access): string {
  return access && 'action' in access && typeof access.action === 'string'
    ? access.action
    : 'collections:manage'
}

async function canReadOthers(event: any, access: Access, teamId: string, userId: string): Promise<boolean> {
  try {
    const { can } = await import('@fyit/crouton-auth/server/utils/team-auth')
    return await can(teamId, userId, manageAction(access), event)
  } catch {
    return false
  }
}

async function requireReadOthers(event: any, access: Access, teamId: string, userId: string): Promise<void> {
  if (!(await canReadOthers(event, access, teamId, userId))) notFound()
}

/** Non-public binder: the team `?ids=` route's rules. */
async function findMemberItem(
  opts: FindBinderItemOptions,
  entry: CollectionQueries,
  access: Access,
  fetch: RowFetcher = fetchRow
): Promise<Row> {
  const { event, database, authSchema, teamId, itemId } = opts
  const userId = await requireMemberUserId(event, database, authSchema, teamId)
  const row = await fetch(entry, teamId, itemId)
  if (isOwnList(access) && row.owner !== userId) await requireReadOthers(event, access, teamId, userId)
  return row
}

/**
 * A collection outside the server query list: a public binder 404s (the public item
 * endpoint does too); a non-public binder reads through the team `?ids=` route, which
 * does not use the list — "not in the list" says nothing about the item. Not checkable.
 */
function unlistedCollection(isPublic: boolean): null {
  if (isPublic) notFound()
  return null
}

export async function findBinderItem(opts: FindBinderItemOptions): Promise<Row | null> {
  const entry = registryEntry(opts.collection)
  if (!entry) return unlistedCollection(opts.isPublic)
  const access = await loadAccess(entry)
  return opts.isPublic
    ? findPublicItem(entry, access, opts.teamId, opts.itemId)
    : findMemberItem(opts, entry, access)
}

export interface FindBinderItemByAddressOptions extends FindBinderItemOptions {
  locale: string
  defaultLocale: string
}

/**
 * The page route's item lookup (#4424): `itemId` is the address segment — a slug
 * (opted-in collections) or an id. Same refusals as `findBinderItem`, which stays
 * id-only for the public JSON item endpoint.
 */
export async function findBinderItemByAddress(opts: FindBinderItemByAddressOptions): Promise<Row | null> {
  const entry = registryEntry(opts.collection)
  if (!entry) return unlistedCollection(opts.isPublic)
  const access = await loadAccess(entry)
  const fetch: RowFetcher = (e, teamId, segment) => fetchRowByAddress(e, teamId, segment, opts.locale, opts.defaultLocale)
  return opts.isPublic
    ? findPublicItem(entry, access, opts.teamId, opts.itemId, fetch)
    : findMemberItem(opts, entry, access, fetch)
}

/** Does this collection's items have readable addresses (an opted-in `slug`, registry `getBySlug`)? */
export function hasSlugAddresses(collection: string): boolean {
  return !!registryEntry(collection)?.getBySlug
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

function parseTranslations(raw: unknown): Record<string, any> {
  const parsed = typeof raw === 'string' ? parseJson(raw) : raw
  return (parsed ?? {}) as Record<string, any>
}

/** One locale's segment for an opted-in item: that locale's slug, else the base slug, else the id. */
function slugSegment(row: Row, translations: Record<string, any>, locale: string): string {
  return String(translations[locale]?.slug || row.slug || row.id)
}

/**
 * The item's address segment per locale: its slug in that locale, else its base
 * (default-language) slug, else its id — only when `slugAddresses`; otherwise the id
 * for every locale (a plain, not opted-in `slug` column is ignored).
 */
export function itemPathSegments(row: Row, locales: string[], slugAddresses: boolean): Record<string, string> {
  const translations = parseTranslations(row.translations)
  const segment = slugAddresses
    ? (locale: string) => slugSegment(row, translations, locale)
    : () => String(row.id)
  return Object.fromEntries(locales.map(locale => [locale, segment(locale)]))
}
