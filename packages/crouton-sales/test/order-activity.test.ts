import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'

// #4767 — every order save through the three kassa order endpoints (punch,
// cancel, delete) asks for exactly one Activité entry with the request passed
// along; a refused or no-op save asks for none; a failing hook never fails the
// save. The REAL handlers run over an in-memory SQLite with the real schemas.
const DDL = `
CREATE TABLE sales_orders (id text primary key, teamId text not null, owner text not null, eventId text not null, clientId text, clientName text, eventOrderNumber integer, overallRemarks text, locationRemarks text, isPersonnel integer, status text not null, createdAt integer not null, updatedAt integer not null, createdBy text not null, updatedBy text not null);
CREATE TABLE sales_orderitems (id text primary key, teamId text not null, owner text not null, orderId text not null, productId text not null, quantity integer not null, unitPrice real not null, totalPrice real not null, remarks text, selectedOptions text, createdAt integer not null, updatedAt integer not null, createdBy text not null, updatedBy text not null);
CREATE TABLE print_jobs (id text primary key, source text not null, printer_id text not null, printer_ip text, printer_port integer not null, printer_title text, location_id text, team_id text, event_id text, ref_type text, ref_id text, driver text not null, status text not null, payload text not null, print_mode text not null, error_message text, retry_count text not null, completed_at text, created_at integer not null, updated_at integer not null);
`

const h = vi.hoisted(() => ({
  body: {} as any,
  params: {} as Record<string, string>,
  spy: (() => Promise.resolve()) as (...args: any[]) => any,
  db: null as any,
  priceImpl: null as null | ((...args: any[]) => any)
}))

vi.mock('nitropack/runtime', () => ({
  useNitroApp: () => ({ hooks: { callHook: (...args: any[]) => h.spy(...args) } })
}))
vi.mock('@fyit/crouton-auth/server/utils/team-auth', () => ({
  requireCan: async () => ({ team: { id: 't1' }, user: { id: 'u1', name: 'Admin Bo' } })
}))
vi.mock('@fyit/crouton-auth/server/database/schema/auth', () => ({ organization: {} }))
vi.mock('../server/utils/require-scoped-event', () => ({
  requireScopedEvent: async () => ({
    eventId: 'e1',
    db: h.db,
    access: { id: 'acc1', displayName: 'Helper Ann', organizationId: 't1' },
    salesEvent: { id: 'e1', teamId: 't1', title: 'Event', currency: 'EUR' }
  })
}))
vi.mock('../server/utils/price-order-items', () => ({
  orderClient: async () => ({ clientId: null, clientName: null }),
  priceOrderItems: async (...args: any[]) => {
    if (h.priceImpl) {
      const impl = h.priceImpl
      h.priceImpl = null
      return impl(...args)
    }
    return args[1].items.map((i: any) => ({ productId: i.productId, quantity: i.quantity, unitPrice: 2, totalPrice: 2 * i.quantity }))
  }
}))
vi.mock('../server/utils/sync-outbox', () => ({ recordOutboxEvents: async () => undefined }))

type Handler = (e: any) => Promise<any>
let punch: Handler
let cancel: Handler
let remove: Handler
let spy: ReturnType<typeof vi.fn>

const orderRows = () => h.db.$client.prepare('select * from sales_orders').all()
const newEv = () => ({ context: {} })

beforeEach(async () => {
  const client = new Database(':memory:')
  client.exec(DDL)
  h.db = drizzle(client)
  h.body = { items: [{ productId: 'p1', quantity: 1 }] }
  h.params = { id: 't1', eventId: 'e1' }
  h.priceImpl = null
  spy = vi.fn().mockResolvedValue(undefined)
  h.spy = spy
  vi.stubGlobal('defineEventHandler', (fn: any) => fn)
  vi.stubGlobal('createError', (e: any) => Object.assign(new Error(e.statusText), e, { statusCode: e.status }))
  vi.stubGlobal('useDB', () => h.db)
  vi.stubGlobal('readBody', async () => h.body)
  vi.stubGlobal('getRouterParam', (_e: any, k: string) => h.params[k])
  vi.stubGlobal('useRuntimeConfig', () => ({}))
  punch = (await import('../server/api/crouton-sales/events/[eventId]/orders/index.post')).default as Handler
  cancel = (await import('../server/api/crouton-sales/teams/[id]/events/[eventId]/orders/[orderId]/cancel.post')).default as Handler
  remove = (await import('../server/api/crouton-sales/teams/[id]/events/[eventId]/orders/[orderId].delete')).default as Handler
})

afterEach(() => {
  h.db.$client.close()
  vi.unstubAllGlobals()
})

async function punchOne(): Promise<string> {
  const res = await punch(newEv())
  h.params.orderId = res.order.id
  return res.order.id
}

describe('order saves record Activité (#4767)', () => {
  // covers: T1
  it('punching an order records one create with the request and the helper name', async () => {
    const ev = newEv()
    const res = await punch(ev)
    expect(spy).toHaveBeenCalledTimes(1)
    const [name, payload] = spy.mock.calls[0]!
    expect(name).toBe('crouton:activity')
    expect(payload.event).toBe(ev)
    expect(payload).toMatchObject({
      teamId: 't1',
      operation: 'create',
      collection: 'salesOrders',
      itemId: res.order.id,
      actor: { name: 'Helper Ann' },
      source: 'crouton-sales'
    })
    expect(payload.after.id).toBe(res.order.id)
  })

  // covers: T2
  it('a refused punch records nothing', async () => {
    h.body = { items: [] }
    await expect(punch(newEv())).rejects.toMatchObject({ status: 400 })
    expect(spy).toHaveBeenCalledTimes(0)
    expect(orderRows()).toHaveLength(0)

    h.body = { items: [{ productId: 'p1', quantity: 1 }] }
    h.priceImpl = async () => { throw createError({ status: 400, statusText: 'Unknown product' }) }
    await expect(punch(newEv())).rejects.toMatchObject({ status: 400 })
    expect(spy).toHaveBeenCalledTimes(0)
    expect(orderRows()).toHaveLength(0)
  })

  // covers: T3
  it('cancelling an open order records one update with before and after', async () => {
    const orderId = await punchOne()
    spy.mockClear()
    const ev = newEv()
    await expect(cancel(ev)).resolves.toMatchObject({ success: true, outcome: 'cancelled' })
    expect(spy).toHaveBeenCalledTimes(1)
    const [name, payload] = spy.mock.calls[0]!
    expect(name).toBe('crouton:activity')
    expect(payload.event).toBe(ev)
    expect(payload).toMatchObject({ operation: 'update', collection: 'salesOrders', itemId: orderId, teamId: 't1', source: 'crouton-sales' })
    expect(payload.before.status).toBe('pending')
    expect(payload.after.status).toBe('cancelled')
  })

  // covers: T4
  it('cancelling an already-cancelled order records nothing', async () => {
    await punchOne()
    await cancel(newEv())
    spy.mockClear()
    await expect(cancel(newEv())).resolves.toMatchObject({ success: true, outcome: 'already-cancelled' })
    expect(spy).toHaveBeenCalledTimes(0)
  })

  // covers: T5
  it('deleting an order records one delete with the full row as before', async () => {
    const orderId = await punchOne()
    spy.mockClear()
    const ev = newEv()
    await expect(remove(ev)).resolves.toMatchObject({ success: true })
    expect(spy).toHaveBeenCalledTimes(1)
    const [name, payload] = spy.mock.calls[0]!
    expect(name).toBe('crouton:activity')
    expect(payload.event).toBe(ev)
    expect(payload).toMatchObject({ operation: 'delete', collection: 'salesOrders', itemId: orderId, teamId: 't1', source: 'crouton-sales' })
    expect(payload.before.id).toBe(orderId)
    expect(payload.before.status).toBe('pending')
    expect(payload.before.owner).toBe('Helper Ann')
  })

  // covers: T6
  it('a rejecting hook never fails the save', async () => {
    h.spy = vi.fn().mockRejectedValue(new Error('boom'))
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await punch(newEv())
    expect(res.order).toBeTruthy()
    h.params.orderId = res.order.id
    await expect(cancel(newEv())).resolves.toMatchObject({ success: true, outcome: 'cancelled' })
    await expect(remove(newEv())).resolves.toMatchObject({ success: true })
    expect(orderRows()).toHaveLength(0)
    errSpy.mockRestore()
  })
})
