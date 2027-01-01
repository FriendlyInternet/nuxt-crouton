/**
 * #6112 — the Bookings list widget shows the next three bookings and how many
 * are coming. `upcomingBookings` is the pure part: today or later (by calendar
 * day), earliest first, stable on ties, nothing else filtered.
 *
 * `now` is fixed and dates are built in local time (`new Date(y, m, d)`), so the
 * result does not depend on the runner's time zone.
 */
import { describe, it, expect } from 'vitest'
import { upcomingBookings } from '../app/utils/upcoming-bookings'

const now = new Date(2027, 0, 15, 12)
const day = (offset: number) => new Date(2027, 0, 15 + offset)
const b = (id: string, date: string | Date) => ({ id, date }) as any

describe('upcomingBookings (#6112)', () => {
  it('no bookings → no rows, total 0', () => {
    expect(upcomingBookings([], now)).toEqual({ rows: [], total: 0 })
  })

  it('one booking today → that one, total 1', () => {
    const today = b('t', day(0))
    expect(upcomingBookings([today], now)).toEqual({ rows: [today], total: 1 })
  })

  it('one booking yesterday → no rows, total 0', () => {
    expect(upcomingBookings([b('y', day(-1))], now)).toEqual({ rows: [], total: 0 })
  })

  it('25 bookings on 25 later days, given in reverse → the three earliest, earliest first, total 25', () => {
    const list = Array.from({ length: 25 }, (_, i) => b(`d${i + 1}`, day(i + 1))).reverse()
    const { rows, total } = upcomingBookings(list, now)
    expect(rows.map(r => r.id)).toEqual(['d1', 'd2', 'd3'])
    expect(total).toBe(25)
  })

  it('1000 upcoming bookings → three rows, total 1000', () => {
    const list = Array.from({ length: 1000 }, (_, i) => b(`n${i}`, day(i % 50)))
    const { rows, total } = upcomingBookings(list, now)
    expect(rows).toHaveLength(3)
    expect(total).toBe(1000)
  })

  it('two upcoming, three past → the two, total 2', () => {
    const list = [b('p1', day(-3)), b('u1', day(2)), b('p2', day(-1)), b('u2', day(5)), b('p3', day(-10))]
    const { rows, total } = upcomingBookings(list, now)
    expect(rows.map(r => r.id)).toEqual(['u1', 'u2'])
    expect(total).toBe(2)
  })

  it('date as a string and as a Date → the same result', () => {
    // Date-only strings parse as UTC midnight; keep them ≥ 2 days from `now` so a zone shift can't move them across today.
    const asStrings = [b('a', '2027-01-20'), b('p', '2027-01-10'), b('c', '2027-01-18')]
    const asDates = [b('a', new Date(2027, 0, 20)), b('p', new Date(2027, 0, 10)), b('c', new Date(2027, 0, 18))]
    const s = upcomingBookings(asStrings, now)
    const d = upcomingBookings(asDates, now)
    expect(s.rows.map(r => r.id)).toEqual(['c', 'a'])
    expect(d.rows.map(r => r.id)).toEqual(['c', 'a'])
    expect(s.total).toBe(d.total)
  })

  it('two bookings on the same day keep their input order', () => {
    const list = [b('second', day(3)), b('x', day(1)), b('third', day(3))]
    expect(upcomingBookings(list, now).rows.map(r => r.id)).toEqual(['x', 'second', 'third'])
  })
})
