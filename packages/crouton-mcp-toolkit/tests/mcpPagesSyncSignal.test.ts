/**
 * #4746 T4 — after a page-tool write that changes the page list (`create_page`,
 * `set_home_page`), the tool tells the team's open Pages lists to refresh: exactly
 * one `signalCollectionChange(<canonical team id>, 'pagesPages')` per successful
 * write, none on a refused input, and a failing signal never fails the write.
 * The real deps wiring (`pagesToolDeps().sync` → crouton-collab's
 * `signalCollectionChange`) is checked at the bottom. The signal itself (worker /
 * local / collab off, and that it lands in the browser's room) is tested in
 * crouton-collab: collabSyncSignal.test.ts, collabSyncRoomMatch.test.ts.
 */
import { describe, it, expect, vi } from 'vitest'
import { createPageTool, setHomePageTool, PAGES_COLLECTION, type PagesToolDeps } from '../server/mcp-pages/lib/tools'

// Set inside the mock factory below (a hoisted factory can't see test-scope vi.fn)
const collab = vi.hoisted(() => ({ signalCollectionChange: null as unknown as (...args: unknown[]) => unknown }))
vi.mock('@fyit/crouton-collab/server/utils/collabServerDoc', async () => {
  const { vi: v } = await import('vitest')
  collab.signalCollectionChange = v.fn(async () => ({ signalled: true, error: null }))
  return {
    readCollabRoomDoc: v.fn(),
    updateCollabRoomDoc: v.fn(),
    signalCollectionChange: (...args: unknown[]) => collab.signalCollectionChange(...args)
  }
})
vi.mock('@fyit/crouton-pages/server/utils/page-live-source', () => ({
  createPageForMcp: vi.fn(), getStoredPageContentForMcp: vi.fn(), listTeamPagesForMcp: vi.fn(), setHomePageForMcp: vi.fn(), updatePageSettingsForMcp: vi.fn(), movePageForMcp: vi.fn(), savePageContentForMcp: vi.fn()
}))
vi.mock('@fyit/crouton-layout/app/utils/layout-placement-check', () => ({ checkLayoutForPlacement: vi.fn(), newlyStacked: vi.fn(() => []) }))
vi.mock('#crouton-mcp-toolkit/page-catalog', () => ({ coreBlocks: [], pageTypeMessages: {} }))
vi.mock('../server/mcp-pages/lib/team-lookup', () => ({ pagesTeamDeps: () => ({}) }))

const ctxA = { userId: 'user_1', tokenId: 'tok1' }
const teams = [
  { id: 'team_A', slug: 'team-a', name: 'Team A' },
  { id: 'team_Z', slug: 'team-z', name: 'Team Z' }
]
const roles: Record<string, string> = { team_A: 'admin', team_Z: 'member' }

function makeDeps(signal: (teamId: string, collection: string) => Promise<unknown> = async () => ({ signalled: true })) {
  const pages: any[] = [
    { id: 'home', teamId: 'team_A', slug: 'home', depth: 0, status: 'published' },
    { id: 'about', teamId: 'team_A', slug: 'about', depth: 0, status: 'published' },
    { id: 'child', teamId: 'team_A', slug: 'child', depth: 1, status: 'published' }
  ]
  let n = 0
  const sync = { signalCollectionChange: vi.fn(signal) }
  const deps: PagesToolDeps = {
    teams: {
      findTeam: vi.fn(async (x: string) => teams.find(t => t.id === x || t.slug === x) ?? null),
      canEditPages: vi.fn(async (teamId: string) => ['admin', 'owner'].includes(roles[teamId] ?? '')),
      listUserTeams: vi.fn(async () => [])
    },
    pages: {
      listTeamPagesForMcp: vi.fn(async () => []),
      getStoredPageContentForMcp: vi.fn(async () => null),
      createPageForMcp: vi.fn(async (teamId: string, _userId: string, input: any) => {
        if (pages.some(p => p.teamId === teamId && p.slug === input.slug)) return { data: null, error: 'slug_taken' as const }
        const id = `new${++n}`
        pages.push({ id, teamId, slug: input.slug, depth: 0, status: 'draft' })
        return { data: { pageId: id }, error: null }
      }),
      setHomePageForMcp: vi.fn(async (teamId: string, pageId: string) => {
        const page = pages.find(p => p.id === pageId && p.teamId === teamId)
        if (!page) return { data: null, error: 'page_not_found' as const }
        if (page.depth !== 0) return { data: null, error: 'not_root' as const }
        return { data: { pageId, status: page.status }, error: null }
      })
    },
    room: {
      readCollabRoomDoc: vi.fn(async () => ({ doc: null, error: null })),
      updateCollabRoomDoc: vi.fn(async () => ({ doc: null, error: 'unused' }))
    },
    sync,
    registry: {},
    checkLayout: () => ({ ok: false, errors: ['unused'], warnings: [], notes: [] }),
    defaultLocale: 'en',
    pageTypes: ['pages:regular']
  }
  return { deps, sync }
}

describe('page tools signal the Pages list (#4746)', () => {
  it('the collection key is the one the Pages lists refresh on', () => {
    expect(PAGES_COLLECTION).toBe('pagesPages')
  })

  // covers: T4
  it('a successful create_page signals once, with the canonical team id', async () => {
    const { deps, sync } = makeDeps()
    const res = await createPageTool(ctxA, { team: 'team-a', locale: 'en', title: 'New', slug: 'new' }, deps)
    expect(res.isError).toBeUndefined()
    expect(sync.signalCollectionChange).toHaveBeenCalledTimes(1)
    expect(sync.signalCollectionChange).toHaveBeenCalledWith('team_A', 'pagesPages')
  })

  // covers: T4
  it('a successful set_home_page signals once, with the canonical team id', async () => {
    const { deps, sync } = makeDeps()
    const res = await setHomePageTool(ctxA, { team: 'team-a', pageId: 'about' }, deps)
    expect(res.isError).toBeUndefined()
    expect(sync.signalCollectionChange).toHaveBeenCalledTimes(1)
    expect(sync.signalCollectionChange).toHaveBeenCalledWith('team_A', 'pagesPages')
  })

  // covers: T4
  it('a refused create_page does not signal (status given, wrong locale, slug taken, no access)', async () => {
    const { deps, sync } = makeDeps()
    const refused = [
      await createPageTool(ctxA, { team: 'team-a', locale: 'en', title: 'X', slug: 'x', status: 'published' } as any, deps),
      await createPageTool(ctxA, { team: 'team-a', locale: 'fr', title: 'X', slug: 'x' }, deps),
      await createPageTool(ctxA, { team: 'team-a', locale: 'en', title: 'X', slug: 'home' }, deps),
      await createPageTool(ctxA, { team: 'team-z', locale: 'en', title: 'X', slug: 'x' }, deps),
      await createPageTool(undefined, { team: 'team-a', locale: 'en', title: 'X', slug: 'x' }, deps)
    ]
    for (const res of refused) expect(res.isError).toBe(true)
    expect(sync.signalCollectionChange).not.toHaveBeenCalled()
  })

  // covers: T4
  it('a refused set_home_page does not signal (page not found, not top-level, no access)', async () => {
    const { deps, sync } = makeDeps()
    const refused = [
      await setHomePageTool(ctxA, { team: 'team-a', pageId: 'nope' }, deps),
      await setHomePageTool(ctxA, { team: 'team-a', pageId: 'child' }, deps),
      await setHomePageTool(ctxA, { team: 'team-z', pageId: 'about' }, deps),
      await setHomePageTool(undefined, { team: 'team-a', pageId: 'about' }, deps)
    ]
    for (const res of refused) expect(res.isError).toBe(true)
    expect(sync.signalCollectionChange).not.toHaveBeenCalled()
  })

  // covers: T4
  it('a signal that rejects still returns ok — the write already happened', async () => {
    const { deps, sync } = makeDeps(async () => { throw new Error('worker down') })
    const created = await createPageTool(ctxA, { team: 'team-a', locale: 'en', title: 'New', slug: 'new' }, deps)
    const home = await setHomePageTool(ctxA, { team: 'team-a', pageId: 'about' }, deps)
    expect(created.isError).toBeUndefined()
    expect(home.isError).toBeUndefined()
    expect(sync.signalCollectionChange).toHaveBeenCalledTimes(2)
  })

  it('a site without the sync dep still writes (no signal, no error)', async () => {
    const { deps } = makeDeps()
    delete deps.sync
    const res = await setHomePageTool(ctxA, { team: 'team-a', pageId: 'about' }, deps)
    expect(res.isError).toBeUndefined()
  })

  it('the real deps wire sync to crouton-collab\'s signalCollectionChange', async () => {
    vi.stubGlobal('useAppConfig', () => ({}))
    vi.stubGlobal('useRuntimeConfig', () => ({}))
    try {
      const { pagesToolDeps } = await import('../server/mcp-pages/lib/deps')
      const real = pagesToolDeps()
      await real.sync!.signalCollectionChange('team_A', 'pagesPages')
      expect(collab.signalCollectionChange).toHaveBeenCalledWith('team_A', 'pagesPages')
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
