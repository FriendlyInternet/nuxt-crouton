// Team-based endpoint - requires @fyit/crouton-auth package
// The resolveTeamAndCheckMembership utility handles team resolution and auth
import { createMainTopic } from '../../../../database/queries'
import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'
import { useNitroApp } from 'nitropack/runtime'
import { z } from 'zod'

const bodySchema = z.object({
  position: z.number().nullish(),
  title: z.string().nullish(),
  translations: z.record(
    z.string(),
    z.object({
      title: z.string().min(1, 'Title is required')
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

  // body is the validated payload (id is not part of the schema) — the database generates the id
  const dataWithoutId = body

  const dbTimer = timing.start('db')
  const result = await createMainTopic({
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
      event, teamId: team.id, operation: 'create', collection: 'mainTopics',
      itemId: result.id, after: result as Record<string, unknown>,
    })
  }
  catch (err) { console.error('[main-topics] Activity hook failed:', err) }
  return result
})