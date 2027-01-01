/**
 * The Bookings list widget's summary (#6112) — pure, no Vue.
 *
 * A booking is upcoming when its calendar day (local time) is today or later.
 * `rows` = the first `limit` upcoming bookings, earliest first; bookings on the
 * same day keep their input order (stable sort). `total` = all upcoming ones.
 * Nothing else is filtered: the store already applied locations / cancelled.
 */
import { toDateKey } from '@fyit/crouton-core/shared/utils/date'
import type { Booking } from '../types/booking'

export function upcomingBookings(
  bookings: Booking[],
  now: Date,
  limit = 3,
): { rows: Booking[], total: number } {
  const today = toDateKey(now)
  const upcoming = bookings
    .map(booking => ({ booking, key: toDateKey(new Date(booking.date)) }))
    .filter(entry => entry.key >= today)
    // `YYYY-MM-DD` keys compare as strings; Array.prototype.sort is stable.
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
  return { rows: upcoming.slice(0, limit).map(entry => entry.booking), total: upcoming.length }
}
