/**
 * Bookings by Location chart endpoint
 *
 * Returns booking counts grouped by location for the requesting team.
 * Joins with locations table to get the human-readable location title.
 * Team-wide needs `bookings:manage` (#4565); `mine=true` counts only your own
 * bookings for any member. Takes the bookings list's filters (#2604, `chart-filters`).
 * Used by the 'bookings:by-location' chart preset.
 */
import { count, eq } from 'drizzle-orm'
import { bookingsBookings } from '../../../../../../collections/bookings/server/database/schema'
import { bookingsLocations } from '../../../../../../collections/locations/server/database/schema'
import { chartAccess } from '../../../../../utils/chart-filters'

export default defineEventHandler(async (event) => {
  const { where } = await chartAccess(event)
  const db = useDB()

  const rows = await db
    .select({
      location: bookingsLocations.title,
      count: count()
    })
    .from(bookingsBookings)
    .leftJoin(bookingsLocations as any, eq(bookingsBookings.location as any, bookingsLocations.id))
    .where(where)
    .groupBy(bookingsBookings.location as any)
    .orderBy(count())

  return {
    items: rows.map((r: any) => ({
      location: r.location || 'Unknown',
      count: Number(r.count)
    }))
  }
})
