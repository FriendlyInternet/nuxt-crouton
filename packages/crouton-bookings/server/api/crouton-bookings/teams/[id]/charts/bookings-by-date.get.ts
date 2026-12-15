/**
 * Bookings by Date chart endpoint
 *
 * Returns booking counts grouped per month (in the bookings timezone) for the
 * requesting team, labelled in the page's language (e.g. « janv. 2026 »).
 * Team-wide needs `bookings:manage` (#4565); `mine=true` counts only your own
 * bookings for any member. Takes the bookings list's filters (#2604, `chart-filters`).
 * Used by the 'bookings:by-date' chart preset.
 */
import { count } from 'drizzle-orm'
import { bookingsBookings } from '../../../../../../collections/bookings/server/database/schema'
import { chartLocale, chartTimezone, groupByMonth } from '../../../../../utils/booking-charts'
import { chartAccess } from '../../../../../utils/chart-filters'

export default defineEventHandler(async (event) => {
  const { where } = await chartAccess(event)
  const db = useDB()

  const rows = await db
    .select({
      date: bookingsBookings.date,
      count: count()
    })
    .from(bookingsBookings)
    .where(where)
    .groupBy(bookingsBookings.date as any)
    .orderBy(bookingsBookings.date)

  return {
    items: groupByMonth(rows as any[], chartLocale(event), chartTimezone(event))
  }
})
