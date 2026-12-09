/**
 * Bookings by Group chart endpoint
 *
 * Returns booking counts grouped by age group / category for the requesting team.
 * Only includes rows where group is set (excludes null/empty).
 * Team-wide needs `bookings:manage` (#4565); `mine=true` counts only your own
 * bookings for any member. Takes the bookings list's filters (#2604, `chart-filters`).
 * Used by the 'bookings:by-group' chart preset.
 */
import { count, isNotNull, and, ne } from 'drizzle-orm'
import { bookingsBookings } from '../../../../../../collections/bookings/server/database/schema'
import { chartAccess } from '../../../../../utils/chart-filters'

export default defineEventHandler(async (event) => {
  const { where } = await chartAccess(event)
  const db = useDB()

  const rows = await db
    .select({
      group: bookingsBookings.group,
      count: count()
    })
    .from(bookingsBookings)
    .where(and(
      where,
      isNotNull(bookingsBookings.group as any),
      ne(bookingsBookings.group as any, '')
    ))
    .groupBy(bookingsBookings.group as any)
    .orderBy(count())

  return {
    items: rows.map((r: any) => ({
      group: r.group!,
      count: Number(r.count)
    }))
  }
})
