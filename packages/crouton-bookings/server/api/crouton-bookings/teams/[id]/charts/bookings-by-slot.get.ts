/**
 * Bookings by Slot chart endpoint
 *
 * Returns booking counts per time-slot LABEL for the requesting team: slot ids
 * are resolved to their location's label in the page's language, and the same
 * label at two locations is merged into one item. Most booked first.
 * Team-wide needs `bookings:manage` (#4565); `mine=true` counts only your own
 * bookings for any member. Takes the bookings list's filters (#2604, `chart-filters`).
 * Used by the 'bookings:by-slot' chart preset.
 */
import { count, eq } from 'drizzle-orm'
import { bookingsBookings } from '../../../../../../collections/bookings/server/database/schema'
import { bookingsLocations } from '../../../../../../collections/locations/server/database/schema'
import { chartLocale, countBySlotLabel } from '../../../../../utils/booking-charts'
import { chartAccess } from '../../../../../utils/chart-filters'

export default defineEventHandler(async (event) => {
  const { where } = await chartAccess(event)
  const db = useDB()

  const rows = await db
    .select({
      slot: bookingsBookings.slot,
      locationSlots: bookingsLocations.slots,
      count: count()
    })
    .from(bookingsBookings)
    .leftJoin(bookingsLocations as any, eq(bookingsBookings.location as any, bookingsLocations.id))
    .where(where)
    .groupBy(bookingsBookings.location as any, bookingsBookings.slot as any)

  return {
    items: countBySlotLabel(rows as any[], chartLocale(event))
  }
})
