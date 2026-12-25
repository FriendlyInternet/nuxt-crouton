import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createError } from 'h3'
import { createStorage } from 'unstorage'
import memory from 'unstorage/drivers/memory'
import type { ReadAtRecord } from '../shared/read-at'

// T4 (#5736): GET /api/status/board (`readAt`) and GET /api/cards/read-at — drives the REAL handlers with
// the REAL owner check, against a real in-memory unstorage. Only Nitro globals, the team lookup and the
// generated board/card queries are stubbed (no D1 in vitest; the queries are generated CRUD).

const OWNER = 'owner@example.test'
let sessionEmail: string | null
let kv: ReturnType<typeof createStorage>

vi.mock('@fyit/crouton-auth/server/utils/team', () => ({
  resolveTeamAndCheckMembership: vi.fn(async () => ({ team: { id: 'team1' }, user: { id: 'u1' }, membership: { role: 'owner' } }))
}))
vi.mock('../layers/pipeline/collections/items/server/database/queries', () => ({ getAllPipelineItems: vi.fn(async () => []) }))
vi.mock('../layers/inbox/collections/cards/server/database/queries', () => ({ getAllInboxCards: vi.fn(async () => []) }))

async function get(path: 'status/board.get' | 'cards/read-at.get') {
  vi.resetModules()
  vi.stubGlobal('defineEventHandler', (h: unknown) => h)
  vi.stubGlobal('defineCachedFunction', (fn: unknown) => fn)
  vi.stubGlobal('createError', createError)
  vi.stubGlobal('useRuntimeConfig', () => ({ statusOwnerEmail: OWNER }))
  vi.stubGlobal('useServerAuth', () => ({ api: { getSession: async () => (sessionEmail ? { user: { email: sessionEmail } } : null) } }))
  vi.stubGlobal('useStorage', () => kv)
  const mod = path === 'status/board.get' ? await import('../server/api/status/board.get') : await import('../server/api/cards/read-at.get')
  const handler = mod.default as unknown as (e: unknown) => Promise<any>
  return handler({ headers: new Headers(), context: {} }).then(body => ({ status: 200, body }), (e: any) => ({ status: e.statusCode as number, body: null }))
}

const RECORD: ReadAtRecord = { at: '2026-12-25T09:40:00.000Z', ok: true, problems: 'GitHub 500 for /pulls/7', lastOkAt: '2026-12-25T09:40:00.000Z' }

beforeEach(() => {
  sessionEmail = OWNER
  kv = createStorage({ driver: memory() })
})
afterEach(() => { vi.unstubAllGlobals() })

describe('GET /api/status/board — readAt', () => {
  // covers: T4
  it('null before any sync', async () => {
    const r = await get('status/board.get')
    expect(r.status).toBe(200)
    expect(r.body).toEqual({ data: [], error: null, readAt: null })
  })

  // covers: T4
  it('returns the stored record', async () => {
    await kv.setItem('cards-sync:finished:team1', RECORD)
    const r = await get('status/board.get')
    expect(r.body.readAt).toEqual(RECORD)
  })

  // covers: T4
  it('refuses anyone but the owner', async () => {
    sessionEmail = 'someone@example.test'
    expect((await get('status/board.get')).status).toBe(401)
  })
})

describe('GET /api/cards/read-at', () => {
  // covers: T4
  it('{ data: null } before any sync', async () => {
    const r = await get('cards/read-at.get')
    expect(r.body).toEqual({ data: null })
  })

  // covers: T4
  it('{ data: record } after a sync', async () => {
    await kv.setItem('cards-sync:finished:team1', RECORD)
    const r = await get('cards/read-at.get')
    expect(r.body).toEqual({ data: RECORD })
  })

  // covers: T4
  it('refuses anyone but the owner', async () => {
    sessionEmail = null
    expect((await get('cards/read-at.get')).status).toBe(401)
  })
})
