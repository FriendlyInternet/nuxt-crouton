/**
 * #4613 T5 — `set_home_page`, tool side: Rule A (only a user who may edit that
 * team's pages), errors mapped to plain text, and never a publish or a create.
 * The page source is a fake with the real contract — `setHomePageForMcp` puts the
 * page first among the team's top-level pages, refusing another team's page
 * (`page_not_found`) or a nested one (`not_root`). The real helper (order-only
 * write through the collection reorder) runs in crouton-pages'
 * page-live-source.test.ts; the real handler file without access is covered in
 * mcpPagesHandlers.test.ts.
 */
import { describe, it, expect, vi } from 'vitest'
import { setHomePageTool, type PagesToolDeps } from '../server/mcp-pages/lib/tools'

const ctxA = { userId: 'user_1', tokenId: 'tok1' }
const teams = [
  { id: 'team_A', slug: 'team-a', name: 'Team A' },
  { id: 'team_Z', slug: 'team-z', name: 'Team Z' }
]
const roles: Record<string, string> = { team_A: 'admin', team_Z: 'member' }

function makeDeps() {
  const pages = [
    { id: 'home', teamId: 'team_A', depth: 0, order: 0, status: 'published' },
    { id: 'about', teamId: 'team_A', depth: 0, order: 0, status: 'published' },
    { id: 'draft', teamId: 'team_A', depth: 0, order: 2, status: 'draft' },
    { id: 'child', teamId: 'team_A', depth: 1, order: 0, status: 'published' },
    { id: 'zpage', teamId: 'team_Z', depth: 0, order: 0, status: 'published' }
  ]
  const deps: PagesToolDeps = {
    teams: {
      findTeam: vi.fn(async (x: string) => teams.find(t => t.id === x || t.slug === x) ?? null),
      canEditPages: vi.fn(async (teamId: string) => ['admin', 'owner'].includes(roles[teamId] ?? '')),
      listUserTeams: vi.fn(async () => [])
    },
    pages: {
      listTeamPagesForMcp: vi.fn(async () => []),
      getStoredPageContentForMcp: vi.fn(async () => null),
      createPageForMcp: vi.fn(async () => ({ data: null, error: null })),
      setHomePageForMcp: vi.fn(async (teamId: string, pageId: string) => {
        const page = pages.find(p => p.id === pageId && p.teamId === teamId)
        if (!page) return { data: null, error: 'page_not_found' as const }
        if (page.depth !== 0) return { data: null, error: 'not_root' as const }
        const others = pages.filter(p => p.teamId === teamId && p.depth === 0 && p !== page).sort((a, b) => a.order - b.order)
        // the real helper's rule: already home = alone at order 0
        const previousOrder = page.order
        const wasHome = previousOrder === 0 && others.every(p => p.order > 0)
        page.order = 0
        others.forEach((p, i) => {
          p.order = i + 1
        })
        return { data: { pageId, status: page.status, previousOrder, wasHome }, error: null }
      })
    },
    room: {
      readCollabRoomDoc: vi.fn(async () => ({ doc: null, error: null })),
      updateCollabRoomDoc: vi.fn(async () => ({ doc: null, error: 'unused' }))
    },
    registry: {},
    checkLayout: () => ({ ok: false, errors: ['unused'], warnings: [], notes: [] }),
    defaultLocale: 'en',
    pageTypes: ['pages:regular']
  }
  return { deps, pages }
}

/** What `fetchHomepage` picks: the published top-level page with the lowest order. */
function homepage(pages: ReturnType<typeof makeDeps>['pages'], teamId: string) {
  return pages.filter(p => p.teamId === teamId && p.status === 'published' && p.depth === 0).sort((a, b) => a.order - b.order)[0]?.id
}

const json = (res: any) => JSON.parse(res.content[0].text)

describe('set_home_page (#4613)', () => {
  // covers: T5
  it('a published top-level page becomes the team\'s home page; nothing is published or created', async () => {
    const { deps, pages } = makeDeps()
    const res = await setHomePageTool(ctxA, { team: 'team-a', pageId: 'about' }, deps)
    expect(res.isError).toBeUndefined()
    const out = json(res)
    expect(out).toMatchObject({ pageId: 'about', homePage: true })
    expect(out.note).not.toMatch(/draft/)
    expect(deps.pages.setHomePageForMcp).toHaveBeenCalledWith('team_A', 'about')
    expect(homepage(pages, 'team_A')).toBe('about')
    expect(pages.find(p => p.id === 'draft')!.status).toBe('draft')
    expect(deps.pages.createPageForMcp).not.toHaveBeenCalled()
    expect(deps.room.updateCollabRoomDoc).not.toHaveBeenCalled()
  })

  // covers: T5
  it('a draft is put first but stays a draft; the note says it becomes "/" once published', async () => {
    const { deps, pages } = makeDeps()
    const out = json(await setHomePageTool(ctxA, { team: 'team-a', pageId: 'draft' }, deps))
    expect(out.homePage).toBe(true)
    expect(out.note).toMatch(/becomes "\/" once the owner publishes it/)
    expect(pages.find(p => p.id === 'draft')).toMatchObject({ order: 0, status: 'draft' })
  })

  // covers: T5
  it('page_not_found / not_root map to their messages', async () => {
    const { deps } = makeDeps()
    const missing = await setHomePageTool(ctxA, { team: 'team-a', pageId: 'zpage' }, deps)
    expect(missing).toMatchObject({ isError: true, content: [{ text: 'page not found' }] })
    const nested = await setHomePageTool(ctxA, { team: 'team-a', pageId: 'child' }, deps)
    expect(nested.isError).toBe(true)
    expect(nested.content[0]!.text).toMatch(/only a top-level page can be the home page/)
  })

  // covers: T5
  it('no access, an unknown team or a plain member → refused before any page dep is called', async () => {
    const { deps } = makeDeps()
    expect((await setHomePageTool(undefined, { team: 'team-a', pageId: 'about' }, deps)).content[0]!.text).toMatch(/Pas accès/)
    for (const team of ['team-z', 'nope', '']) {
      const res = await setHomePageTool(ctxA, { team, pageId: 'zpage' }, deps)
      expect(res).toMatchObject({ isError: true, content: [{ text: 'pas accès aux pages de cette équipe' }] })
    }
    expect(deps.pages.setHomePageForMcp).not.toHaveBeenCalled()
  })
})

describe('set_home_page records one Activité entry (#4843)', () => {
  function withActivity(record: (input: unknown) => Promise<void> = async () => {}) {
    const made = makeDeps()
    const activity = { record: vi.fn(record) }
    made.deps.activity = activity
    return { ...made, activity }
  }

  // covers: T2
  it('one update for the page that became home — none for the renumbered pages', async () => {
    const { deps, activity, pages } = withActivity()
    await setHomePageTool(ctxA, { team: 'team-a', pageId: 'draft' }, deps)
    expect(pages.find(p => p.id === 'home')!.order).toBeGreaterThan(0)
    expect(activity.record).toHaveBeenCalledTimes(1)
    expect(activity.record).toHaveBeenCalledWith({
      teamId: 'team_A',
      operation: 'update',
      itemId: 'draft',
      userId: 'user_1',
      consentId: 'tok1',
      before: { order: 2 },
      after: { order: 0 }
    })
  })

  // covers: T2
  it('a page that already was home records nothing', async () => {
    const { deps, activity } = withActivity()
    await setHomePageTool(ctxA, { team: 'team-a', pageId: 'draft' }, deps)
    activity.record.mockClear()
    const again = await setHomePageTool(ctxA, { team: 'team-a', pageId: 'draft' }, deps)
    expect(again.isError).toBeUndefined()
    expect(activity.record).not.toHaveBeenCalled()
  })

  // covers: T2
  it('the tie (two pages at order 0) records one entry from order 0', async () => {
    const { deps, activity } = withActivity()
    await setHomePageTool(ctxA, { team: 'team-a', pageId: 'about' }, deps)
    expect(activity.record).toHaveBeenCalledTimes(1)
    expect(activity.record).toHaveBeenCalledWith(expect.objectContaining({ itemId: 'about', before: { order: 0 }, after: { order: 0 } }))
  })

  // covers: T2
  it('refusals record nothing: not_root, page_not_found, no access', async () => {
    const { deps, activity } = withActivity()
    await setHomePageTool(ctxA, { team: 'team-a', pageId: 'child' }, deps)
    await setHomePageTool(ctxA, { team: 'team-a', pageId: 'zpage' }, deps)
    await setHomePageTool(undefined, { team: 'team-a', pageId: 'about' }, deps)
    await setHomePageTool(ctxA, { team: 'team-z', pageId: 'zpage' }, deps)
    expect(activity.record).not.toHaveBeenCalled()
  })

  // covers: T2
  it('a throwing record still returns ok', async () => {
    const { deps, activity } = withActivity(async () => { throw new Error('db down') })
    const res = await setHomePageTool(ctxA, { team: 'team-a', pageId: 'draft' }, deps)
    expect(res.isError).toBeUndefined()
    expect(activity.record).toHaveBeenCalledTimes(1)
  })
})
