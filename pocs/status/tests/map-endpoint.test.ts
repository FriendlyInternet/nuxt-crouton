import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createError } from 'h3'
import { createStorage } from 'unstorage'
import memory from 'unstorage/drivers/memory'
import type { MapNode, MapSnapshot } from '../server/utils/map-core'

// T6 (#5704): GET /api/status/map — drives the REAL handler with the REAL owner check, against a real
// in-memory unstorage. Only Nitro globals, the team lookup and the generated board/card queries are
// stubbed (no D1 in vitest; the queries are generated CRUD).

const OWNER = 'owner@example.test'
let sessionEmail: string | null
let kv: ReturnType<typeof createStorage>
let rows: any[]
let cards: any[]

vi.mock('@fyit/crouton-auth/server/utils/team', () => ({
  resolveTeamAndCheckMembership: vi.fn(async () => ({ team: { id: 'team1' }, user: { id: 'u1' }, membership: { role: 'owner' } }))
}))
vi.mock('../layers/pipeline/collections/items/server/database/queries', () => ({ getAllPipelineItems: vi.fn(async () => rows) }))
vi.mock('../layers/inbox/collections/cards/server/database/queries', () => ({ getAllInboxCards: vi.fn(async () => cards) }))

async function get() {
  vi.resetModules()
  vi.stubGlobal('defineEventHandler', (h: unknown) => h)
  vi.stubGlobal('defineCachedFunction', (fn: unknown) => fn)
  vi.stubGlobal('createError', createError)
  vi.stubGlobal('useRuntimeConfig', () => ({ statusOwnerEmail: OWNER }))
  vi.stubGlobal('useServerAuth', () => ({ api: { getSession: async () => (sessionEmail ? { user: { email: sessionEmail } } : null) } }))
  vi.stubGlobal('useStorage', () => kv)
  const handler = (await import('../server/api/status/map.get')).default as unknown as (e: unknown) => Promise<any>
  return handler({ headers: new Headers(), context: {} }).then(body => ({ status: 200, body }), (e: any) => ({ status: e.statusCode as number, body: null }))
}

const node = (number: number, o: Partial<MapNode> = {}): MapNode => ({
  number, title: `T ${number}`, url: `https://github.com/o/r/issues/${number}`, kind: 'ticket', parent: null, blockedBy: [],
  labels: { parked: false, toTest: false, blocked: false, chore: false, area: null }, progress: null, chat: null, chatId: null, work: true, initiative: null, ...o
})

beforeEach(() => {
  sessionEmail = OWNER
  kv = createStorage({ driver: memory() })
  rows = []
  cards = []
})
afterEach(() => { vi.unstubAllGlobals() })

describe('GET /api/status/map', () => {
  // covers: T6
  it('no snapshot yet → data null with a plain error text, not a 500', async () => {
    const r = await get()
    expect(r.status).toBe(200)
    expect(r.body.data).toBeNull()
    expect(r.body.error).toMatch(/No map yet/)
  })

  // covers: T6
  it('joins the live board: a work-this row → stage working; prNumber and prDraft joined', async () => {
    const snap: MapSnapshot = { nodes: [node(11), node(12), node(13)], draftPrs: [70], updatedAt: '2026-12-24T10:00:00.000Z' }
    await kv.setItem('status-map:team1', snap)
    rows = [
      { id: 'r11', number: 11, labels: 'work-this,poc:status', stage: 'queued' },
      { id: 'r12', number: 12, labels: 'type:feat', prNumber: 70, prHeadSha: 'abc', checksRed: true, checksSha: 'abc' },
      { id: 'r13', number: 13, labels: 'type:feat', prNumber: 71 }
    ]
    const r = await get()
    expect(r.body.error).toBeNull()
    expect(r.body.data.updatedAt).toBe(snap.updatedAt)
    const by = Object.fromEntries(r.body.data.nodes.map((n: any) => [n.number, n]))
    expect(by[11]).toMatchObject({ stage: 'working', prNumber: null, prDraft: false, checksRed: false })
    // covers: #5890 T9
    expect(by[11].cards).toEqual([])
    expect(by[12]).toMatchObject({ stage: 'review', prNumber: 70, prDraft: true, checksRed: true })
    expect(by[13]).toMatchObject({ stage: 'review', prNumber: 71, prDraft: false })
  })

  it('a waiting inbox card moves the node to "you" at read time', async () => {
    await kv.setItem('status-map:team1', { nodes: [node(11)], draftPrs: [], updatedAt: 'x' })
    rows = [{ id: 'r11', number: 11, labels: 'work-this' }]
    cards = [{ id: 'card11', sourceType: 'issue', sourceNumber: 11, state: 'waiting', askedAt: '2026-12-24T09:00:00Z' }]
    const r = await get()
    expect(r.body.data.nodes[0].stage).toBe('you')
    // covers: #5890 T8
    expect(r.body.data.nodes[0].cards).toEqual(['card11'])
  })

  // covers: #5854 T12
  it('#5854 T12 a snapshot written before the initiative field → every node has initiative: null', async () => {
    const old = [node(11), node(12)].map(({ initiative: _drop, ...rest }) => rest)
    await kv.setItem('status-map:team1', { nodes: old, draftPrs: [], updatedAt: 'x' })
    const r = await get()
    expect(r.body.data.nodes).toHaveLength(2)
    for (const n of r.body.data.nodes) {
      expect(n).toHaveProperty('initiative')
      expect(n.initiative).toBeNull()
    }
  })

  it('not the owner → 401', async () => {
    sessionEmail = 'someone@else.test'
    expect((await get()).status).toBe(401)
  })
})
