// Team-based endpoint - requires @fyit/crouton-auth package
// The resolveTeamAndCheckMembership utility handles team resolution and auth
import { createError, defineEventHandler, getRouterParams, readValidatedBody, useServerHooks } from 'nuxt/server'
import { updateMainVenue } from '../../../../database/queries'
import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'
import { can } from '@fyit/crouton-auth/server/utils/team-auth'
import { eq, and } from 'drizzle-orm'
import { mainVenues } from '../../../../database/schema'
import { z } from 'zod'

const bodySchema = z.object({
  name: z.string().min(1, 'name is required'),
  street: z.string().nullish(),
  city: z.string().nullish(),
  postcode: z.string().nullish(),
  coordinates: z.string().nullish()
}).partial().strip()

export default defineEventHandler(async (event) => {
  const timing = useServerTiming(event)

  const { venueId } = getRouterParams(event, { decode: true })
  if (!venueId) {
    throw createError({ status: 400, statusText: 'Missing venue ID' })
  }

  const authTimer = timing.start('auth')
  const { team, user } = await resolveTeamAndCheckMembership(event)
  authTimer.end()

  const body = await readValidatedBody(event, bodySchema.parse)

  // Only include fields that were actually sent in the request
  const updates: Record<string, any> = {}
  for (const [key, value] of Object.entries(body)) {
    if (value !== undefined) {
      updates[key] = value
    }
  }

  // The plain row before the save, for the Activité entry (#4766). A failed read never blocks the save.
  let before: Record<string, unknown> | null = null
  try {
    [before = null] = await (useDB() as any).select().from(mainVenues)
      .where(and(eq(mainVenues.id, venueId), eq(mainVenues.teamId, team.id)))
  }
  catch { before = null }

  const dbTimer = timing.start('db')
  const result = await updateMainVenue(venueId, team.id, user.id, updates, { seesAll: await can(team.id, user.id, 'collections:manage', event) })
  dbTimer.end()

  // One Activité `update` entry; a hook failure never fails the save (#4766)
  try {
    await useServerHooks().callHook('crouton:activity', {
      event, teamId: team.id, operation: 'update', collection: 'mainVenues',
      itemId: venueId, before, after: result as Record<string, unknown>,
    })
  }
  catch (err) { console.error('[main-venues] Activity hook failed:', err) }
  return result
})