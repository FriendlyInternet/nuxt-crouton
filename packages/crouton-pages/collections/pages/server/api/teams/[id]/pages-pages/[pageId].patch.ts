// Team-based endpoint - requires @fyit/crouton-auth package
// requireCan('pages:edit') handles team resolution, membership and the action check (#4711)
import { eq, and } from 'drizzle-orm'
import { useNitroApp } from 'nitropack/runtime'
import { pagesPages } from '../../../../database/schema'
import { updatePagesPage, getPagesPagesByIds } from '../../../../database/queries'
import { requireCan } from '@fyit/crouton-auth/server/utils/team-auth'
import { changedLocales, keepPageVersions, pageActivityMetadata, trimForActivity } from '../../../../../../../server/utils/page-content-save'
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

// The shared save core (#5108); re-exported because tests import these from this route
export { changedLocales, isNonDocValue } from '../../../../../../../server/utils/page-content-save'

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
  const versions = await keepPageVersions({
    teamId: team.id, pageId, userId: user.id, prev: prevTranslations,
    next: body.translations as Record<string, any> | undefined, locales: changedLocs,
  })

  // One Activité `update` with before/after; awaited and guarded: a hook failure never fails the save (#4785)
  try {
    const metadata = pageActivityMetadata({
      prev: (before as any)?.translations, next: body.translations as Record<string, any> | undefined,
      locales, defaultLocale, result, before, versions,
    })
    const trimmed = trimForActivity(before, result as Record<string, unknown>)
    await useNitroApp().hooks.callHook('crouton:activity', {
      event, teamId: team.id, operation: 'update', collection: 'pagesPages',
      itemId: pageId, before: before && trimmed.before, after: trimmed.after, source: 'crouton-pages',
      metadata,
    })
  }
  catch (err) { console.error('[pages-pages] Activity hook failed:', err) }
  return result
})