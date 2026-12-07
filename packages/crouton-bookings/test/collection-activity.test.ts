import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { buildActivityChanges } from '../../crouton-events/server/utils/activity-changes'

// #4689 — the REAL collection PATCH/DELETE handlers and the REAL queries, over an in-memory
// SQLite. Only auth, the Nitro globals and the Nitro hook bus are stand-ins: the hook bus is a
// spy so each case can see exactly which `crouton:activity` call the handler made.
const spy = vi.hoisted(() => ({ callHook: null as any }))

vi.mock('nitropack/runtime', () => ({ useNitroApp: () => ({ hooks: { callHook: (...a: any[]) => spy.callHook(...a) } }) }))
vi.mock('~~/server/db/schema', async () => {
  const { sqliteTable, text } = await import('drizzle-orm/sqlite-core')
  return { user: sqliteTable('user', { id: text('id'), name: text('name'), email: text('email'), image: text('image') }) }
})
vi.mock('@fyit/crouton-auth/server/utils/team', () => ({
  requireTeamAdmin: async () => ({ team: { id: 't1' }, user: { id: 'u1' }, membership: { role: 'admin' } }),
}))
vi.mock('@fyit/crouton-auth/server/utils/team-auth', async () => {
  const { teamAuthStub } = await import('./stubs/team-auth')
  return teamAuthStub(() => ({ team: { id: 't1' }, user: { id: 'u1' }, membership: { role: 'admin' } })).module
})

const DDL = `
CREATE TABLE bookings_locations (id text primary key, teamId text not null, owner text not null, "order" integer not null, title text not null, color text, street text, zip text, city text, location text, content text, allowedMemberIds text, slots text, products text, openDays text, slotSchedule text, blockedDates text, offerFullDay integer, maxBookingsPerMonth integer, translations text, createdAt integer not null, updatedAt integer not null, createdBy text not null, updatedBy text not null);
CREATE TABLE catalog_products (id text primary key, teamId text not null, owner text not null, "order" integer not null, title text not null, description text, active integer, translations text, createdAt integer not null, updatedAt integer not null, createdBy text not null, updatedBy text not null);
CREATE TABLE bookings_emailtemplates (id text primary key, teamId text not null, owner text not null, "order" integer not null, name text not null, subject text not null, body text not null, fromEmail text not null, triggerType text not null, recipientType text not null, isActive integer, daysOffset integer, locationId text, translations text, createdAt integer not null, updatedAt integer not null, createdBy text not null, updatedBy text not null);
INSERT INTO bookings_locations (id, teamId, owner, "order", title, slots, products, blockedDates, createdAt, updatedAt, createdBy, updatedBy)
  VALUES ('l1','t1','u1',0,'Old',null,'[{"product":"loc-l1","stock":1}]',null,1,1,'u1','u1');
INSERT INTO bookings_emailtemplates (id, teamId, owner, "order", name, subject, body, fromEmail, triggerType, recipientType, isActive, createdAt, updatedAt, createdBy, updatedBy)
  VALUES ('e1','t1','u1',0,'Welcome','Hi','Body','a@b.c','booking_created','customer',1,1,1,'u1','u1');
`

let db: any
let body: any
let params: Record<string, string> = {}
const L = '../collections/locations/server/api/teams/[id]/bookings-locations'
const E = '../collections/emailtemplates/server/api/teams/[id]/bookings-emailtemplates'
const run = async (p: string, event: any = {}) => (await import(p)).default(event)
const locRow = (id: string) => db.$client.prepare('select * from bookings_locations where id = ?').get(id)
const activityCalls = () => spy.callHook.mock.calls.filter((c: any[]) => c[0] === 'crouton:activity')

beforeEach(() => {
  spy.callHook = vi.fn(async () => undefined)
  const client = new Database(':memory:')
  client.exec(DDL)
  db = drizzle(client)
  params = {}
  vi.stubGlobal('defineEventHandler', (fn: any) => fn)
  vi.stubGlobal('createError', (e: any) => Object.assign(new Error(e.statusText), e))
  vi.stubGlobal('useDB', () => db)
  vi.stubGlobal('assertRefsInTeam', async () => undefined)
  vi.stubGlobal('getRouterParams', () => params)
  vi.stubGlobal('readValidatedBody', async (_e: any, parse: (b: unknown) => unknown) => parse(body))
  vi.stubGlobal('useRuntimeConfig', () => ({ croutonI18n: { supportedLocales: ['en', 'nl'], defaultLocale: 'en' } }))
})
afterEach(() => { db.$client.close(); vi.unstubAllGlobals() })

describe('collection saves record one Activité entry on the server (#4689)', () => {
  // covers: T1
  it('C1 a location PATCH calls crouton:activity once with the request and before/after', async () => {
    const event = { marker: 'request' }
    params = { locationId: 'l1' }
    body = { title: 'New' }
    await run(`${L}/[locationId].patch`, event)
    expect(activityCalls()).toHaveLength(1)
    expect(spy.callHook).toHaveBeenCalledTimes(1)
    const [name, payload] = spy.callHook.mock.calls[0]
    expect(name).toBe('crouton:activity')
    expect(payload).toMatchObject({ operation: 'update', collection: 'bookingsLocations', teamId: 't1', itemId: 'l1', source: 'crouton-bookings' })
    expect(payload.event).toBe(event)
    expect(payload.before.title).toBe('Old')
    expect(payload.after.title).toBe('New')
  })

  // covers: T1
  it('C2 a location PATCH on an unknown id rejects with 404 and records nothing', async () => {
    params = { locationId: 'nope' }
    body = { title: 'New' }
    await expect(run(`${L}/[locationId].patch`)).rejects.toMatchObject({ status: 404 })
    expect(spy.callHook).not.toHaveBeenCalled()
  })

  // covers: T1
  it('C3 a failing hook never fails the save', async () => {
    spy.callHook = vi.fn(async () => { throw new Error('boom') })
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    params = { locationId: 'l1' }
    body = { title: 'New' }
    await expect(run(`${L}/[locationId].patch`)).resolves.toMatchObject({ title: 'New' })
    expect(locRow('l1').title).toBe('New')
    expect(spy.callHook).toHaveBeenCalledTimes(1)
    errSpy.mockRestore()
  })

  // covers: T1
  it('C4 a location DELETE calls crouton:activity once with the plain row as before', async () => {
    params = { locationId: 'l1' }
    await run(`${L}/[locationId].delete`)
    expect(activityCalls()).toHaveLength(1)
    const [, payload] = activityCalls()[0]
    expect(payload).toMatchObject({ operation: 'delete', collection: 'bookingsLocations', itemId: 'l1' })
    expect(payload.before.id).toBe('l1')
    expect(payload.before).not.toHaveProperty('ownerUser')
    expect(payload.before).not.toHaveProperty('createdByUser')
    expect(payload.before).not.toHaveProperty('updatedByUser')
    expect(locRow('l1')).toBeUndefined()
  })

  // covers: T1
  it('C5 a title-only location PATCH diffs to exactly one change: title', async () => {
    params = { locationId: 'l1' }
    body = { title: 'New' }
    await run(`${L}/[locationId].patch`)
    const [, payload] = activityCalls()[0]
    const changes = buildActivityChanges('update', payload.before, payload.after)
    expect(changes).toHaveLength(1)
    expect(changes[0]).toMatchObject({ fieldName: 'title' })
  })

  // covers: T1
  it('C6 an email-template DELETE records one delete entry for bookingsEmailtemplates', async () => {
    params = { emailtemplateId: 'e1' }
    await run(`${E}/[emailtemplateId].delete`)
    expect(activityCalls()).toHaveLength(1)
    const [, payload] = activityCalls()[0]
    expect(payload).toMatchObject({ operation: 'delete', collection: 'bookingsEmailtemplates', itemId: 'e1' })
    expect(payload.before.name).toBe('Welcome')
  })
})
