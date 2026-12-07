/**
 * Update a booking - the owner or a member with `bookings:manage` (#3135, #4108). Other members get 403.
 */
import { z } from 'zod'
import { eq, and } from 'drizzle-orm'
import { useNitroApp } from 'nitropack/runtime'
import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'
import { can } from '@fyit/crouton-auth/server/utils/team-auth'
import { patchBookingGuarded } from '../../../../../../utils/booking-capacity'
import { bookingsBookings } from '../../../../../../../collections/bookings/server/database/schema'
import { bookingsLocations } from '../../../../../../../collections/locations/server/database/schema'

const updateSchema = z.object({
  location: z.string().optional(),
  date: z.string().optional(),
  slot: z.union([z.string(), z.array(z.string())]).optional(),
  group: z.string().nullable().optional(),
  status: z.enum(['pending', 'confirmed', 'cancelled']).optional(),
  // Must be one the booking's location lists (#4044)
  product: z.string().min(1).nullish(),
  // Re-checked against the product's stock; 409 when it doesn't fit (#4112)
  quantity: z.number().int().min(1).optional(),
})

export default defineEventHandler(async (event) => {
  const { team, user } = await resolveTeamAndCheckMembership(event)
  const db = useDB()

  const bookingId = getRouterParam(event, 'bookingId')
  if (!bookingId) {
    throw createError({
      status: 400,
      statusText: 'Booking ID is required',
    })
  }

  // The full row: used for the owner check and as Activité's `before` (#4690)
  const [before] = await db.select().from(bookingsBookings)
    .where(and(eq(bookingsBookings.id as any, bookingId), eq(bookingsBookings.teamId as any, team.id)))
  const isAdmin = await can(team.id, user.id, 'bookings:manage', event)
  if (!isAdmin && before && before.owner !== user.id) {
    throw createError({ status: 403, statusText: 'Not your booking' })
  }

  // Validate body
  const body = await readBody(event)
  const parsed = updateSchema.safeParse(body)
  if (!parsed.success) {
    throw createError({
      status: 400,
      statusText: 'Invalid request body',
      data: parsed.error.issues,
    })
  }

  // A booking may only point at its own team's location (#3378)
  await assertRefsInTeam(db, team.id, [
    { field: 'location', table: bookingsLocations, value: parsed.data.location },
  ])

  // Capacity is re-checked when the booking moves or comes back from cancelled (#3379)
  const tz: string = (useRuntimeConfig(event) as any)?.croutonBookings?.timezone || 'Europe/Brussels'
  const updated = await patchBookingGuarded(db, {
    teamId: team.id,
    bookingId,
    userId: user.id,
    ownerId: isAdmin ? undefined : user.id,
    tz,
    patch: parsed.data,
  })

  // One Activité `update` with before/after (a cancel is status → cancelled).
  // Awaited and guarded: a hook failure never fails the save (#4690).
  try {
    await useNitroApp().hooks.callHook('crouton:activity', {
      event,
      teamId: team.id,
      operation: 'update',
      collection: 'bookingsBookings',
      itemId: bookingId,
      before: (before ?? null) as Record<string, unknown> | null,
      after: updated as Record<string, unknown>,
      source: 'crouton-bookings',
    })
  }
  catch (err) {
    console.error('[booking-patch] Activity hook failed:', err)
  }
  return updated
})
