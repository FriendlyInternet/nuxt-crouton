// Team-based endpoint - requires @fyit/crouton-auth package
// The resolveTeamAndCheckMembership utility handles team resolution and auth
import { deleteSalesPrinter } from '../../../../database/queries'
import { salesPrinters } from '../../../../database/schema'
import { readOrderRow, recordSalesActivity } from '../../../../../../../server/utils/order-activity'
import { captureConfigWrite } from '../../../../../../../server/utils/config-capture'
import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'
import { can } from '@fyit/crouton-auth/server/utils/team-auth'

export default defineEventHandler(async (event) => {
  const timing = useServerTiming(event)

  const { printerId } = getRouterParams(event)
  if (!printerId) {
    throw createError({ status: 400, statusText: 'Missing printer ID' })
  }

  const authTimer = timing.start('auth')
  const { team, user } = await resolveTeamAndCheckMembership(event)
  authTimer.end()

  const before = await readOrderRow(useDB(), salesPrinters, printerId, team.id)
  const dbTimer = timing.start('db')
  const result = await deleteSalesPrinter(printerId, team.id, user.id, { seesAll: await can(team.id, user.id, 'collections:manage', event) })
  dbTimer.end()
  await captureConfigWrite(useDB(), { entityType: 'printer', operation: 'delete', entityId: printerId, teamId: team.id })
  await recordSalesActivity({ event, teamId: team.id, operation: 'delete', collection: 'salesPrinters', itemId: printerId, before })
  return result
})