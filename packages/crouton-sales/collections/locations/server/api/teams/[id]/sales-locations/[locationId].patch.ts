// Team-based endpoint - requires @fyit/crouton-auth package
// The resolveTeamAndCheckMembership utility handles team resolution and auth
import { updateSalesLocation, assertSalesLocationReferences } from '../../../../database/queries'
import { salesLocations } from '../../../../database/schema'
import { readOrderRow, recordSalesActivity } from '../../../../../../../server/utils/order-activity'
import { captureConfigWrite } from '../../../../../../../server/utils/config-capture'
import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'
import { can } from '@fyit/crouton-auth/server/utils/team-auth'
import { z } from 'zod'

const bodySchema = z.object({
  eventId: z.string().min(1, 'eventId is required'),
  title: z.string().min(1, 'title is required'),
  requiresHandover: z.boolean().nullish()
}).partial().strip()

export default defineEventHandler(async (event) => {
  const timing = useServerTiming(event)

  const { locationId } = getRouterParams(event)
  if (!locationId) {
    throw createError({ status: 400, statusText: 'Missing location ID' })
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

  await assertSalesLocationReferences(team.id, updates)

  const before = await readOrderRow(useDB(), salesLocations, locationId, team.id)
  const dbTimer = timing.start('db')
  const result = await updateSalesLocation(locationId, team.id, user.id, updates, { seesAll: await can(team.id, user.id, 'collections:manage', event) })
  dbTimer.end()
  await captureConfigWrite(useDB(), { entityType: 'location', operation: 'update', entityId: locationId, teamId: team.id, data: updates, eventId: result?.eventId })
  await recordSalesActivity({ event, teamId: team.id, operation: 'update', collection: 'salesLocations', itemId: locationId, before, after: result })
  return result
})