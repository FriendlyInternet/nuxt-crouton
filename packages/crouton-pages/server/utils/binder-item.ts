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

/** How the row is fetched: by id (`fetchRow`) or by address (`fetchRowByAddress`, #4424). 404 on a miss. */
type Lookup = (entry: CollectionQueries, teamId: string, segment: string) => Promise<Row>

/** Public binder: the public item endpoint's rules. */
async function findPublicItem(entry: CollectionQueries, access: Access, teamId: string, itemId: string, lookup: Lookup): Promise<Row> {
  // Members-only rows must never be served anonymously (#3380) — refuse before any query
  if (isOwnList(access)) notFound()
  const item = await lookup(entry, teamId, itemId)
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
async function findMemberItem(opts: FindBinderItemOptions, entry: CollectionQueries, access: Access, lookup: Lookup): Promise<Row> {
  const { event, database, authSchema, teamId, itemId } = opts
  const userId = await requireMemberUserId(event, database, authSchema, teamId)
  const row = await lookup(entry, teamId, itemId)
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

/** The shared refusals around a row lookup: public binder rules, else member rules. */
async function findItem(opts: FindBinderItemOptions, lookup: Lookup): Promise<Row | null> {
  const entry = registryEntry(opts.collection)
  if (!entry) return unlistedCollection(opts.isPublic)
  const access = await loadAccess(entry)
  return opts.isPublic
    ? findPublicItem(entry, access, opts.teamId, opts.itemId, lookup)
    : findMemberItem(opts, entry, access, lookup)
}

export async function findBinderItem(opts: FindBinderItemOptions): Promise<Row | null> {
  return findItem(opts, fetchRow)
}

// ── Readable item addresses (#4424) ─────────────────────────────────────────

export interface FindBinderItemByAddressOptions extends FindBinderItemOptions {
  /** The page's language. */
  locale: string
  /** The site's default language (`croutonI18n.defaultLocale`). */
  defaultLocale: string
}

/**
 * The row an address segment names: for a collection with an opted-in slug
 * (`getBySlug`), its slug in the page's language, then in the default language,
 * then its id; otherwise its id. `getBySlug` is called without an owner — the
 * refusals around this lookup decide who may see the row. 404 on a miss.
 */
async function fetchRowByAddress(entry: CollectionQueries, teamId: string, segment: string, locales: string[]): Promise<Row> {
  return (await findBySlug(entry, teamId, segment, locales)) ?? fetchRow(entry, teamId, segment)
}

/** The row whose slug in the first matching language is `segment`; null without `getBySlug` or a match. */
async function findBySlug(entry: CollectionQueries, teamId: string, segment: string, locales: string[]): Promise<Row | null> {
  if (!entry.getBySlug) return null
  const bySlug = await entry.getBySlug()
  for (const loc of locales) {
    const row = await bySlug(teamId, loc, segment)
    if (row) return row as Row
  }
  return null
}

/** The page's language, then the default language (once when they are the same). */
function slugLocales(locale: string, defaultLocale: string): string[] {
  return [...new Set([locale, defaultLocale])]
}

/**
 * Like `findBinderItem`, but the last address segment may be the item's readable
 * slug. Same refusals: a slug address never shows an item the id address would
 * refuse. Only the page route uses this — the public JSON item endpoint stays
 * id-only (`findBinderItem`).
 */
export async function findBinderItemByAddress(opts: FindBinderItemByAddressOptions): Promise<Row | null> {
  const locales = slugLocales(opts.locale, opts.defaultLocale)
  return findItem(opts, (entry, teamId, segment) => fetchRowByAddress(entry, teamId, segment, locales))
}

/** Does this collection have opted-in readable addresses (a generated `getBySlug`)? */
export function hasSlugAddresses(collection: string): boolean {
  return !!registryEntry(collection)?.getBySlug
}

function asObject(value: unknown): Record<string, any> {
  return value && typeof value === 'object' ? value as Record<string, any> : {}
}

/** The row's translations, parsed when stored as a JSON string; `{}` when unreadable. */
function parseTranslations(value: unknown): Record<string, any> {
  if (typeof value !== 'string') return asObject(value)
  try {
    return asObject(JSON.parse(value))
  } catch {
    return {}
  }
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined
}

/** One language's segment: its own slug, else the base slug, else the id. */
function slugSegment(row: Row, translations: Record<string, any>, locale: string): string {
  return nonEmptyString(translations[locale]?.slug) ?? nonEmptyString(row.slug) ?? String(row.id)
}

/**
 * The item's address segment per language. Opted in: its slug in that language,
 * else its base (default-language) slug, else its id. Not opted in: its id for
 * every language — even when the row has a plain `slug` column.
 */
export function itemPathSegments(row: Row, locales: string[], slugAddresses: boolean): Record<string, string> {
  if (!slugAddresses) return Object.fromEntries(locales.map(loc => [loc, String(row.id)]))
  const translations = parseTranslations(row.translations)
  return Object.fromEntries(locales.map(loc => [loc, slugSegment(row, translations, loc)]))
}
