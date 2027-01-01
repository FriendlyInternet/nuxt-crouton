import { describe, it, expect, vi, beforeEach } from 'vitest'

// #4831 — redirect saves used to be recorded only by the browser. The REAL
// POST/PATCH/DELETE handlers now ask for one `crouton:activity` entry each; the
// queries, auth and the Nitro hook are stubbed.
const q = vi.hoisted(() => ({
  before: { id: 'r1', fromPath: '/a', toPath: '/b' } as Record<string, unknown> | null,
  after: { id: 'r1', fromPath: '/a', toPath: '/c' } as Record<string, unknown>,
  missing: false,
  hook: (() => Promise.resolve()) as (...args: any[]) => any
}))

const notFound = () => Object.assign(new Error('Redirect not found'), { status: 404, statusCode: 404 })

vi.mock('../server/database/queries/redirects', () => ({
  createCroutonRedirect: vi.fn(async () => ({ id: 'r1', fromPath: '/a', toPath: '/b' })),
  getCroutonRedirectsByIds: vi.fn(async () => (q.before ? [q.before] : [])),
  updateCroutonRedirect: vi.fn(async () => { if (q.missing) throw notFound(); return q.after }),
  deleteCroutonRedirect: vi.fn(async () => { if (q.missing) throw notFound(); return { success: true } }),
  getActiveCroutonRedirects: vi.fn(async () => [])
}))
vi.mock('@fyit/crouton-auth/server/utils/team-auth', () => ({
  requireCan: vi.fn(async () => ({ team: { id: 'A' }, user: { id: 'u1' }, membership: { role: 'admin' } })),
  can: vi.fn(async () => true)
}))
// The real `nuxt/server` module (#6104); only the body and the server hooks are steered.
vi.mock('nuxt/server', async orig => ({
  ...(await orig<typeof import('nuxt/server')>()),
  readBody: async (e: any) => e.body,
  useServerHooks: () => ({ callHook: (...args: any[]) => q.hook(...args) })
}))

vi.hoisted(() => {
  const g = globalThis as any
  g.useServerTiming = () => ({ start: () => ({ end: () => {} }) })
})

/** A fake event with the route param the real `getRouterParams` reads. */
const ev = (extra: Record<string, unknown> = {}) => ({ context: { params: { redirectId: 'r1' } }, ...extra })

import post from '../server/api/teams/[id]/crouton-redirects/index.post'
import patch from '../server/api/teams/[id]/crouton-redirects/[redirectId].patch'
import del from '../server/api/teams/[id]/crouton-redirects/[redirectId].delete'

type Handler = (e: any) => Promise<any>
let spy: ReturnType<typeof vi.fn>
const calls = () => spy.mock.calls.map(c => c[1])

beforeEach(() => {
  q.before = { id: 'r1', fromPath: '/a', toPath: '/b' }
  q.missing = false
  spy = vi.fn().mockResolvedValue(undefined)
  q.hook = spy
})

describe('redirect saves record one Activité entry (#4831)', () => {
  // covers: T4
  it('POST records one create with the new row as after', async () => {
    const e = ev({ body: { fromPath: '/a', toPath: '/b' } })
    await (post as Handler)(e)
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]![0]).toBe('crouton:activity')
    expect(calls()[0].event).toBe(e)
    expect(calls()[0]).toMatchObject({ teamId: 'A', operation: 'create', collection: 'croutonRedirects', itemId: 'r1', source: 'crouton-core' })
    expect(calls()[0].after).toEqual({ id: 'r1', fromPath: '/a', toPath: '/b' })
  })

  // covers: T4
  it('PATCH records one update with the row before and after', async () => {
    await (patch as Handler)(ev({ body: { toPath: '/c' } }))
    expect(spy).toHaveBeenCalledTimes(1)
    expect(calls()[0]).toMatchObject({ teamId: 'A', operation: 'update', collection: 'croutonRedirects', itemId: 'r1', source: 'crouton-core' })
    expect(calls()[0].before).toEqual({ id: 'r1', fromPath: '/a', toPath: '/b' })
    expect(calls()[0].after).toEqual({ id: 'r1', fromPath: '/a', toPath: '/c' })
  })

  // covers: T4
  it('DELETE records one delete with the row before', async () => {
    const res = await (del as Handler)(ev())
    expect(res).toEqual({ success: true })
    expect(spy).toHaveBeenCalledTimes(1)
    expect(calls()[0]).toMatchObject({ teamId: 'A', operation: 'delete', collection: 'croutonRedirects', itemId: 'r1', source: 'crouton-core' })
    expect(calls()[0].before).toEqual({ id: 'r1', fromPath: '/a', toPath: '/b' })
  })

  // covers: T4
  it('a 404 on PATCH or DELETE records nothing', async () => {
    q.missing = true
    q.before = null
    await expect((patch as Handler)(ev({ body: { toPath: '/c' } }))).rejects.toMatchObject({ status: 404 })
    await expect((del as Handler)(ev())).rejects.toMatchObject({ status: 404 })
    expect(spy).toHaveBeenCalledTimes(0)
  })

  // covers: T4
  it('a failing hook never fails the save', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    q.hook = vi.fn().mockRejectedValue(new Error('boom'))
    await expect((post as Handler)(ev({ body: { fromPath: '/a', toPath: '/b' } }))).resolves.toEqual({ id: 'r1', fromPath: '/a', toPath: '/b' })
    await expect((patch as Handler)(ev({ body: { toPath: '/c' } }))).resolves.toEqual({ id: 'r1', fromPath: '/a', toPath: '/c' })
    await expect((del as Handler)(ev())).resolves.toEqual({ success: true })
    expect(err).toHaveBeenCalled()
    err.mockRestore()
  })
})
