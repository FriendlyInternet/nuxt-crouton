import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createError } from 'h3'

// #5781: drives the REAL handler (server/api/status/decisions.get.ts) with its Nitro globals stubbed:
// the owner check, the GitHub reader and `ghReadAt` (real behaviour in github-read-at.test.ts).

const READ_AT = { at: '2026-12-26T11:55:00.000Z', ok: true, problems: null, lastOkAt: '2026-12-26T11:55:00.000Z' }
let fail: Record<string, string>
let owner: boolean
const ghReadAt = vi.fn((_e: unknown, _err: string | null) => READ_AT)
const ghFetch = vi.fn(async (_e: unknown, path: string) => {
  const key = Object.keys(fail).find(k => path.includes(k))
  if (key) return { data: null, error: fail[key] }
  return { data: [], error: null }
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
  const handler = (await import('../server/api/status/decisions.get')).default as unknown as (e: unknown) => Promise<any>
  const event = { headers: new Headers(), context: {} }
  return { event, ...(await handler(event).then(body => ({ status: 200, body }), (e: any) => ({ status: e.statusCode as number, body: null }))) }
}

beforeEach(() => {
  fail = {}
  owner = true
  ghReadAt.mockClear()
  ghFetch.mockClear()
})
afterEach(() => vi.unstubAllGlobals())

describe('GET /api/status/decisions — readAt (#5781)', () => {
  // covers: T5
  it('both epic lists failing → data null with the error and readAt, not a 502', async () => {
    fail = { 'labels=epic&state=open': 'GitHub 500', 'labels=epic&state=closed': 'GitHub 503' }
    const { event, status, body } = await call()
    expect(status).toBe(200)
    expect(body).toEqual({ data: null, error: 'GitHub 500', readAt: READ_AT })
    expect(ghReadAt).toHaveBeenCalledWith(event, 'GitHub 500')
  })

  // covers: T1 (#5790)
  it('a normal answer carries readAt and only the decisions, read from the two epic lists', async () => {
    const { event, status, body } = await call()
    expect(status).toBe(200)
    expect(body.data).toEqual({ decisions: [] })
    expect(ghFetch).toHaveBeenCalledTimes(2)
    for (const [, path] of ghFetch.mock.calls) expect(path).not.toContain('needs-input')
    expect(body.error).toBeNull()
    expect(body.readAt).toEqual(READ_AT)
    expect(ghReadAt).toHaveBeenCalledWith(event, null)
  })

  // covers: T5
  it('refuses a non-owner with 401', async () => {
    owner = false
    const { status } = await call()
    expect(status).toBe(401)
    expect(ghFetch).not.toHaveBeenCalled()
  })
})
