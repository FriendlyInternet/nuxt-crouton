// Team-based endpoint - requires @fyit/crouton-auth package
// requireCan('pages:edit') handles team resolution, membership and the action check (#4711)
import { eq, and, desc, inArray } from 'drizzle-orm'
import { nanoid } from 'nanoid'
import { useNitroApp } from 'nitropack/runtime'
import { pagesPages, pagesVersions } from '../../../../database/schema'
import { updatePagesPage, getPagesPagesByIds } from '../../../../database/queries'
import { requireCan } from '@fyit/crouton-auth/server/utils/team-auth'
import { isLiveContentUnsaved } from '../../../../../../../app/utils/page-unsaved'
import { z } from 'zod'

const bodySchema = z.object({
  pageType: z.string().min(1, 'pageType is required'),
  config: z.record(z.string(), z.any()).nullish(),
  status: z.string().min(1, 'status is required'),
  visibility: z.string().min(1, 'visibility is required'),
  publishedAt: z.coerce.date().nullish(),
  showInNavigation: z.boolean().nullish(),
  layout: z.string().nullish(),
  ogImage: z.string().nullish(),
  robots: z.string().nullish(),
  title: z.string().nullish(),
  slug: z.string().nullish(),
  content: z.string().nullish(),
  seoTitle: z.string().nullish(),
  seoDescription: z.string().nullish(),
  parentId: z.string().nullable().optional(),
  translations: z.record(
    z.string(),
    z.object({
      title: z.string().min(1, 'Title is required').optional(),
      slug: z.string().min(1, 'Slug is required').optional(),
      content: z.string().nullish(),
      seoTitle: z.string().nullish(),
      seoDescription: z.string().nullish()
    }).nullable()
  ),
  // Transient hint: which locale the translation patch targets (not a column)
  locale: z.string().optional()
}).partial().strip()

const LOCALE_FIELDS = ['title', 'slug', 'content', 'seoTitle', 'seoDescription'] as const
// undefined, null and '' are the same "no value"
const norm = (v: unknown) => (v === undefined || v === null || v === '') ? null : v
/** True for content that is not a TipTap doc (plain text, a non-doc JSON); false for no value or a doc (#5013). */
export function isNonDocValue(v: unknown): boolean {
  if (v === undefined || v === null || v === '') return false
  let parsed: unknown = v
  if (typeof v === 'string') {
    try { parsed = JSON.parse(v) }
    catch { return true }
  }
  return !(parsed && typeof parsed === 'object' && (parsed as any).type === 'doc')
}

/** Content compared by meaning, so the live doc's spelling doesn't count; non-doc text falls back to a plain compare (#5013). */
function contentChanged(a: unknown, b: unknown): boolean {
  if (isNonDocValue(a) || isNonDocValue(b)) return norm(a) !== norm(b)
  return isLiveContentUnsaved(b, a)
}

/** Languages whose saved text really differs, plus added/deleted languages (#4934). */
export function changedLocales(before: Record<string, any>, after: Record<string, any>): string[] {
  const out: string[] = []
  for (const loc of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const a = before[loc], b = after[loc]
    if (!a !== !b) out.push(loc) // added or deleted
    else if (a && b && LOCALE_FIELDS.some(f => f === 'content'
      ? contentChanged(a.content, b.content)
      : norm(a[f]) !== norm(b[f]))) out.push(loc)
  }
  return out
}

/** Flat copies of the main language; `translations` carries them, so History skips them (#5013). */
const FLAT_COPIES = ['title', 'slug', 'content', 'seoTitle', 'seoDescription']
/** A new object without the flat copies. */
function activityRow(row: Record<string, unknown>): Record<string, unknown> {
  const out = { ...row }
  for (const k of FLAT_COPIES) delete out[k]
  return out
}
const isEmptyValue = (v: unknown) => v === undefined || v === null || v === ''
  || (typeof v === 'object' && (JSON.stringify(v) === '{}' || JSON.stringify(v) === '[]'))
/** History copies of before/after: no flat copies, no columns empty on both sides (#5013). */
function trimForActivity(before: Record<string, unknown> | null, after: Record<string, unknown>) {
  const a = activityRow(after)
  if (!before) return { before: null, after: a }
  const b = activityRow(before)
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (isEmptyValue(a[k]) && isEmptyValue(b[k])) { delete a[k]; delete b[k] }
  }
  return { before: b, after: a }
}

export default defineEventHandler(async (event) => {
  const timing = useServerTiming(event)

  const { pageId } = getRouterParams(event)
  if (!pageId) {
    throw createError({ status: 400, statusText: 'Missing page ID' })
  }

  const authTimer = timing.start('auth')
  const { team, user } = await requireCan(event, 'pages:edit')
  authTimer.end()

  const body = await readValidatedBody(event, bodySchema.parse)
  // Read at runtime: this collection ships from the package (#2278)
  const defaultLocale = useRuntimeConfig(event).croutonI18n?.defaultLocale || 'en'

  // Merge translations into the existing record (partial-locale PATCH, #1414):
  // each sent locale patches per-field; a null locale entry deletes that
  // locale; omitted locales and fields stay untouched. The default-locale
  // invariant is enforced on the merged result, not the wire payload.
  let locales: string[] | undefined
  let prevTranslations: Record<string, any> = {}
  let changedLocs: string[] = []
  if (body.translations) {
    const [existing] = await getPagesPagesByIds(team.id, [pageId]) as any[]
    const merged: Record<string, any> = { ...(existing?.translations ?? {}) }
    for (const [loc, patch] of Object.entries(body.translations)) {
      if (patch === null) {
        delete merged[loc]
      } else {
        merged[loc] = { ...merged[loc], ...patch }
      }
    }
    if (!(merged[defaultLocale]?.title && merged[defaultLocale]?.slug)) {
      throw createError({
        status: 400,
        statusText: `Translations for title, slug (${defaultLocale}) are required`
      })
    }
    prevTranslations = existing?.translations ?? {}
    const changed = changedLocales(prevTranslations, merged)
    changedLocs = changed
    if (changed.length) locales = changed
    body.translations = merged
  }

  // Only include fields that were actually sent in the request
  const updates: Record<string, any> = {}
  for (const [key, value] of Object.entries(body)) {
    if (key === 'locale') continue // transient translation hint, not a column
    if (value !== undefined) {
      updates[key] = value
    }
  }

  // The plain row before the save, for the Activité entry (#4785) — separate from the locale-merge read
  // above, which joins in people. A failed read never blocks the save.
  let before: Record<string, unknown> | null = null
  try {
    [before = null] = await (useDB() as any).select().from(pagesPages)
      .where(and(eq(pagesPages.id, pageId), eq(pagesPages.teamId, team.id)))
  }
  catch { before = null }

  const dbTimer = timing.start('db')
  const result = await updatePagesPage(pageId, team.id, user.id, updates, { seesAll: true })
  dbTimer.end()

  // Keep a copy of each language whose text changed, newest 20 per page per language (#5053).
  // Guarded: a failed copy never fails the save; it only leaves `versions` out of History.
  let versions: Record<string, string> | undefined
  try {
    const db = useDB() as any
    const out: Record<string, string> = {}
    for (const loc of changedLocs) {
      const next = (body.translations as any)?.[loc]?.content
      if (next === undefined || next === null || next === '') continue // removed language, or title only
      if (!contentChanged(prevTranslations[loc]?.content, next)) continue
      const id = nanoid()
      await db.insert(pagesVersions).values({ id, teamId: team.id, pageId, locale: loc, content: next, createdAt: new Date(), createdBy: user.id })
      out[loc] = id
      // Trim to the newest 20 in code: no `.limit()`/`.offset()` (SQLite needs LIMIT before OFFSET)
      const rows = await db.select({ id: pagesVersions.id }).from(pagesVersions)
        .where(and(eq(pagesVersions.teamId, team.id), eq(pagesVersions.pageId, pageId), eq(pagesVersions.locale, loc)))
        .orderBy(desc(pagesVersions.createdAt), desc(pagesVersions.id)) as Array<{ id: string }>
      const extra = rows.slice(20).map(r => r.id)
      if (extra.length) await db.delete(pagesVersions).where(inArray(pagesVersions.id, extra))
    }
    if (Object.keys(out).length) versions = out
  }
  catch (err) {
    console.error('[pages-pages] Version write failed:', err)
    versions = undefined
  }

  // One Activité `update` with before/after; awaited and guarded: a hook failure never fails the save (#4785)
  try {
    // The page name History shows (#5013): the changed language's title, else the default's, else any
    const src: Record<string, any> = (body.translations ?? (before as any)?.translations ?? {}) as Record<string, any>
    const itemTitle = (locales?.length === 1 && src[locales[0]!]?.title)
      || src[defaultLocale]?.title
      || Object.values(src).find((t: any) => t?.title)?.title
      || (result as any)?.title
      || (before as any)?.title
    const trimmed = trimForActivity(before, result as Record<string, unknown>)
    await useNitroApp().hooks.callHook('crouton:activity', {
      event, teamId: team.id, operation: 'update', collection: 'pagesPages',
      itemId: pageId, before: before && trimmed.before, after: trimmed.after, source: 'crouton-pages',
      metadata: { ...(itemTitle ? { itemTitle } : {}), ...(locales ? { locales } : {}), ...(versions ? { versions } : {}) },
    })
  }
  catch (err) { console.error('[pages-pages] Activity hook failed:', err) }
  return result
})