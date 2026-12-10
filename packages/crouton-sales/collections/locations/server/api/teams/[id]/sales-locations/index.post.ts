// Team-based endpoint - requires @fyit/crouton-auth package
// The resolveTeamAndCheckMembership utility handles team resolution and auth
import { createSalesLocation, assertSalesLocationReferences } from '../../../../database/queries'
import { recordSalesActivity } from '../../../../../../../server/utils/order-activity'
import { captureConfigWrite } from '../../../../../../../server/utils/config-capture'
import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'
import { z } from 'zod'

const bodySchema = z.object({
  eventId: z.string().min(1, 'eventId is required'),
  title: z.string().min(1, 'title is required'),
  requiresHandover: z.boolean().nullish()
}).strip()

export default defineEventHandler(async (event) => {
  const timing = useServerTiming(event)

  const authTimer = timing.start('auth')
  const { team, user } = await resolveTeamAndCheckMembership(event)
  authTimer.end()

  const body = await readValidatedBody(event, bodySchema.parse)
  await assertSalesLocationReferences(team.id, body)

  // body is the validated payload (id is not part of the schema) — the database generates the id
  const dataWithoutId = body

  const dbTimer = timing.start('db')
  const result = await createSalesLocation({
    ...dataWithoutId,
    teamId: team.id,
    owner: user.id,
    createdBy: user.id,
    updatedBy: user.id
  })
  dbTimer.end()
  await captureConfigWrite(useDB(), { entityType: 'location', operation: 'create', entityId: result.id, teamId: team.id, data: result })
  await recordSalesActivity({ event, teamId: team.id, operation: 'create', collection: 'salesLocations', itemId: result.id, after: result })
  return result
})