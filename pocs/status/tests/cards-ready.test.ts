import { describe, expect, it } from 'vitest'
import {
  READY_EPIC_ASK, READY_TICKET_ASK, SIGNOFF_PREVIEW_MARKER, collectAsks, planSync, readyKind,
  type Ask, type ExistingCard, type GhCheckRun, type GhComment, type GhCommit, type GhUser, type PrChecks, type SyncItem
} from '../server/utils/cards-sync-core'

// #5007 — the two ready cards: a finished ticket (`work-<n>` → main, build review go, gates green)
// and a finished epic (`epic/<n>-…` → main, gates green) that only wait for the owner's ok.

let seq = 5000
const T = (h: number) => new Date(Date.UTC(2026, 11, 1, 0, 0, 0) + h * 3_600_000).toISOString()
const BOT: GhUser = { login: 'nuxt-harness[bot]', type: 'Bot' }
const OWNER: GhUser = { login: 'pmcp', type: 'User' }
const MALLORY: GhUser = { login: 'mallory', type: 'User' }
const REPO = 'FriendlyInternet/nuxt-crouton'

const comment = (user: GhUser, body: string, at: string): GhComment => {
  const id = seq++
  return { id, user, body, created_at: at, html_url: `https://github.com/o/r/pull/1#issuecomment-${id}` }
}
const commit = (sha: string, at: string): GhCommit => ({ sha, parents: [{}], commit: { message: `feat: ${sha}`, committer: { name: 'someone', date: at } } })
const run = (name: string, conclusion: string | null = 'success', o: Partial<GhCheckRun> = {}): GhCheckRun => ({
  name, status: conclusion ? 'completed' : 'in_progress', conclusion, started_at: T(3), completed_at: conclusion ? T(3.5) : null, ...o
})
const green = (): PrChecks => ({ runs: [run('CI Gate'), run('E2E Gate'), run('lint')], workflowRuns: [], statuses: [] })
const go = (sha: string, at: string) => comment(BOT, `<!-- build-review-sha:${sha} -->\n<!-- build-review-verdict:go -->\n\n✅ go`, at)
const noGo = (sha: string, at: string) => comment(BOT, `<!-- build-review-sha:${sha} -->\n<!-- build-review-verdict:no-go -->\n\n🔴 no`, at)
const needsOwner = (sha: string, at: string) => comment(BOT, `<!-- build-review-sha:${sha} -->\n<!-- build-review-verdict:needs-owner -->\n\n🔀 call`, at)

/** A green, reviewed `work-<n>` ticket PR that should get a card. */
const ticket = (o: Partial<SyncItem> = {}): SyncItem => ({
  number: 41, isPr: true, title: 'PR 41', html_url: 'https://github.com/o/r/pull/41', labels: [], user: BOT,
  body: 'Closes #40', state: 'open', draft: false, events: [],
  commits: [commit('aaa', T(1))], headSha: 'aaa', comments: [go('aaa', T(2))],
  files: [{ filename: 'packages/x/a.ts', additions: 1, deletions: 0 }],
  headRef: 'work-40', baseRef: 'main', headRepo: REPO, mergeableState: 'blocked', checks: green(),
  ...o
})
const childList = (n: number, bold = true) => [`${bold ? '**' : ''}Children (${n}):${bold ? '**' : ''}`, ...Array.from({ length: n }, (_, k) => `- #${900 + k} Ticket ${k}`)].join('\n')
const epic = (o: Partial<SyncItem> = {}): SyncItem => ({
  number: 77, isPr: true, title: 'Epic #90: thing', html_url: 'https://github.com/o/r/pull/77', labels: [], user: BOT,
  body: `Assembles epic #90.\n\n## 👤 For humans\nthing\n\n${childList(3)}\n\n## 🧪 How to test\nx`, state: 'open', draft: false, events: [],
  commits: [commit('eee', T(1))], headSha: 'eee', comments: [], files: [{ filename: 'pocs/a.ts' }],
  headRef: 'epic/90-thing', baseRef: 'main', headRepo: REPO, epicIssue: 90, mergeableState: 'clean', checks: green(),
  ...o
})
const asksFor = (i: SyncItem) => collectAsks({ items: [i], now: Date.parse(T(4)) }).asks

describe('ready card — finished ticket (T1)', () => {
  // covers: T1
  it('go + green → one card keyed ready:<sha> with the exact ask', () => {
    const asks = asksFor(ticket())
    expect(asks).toHaveLength(1)
    expect(asks[0]).toMatchObject({ kind: 'review', sourceType: 'pr', sourceNumber: 41, sourceCommentId: 'ready:aaa', ask: READY_TICKET_ASK })
    expect(asks[0]!.payload.ready).toBe('ticket')
    expect(asks[0]!.payload.packages).toBeDefined()
    expect(asks[0]!.payload.changes).toBeDefined()
    expect(readyKind(ticket())).toBe('ticket')
  })

  const none: Array<[string, Partial<SyncItem>]> = [
    ['no review yet', { comments: [] }],
    ['no-go', { comments: [noGo('aaa', T(2))] }],
    ['an old go with a newer commit', { commits: [commit('aaa', T(1)), commit('bbb', T(2.5))], headSha: 'bbb' }],
    ['a red check', { checks: { ...green(), runs: [...green().runs, run('typecheck', 'failure')] } }],
    ['a failing status', { checks: { ...green(), statuses: [{ context: 'x', state: 'failure' }] } }],
    ['CI Gate still running', { checks: { ...green(), runs: [run('CI Gate', null), run('E2E Gate')] } }],
    ['draft', { draft: true }],
    ['conflict (mergeable_state dirty)', { mergeableState: 'dirty' }],
    ['only pocs/ files', { files: [{ filename: 'pocs/a.ts' }, { filename: 'pocs/b.ts' }] }],
    ['his ok after the commit', { comments: [go('aaa', T(2)), comment(OWNER, 'ok', T(2.5))] }],
    ['not ok', { comments: [go('aaa', T(2)), comment(OWNER, 'not ok: fix x', T(2.5))] }],
    ['a plain question he typed', { comments: [go('aaa', T(2)), comment(OWNER, 'why does this touch x?', T(2.5))] }],
    ['a PR by another user', { user: MALLORY }],
    ['a PR from a fork', { headRepo: 'mallory/nuxt-crouton' }],
    ['a ticket PR by the owner', { user: OWNER }],
    ['not into main', { baseRef: 'epic/90-thing' }],
    ['checks not read', { checks: undefined }]
  ]
  for (const [name, o] of none) {
    // covers: T1
    it(`no card: ${name}`, () => {
      expect(asksFor(ticket(o)).filter(a => a.sourceCommentId.startsWith('ready:'))).toEqual([])
    })
  }

  // covers: T1
  it('a 🤖 chat comment from his account does not count as his', () => {
    const asks = asksFor(ticket({ comments: [go('aaa', T(2)), comment(OWNER, '> 🤖 **Claude Code** · chat\n\nnote', T(2.5))] }))
    expect(asks.map(a => a.sourceCommentId)).toEqual(['ready:aaa'])
  })

  // covers: T1
  it('a question, then a new commit with a go → card again', () => {
    const asks = asksFor(ticket({
      commits: [commit('aaa', T(1)), commit('bbb', T(3))], headSha: 'bbb',
      comments: [go('aaa', T(2)), comment(OWNER, 'why?', T(2.5)), go('bbb', T(3.2))]
    }))
    expect(asks.map(a => a.sourceCommentId)).toEqual(['ready:bbb'])
  })

  // guards: #5002 status inbox (already true on main)
  it('an early ok, then a no-go → no card; then a go on a new worker commit → card', () => {
    const early = [comment(OWNER, 'ok', T(1.5)), noGo('aaa', T(2))]
    expect(asksFor(ticket({ comments: early })).filter(a => a.sourceCommentId.startsWith('ready:'))).toEqual([])
    const asks = asksFor(ticket({
      commits: [commit('aaa', T(1)), commit('bbb', T(3))], headSha: 'bbb',
      comments: [...early, go('bbb', T(3.2))]
    }))
    expect(asks.map(a => a.sourceCommentId)).toEqual(['ready:bbb'])
  })

  // covers: T1
  it('a move packages/x.ts → pocs/x.ts counts the old name → card', () => {
    expect(asksFor(ticket({ files: [{ filename: 'pocs/x.ts', previous_filename: 'packages/x.ts' }] }))).toHaveLength(1)
  })

  // covers: T1
  it('Merge decision still running → card', () => {
    const checks = { ...green(), runs: [...green().runs, run('Merge decision', null)] }
    expect(asksFor(ticket({ checks }))).toHaveLength(1)
  })

  // covers: T1
  it('a red run superseded by a newer workflow run does not block', () => {
    const checks: PrChecks = {
      runs: [run('CI Gate'), run('E2E Gate'), run('lint', 'failure', { check_suite: { id: 1 } }), run('lint', 'success', { check_suite: { id: 2 } })],
      workflowRuns: [
        { id: 10, workflow_id: 5, event: 'pull_request', run_started_at: T(2), check_suite_id: 1 },
        { id: 11, workflow_id: 5, event: 'pull_request', run_started_at: T(3), check_suite_id: 2 }
      ],
      statuses: [{ context: 'x', state: 'pending' }]
    }
    expect(asksFor(ticket({ checks }))).toHaveLength(1)
  })
})

describe('ready card — finished epic (T2)', () => {
  // covers: T2
  it('green gates → card with its tickets (the bold **Children (3):** list is read)', () => {
    const asks = asksFor(epic())
    expect(asks).toHaveLength(1)
    expect(asks[0]).toMatchObject({ kind: 'review', sourceCommentId: 'ready:eee', ask: READY_EPIC_ASK, askedAt: T(1) })
    expect(asks[0]!.payload.ready).toBe('epic')
    expect(asks[0]!.payload.children).toEqual({ total: 3, items: [{ number: 900, title: 'Ticket 0' }, { number: 901, title: 'Ticket 1' }, { number: 902, title: 'Ticket 2' }] })
  })

  // covers: T2
  it('red E2E Gate → no card', () => {
    expect(asksFor(epic({ checks: { ...green(), runs: [run('CI Gate'), run('E2E Gate', 'failure')] } }))).toEqual([])
  })

  // covers: T2
  it('other checks red do not stop an epic card (only the two gates count today)', () => {
    expect(asksFor(epic({ checks: { ...green(), runs: [...green().runs, run('lint', 'failure')] } }))).toHaveLength(1)
  })

  // covers: T2
  it('unreadable list → card without children', () => {
    const asks = asksFor(epic({ body: 'Assembles epic #90.\n\nno list here' }))
    expect(asks).toHaveLength(1)
    expect(asks[0]!.payload.children).toBeUndefined()
  })

  // covers: T2
  it('8 tickets → 5 items, total 8; the plain (not bold) heading is read too', () => {
    const asks = asksFor(epic({ body: `x\n\n${childList(8, false)}\n` }))
    expect(asks[0]!.payload.children).toMatchObject({ total: 8 })
    expect((asks[0]!.payload.children as any).items).toHaveLength(5)
  })

  // covers: T2
  it('an epic PR opened by the owner → card; by someone else → none', () => {
    expect(asksFor(epic({ user: OWNER }))).toHaveLength(1)
    expect(asksFor(epic({ user: MALLORY }))).toEqual([])
  })
})

const existingFrom = (a: Ask, o: Partial<ExistingCard> = {}): ExistingCard => ({ id: 'c1', ...a, payload: a.payload, state: 'waiting', askedAt: a.askedAt, ...o })

describe('ready card — sync behaviour (T3)', () => {
  // covers: T3
  it('card, then red (ask gone → stale), then green → the same card waits again, no second create', () => {
    const first = planSync({ asks: asksFor(ticket()), existing: [], listsComplete: true })
    expect(first.create).toHaveLength(1)
    const card = existingFrom(asksFor(ticket())[0]!)

    const redAsks = asksFor(ticket({ checks: { ...green(), runs: [run('CI Gate', 'failure'), run('E2E Gate')] } }))
    expect(redAsks).toEqual([])
    const red = planSync({ asks: redAsks, existing: [card], gone: { 'pr:41:ready:aaa': { comments: [] } }, listsComplete: true })
    expect(red.update).toEqual([{ id: 'c1', patch: { state: 'stale' } }])

    const back = planSync({ asks: asksFor(ticket()), existing: [{ ...card, state: 'stale' }], listsComplete: true })
    expect(back.create).toEqual([])
    expect(back.update).toHaveLength(1)
    expect(back.update[0]!.patch).toMatchObject({ state: 'waiting', ask: READY_TICKET_ASK })
    expect(back.counts).toMatchObject({ created: 0, updated: 1 })
  })

  // covers: T3
  it('a stale card of another kind stays stale', () => {
    const a = asksFor(ticket())[0]!
    const other = { ...a, sourceCommentId: 'aaa' }
    const out = planSync({ asks: [other], existing: [existingFrom(other, { state: 'stale' })], listsComplete: true })
    expect(out.update).toEqual([])
  })

  // covers: T3
  it('a card answered in the inbox → a second sync changes nothing', () => {
    const a = asksFor(ticket())[0]!
    const out = planSync({ asks: [a], existing: [existingFrom(a, { state: 'answered', answeredVia: 'inbox' })], listsComplete: true })
    expect(out).toMatchObject({ create: [], update: [] })
  })

  // covers: T3
  it('the same input twice → no changes', () => {
    const a = asksFor(ticket())[0]!
    const out = planSync({ asks: asksFor(ticket()), existing: [existingFrom(a)], listsComplete: true })
    expect(out).toMatchObject({ create: [], update: [], counts: { created: 0, updated: 0, stale: 0, answered: 0 } })
  })

  // covers: T3
  it('an ok from before the new commit → the new card asks after that ok (the new tap is still posted)', () => {
    const oldOk = comment(OWNER, 'ok', T(2.5))
    const asks = asksFor(ticket({
      commits: [commit('aaa', T(1)), commit('bbb', T(3))], headSha: 'bbb',
      comments: [go('aaa', T(2)), oldOk, go('bbb', T(3.4))]
    }))
    expect(asks).toHaveLength(1)
    expect(asks[0]!.askedAt).toBe(T(3.4))
    expect(new Date(asks[0]!.askedAt) > new Date(oldOk.created_at)).toBe(true)
  })

  // covers: T3
  it('a needs-owner build-review question after a preview ok → its card shows; an owner verdict after it → no card', () => {
    const signoff = (comments: GhComment[]) => ticket({ body: `Closes #40\n${SIGNOFF_PREVIEW_MARKER}`, checks: undefined, comments })
    const previewOk = comment(OWNER, 'ok', T(1.5))
    const q = needsOwner('aaa', T(2))
    const asks = asksFor(signoff([previewOk, q]))
    expect(asks).toHaveLength(1)
    expect(asks[0]).toMatchObject({ sourceCommentId: 'aaa', payload: { review: 'needs-owner' }, askedAt: T(2) })

    expect(asksFor(signoff([previewOk, q, comment(OWNER, 'ok', T(2.5))]))).toEqual([])
  })
})

// #6029 — a sign-off PR released by an ok (no longer a draft) with a new commit is any other PR again.
describe('released sign-off PR (#6029)', () => {
  const released = (o: Partial<SyncItem> = {}) => ticket({
    body: `Closes #40\n${SIGNOFF_PREVIEW_MARKER}`, draft: false, closesIssue: 40,
    commits: [commit('aaa', T(1)), commit('bbb', T(2))], headSha: 'bbb',
    comments: [comment(OWNER, 'ok', T(1.5)), go('bbb', T(2.5))],
    ...o
  })

  // covers: T7
  it('marker in the body, a new commit after the ok, build review go, checks green, into main → the ready card, no preview card', () => {
    const asks = asksFor(released())
    expect(asks).toHaveLength(1)
    expect(asks[0]).toMatchObject({ sourceCommentId: 'ready:bbb', ask: READY_TICKET_ASK, payload: { ready: 'ticket' } })
    expect(asks.some(a => a.ask === 'Look at the preview, then reply ok or not ok.')).toBe(false)
  })

  // covers: T11
  it('the same PR with no review yet, quiet 4 h, ticket labelled work-this → the ticket\'s quiet card', () => {
    const pr = released({ comments: [comment(OWNER, 'ok', T(1.5))], updatedAt: T(2) })
    const ticketIssue: SyncItem = {
      number: 40, isPr: false, title: 'Issue 40', html_url: 'https://github.com/o/r/issues/40',
      labels: ['work-this'], user: OWNER, body: '', state: 'open', comments: [], events: [], updatedAt: T(2)
    }
    const asks = collectAsks({ items: [pr, ticketIssue], now: Date.parse(T(6)) }).asks
    expect(asks.map(a => [a.payload.stuck, a.sourceType, a.sourceNumber])).toEqual([['quiet', 'issue', 40]])
  })
})
