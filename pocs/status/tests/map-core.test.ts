import { describe, expect, it } from 'vitest'
import { mapKey, mapNodes, type MapIssue } from '../server/utils/map-core'
import { activeClaim, claimsByTicket } from '../server/utils/claim-core'

// #5704 — the Map tab's data: every open issue's epic, waits-on, progress, labels and chat colour,
// from the full open-issue list the card sync already reads (no extra GitHub read).

const URL = 'https://api.github.com/repos/FriendlyInternet/nuxt-crouton/issues'
const issue = (number: number, o: Partial<MapIssue> & { labelNames?: string[] } = {}): MapIssue => ({
  number,
  title: `T ${number}`,
  html_url: `https://github.com/o/r/issues/${number}`,
  body: o.body ?? '',
  labels: (o.labelNames ?? ['type:feat']).map(name => ({ name })),
  ...o
})
const byNumber = (open: MapIssue[], claims: Parameters<typeof mapNodes>[0]['claims'] = null) =>
  Object.fromEntries(mapNodes({ open, claims }).map(n => [n.number, n]))

describe('map-core', () => {
  it('mapKey is per team', () => {
    expect(mapKey('team1')).toBe('status-map:team1')
  })

  // covers: T1
  it('T1 parent from parent_issue_url; none → null; an epic under an epic keeps its parent', () => {
    const n = byNumber([
      issue(5676, { labelNames: ['epic'], parent_issue_url: `${URL}/5600` }),
      issue(5600, { labelNames: ['epic'] }),
      issue(5688, { parent_issue_url: `${URL}/5676` }),
      issue(5000)
    ])
    expect(n[5688]!.parent).toBe(5676)
    expect(n[5000]!.parent).toBeNull()
    expect(n[5676]).toMatchObject({ kind: 'epic', parent: 5600 })
    expect(n[5600]!.parent).toBeNull()
    expect(n[5688]!.closedParent).toBeUndefined()
  })

  // covers: T2
  it('T2 waits-on: open blockers only, several on one line, none inside a sentence', () => {
    const blockers = [issue(5687), issue(5675), issue(5628)]
    expect(byNumber([issue(1, { body: 'Blocked-by: #5687' }), ...blockers])[1]!.blockedBy).toEqual([5687])
    expect(byNumber([issue(1, { body: 'Blocked-by: #5687' })])[1]!.blockedBy).toEqual([])
    expect(byNumber([issue(1, { body: 'Blocked-by: #5675, #5628' }), ...blockers])[1]!.blockedBy).toEqual([5675, 5628])
    expect(byNumber([issue(1, { body: 'This was once (see Blocked-by #4772) in a sentence.' }), issue(4772)])[1]!.blockedBy).toEqual([])
  })

  // covers: T3
  it('T3 epic progress from sub_issues_summary; no sub-issues → total 0; a ticket has none', () => {
    const n = byNumber([
      issue(1, { labelNames: ['epic'], sub_issues_summary: { total: 26, completed: 25 } }),
      issue(2, { labelNames: ['epic'], sub_issues_summary: { total: 0, completed: 0 } }),
      issue(3, { labelNames: ['epic'], sub_issues_summary: null }),
      issue(4, { sub_issues_summary: { total: 2, completed: 1 } })
    ])
    expect(n[1]!.progress).toEqual({ done: 25, total: 26 })
    expect(n[2]!.progress).toEqual({ done: 0, total: 0 })
    expect(n[3]!.progress).toEqual({ done: 0, total: 0 })
    expect(n[4]).toMatchObject({ kind: 'ticket', progress: null })
  })

  // covers: T4
  it('T4 work is false with no type:* and no epic label; true for type:fix and for epic alone', () => {
    const n = byNumber([
      issue(1, { labelNames: ['meta:agents', 'workflow'] }),
      issue(2, { labelNames: ['type:fix'] }),
      issue(3, { labelNames: ['epic'] })
    ])
    expect([n[1]!.work, n[2]!.work, n[3]!.work]).toEqual([false, true, true])
  })

  it('labels reduce to parked / toTest / blocked / chore and the first area label', () => {
    const n = byNumber([
      issue(1, { labelNames: ['type:feat', 'parked', 'status:to-test', 'status:blocked', 'deps', 'poc:status', 'pkg:core'] }),
      issue(2, { labelNames: ['type:feat'] })
    ])
    expect(n[1]!.labels).toEqual({ parked: true, toTest: true, blocked: true, chore: true, area: 'status' })
    expect(n[2]!.labels).toEqual({ parked: false, toTest: false, blocked: false, chore: false, area: null })
  })

  // covers: T5
  it('T5 chat colour inherited from the epic claim; only a CHAT_COLORS name is a colour; chatId kept', () => {
    const NOW = Date.parse('2026-12-24T12:00:00Z')
    const claimOn = (chat: string, name: string | null) => activeClaim({
      state: 'open',
      now: NOW,
      comments: [{ body: `<!-- claim: chat=${chat}${name === null ? '' : ` name="${name}"`} since=2026-12-24T10:00Z -->`, created_at: '2026-12-24T10:00:00Z' }]
    })!
    const claims = claimsByTicket({
      live: [
        { issue: 100, claim: claimOn('aa11', ' Yellow ') },
        { issue: 200, claim: claimOn('bb22', 'products') },
        { issue: 300, claim: claimOn('cc33', null) }
      ],
      children: { 100: [101], 200: [201], 300: [301] }
    })
    const open = [100, 101, 200, 201, 300, 301, 400].map(k => issue(k))
    const n = byNumber(open, claims)
    expect(n[101]).toMatchObject({ chat: 'yellow', chatId: 'aa11' })
    expect(n[100]).toMatchObject({ chat: 'yellow', chatId: 'aa11' })
    expect(n[201]).toMatchObject({ chat: null, chatId: 'bb22' })
    expect(n[301]).toMatchObject({ chat: null, chatId: 'cc33' })
    expect(n[400]).toMatchObject({ chat: null, chatId: null })
    // A claim silent for > 24 h is not live → no claim at all.
    expect(activeClaim({ state: 'open', now: NOW + 48 * 3_600_000, comments: [{ body: '<!-- claim: chat=aa11 name="yellow" -->', created_at: '2026-12-24T10:00:00Z' }] })).toBeNull()
    // Claims not read (null) → no chat on any node.
    expect(byNumber(open, null)[101]).toMatchObject({ chat: null, chatId: null })
  })

  // covers: T8
  it('T8 a parent not in the open list → parent null, closedParent set', () => {
    const n = byNumber([issue(4637, { parent_issue_url: `${URL}/4125` })])
    expect(n[4637]).toMatchObject({ parent: null, closedParent: 4125 })
  })

  // covers: T9
  it('T9 pull requests in the list give no node (and do not count as open blockers/parents)', () => {
    const nodes = mapNodes({
      open: [issue(1, { body: 'Blocked-by: #2', parent_issue_url: `${URL}/2` }), issue(2, { pull_request: { url: 'x' } })],
      claims: null
    })
    expect(nodes.map(x => x.number)).toEqual([1])
    expect(nodes[0]).toMatchObject({ parent: null, closedParent: 2, blockedBy: [] })
  })
})

describe('initiative (#5854)', () => {
  const LE = { name: 'initiative:layout-engine', description: 'Goal: create a layout engine' }
  const MAINT = { name: 'initiative:maintenance', description: 'Goal: keep what exists current and working' }
  const lab = (...extra: Array<{ name: string, description?: string | null }>) => [{ name: 'type:feat' }, ...extra]
  const epicLab = (...extra: Array<{ name: string, description?: string | null }>) => [{ name: 'epic' }, ...extra]
  const under = (n: number) => `${URL}/${n}`
  const LAYOUT = { slug: 'layout-engine', title: 'Create a layout engine' }

  // covers: #5854 T1
  it('#5854 T1 an epic with one initiative label → slug + title from the description (Goal: dropped, capitalised)', () => {
    expect(byNumber([issue(1, { labels: epicLab(LE) })])[1]!.initiative).toEqual(LAYOUT)
  })

  // covers: #5854 T2
  it('#5854 T2 a label with no description → title is the slug', () => {
    const n = byNumber([
      issue(1, { labels: epicLab({ name: 'initiative:layout-engine' }) }),
      issue(2, { labels: epicLab({ name: 'initiative:layout-engine', description: null }) }),
      issue(3, { labels: epicLab({ name: 'initiative:layout-engine', description: '' }) })
    ])
    for (const k of [1, 2, 3]) expect(n[k]!.initiative).toEqual({ slug: 'layout-engine', title: 'layout-engine' })
  })

  // covers: #5854 T3
  it('#5854 T3 a ticket with no own label under that epic → the epic\'s initiative', () => {
    const n = byNumber([issue(1, { labels: epicLab(LE) }), issue(2, { labels: lab(), parent_issue_url: under(1) })])
    expect(n[2]!.initiative).toEqual(LAYOUT)
  })

  // covers: #5854 T4
  it('#5854 T4 a ticket with its own label under an epic with another → its own', () => {
    const n = byNumber([issue(1, { labels: epicLab(LE) }), issue(2, { labels: lab(MAINT), parent_issue_url: under(1) })])
    expect(n[2]!.initiative).toEqual({ slug: 'maintenance', title: 'Keep what exists current and working' })
  })

  // covers: #5854 T5
  it('#5854 T5 a ticket under a ticket under the epic → the epic\'s initiative', () => {
    const n = byNumber([
      issue(1, { labels: epicLab(LE) }),
      issue(2, { labels: lab(), parent_issue_url: under(1) }),
      issue(3, { labels: lab(), parent_issue_url: under(2) })
    ])
    expect(n[3]!.initiative).toEqual(LAYOUT)
    expect(n[2]!.initiative).toEqual(LAYOUT)
  })

  // covers: #5854 T6
  it('#5854 T6 an epic with two initiative labels → null, and its ticket → null', () => {
    const n = byNumber([issue(1, { labels: epicLab(LE, MAINT) }), issue(2, { labels: lab(), parent_issue_url: under(1) })])
    expect(n[1]!.initiative).toBeNull()
    expect(n[2]!.initiative).toBeNull()
  })

  // covers: #5854 T7
  it('#5854 T7 an unlabelled epic with "Initiative: none — reason" → null', () => {
    const n = byNumber([issue(1, { labels: epicLab({ name: 'initiative' }), body: 'Initiative: none — a chore epic' })])
    expect(n[1]!.initiative).toBeNull()
  })

  // covers: #5854 T8
  it('#5854 T8 an unlabelled epic under a labelled epic → null (epics never inherit), and its ticket → null', () => {
    const n = byNumber([
      issue(1, { labels: epicLab(LE) }),
      issue(2, { labels: epicLab(), parent_issue_url: under(1) }),
      issue(3, { labels: lab(), parent_issue_url: under(2) })
    ])
    expect(n[2]!.initiative).toBeNull()
    expect(n[3]!.initiative).toBeNull()
  })

  // covers: #5854 T9
  it('#5854 T9 a ticket with two initiative labels under a labelled epic → null', () => {
    const n = byNumber([issue(1, { labels: epicLab(LE) }), issue(2, { labels: lab(LE, MAINT), parent_issue_url: under(1) })])
    expect(n[2]!.initiative).toBeNull()
  })

  // covers: #5854 T10
  it('#5854 T10 a ticket whose parent is closed → null', () => {
    const n = byNumber([issue(2, { labels: lab(), parent_issue_url: under(999) })])
    expect(n[2]).toMatchObject({ closedParent: 999, initiative: null })
  })

  // covers: #5854 T11
  it('#5854 T11 a parent loop (two tickets under each other) ends and returns null', () => {
    const n = byNumber([issue(1, { labels: lab(), parent_issue_url: under(2) }), issue(2, { labels: lab(), parent_issue_url: under(1) })])
    expect(n[1]!.initiative).toBeNull()
    expect(n[2]!.initiative).toBeNull()
  })

  // covers: #5854 T14
  it('#5854 T14 a ticket with no label under a labelled ticket under a labelled epic → the epic\'s; the middle keeps its own', () => {
    const n = byNumber([
      issue(1, { labels: epicLab(LE) }),
      issue(2, { labels: lab(MAINT), parent_issue_url: under(1) }),
      issue(3, { labels: lab(), parent_issue_url: under(2) })
    ])
    expect(n[3]!.initiative).toEqual(LAYOUT)
    expect(n[2]!.initiative).toMatchObject({ slug: 'maintenance' })
  })

  // covers: #5854 T15
  it('#5854 T15 "Goal: keep what exists current and working" → "Keep what exists current and working"', () => {
    expect(byNumber([issue(1, { labels: epicLab(MAINT) })])[1]!.initiative).toEqual({ slug: 'maintenance', title: 'Keep what exists current and working' })
  })
})
