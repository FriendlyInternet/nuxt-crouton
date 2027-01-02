import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createStorage } from 'unstorage'
import memory from 'unstorage/drivers/memory'
import { boardMock, fetchSpy, gh, resetGh } from './helpers/gh-routes'

// T7 (#5704): the card sync writes the Map snapshot (KV `status-map:<team>`) only when the label
// lists, the full open list and the claims all read OK — and makes no extra GitHub read. Drives the
// REAL runCardsSync and GitHub reader against the shared fake GitHub (tests/helpers/gh-routes.ts) and
// a real in-memory unstorage; only fetch and the generated queries are stubbed (no D1 in vitest).

vi.mock('../layers/inbox/collections/cards/server/database/queries', () => ({
  getAllInboxCards: vi.fn(async () => []),
  createInboxCard: vi.fn(async (c: unknown) => c),
  updateInboxCard: vi.fn(async () => ({}))
}))
vi.mock('../layers/pipeline/collections/items/server/database/queries', () => boardMock())

const KEY = 'status-map:team1'
const OLD_SNAP = { nodes: [], draftPrs: [], updatedAt: 'old' }
let kv: ReturnType<typeof createStorage>

const issue = (number: number, labels: string[], extra: Record<string, unknown> = {}) => ({
  number, title: `Issue ${number}`, body: '', html_url: `https://github.com/o/r/issues/${number}`, state: 'open',
  labels: labels.map(name => ({ name })), updated_at: '2026-11-01T00:00:00Z', ...extra
})

async function sync({ noStore = false } = {}) {
  const store = noStore ? undefined : kv
  vi.resetModules()
  vi.stubGlobal('defineCachedFunction', (fn: unknown) => fn)
  vi.stubGlobal('fetch', fetchSpy)
  const { runCardsSync } = await import('../server/utils/cards-sync-run')
  return runCardsSync({ token: 't', teamId: 'team1', userId: 'u1', store })
}

beforeEach(async () => {
  resetGh()
  kv = createStorage({ driver: memory() })
  gh.labelled['work-this'] = [issue(11, ['work-this', 'type:feat'], { body: 'Blocked-by: #50', parent_issue_url: 'https://api.github.com/repos/o/r/issues/50' })]
  gh.openOnly = [issue(50, ['epic'], { sub_issues_summary: { total: 3, completed: 1 } }), issue(60, ['meta:agents'])]
  gh.extraPulls = [{ number: 70, title: 'Draft', body: 'Closes #11', html_url: 'https://github.com/o/r/pull/70', user: { login: 'x' }, labels: [], head: { sha: 's70' }, base: { ref: 'main' }, draft: true, updated_at: '2026-11-01T00:00:00Z' }]
})
afterEach(() => { vi.unstubAllGlobals() })

describe('runCardsSync writes the Map snapshot (#5704)', () => {
  // covers: T7
  it('a clean sync writes one snapshot from the open list + PR drafts', async () => {
    const out = await sync()
    expect(out.error).toBeUndefined()
    const snap = await kv.getItem<any>(KEY)
    expect(snap).toBeTruthy()
    const by = Object.fromEntries(snap.nodes.map((n: any) => [n.number, n]))
    expect(Object.keys(by).map(Number).sort((a, b) => a - b)).toEqual([11, 50, 60])
    expect(by[11]).toMatchObject({ parent: 50, blockedBy: [50], kind: 'ticket', work: true })
    expect(by[50]).toMatchObject({ kind: 'epic', progress: { done: 1, total: 3 } })
    expect(by[60]).toMatchObject({ work: false })
    expect(snap.draftPrs).toEqual([70])
    expect(Number.isNaN(Date.parse(snap.updatedAt))).toBe(false)
  })

  // covers: #5854 T13
  it('#5854 T13 a label description in the open list reaches the stored snapshot as the initiative title', async () => {
    gh.openOnly = [
      issue(50, ['epic'], { labels: [{ name: 'epic' }, { name: 'initiative:layout-engine', description: 'Goal: create a layout engine' }] }),
      issue(60, ['meta:agents'])
    ]
    await sync()
    const snap = await kv.getItem<any>(KEY)
    const by = Object.fromEntries(snap.nodes.map((n: any) => [n.number, n]))
    const want = { slug: 'layout-engine', title: 'Create a layout engine' }
    expect(by[50].initiative).toEqual(want)
    expect(by[11].initiative).toEqual(want)
    expect(by[60].initiative).toBeNull()
  })

  // covers: T7
  it('the map adds no GitHub read: the default fixture makes exactly 48 (20 + 1 closed-PR read for the Changes copy, #6124, + 22 for the Clock copy, #6132, + 4 Apps + 1 To-test, #6148)', async () => {
    resetGh()
    await sync()
    // 20 since #5885 dropped the epic-branch-conflict search; +1 since #6124 stores the Changes list
    // (one closed-PR read; no merged PR in the fixture, so no label search follows); +22 since #6132
    // stores the Clock list (two reads for each of the 11 clock jobs; no cancelled run in the fixture);
    // +5 since #6148 stores the Apps list (the git tree — empty, so no config read —, the open PRs and
    // one comments read for each of the 2 open PRs) and the To-test list (one closed-PR read, none merged)
    expect(fetchSpy).toHaveBeenCalledTimes(48)
    expect(await kv.getItem(KEY)).toBeTruthy()
  })

  // covers: T7
  it.each([
    ['a failed label list', () => { gh.failList = 'work-this' }],
    ['a failed open list', () => { gh.failOpen = true }],
    ['failed claims', () => { gh.failList = 'claimed' }]
  ])('%s → no snapshot written, the old one stays', async (_name, fail) => {
    await kv.setItem(KEY, OLD_SNAP)
    fail()
    const out = await sync()
    expect(out.error).toContain('GitHub 500')
    expect(await kv.getItem(KEY)).toEqual(OLD_SNAP)
  })

  it('no store passed → nothing written, no error', async () => {
    const out = await sync({ noStore: true })
    expect(out.error).toBeUndefined()
    expect(await kv.getItem(KEY)).toBeNull()
  })
})
