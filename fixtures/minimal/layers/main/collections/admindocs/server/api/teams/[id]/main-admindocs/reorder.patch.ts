// Team-based endpoint - requires @fyit/crouton-auth package
// The resolveTeamAndCheckMembership utility handles team resolution and auth
import { createError, defineEventHandler, readBody } from 'nuxt/server'
import { reorderSiblingsMainAdmindocs } from '../../../../database/queries'
import { requireCan } from '@fyit/crouton-auth/server/utils/team-auth'

export default defineEventHandler(async (event) => {
  const timing = useServerTiming(event)

  const authTimer = timing.start('auth')
  const { team } = await requireCan(event, 'collections:manage')
  authTimer.end()

  const body = await readBody<{ updates?: { id: string, order: number }[] }>(event)

  // Validate input - expect array of { id, order }
  if (!Array.isArray(body?.updates)) {
    throw createError({ status: 400, statusText: 'updates must be an array' })
  }

  for (const update of body.updates) {
    if (!update.id || typeof update.order !== 'number') {
      throw createError({
        status: 400,
        statusText: 'Each update must have id and order (number)'
      })
    }
  }

  const dbTimer = timing.start('db')
  const result = await reorderSiblingsMainAdmindocs(team.id, body.updates)
  dbTimer.end()
  return result
})