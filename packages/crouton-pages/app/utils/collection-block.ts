/**
 * Decisions the page editor's collection block makes (#5473), kept pure so they
 * can be tested without Nuxt (the `.vue` renderers are stubbed in unit tests).
 *
 * Rule: a collection block shows visitors only what the collection's public binder
 * shows, and every item it shows links to the address of the first binder (by menu
 * order) whose filter shows that item (#4426).
 */
import type { InjectionKey } from 'vue'
import { buildBinderItemPath } from './page-path'
import { binderShowsItem } from './binder-groups'

/** The page fields the block reads from `usePageLink().pages`. */
export interface CollectionBinderPage {
  id: string
  pageType?: string
  status?: string
  order?: number | null
  slugAddresses?: boolean | null
  config?: { collection?: string, [key: string]: unknown } | null
  [key: string]: unknown
}

/**
 * The binder page that gives the collection's items their address: the published
 * binder for `collection` with the lowest `order` (missing order last), ties broken
 * by the lowest id. `null` when there is none.
 * Not filtered by `visibility` / `showInNavigation`: the page list is already cut
 * to what this viewer may see, and a binder hidden from the menu is still an address.
 * The page route calls it with public, non-noindex binder rows to pick an item's
 * main address (#5594).
 *
 * Without `item`: "does the collection have any published binder", filters ignored.
 * With `item`: only binders whose filter shows that item (`binderShowsItem`, #4426);
 * `null` when none does (the item gets no link).
 */
export function pickCollectionBinder(
  pages: CollectionBinderPage[] | null | undefined,
  collection: string | null | undefined,
  item?: Record<string, unknown> | null,
): CollectionBinderPage | null {
  if (!collection || !Array.isArray(pages)) return null
  const binders = pages.filter(p =>
    isPublishedBinder(p) && binderCollection(p) === collection
    && (!item || binderShowsItem(p.config, item)))
  binders.sort(byMenuOrder)
  return binders[0] ?? null
}

function isPublishedBinder(p: CollectionBinderPage | null | undefined): boolean {
  return p?.pageType === 'pages:collection-binder' && p.status === 'published'
}

function binderCollection(p: CollectionBinderPage): string | undefined {
  return p.config?.collection
}

function orderOf(p: CollectionBinderPage): number {
  return typeof p.order === 'number' ? p.order : Infinity
}

/** Lowest order first (missing order last), ties → lowest id. */
function byMenuOrder(a: CollectionBinderPage, b: CollectionBinderPage): number {
  // Infinity - Infinity is NaN, which `||` treats as a tie
  return (orderOf(a) - orderOf(b)) || String(a.id).localeCompare(String(b.id))
}

export type CollectionBlockSource = 'public' | 'team' | 'none'

/**
 * Where the block reads its rows: a public page with a binder → the public list;
 * a public page without one → nothing (the public list needs a public binder);
 * admin views (editor preview) → the members' query, as before.
 */
export function collectionBlockSource(opts: { isPublic: boolean, hasBinder: boolean }): CollectionBlockSource {
  if (!opts.isPublic) return 'team'
  return opts.hasBinder ? 'public' : 'none'
}

/** The public list the binder and the menu read, keyed by the collection name. */
export function collectionBlockPublicUrl(team: string, collection: string): string {
  return `/api/public/${team}/${collection}`
}

/**
 * The rows of a public-list response (`{ data }`, `{ items }` or a bare array —
 * the same unwrap as useNavigation), cut to the block's page size (default 10).
 */
export function collectionBlockRows(response: unknown, pageSize: number | null | undefined): any[] {
  return unwrapRows(response).slice(0, effectivePageSize(pageSize))
}

function unwrapRows(response: unknown): any[] {
  const res = response as any
  const candidates = [res?.data, res?.items, res]
  return candidates.find(Array.isArray) ?? []
}

function effectivePageSize(pageSize: number | null | undefined): number {
  return Number(pageSize) > 0 ? Number(pageSize) : 10
}

/**
 * One item's link: its binder's address + the shared item segment (#5377).
 * No binder or no address → `undefined` (no link).
 */
export function collectionBlockItemHref(
  binderAddress: string | undefined,
  binder: Pick<CollectionBinderPage, 'slugAddresses'> | null | undefined,
  item: Record<string, unknown>,
  locale: string,
): string | undefined {
  if (!binder || !binderAddress) return undefined
  return buildBinderItemPath(binderAddress, item, { locale, slugAddresses: !!binder.slugAddresses })
}

const AUTO_COLUMN_SKIP = ['id', 'teamId', 'createdAt', 'updatedAt', 'createdBy', 'updatedBy']

/**
 * The table layout's fallback columns, read from the first row: no audit keys,
 * no joined `*User` objects, no `blocks` fields (stored JSON, #5645), title first,
 * at most five.
 */
export function collectionBlockAutoColumns(
  rows: any[],
  titleField: string,
  fields?: Array<{ name: string, type: string }> | null,
): Array<{ accessorKey: string, header: string }> {
  const first = rows?.[0]
  if (!first) return []
  const blocks = blocksNames(fields)
  const keys = Object.keys(first).filter(key => isAutoColumnKey(key, blocks))
  return titleFirst(keys, titleField)
    .slice(0, 5) // Limit to first 5 fields for cleaner display
    .map(key => ({ accessorKey: key, header: columnHeader(key) }))
}

function blocksNames(fields?: Array<{ name: string, type: string }> | null): Set<string> {
  return new Set((fields ?? []).filter(f => f?.type === 'blocks').map(f => f.name))
}

function isAutoColumnKey(key: string, blocks: Set<string>): boolean {
  return !AUTO_COLUMN_SKIP.includes(key) && !key.endsWith('User') && !blocks.has(key)
}

/** Title first, so the linked cell is always shown. */
function titleFirst(keys: string[], titleField: string): string[] {
  if (!keys.includes(titleField)) return keys
  return [titleField, ...keys.filter(key => key !== titleField)]
}

function columnHeader(key: string): string {
  return key.charAt(0).toUpperCase() + key.slice(1).replace(/([A-Z])/g, ' $1')
}

/** Provided by the collection block, injected by its cards. */
export const COLLECTION_BLOCK_HREF_KEY: InjectionKey<(item: Record<string, unknown>) => string | undefined>
  = Symbol('collectionBlockHref')
