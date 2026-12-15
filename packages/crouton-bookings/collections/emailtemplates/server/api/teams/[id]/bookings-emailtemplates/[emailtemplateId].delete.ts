// Team-based endpoint - requires @fyit/crouton-auth package
// The requireCan utility handles team resolution and auth
import { eq, and } from 'drizzle-orm'
import { useNitroApp } from 'nitropack/runtime'
import { deleteBookingsEmailtemplate } from '../../../../database/queries'
import { bookingsEmailtemplates } from '../../../../database/schema'
import { requireCan, can } from '@fyit/crouton-auth/server/utils/team-auth'

export default defineEventHandler(async (event) => {
  const { emailtemplateId } = getRouterParams(event)
  if (!emailtemplateId) {
    throw createError({ status: 400, statusText: 'Missing emailtemplate ID' })
  }
  const { team, user } = await requireCan(event, 'bookings:manage')

  // The plain row before the delete, for the Activité entry (#4689). A failed read never blocks the delete.
  let existing: Record<string, unknown> | null = null
  try {
    [existing = null] = await (useDB() as any).select().from(bookingsEmailtemplates)
      .where(and(eq(bookingsEmailtemplates.id, emailtemplateId), eq(bookingsEmailtemplates.teamId, team.id)))
  }
  catch { existing = null }

  const result = await deleteBookingsEmailtemplate(emailtemplateId, team.id, user.id, { seesAll: await can(team.id, user.id, 'bookings:manage', event) })

  // One Activité `delete`; awaited and guarded: a hook failure never fails the save (#4689)
  try {
    await useNitroApp().hooks.callHook('crouton:activity', {
      event, teamId: team.id, operation: 'delete', collection: 'bookingsEmailtemplates',
      itemId: emailtemplateId, before: existing, source: 'crouton-bookings',
    })
  }
  catch (err) { console.error('[bookings-emailtemplates] Activity hook failed:', err) }
  return result
})