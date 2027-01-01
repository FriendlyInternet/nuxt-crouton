import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createStorage } from 'unstorage'
import memory from 'unstorage/drivers/memory'
import { createError } from 'h3'
import { CLOCK_JOBS } from '../server/utils/clock-jobs'
import { CARDS_SYNC_SINCE } from '../server/utils/clock-status-core'

// T4 (#6132): drives the REAL handler (server/api/status/clock.get.ts) against a real memory unstorage as KV.
// Stubbed: the Nitro globals (owner check, useStorage) and the team lookup (no D1 in vitest). The handler
// reads only the stored copy (`status-clock:<team>`, written by writeClock — its GitHub cases are in
// clock-write.test.ts) — never GitHub: `ghFetch` and `fetch` are stubbed to THROW in every test here.
// The inbox stuck check's row (#4234) is built live from the clock sync's record (`clock:cards-sync:last`).

vi.mock('@fyit/crouton-auth/server/utils/team', () => ({
  resolveTeamAndCheckMembership: vi.fn(async () => ({ team: { id: 'team1' }, user: { id: 'u1' }, membership: { role: 'owner' } }))
}))

const KEY = 'status-clock:team1'
const NOW = '2026-11-19T10:45:00Z'
const N = CLOCK_JOBS.length
const OK_AT = { at: '2026-11-19T10:31:00.000Z', ok: true, problems: null, lastOkAt: '2026-11-19T10:31:00.000Z' }
const row = (workflow: string, over: Record<string, unknown> = {}) => ({
  workflow, schedule: 's', about: 'a', lastDue: '2026-11-19T10:10:00.000Z', nextDue: '2026-11-19T11:10:00.000Z',
  lastRun: { id: 1, url: 'u', createdAt: '2026-11-19T10:13:00Z', status: 'completed', conclusion: 'success' }, state: 'ok', error: null, ...over
})
const ROWS = CLOCK_JOBS.map(j => row(j.workflow))
let kv: ReturnType<typeof createStorage>
let owner: boolean
const ghBoom = vi.fn(() => { throw new Error('GitHub must not be read') })

async function handler() {
  vi.resetModules()
  vi.stubGlobal('defineEventHandler', (h: unknown) => h)
  vi.stubGlobal('ghFetch', ghBoom)
  vi.stubGlobal('fetch', ghBoom)
  vi.stubGlobal('createError', createError)
  vi.stubGlobal('requireStatusOwner', async () => {
    if (!owner) throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  })
  vi.stubGlobal('useStorage', () => kv)
  return (await import('../server/api/status/clock.get')).default as unknown as (e: unknown) => Promise<any>
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(NOW))
  kv = createStorage({ driver: memory() })
  owner = true
  ghBoom.mockClear()
})

/** A Worker with the clock on (shared staging). */
const clockOn = { context: { cloudflare: { env: { CLOCK_ENABLED: '1' } } } }
const syncRow = (res: any) => res.data[N]
afterEach(() => {
  expect(ghBoom).not.toHaveBeenCalled()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('GET /api/status/clock — the stored copy (#6132)', () => {
  // covers: T4
  it('a copy → its rows plus the live inbox row last, and the copy\'s readAt — with GitHub throwing', async () => {
    await kv.setItem(KEY, { rows: ROWS, readAt: OK_AT })
    const res = await (await handler())(clockOn)
    expect(res.data).toHaveLength(N + 1)
    expect(res.data.slice(0, N)).toEqual(ROWS)
    expect(syncRow(res).workflow).toBe('inbox stuck check')
    expect(res.error).toBeNull()
    expect(res.readAt).toEqual(OK_AT)
  })

  // covers: T4
  it('the rule: a copy written at 10:05 and asked at 10:35 still returns that row, not missed', async () => {
    vi.setSystemTime(new Date('2026-11-19T10:35:00Z'))
    const at = '2026-11-19T10:05:00.000Z'
    const am = row('automerge-epic-subpr.yml', { lastDue: '2026-11-19T09:10:00.000Z', nextDue: '2026-11-19T10:10:00.000Z' })
    await kv.setItem(KEY, { rows: [am, ...ROWS.slice(1)], readAt: { at, ok: true, problems: null, lastOkAt: at } })
    const res = await (await handler())({})
    expect(res.data[0]).toEqual(am)
    expect(res.data.slice(0, N).some((r: any) => r.state === 'missed')).toBe(false)
  })

  // covers: T4
  it('a copy whose last read failed → the kept rows plus the inbox row, the problem as error', async () => {
    const readAt = { at: '2026-11-19T10:41:00.000Z', ok: false, problems: 'the status token needs Actions: read', lastOkAt: OK_AT.at }
    await kv.setItem(KEY, { rows: ROWS, readAt })
    const res = await (await handler())({})
    expect(res.data.slice(0, N)).toEqual(ROWS)
    expect(res.data).toHaveLength(N + 1)
    expect(res.error).toBe('the status token needs Actions: read')
    expect(res.readAt).toEqual(readAt)
  })

  // covers: T4
  it('no copy yet → only the inbox row, readAt null, the "Not read yet" text', async () => {
    const res = await (await handler())({})
    expect(res.data).toHaveLength(1)
    expect(res.data[0].workflow).toBe('inbox stuck check')
    expect(res.error).toBe('Not read yet. The list fills in at the next read of GitHub.')
    expect(res.readAt).toBeNull()
  })

  // covers: T4
  it('a throwing KV → the inbox row (from no record), the error, readAt not ok — never throws', async () => {
    kv.getItem = (async () => { throw new Error('KV down') }) as typeof kv.getItem
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await (await handler())(clockOn)
    err.mockRestore()
    expect(res.data).toHaveLength(1)
    expect(res.data[0]).toMatchObject({ workflow: 'inbox stuck check', lastRun: null })
    expect(res.error).toBe('Could not read the stored list: KV down')
    expect(res.readAt).toEqual({ at: '2026-11-19T10:45:00.000Z', ok: false, problems: 'Could not read the stored list: KV down', lastOkAt: null })
  })

  // covers: T4
  it('an ok copy in which one row carries an error → error and readAt.problems are that error, ok stays true', async () => {
    const rows = [row('automerge-epic-subpr.yml', { state: 'unknown', error: 'GitHub 500', lastRun: null }), ...ROWS.slice(1)]
    await kv.setItem(KEY, { rows, readAt: OK_AT })
    const res = await (await handler())({})
    expect(res.error).toBe('GitHub 500')
    expect(res.readAt).toEqual({ ...OK_AT, problems: 'GitHub 500' })
  })

  // covers: T4
  it('refuses a non-owner with 401', async () => {
    owner = false
    const status = await (await handler())({ context: {} }).then(() => 200, (e: any) => e.statusCode)
    expect(status).toBe(401)
  })
})

describe('GET /api/status/clock — the inbox stuck check row (#4234)', () => {
  // the inbox row is last, after the copy's rows, so each case stores a copy first
  beforeEach(async () => { await kv.setItem(KEY, { rows: ROWS, readAt: OK_AT }) })

  // covers: T4
  it('a fresh ok record (10:31, NOW 10:45) → ok, last = the record\'s time, every 30 min, no link', async () => {
    const at = '2026-11-19T10:31:00Z'
    await kv.setItem('clock:cards-sync:last', { at, ok: true, counts: { created: 1, updated: 0, stale: 0, answered: 0, stuck: { quiet: 0, draft: 0 } }, readErrors: null })
    const res = await (await handler())(clockOn)
    expect(res.data).toHaveLength(N + 1)
    expect(res.data.slice(0, N).map((r: any) => r.workflow)).toEqual(CLOCK_JOBS.map(j => j.workflow))
    expect(syncRow(res)).toEqual({
      workflow: 'inbox stuck check',
      schedule: 'every 30 min, and within 10 min of a change on GitHub',
      about: 'Checks GitHub for stuck tickets, idle drafts and other things waiting on you, and updates the inbox — even when you haven\'t opened it.',
      lastDue: '2026-11-19T10:30:00.000Z',
      nextDue: '2026-11-19T11:00:00.000Z',
      lastRun: { createdAt: at },
      state: 'ok',
      error: null
    })
    expect(res.error).toBeNull()
  })

  // covers: T4
  it('a record with ok: false → failed, with its error as the row text', async () => {
    await kv.setItem('clock:cards-sync:last', { at: '2026-11-19T10:30:05Z', ok: false, error: 'owner or team not found (NUXT_STATUS_OWNER_EMAIL / test1)' })
    const row = syncRow(await (await handler())(clockOn))
    expect(row.state).toBe('failed')
    expect(row.error).toBe('owner or team not found (NUXT_STATUS_OWNER_EMAIL / test1)')
    expect(row.lastRun).toEqual({ createdAt: '2026-11-19T10:30:05Z' })
  })

  // covers: T4
  it('an ok record 50 min old → missed', async () => {
    await kv.setItem('clock:cards-sync:last', { at: '2026-11-19T09:55:00Z', ok: true, readErrors: null })
    expect(syncRow(await (await handler())(clockOn)).state).toBe('missed')
  })

  // covers: T4
  it('no record, before CARDS_SYNC_SINCE → before-clock', async () => {
    vi.setSystemTime(new Date(Date.parse(CARDS_SYNC_SINCE) - 3_600_000))
    expect(syncRow(await (await handler())(clockOn)).state).toBe('before-clock')
  })

  // covers: T4
  it('no record on a Worker without the clock (a preview) → before-clock, even long after since', async () => {
    vi.setSystemTime(new Date(Date.parse(CARDS_SYNC_SINCE) + 2 * 3_600_000))
    expect(syncRow(await (await handler())({})).state).toBe('before-clock')
  })

  // covers: T4
  it('no record, clock on, 2 h after CARDS_SYNC_SINCE → missed', async () => {
    vi.setSystemTime(new Date(Date.parse(CARDS_SYNC_SINCE) + 2 * 3_600_000))
    const row = syncRow(await (await handler())(clockOn))
    expect(row.state).toBe('missed')
    expect(row.lastRun).toBeNull()
  })

  // covers: T4
  it('an ok record with readErrors → the row\'s text, not the tab-wide error nor readAt.problems', async () => {
    await kv.setItem('clock:cards-sync:last', { at: '2026-11-19T10:31:00Z', ok: true, readErrors: 'GitHub 500' })
    const res = await (await handler())(clockOn)
    expect(syncRow(res).state).toBe('ok')
    expect(syncRow(res).error).toBe('GitHub 500')
    expect(res.error).toBeNull()
    expect(res.readAt).toEqual(OK_AT)
  })
})
