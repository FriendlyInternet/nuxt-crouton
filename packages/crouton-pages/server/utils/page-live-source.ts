/**
 * Page data for the MCP pages tools (#3982, #4193).
 *
 * Every query is scoped by `teamId` — a page id from another team reads as
 * not found. The reads only SELECT: the edit tools change the live collab room
 * and the owner saves. Five writes: `createPageForMcp` inserts a NEW page as a
 * draft, `setHomePageForMcp` (#4613) renumbers the team's top-level page
 * `order` only, `updatePageSettingsForMcp` (#4194) changes settings and
 * per-locale title / slug / SEO, `movePageForMcp` (#4194) changes parent /
 * order (with the subtree's path / depth), and `savePageContentForMcp` (#5108)
 * saves the live text of the given languages (`translations[locale].content`,
 * plus the main language's flat `content`) with version copies and History
 * metadata. None publishes or deletes; only `savePageContentForMcp` changes a
 * page's content.
 */
import { and, eq } from 'drizzle-orm'
import { nanoid } from 'nanoid'
import { pagesPages } from '../../collections/pages/server/database/schema'
import { createPagesPage, reorderSiblingsPagesPages, updatePagesPage, updatePositionPagesPage } from '../../collections/pages/server/database/queries'
import { contentChanged, isNonDocValue, keepPageVersions, pageActivityMetadata, trimForActivity } from './page-content-save'

type Translations = Record<string, { title?: string, slug?: string, content?: unknown, [key: string]: unknown } | undefined>

export interface McpPageSummary {
  id: string
  pageType: string
  status: string
  parentId: string | null
  translations: Record<string, { title: string, slug: string }>
}

export interface McpStoredPageContent {
  id: string
  locale: string
  /** The saved TipTap doc for that locale, or null when it has none. */
  content: unknown | null
  /** Only when the stored text is not in the editor format (stored HTML / plain text, #5697). */
  unreadable?: true
  /** Only when the stored text is not in the editor format: that text as stored (#5697). */
  text?: string
}

function parseContent(content: unknown): unknown | null {
  if (content === null || content === undefined || content === '') return null
  if (typeof content !== 'string') return content
  try {
    return JSON.parse(content)
  } catch {
    return null
  }
}

/** The team's pages with their per-locale title and slug. */
export async function listTeamPagesForMcp(teamId: string): Promise<McpPageSummary[]> {
  const db = useDB()
  const rows = await (db as any)
    .select({
      id: pagesPages.id,
      pageType: pagesPages.pageType,
      status: pagesPages.status,
      parentId: pagesPages.parentId,
      title: pagesPages.title,
      slug: pagesPages.slug,
      translations: pagesPages.translations
    })
    .from(pagesPages)
    .where(eq(pagesPages.teamId, teamId))

  return (rows as SummaryRow[]).map(toSummary)
}

interface SummaryRow {
  id: string
  pageType: string
  status: string
  parentId: string | null
  title: string
  slug: string
  translations: Translations | null
}

function toSummary(row: SummaryRow): McpPageSummary {
  const translations: Record<string, { title: string, slug: string }> = {}
  for (const [locale, t] of Object.entries(row.translations ?? {})) {
    translations[locale] = { title: t?.title || row.title, slug: t?.slug || row.slug }
  }
  return { id: row.id, pageType: row.pageType, status: row.status, parentId: row.parentId ?? null, translations }
}

/**
 * The saved content of one locale of one of the team's pages, or `null` when
 * the page does not exist in THIS team.
 */
export async function getStoredPageContentForMcp(
  teamId: string,
  pageId: string,
  locale: string
): Promise<McpStoredPageContent | null> {
  const db = useDB()
  const rows = await (db as any)
    .select({ id: pagesPages.id, translations: pagesPages.translations })
    .from(pagesPages)
    .where(and(eq(pagesPages.id, pageId), eq(pagesPages.teamId, teamId)))
    .limit(1)

  const row = (rows as Array<{ id: string, translations: Translations | null }>)[0]
  if (!row) return null
  return storedContent(row.id, locale, row.translations?.[locale]?.content)
}

/** HTML and "no text" both parse to null; callers that put the text back must tell them apart (#5697). */
function storedContent(id: string, locale: string, raw: unknown): McpStoredPageContent {
  const stored = { id, locale, content: parseContent(raw) }
  if (!isNonDocValue(raw)) return stored
  return { ...stored, unreadable: true, text: asText(raw) }
}

const asText = (raw: unknown): string => (typeof raw === 'string' ? raw : JSON.stringify(raw))

/** Every page setting a person can give a new page in the admin, except publishing. */
export interface McpCreatePageSettings {
  pageType?: string
  visibility?: string
  showInNavigation?: boolean
  layout?: string
  seoTitle?: string
  seoDescription?: string
  ogImage?: string
  robots?: string
  config?: Record<string, unknown>
}

export interface McpCreatePageInput extends McpCreatePageSettings {
  locale: string
  title: string
  slug: string
  parentId?: string
  /** TipTap block nodes; stored as `{ type: 'doc', content: blocks }`. */
  blocks?: unknown[]
}

export type McpCreatePageError = 'parent_not_found' | 'slug_taken'

/**
 * Insert a NEW page in the team as a draft (#4193). Always `status: 'draft'` and
 * `publishedAt: null` whatever the input carries — the column default would
 * otherwise set `publishedAt` to now. Refuses, writing nothing, when `parentId`
 * is not a page of THIS team, or when the slug is already used in the team (the
 * database's unique (teamId, slug) index). Path/depth follow the create endpoint.
 */
interface ParentRow { id: string, path: string, depth: number }

/** The parent page IN THIS team, or undefined. */
async function findTeamParent(teamId: string, parentId: string): Promise<ParentRow | undefined> {
  const rows = await (useDB() as any)
    .select({ id: pagesPages.id, path: pagesPages.path, depth: pagesPages.depth })
    .from(pagesPages)
    .where(and(eq(pagesPages.id, parentId), eq(pagesPages.teamId, teamId)))
    .limit(1)
  return (rows as ParentRow[])[0]
}

/** The database's unique (teamId, slug) rule, checked before the insert. */
async function slugTaken(teamId: string, slug: string): Promise<boolean> {
  const rows = await (useDB() as any)
    .select({ id: pagesPages.id })
    .from(pagesPages)
    .where(and(eq(pagesPages.teamId, teamId), eq(pagesPages.slug, slug)))
    .limit(1)
  return (rows as unknown[]).length > 0
}

/** Path/depth as the create endpoint computes them. */
function placement(id: string, parent: ParentRow | undefined) {
  if (!parent) return { parentId: null, path: `/${id}/`, depth: 0 }
  return { parentId: parent.id, path: `${parent.path}${id}/`, depth: (parent.depth || 0) + 1 }
}

/** The object without its undefined values, so defaults are not overwritten by them. */
function defined<T extends Record<string, unknown>>(obj: T): Partial<T> {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as Partial<T>
}

const SETTING_DEFAULTS = { config: {}, pageType: 'pages:regular', visibility: 'public' }

/** The row to insert: defaults, then the settings, then the fields no setting may override. */
function draftRow(id: string, teamId: string, userId: string, input: McpCreatePageInput, parent: ParentRow | undefined) {
  const { locale, title, slug, parentId: _parentId, blocks, ...settings } = input
  const content = JSON.stringify({ type: 'doc', content: blocks ?? [] })
  const seo = defined({ seoTitle: settings.seoTitle, seoDescription: settings.seoDescription })
  return {
    ...SETTING_DEFAULTS,
    ...defined(settings as Record<string, unknown>),
    // Never published, whatever the settings carry (Rule C, #4193)
    status: 'draft',
    publishedAt: null,
    id,
    ...placement(id, parent),
    title,
    slug,
    content,
    translations: { [locale]: { title, slug, content, ...seo } },
    teamId,
    owner: userId,
    createdBy: userId,
    updatedBy: userId
  }
}

export async function createPageForMcp(
  teamId: string,
  userId: string,
  input: McpCreatePageInput
): Promise<{ data: { pageId: string } | null, error: McpCreatePageError | null }> {
  const parent = await resolveParent(teamId, input.parentId)
  if (parent === null) return { data: null, error: 'parent_not_found' }
  if (await slugTaken(teamId, input.slug)) return { data: null, error: 'slug_taken' }

  const id = nanoid()
  await createPagesPage(draftRow(id, teamId, userId, input, parent) as any)
  return { data: { pageId: id }, error: null }
}

export type McpSetHomePageError = 'page_not_found' | 'not_root'

interface OrderRow { id: string, depth: number, order: number | null, status: string, createdAt: unknown }

function timeOf(value: unknown): number {
  if (value instanceof Date) return value.getTime()
  if (typeof value === 'number') return value
  if (typeof value === 'string') return Date.parse(value) || 0
  return 0
}

/**
 * Make one of the team's top-level pages its home page (#4613). The home page is
 * the published top-level page with the lowest `order` (`fetchHomepage`), so this
 * gives the page order 0 and the other top-level pages 1..n in their current
 * (order, createdAt) order. Writes only `order`, through the collection's own
 * reorder query — never `status`, so a draft stays a draft. Refuses, writing
 * nothing, a page that is not in this team (`page_not_found`) or not top-level
 * (`not_root`).
 */
export async function setHomePageForMcp(
  teamId: string,
  pageId: string
): Promise<{ data: { pageId: string, status: string, previousOrder: number, wasHome: boolean } | null, error: McpSetHomePageError | null }> {
  const rows = await (useDB() as any)
    .select({ id: pagesPages.id, depth: pagesPages.depth, order: pagesPages.order, status: pagesPages.status, createdAt: pagesPages.createdAt })
    .from(pagesPages)
    .where(eq(pagesPages.teamId, teamId)) as OrderRow[]

  const page = rows.find(r => r.id === pageId)
  if (!page) return { data: null, error: 'page_not_found' }
  if ((page.depth || 0) !== 0) return { data: null, error: 'not_root' }

  const others = otherTopLevel(rows, pageId)
  const updates = [{ id: pageId, order: 0 }, ...others.map((r, i) => ({ id: r.id, order: i + 1 }))]
  await reorderSiblingsPagesPages(teamId, updates, undefined, { seesAll: true })
  return { data: { pageId, status: page.status, ...homeState(page, others) }, error: null }
}

/** The other top-level pages in their (order, createdAt) order. */
function otherTopLevel(rows: OrderRow[], pageId: string): OrderRow[] {
  return rows
    .filter(r => (r.depth || 0) === 0 && r.id !== pageId)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || timeOf(a.createdAt) - timeOf(b.createdAt))
}

/** Already home = alone at order 0 (a tie at 0 is not home yet) — Activité records nothing then (#4843). */
function homeState(page: OrderRow, others: OrderRow[]): { previousOrder: number, wasHome: boolean } {
  const previousOrder = page.order ?? 0
  return { previousOrder, wasHome: previousOrder === 0 && others.every(r => (r.order ?? 0) > 0) }
}

/** Per-locale fields `updatePageSettingsForMcp` may change (never `content`). */
export interface McpTranslationPatch {
  title?: string
  slug?: string
  seoTitle?: string
  seoDescription?: string
}

export interface McpUpdatePageSettingsInput extends McpCreatePageSettings {
  translations?: Record<string, McpTranslationPatch>
}

export type McpUpdatePageSettingsError = 'page_not_found' | 'slug_taken'

interface SettingsRow {
  id: string
  status: string
  parentId: string | null
  slug: string
  title?: string | null
  config: Record<string, unknown> | null
  translations: Translations | null
  pageType?: unknown
  visibility?: unknown
  showInNavigation?: unknown
  layout?: unknown
  seoTitle?: unknown
  seoDescription?: unknown
  ogImage?: unknown
  robots?: unknown
}

/** Only these columns may be written as settings — never status, publishedAt, content or placement. */
const SETTING_COLUMNS = ['pageType', 'visibility', 'showInNavigation', 'layout', 'seoTitle', 'seoDescription', 'ogImage', 'robots'] as const
const TRANSLATION_FIELDS = ['title', 'slug', 'seoTitle', 'seoDescription'] as const

function pick<K extends string>(obj: Record<string, unknown> | undefined, keys: readonly K[]): Partial<Record<K, unknown>> {
  return defined(Object.fromEntries(keys.map(k => [k, obj?.[k]])) as Record<K, unknown>)
}

/**
 * Change one of the team's pages' settings and per-locale title / slug / SEO
 * (#4194). `config` is shallow-merged into the stored config; each locale patch is
 * merged into its stored translation (keeping `content`), like the PATCH endpoint.
 * Top-level `seoTitle` / `seoDescription` also go into the primary locale (the
 * first stored translation — the editor's rule), whose title / slug also feed the
 * flat columns. Refuses, writing nothing, a page not in this team
 * (`page_not_found`) or a slug a sibling already uses in that locale, or another
 * page's flat slug (`slug_taken`). Never writes status, publishedAt, content,
 * parentId, path, depth or order, whatever the input carries.
 */
export async function updatePageSettingsForMcp(
  teamId: string,
  userId: string,
  pageId: string,
  input: McpUpdatePageSettingsInput
): Promise<{
  data: { pageId: string, status: string, before: Record<string, unknown>, after: Record<string, unknown> } | null
  error: McpUpdatePageSettingsError | null
  slug?: { locale: string, slug: string }
}> {
  const rows = await teamSettingsRows(teamId)
  const page = rows.find(r => r.id === pageId)
  if (!page) return { data: null, error: 'page_not_found' }

  const stored = page.translations ?? {}
  const own = translationPatches(input)
  const primary = primaryLocale(stored, own)
  const patches = withTopLevelSeo(own, primary, input)
  // Slug clashes, all checked before any write
  const clash = findSlugClash(page, rows, primary, patches)
  if (clash) return { data: null, error: 'slug_taken', slug: clash }

  const updates = { ...settingColumns(page, input), ...translationUpdates(stored, patches, primary) }
  await updatePagesPage(pageId, teamId, userId, updates as any, { seesAll: true })
  return { data: { pageId, status: page.status, ...settingsChange(page, updates, patches) }, error: null }
}

type Patches = Record<string, Partial<Record<string, unknown>>>

export interface McpSavePageContentResult {
  pageId: string
  /** The languages written; empty when every given text equals the saved text. */
  saved: string[]
  before: Record<string, unknown> | null
  after: Record<string, unknown> | null
  /** History metadata: `itemTitle`, `locales`, `versions` (as the editor's Save records). */
  metadata: { itemTitle?: string, locales?: string[], versions?: Record<string, string> }
}

/**
 * Save the live text of one or more languages of one of the team's pages (#5108),
 * as the editor's Save does for content: languages whose text equals the saved
 * text are skipped; the rest get `translations[locale].content` (other keys and
 * languages kept) and, for the main language (first stored translation), the
 * flat `content` column. Then a version copy per saved language and the History
 * metadata. Refuses a page not in this team (`page_not_found`). Never writes
 * status, publishedAt, slug, title, config, parent or order.
 */
export async function savePageContentForMcp(
  teamId: string,
  userId: string,
  pageId: string,
  contents: Record<string, unknown>
): Promise<{ data: McpSavePageContentResult | null, error: 'page_not_found' | null }> {
  const row = await teamPageRow(teamId, pageId)
  if (!row) return { data: null, error: 'page_not_found' }

  const stored: Translations = row.translations ?? {}
  const next = changedContents(stored, contents)
  const saved = Object.keys(next)
  if (!saved.length) return { data: { pageId, saved: [], before: null, after: null, metadata: {} }, error: null }

  const { merged, updates } = contentUpdates(stored, next)
  const result = await updatePagesPage(pageId, teamId, userId, updates as any, { seesAll: true }) as Record<string, unknown>

  const versions = await keepPageVersions({ teamId, pageId, userId, prev: stored, next: merged, locales: saved })
  const metadata = pageActivityMetadata({ prev: stored, next: merged, locales: saved, defaultLocale: siteDefaultLocale(), result, before: row, versions })
  const { before, after } = trimForActivity(row, result)
  return { data: { pageId, saved, before, after, metadata }, error: null }
}

/** The full row of one of the team's pages, or undefined. */
async function teamPageRow(teamId: string, pageId: string): Promise<Record<string, any> | undefined> {
  const rows = await (useDB() as any)
    .select()
    .from(pagesPages)
    .where(and(eq(pagesPages.id, pageId), eq(pagesPages.teamId, teamId))) as Array<Record<string, any>>
  return rows[0]
}

/** Each language's doc as stored JSON, only where it differs from the saved text. */
function changedContents(stored: Translations, contents: Record<string, unknown>): Record<string, string> {
  const texts = Object.entries(contents).map(([locale, doc]) => [locale, JSON.stringify(doc)] as const)
  return Object.fromEntries(texts.filter(([locale, text]) => contentChanged(stored[locale]?.content, text)))
}

/** The merged translations, plus the main language's flat `content` when it is among the saved ones. */
function contentUpdates(stored: Translations, next: Record<string, string>): { merged: Translations, updates: Record<string, unknown> } {
  const merged: Translations = { ...stored }
  for (const [locale, content] of Object.entries(next)) merged[locale] = { ...stored[locale], content }
  const primary = Object.keys(stored)[0] ?? Object.keys(next)[0]!
  const flat = primary in next ? { content: next[primary] } : {}
  return { merged, updates: { translations: merged, ...flat } }
}

function siteDefaultLocale(): string {
  return (useRuntimeConfig() as { croutonI18n?: { defaultLocale?: string } }).croutonI18n?.defaultLocale || 'en'
}

/**
 * What the write changed, for Activité (#4843): each written column's old → new
 * value, and per locale only the given fields (`translations.<locale>`), so the
 * stored `content` never goes in.
 */
function settingsChange(page: SettingsRow, updates: Record<string, unknown>, patches: Patches): { before: Record<string, unknown>, after: Record<string, unknown> } {
  const columns = Object.keys(updates).filter(key => key !== 'translations')
  const row = page as unknown as Record<string, unknown>
  const before: Record<string, unknown> = Object.fromEntries(columns.map(key => [key, row[key] ?? null]))
  const after: Record<string, unknown> = Object.fromEntries(columns.map(key => [key, updates[key]]))
  const stored = page.translations ?? {}
  for (const [locale, patch] of Object.entries(patches)) {
    before[`translations.${locale}`] = pick(stored[locale] as Record<string, unknown> | undefined, Object.keys(patch))
    after[`translations.${locale}`] = patch
  }
  return { before, after }
}

async function teamSettingsRows(teamId: string): Promise<SettingsRow[]> {
  return await (useDB() as any)
    .select({
      id: pagesPages.id,
      status: pagesPages.status,
      parentId: pagesPages.parentId,
      slug: pagesPages.slug,
      title: pagesPages.title,
      config: pagesPages.config,
      translations: pagesPages.translations,
      pageType: pagesPages.pageType,
      visibility: pagesPages.visibility,
      showInNavigation: pagesPages.showInNavigation,
      layout: pagesPages.layout,
      seoTitle: pagesPages.seoTitle,
      seoDescription: pagesPages.seoDescription,
      ogImage: pagesPages.ogImage,
      robots: pagesPages.robots
    })
    .from(pagesPages)
    .where(eq(pagesPages.teamId, teamId))
}

/** The setting columns given, with `config` shallow-merged into the stored one. */
function settingColumns(page: SettingsRow, input: McpUpdatePageSettingsInput): Record<string, unknown> {
  const updates: Record<string, unknown> = pick(input as Record<string, unknown>, SETTING_COLUMNS)
  if (input.config) updates.config = { ...page.config, ...input.config }
  return updates
}

/** Each locale's given title / slug / SEO; locales with nothing given are dropped. */
function translationPatches(input: McpUpdatePageSettingsInput): Patches {
  const entries = Object.entries(input.translations ?? {})
    .map(([locale, patch]) => [locale, pick(patch as Record<string, unknown>, TRANSLATION_FIELDS)] as const)
    .filter(([, fields]) => Object.keys(fields).length > 0)
  return Object.fromEntries(entries)
}

/** The first stored translation (the editor's rule for the flat columns). */
function primaryLocale(stored: Translations, patches: Patches): string | undefined {
  return Object.keys(stored)[0] ?? Object.keys(patches)[0]
}

/** Top-level seoTitle / seoDescription also go into the primary locale (an explicit locale patch wins). */
function withTopLevelSeo(patches: Patches, primary: string | undefined, input: McpUpdatePageSettingsInput): Patches {
  const seo = pick(input as Record<string, unknown>, ['seoTitle', 'seoDescription'])
  if (!primary || !Object.keys(seo).length) return patches
  return { ...patches, [primary]: { ...seo, ...patches[primary] } }
}

function sameParent(a: SettingsRow, b: SettingsRow): boolean {
  return (a.parentId ?? null) === (b.parentId ?? null)
}

function localeSlug(row: SettingsRow, locale: string): unknown {
  return row.translations?.[locale]?.slug
}

/** A sibling uses the slug in that locale, or (primary locale) another page uses it as its flat slug. */
function slugClash(page: SettingsRow, others: SettingsRow[], primary: string | undefined, locale: string, slug: string): boolean {
  if (others.some(r => sameParent(r, page) && localeSlug(r, locale) === slug)) return true
  return locale === primary && slug !== page.slug && others.some(r => r.slug === slug)
}

function findSlugClash(page: SettingsRow, rows: SettingsRow[], primary: string | undefined, patches: Patches): { locale: string, slug: string } | undefined {
  const others = rows.filter(r => r.id !== page.id)
  for (const [locale, patch] of Object.entries(patches)) {
    const slug = patch.slug as string | undefined
    if (slug && slugClash(page, others, primary, locale, slug)) return { locale, slug }
  }
  return undefined
}

/** Each patch merged into its stored translation (keeping `content`), plus the primary's flat title / slug. */
function translationUpdates(stored: Translations, patches: Patches, primary: string | undefined): Record<string, unknown> {
  if (!Object.keys(patches).length) return {}
  const merged: Translations = { ...stored }
  for (const [locale, patch] of Object.entries(patches)) merged[locale] = { ...stored[locale], ...patch }
  return { translations: merged, ...pick(patches[primary ?? ''], ['title', 'slug']) }
}

export type McpMovePageError = 'page_not_found' | 'parent_not_found' | 'into_own_subpage'

interface TreeRow { id: string, parentId: string | null, path: string, depth: number, order: number | null, createdAt: unknown }

/**
 * Move one of the team's pages (with its subpages) under another page of the team
 * or to the top level (`parentId` null), at `order` among its new siblings
 * (#4194). The collection's own move rewrites the page's and its subtree's path /
 * depth; then the new siblings are renumbered 0..n with the page at
 * `min(order, siblings)`. Refuses, writing nothing, a page or parent not in this
 * team, or a parent that is the page itself or one of its subpages. Never writes
 * status, so a draft stays a draft.
 */
export async function movePageForMcp(
  teamId: string,
  userId: string,
  pageId: string,
  parentId: string | null,
  order: number
): Promise<{
  data: { pageId: string, parentId: string | null, order: number, previousParentId: string | null, previousOrder: number } | null
  error: McpMovePageError | null
}> {
  const rows = await teamTreeRows(teamId)
  const error = moveRefusal(rows, pageId, parentId)
  if (error) return { data: null, error }

  const ordered = newSiblingOrder(rows, pageId, parentId, order)
  const at = ordered.indexOf(pageId)
  await updatePositionPagesPage(teamId, pageId, parentId, at, userId, { seesAll: true })
  await reorderSiblingsPagesPages(teamId, ordered.map((id, i) => ({ id, order: i })), undefined, { seesAll: true })
  return { data: { pageId, parentId, order: at, ...previousPlace(rows, pageId) }, error: null }
}

/** Where the page was before the move (#4843); `moveRefusal` already found it. */
function previousPlace(rows: TreeRow[], pageId: string): { previousParentId: string | null, previousOrder: number } {
  const page = rows.find(r => r.id === pageId) as TreeRow
  return { previousParentId: page.parentId ?? null, previousOrder: page.order ?? 0 }
}

async function teamTreeRows(teamId: string): Promise<TreeRow[]> {
  return await (useDB() as any)
    .select({ id: pagesPages.id, parentId: pagesPages.parentId, path: pagesPages.path, depth: pagesPages.depth, order: pagesPages.order, createdAt: pagesPages.createdAt })
    .from(pagesPages)
    .where(eq(pagesPages.teamId, teamId))
}

/** All move refusals, checked before any write; null = the move is fine. */
function moveRefusal(rows: TreeRow[], pageId: string, parentId: string | null): McpMovePageError | null {
  const page = rows.find(r => r.id === pageId)
  if (!page) return 'page_not_found'
  return parentRefusal(page, rows.find(r => r.id === parentId), parentId)
}

/** The parent must be in this team and not the page itself or one of its subpages (their paths start with the page's). */
function parentRefusal(page: TreeRow, parent: TreeRow | undefined, parentId: string | null): McpMovePageError | null {
  if (!parentId) return null
  if (!parent) return 'parent_not_found'
  return parent.path.startsWith(page.path) ? 'into_own_subpage' : null
}

function byOrderThenCreated(a: TreeRow, b: TreeRow): number {
  return (a.order ?? 0) - (b.order ?? 0) || timeOf(a.createdAt) - timeOf(b.createdAt)
}

/** The new siblings' ids in their (order, createdAt) order with the page inserted at `min(order, count)`. */
function newSiblingOrder(rows: TreeRow[], pageId: string, parentId: string | null, order: number): string[] {
  const siblings = rows
    .filter(r => r.id !== pageId && (r.parentId ?? null) === parentId)
    .sort(byOrderThenCreated)
    .map(r => r.id)
  const at = Math.min(Math.max(0, order), siblings.length)
  return [...siblings.slice(0, at), pageId, ...siblings.slice(at)]
}

/** undefined = top level (no parentId) · null = parentId is not a page of this team. */
async function resolveParent(teamId: string, parentId: string | undefined): Promise<ParentRow | null | undefined> {
  if (!parentId) return undefined
  return (await findTeamParent(teamId, parentId)) ?? null
}
