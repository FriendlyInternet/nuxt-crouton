// Team-based endpoint - requires @fyit/crouton-auth package
// requireCan('pages:edit') handles team resolution, membership and the action check (#4711)
import { updatePositionPagesPage } from '../../../../../database/queries'
import { requireCan } from '@fyit/crouton-auth/server/utils/team-auth'

export default defineEventHandler(async (event) => {
  const timing = useServerTiming(event)

  const { pageId } = getRouterParams(event)
  if (!pageId) {
    throw createError({ status: 400, statusText: 'Missing page ID' })
  }

  const authTimer = timing.start('auth')
  const { team, user } = await requireCan(event, 'pages:edit')
  authTimer.end()

  const body = await readBody(event)

  // Validate input
  if (body.order === undefined || typeof body.order !== 'number') {
    throw createError({ status: 400, statusText: 'order is required and must be a number' })
  }

  // parentId can be null (move to root) or a valid ID
  const parentId = body.parentId ?? null

  const dbTimer = timing.start('db')
  const result = await updatePositionPagesPage(team.id, pageId, parentId, body.order, user.id, { seesAll: true })
  dbTimer.end()
  return result
})