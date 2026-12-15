/**
 * #4948 — the per-day booking indicators moved out of Calendar.vue into
 * `utils/day-indicators.ts`, so the New booking card's picker draws the same dots
 * from the same rule. Expected values are what Calendar.vue's
 * `getIndicatorsForDate` returned before the move (same code, now shared).
 */
import { describe, it, expect } from 'vitest'
import { createDayIndicators, filterCalendarBookings } from '../app/utils/day-indicators'
import type { Booking, LocationData } from '../app/types/booking'

const locations: LocationData[] = [
  { id: 'a', title: 'A', color: '#ff0000', slots: [{ id: 's1', label: '09:00' }, { id: 's2', label: '10:00' }], products: [{ product: 'P', stock: 1 }] },
  { id: 'b', title: 'B', color: '#00ff00', slots: [], products: [{ product: 'Q', stock: 1 }] },
]

const booking = (id: string, location: string, slot: string, product: string, status = 'confirmed'): Booking => ({
  id, teamId: 't', location, date: '2026-11-20', slot, product, quantity: 1, status, createdAt: '2026-11-01',
})

const bookings: Booking[] = [
  booking('b1', 'a', '["s1"]', 'P'),
  booking('b2', 'b', 'null', 'Q'),
  booking('b3', 'a', '["s2"]', 'P', 'cancelled'),
]

const busy = new Date(2026, 10, 20)
const empty = new Date(2026, 10, 21)
const noFilters = { statuses: [], locations: [], showCancelled: false }

function build(filters: { statuses: string[], locations: string[], showCancelled?: boolean } = noFilters) {
  return createDayIndicators({ bookings, locations, filters, allDayLabel: 'All day', titleOf: l => l.title })
}

describe('createDayIndicators (#4948)', () => {
  // covers: T1
  it('a busy day gives one indicator per location with the old slot marks', () => {
    const days = build()
    const [a, b] = days.forDate(busy)
    expect(a!.locationId).toBe('a')
    expect(a!.locationTitle).toBe('A')
    expect(a!.color).toBe('#ff0000')
    expect(a!.bookedSlotIds).toEqual(['s1'])
    expect(a!.cancelledSlotIds).toEqual([])
    expect(a!.bookings.map(x => x.id)).toEqual(['b1'])
    expect(a!.slotStatuses.map(s => s.label)).toEqual(['09:00', '10:00'])
    expect(b!.locationId).toBe('b')
    expect(b!.slots).toEqual([{ id: 'all-day', label: 'All day' }])
    expect(b!.bookedSlotIds).toEqual(['all-day'])
    expect(b!.bookings.map(x => x.id)).toEqual(['b2'])
    expect(days.hasBookings(busy)).toBe(true)
  })

  // covers: T1
  it('an empty day gives indicators with no bookings', () => {
    const days = build()
    const list = days.forDate(empty)
    expect(list.map(i => i.locationId)).toEqual(['a', 'b'])
    expect(list.every(i => i.bookings.length === 0 && i.bookedSlotIds.length === 0)).toBe(true)
    expect(days.hasBookings(empty)).toBe(false)
  })

  // covers: T1
  it('a location filter shows only that location', () => {
    const days = build({ statuses: [], locations: ['a'], showCancelled: false })
    expect(days.visibleLocations.map(l => l.id)).toEqual(['a'])
    expect(days.forDate(busy).map(i => i.locationId)).toEqual(['a'])
    expect(days.filtered.map(x => x.id)).toEqual(['b1'])
  })

  // covers: T1
  it('a cancelled booking is hidden unless showCancelled', () => {
    expect(build().forDate(busy)[0]!.cancelledSlotIds).toEqual([])
    const shown = build({ statuses: [], locations: [], showCancelled: true })
    const a = shown.forDate(busy)[0]!
    expect(a.cancelledSlotIds).toEqual(['s2'])
    expect(a.bookings.map(x => x.id)).toEqual(['b1', 'b3'])
  })

  // covers: T1
  it('filterCalendarBookings applies the legacy statuses filter', () => {
    expect(filterCalendarBookings(bookings, { statuses: ['cancelled'], locations: [], showCancelled: true }).map(x => x.id)).toEqual(['b3'])
  })
})
