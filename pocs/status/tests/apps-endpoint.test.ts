import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createError } from 'h3'
import { createStorage, type Storage } from 'unstorage'
import memory from 'unstorage/drivers/memory'

// Drives the REAL handler (server/api/status/apps.get.ts) against a real memory unstorage as KV (#6148).
// Stubbed: the Nitro globals (owner check, useStorage), the card queries (generated CRUD; no D1 in vitest)
// and the team lookup. The handler reads only the stored Apps copy — never GitHub; `asksOwner` stays live
// from the inbox cards (#3045).

const KEY = 'status-apps:team1'
const OK_AT = { at: '2026-12-26T11:55:00.000Z', ok: true, problems: null, lastOkAt: '2026-12-26T11:55:00.000Z' }
const ROWS = [
  { app: 'kassa', stagingUrl: null, hasSignIn: false, previews: [{ pr: 78, title: 'Does not ask', updatedAt: '2026-11-15T09:00:00Z', url: 'https://kassa-pr78' }] },
  { app: 'velo', stagingUrl: 'https://velo.staging', hasSignIn: true, previews: [{ pr: 77, title: 'Asks', updatedAt: '2026-11-15T09:00:00Z', url: 'https://velo-pr77' }] }
]
let owner: boolean
let kv: Storage

const getAllInboxCards = vi.fn(async (..._a: unknown[]): Promise<unknown[]> => [
  { kind: 'review', state: 'waiting', sourceType: 'pr', sourceNumber: 77, payload: {} },
  { kind: 'issue', state: 'waiting', sourceType: 'pr', sourceNumber: 78, payload: { stuck: 'draft' } }
])
vi.mock('../layers/inbox/collections/cards/server/database/queries', () => ({
  getAllInboxCards: (...a: unknown[]) => (getAllInboxCards as any)(...a)
}))
vi.mock('@fyit/crouton-auth/server/utils/team', () => ({
  resolveTeamAndCheckMembership: vi.fn(async () => ({ team: { id: 'team1' }, user: { id: 'u1' }, membership: { role: 'owner' } }))
}))

async function call() {
  vi.resetModules()
  vi.stubGlobal('defineEventHandler', (h: unknown) => h)
  vi.stubGlobal('createError', createError)
  vi.stubGlobal('requireStatusOwner', async () => {
    if (!owner) throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  })
  vi.stubGlobal('useStorage', () => kv)
  const handler = (await import('../server/api/status/apps.get')).default as unknown as (e: unknown) => Promise<any>
  return handler({ headers: new Headers(), context: {} }).then(body => ({ status: 200, body }), (e: any) => ({ status: e.statusCode as number, body: null }))
}

const previewsOf = (body: any) => body.data.flatMap((a: any) => a.previews)

beforeEach(() => {
  owner = true
  kv = createStorage({ driver: memory() })
  getAllInboxCards.mockClear()
})
afterEach(() => vi.unstubAllGlobals())

describe('GET /api/status/apps — asksOwner (#3045)', () => {
  beforeEach(async () => { await kv.setItem(KEY, { rows: ROWS, readAt: OK_AT }) })

  // covers: T2 (#3045)
  it('marks each preview from the waiting review cards, with no GitHub call', async () => {
    const { body } = await call()
    const byPr = Object.fromEntries(previewsOf(body).map((p: any) => [p.pr, p.asksOwner]))
    expect(byPr).toEqual({ 77: true, 78: false })
    expect(getAllInboxCards).toHaveBeenCalledWith('team1')
    expect(body.error).toBeNull()
  })

  // covers: T7
  // covers: T3 (#3045)
  it('keeps the buttons on every preview and reports the error when the cards cannot be read', async () => {
    getAllInboxCards.mockRejectedValueOnce(new Error('D1 down'))
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { body } = await call()
    spy.mockRestore()
    expect(previewsOf(body).map((p: any) => p.asksOwner)).toEqual([true, true])
    expect(body.inboxError).toContain('Could not read the inbox')
    expect(body.error).toBeNull()
    expect(body.readAt).toEqual(OK_AT)
  })
})

describe('GET /api/status/apps — the stored copy (#6148)', () => {
  // covers: T7
  it('a stored copy → its rows (with asksOwner) and its readAt', async () => {
    await kv.setItem(KEY, { rows: ROWS, readAt: OK_AT })
    const { body } = await call()
    expect(body).toEqual({
      data: [
        { ...ROWS[0], previews: [{ ...ROWS[0]!.previews[0], asksOwner: false }] },
        { ...ROWS[1], previews: [{ ...ROWS[1]!.previews[0], asksOwner: true }] }
      ],
      error: null,
      inboxError: null,
      readAt: OK_AT
    })
  })

  // covers: T7
  it('the last read failed → the kept rows, the problem as error; the inbox error stays apart', async () => {
    const readAt = { at: '2026-12-26T12:25:00.000Z', ok: false, problems: '#10: GitHub 502', lastOkAt: OK_AT.at }
    await kv.setItem(KEY, { rows: ROWS, readAt })
    getAllInboxCards.mockRejectedValueOnce(new Error('D1 down'))
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { body } = await call()
    spy.mockRestore()
    expect(body.data.map((a: any) => a.app)).toEqual(['kassa', 'velo'])
    expect(body.error).toBe('#10: GitHub 502')
    expect(body.inboxError).toContain('Could not read the inbox')
    expect(body.readAt).toEqual(readAt)
  })

  // covers: T7
  it('no copy yet → data null, readAt null, the "Not read yet" text', async () => {
    expect((await call()).body).toEqual({ data: null, error: 'Not read yet. The list fills in at the next read of GitHub.', inboxError: null, readAt: null })
  })

  // covers: T7
  it('a throwing KV → data null, the error, readAt not ok — never throws', async () => {
    kv.getItem = (async () => { throw new Error('KV down') }) as typeof kv.getItem
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { status, body } = await call()
    err.mockRestore()
    expect(status).toBe(200)
    expect(body.data).toBeNull()
    expect(body.error).toBe('Could not read the stored list: KV down')
    expect(body.inboxError).toBeNull()
    expect(body.readAt).toMatchObject({ ok: false, problems: 'Could not read the stored list: KV down', lastOkAt: null })
  })

  // covers: T7
  it('refuses a non-owner with 401', async () => {
    owner = false
    expect((await call()).status).toBe(401)
    expect(getAllInboxCards).not.toHaveBeenCalled()
  })

  // covers: T7
  it('never reads GitHub: with ghFetch and fetch throwing it still answers the stored rows', async () => {
    await kv.setItem(KEY, { rows: ROWS, readAt: OK_AT })
    const boom = vi.fn(() => { throw new Error('GitHub must not be read') })
    vi.stubGlobal('ghFetch', boom)
    vi.stubGlobal('fetch', boom)
    const { status, body } = await call()
    expect(status).toBe(200)
    expect(body.data.map((a: any) => a.app)).toEqual(['kassa', 'velo'])
    expect(boom).not.toHaveBeenCalled()
  })
})
