// Team-based endpoint - requires @fyit/crouton-auth package
// The resolveTeamAndCheckMembership utility handles team resolution and auth
import { deleteSalesClient } from '../../../../database/queries'
import { salesClients } from '../../../../database/schema'
import { readOrderRow, recordSalesActivity } from '../../../../../../../server/utils/order-activity'
import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'
import { can } from '@fyit/crouton-auth/server/utils/team-auth'

export default defineEventHandler(async (event) => {
  const timing = useServerTiming(event)

  const { clientId } = getRouterParams(event)
  if (!clientId) {
    throw createError({ status: 400, statusText: 'Missing client ID' })
  }

  const authTimer = timing.start('auth')
  const { team, user } = await resolveTeamAndCheckMembership(event)
  authTimer.end()

  const before = await readOrderRow(useDB(), salesClients, clientId, team.id)
  const dbTimer = timing.start('db')
  const result = await deleteSalesClient(clientId, team.id, user.id, { seesAll: await can(team.id, user.id, 'collections:manage', event) })
  dbTimer.end()
  await recordSalesActivity({ event, teamId: team.id, operation: 'delete', collection: 'salesClients', itemId: clientId, before })
  return result
})