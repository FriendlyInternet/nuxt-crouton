// Team-based endpoint - requires @fyit/crouton-auth package
// The resolveTeamAndCheckMembership utility handles team resolution and auth
import { createError, defineEventHandler, getRouterParams, readBody } from 'nuxt/server'
import { updatePositionMainAdmindoc } from '../../../../../database/queries'
import { requireCan } from '@fyit/crouton-auth/server/utils/team-auth'

export default defineEventHandler(async (event) => {
  const timing = useServerTiming(event)

  const { admindocId } = getRouterParams(event, { decode: true })
  if (!admindocId) {
    throw createError({ status: 400, statusText: 'Missing admindoc ID' })
  }

  const authTimer = timing.start('auth')
  const { team } = await requireCan(event, 'collections:manage')
  authTimer.end()

  const body = await readBody<{ order?: number, parentId?: string | null }>(event)

  // Validate input
  if (typeof body?.order !== 'number') {
    throw createError({ status: 400, statusText: 'order is required and must be a number' })
  }

  // parentId can be null (move to root) or a valid ID
  const parentId = body.parentId ?? null

  const dbTimer = timing.start('db')
  const result = await updatePositionMainAdmindoc(team.id, admindocId, parentId, body.order)
  dbTimer.end()
  return result
})