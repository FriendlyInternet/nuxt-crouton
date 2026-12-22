/**
 * Admin user actions sent without a body answer 400 and touch no data (#5570).
 *
 * `readBody` returns `undefined` when a request carries no body. The handlers
 * used to read `body.x` straight away, which threw a TypeError (a 500). Each
 * handler below is called as a super admin with no body; it must answer 400
 * before reaching the database.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const dbAccess = vi.fn()

vi.mock('h3', async (orig) => ({
  ...(await orig<typeof import('h3')>()),
  readBody: async () => undefined
}))

vi.mock('nitropack/runtime', () => ({
  useNitroApp: () => ({ hooks: { callHook: async () => {} } })
}))

vi.mock('../server/utils/db', () => {
  const db = new Proxy({}, {
    get(_t, prop) {
      dbAccess(prop)
      throw new Error(`db.${String(prop)} must not be reached`)
    }
  })
  return {
    useAdminDb: () => db,
    user: { id: 'user.id', email: 'user.email' },
    session: { id: 'session.id', userId: 'session.userId' },
    account: { userId: 'account.userId' },
    organization: {},
    member: { userId: 'member.userId' }
  }
})

vi.mock('../server/utils/admin', async (orig) => ({
  ...(await orig<typeof import('../server/utils/admin')>()),
  requireSuperAdmin: async () => ({ user: { id: 'admin-1' } })
}))

vi.stubGlobal('useServerAuth', () => {
  throw new Error('useServerAuth must not be reached')
})

const endpoints = {
  'users/ban': '../server/api/admin/users/ban.post',
  'users/unban': '../server/api/admin/users/unban.post',
  'users/create': '../server/api/admin/users/create.post',
  'users/delete': '../server/api/admin/users/delete.delete',
  'impersonate/start': '../server/api/admin/impersonate/start.post'
}

const statusOf = (e: any) => e?.statusCode ?? e?.status

beforeEach(() => { dbAccess.mockClear() })

describe('admin user actions with no body', () => {
  for (const [name, path] of Object.entries(endpoints)) {
    it(`${name} answers 400 and touches no db`, async () => {
      const handler = (await import(/* @vite-ignore */ path)).default as any
      const event = { context: {}, headers: new Headers(), node: { req: { headers: {} } } }

      const error = await handler(event).then(() => null, (e: unknown) => e)

      expect(error, `${name} should reject`).toBeTruthy()
      expect(statusOf(error), `${name} rejected with: ${String(error)}`).toBe(400)
      expect(dbAccess).not.toHaveBeenCalled()
    })
  }
})
