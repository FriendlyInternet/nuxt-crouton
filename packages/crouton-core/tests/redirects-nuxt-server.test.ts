/**
 * #6104 — the redirect middleware and the redirect PATCH/DELETE routes import their
 * Nuxt server helpers from `nuxt/server`. The REAL handlers and the real
 * `getRouterParams` run; only the redirect rows, the team lookup, auth, the redirect
 * response, the body and the server hooks are faked.
 *
 * The fake request event carries `req.url` (the address as sent) and `url` built by a
 * word-for-word copy of Nuxt's own code (helpers/nuxtEventUrl), so a middleware that read
 * the re-encoded `event.url` would miss a redirect saved in encoded form.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fakeRedirectEvent } from './helpers/nuxtEventUrl'

const q = vi.hoisted(() => ({
  rows: [] as Array<Record<string, unknown>>,
  byIds: vi.fn(async (..._a: any[]) => [] as any[]),
  update: vi.fn(async (..._a: any[]) => ({ id: 'x' })),
  remove: vi.fn(async (..._a: any[]) => ({ success: true }))
}))

vi.mock('../server/database/queries/redirects', () => ({
  getActiveCroutonRedirects: vi.fn(async () => q.rows),
  getCroutonRedirectsByIds: q.byIds,
  updateCroutonRedirect: q.update,
  deleteCroutonRedirect: q.remove
}))
vi.mock('@fyit/crouton-auth/server/utils/team', () => ({
  getTeamBySlug: vi.fn(async (_e: any, slug: string) => (slug === 'acme' ? { id: 'A' } : null))
}))
vi.mock('@fyit/crouton-auth/server/utils/team-auth', () => ({
  requireCan: vi.fn(async () => ({ team: { id: 'A' }, user: { id: 'u1' }, membership: { role: 'admin' } })),
  can: vi.fn(async () => true)
}))
vi.mock('nuxt/server', async orig => ({
  ...(await orig<typeof import('nuxt/server')>()),
  useRuntimeConfig: () => ({ public: {} }),
  sendRedirect: (_e: any, to: string, code: number) => ({ redirected: to, code }),
  readBody: async (e: any) => e.body,
  useServerHooks: () => ({ callHook: async () => {} })
}))

vi.hoisted(() => {
  ;(globalThis as any).useServerTiming = () => ({ start: () => ({ end: () => {} }) })
})

import { invalidateRedirectCache } from '../server/utils/redirectCache'
import middleware from '../server/middleware/redirects'
import patch from '../server/api/teams/[id]/crouton-redirects/[redirectId].patch'
import del from '../server/api/teams/[id]/crouton-redirects/[redirectId].delete'

type Handler = (e: any) => Promise<any>
const mw = (path: string) => (middleware as Handler)(fakeRedirectEvent(path))

beforeEach(() => {
  invalidateRedirectCache()
  q.rows = [
    { teamId: 'A', fromPath: '/old', toPath: '/new', statusCode: '301' },
    { teamId: 'A', fromPath: '/a%2Cb', toPath: '/comma', statusCode: '301' }
  ]
  q.byIds.mockClear()
  q.update.mockClear()
  q.remove.mockClear()
})

describe('redirect middleware reads the address as sent (#6104)', () => {
  // covers: T2
  it('still redirects //acme/old and /acme//old (double slashes are joined)', async () => {
    expect(await mw('/acme/old')).toEqual({ redirected: '/acme/new', code: 301 })
    expect(await mw('//acme/old')).toEqual({ redirected: '/acme/new', code: 301 })
    expect(await mw('/acme//old')).toEqual({ redirected: '/acme/new', code: 301 })
  })

  // covers: T2
  it('a redirect saved as /a%2Cb still fires', async () => {
    // Nuxt's re-encoded `event.url` would be /acme/a%252Cb and miss the saved row
    expect(fakeRedirectEvent('/acme/a%2Cb').url.pathname).toBe('/acme/a%252Cb')
    expect(await mw('/acme/a%2Cb')).toEqual({ redirected: '/acme/comma', code: 301 })
  })
})

describe('redirect PATCH and DELETE decode the route param (#6104)', () => {
  const ev = (extra: Record<string, unknown> = {}) => ({ context: { params: { id: 'acme', redirectId: 'seed%3Ax' } }, ...extra })

  // covers: T2
  it('PATCH seed%3Ax looks up and saves seed:x', async () => {
    await (patch as Handler)(ev({ body: { toPath: '/c' } }))
    expect(q.byIds).toHaveBeenCalledWith('A', ['seed:x'])
    expect(q.update).toHaveBeenCalledTimes(1)
    expect(q.update.mock.calls[0]![0]).toBe('seed:x')
  })

  // covers: T2
  it('DELETE seed%3Ax looks up and deletes seed:x', async () => {
    await (del as Handler)(ev())
    expect(q.byIds).toHaveBeenCalledWith('A', ['seed:x'])
    expect(q.remove).toHaveBeenCalledTimes(1)
    expect(q.remove.mock.calls[0]![0]).toBe('seed:x')
  })
})
