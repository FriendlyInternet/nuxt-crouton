// Team-based endpoint - requires @fyit/crouton-auth package
// The resolveTeamAndCheckMembership utility handles team resolution and auth
import { deleteMainAdmindoc } from '../../../../database/queries'
import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'
import { can } from '@fyit/crouton-auth/server/utils/team-auth'
import { eq, and } from 'drizzle-orm'
import { useNitroApp } from 'nitropack/runtime'
import { mainAdmindocs } from '../../../../database/schema'

export default defineEventHandler(async (event) => {
  const timing = useServerTiming(event)

  const { admindocId } = getRouterParams(event)
  if (!admindocId) {
    throw createError({ status: 400, statusText: 'Missing admindoc ID' })
  }

  const authTimer = timing.start('auth')
  const { team, user } = await resolveTeamAndCheckMembership(event)
  authTimer.end()

  // The plain row before the save, for the Activité entry (#4766). A failed read never blocks the save.
  let before: Record<string, unknown> | null = null
  try {
    [before = null] = await (useDB() as any).select().from(mainAdmindocs)
      .where(and(eq(mainAdmindocs.id, admindocId), eq(mainAdmindocs.teamId, team.id)))
  }
  catch { before = null }

  const dbTimer = timing.start('db')
  const result = await deleteMainAdmindoc(admindocId, team.id, user.id, { seesAll: await can(team.id, user.id, 'collections:manage', event) })
  dbTimer.end()

  // One Activité `delete` entry; a hook failure never fails the save (#4766)
  try {
    await useNitroApp().hooks.callHook('crouton:activity', {
      event, teamId: team.id, operation: 'delete', collection: 'mainAdmindocs',
      itemId: admindocId, before,
    })
  }
  catch (err) { console.error('[main-admindocs] Activity hook failed:', err) }
  return result
})