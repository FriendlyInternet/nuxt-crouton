/**
 * #6123 — the product routes import their Nuxt server helpers from `nuxt/server`
 * and read the product id with `{ decode: true }`, so an encoded address still
 * reaches the lookups decoded on any server runtime.
 *
 * The REAL route handlers and the real `getRouterParams` from `nuxt/server` run;
 * only the admin check, the queries, the body and the server hooks are faked.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const h = vi.hoisted(() => ({
  update: vi.fn(async (id: string, _t: string, _u: string, d: any) => ({ id, ...d })),
  remove: vi.fn(async (..._a: any[]) => ({ success: true })),
  hookPayloads: [] as any[]
}))

vi.mock('@fyit/crouton-auth/server/utils/team', () => ({
  requireTeamAdmin: async () => ({ team: { id: 't1' }, user: { id: 'u1' }, membership: { role: 'admin' } })
}))
vi.mock('../collections/products/server/database/queries', () => ({
  updateCatalogProduct: h.update,
  deleteCatalogProduct: h.remove,
  getCatalogProductsByIds: vi.fn(async () => [])
}))
vi.mock('nuxt/server', async orig => ({
  ...(await orig<typeof import('nuxt/server')>()),
  readValidatedBody: async (_e: any, parse: (b: unknown) => unknown) => parse({ title: 'Sea kayak' }),
  useServerHooks: () => ({ callHook: async (_name: string, p: any) => { h.hookPayloads.push(p) } })
}))

beforeEach(() => {
  h.update.mockClear()
  h.remove.mockClear()
  h.hookPayloads.length = 0
  vi.stubGlobal('useDB', () => ({
    select: () => ({ from: () => ({ where: async () => [] }) })
  }))
})
afterEach(() => vi.unstubAllGlobals())

const R = '../collections/products/server/api/teams/[id]/catalog-products'
const ev = () => ({ context: { params: { id: 't1', productId: 'seed%3Ax' } } }) as any
const load = async (p: string) => (await import(/* @vite-ignore */ `${R}/${p}`)).default as (e: any) => Promise<any>

describe('an encoded product id reaches the lookups decoded (#6123)', () => {
  // covers: T3
  it('PATCH seed%3Ax updates seed:x', async () => {
    await (await load('[productId].patch'))(ev())
    expect(h.update).toHaveBeenCalledTimes(1)
    expect(h.update.mock.calls[0]![0]).toBe('seed:x')
  })

  // covers: T3
  it('DELETE seed%3Ax asks before-delete for seed:x and deletes seed:x', async () => {
    await (await load('[productId].delete'))(ev())
    expect(h.hookPayloads[0]).toMatchObject({ teamId: 't1', productId: 'seed:x' })
    expect(h.remove).toHaveBeenCalledTimes(1)
    expect(h.remove.mock.calls[0]![0]).toBe('seed:x')
  })
})
