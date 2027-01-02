import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createStorage, type Storage } from 'unstorage'
import memory from 'unstorage/drivers/memory'
import { EPIC_BRANCH, OLD, boardMock, boardQueries, fetchSpy, gh, resetGh } from './helpers/gh-routes'
import { CLOCK_JOBS } from '../server/utils/clock-jobs'

// T2 (#4234): runCardsSync — the sync with no request, as the clock calls it — reads GitHub with the
// token it is given and writes the same cards as POST /api/cards/sync. It drives the REAL GitHub
// reader (github.ts, gh-paged.ts, github-core.ts) against the shared fake GitHub
// (tests/helpers/gh-routes.ts); only global fetch and the generated card queries are stubbed (no D1
// in vitest), the queries by an in-memory card store.

/** The in-memory card store: cards written by this run. */
let created: any[]
const createInboxCard = vi.fn(async (c: any) => { created.push(c); return c })
const updateInboxCard = vi.fn(async () => ({}))
const getAllInboxCards = vi.fn(async (..._a: unknown[]) => gh.existingCards)
vi.mock('../layers/inbox/collections/cards/server/database/queries', () => ({
  getAllInboxCards: (...a: unknown[]) => (getAllInboxCards as any)(...a),
  createInboxCard: (...a: unknown[]) => (createInboxCard as any)(...a),
  updateInboxCard: (...a: unknown[]) => (updateInboxCard as any)(...a)
}))
// The Pipeline board's rows (#4349): an in-memory table (no D1 in vitest).
vi.mock('../layers/pipeline/collections/items/server/database/queries', () => boardMock())

async function runCardsSync() {
  vi.resetModules()
  vi.stubGlobal('defineCachedFunction', (fn: unknown) => fn)
  vi.stubGlobal('fetch', fetchSpy)
  return (await import('../server/utils/cards-sync-run')).runCardsSync
}
const sync = async () => (await runCardsSync())({ token: 't', teamId: 'team1', userId: 'u1' })

beforeEach(() => {
  resetGh()
  created = []
  createInboxCard.mockClear()
  updateInboxCard.mockClear()
  getAllInboxCards.mockReset()
  getAllInboxCards.mockImplementation(async () => gh.existingCards)
})
afterEach(() => { vi.unstubAllGlobals() })

describe('runCardsSync (no request)', () => {
  // covers: T2
  it('creates one review card per sign-off PR, like the endpoint, reading GitHub with the token it was given', async () => {
    const out = await sync()
    expect(out).toEqual({ created: 2, updated: 0, stale: 0, answered: 0, stuck: { quiet: 0, draft: 0 } })
    expect(created.map(c => c.sourceNumber)).toEqual([10, 12])
    expect(created[0]).toMatchObject({ kind: 'review', sourceType: 'pr', teamId: 'team1', owner: 'u1', createdBy: 'u1', updatedBy: 'u1', state: 'waiting' })
    expect(fetchSpy).toHaveBeenCalled()
    for (const [, init] of fetchSpy.mock.calls) {
      expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer t')
    }
  })

  // covers: T2
  it('no token → every read fails, no card is written', async () => {
    const out = await (await runCardsSync())({ token: undefined, teamId: 'team1', userId: 'u1' })
    expect(out.error).toContain('GITHUB_TOKEN is not configured')
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(created).toEqual([])
  })

  // covers: T2
  it('reads open PRs past page 1 (100 drafts, then the sign-off PRs)', async () => {
    gh.pagedPulls = true
    const out = await sync()
    expect(out.stuck).toEqual({ quiet: 0, draft: 100 })
    expect(out.created).toBe(102)
  })

  // covers: T3
  it('#5885: an epic still carrying the old branch-conflict note makes no card, and a stored one goes stale', async () => {
    gh.epicBehind = 3 // the old note is on GitHub and the branch is behind main
    gh.existingCards = [{
      id: 'es1', kind: 'issue', sourceType: 'issue', sourceNumber: 900, sourceCommentId: '9001', title: 'Stuck: epic #900 no longer merges with main',
      ask: 'x', link: 'https://github.com/o/r/issues/900#issuecomment-9001', state: 'waiting', askedAt: '2026-11-10T12:00:00Z',
      payload: { stuck: 'epic-sync', branch: EPIC_BRANCH }
    }]
    const out = await sync()
    expect(out.stuck).toEqual({ quiet: 0, draft: 0 })
    expect(created.filter(c => c.sourceNumber === 900)).toEqual([])
    expect(updateInboxCard).toHaveBeenCalledWith('es1', 'team1', 'u1', { state: 'stale' }, { role: 'owner' })
  })

  // covers: T2
  it('one comments read returns 500 → error + skipped [12], only #10 written', async () => {
    gh.failComments = 12
    const out = await sync()
    expect(out.error).toContain('GitHub 500')
    expect(out.skipped).toEqual([12])
    expect(out.created).toBe(1)
    expect(created.map(c => c.sourceNumber)).toEqual([10])
    expect(updateInboxCard).not.toHaveBeenCalled()
  })

  // covers: T2
  it('a waiting card whose ask is gone goes stale', async () => {
    gh.existingCards = [{ id: 'c1', kind: 'issue', sourceType: 'issue', sourceNumber: 77, sourceCommentId: 'gone', title: 'x', ask: 'x', link: 'x', state: 'waiting', askedAt: OLD }]
    const out = await sync()
    expect(out.error).toBeUndefined()
    expect(out.stale).toBe(1)
    expect(updateInboxCard).toHaveBeenCalledWith('c1', 'team1', 'u1', { state: 'stale' }, { role: 'owner' })
  })
})

// T5 (#4349): the same sync writes the Pipeline board from the lists it already read.
const issue = (n: number, labels: string[]) => ({ number: n, title: `Issue ${n}`, body: '', html_url: `https://github.com/o/r/issues/${n}`, labels: labels.map(name => ({ name })), updated_at: new Date().toISOString() }) // recent: no "quiet" stuck card
const HOUR = 3_600_000

describe('runCardsSync — delivery card names the merged epic PR (#4501)', () => {
  const LABELED_AT = '2026-11-20T10:00:00Z'
  const epicPrHit = (number: number, title: string, mergedAt: string | null) => ({
    number, title, body: '', html_url: `https://github.com/o/r/pull/${number}`, labels: [], pull_request: { merged_at: mergedAt }
  })
  beforeEach(() => {
    gh.labelled['status:to-test'] = [{
      number: 70, title: 'Epic 70', body: '## 🧪 How to test\n1. Open /x', html_url: 'https://github.com/o/r/issues/70',
      labels: [{ name: 'epic' }, { name: 'status:to-test' }], updated_at: OLD
    }]
    gh.events[70] = [{ event: 'labeled', label: { name: 'status:to-test' }, created_at: LABELED_AT }]
    gh.prFiles[501] = [{ filename: 'pocs/a.ts', additions: 10, deletions: 2 }, { filename: 'pocs/b.ts', additions: 3, deletions: 1 }]
    gh.prFiles[502] = [{ filename: 'pocs/z.ts', additions: 999, deletions: 999 }]
    gh.prFiles[503] = [{ filename: 'pocs/y.ts', additions: 7, deletions: 7 }]
    gh.prFiles[504] = [{ filename: 'pocs/new.ts', additions: 4, deletions: 0 }]
  })
  const stored = (changes: unknown) => ({
    id: 'd1', kind: 'delivery', sourceType: 'issue', sourceNumber: 70, sourceCommentId: LABELED_AT, title: 'Epic 70',
    ask: 'Try it, then reply ok or not ok.', link: 'https://github.com/o/r/issues/70', state: 'waiting', askedAt: LABELED_AT,
    payload: { steps: ['Open /x'], to: '/x', changes }
  })
  const deliveryCard = () => created.find(c => c.kind === 'delivery')

  // covers: T2
  it('keeps only merged "Epic #70:" PRs — a title that merely contains 70 and an unmerged one are ignored', async () => {
    gh.epicPrHits = [
      epicPrHit(501, 'Epic #70: the thing', '2026-11-19T10:00:00Z'),
      epicPrHit(502, 'Epic #2889: … 70 workflows …', '2026-11-21T10:00:00Z'),
      epicPrHit(503, 'Epic #70: the thing (again)', null)
    ]
    await sync()
    expect(deliveryCard()?.payload.changes).toEqual({ files: 2, added: 13, removed: 3, top: ['pocs/a.ts', 'pocs/b.ts'], pr: 501, prCount: 1 })
  })

  // covers: T2
  it('two merged epic PRs → the newer merged_at one, prCount 2', async () => {
    gh.epicPrHits = [
      epicPrHit(501, 'Epic #70: first', '2026-11-19T10:00:00Z'),
      epicPrHit(504, 'Epic #70: second', '2026-11-22T10:00:00Z')
    ]
    await sync()
    expect(deliveryCard()?.payload.changes).toMatchObject({ files: 1, added: 4, removed: 0, pr: 504, prCount: 2 })
  })

  // covers: T2
  it('the epic-PR search fails → the stored card is left unchanged and #70 is skipped', async () => {
    gh.failEpicSearch = true
    gh.existingCards = [stored({ files: 9, added: 9, removed: 9, top: [], pr: 1, prCount: 1 })]
    const out = await sync()
    expect(out.skipped).toContain(70)
    expect(updateInboxCard.mock.calls.some((c: any[]) => c[0] === 'd1')).toBe(false)
  })

  // covers: T2
  it('the search works → the stored card with different changes is updated', async () => {
    gh.epicPrHits = [epicPrHit(501, 'Epic #70: the thing', '2026-11-19T10:00:00Z')]
    gh.existingCards = [stored({ files: 9, added: 9, removed: 9, top: [], pr: 1, prCount: 1 })]
    await sync()
    const call = (updateInboxCard.mock.calls as any[][]).find(c => c[0] === 'd1')
    expect(call).toBeDefined()
    expect(call!.find(a => a && typeof a === 'object' && 'payload' in a)?.payload.changes).toMatchObject({ pr: 501, prCount: 1 })
  })
})

describe('runCardsSync writes the Pipeline board (#4349)', () => {
  // covers: T5
  it('makes 20 GitHub reads for the default fixture (the 19 before the board + the full open-issue list, #5700)', async () => {
    await sync()
    // 20 recorded on main a7ac050 before the board; #5700 adds one read of every open issue;
    // #5885 drops the epic-branch-conflict search.
    expect(fetchSpy).toHaveBeenCalledTimes(20)
  })

  // covers: T5
  it('upserts one row per pipeline issue, PRs folded into the issue they close, still with 20 reads (#5700)', async () => {
    gh.labelled['work-this'] = [issue(11, ['work-this', 'poc:status']), issue(50, ['work-this'])]
    const out = await sync()
    expect(out.error).toBeUndefined()
    expect(fetchSpy).toHaveBeenCalledTimes(20)
    const byNumber = Object.fromEntries(gh.board.map(r => [r.number, r]))
    expect(Object.keys(byNumber).sort()).toEqual(['11', '50']) // #13 (PR 12's issue) has no pipeline label and no row
    expect(byNumber[11]).toMatchObject({ teamId: 'team1', owner: 'u1', title: 'Issue 11', labels: 'work-this,poc:status', prNumber: 10, prHeadSha: 'sha10', prBase: 'main', stage: 'you' })
    expect(byNumber[50]).toMatchObject({ stage: 'working' })
    expect(byNumber[50].prNumber ?? null).toBeNull()
    expect(boardQueries.deletePipelineItem).not.toHaveBeenCalled()
  })

  // covers: T5
  it('all lists read: a row missing from them gets closedAt, a row whose PR closed loses its PR fields, a row closed > 24 h ago is deleted', async () => {
    gh.labelled['work-this'] = [issue(50, ['work-this'])]
    const since = new Date(Date.now() - 5 * HOUR)
    gh.board = [
      { id: 'r50', number: 50, labels: 'work-this', prNumber: 77, prHeadSha: 'x', prBase: 'main', prLabels: 'a', verdict: 'go', verdictSha: 'x', stage: 'review', stageSince: since, order: since.getTime() },
      { id: 'r99', number: 99, labels: 'work-this', stage: 'working', stageSince: since, order: since.getTime() },
      { id: 'r98', number: 98, labels: 'work-this', stage: 'done', closedAt: new Date(Date.now() - 30 * HOUR) }
    ]
    const out = await sync()
    expect(out.error).toBeUndefined()
    const r50 = gh.board.find(r => r.id === 'r50')
    expect(r50).toMatchObject({ prNumber: null, prHeadSha: null, prBase: null, prLabels: null, verdict: null, verdictSha: null, stage: 'working' })
    const r99 = gh.board.find(r => r.id === 'r99')
    expect(r99.closedAt).toBeInstanceOf(Date)
    expect(r99.stage).toBe('done')
    expect(gh.board.find(r => r.id === 'r98')).toBeUndefined()
  })

  // covers: T5
  it('one list failed: nothing is closed, cleared or deleted', async () => {
    gh.labelled['work-this'] = [issue(50, ['work-this'])]
    gh.failList = 'delegate'
    gh.board = [
      { id: 'r50', number: 50, labels: 'work-this', prNumber: 77, prHeadSha: 'x', stage: 'review', stageSince: new Date(), order: 1 },
      { id: 'r99', number: 99, labels: 'work-this', stage: 'working', stageSince: new Date(), order: 1 },
      { id: 'r98', number: 98, labels: 'work-this', stage: 'done', closedAt: new Date(Date.now() - 30 * HOUR) }
    ]
    const out = await sync()
    expect(out.error).toContain('GitHub 500')
    expect(gh.board.find(r => r.id === 'r50')).toMatchObject({ prNumber: 77, prHeadSha: 'x' })
    expect(gh.board.find(r => r.id === 'r99')!.closedAt).toBeUndefined()
    expect(gh.board.find(r => r.id === 'r98')).toBeDefined()
    expect(boardQueries.deletePipelineItem).not.toHaveBeenCalled()
  })

  // covers: T2 (#5700)
  it('an open issue that left every pipeline list keeps closedAt empty and gets stage null, not done', async () => {
    gh.openOnly = [issue(60, ['status:in-progress'])]
    const since = new Date(Date.now() - 5 * HOUR)
    gh.board = [{ id: 'r60', number: 60, labels: 'work-this', stage: 'working', stageSince: since, order: since.getTime() }]
    const out = await sync()
    expect(out.error).toBeUndefined()
    const r60 = gh.board.find(r => r.id === 'r60')
    expect(r60.closedAt ?? null).toBeNull()
    expect(r60.stage).toBeNull()
    expect(r60.labels).toBe('status:in-progress')
  })

  // covers: T4 (#5700)
  it('fixes rows already wrong: an open issue stored as done loses closedAt; an open parked ticket stored as working gets stage null', async () => {
    gh.openOnly = [issue(61, ['type:fix']), issue(62, ['plan:approved', 'parked'])]
    const since = new Date(Date.now() - 5 * HOUR)
    gh.board = [
      { id: 'r61', number: 61, labels: 'work-this', stage: 'done', closedAt: new Date(Date.now() - 2 * HOUR), stageSince: since, order: 1 },
      { id: 'r62', number: 62, labels: 'plan:approved', stage: 'working', stageSince: since, order: 1 }
    ]
    const out = await sync()
    expect(out.error).toBeUndefined()
    const r61 = gh.board.find(r => r.id === 'r61')
    expect(r61.closedAt ?? null).toBeNull()
    expect(r61.stage).toBeNull()
    const r62 = gh.board.find(r => r.id === 'r62')
    expect(r62.closedAt ?? null).toBeNull()
    expect(r62.stage).toBeNull()
    expect(r62.labels).toBe('plan:approved,parked')
  })

  // covers: T5 (#5700)
  it('an open issue with no pipeline label and no row, closed by open PR 12, still gets no row', async () => {
    gh.openOnly = [issue(13, ['type:fix'])]
    const out = await sync()
    expect(out.error).toBeUndefined()
    expect(gh.board.find(r => r.number === 13)).toBeUndefined()
  })

  // covers: T7 (#5700)
  it('the full open-issue read failed: the board closes, clears and deletes nothing; the cards are still written', async () => {
    gh.failOpen = true
    const since = new Date(Date.now() - 5 * HOUR)
    gh.board = [
      { id: 'r99', number: 99, labels: 'work-this', stage: 'working', stageSince: since, order: 1 },
      { id: 'r98', number: 98, labels: 'work-this', stage: 'done', closedAt: new Date(Date.now() - 30 * HOUR) }
    ]
    const out = await sync()
    expect(out.error).toContain('GitHub 500')
    expect(gh.board.find(r => r.id === 'r99')!.closedAt).toBeUndefined()
    expect(gh.board.find(r => r.id === 'r98')).toBeDefined()
    expect(boardQueries.deletePipelineItem).not.toHaveBeenCalled()
    expect(created.map(c => c.sourceNumber)).toEqual([10, 12])
  })

  // covers: T5
  it('a failed board write is logged in error, and the card counts stay as they were', async () => {
    gh.labelled['work-this'] = [issue(50, ['work-this'])]
    boardQueries.createPipelineItem.mockRejectedValueOnce(new Error('D1 down'))
    const out = await sync()
    expect(out.created).toBe(2)
    expect(out.error).toContain('1 board write(s) failed: D1 down')
  })
})

// T4 (#5007): the ready cards read the PR's merge state and the head's checks; an epic PR into main
// is read on its branch + author alone (it gets no build review).
describe('runCardsSync — ready cards (#5007)', () => {
  const BOT = { login: 'nuxt-harness[bot]', type: 'Bot' }
  const OWNER = { login: 'pmcp', type: 'User' }
  const REPO = { full_name: 'FriendlyInternet/nuxt-crouton' }
  const READ_AT = '2026-11-01T12:00:00Z' // after the fake PR commit (09:00)
  const ticketPr = { number: 60, title: 'PR 60', body: 'Closes #59', html_url: 'https://github.com/o/r/pull/60', user: BOT, labels: [], state: 'open', head: { sha: 'abc60', ref: 'work-59', repo: REPO }, base: { ref: 'main' }, updated_at: OLD }
  const goComment = { id: 6001, user: BOT, created_at: READ_AT, body: '<!-- build-review-sha:abc60 -->\n<!-- build-review-verdict:go -->\n\n✅ go' }
  const epicPr = {
    number: 80, title: 'Epic #85: thing', html_url: 'https://github.com/o/r/pull/80', user: OWNER, labels: [], state: 'open',
    body: 'Assembles epic #85.\n\n> Referenced, not `Closes`\n\n**Children (2):**\n- #86 First\n- #87 Second\n',
    head: { sha: 'sha80', ref: 'epic/85-thing', repo: REPO }, base: { ref: 'main' }, updated_at: OLD
  }
  const paths = () => fetchSpy.mock.calls.map(([u]) => new URL(String(u)).pathname)
  const readyCards = () => created.filter(c => String(c.sourceCommentId).startsWith('ready:'))

  // covers: T4
  it('a green ticket PR with a go → one ready card, after reading its merge state and checks', async () => {
    gh.extraPulls = [ticketPr]
    gh.commitSha[60] = 'abc60'
    gh.comments[60] = [goComment]
    gh.prFiles[60] = [{ filename: 'packages/x/a.ts', additions: 3, deletions: 1 }]
    const out = await sync()
    expect(out.error).toBeUndefined()
    expect(readyCards()).toHaveLength(1)
    expect(readyCards()[0]).toMatchObject({ sourceNumber: 60, sourceCommentId: 'ready:abc60', kind: 'review', ask: 'The build review said go. Reply ok and it goes to main.' })
    expect(paths()).toEqual(expect.arrayContaining([
      expect.stringMatching(/\/pulls\/60$/), expect.stringMatching(/\/commits\/abc60\/check-runs$/),
      expect.stringMatching(/\/actions\/runs$/), expect.stringMatching(/\/commits\/abc60\/status$/)
    ]))
  })

  // covers: T4
  it('an epic PR into main by the owner → events, commits, files and the epic issue read; card with children; claim uses the epic number', async () => {
    gh.extraPulls = [epicPr]
    gh.issueBodies[85] = '## 👤 For humans\nThe epic says why.\n'
    gh.prFiles[80] = [{ filename: 'packages/core/a.ts', additions: 1, deletions: 0 }]
    gh.labelled.claimed = [{ number: 85, title: 'Epic 85', body: '', html_url: 'https://github.com/o/r/issues/85', state: 'open', labels: [{ name: 'claimed' }] }]
    gh.comments[85] = [{ id: 8501, user: OWNER, created_at: new Date().toISOString(), body: '<!-- claim: chat=abc123 name="purple" -->\n> 🤖 chat abc123' }]
    const out = await sync()
    expect(out.error).toBeUndefined()
    for (const re of [/\/issues\/80\/events$/, /\/pulls\/80\/commits$/, /\/pulls\/80\/files$/, /\/issues\/85$/]) {
      expect(paths().some(p => re.test(p))).toBe(true)
    }
    const card = readyCards()[0]
    expect(card).toMatchObject({ sourceNumber: 80, sourceCommentId: 'ready:sha80', ask: 'This epic is ready for main. Reply ok and all of it goes live on staging.' })
    expect(card.payload.children).toEqual({ total: 2, items: [{ number: 86, title: 'First' }, { number: 87, title: 'Second' }] })
    expect(card.payload.packages).toEqual([{ name: 'core', why: 'The epic says why.', approval: null }])
    expect(card.payload.claim).toEqual({ chat: 'abc123', name: 'purple' })
  })

  const stored = { id: 'r1', kind: 'review', sourceType: 'pr', sourceNumber: 60, sourceCommentId: 'ready:abc60', title: 'PR 60', ask: 'old', link: 'x', payload: {}, state: 'waiting', askedAt: READ_AT }
  for (const fail of ['check-runs', 'pull', 'actions', 'status'] as const) {
    // covers: T4
    it(`a failed ready read (${fail}) → the PR is skipped and its stored card is untouched`, async () => {
      gh.extraPulls = [ticketPr]
      gh.commitSha[60] = 'abc60'
      gh.comments[60] = [goComment]
      gh.failReady = fail
      gh.existingCards = [stored]
      const out = await sync()
      expect(out.error).toContain('GitHub 500')
      expect(out.skipped).toContain(60)
      expect(readyCards()).toEqual([])
      expect(updateInboxCard.mock.calls.some((c: any[]) => c[0] === 'r1')).toBe(false)
    })
  }

  for (const state of [null, 'unknown'] as const) {
    // covers: T4
    it(`mergeable_state ${state} (not computed yet) → no ready card, no error`, async () => {
      gh.extraPulls = [ticketPr]
      gh.commitSha[60] = 'abc60'
      gh.comments[60] = [goComment]
      gh.mergeable[60] = state
      const out = await sync()
      expect(out.error).toBeUndefined()
      expect(readyCards()).toEqual([])
    })

    // covers: T4
    it(`mergeable_state ${state} (not computed yet) → a stored ready card is untouched, no error`, async () => {
      gh.extraPulls = [ticketPr]
      gh.commitSha[60] = 'abc60'
      gh.comments[60] = [goComment]
      gh.mergeable[60] = state
      gh.existingCards = [stored]
      const out = await sync()
      expect(out.error).toBeUndefined()
      expect(readyCards()).toEqual([])
      expect(updateInboxCard.mock.calls.some((c: any[]) => c[0] === 'r1')).toBe(false)
    })
  }
})

// T2 (#5736): every run that reaches runCardsSync ends by writing KV `cards-sync:finished:<team>`
// (a real memory unstorage as `store`; `gh.down` = every GitHub read answers 500).
describe('runCardsSync records when GitHub was read (#5736)', () => {
  const KEY = 'cards-sync:finished:team1'
  let kv: Storage
  beforeEach(() => { kv = createStorage({ driver: memory() }) })
  const syncWith = async (store: Storage | undefined, opts: { token?: string } = { token: 't' }) =>
    (await runCardsSync())({ token: opts.token, teamId: 'team1', userId: 'u1', store })
  const record = () => kv.getItem<any>(KEY)

  // covers: T2
  it('every list read → ok, no problems, lastOkAt = at', async () => {
    const before = Date.now()
    await syncWith(kv)
    const r = await record()
    expect(r).toMatchObject({ ok: true, problems: null })
    expect(r.lastOkAt).toBe(r.at)
    expect(new Date(r.at).getTime()).toBeGreaterThanOrEqual(before - 1000)
  })

  // covers: T2
  it('one failed list among good ones → ok with the problems text', async () => {
    gh.failList = 'status:blocked'
    const out = await syncWith(kv)
    const r = await record()
    expect(r.ok).toBe(true)
    expect(r.problems).toContain('GitHub 500')
    expect(r.problems).toBe(out.error)
    expect(r.lastOkAt).toBe(r.at)
  })

  // covers: T2
  it('GitHub down (every list fails) → ok false, the previous lastOkAt is kept', async () => {
    await kv.setItem(KEY, { at: '2026-12-25T08:00:00.000Z', ok: true, problems: null, lastOkAt: '2026-12-25T08:00:00.000Z' })
    gh.down = true
    await syncWith(kv)
    const r = await record()
    expect(r.ok).toBe(false)
    expect(r.lastOkAt).toBe('2026-12-25T08:00:00.000Z')
    expect(r.at).not.toBe('2026-12-25T08:00:00.000Z')
    expect(r.problems).toContain('GitHub 500')
  })

  // covers: T2
  it('no token → ok false, lastOkAt null', async () => {
    await syncWith(kv, {})
    const r = await record()
    expect(r).toMatchObject({ ok: false, lastOkAt: null })
    expect(r.problems).toContain('GITHUB_TOKEN is not configured')
  })

  // covers: T2
  it('a run that throws (the card read rejects) → ok false with the message', async () => {
    getAllInboxCards.mockRejectedValueOnce(new Error('D1 is down'))
    const out = await syncWith(kv)
    expect(out.created).toBe(0)
    const r = await record()
    expect(r.ok).toBe(false)
    expect(r.problems).toContain('D1 is down')
    expect(r.lastOkAt).toBeNull()
  })

  // covers: T2
  it('a failing read-at write leaves the sync answer unchanged', async () => {
    const failing = createStorage({ driver: memory() })
    const setItem = failing.setItem.bind(failing)
    failing.setItem = (async (key: string, value: any) => {
      if (key === KEY) throw new Error('KV down')
      return setItem(key, value)
    }) as typeof failing.setItem
    const withFailing = await syncWith(failing)
    resetGh()
    created = []
    const withNone = await syncWith(undefined)
    expect(withFailing).toEqual(withNone)
    expect(await failing.getItem(KEY)).toBeNull()
  })
})

// T3 (#6124): at the end every run with a store also stores the Changes list copy (KV
// `status-changelog:<team>`); it never changes the sync's answer or its read-time record.
describe('runCardsSync stores the Changes list copy (#6124)', () => {
  const CHANGELOG = 'status-changelog:team1'
  const FINISHED = 'cards-sync:finished:team1'
  let kv: Storage
  beforeEach(() => { kv = createStorage({ driver: memory() }) })

  // covers: T3
  it('a run with a store leaves a snapshot under the changelog key', async () => {
    gh.closedPulls = [{ number: 5, title: 'feat: x', html_url: 'u', merged_at: new Date().toISOString(), labels: [], body: '' }]
    await (await runCardsSync())({ token: 't', teamId: 'team1', userId: 'u1', store: kv })
    const snap = await kv.getItem<any>(CHANGELOG)
    expect(snap.readAt.ok).toBe(true)
    expect(snap.rows.map((r: any) => r.number)).toEqual([5])
  })

  // covers: T3
  it('failing changelog reads leave the answer and the read-time record as without them', async () => {
    const strip = (r: any) => ({ ...r, at: 'x', lastOkAt: 'x' })
    const good = await (await runCardsSync())({ token: 't', teamId: 'team1', userId: 'u1', store: kv })
    const goodRecord = strip(await kv.getItem(FINISHED))
    resetGh()
    created = []
    const kv2 = createStorage({ driver: memory() })
    gh.failClosedPulls = true
    const failed = await (await runCardsSync())({ token: 't', teamId: 'team1', userId: 'u1', store: kv2 })
    expect(failed).toEqual(good)
    expect(strip(await kv2.getItem(FINISHED))).toEqual(goodRecord)
    expect((await kv2.getItem<any>(CHANGELOG)).readAt.ok).toBe(false)
  })

  // covers: T3
  it('with waitUntil it hands over the changelog write and resolves without awaiting it', async () => {
    let release!: () => void
    gh.holdClosedPulls = new Promise<void>((r) => { release = r })
    const handed: Promise<unknown>[] = []
    const out = await (await runCardsSync())({ token: 't', teamId: 'team1', userId: 'u1', store: kv, waitUntil: p => handed.push(p) })
    expect(out.created).toBe(2)
    expect(handed).toHaveLength(1)
    expect(await kv.getItem(CHANGELOG)).toBeNull() // the write is still held
    release()
    await Promise.all(handed)
    expect(await kv.getItem(CHANGELOG)).toBeTruthy()
  })
})

// T5 (#6132): beside the Changes list copy, every run with a store also stores the Clock list copy
// (KV `status-clock:<team>`) in the same promise; it never changes the sync's answer or its read-time record.
describe('runCardsSync stores the Clock list copy (#6132)', () => {
  const CLOCK = 'status-clock:team1'
  const CHANGELOG = 'status-changelog:team1'
  const FINISHED = 'cards-sync:finished:team1'
  let kv: Storage
  beforeEach(() => { kv = createStorage({ driver: memory() }) })

  // covers: T5
  it('a run with a store leaves a clock copy and a changelog copy for the team', async () => {
    gh.workflows = true
    await (await runCardsSync())({ token: 't', teamId: 'team1', userId: 'u1', store: kv })
    const clock = await kv.getItem<any>(CLOCK)
    expect(clock.readAt.ok).toBe(true)
    expect(clock.rows).toHaveLength(11)
    expect(await kv.getItem(CHANGELOG)).toBeTruthy()
  })

  // covers: T5
  it('failing clock reads leave the answer and the read-time record as without them', async () => {
    const strip = (r: any) => ({ ...r, at: 'x', lastOkAt: 'x' })
    gh.workflows = true
    const good = await (await runCardsSync())({ token: 't', teamId: 'team1', userId: 'u1', store: kv })
    const goodRecord = strip(await kv.getItem(FINISHED))
    expect((await kv.getItem<any>(CLOCK)).readAt.ok).toBe(true)
    resetGh()
    created = []
    const kv2 = createStorage({ driver: memory() })
    gh.workflows = true
    for (const j of CLOCK_JOBS) gh.failWorkflow[j.workflow] = 403
    const failed = await (await runCardsSync())({ token: 't', teamId: 'team1', userId: 'u1', store: kv2 })
    expect(failed).toEqual(good)
    expect(strip(await kv2.getItem(FINISHED))).toEqual(goodRecord)
    expect((await kv2.getItem<any>(CLOCK)).readAt).toMatchObject({ ok: false, problems: 'the status token needs Actions: read' })
  })

  // covers: T5
  it('with waitUntil it hands over one promise covering both writers and resolves before it', async () => {
    gh.workflows = true
    let release!: () => void
    gh.holdClosedPulls = new Promise<void>((r) => { release = r })
    const handed: Promise<unknown>[] = []
    const out = await (await runCardsSync())({ token: 't', teamId: 'team1', userId: 'u1', store: kv, waitUntil: p => handed.push(p) })
    expect(out.created).toBe(2)
    expect(handed).toHaveLength(1)
    expect(await kv.getItem(CHANGELOG)).toBeNull() // the changelog write is still held
    release()
    await Promise.all(handed)
    expect(await kv.getItem(CHANGELOG)).toBeTruthy()
    expect(await kv.getItem(CLOCK)).toBeTruthy()
  })
})

// T6 (#6148): beside the Changes and Clock copies, every run with a store also stores the Apps copy and,
// after it, the To-test copy, in the same promise; they never change the sync's answer or its read-time record.
describe('runCardsSync stores the Apps and To-test copies (#6148)', () => {
  const APPS = 'status-apps:team1'
  const TOTEST = 'status-totest:team1'
  const CLOCK = 'status-clock:team1'
  const CHANGELOG = 'status-changelog:team1'
  const FINISHED = 'cards-sync:finished:team1'
  let kv: Storage
  beforeEach(() => { kv = createStorage({ driver: memory() }) })

  // covers: T6
  it('a run with a store leaves an Apps and a To-test copy beside the changelog and clock copies', async () => {
    gh.workflows = true
    gh.tree = [{ path: 'pocs/velo/deploy.config.json', type: 'blob' }]
    gh.contents = { 'pocs/velo/deploy.config.json': { stagingUrl: 'https://velo.staging' } }
    gh.prFiles[5] = [{ filename: 'pocs/velo/app/x.vue' }]
    gh.toTestPulls = [{ number: 5, title: 'PR 5', body: '## How to test\n1. Open /x', html_url: 'u5', merged_at: '2027-01-01T10:00:00Z' }]
    await (await runCardsSync())({ token: 't', teamId: 'team1', userId: 'u1', store: kv })
    const apps = await kv.getItem<any>(APPS)
    expect(apps.readAt.ok).toBe(true)
    expect(apps.rows.map((r: any) => r.app)).toEqual(['velo'])
    const totest = await kv.getItem<any>(TOTEST)
    expect(totest.readAt.ok).toBe(true)
    // written after the Apps copy: the staging address comes from it
    expect(totest.rows).toEqual([expect.objectContaining({ number: 5, app: 'velo', stagingUrl: 'https://velo.staging' })])
    expect(await kv.getItem(CHANGELOG)).toBeTruthy()
    expect(await kv.getItem(CLOCK)).toBeTruthy()
  })

  // covers: T6
  it('failing Apps and To-test reads leave the answer and the read-time record as without them', async () => {
    const strip = (r: any) => ({ ...r, at: 'x', lastOkAt: 'x' })
    const good = await (await runCardsSync())({ token: 't', teamId: 'team1', userId: 'u1', store: kv })
    const goodRecord = strip(await kv.getItem(FINISHED))
    expect((await kv.getItem<any>(APPS)).readAt.ok).toBe(true)
    resetGh()
    created = []
    const kv2 = createStorage({ driver: memory() })
    gh.failTree = true
    gh.failToTestPulls = true
    const failed = await (await runCardsSync())({ token: 't', teamId: 'team1', userId: 'u1', store: kv2 })
    expect(failed).toEqual(good)
    expect(strip(await kv2.getItem(FINISHED))).toEqual(goodRecord)
    expect((await kv2.getItem<any>(APPS)).readAt.ok).toBe(false)
    expect((await kv2.getItem<any>(TOTEST)).readAt.ok).toBe(false)
  })

  // covers: T6
  it('with waitUntil it hands over one promise covering all four writers and resolves before it', async () => {
    let release!: () => void
    gh.holdToTestPulls = new Promise<void>((r) => { release = r })
    const handed: Promise<unknown>[] = []
    const out = await (await runCardsSync())({ token: 't', teamId: 'team1', userId: 'u1', store: kv, waitUntil: p => handed.push(p) })
    expect(out.created).toBe(2)
    expect(handed).toHaveLength(1)
    await vi.waitFor(async () => expect(await kv.getItem(APPS)).toBeTruthy())
    expect(await kv.getItem(TOTEST)).toBeNull() // the To-test write is still held
    release()
    await Promise.all(handed)
    expect(await kv.getItem(TOTEST)).toBeTruthy()
  })
})
