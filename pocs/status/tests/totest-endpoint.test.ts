import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createError } from 'h3'
import { createStorage, type Storage } from 'unstorage'
import memory from 'unstorage/drivers/memory'

// T8 (#6148): drives the REAL handler (server/api/status/totest.get.ts) against a real memory unstorage as
// KV. Stubbed: the Nitro globals (owner check, useStorage) and the team lookup (no D1 in vitest). The
// handler reads only the stored To-test copy — never GitHub.

vi.mock('@fyit/crouton-auth/server/utils/team', () => ({
  resolveTeamAndCheckMembership: vi.fn(async () => ({ team: { id: 'team1' }, user: { id: 'u1' }, membership: { role: 'owner' } }))
}))

const KEY = 'status-totest:team1'
const ROW = { kind: 'pr', number: 5, title: 'PR 5', url: 'u', app: 'velo', what: 'w', steps: ['Open /x'], to: '/x', stagingUrl: 'https://velo.staging', mergedAt: '2027-01-01T10:00:00Z' }
const OK_AT = { at: '2026-12-26T11:55:00.000Z', ok: true, problems: null, lastOkAt: '2026-12-26T11:55:00.000Z' }
let owner: boolean
let kv: Storage

async function call() {
  vi.resetModules()
  vi.stubGlobal('defineEventHandler', (h: unknown) => h)
  vi.stubGlobal('createError', createError)
  vi.stubGlobal('requireStatusOwner', async () => {
    if (!owner) throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  })
  vi.stubGlobal('useStorage', () => kv)
  const handler = (await import('../server/api/status/totest.get')).default as unknown as (e: unknown) => Promise<any>
  return handler({ headers: new Headers(), context: {} }).then(body => ({ status: 200, body }), (e: any) => ({ status: e.statusCode as number, body: null }))
}

beforeEach(() => {
  owner = true
  kv = createStorage({ driver: memory() })
})
afterEach(() => vi.unstubAllGlobals())

describe('GET /api/status/totest — the stored copy (#6148)', () => {
  // covers: T8
  it('a stored copy → its rows and its readAt', async () => {
    await kv.setItem(KEY, { rows: [ROW], readAt: OK_AT })
    expect((await call()).body).toEqual({ data: [ROW], error: null, readAt: OK_AT })
  })

  // covers: T8
  it('the last read failed → the kept rows, the problem as error', async () => {
    const readAt = { at: '2026-12-26T12:25:00.000Z', ok: false, problems: '#5: GitHub 502', lastOkAt: OK_AT.at }
    await kv.setItem(KEY, { rows: [ROW], readAt })
    expect((await call()).body).toEqual({ data: [ROW], error: '#5: GitHub 502', readAt })
  })

  // covers: T8
  it('no copy yet → data null, readAt null, the "Not read yet" text', async () => {
    expect((await call()).body).toEqual({ data: null, error: 'Not read yet. The list fills in at the next read of GitHub.', readAt: null })
  })

  // covers: T8
  it('a throwing KV → data null, the error, readAt not ok — never throws', async () => {
    kv.getItem = (async () => { throw new Error('KV down') }) as typeof kv.getItem
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { status, body } = await call()
    err.mockRestore()
    expect(status).toBe(200)
    expect(body.data).toBeNull()
    expect(body.error).toBe('Could not read the stored list: KV down')
    expect(body.readAt).toMatchObject({ ok: false, problems: 'Could not read the stored list: KV down', lastOkAt: null })
  })

  // covers: T8
  it('refuses a non-owner with 401', async () => {
    owner = false
    expect((await call()).status).toBe(401)
  })

  // covers: T8
  it('never reads GitHub: with ghFetch and fetch throwing it still answers the stored rows', async () => {
    await kv.setItem(KEY, { rows: [ROW], readAt: OK_AT })
    const boom = vi.fn(() => { throw new Error('GitHub must not be read') })
    vi.stubGlobal('ghFetch', boom)
    vi.stubGlobal('fetch', boom)
    const { status, body } = await call()
    expect(status).toBe(200)
    expect(body.data).toEqual([ROW])
    expect(boom).not.toHaveBeenCalled()
  })
})
