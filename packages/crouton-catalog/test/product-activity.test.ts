import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createTestDb, installGlobals, listeners, type RequestState } from './setup-db'

// #4785 — the REAL product create / update / delete routes on a real in-memory
// SQLite each ask for exactly one Activité entry (`crouton:activity`) after a
// successful save; a 404 asks for none; `before` is the plain row (no joined
// people); a throwing hook never fails the save. Only auth and the Nitro globals
// (incl. the hook bus) are stand-ins. The bus ignores the hook name, so the
// DELETE's before-delete payload reaches the listeners too: count only payloads
// with `collection === 'catalogProducts'`.
vi.mock('@fyit/crouton-auth/server/database/schema/auth', async () => {
  const { sqliteTable, text } = await import('drizzle-orm/sqlite-core')
  return { user: sqliteTable('user', { id: text('id'), name: text('name'), email: text('email'), image: text('image') }) }
})
vi.mock('nuxt/server', async orig => (await import('./setup-db')).nuxtServerModule(orig as any))
vi.mock('@fyit/crouton-auth/server/utils/team', () => ({
  requireTeamAdmin: async () => ({ team: { id: 't1' }, user: { id: 'u1' }, membership: { role: 'admin' } }),
}))

const { client, db } = createTestDb()
const req: RequestState = { params: {}, body: undefined, query: {} }
installGlobals(db, req)

const base = '../collections/products/server/api/teams/[id]/catalog-products'
const postRoute = async () => (await import(`${base}/index.post`)).default
const patchRoute = async () => (await import(`${base}/[productId].patch`)).default
const deleteRoute = async () => (await import(`${base}/[productId].delete`)).default
const row = (id: string) => client.prepare('SELECT * FROM catalog_products WHERE id = ?').get(id) as any

let seen: any[] = []
const activity = () => seen.filter(p => p?.collection === 'catalogProducts')

beforeEach(() => {
  client.exec(`DELETE FROM catalog_products; INSERT INTO catalog_products (id, teamId, owner, "order", title, active, createdAt, updatedAt, createdBy, updatedBy) VALUES ('kayak','t1','u1',0,'Kayak',1,1,1,'u1','u1');`)
  req.params = {}
  req.body = undefined
  listeners.length = 0
  seen = []
  listeners.push((p) => { seen.push(p) })
})
afterEach(() => { listeners.length = 0; vi.restoreAllMocks() })

describe('catalog product writes record one Activité entry (#4785)', () => {
  // covers: T2
  it('create → one `create` entry with the new id', async () => {
    req.body = { title: 'Canoe' }
    const result: any = await (await postRoute())({})
    expect(activity()).toHaveLength(1)
    expect(activity()[0]).toMatchObject({ teamId: 't1', operation: 'create', collection: 'catalogProducts', itemId: result.id, source: 'crouton-catalog' })
    expect(row(result.id).title).toBe('Canoe')
  })

  // covers: T2
  it('update → one `update` entry; before is the plain seeded row, no joined people', async () => {
    req.params = { productId: 'kayak' }
    req.body = { title: 'Sea kayak' }
    await (await patchRoute())({})
    expect(activity()).toHaveLength(1)
    const p = activity()[0]
    expect(p).toMatchObject({ operation: 'update', collection: 'catalogProducts', itemId: 'kayak' })
    expect(p.before.title).toBe('Kayak')
    expect(p.after.title).toBe('Sea kayak')
    for (const k of ['ownerUser', 'createdByUser', 'updatedByUser']) expect(p.before).not.toHaveProperty(k)
  })

  // covers: T2
  it('delete → one `delete` entry with the row as it was', async () => {
    req.params = { productId: 'kayak' }
    expect(await (await deleteRoute())({})).toEqual({ success: true })
    expect(activity()).toHaveLength(1)
    expect(activity()[0]).toMatchObject({ operation: 'delete', collection: 'catalogProducts', itemId: 'kayak' })
    expect(activity()[0].before.title).toBe('Kayak')
    expect(row('kayak')).toBeUndefined()
  })

  // covers: T2
  it('update on an unknown id (404) → no entry', async () => {
    req.params = { productId: 'nope' }
    req.body = { title: 'X' }
    await expect((await patchRoute())({})).rejects.toMatchObject({ status: 404 })
    expect(activity()).toHaveLength(0)
  })

  // covers: T2
  it('delete on an unknown id (404) → no entry', async () => {
    req.params = { productId: 'nope' }
    await expect((await deleteRoute())({})).rejects.toMatchObject({ status: 404 })
    expect(activity()).toHaveLength(0)
  })

  // covers: T2
  it('a hook that throws for the Activité entry does not fail the save', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    listeners.push((p) => { if (p?.collection === 'catalogProducts') throw new Error('listener down') })

    req.body = { title: 'Canoe' }
    const created: any = await (await postRoute())({})
    expect(row(created.id).title).toBe('Canoe')

    req.params = { productId: 'kayak' }
    req.body = { title: 'Sea kayak' }
    await (await patchRoute())({})
    expect(row('kayak').title).toBe('Sea kayak')

    req.body = undefined
    expect(await (await deleteRoute())({})).toEqual({ success: true })
    expect(row('kayak')).toBeUndefined()
  })
})
