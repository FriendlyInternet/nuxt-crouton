import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createError } from 'h3'

// Drives the REAL handler (server/api/status/apps.get.ts). Stubbed: the owner check + GitHub reader,
// the live-apps readers (GitHub), the card queries (generated CRUD; no D1 in vitest) and the team
// lookup — the same seams tests/cards-sync-endpoint.test.ts stubs.

const ghFetch = vi.fn()
const READ_AT = { at: '2026-12-26T11:55:00.000Z', ok: true, problems: null, lastOkAt: '2026-12-26T11:55:00.000Z' }
const requireStatusOwner = vi.fn(async (_e: unknown) => {})
const ghReadAt = vi.fn((_e: unknown, _err: string | null) => READ_AT)
vi.mock('../server/utils/github', () => ({
  requireStatusOwner: (...a: [unknown]) => requireStatusOwner(...a),
  ghFetch: (...a: unknown[]) => ghFetch(...a),
  ghReadAt: (...a: [unknown, string | null]) => ghReadAt(...a)
}))
const listLiveApps = vi.fn(async (..._a: unknown[]): Promise<{ data: any[], error: string | null }> => ({
  data: [
    { app: 'velo', stagingUrl: 'https://velo.staging', hasSignIn: true },
    { app: 'kassa', stagingUrl: null, hasSignIn: false }
  ],
  error: null
}))
const listPreviews = vi.fn(async (..._a: unknown[]): Promise<{ data: any[], error: string | null }> => ({
  data: [
    { app: 'velo', pr: 77, title: 'Asks', updatedAt: '2026-11-15T09:00:00Z', url: 'https://velo-pr77' },
    { app: 'kassa', pr: 78, title: 'Does not ask', updatedAt: '2026-11-15T09:00:00Z', url: 'https://kassa-pr78' }
  ],
  error: null
}))
vi.mock('../server/utils/live-apps', () => ({
  listLiveApps: (...a: unknown[]) => (listLiveApps as any)(...a),
  listPreviews: (...a: unknown[]) => (listPreviews as any)(...a)
}))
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
  const handler = (await import('../server/api/status/apps.get')).default as unknown as (e: unknown) => Promise<any>
  return handler({ headers: new Headers(), context: {} })
}

const previewsOf = (body: any) => body.data.flatMap((a: any) => a.previews)

beforeEach(() => {
  requireStatusOwner.mockReset().mockImplementation(async () => {})
  ghReadAt.mockClear()
  ghFetch.mockClear()
  listLiveApps.mockClear()
  listPreviews.mockClear()
  getAllInboxCards.mockClear()
})

describe('GET /api/status/apps — asksOwner (#3045)', () => {
  // covers: T2 (#3045)
  it('marks each preview from the waiting review cards, with no new GitHub call', async () => {
    const body = await call()
    const byPr = Object.fromEntries(previewsOf(body).map((p: any) => [p.pr, p.asksOwner]))
    expect(byPr).toEqual({ 77: true, 78: false })
    expect(getAllInboxCards).toHaveBeenCalledWith('team1')
    expect(ghFetch).not.toHaveBeenCalled()
    expect(listLiveApps).toHaveBeenCalledTimes(1)
    expect(listPreviews).toHaveBeenCalledTimes(1)
    expect(body.error).toBeNull()
  })

  // covers: T7
  // covers: T3 (#3045)
  it('keeps the buttons on every preview and reports the error when the cards cannot be read', async () => {
    getAllInboxCards.mockRejectedValueOnce(new Error('D1 down'))
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const body = await call()
    spy.mockRestore()
    expect(previewsOf(body).map((p: any) => p.asksOwner)).toEqual([true, true])
    expect(body.inboxError).toContain('Could not read the inbox')
    expect(body.error).toBeNull()
    expect(ghReadAt).toHaveBeenCalledWith(expect.anything(), null)
  })
})

describe('GET /api/status/apps — readAt (#5781)', () => {
  // covers: T7
  it('sends ghReadAt\'s record, called with the request', async () => {
    const body = await call()
    expect(body.readAt).toEqual(READ_AT)
    expect(body.inboxError).toBeNull()
    expect(ghReadAt).toHaveBeenCalledTimes(1)
    expect(ghReadAt.mock.calls[0]![0]).toMatchObject({ context: {} })
  })

  // covers: T7
  it('a preview-list error is in the GitHub error; the inbox error is not', async () => {
    listPreviews.mockResolvedValueOnce({ data: [], error: 'GitHub 500' })
    getAllInboxCards.mockRejectedValueOnce(new Error('D1 down'))
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const body = await call()
    spy.mockRestore()
    expect(body.error).toBe('GitHub 500')
    expect(body.inboxError).toContain('Could not read the inbox')
    expect(ghReadAt).toHaveBeenCalledWith(expect.anything(), 'GitHub 500')
  })

  // covers: T7
  it('refuses a non-owner with 401', async () => {
    requireStatusOwner.mockRejectedValue(createError({ statusCode: 401, statusMessage: 'Unauthorized' }))
    const status = await call().then(() => 200, (e: any) => e.statusCode)
    expect(status).toBe(401)
    expect(listLiveApps).not.toHaveBeenCalled()
  })
})
