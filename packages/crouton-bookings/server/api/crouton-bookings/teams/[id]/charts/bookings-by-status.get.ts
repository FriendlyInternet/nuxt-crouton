/**
 * Bookings by Status chart endpoint
 *
 * Returns booking counts grouped by status for the requesting team.
 * Team-wide needs `bookings:manage` (#4565); `mine=true` counts only your own
 * bookings for any member. Takes the bookings list's filters (#2604, `chart-filters`).
 * Used by the 'bookings:by-status' chart preset.
 */
import { count } from 'drizzle-orm'
import { bookingsBookings } from '../../../../../../collections/bookings/server/database/schema'
import { chartAccess } from '../../../../../utils/chart-filters'

export default defineEventHandler(async (event) => {
  const { where } = await chartAccess(event)
  const db = useDB()

  const rows = await db
    .select({
      status: bookingsBookings.status,
      count: count()
    })
    .from(bookingsBookings)
    .where(where)
    .groupBy(bookingsBookings.status as any)
    .orderBy(count())

  return {
    items: rows.map((r: any) => ({
      status: r.status || 'unknown',
      count: Number(r.count)
    }))
  }
})
