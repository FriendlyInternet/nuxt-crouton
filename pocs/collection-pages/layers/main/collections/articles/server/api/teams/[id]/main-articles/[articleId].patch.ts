// Team-based endpoint - requires @fyit/crouton-auth package
// The resolveTeamAndCheckMembership utility handles team resolution and auth
import { updateMainArticle, getMainArticlesByIds, assertMainArticleReferences, prepareMainArticlesSlugs } from '../../../../database/queries'
import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'
import { can } from '@fyit/crouton-auth/server/utils/team-auth'
import { eq, and } from 'drizzle-orm'
import { useNitroApp } from 'nitropack/runtime'
import { mainArticles } from '../../../../database/schema'
import { z } from 'zod'

const bodySchema = z.object({
  topic: z.string().min(1, 'topic is required'),
  position: z.number().nullish(),
  title: z.string().nullish(),
  summary: z.string().nullish(),
  slug: z.string().nullish(),
  body: z.string().nullish(),
  translations: z.record(
    z.string(),
    z.object({
      title: z.string().min(1, 'Title is required').optional(),
      summary: z.string().nullish(),
      slug: z.string().nullish(),
      body: z.string().nullish()
    }).nullable()
  ),
  // Transient hint: which locale the translation patch targets (not a column)
  locale: z.string().optional()
}).partial().strip()

export default defineEventHandler(async (event) => {
  const timing = useServerTiming(event)

  const { articleId } = getRouterParams(event)
  if (!articleId) {
    throw createError({ status: 400, statusText: 'Missing article ID' })
  }

  const authTimer = timing.start('auth')
  const { team, user } = await resolveTeamAndCheckMembership(event)
  authTimer.end()

  const body = await readValidatedBody(event, bodySchema.parse)

  // Referenced records must belong to this team (#3378)
  await assertMainArticleReferences(team.id, body)

  // Merge translations into the existing record (partial-locale PATCH, #1414):
  // each sent locale patches per-field; a null locale entry deletes that
  // locale; omitted locales and fields stay untouched. The default-locale
  // invariant is enforced on the merged result, not the wire payload.
  if (body.translations) {
    const [existing] = await getMainArticlesByIds(team.id, [articleId]) as any[]
    const merged: Record<string, any> = { ...(existing?.translations ?? {}) }
    for (const [loc, patch] of Object.entries(body.translations)) {
      if (patch === null) {
        delete merged[loc]
      } else {
        merged[loc] = { ...merged[loc], ...patch }
      }
    }
    if (!(merged.en && merged.en.title)) {
      throw createError({
        status: 400,
        statusText: 'Translations for title (en) are required'
      })
    }
    body.translations = merged
  }

  // Fill and de-duplicate readable-address slugs; the row's own slug never counts as taken (#5356)
  if (body.translations !== undefined || body.slug !== undefined) {
    await prepareMainArticlesSlugs(team.id, body, articleId)
  }

  // Only include fields that were actually sent in the request
  const updates: Record<string, any> = {}
  for (const [key, value] of Object.entries(body)) {
    if (key === 'locale') continue // transient translation hint, not a column
    if (value !== undefined) {
      updates[key] = value
    }
  }

  // The plain row before the save, for the Activité entry (#4766). A failed read never blocks the save.
  let before: Record<string, unknown> | null = null
  try {
    [before = null] = await (useDB() as any).select().from(mainArticles)
      .where(and(eq(mainArticles.id, articleId), eq(mainArticles.teamId, team.id)))
  }
  catch { before = null }

  const dbTimer = timing.start('db')
  const result = await updateMainArticle(articleId, team.id, user.id, updates, { seesAll: await can(team.id, user.id, 'collections:manage', event) })
  dbTimer.end()

  // One Activité `update` entry; a hook failure never fails the save (#4766)
  try {
    await useNitroApp().hooks.callHook('crouton:activity', {
      event, teamId: team.id, operation: 'update', collection: 'mainArticles',
      itemId: articleId, before, after: result as Record<string, unknown>,
    })
  }
  catch (err) { console.error('[main-articles] Activity hook failed:', err) }
  return result
})