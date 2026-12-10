// Team-based endpoint - requires @fyit/crouton-auth package
// The resolveTeamAndCheckMembership utility handles team resolution and auth
import { createSalesEventsetting, assertSalesEventsettingReferences } from '../../../../database/queries'
import { recordSalesActivity } from '../../../../../../../server/utils/order-activity'
import { captureConfigWrite } from '../../../../../../../server/utils/config-capture'
import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'
import { z } from 'zod'

const bodySchema = z.object({
  eventId: z.string().min(1, 'eventId is required'),
  settingKey: z.string().min(1, 'settingKey is required'),
  settingValue: z.string().optional(),
  description: z.string().optional()
}).strip()

export default defineEventHandler(async (event) => {
  const timing = useServerTiming(event)

  const authTimer = timing.start('auth')
  const { team, user } = await resolveTeamAndCheckMembership(event)
  authTimer.end()

  const body = await readValidatedBody(event, bodySchema.parse)
  await assertSalesEventsettingReferences(team.id, body)

  // body is the validated payload (id is not part of the schema) — the database generates the id
  const dataWithoutId = body

  const dbTimer = timing.start('db')
  const result = await createSalesEventsetting({
    ...dataWithoutId,
    teamId: team.id,
    owner: user.id,
    createdBy: user.id,
    updatedBy: user.id
  })
  dbTimer.end()
  await captureConfigWrite(useDB(), { entityType: 'eventsetting', operation: 'create', entityId: result.id, teamId: team.id, data: result })
  await recordSalesActivity({ event, teamId: team.id, operation: 'create', collection: 'salesEventsettings', itemId: result.id, after: result })
  return result
})