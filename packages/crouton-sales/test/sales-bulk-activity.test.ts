import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'

// #4831 — the two kassa bulk writes the browser used to record now ask for ONE
// Activité entry on the server: a product import (one per import, not per row) and
// "Delete all orders" (one per bulk delete, none when nothing was deleted). The REAL
// handlers run over an in-memory SQLite; only auth, the event guard and the Nitro
// hook are stubbed.
const DDL = `
CREATE TABLE sales_products (id text primary key, teamId text not null, owner text not null, "order" integer not null, eventId text not null, categoryId text not null, locationId text not null, title text not null, description text, price real not null, isActive integer, requiresRemark integer, remarkPrompt text, hasOptions integer, multipleOptionsAllowed integer, options text, createdAt integer not null, updatedAt integer not null, createdBy text not null, updatedBy text not null);
CREATE TABLE sales_categories (id text primary key, teamId text not null, owner text not null, eventId text not null, title text not null, displayOrder integer, createdAt integer not null, updatedAt integer not null, createdBy text not null, updatedBy text not null);
CREATE TABLE sales_locations (id text primary key, teamId text not null, owner text not null, eventId text not null, title text not null, requiresHandover integer, createdAt integer not null, updatedAt integer not null, createdBy text not null, updatedBy text not null);
CREATE TABLE sales_orders (id text primary key, teamId text not null, owner text not null, eventId text not null, clientId text, clientName text, eventOrderNumber integer, overallRemarks text, locationRemarks text, isPersonnel integer, status text not null, createdAt integer not null, updatedAt integer not null, createdBy text not null, updatedBy text not null);
CREATE TABLE sales_orderitems (id text primary key, teamId text not null, owner text not null, orderId text not null, productId text not null, quantity integer not null, unitPrice real not null, totalPrice real not null, remarks text, selectedOptions text, createdAt integer not null, updatedAt integer not null, createdBy text not null, updatedBy text not null);
CREATE TABLE print_jobs (id text primary key, source text not null, printer_id text not null, printer_ip text, printer_port integer not null, printer_title text, location_id text, team_id text, event_id text, ref_type text, ref_id text, driver text not null, status text not null, payload text not null, print_mode text not null, error_message text, retry_count text not null, completed_at text, created_at integer not null, updated_at integer not null);
`

const h = vi.hoisted(() => {
  const state = {
    body: {} as any,
    spy: (() => Promise.resolve()) as (...args: any[]) => any,
    db: null as any,
    forbid: false
  }
  const g = globalThis as any
  g.defineEventHandler = (fn: any) => fn
  g.readBody = async () => state.body
  g.createError = (e: any) => Object.assign(new Error(e.statusText), e, { statusCode: e.status })
  g.useDB = () => state.db
  return state
})

vi.mock('nitropack/runtime', () => ({
  useNitroApp: () => ({ hooks: { callHook: (...args: any[]) => h.spy(...args) } })
}))
vi.mock('../server/utils/team-event', () => ({
  requireTeamEvent: async () => ({ team: { id: 't1' }, user: { id: 'u1' }, db: h.db, eventId: 'e1' })
}))
vi.mock('@fyit/crouton-auth/server/utils/team-auth', () => ({
  requireCan: async () => {
    if (h.forbid) throw Object.assign(new Error('Forbidden'), { status: 403, statusCode: 403 })
    return { team: { id: 't1' }, user: { id: 'u1' } }
  }
}))

import importPost from '../server/api/crouton-sales/teams/[id]/events/[eventId]/products/import.post'
import ordersDelete from '../server/api/crouton-sales/teams/[id]/events/[eventId]/orders.delete'

type Handler = (e: any) => Promise<any>
let spy: ReturnType<typeof vi.fn>
const ev = () => ({ context: {} })
const calls = () => spy.mock.calls.map(c => c[1])

beforeEach(() => {
  const client = new Database(':memory:')
  client.exec(DDL)
  h.db = drizzle(client)
  h.forbid = false
  spy = vi.fn().mockResolvedValue(undefined)
  h.spy = spy
})

afterEach(() => {
  h.db.$client.close()
})

describe('kassa product import records one Activité entry (#4831)', () => {
  // covers: T3
  it('an import of 2 products with a new category and location asks for exactly one create', async () => {
    h.body = { paste: 'Name\tPrice\tCategory\tLocation\nPils\t3\tDrank\tBar\nCola\t2\tDrank\tBar' }
    const e = ev()
    const res = await (importPost as Handler)(e)
    expect(res.created).toBe(2)
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]![0]).toBe('crouton:activity')
    expect(calls()[0].event).toBe(e)
    expect(calls()[0]).toMatchObject({ operation: 'create', collection: 'salesProducts', itemId: 'e1', teamId: 't1', source: 'crouton-sales' })
    expect(calls()[0].after).toEqual({ eventId: 'e1', created: 2, createdCategories: ['Drank'], createdLocations: ['Bar'] })
  })

  // covers: T3
  it('an empty paste is refused with 400 and asks for nothing', async () => {
    h.body = { paste: '   ' }
    await expect((importPost as Handler)(ev())).rejects.toMatchObject({ status: 400 })
    expect(spy).toHaveBeenCalledTimes(0)
  })
})

describe('"Delete all orders" records one Activité entry (#4831)', () => {
  const seedOrders = (n: number) => {
    const now = Date.now()
    for (let i = 0; i < n; i++) {
      h.db.$client.prepare(
        'INSERT INTO sales_orders (id, teamId, owner, eventId, status, createdAt, updatedAt, createdBy, updatedBy) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(`o${i}`, 't1', 'u1', 'e1', 'open', now, now, 'u1', 'u1')
    }
  }

  // covers: T3
  it('3 orders → exactly one delete entry with before: { orders: 3 }', async () => {
    seedOrders(3)
    const res = await (ordersDelete as Handler)(ev())
    expect(res.deleted.orders).toBe(3)
    expect(spy).toHaveBeenCalledTimes(1)
    expect(calls()[0]).toMatchObject({ operation: 'delete', collection: 'salesOrders', itemId: 'e1', teamId: 't1', source: 'crouton-sales' })
    expect(calls()[0].before).toEqual({ orders: 3 })
  })

  // covers: T3
  it('0 orders → no entry', async () => {
    const res = await (ordersDelete as Handler)(ev())
    expect(res.deleted.orders).toBe(0)
    expect(spy).toHaveBeenCalledTimes(0)
  })

  // covers: T3
  it('a refused delete (403) asks for nothing and deletes nothing', async () => {
    seedOrders(2)
    h.forbid = true
    await expect((ordersDelete as Handler)(ev())).rejects.toMatchObject({ status: 403 })
    expect(spy).toHaveBeenCalledTimes(0)
    expect(h.db.$client.prepare('SELECT count(*) AS n FROM sales_orders').get().n).toBe(2)
  })
})
