// Team-based endpoint - requires @fyit/crouton-auth package
// The resolveTeamAndCheckMembership utility handles team resolution and auth
import { updateSalesCategory, assertSalesCategoryReferences } from '../../../../database/queries'
import { salesCategories } from '../../../../database/schema'
import { readOrderRow, recordSalesActivity } from '../../../../../../../server/utils/order-activity'
import { captureConfigWrite } from '../../../../../../../server/utils/config-capture'
import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'
import { can } from '@fyit/crouton-auth/server/utils/team-auth'
import { z } from 'zod'

const bodySchema = z.object({
  eventId: z.string().min(1, 'eventId is required'),
  title: z.string().min(1, 'title is required'),
  displayOrder: z.number().optional()
}).partial().strip()

export default defineEventHandler(async (event) => {
  const timing = useServerTiming(event)

  const { categoryId } = getRouterParams(event)
  if (!categoryId) {
    throw createError({ status: 400, statusText: 'Missing category ID' })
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

  await assertSalesCategoryReferences(team.id, updates)

  const before = await readOrderRow(useDB(), salesCategories, categoryId, team.id)
  const dbTimer = timing.start('db')
  const result = await updateSalesCategory(categoryId, team.id, user.id, updates, { seesAll: await can(team.id, user.id, 'collections:manage', event) })
  dbTimer.end()
  await captureConfigWrite(useDB(), { entityType: 'category', operation: 'update', entityId: categoryId, teamId: team.id, data: updates, eventId: result?.eventId })
  await recordSalesActivity({ event, teamId: team.id, operation: 'update', collection: 'salesCategories', itemId: categoryId, before, after: result })
  return result
})