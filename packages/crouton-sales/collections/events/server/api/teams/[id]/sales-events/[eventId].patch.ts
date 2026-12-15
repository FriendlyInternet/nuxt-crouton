// Team-based endpoint - requires @fyit/crouton-auth package
// The resolveTeamAndCheckMembership utility handles team resolution and auth
import { updateSalesEvent } from '../../../../database/queries'
import { salesEvents } from '../../../../database/schema'
import { readOrderRow, recordSalesActivity } from '../../../../../../../server/utils/order-activity'
import { captureConfigWrite } from '../../../../../../../server/utils/config-capture'
import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'
import { can } from '@fyit/crouton-auth/server/utils/team-auth'
import { z } from 'zod'

const bodySchema = z.object({
  title: z.string().min(1, 'title is required'),
  slug: z.string().min(1, 'slug is required'),
  description: z.string().optional(),
  eventType: z.string().optional(),
  startDate: z.coerce.date().nullish(),
  endDate: z.coerce.date().nullish(),
  status: z.string().min(1, 'status is required'),
  isCurrent: z.boolean().optional(),
  requiresClient: z.boolean().optional(),
  helperPin: z.string().optional(),
  currency: z.string().optional(),
  metadata: z.record(z.string(), z.any()).nullish(),
  archivedAt: z.coerce.date().nullish()
}).partial().strip()

export default defineEventHandler(async (event) => {
  const timing = useServerTiming(event)

  const { eventId } = getRouterParams(event)
  if (!eventId) {
    throw createError({ status: 400, statusText: 'Missing event ID' })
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

  const before = await readOrderRow(useDB(), salesEvents, eventId, team.id)
  const dbTimer = timing.start('db')
  const result = await updateSalesEvent(eventId, team.id, user.id, updates, { seesAll: await can(team.id, user.id, 'collections:manage', event) })
  dbTimer.end()
  await captureConfigWrite(useDB(), { entityType: 'event', operation: 'update', entityId: eventId, teamId: team.id, data: updates, eventId: result?.eventId })
  await recordSalesActivity({ event, teamId: team.id, operation: 'update', collection: 'salesEvents', itemId: eventId, before, after: result })
  return result
})