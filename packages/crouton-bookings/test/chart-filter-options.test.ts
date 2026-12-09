/**
 * #3949 — `charts/filter-options?key=location|status` gives the chart filter bar
 * its choices, with the same access as the charts.
 *
 * Runs the REAL handler over an in-memory SQLite. Only the auth helpers
 * (switchable role) and the Nitro globals are stand-ins — the same harness as
 * `chart-filters.test.ts` (#2604). The real `requireCan` / `can()` is proven by
 * crouton-auth's own tests.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'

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
CREATE TABLE bookings_settings (id text primary key, teamId text not null, owner text, "order" integer, statuses text, groups text, sendEmails integer default 1, createdAt integer, updatedAt integer, createdBy text, updatedBy text);
`)
const db = drizzle(client) as any

function seed() {
  client.exec('DELETE FROM bookings_locations; DELETE FROM bookings_bookings; DELETE FROM bookings_settings;')
  const loc = client.prepare('INSERT INTO bookings_locations (id, teamId, title, translations) VALUES (?, ?, ?, ?)')
  loc.run('l1', 't1', 'Gent', JSON.stringify({ fr: { title: 'Gand' } }))
  loc.run('l2', 't1', 'Brugge', null)
  loc.run('l3', 't1', 'Antwerpen', null)
  loc.run('lx', 't2', 'Aalst', null)
  const b = client.prepare(`INSERT INTO bookings_bookings (id, teamId, location, date, status, createdBy, updatedBy) VALUES (?, ?, 'l1', 1767398400, ?, 'u1', 'u1')`)
  b.run('b1', 't1', 'confirmed')
  b.run('b2', 't1', 'cancelled')
  b.run('b3', 't1', 'confirmed')
  b.run('b4', 't2', 'weird')
}

const g = globalThis as any
let query: Record<string, unknown> = {}
g.useDB = () => db
g.defineEventHandler = (fn: any) => fn
g.createError = (e: any) => Object.assign(new Error(e.statusText || e.message), e)
g.getQuery = () => query
g.useRuntimeConfig = () => ({
  croutonI18n: { supportedLocales: ['fr', 'nl', 'en'], defaultLocale: 'fr' },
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

const call = async () => (await import('../server/api/crouton-bookings/teams/[id]/charts/filter-options.get')).default({})

describe('charts/filter-options (#3949)', () => {
  // covers: T5
  it('key=location → only this team\'s locations, labelled in the locale, sorted by label', async () => {
    query = { key: 'location', locale: 'fr' }
    const { items } = await call()
    expect(items).toEqual([
      { value: 'l3', label: 'Antwerpen' },
      { value: 'l2', label: 'Brugge' },
      { value: 'l1', label: 'Gand' },
    ])
    expect(items.map((i: any) => i.value)).not.toContain('lx')
    query = { key: 'location', locale: 'nl' }
    expect((await call()).items.map((i: any) => i.label)).toEqual(['Antwerpen', 'Brugge', 'Gent'])
  })

  // covers: T5
  it('key=status with no settings → this team\'s distinct statuses, built-in labels', async () => {
    query = { key: 'status', locale: 'fr' }
    const { items } = await call()
    expect(items).toEqual([
      { value: 'cancelled', label: 'Annulé' },
      { value: 'confirmed', label: 'Confirmed' },
    ])
    expect(items.map((i: any) => i.value)).not.toContain('weird')
  })

  // covers: T5
  it('key=status with settings → the settings statuses, translated label first', async () => {
    client.prepare('INSERT INTO bookings_settings (id, teamId, statuses) VALUES (?, ?, ?)').run('s1', 't1', JSON.stringify([
      { id: '1', value: 'confirmed', label: 'Confirmed', translations: { label: { fr: 'Confirmé' } } },
      { id: '2', value: 'cancelled', label: '' },
      { id: '3', value: 'noshow' },
    ]))
    query = { key: 'status', locale: 'fr' }
    expect((await call()).items).toEqual([
      { value: 'confirmed', label: 'Confirmé' },
      { value: 'cancelled', label: 'Annulé' },
      { value: 'noshow', label: 'Noshow' },
    ])
  })

  // covers: T5
  it('an unknown key → 400', async () => {
    query = { key: 'nope' }
    let status = 200
    try { await call() }
    catch (e: any) { status = e.status }
    expect(status).toBe(400)
  })

  // covers: T5
  it('a member without mine → 403, and bookings:manage was asked', async () => {
    h.role = 'member'
    query = { key: 'location' }
    let status = 200
    let result: any
    try { result = await call() }
    catch (e: any) { status = e.status }
    expect(status).toBe(403)
    expect(result).toBeUndefined()
    expect(h.asked).toContain('bookings:manage')
  })

  // covers: T5
  it('a member with mine=true may load the choices', async () => {
    h.role = 'member'
    query = { key: 'location', mine: 'true', locale: 'nl' }
    expect((await call()).items).toHaveLength(3)
    expect(h.membershipChecks).toBe(1)
  })
})
