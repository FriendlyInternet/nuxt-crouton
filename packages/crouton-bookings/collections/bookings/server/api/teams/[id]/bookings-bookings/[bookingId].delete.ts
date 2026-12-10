// Team-based endpoint - requires @fyit/crouton-auth package
// The resolveTeamAndCheckMembership utility handles team resolution and auth
import { eq, and } from 'drizzle-orm'
import { useNitroApp } from 'nitropack/runtime'
import { deleteBookingsBooking } from '../../../../database/queries'
import { bookingsBookings } from '../../../../database/schema'
import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'
import { can } from '@fyit/crouton-auth/server/utils/team-auth'

export default defineEventHandler(async (event) => {
  const { bookingId } = getRouterParams(event)
  if (!bookingId) {
    throw createError({ status: 400, statusText: 'Missing booking ID' })
  }
  const { team, user } = await resolveTeamAndCheckMembership(event)

  // The plain row before the delete, for the Activité entry (#4689). A failed read never blocks the delete.
  let existing: Record<string, unknown> | null = null
  try {
    [existing = null] = await (useDB() as any).select().from(bookingsBookings)
      .where(and(eq(bookingsBookings.id, bookingId), eq(bookingsBookings.teamId, team.id)))
  }
  catch { existing = null }

  const result = await deleteBookingsBooking(bookingId, team.id, user.id, { seesAll: await can(team.id, user.id, 'bookings:manage', event) })

  // One Activité `delete`; awaited and guarded: a hook failure never fails the save (#4689)
  try {
    await useNitroApp().hooks.callHook('crouton:activity', {
      event, teamId: team.id, operation: 'delete', collection: 'bookingsBookings',
      itemId: bookingId, before: existing, source: 'crouton-bookings',
    })
  }
  catch (err) { console.error('[bookings-bookings] Activity hook failed:', err) }
  return result
})