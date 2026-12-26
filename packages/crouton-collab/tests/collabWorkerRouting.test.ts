// @vitest-environment node
/**
 * #5815 T3 — the Worker entry sends POST /_crouton/rooms to the list handler
 * (never to a room, no CORS) and still routes /{roomKey}/{action} to the room.
 */
import { describe, it, expect, vi } from 'vitest'
import worker from '../worker-template/src/index'
import { signInternalRequest } from '../server/utils/internalSignature'

const SECRET = 'test-secret'

function makeEnv() {
  const stubFetch = vi.fn(async (_req: Request) => new Response('room-ok'))
  const COLLAB_ROOMS = {
    idFromName: vi.fn((name: string) => ({ name })),
    get: vi.fn(() => ({ fetch: stubFetch }))
  }
  const DB = { prepare: vi.fn(() => ({ bind: () => ({ all: async () => ({ results: [] }) }) })) }
  return { env: { COLLAB_ROOMS, DB, COLLAB_TOKEN_SECRET: SECRET }, stubFetch, COLLAB_ROOMS, DB }
}

// covers: T3
describe('collab worker routing', () => {
  it('POST /_crouton/rooms is answered by the list handler, not a room', async () => {
    const { env, COLLAB_ROOMS, DB } = makeEnv()
    const body = JSON.stringify({ purpose: 'list-rooms', teamId: 'team_A', roomType: 'pagesPages' })
    const ts = String(Date.now())
    const req = new Request('https://collab.test/_crouton/rooms', {
      method: 'POST',
      headers: {
        'Origin': 'https://app.test',
        'x-crouton-timestamp': ts,
        'x-crouton-signature': await signInternalRequest(SECRET, ts, body)
      },
      body
    })
    const res = await worker.fetch(req, env as never)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ rooms: [] })
    expect(COLLAB_ROOMS.idFromName).not.toHaveBeenCalled()
    expect(DB.prepare).toHaveBeenCalledTimes(1)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull()
  })

  it('/{roomKey}/state still reaches the room stub', async () => {
    const { env, stubFetch, COLLAB_ROOMS } = makeEnv()
    const key = 'team_A:pagesPages:pagesPages-p1'
    const res = await worker.fetch(new Request(`https://collab.test/${encodeURIComponent(key)}/state`), env as never)
    expect(res.status).toBe(200)
    expect(COLLAB_ROOMS.idFromName).toHaveBeenCalledWith(key)
    const forwarded = new URL(stubFetch.mock.calls[0][0].url)
    expect(forwarded.pathname).toBe('/state')
    expect(forwarded.searchParams.get('roomKey')).toBe(key)
  })
})
