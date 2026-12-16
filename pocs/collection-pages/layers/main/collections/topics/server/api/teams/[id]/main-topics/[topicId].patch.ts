// Team-based endpoint - requires @fyit/crouton-auth package
// The resolveTeamAndCheckMembership utility handles team resolution and auth
import { updateMainTopic, getMainTopicsByIds } from '../../../../database/queries'
import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'
import { can } from '@fyit/crouton-auth/server/utils/team-auth'
import { eq, and } from 'drizzle-orm'
import { useNitroApp } from 'nitropack/runtime'
import { mainTopics } from '../../../../database/schema'
import { z } from 'zod'

const bodySchema = z.object({
  position: z.number().nullish(),
  title: z.string().nullish(),
  translations: z.record(
    z.string(),
    z.object({
      title: z.string().min(1, 'Title is required').optional()
    }).nullable()
  ),
  // Transient hint: which locale the translation patch targets (not a column)
  locale: z.string().optional()
}).partial().strip()

export default defineEventHandler(async (event) => {
  const timing = useServerTiming(event)

  const { topicId } = getRouterParams(event)
  if (!topicId) {
    throw createError({ status: 400, statusText: 'Missing topic ID' })
  }

  const authTimer = timing.start('auth')
  const { team, user } = await resolveTeamAndCheckMembership(event)
  authTimer.end()

  const body = await readValidatedBody(event, bodySchema.parse)

  // Merge translations into the existing record (partial-locale PATCH, #1414):
  // each sent locale patches per-field; a null locale entry deletes that
  // locale; omitted locales and fields stay untouched. The default-locale
  // invariant is enforced on the merged result, not the wire payload.
  if (body.translations) {
    const [existing] = await getMainTopicsByIds(team.id, [topicId]) as any[]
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
    [before = null] = await (useDB() as any).select().from(mainTopics)
      .where(and(eq(mainTopics.id, topicId), eq(mainTopics.teamId, team.id)))
  }
  catch { before = null }

  const dbTimer = timing.start('db')
  const result = await updateMainTopic(topicId, team.id, user.id, updates, { seesAll: await can(team.id, user.id, 'collections:manage', event) })
  dbTimer.end()

  // One Activité `update` entry; a hook failure never fails the save (#4766)
  try {
    await useNitroApp().hooks.callHook('crouton:activity', {
      event, teamId: team.id, operation: 'update', collection: 'mainTopics',
      itemId: topicId, before, after: result as Record<string, unknown>,
    })
  }
  catch (err) { console.error('[main-topics] Activity hook failed:', err) }
  return result
})