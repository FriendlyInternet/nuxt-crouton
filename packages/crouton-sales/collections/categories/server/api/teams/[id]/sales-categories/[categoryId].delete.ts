// Team-based endpoint - requires @fyit/crouton-auth package
// The resolveTeamAndCheckMembership utility handles team resolution and auth
import { deleteSalesCategory } from '../../../../database/queries'
import { salesCategories } from '../../../../database/schema'
import { readOrderRow, recordSalesActivity } from '../../../../../../../server/utils/order-activity'
import { captureConfigWrite } from '../../../../../../../server/utils/config-capture'
import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'
import { can } from '@fyit/crouton-auth/server/utils/team-auth'

export default defineEventHandler(async (event) => {
  const timing = useServerTiming(event)

  const { categoryId } = getRouterParams(event)
  if (!categoryId) {
    throw createError({ status: 400, statusText: 'Missing category ID' })
  }

  const authTimer = timing.start('auth')
  const { team, user } = await resolveTeamAndCheckMembership(event)
  authTimer.end()

  const before = await readOrderRow(useDB(), salesCategories, categoryId, team.id)
  const dbTimer = timing.start('db')
  const result = await deleteSalesCategory(categoryId, team.id, user.id, { seesAll: await can(team.id, user.id, 'collections:manage', event) })
  dbTimer.end()
  await captureConfigWrite(useDB(), { entityType: 'category', operation: 'delete', entityId: categoryId, teamId: team.id })
  await recordSalesActivity({ event, teamId: team.id, operation: 'delete', collection: 'salesCategories', itemId: categoryId, before })
  return result
})