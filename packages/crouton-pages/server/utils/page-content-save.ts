/**
 * The page Save's shared core (#5108): skip languages whose text didn't change,
 * keep a version copy of each changed language (newest 20, #5053), and build the
 * History metadata + trimmed before/after (#4934, #5013). Called by the page
 * PATCH (the editor's Save) and by `savePageContentForMcp` (Claude's save_page).
 */
import { and, desc, eq, inArray } from 'drizzle-orm'
import { nanoid } from 'nanoid'
import { pagesVersions } from '../../collections/pages/server/database/schema'
import { contentByLocale, contentChanged, listPageUnsavedChanges, pickPageSettings, rowTranslations, unsavedContentLocales, type PageUnsavedChange } from '../../app/utils/page-unsaved'

// Moved to the app side so the editor's "not saved" uses the same rule (#5669)
export { contentChanged, isNonDocValue } from '../../app/utils/page-unsaved'

const LOCALE_FIELDS = ['title', 'slug', 'content', 'seoTitle', 'seoDescription'] as const
/** undefined, null and '' are the same "no value". */
const NO_VALUES: unknown[] = [undefined, null, '']
const isNoValue = (v: unknown) => NO_VALUES.includes(v)
const norm = (v: unknown) => (isNoValue(v) ? null : v)

type Fields = Record<string, any>

function fieldChanged(field: string, a: Fields, b: Fields): boolean {
  return field === 'content' ? contentChanged(a.content, b.content) : norm(a[field]) !== norm(b[field])
}

/** One language changed: added, deleted, or a field differs. */
function localeChanged(a: Fields | undefined, b: Fields | undefined): boolean {
  if (!a !== !b) return true
  return Boolean(a && b) && LOCALE_FIELDS.some(f => fieldChanged(f, a!, b!))
}

/** Languages whose saved text really differs, plus added/deleted languages (#4934). */
export function changedLocales(before: Record<string, any>, after: Record<string, any>): string[] {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(loc => localeChanged(before[loc], after[loc]))
}

/** Flat copies of the main language; `translations` carries them, so History skips them (#5013). */
const FLAT_COPIES = ['title', 'slug', 'content', 'seoTitle', 'seoDescription']
/** A new object without the flat copies. */
function activityRow(row: Record<string, unknown>): Record<string, unknown> {
  const out = { ...row }
  for (const k of FLAT_COPIES) delete out[k]
  return out
}
const EMPTY_JSON: unknown[] = ['{}', '[]']
const isEmptyValue = (v: unknown) => isNoValue(v) || EMPTY_JSON.includes(JSON.stringify(v))

/** Drops the columns empty on both sides, from both. */
function dropEmptyOnBoth(a: Record<string, unknown>, b: Record<string, unknown>): void {
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (isEmptyValue(a[k]) && isEmptyValue(b[k])) { delete a[k]; delete b[k] }
  }
}

/** History copies of before/after: no flat copies, no columns empty on both sides (#5013). */
export function trimForActivity(before: Record<string, unknown> | null, after: Record<string, unknown>) {
  const a = activityRow(after)
  if (!before) return { before: null, after: a }
  const b = activityRow(before)
  dropEmptyOnBoth(a, b)
  return { before: b, after: a }
}

export interface KeepPageVersionsInput {
  teamId: string
  pageId: string
  userId: string
  /** Stored translations before the save. */
  prev: Record<string, any>
  /** Translations after the save. */
  next: Record<string, any> | undefined
  /** The changed languages. */
  locales: string[]
}

const contentOf = (translations: Record<string, any> | undefined, loc: string): unknown => translations?.[loc]?.content
/** A copy is kept for text (not a removed language or a title-only change) that really changed. */
const versionNeeded = (before: unknown, content: unknown) => !isNoValue(content) && contentChanged(before, content)

/** Trim to the newest 20 in code: no `.limit()`/`.offset()` (SQLite needs LIMIT before OFFSET). */
async function trimVersions(db: any, teamId: string, pageId: string, loc: string): Promise<void> {
  const rows = await db.select({ id: pagesVersions.id }).from(pagesVersions)
    .where(and(eq(pagesVersions.teamId, teamId), eq(pagesVersions.pageId, pageId), eq(pagesVersions.locale, loc)))
    .orderBy(desc(pagesVersions.createdAt), desc(pagesVersions.id)) as Array<{ id: string }>
  const extra = rows.slice(20).map(r => r.id)
  if (extra.length) await db.delete(pagesVersions).where(inArray(pagesVersions.id, extra))
}

async function keepOneVersion(db: any, input: KeepPageVersionsInput, loc: string, content: unknown): Promise<string> {
  const { teamId, pageId, userId } = input
  const id = nanoid()
  await db.insert(pagesVersions).values({ id, teamId, pageId, locale: loc, content, createdAt: new Date(), createdBy: userId })
  await trimVersions(db, teamId, pageId, loc)
  return id
}

async function writeVersions(input: KeepPageVersionsInput): Promise<Record<string, string> | undefined> {
  const db = useDB() as any
  const out: Record<string, string> = {}
  const due = input.locales.filter(loc => versionNeeded(contentOf(input.prev, loc), contentOf(input.next, loc)))
  for (const loc of due) out[loc] = await keepOneVersion(db, input, loc, contentOf(input.next, loc))
  return Object.keys(out).length ? out : undefined
}

/**
 * Keep a copy of each language whose text changed, newest 20 per page per language (#5053).
 * Guarded: a failed copy never fails the save; it only leaves `versions` out of History.
 */
export async function keepPageVersions(input: KeepPageVersionsInput): Promise<Record<string, string> | undefined> {
  try {
    return await writeVersions(input)
  }
  catch (err) {
    console.error('[pages-pages] Version write failed:', err)
    return undefined
  }
}

export interface PageActivityMetadataInput {
  /** Stored translations, the fallback when `next` is undefined. */
  prev: Record<string, any> | undefined
  /** Translations after the save, when the save sent any. */
  next: Record<string, any> | undefined
  /** The changed languages, when any. */
  locales: string[] | undefined
  defaultLocale: string
  result: unknown
  before: unknown
  versions: Record<string, string> | undefined
}

const titleOf = (x: unknown) => (x as { title?: string } | null | undefined)?.title

/** The page name History shows (#5013): the changed language's title, else the default's, else any, else the row's. */
function pageTitle(src: Record<string, any>, input: PageActivityMetadataInput): string | undefined {
  const single = input.locales?.length === 1 ? src[input.locales[0]!] : undefined
  return [single, src[input.defaultLocale], ...Object.values(src), input.result, input.before].map(titleOf).find(Boolean)
}

/** The object without its empty ('' / undefined / null) values. */
function compact<T extends Record<string, unknown>>(obj: T): Partial<T> {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => Boolean(v))) as Partial<T>
}

const isRecord = (x: unknown): x is Record<string, any> => !!x && typeof x === 'object'

/**
 * The fields this save changed in the stored page, in the unsaved card's order and shape (#5798):
 * the row before vs the saved row, a flat row filed under the default language first.
 * undefined when nothing changed or there is no row from before.
 */
function pageActivityFields(before: unknown, after: unknown, defaultLocale: string): PageUnsavedChange[] | undefined {
  if (!isRecord(before) || !isRecord(after)) return undefined
  const prev = { ...before, translations: rowTranslations(before, defaultLocale) }
  const next = { ...after, translations: rowTranslations(after, defaultLocale) }
  const contentLocales = unsavedContentLocales({ coEditing: false, live: null, editingLocale: defaultLocale, translations: next.translations, saved: contentByLocale(prev.translations) })
  const fields = listPageUnsavedChanges(next, pickPageSettings(prev), false, defaultLocale, null, contentLocales)
  return fields.length ? fields : undefined
}

/** A type, not an interface, so it stays assignable to the hook's `Record<string, unknown>`. */
export type PageActivityMetadata = {
  itemTitle?: string
  locales?: string[]
  versions?: Record<string, string>
  /** The fields the save changed (#5798). */
  fields?: PageUnsavedChange[]
}

/** History metadata for one save: the page name, the changed languages, their version copies and the changed fields (#5013, #5053, #5798). */
export function pageActivityMetadata(input: PageActivityMetadataInput): PageActivityMetadata {
  const src: Record<string, any> = input.next ?? input.prev ?? {}
  let fields: PageUnsavedChange[] | undefined
  try {
    fields = pageActivityFields(input.before, input.result, input.defaultLocale)
  }
  catch (err) {
    console.error('[pages-pages] History fields failed:', err)
  }
  return compact({ itemTitle: pageTitle(src, input), locales: input.locales, versions: input.versions, fields })
}
