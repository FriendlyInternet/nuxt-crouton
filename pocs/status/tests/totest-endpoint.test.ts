import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createError } from 'h3'

// #5781: drives the REAL handler (server/api/status/totest.get.ts). Stubbed: the owner check, the
// GitHub reader and `ghReadAt` (their real behaviour is covered in github-read-at.test.ts).

const READ_AT = { at: '2026-12-26T11:55:00.000Z', ok: true, problems: null, lastOkAt: '2026-12-26T11:55:00.000Z' }
let fail: Record<string, string>
const requireStatusOwner = vi.fn(async (_e: unknown) => {})
const ghReadAt = vi.fn((_e: unknown, _err: string | null) => READ_AT)
const ghFetch = vi.fn(async (_e: unknown, path: string) => {
  const key = Object.keys(fail).find(k => path.includes(k))
  if (key) return { data: null, error: fail[key] }
  return { data: [], error: null }
})
vi.mock('../server/utils/github', () => ({
  requireStatusOwner: (...a: [unknown]) => requireStatusOwner(...a),
  ghFetch: (...a: [unknown, string]) => ghFetch(...a),
  ghReadAt: (...a: [unknown, string | null]) => ghReadAt(...a)
}))

async function call() {
  vi.resetModules()
  vi.stubGlobal('defineEventHandler', (h: unknown) => h)
  const handler = (await import('../server/api/status/totest.get')).default as unknown as (e: unknown) => Promise<any>
  const event = { headers: new Headers(), context: {} }
  return { event, ...(await handler(event).then(body => ({ status: 200, body }), (e: any) => ({ status: e.statusCode as number, body: null }))) }
}

beforeEach(() => {
  fail = {}
  requireStatusOwner.mockReset().mockImplementation(async () => {})
  ghReadAt.mockClear()
  ghFetch.mockClear()
})

describe('GET /api/status/totest — readAt (#5781)', () => {
  // covers: T4
  it('sends ghReadAt\'s record, called with the request and no error when GitHub answered', async () => {
    const { event, status, body } = await call()
    expect(status).toBe(200)
    expect(body.readAt).toEqual(READ_AT)
    expect(ghReadAt).toHaveBeenCalledWith(event, null)
  })

  // covers: T4
  it('passes the joined GitHub errors to ghReadAt', async () => {
    fail = { 'labels=status:to-test': 'GitHub 500', '/pulls?': 'GitHub 403' }
    const { event, body } = await call()
    expect(body.error).toBe('GitHub 500; GitHub 403')
    expect(ghReadAt).toHaveBeenCalledWith(event, 'GitHub 500; GitHub 403')
    expect(body.readAt).toEqual(READ_AT)
  })

  // covers: T4
  it('refuses a non-owner with 401', async () => {
    requireStatusOwner.mockRejectedValue(createError({ statusCode: 401, statusMessage: 'Unauthorized' }))
    const { status } = await call()
    expect(status).toBe(401)
    expect(ghFetch).not.toHaveBeenCalled()
  })
})
