/**
 * #4785 — media create / update / delete each ask for exactly one Activité entry
 * (`crouton:activity`) after a successful save; a refused save (404) asks for
 * none; the "before" is the plain table row; a failing hook never fails the save.
 *
 * The real route handlers run; sign-in, the queries and the hook bus are stand-ins
 * (as in collection-body-validation.test.ts). `useDB` is a fake whose plain
 * `select().from().where()` resolves one own-columns row and has no `.leftJoin`.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const h = vi.hoisted(() => ({
  member: { team: { id: 't1' }, user: { id: 'u1' }, membership: { role: 'admin' } },
  callHook: vi.fn(async (..._a: any[]) => {}),
  create: vi.fn(async (d: any) => ({ id: 'a-new', ...d })),
  update: vi.fn(async (id: string, _t: string, _u: string, d: any) => ({ id, ...d })),
  remove: vi.fn(async () => ({ success: true }))
}))

vi.mock('@fyit/crouton-auth/server/utils/team', () => ({ resolveTeamAndCheckMembership: async () => h.member }))
vi.mock('@fyit/crouton-auth/server/utils/team-auth', () => ({
  can: async (_t: string, _u: string, action: string) => action === 'collections:manage'
}))
vi.mock('../collections/assets/server/database/queries', () => ({
  createCroutonAsset: h.create,
  updateCroutonAsset: h.update,
  deleteCroutonAsset: h.remove
}))
vi.mock('drizzle-orm', () => ({
  eq: (a: any, b: any) => ({ op: 'eq', a, b }),
  and: (...a: any[]) => ({ op: 'and', a })
}))
vi.mock('../collections/assets/server/database/schema', () => ({ croutonAssets: { id: 'id', teamId: 'teamId' } }))
vi.mock('nitropack/runtime', () => ({ useNitroApp: () => ({ hooks: { callHook: h.callHook } }) }))

/** The plain row: only the table's own columns. */
const ROW = { id: 'a1', teamId: 't1', userId: 'u1', filename: 'old.png', pathname: 'old.png', owner: 'u1' }

let body: unknown
let params: Record<string, string>

beforeEach(() => {
  h.callHook.mockReset()
  h.callHook.mockImplementation(async () => {})
  h.create.mockClear()
  h.update.mockClear()
  h.remove.mockClear()
  body = undefined
  params = {}
  vi.stubGlobal('defineEventHandler', (fn: any) => fn)
  vi.stubGlobal('readValidatedBody', async (_e: any, parse: (b: unknown) => unknown) => parse(body))
  vi.stubGlobal('getRouterParams', () => params)
  vi.stubGlobal('createError', (e: any) => Object.assign(new Error(e?.statusText || 'error'), e))
  vi.stubGlobal('useDB', () => ({
    select: () => ({ from: () => ({ where: async () => [{ ...ROW }] }) })
  }))
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

const EVENT = {}
const create = async () => {
  body = { filename: 'a.png', pathname: 'a.png', size: 10 }
  return (await import('../collections/assets/server/api/teams/[id]/crouton-assets/index.post')).default(EVENT as any)
}
const update = async () => {
  params = { assetId: 'a1' }
  body = { alt: 'A kayak' }
  return (await import('../collections/assets/server/api/teams/[id]/crouton-assets/[assetId].patch')).default(EVENT as any)
}
const remove = async () => {
  params = { assetId: 'a1' }
  return (await import('../collections/assets/server/api/teams/[id]/crouton-assets/[assetId].delete')).default(EVENT as any)
}

const activityCalls = () => h.callHook.mock.calls.filter(c => c[0] === 'crouton:activity').map(c => c[1] as any)

describe('media writes record one Activité entry (#4785)', () => {
  // covers: T3
  it('create → one `create` entry with the new id', async () => {
    const result: any = await create()
    const calls = activityCalls()
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ event: EVENT, teamId: 't1', operation: 'create', collection: 'croutonAssets', itemId: 'a-new', source: 'crouton-assets' })
    expect(calls[0].after).toBe(result)
  })

  // covers: T3
  it('update → one `update` entry; before is exactly the plain row', async () => {
    const result = await update()
    const calls = activityCalls()
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ operation: 'update', collection: 'croutonAssets', itemId: 'a1', after: result })
    expect(calls[0].before).toEqual(ROW)
  })

  // covers: T3
  it('delete → one `delete` entry with the row as it was', async () => {
    expect(await remove()).toEqual({ success: true })
    const calls = activityCalls()
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ operation: 'delete', collection: 'croutonAssets', itemId: 'a1' })
    expect(calls[0].before).toEqual(ROW)
  })

  // covers: T3
  it('update that 404s → no entry', async () => {
    h.update.mockRejectedValueOnce(Object.assign(new Error('not found'), { status: 404 }))
    await expect(update()).rejects.toMatchObject({ status: 404 })
    expect(activityCalls()).toHaveLength(0)
  })

  // covers: T3
  it('delete that 404s → no entry', async () => {
    h.remove.mockRejectedValueOnce(Object.assign(new Error('not found'), { status: 404 }))
    await expect(remove()).rejects.toMatchObject({ status: 404 })
    expect(activityCalls()).toHaveLength(0)
  })

  // covers: T3
  it.each([['create', create], ['update', update], ['delete', remove]] as const)('%s still succeeds when the hook throws', async (_n, call) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    h.callHook.mockImplementation(async () => { throw new Error('listener down') })
    await expect(call()).resolves.toBeTruthy()
    expect(h.callHook).toHaveBeenCalledTimes(1)
  })
})
