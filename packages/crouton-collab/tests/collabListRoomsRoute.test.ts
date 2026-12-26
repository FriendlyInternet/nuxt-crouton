// @vitest-environment node
/**
 * #5815 T2 — the Worker's POST /_crouton/rooms handler: signed, filtered in SQL
 * to one team's rooms of one type, capped, and every refusal happens before D1.
 */
import { describe, it, expect } from 'vitest'
import { handleListRooms, MAX_ROWS, MAX_STATE_BYTES } from '../worker-template/src/listRooms'
import { signInternalRequest, MAX_AGE_MS } from '../server/utils/internalSignature'

const SECRET = 'test-secret'

interface Row { room_type: string, room_id: string, state: Uint8Array, updated_at: number }

/** A fake D1 that applies the same filter the SQL does and returns BLOBs as number[]. */
function fakeDb(rows: Row[]) {
  const calls: { sql: string, binds: unknown[] }[] = []
  let prepares = 0
  const DB = {
    prepare(sql: string) {
      prepares++
      return {
        bind(...b: unknown[]) {
          calls.push({ sql, binds: b })
          return {
            async all() {
              const [type, prefix, prefix2, limit] = b as [string, string, string, number]
              const results = rows
                .filter(r => r.room_type === type && r.room_id.slice(0, prefix.length) === prefix2)
                .sort((x, y) => y.updated_at - x.updated_at)
                .slice(0, limit)
                .map(r => ({ room_id: r.room_id, state: Array.from(r.state), updated_at: r.updated_at }))
              return { results }
            }
          }
        }
      }
    }
  }
  return { DB, calls, prepareCount: () => prepares }
}

interface SignOpts { ts?: number, sigBody?: string, method?: string, secret?: string, sign?: boolean }

async function signatureHeaders(raw: string, opts: SignOpts): Promise<Record<string, string>> {
  const o = { sign: true, ts: Date.now(), secret: SECRET, sigBody: raw, ...opts }
  if (!o.sign) return {}
  const ts = String(o.ts)
  const sig = await signInternalRequest(o.secret, ts, o.sigBody)
  return { 'x-crouton-timestamp': ts, 'x-crouton-signature': sig }
}

async function signedRequest(body: unknown, opts: SignOpts = {}) {
  const raw = JSON.stringify(body)
  const headers = { 'Content-Type': 'application/json', ...(await signatureHeaders(raw, opts)) }
  const method = opts.method ?? 'POST'
  return new Request('https://collab.test/_crouton/rooms', { method, headers, body: method === 'GET' ? undefined : raw })
}

const ask = (teamId: string, roomType = 'pagesPages') => ({ purpose: 'list-rooms', teamId, roomType })
const bytes = (...n: number[]) => new Uint8Array(n)

const ROWS: Row[] = [
  { room_type: 'pagesPages', room_id: 'team_1:pagesPages-a', state: bytes(1, 2, 3), updated_at: 3 },
  { room_type: 'pagesPages', room_id: 'team_1:pagesPages-b', state: bytes(4, 5), updated_at: 2 },
  { room_type: 'pagesPages', room_id: 'team_10:pagesPages-c', state: bytes(9), updated_at: 5 },
  { room_type: 'pagesPages', room_id: 'team_1x:pagesPages-d', state: bytes(9), updated_at: 5 },
  { room_type: 'sync', room_id: 'team_1:team:team_1:sync', state: bytes(9), updated_at: 5 },
  { room_type: 'org', room_id: 'seed:test1:pagesPages:pagesPages-s', state: bytes(7, 7), updated_at: 1 }
]

const decode = (s: string) => Array.from(Uint8Array.from(atob(s), c => c.charCodeAt(0)))

// covers: T2
describe('handleListRooms', () => {
  it('filters in SQL with room_type and a substr prefix, never LIKE', async () => {
    const db = fakeDb(ROWS)
    await handleListRooms(await signedRequest(ask('team_1')), { DB: db.DB as never, COLLAB_TOKEN_SECRET: SECRET })
    expect(db.calls).toHaveLength(1)
    expect(db.calls[0].sql).toContain('room_type = ?')
    expect(db.calls[0].sql).toContain('substr(room_id, 1, length(?)) = ?')
    expect(db.calls[0].sql).not.toMatch(/LIKE/i)
    expect(db.calls[0].binds).toEqual(['pagesPages', 'team_1:', 'team_1:', MAX_ROWS + 1])
  })

  it('returns only the asked team\'s rooms of the type, without the team prefix, with the stored bytes', async () => {
    const db = fakeDb(ROWS)
    const res = await handleListRooms(await signedRequest(ask('team_1')), { DB: db.DB as never, COLLAB_TOKEN_SECRET: SECRET })
    expect(res.status).toBe(200)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull()
    const json = await res.json() as { rooms: { roomId: string, updatedAt: number, state: string }[], truncated?: boolean }
    expect(json.rooms.map(r => r.roomId)).toEqual(['pagesPages-a', 'pagesPages-b'])
    expect(decode(json.rooms[0].state)).toEqual([1, 2, 3])
    expect(decode(json.rooms[1].state)).toEqual([4, 5])
    expect(json.rooms[0].updatedAt).toBe(3)
    expect(json.truncated).toBeUndefined()
  })

  it('a team id with colons finds its rows stored under the second segment', async () => {
    const db = fakeDb(ROWS)
    const res = await handleListRooms(await signedRequest(ask('seed:org:test1')), { DB: db.DB as never, COLLAB_TOKEN_SECRET: SECRET })
    const json = await res.json() as { rooms: { roomId: string, state: string }[] }
    expect(db.calls[0].binds[0]).toBe('org')
    expect(json.rooms.map(r => r.roomId)).toEqual(['pagesPages-s'])
    expect(decode(json.rooms[0].state)).toEqual([7, 7])
  })

  const refusals: [string, () => Promise<Request>, number][] = [
    ['no signature', () => signedRequest(ask('team_1'), { sign: false }), 401],
    ['wrong signature', () => signedRequest(ask('team_1'), { secret: 'other-secret' }), 401],
    ['stale timestamp', () => signedRequest(ask('team_1'), { ts: Date.now() - MAX_AGE_MS - 1000 }), 401],
    ['signature over a different body', () => signedRequest(ask('team_1'), { sigBody: JSON.stringify(ask('team_2')) }), 401],
    ['GET', () => signedRequest(ask('team_1'), { method: 'GET' }), 405],
    ['wrong purpose', () => signedRequest({ ...ask('team_1'), purpose: 'operation' }), 400],
    ['missing teamId', () => signedRequest({ purpose: 'list-rooms', roomType: 'pagesPages' }), 400]
  ]
  for (const [name, make, status] of refusals) {
    it(`refuses ${name} (${status}) without touching D1`, async () => {
      const db = fakeDb(ROWS)
      const res = await handleListRooms(await make(), { DB: db.DB as never, COLLAB_TOKEN_SECRET: SECRET })
      expect(res.status).toBe(status)
      if (status === 405) expect(res.headers.get('Allow')).toBe('POST')
      expect(db.prepareCount()).toBe(0)
    })
  }

  it('501 asked-team rows → 500 rooms and truncated', async () => {
    const rows: Row[] = Array.from({ length: MAX_ROWS + 1 }, (_, i) => ({ room_type: 'pagesPages', room_id: `team_1:p-${i}`, state: bytes(i % 256), updated_at: i }))
    const res = await handleListRooms(await signedRequest(ask('team_1')), { DB: fakeDb(rows).DB as never, COLLAB_TOKEN_SECRET: SECRET })
    const json = await res.json() as { rooms: unknown[], truncated?: boolean }
    expect(json.rooms).toHaveLength(MAX_ROWS)
    expect(json.truncated).toBe(true)
  })

  it('rows over MAX_STATE_BYTES → truncated', async () => {
    const big = new Uint8Array(MAX_STATE_BYTES / 2 + 1)
    const rows: Row[] = [0, 1, 2].map(i => ({ room_type: 'pagesPages', room_id: `team_1:p-${i}`, state: big, updated_at: i }))
    const res = await handleListRooms(await signedRequest(ask('team_1')), { DB: fakeDb(rows).DB as never, COLLAB_TOKEN_SECRET: SECRET })
    const json = await res.json() as { rooms: unknown[], truncated?: boolean }
    expect(json.rooms).toHaveLength(1)
    expect(json.truncated).toBe(true)
  })

  it('600 other-team rows plus 3 asked-team rows → 3 rooms, not truncated', async () => {
    const rows: Row[] = [
      ...Array.from({ length: 600 }, (_, i) => ({ room_type: 'pagesPages', room_id: `team_2:p-${i}`, state: bytes(1), updated_at: 1000 + i })),
      ...[0, 1, 2].map(i => ({ room_type: 'pagesPages', room_id: `team_1:p-${i}`, state: bytes(2), updated_at: i }))
    ]
    const res = await handleListRooms(await signedRequest(ask('team_1')), { DB: fakeDb(rows).DB as never, COLLAB_TOKEN_SECRET: SECRET })
    const json = await res.json() as { rooms: unknown[], truncated?: boolean }
    expect(json.rooms).toHaveLength(3)
    expect(json.truncated).toBeUndefined()
  })
})
