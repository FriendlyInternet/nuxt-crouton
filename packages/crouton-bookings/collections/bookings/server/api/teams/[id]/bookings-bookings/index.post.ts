// Team-based endpoint - requires @fyit/crouton-auth package
// The requireCan utility handles team resolution and auth
// Hand-edited (#3379): picks allowed fields only and checks capacity in the same statement.
import { eq, and } from 'drizzle-orm'
import { nanoid } from 'nanoid'
import { useNitroApp } from 'nitropack/runtime'
import { z } from 'zod'
import { assertBookingsBookingReferences } from '../../../../database/queries'
import { requireCan } from '@fyit/crouton-auth/server/utils/team-auth'
import { bookingsBookings } from '../../../../database/schema'
import { bookingsLocations } from '../../../../../../locations/server/database/schema'
import { LOCATION_COLS, dayRange, validateSelection, guardSql, guardedInsert, runAtomic } from '../../../../../../../server/utils/booking-capacity'

// Hand-added body validation (#3377): wrong types -> 400, unknown/system keys are stripped.
const bodySchema = z.object({
  location: z.string().min(1),
  date: z.coerce.date(),
  slot: z.array(z.string()).min(1),
  group: z.string().nullish(),
  quantity: z.number().int(),
  status: z.string().min(1),
  // The location's only product when none is sent (#4044)
  product: z.string().min(1).nullish()
}).strip()

export default defineEventHandler(async (event) => {
  const { team, user } = await requireCan(event, 'bookings:create')

  const body = await readValidatedBody(event, bodySchema.parse)
  const tz: string = (useRuntimeConfig(event) as any)?.croutonBookings?.timezone || 'Europe/Brussels'
  const db = useDB() as any

  await assertBookingsBookingReferences(team.id, body)

  const [location] = await db.select(LOCATION_COLS).from(bookingsLocations)
    .where(and(eq(bookingsLocations.id as any, body.location), eq(bookingsLocations.teamId as any, team.id)))
  if (!location) throw createError({ status: 404, statusText: 'Location not found' })

  const range = dayRange(body.date, tz)
  if (!range) throw createError({ status: 400, statusText: 'Invalid date' })

  const selection = validateSelection(location, body.slot, body.quantity, body.product)
  const guard = guardSql({ teamId: team.id, locationId: location.id, range, selection })
  const id = nanoid()
  await runAtomic(db, [guardedInsert({
    id, teamId: team.id, owner: user.id, location: location.id, storedTs: range.storedTs,
    slot: selection.slot, group: body.group || null, quantity: selection.quantity,
    status: body.status || 'active', product: selection.product, by: user.id, nowTs: Math.floor(Date.now() / 1000),
  }, guard)], 'No room left for that booking')

  const [booking] = await db.select().from(bookingsBookings).where(eq(bookingsBookings.id as any, id))

  // One Activité `create`; awaited and guarded: a hook failure never fails the save (#4689)
  try {
    await useNitroApp().hooks.callHook('crouton:activity', {
      event, teamId: team.id, operation: 'create', collection: 'bookingsBookings',
      itemId: id, after: booking as Record<string, unknown>, source: 'crouton-bookings',
    })
  }
  catch (err) { console.error('[bookings-bookings] Activity hook failed:', err) }
  return booking
})
