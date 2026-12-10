// Team-based endpoint - requires @fyit/crouton-auth package
// The requireCan utility handles team resolution and auth
import { eq, and } from 'drizzle-orm'
import { useNitroApp } from 'nitropack/runtime'
import { deleteBookingsSetting } from '../../../../database/queries'
import { bookingsSettings } from '../../../../database/schema'
import { requireCan, can } from '@fyit/crouton-auth/server/utils/team-auth'

export default defineEventHandler(async (event) => {
  const { settingId } = getRouterParams(event)
  if (!settingId) {
    throw createError({ status: 400, statusText: 'Missing setting ID' })
  }
  const { team, user } = await requireCan(event, 'bookings:manage')

  // The plain row before the delete, for the Activité entry (#4689). A failed read never blocks the delete.
  let existing: Record<string, unknown> | null = null
  try {
    [existing = null] = await (useDB() as any).select().from(bookingsSettings)
      .where(and(eq(bookingsSettings.id, settingId), eq(bookingsSettings.teamId, team.id)))
  }
  catch { existing = null }

  const result = await deleteBookingsSetting(settingId, team.id, user.id, { seesAll: await can(team.id, user.id, 'bookings:manage', event) })

  // One Activité `delete`; awaited and guarded: a hook failure never fails the save (#4689)
  try {
    await useNitroApp().hooks.callHook('crouton:activity', {
      event, teamId: team.id, operation: 'delete', collection: 'bookingsSettings',
      itemId: settingId, before: existing, source: 'crouton-bookings',
    })
  }
  catch (err) { console.error('[bookings-settings] Activity hook failed:', err) }
  return result
})