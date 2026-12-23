// Team-based endpoint - requires @fyit/crouton-auth package
// The resolveTeamAndCheckMembership utility handles team resolution and auth
import { createError, defineEventHandler, getRouterParams, useServerHooks } from 'nuxt/server'
import { deleteMainMembernote } from '../../../../database/queries'
import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'
import { can } from '@fyit/crouton-auth/server/utils/team-auth'
import { eq, and } from 'drizzle-orm'
import { mainMembernotes } from '../../../../database/schema'

export default defineEventHandler(async (event) => {
  const timing = useServerTiming(event)

  const { membernoteId } = getRouterParams(event, { decode: true })
  if (!membernoteId) {
    throw createError({ status: 400, statusText: 'Missing membernote ID' })
  }

  const authTimer = timing.start('auth')
  const { team, user } = await resolveTeamAndCheckMembership(event)
  authTimer.end()

  // The plain row before the save, for the Activité entry (#4766). A failed read never blocks the save.
  let before: Record<string, unknown> | null = null
  try {
    [before = null] = await (useDB() as any).select().from(mainMembernotes)
      .where(and(eq(mainMembernotes.id, membernoteId), eq(mainMembernotes.teamId, team.id)))
  }
  catch { before = null }

  const dbTimer = timing.start('db')
  const result = await deleteMainMembernote(membernoteId, team.id, user.id, { seesAll: await can(team.id, user.id, 'collections:manage', event) })
  dbTimer.end()

  // One Activité `delete` entry; a hook failure never fails the save (#4766)
  try {
    await useServerHooks().callHook('crouton:activity', {
      event, teamId: team.id, operation: 'delete', collection: 'mainMembernotes',
      itemId: membernoteId, before,
    })
  }
  catch (err) { console.error('[main-membernotes] Activity hook failed:', err) }
  return result
})