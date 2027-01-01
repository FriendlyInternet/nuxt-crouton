// @vitest-environment node
/**
 * #6123 — the flow routes import their Nuxt server helpers from `nuxt/server`
 * and read the flow id with `{ decode: true }`, so an encoded address still
 * reaches the flow query decoded on any server runtime.
 *
 * The REAL route handlers and the real `getRouterParam` from `nuxt/server` run;
 * only sign-in, the body and the database are faked. `eq` records which id each
 * query compared `flow_configs.id` with.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const h = vi.hoisted(() => ({ idsQueried: [] as unknown[] }))

vi.mock('@fyit/crouton-auth/server/utils/team', () => ({
  resolveTeamAndCheckMembership: async () => ({ team: { id: 't1' }, user: { id: 'u1' }, membership: { role: 'admin' } })
}))
vi.mock('drizzle-orm', async (orig) => {
  const real = await orig<typeof import('drizzle-orm')>()
  return {
    ...real,
    eq: (col: any, value: unknown) => {
      if (col?.name === 'id') h.idsQueried.push(value)
      return real.eq(col, value)
    }
  }
})
vi.mock('nuxt/server', async orig => ({
  ...(await orig<typeof import('nuxt/server')>()),
  readBody: async () => ({ name: 'Renamed', positions: { n1: { x: 1, y: 2 } } })
}))

const ROW = { id: 'seed:x', teamId: 't1', name: 'Flow', collection: 'pages', nodePositions: {} }

beforeEach(() => {
  h.idsQueried.length = 0
  const where = () => ({ limit: async () => [{ ...ROW }] })
  vi.stubGlobal('useDB', () => ({
    select: () => ({ from: () => ({ where }) }),
    update: () => ({ set: () => ({ where: async () => {} }) }),
    delete: () => ({ where: async () => {} })
  }))
})
afterEach(() => vi.unstubAllGlobals())

const R = '../../server/api/crouton-flow/teams/[id]/flows'
const ev = () => ({ context: { params: { id: 't1', flowId: 'seed%3Ax' } } }) as any
const load = async (p: string) => (await import(/* @vite-ignore */ `${R}/${p}`)).default as (e: any) => Promise<any>

describe('an encoded flow id reaches the flow query decoded (#6123)', () => {
  // covers: T4
  it.each(['[flowId].get', '[flowId].patch', '[flowId].delete', '[flowId]/positions.patch'])('%s with seed%%3Ax queries seed:x', async (route) => {
    await (await load(route))(ev())
    expect(h.idsQueried.length).toBeGreaterThan(0)
    expect(h.idsQueried.every(id => id === 'seed:x')).toBe(true)
  })
})
