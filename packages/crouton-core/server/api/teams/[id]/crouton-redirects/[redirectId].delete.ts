import { deleteCroutonRedirect } from '../../../../database/queries/redirects'
import { requireCan, can } from '@fyit/crouton-auth/server/utils/team-auth'
import { invalidateRedirectCache } from '../../../../utils/redirectCache'
import { readRedirectBefore, recordRedirectActivity } from '../../../../utils/redirectActivity'
import { createError, defineEventHandler, getRouterParams } from 'nuxt/server'

export default defineEventHandler(async (event) => {
  const timing = useServerTiming(event)

  const { redirectId } = getRouterParams(event, { decode: true })
  if (!redirectId) {
    throw createError({ status: 400, statusText: 'Missing redirect ID' })
  }

  const authTimer = timing.start('auth')
  const { team, user } = await requireCan(event, 'site:manage')
  authTimer.end()

  // The row before the delete, for the Activité entry; a failed read never fails the delete.
  const before = await readRedirectBefore(team.id, redirectId)

  const dbTimer = timing.start('db')
  const result = await deleteCroutonRedirect(redirectId, team.id, user.id, { seesAll: await can(team.id, user.id, 'site:manage', event) })
  dbTimer.end()

  invalidateRedirectCache()

  // One Activité entry (#4831); never fails the delete.
  await recordRedirectActivity({ event, teamId: team.id, operation: 'delete', itemId: redirectId, before })

  return result
})
