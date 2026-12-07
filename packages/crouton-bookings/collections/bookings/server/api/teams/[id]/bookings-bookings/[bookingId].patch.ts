// Team-based endpoint - requires @fyit/crouton-auth package
// The resolveTeamAndCheckMembership utility handles team resolution and auth
// Hand-edited (#3379): moving or re-activating a booking re-checks capacity.
import { z } from 'zod'
import { eq, and } from 'drizzle-orm'
import { useNitroApp } from 'nitropack/runtime'
import { bookingsBookings } from '../../../../database/schema'
import { assertBookingsBookingReferences } from '../../../../database/queries'
import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'
import { can } from '@fyit/crouton-auth/server/utils/team-auth'
import { patchBookingGuarded } from '../../../../../../../server/utils/booking-capacity'

// Hand-added body validation (#3377)
const bodySchema = z.object({
  location: z.string().min(1),
  date: z.coerce.date(),
  slot: z.array(z.string()).min(1),
  group: z.string().nullish(),
  quantity: z.number().int(),
  status: z.string().min(1),
  product: z.string().min(1).nullish()
}).partial().strip()

export default defineEventHandler(async (event) => {
  const { bookingId } = getRouterParams(event)
  if (!bookingId) {
    throw createError({ status: 400, statusText: 'Missing booking ID' })
  }
  const { team, user } = await resolveTeamAndCheckMembership(event)

  const body = await readValidatedBody(event, bodySchema.parse)
  const isAdmin = await can(team.id, user.id, 'bookings:manage', event)
  const tz: string = (useRuntimeConfig(event) as any)?.croutonBookings?.timezone || 'Europe/Brussels'

  await assertBookingsBookingReferences(team.id, body)

  // The plain row before the save, for the Activité entry (#4689). A failed read never blocks the save.
  let existing: Record<string, unknown> | null = null
  try {
    [existing = null] = await (useDB() as any).select().from(bookingsBookings)
      .where(and(eq(bookingsBookings.id, bookingId), eq(bookingsBookings.teamId, team.id)))
  }
  catch { existing = null }

  const result = await patchBookingGuarded(useDB(), {
    teamId: team.id,
    bookingId,
    userId: user.id,
    ownerId: isAdmin ? undefined : user.id,
    tz,
    patch: {
      location: body.location,
      date: body.date as any,
      slot: body.slot,
      group: body.group,
      quantity: body.quantity,
      status: body.status,
      product: body.product,
    },
  })

  // One Activité `update` with before/after; awaited and guarded: a hook failure never fails the save (#4689)
  try {
    await useNitroApp().hooks.callHook('crouton:activity', {
      event, teamId: team.id, operation: 'update', collection: 'bookingsBookings',
      itemId: bookingId, before: existing, after: result as Record<string, unknown>, source: 'crouton-bookings',
    })
  }
  catch (err) { console.error('[bookings-bookings] Activity hook failed:', err) }
  return result
})
