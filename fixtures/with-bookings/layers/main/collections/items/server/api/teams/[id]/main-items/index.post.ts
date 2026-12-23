// Team-based endpoint - requires @fyit/crouton-auth package
// The resolveTeamAndCheckMembership utility handles team resolution and auth
import { defineEventHandler, readValidatedBody, useServerHooks } from 'nuxt/server'
import { createMainItem } from '../../../../database/queries'
import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'
import { z } from 'zod'

const bodySchema = z.object({
  name: z.string().min(1, 'name is required'),
  done: z.boolean().nullish()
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
  const result = await createMainItem({
    ...dataWithoutId,
    teamId: team.id,
    owner: user.id,
    createdBy: user.id,
    updatedBy: user.id
  })
  dbTimer.end()

  // One Activité `create` entry; a hook failure never fails the save (#4766)
  try {
    await useServerHooks().callHook('crouton:activity', {
      event, teamId: team.id, operation: 'create', collection: 'mainItems',
      itemId: result.id, after: result as Record<string, unknown>,
    })
  }
  catch (err) { console.error('[main-items] Activity hook failed:', err) }
  return result
})