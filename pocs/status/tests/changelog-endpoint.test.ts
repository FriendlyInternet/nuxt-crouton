import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createError } from 'h3'

// #5781: drives the REAL handler (server/api/status/changelog.get.ts) with its Nitro globals stubbed:
// the owner check, the GitHub reader and `ghReadAt` (real behaviour in github-read-at.test.ts).

const READ_AT = { at: '2026-12-26T11:55:00.000Z', ok: true, problems: null, lastOkAt: '2026-12-26T11:55:00.000Z' }
let listError: string | null
let owner: boolean
const ghReadAt = vi.fn((_e: unknown, _err: string | null) => READ_AT)
const ghFetch = vi.fn(async (_e: unknown, path: string) => {
  if (path.includes('/pulls?')) return listError ? { data: null, error: listError } : { data: [], error: null }
  return { data: { items: [] }, error: null }
})

async function call() {
  vi.resetModules()
  vi.stubGlobal('defineEventHandler', (h: unknown) => h)
  vi.stubGlobal('createError', createError)
  vi.stubGlobal('requireStatusOwner', async () => {
    if (!owner) throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  })
  vi.stubGlobal('ghFetch', ghFetch)
  vi.stubGlobal('ghReadAt', ghReadAt)
  const handler = (await import('../server/api/status/changelog.get')).default as unknown as (e: unknown) => Promise<any>
  const event = { headers: new Headers(), context: {} }
  return { event, ...(await handler(event).then(body => ({ status: 200, body }), (e: any) => ({ status: e.statusCode as number, body: null }))) }
}

beforeEach(() => {
  listError = null
  owner = true
  ghReadAt.mockClear()
  ghFetch.mockClear()
})
afterEach(() => vi.unstubAllGlobals())

describe('GET /api/status/changelog — readAt (#5781)', () => {
  // covers: T6
  it('the PR list failing → data null, ghReadAt called with the request and the error', async () => {
    listError = 'GitHub 502 Bad Gateway'
    const { event, status, body } = await call()
    expect(status).toBe(200)
    expect(body).toEqual({ data: null, error: 'GitHub 502 Bad Gateway', readAt: READ_AT })
    expect(ghReadAt).toHaveBeenCalledWith(event, 'GitHub 502 Bad Gateway')
  })

  // covers: T6
  it('an ok list → ghReadAt called with no error, readAt passed through', async () => {
    const { event, body } = await call()
    expect(body.error).toBeNull()
    expect(body.data).not.toBeNull()
    expect(body.readAt).toEqual(READ_AT)
    expect(ghReadAt).toHaveBeenCalledWith(event, null)
  })

  // covers: T6
  it('refuses a non-owner with 401', async () => {
    owner = false
    const { status } = await call()
    expect(status).toBe(401)
    expect(ghFetch).not.toHaveBeenCalled()
  })
})
