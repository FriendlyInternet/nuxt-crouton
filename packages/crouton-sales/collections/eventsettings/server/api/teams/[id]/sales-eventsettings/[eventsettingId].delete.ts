// Team-based endpoint - requires @fyit/crouton-auth package
// The resolveTeamAndCheckMembership utility handles team resolution and auth
import { deleteSalesEventsetting } from '../../../../database/queries'
import { salesEventsettings } from '../../../../database/schema'
import { readOrderRow, recordSalesActivity } from '../../../../../../../server/utils/order-activity'
import { captureConfigWrite } from '../../../../../../../server/utils/config-capture'
import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'
import { can } from '@fyit/crouton-auth/server/utils/team-auth'

export default defineEventHandler(async (event) => {
  const timing = useServerTiming(event)

  const { eventsettingId } = getRouterParams(event)
  if (!eventsettingId) {
    throw createError({ status: 400, statusText: 'Missing eventsetting ID' })
  }

  const authTimer = timing.start('auth')
  const { team, user } = await resolveTeamAndCheckMembership(event)
  authTimer.end()

  const before = await readOrderRow(useDB(), salesEventsettings, eventsettingId, team.id)
  const dbTimer = timing.start('db')
  const result = await deleteSalesEventsetting(eventsettingId, team.id, user.id, { seesAll: await can(team.id, user.id, 'collections:manage', event) })
  dbTimer.end()
  await captureConfigWrite(useDB(), { entityType: 'eventsetting', operation: 'delete', entityId: eventsettingId, teamId: team.id })
  await recordSalesActivity({ event, teamId: team.id, operation: 'delete', collection: 'salesEventsettings', itemId: eventsettingId, before })
  return result
})