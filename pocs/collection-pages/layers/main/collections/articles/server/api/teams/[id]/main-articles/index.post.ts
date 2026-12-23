// Team-based endpoint - requires @fyit/crouton-auth package
// The resolveTeamAndCheckMembership utility handles team resolution and auth
import { createMainArticle, assertMainArticleReferences, prepareMainArticlesSlugs } from '../../../../database/queries'
import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'
import { useNitroApp } from 'nitropack/runtime'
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
      title: z.string().min(1, 'Title is required'),
      summary: z.string().optional(),
      slug: z.string().optional(),
      body: z.string().optional()
    })
  ).refine(
    (translations) => translations.en && translations.en.title,
    { message: 'Translations for title (en) are required' }
  )
}).strip()

export default defineEventHandler(async (event) => {
  const timing = useServerTiming(event)

  const authTimer = timing.start('auth')
  const { team, user } = await resolveTeamAndCheckMembership(event)
  authTimer.end()

  const body = await readValidatedBody(event, bodySchema.parse)

  // Referenced records must belong to this team (#3378)
  await assertMainArticleReferences(team.id, body)

  // body is the validated payload (id is not part of the schema) — the database generates the id
  const dataWithoutId = body
  // Fill and de-duplicate readable-address slugs (#5356)
  await prepareMainArticlesSlugs(team.id, dataWithoutId)

  const dbTimer = timing.start('db')
  const result = await createMainArticle({
    ...dataWithoutId,
    teamId: team.id,
    owner: user.id,
    createdBy: user.id,
    updatedBy: user.id
  })
  dbTimer.end()

  // One Activité `create` entry; a hook failure never fails the save (#4766)
  try {
    await useNitroApp().hooks.callHook('crouton:activity', {
      event, teamId: team.id, operation: 'create', collection: 'mainArticles',
      itemId: result.id, after: result as Record<string, unknown>,
    })
  }
  catch (err) { console.error('[main-articles] Activity hook failed:', err) }
  return result
})