/**
 * #2604 — the bookings chart endpoints take the bookings list's filters, so a chart
 * next to the list counts exactly the bookings the list shows.
 *
 * Runs the REAL chart handlers and the REAL `chartFilterConditions` over an
 * in-memory SQLite, and compares their counts with the REAL list rule
 * (`createBookingsStore(...).filteredBookings`). Only the auth helpers (switchable
 * role + user) and the Nitro globals are stand-ins — the same harness as
 * `booking-charts.test.ts` (#4565). The real `requireCan` / `can()` is proven by
 * crouton-auth's own tests.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ref } from 'vue'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { and, eq } from 'drizzle-orm'
import { chartFilterConditions } from '../server/utils/chart-filters'
import { bookingsBookings } from '../collections/bookings/server/database/schema'
import { createBookingsStore, type BookingsFilterState } from '../app/composables/useBookingsStore'

const h = vi.hoisted(() => ({ role: 'owner', userId: 'u1', asked: [] as string[], membershipChecks: 0 }))
const ctx = () => ({ team: { id: 't1', metadata: {} }, user: { id: h.userId }, membership: { role: h.role } })
vi.mock('@fyit/crouton-auth/server/utils/team-auth', async () => {
  const { teamAuthStub } = await import('./stubs/team-auth')
  const stub = teamAuthStub(() => ctx())
  h.asked = stub.asked
  return {
    ...stub.module,
    resolveTeamAndCheckMembership: async () => {
      h.membershipChecks++
      return ctx()
    },
  }
})

const client = new Database(':memory:')
client.exec(`
CREATE TABLE bookings_locations (id text primary key, teamId text not null, owner text, "order" integer, title text, color text, street text, zip text, city text, location text, content text, allowedMemberIds text, slots text, openDays text, slotSchedule text, blockedDates text, offerFullDay integer, maxBookingsPerMonth integer, translations text, createdAt integer, updatedAt integer, createdBy text, updatedBy text, products text);
CREATE TABLE bookings_bookings (id text primary key, teamId text not null, owner text, "order" integer, location text, date integer, slot text, "group" text, quantity integer, status text, createdAt integer, updatedAt integer, createdBy text, updatedBy text, product text);
`)
const db = drizzle(client) as any

type Row = { id: string, teamId: string, location: string, status: string, createdBy: string }
// t1: two locations, statuses incl. cancelled, two users. t2: same location id, never counted.
const ROWS: Row[] = [
  { id: 'b1', teamId: 't1', location: 'l1', status: 'confirmed', createdBy: 'u1' },
  { id: 'b2', teamId: 't1', location: 'l1', status: 'cancelled', createdBy: 'u2' },
  { id: 'b3', teamId: 't1', location: 'l2', status: 'confirmed', createdBy: 'u2' },
  { id: 'b4', teamId: 't1', location: 'l2', status: 'pending', createdBy: 'u1' },
  { id: 'b5', teamId: 't1', location: 'l2', status: 'cancelled', createdBy: 'u1' },
  { id: 'b6', teamId: 't1', location: 'l1', status: 'confirmed', createdBy: 'u2' },
  { id: 'b7', teamId: 't2', location: 'l1', status: 'confirmed', createdBy: 'u1' },
  { id: 'b8', teamId: 't2', location: 'l2', status: 'cancelled', createdBy: 'u3' },
]
const t1Rows = ROWS.filter(r => r.teamId === 't1')

function seed() {
  client.exec('DELETE FROM bookings_locations; DELETE FROM bookings_bookings;')
  const loc = client.prepare('INSERT INTO bookings_locations (id, teamId, title, slots) VALUES (?, ?, ?, ?)')
  loc.run('l1', 't1', 'Gent', JSON.stringify([{ id: 'm1', label: 'Matin' }]))
  loc.run('l2', 't1', 'Brugge', JSON.stringify([{ id: 'm1', label: 'Matin' }]))
  const b = client.prepare(`INSERT INTO bookings_bookings (id, teamId, owner, location, date, slot, "group", quantity, status, createdBy, updatedBy) VALUES (?, ?, ?, ?, 1767398400, '["m1"]', 'kids', 1, ?, ?, ?)`)
  for (const r of ROWS) b.run(r.id, r.teamId, r.createdBy, r.location, r.status, r.createdBy, r.createdBy)
}

const g = globalThis as any
let query: Record<string, unknown> = {}
g.useDB = () => db
g.defineEventHandler = (fn: any) => fn
g.createError = (e: any) => Object.assign(new Error(e.statusText), e)
g.getQuery = () => query
g.useRuntimeConfig = () => ({
  croutonI18n: { supportedLocales: ['fr', 'nl'], defaultLocale: 'fr' },
  croutonBookings: { timezone: 'Europe/Brussels' },
})

beforeEach(() => {
  h.role = 'owner'
  h.userId = 'u1'
  h.asked.length = 0
  h.membershipChecks = 0
  query = {}
  seed()
})

const C = '../server/api/crouton-bookings/teams/[id]/charts'
const ENDPOINTS = ['bookings-by-date', 'bookings-by-group', 'bookings-by-location', 'bookings-by-slot', 'bookings-by-status']
const call = async (name: string) => (await import(`${C}/${name}.get`)).default({})
const total = (items: { count: number }[]) => items.reduce((n, i) => n + Number(i.count), 0)

/** The ids the conditions select among team t1's rows. */
async function selected(q: Record<string, unknown>, userId = 'u1'): Promise<string[]> {
  const rows = await db.select({ id: bookingsBookings.id }).from(bookingsBookings)
    .where(and(eq(bookingsBookings.teamId as any, 't1'), ...chartFilterConditions(q, { id: userId })))
  return rows.map((r: { id: string }) => r.id).sort()
}

/** How many bookings the list shows for these filters — the list's own rule. */
function listCount(rows: Row[], initialFilters: Partial<BookingsFilterState>): number {
  const src = ref(rows as any[])
  return createBookingsStore({ bookings: src, calendarBookings: src, locations: ref([]), readOnly: ref(false), initialFilters }).filteredBookings.value.length
}

describe('chartFilterConditions (#2604)', () => {
  // covers: T1
  it('no params → no conditions (every team booking, like before)', async () => {
    expect(chartFilterConditions({}, { id: 'u1' })).toEqual([])
    expect(await selected({})).toEqual(['b1', 'b2', 'b3', 'b4', 'b5', 'b6'])
  })

  // covers: T1
  it('locations / statuses comma lists; empty lists add nothing; unknown ids match nothing', async () => {
    expect(await selected({ locations: 'l1' })).toEqual(['b1', 'b2', 'b6'])
    expect(await selected({ locations: 'l1, l2' })).toEqual(['b1', 'b2', 'b3', 'b4', 'b5', 'b6'])
    expect(await selected({ locations: ['l2'] })).toEqual(['b3', 'b4', 'b5'])
    expect(await selected({ statuses: 'confirmed' })).toEqual(['b1', 'b3', 'b6'])
    expect(chartFilterConditions({ locations: '', statuses: ' , ' }, { id: 'u1' })).toEqual([])
    expect(await selected({ locations: 'nope' })).toEqual([])
  })

  // covers: T1
  it('showCancelled=false leaves cancelled out; mine=true keeps only the user\'s own', async () => {
    expect(await selected({ showCancelled: 'false' })).toEqual(['b1', 'b3', 'b4', 'b6'])
    expect(await selected({ showCancelled: 'true' })).toEqual(['b1', 'b2', 'b3', 'b4', 'b5', 'b6'])
    expect(await selected({ mine: 'true' }, 'u1')).toEqual(['b1', 'b4', 'b5'])
    expect(await selected({ mine: 'true' }, 'u2')).toEqual(['b2', 'b3', 'b6'])
    expect(await selected({ mine: 'false' })).toHaveLength(6)
  })
})

describe('the chart counts what the list shows (#2604)', () => {
  const cases: { name: string, q: Record<string, string>, f: Partial<BookingsFilterState> }[] = [
    { name: 'no filters (cancelled hidden, as the list starts)', q: { showCancelled: 'false' }, f: {} },
    { name: 'one location', q: { showCancelled: 'false', locations: 'l1' }, f: { locations: ['l1'] } },
    { name: 'both locations', q: { showCancelled: 'false', locations: 'l1,l2' }, f: { locations: ['l1', 'l2'] } },
    { name: 'unknown location', q: { showCancelled: 'false', locations: 'zz' }, f: { locations: ['zz'] } },
    { name: 'statuses=confirmed', q: { showCancelled: 'false', statuses: 'confirmed' }, f: { statuses: ['confirmed'] } },
    { name: 'showCancelled=true', q: { showCancelled: 'true' }, f: { showCancelled: true } },
    { name: 'statuses=cancelled + showCancelled=false', q: { showCancelled: 'false', statuses: 'cancelled' }, f: { statuses: ['cancelled'] } },
    { name: 'one location + showCancelled=true', q: { showCancelled: 'true', locations: 'l2' }, f: { locations: ['l2'], showCancelled: true } },
  ]
  for (const c of cases) {
    // covers: T2
    it(`bookings-by-status, owner, ${c.name}`, async () => {
      query = c.q
      expect(total((await call('bookings-by-status')).items)).toBe(listCount(t1Rows, c.f))
    })
  }

  // covers: T2
  it('statuses=cancelled + showCancelled=false → 0, and the list shows 0 too', async () => {
    query = { showCancelled: 'false', statuses: 'cancelled' }
    expect(total((await call('bookings-by-status')).items)).toBe(0)
    expect(listCount(t1Rows, { statuses: ['cancelled'] })).toBe(0)
  })

  // covers: T2
  it('mine=true counts what the "my bookings" list shows (t1 rows of that user only)', async () => {
    query = { showCancelled: 'true', mine: 'true' }
    expect(total((await call('bookings-by-status')).items)).toBe(listCount(t1Rows.filter(r => r.createdBy === 'u1'), { showCancelled: true }))
    expect(total((await call('bookings-by-status')).items)).toBe(3)
  })

  // covers: T2
  it('t2 is never counted (no filters: the 6 t1 bookings, not 8)', async () => {
    query = { showCancelled: 'true' }
    expect(total((await call('bookings-by-status')).items)).toBe(6)
  })

  for (const name of ENDPOINTS.filter(n => n !== 'bookings-by-status')) {
    // covers: T2
    it(`${name}: one location with cancelled hidden counts what the list shows`, async () => {
      query = { showCancelled: 'false', locations: 'l2', locale: 'fr' }
      expect(total((await call(name)).items)).toBe(listCount(t1Rows, { locations: ['l2'] }))
      expect(total((await call(name)).items)).toBe(2)
    })
  }
})

describe('who may see the numbers matches who may load the list (#2604)', () => {
  for (const name of ENDPOINTS) {
    // covers: T3
    it(`${name}: member without mine → 403 and bookings:manage asked`, async () => {
      h.role = 'member'
      query = { showCancelled: 'true' }
      let result: any
      let status = 200
      try { result = await call(name) }
      catch (e: any) { status = e.status }
      expect(status).toBe(403)
      expect(result?.items).toBeUndefined()
      expect(h.asked).toContain('bookings:manage')
    })

    // covers: T3
    it(`${name}: member with mine=true → 200, only their own t1 bookings`, async () => {
      h.role = 'member'
      h.userId = 'u2'
      query = { showCancelled: 'true', mine: 'true', locale: 'fr' }
      const result = await call(name)
      expect(h.membershipChecks).toBe(1)
      expect(h.asked).not.toContain('bookings:manage')
      expect(total(result.items)).toBe(t1Rows.filter(r => r.createdBy === 'u2').length)
    })
  }

  // covers: T3
  it('an owner with mine=true also gets only their own', async () => {
    h.role = 'owner'
    h.userId = 'u2'
    query = { showCancelled: 'true', mine: 'true' }
    expect(total((await call('bookings-by-status')).items)).toBe(3)
    // u3 has bookings only in t2: nothing in t1
    h.userId = 'u3'
    expect(total((await call('bookings-by-status')).items)).toBe(0)
  })
})

describe('from / to: whole days in the bookings timezone (#3949)', () => {
  // Two extra t1 bookings at 23:30 Brussels on New Year's Eve: 2026 (in) and 2025 (out).
  function seedEdges() {
    const b = client.prepare(`INSERT INTO bookings_bookings (id, teamId, owner, location, date, slot, "group", quantity, status, createdBy, updatedBy) VALUES (?, 't1', 'u1', 'l1', ?, '["m1"]', 'kids', 1, 'confirmed', 'u1', 'u1')`)
    b.run('e2026', Math.floor(Date.parse('2026-12-31T22:30:00Z') / 1000))
    b.run('e2025', Math.floor(Date.parse('2025-12-31T22:30:00Z') / 1000))
  }

  // covers: T4
  it('from=2026-01-01&to=2026-12-31 includes 31 Dec 2026 23:30 and excludes 31 Dec 2025 23:30', async () => {
    seedEdges()
    const ids = await selected({ from: '2026-01-01', to: '2026-12-31' })
    expect(ids).toContain('e2026')
    expect(ids).not.toContain('e2025')
    expect(ids).toEqual(['b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'e2026'])
    expect(await selected({ to: '2025-12-31' })).toEqual(['e2025'])
    expect(await selected({ from: '2027-01-01' })).toEqual([])
  })

  // covers: T4
  it('malformed or impossible days add no condition', async () => {
    for (const q of [{ from: 'garbage' }, { to: '2026-13-01' }, { from: '2026-02-31' }, { from: ['2026-01-01'] }, { to: '' }]) {
      expect(chartFilterConditions(q, { id: 'u1' })).toEqual([])
    }
  })

  // covers: T4
  it('the real bookings-by-status handler with from=garbage → 200 with the full count', async () => {
    seedEdges()
    query = { from: 'garbage' }
    expect(total((await call('bookings-by-status')).items)).toBe(8)
    query = { from: '2026-01-01', to: '2026-12-31' }
    expect(total((await call('bookings-by-status')).items)).toBe(7)
  })

  // covers: T4
  it('period combines with the list filters', async () => {
    seedEdges()
    expect(await selected({ from: '2026-01-01', to: '2026-12-31', locations: 'l1', showCancelled: 'false' })).toEqual(['b1', 'b6', 'e2026'])
  })
})
