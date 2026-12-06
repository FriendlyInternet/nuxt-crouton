import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { getTableColumns } from 'drizzle-orm'

// #4813 — the admin list endpoints ask for exactly one Activité entry per save.
// The REAL products + events handlers and their REAL generated queries run over an
// in-memory SQLite; only auth, config capture and the Nitro hook are stubbed.
const DDL = `
CREATE TABLE sales_products (id text primary key, teamId text not null, owner text not null, "order" integer not null, eventId text not null, categoryId text not null, locationId text not null, title text not null, description text, price real not null, isActive integer, requiresRemark integer, remarkPrompt text, hasOptions integer, multipleOptionsAllowed integer, options text, createdAt integer not null, updatedAt integer not null, createdBy text not null, updatedBy text not null);
CREATE TABLE sales_events (id text primary key, teamId text not null, owner text not null, title text not null, slug text not null, description text, eventType text, startDate integer, endDate integer, status text not null, isCurrent integer, requiresClient integer, helperPin text, currency text, metadata text, archivedAt integer, createdAt integer not null, updatedAt integer not null, createdBy text not null, updatedBy text not null);
`

const h = vi.hoisted(() => {
  const state = {
    body: {} as any,
    params: {} as Record<string, string>,
    spy: (() => Promise.resolve()) as (...args: any[]) => any,
    db: null as any
  }
  const g = globalThis as any
  g.defineEventHandler = (fn: any) => fn
  g.useServerTiming = () => ({ start: () => ({ end: () => {} }) })
  g.getRouterParams = () => state.params
  g.readValidatedBody = async (_e: any, parse: (b: unknown) => unknown) => parse(state.body)
  g.createError = (e: any) => Object.assign(new Error(e.statusText), e, { statusCode: e.status })
  g.useDB = () => state.db
  g.assertRefsInTeam = async () => {}
  return state
})

vi.mock('nitropack/runtime', () => ({
  useNitroApp: () => ({ hooks: { callHook: (...args: any[]) => h.spy(...args) } })
}))
vi.mock('@fyit/crouton-auth/server/utils/team', () => ({
  resolveTeamAndCheckMembership: async () => ({ team: { id: 't1' }, user: { id: 'u1' }, membership: { role: 'admin' } })
}))
vi.mock('@fyit/crouton-auth/server/utils/team-auth', () => ({ can: async () => true, requireCan: async () => ({}) }))
vi.mock('../server/utils/config-capture', () => ({ captureConfigWrite: async () => {} }))

import { salesProducts } from '../collections/products/server/database/schema'
import productPost from '../collections/products/server/api/teams/[id]/sales-products/index.post'
import productPatch from '../collections/products/server/api/teams/[id]/sales-products/[productId].patch'
import productDelete from '../collections/products/server/api/teams/[id]/sales-products/[productId].delete'
import eventPost from '../collections/events/server/api/teams/[id]/sales-events/index.post'
import eventPatch from '../collections/events/server/api/teams/[id]/sales-events/[eventId].patch'
import eventDelete from '../collections/events/server/api/teams/[id]/sales-events/[eventId].delete'

type Handler = (e: any) => Promise<any>
let spy: ReturnType<typeof vi.fn>
const ev = () => ({ context: {} })
const calls = () => spy.mock.calls.map(c => c[1])

beforeEach(() => {
  const client = new Database(':memory:')
  client.exec(DDL)
  h.db = drizzle(client)
  h.params = {}
  spy = vi.fn().mockResolvedValue(undefined)
  h.spy = spy
})

afterEach(() => {
  h.db.$client.close()
})

const PRODUCT = { eventId: 'e1', categoryId: 'c1', locationId: 'l1', title: 'Cola', price: 2 }

describe('products list endpoints record Activité (#4813)', () => {
  // covers: T4
  it('POST records one create', async () => {
    h.body = { ...PRODUCT }
    const e = ev()
    const result = await (productPost as Handler)(e)
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]![0]).toBe('crouton:activity')
    expect(calls()[0].event).toBe(e)
    expect(calls()[0]).toMatchObject({ operation: 'create', collection: 'salesProducts', itemId: result.id, teamId: 't1', source: 'crouton-sales' })
  })

  // covers: T4
  it('PATCH price records one update with the old and new price, before is the plain table row', async () => {
    h.body = { ...PRODUCT }
    const created = await (productPost as Handler)(ev())
    spy.mockClear()
    h.params = { productId: created.id }
    h.body = { price: 3.5 }
    await (productPatch as Handler)(ev())
    expect(spy).toHaveBeenCalledTimes(1)
    const payload = calls()[0]
    expect(payload).toMatchObject({ operation: 'update', collection: 'salesProducts', itemId: created.id })
    expect(payload.before.price).toBe(2)
    expect(payload.after.price).toBe(3.5)
    // the plan counted 21 columns; the schema has 20 — compare against the schema itself
    expect(Object.keys(payload.before).sort()).toEqual(Object.keys(getTableColumns(salesProducts)).sort())
    expect(payload.before).not.toHaveProperty('ownerUser')
    expect(payload.before).not.toHaveProperty('createdByUser')
    expect(payload.before).not.toHaveProperty('updatedByUser')
  })

  // covers: T4
  it('DELETE records one delete with the row as before', async () => {
    h.body = { ...PRODUCT }
    const created = await (productPost as Handler)(ev())
    spy.mockClear()
    h.params = { productId: created.id }
    await (productDelete as Handler)(ev())
    expect(spy).toHaveBeenCalledTimes(1)
    expect(calls()[0]).toMatchObject({ operation: 'delete', collection: 'salesProducts', itemId: created.id })
    expect(calls()[0].before.id).toBe(created.id)
  })

  // covers: T4
  it('PATCH and DELETE of a missing id reject with 404 and record nothing', async () => {
    h.params = { productId: 'nope' }
    h.body = { price: 9 }
    await expect((productPatch as Handler)(ev())).rejects.toMatchObject({ status: 404 })
    await expect((productDelete as Handler)(ev())).rejects.toMatchObject({ status: 404 })
    expect(spy).toHaveBeenCalledTimes(0)
  })
})

const EVENT = { title: 'Fest', slug: 'fest', status: 'active', helperPin: '1234' }

describe('events list endpoints record Activité (#4813)', () => {
  // covers: T5
  it('POST, PATCH and DELETE each record one entry with the right operation', async () => {
    h.body = { ...EVENT }
    const created = await (eventPost as Handler)(ev())
    expect(spy).toHaveBeenCalledTimes(1)
    expect(calls()[0]).toMatchObject({ operation: 'create', collection: 'salesEvents', itemId: created.id })
    expect(calls()[0].after).not.toHaveProperty('helperPin')

    h.params = { eventId: created.id }
    h.body = { title: 'Fest 2' }
    await (eventPatch as Handler)(ev())
    expect(spy).toHaveBeenCalledTimes(2)
    expect(calls()[1]).toMatchObject({ operation: 'update', collection: 'salesEvents', itemId: created.id })
    expect(calls()[1].before.title).toBe('Fest')
    expect(calls()[1].after.title).toBe('Fest 2')

    await (eventDelete as Handler)(ev())
    expect(spy).toHaveBeenCalledTimes(3)
    expect(calls()[2]).toMatchObject({ operation: 'delete', collection: 'salesEvents', itemId: created.id })
    expect(calls()[2].before.id).toBe(created.id)
  })

  // covers: T5
  it('a PATCH that sets helperPin keeps it out of Activité but still returns it', async () => {
    h.body = { ...EVENT }
    const created = await (eventPost as Handler)(ev())
    spy.mockClear()
    h.params = { eventId: created.id }
    h.body = { helperPin: '9999' }
    const response = await (eventPatch as Handler)(ev())
    expect(response.helperPin).toBe('9999')
    expect(spy).toHaveBeenCalledTimes(1)
    expect(calls()[0].before).not.toHaveProperty('helperPin')
    expect(calls()[0].after).not.toHaveProperty('helperPin')
  })

  // covers: T5
  it('PATCH and DELETE of a missing id reject with 404 and record nothing', async () => {
    h.params = { eventId: 'nope' }
    h.body = { title: 'X' }
    await expect((eventPatch as Handler)(ev())).rejects.toMatchObject({ status: 404 })
    await expect((eventDelete as Handler)(ev())).rejects.toMatchObject({ status: 404 })
    expect(spy).toHaveBeenCalledTimes(0)
  })
})
