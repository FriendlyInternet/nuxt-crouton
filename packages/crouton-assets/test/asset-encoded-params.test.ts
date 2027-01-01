/**
 * #6123 — the media routes import their Nuxt server helpers from `nuxt/server`
 * and read the asset id with `{ decode: true }`, so an encoded address still
 * reaches the lookups decoded on any server runtime.
 *
 * The REAL route handlers and the real `getRouterParams` from `nuxt/server` run;
 * only sign-in, the queries, the body and the server hooks are faked.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const h = vi.hoisted(() => ({
  member: { team: { id: 't1' }, user: { id: 'u1' }, membership: { role: 'admin' } },
  update: vi.fn(async (id: string, _t: string, _u: string, d: any) => ({ id, ...d })),
  remove: vi.fn(async (..._a: any[]) => ({ success: true }))
}))

vi.mock('@fyit/crouton-auth/server/utils/team', () => ({ resolveTeamAndCheckMembership: async () => h.member }))
vi.mock('@fyit/crouton-auth/server/utils/team-auth', () => ({ can: async () => true }))
vi.mock('../collections/assets/server/database/queries', () => ({
  updateCroutonAsset: h.update,
  deleteCroutonAsset: h.remove
}))
vi.mock('nuxt/server', async orig => ({
  ...(await orig<typeof import('nuxt/server')>()),
  readValidatedBody: async (_e: any, parse: (b: unknown) => unknown) => parse({ alt: 'A kayak' }),
  useServerHooks: () => ({ callHook: async () => {} })
}))

beforeEach(() => {
  h.update.mockClear()
  h.remove.mockClear()
  vi.stubGlobal('useDB', () => ({
    select: () => ({ from: () => ({ where: async () => [] }) })
  }))
})
afterEach(() => vi.unstubAllGlobals())

const ev = () => ({ context: { params: { id: 't1', assetId: 'seed%3Ax' } } }) as any
const load = async (path: string) => (await import(/* @vite-ignore */ path)).default as (e: any) => Promise<any>

describe('an encoded asset id reaches the lookups decoded (#6123)', () => {
  // covers: T2
  it('PATCH seed%3Ax updates seed:x', async () => {
    const handler = await load('../collections/assets/server/api/teams/[id]/crouton-assets/[assetId].patch')
    await handler(ev())
    expect(h.update).toHaveBeenCalledTimes(1)
    expect(h.update.mock.calls[0]![0]).toBe('seed:x')
  })

  // covers: T2
  it('DELETE seed%3Ax deletes seed:x', async () => {
    const handler = await load('../collections/assets/server/api/teams/[id]/crouton-assets/[assetId].delete')
    await handler(ev())
    expect(h.remove).toHaveBeenCalledTimes(1)
    expect(h.remove.mock.calls[0]![0]).toBe('seed:x')
  })
})
