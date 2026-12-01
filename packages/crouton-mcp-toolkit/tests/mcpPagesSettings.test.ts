/**
 * #4194 T1 — `update_page_settings` and `move_page`, tool side: Rule A (only a
 * user who may edit that team's pages), status/publishedAt and translation
 * `content` refused, errors mapped to plain text, and the reload note. The page
 * source is a fake with the real contract (team-scoped, refusing a slug a sibling
 * uses, a move under its own subpage, an unknown parent); the real helpers run in
 * crouton-pages' page-live-source.test.ts, and the real handler files without
 * access in mcpPagesHandlers.test.ts. The schemas are the real tool files'.
 */
import { describe, it, expect, vi } from 'vitest'
import { z } from 'zod'
import { RELOAD_NOTE, movePageTool, updatePageSettingsTool, type PagesToolDeps } from '../server/mcp-pages/lib/tools'

vi.hoisted(() => {
  const g = globalThis as Record<string, unknown>
  g.defineMcpTool = (def: unknown) => def
})
vi.mock('../server/mcp-pages/lib/deps', () => ({ pagesToolDeps: () => ({}), pagesAccess: () => undefined }))

import updatePageSettings from '../server/mcp-pages/tools/update-page-settings'
import movePage from '../server/mcp-pages/tools/move-page'

const ctxA = { userId: 'user_1', tokenId: 'tok1' }
const teams = [
  { id: 'team_A', slug: 'team-a', name: 'Team A' },
  { id: 'team_Z', slug: 'team-z', name: 'Team Z' }
]
const roles: Record<string, string> = { team_A: 'admin', team_Z: 'member' }

interface FakePage { id: string, teamId: string, status: string, parentId: string | null, path: string, settings: Record<string, unknown>, slugs: Record<string, string> }

function isSibling(p: FakePage, page: FakePage): boolean {
  return p !== page && p.teamId === page.teamId && p.parentId === page.parentId
}

/** The real contract: a slug a sibling already uses in that locale clashes. */
function fakeSlugClash(pages: FakePage[], page: FakePage, input: any): { locale: string, slug: string } | undefined {
  for (const [locale, patch] of Object.entries<any>(input.translations ?? {})) {
    if (pages.some(p => patch.slug && isSibling(p, page) && p.slugs[locale] === patch.slug)) return { locale, slug: patch.slug }
  }
  return undefined
}

function fakeApply(page: FakePage, input: any): void {
  const { translations, ...settings } = input
  Object.assign(page.settings, settings)
  for (const [locale, patch] of Object.entries<any>(translations ?? {})) if (patch.slug) page.slugs[locale] = patch.slug
}

/** The real contract: the parent must be in the team and not the page or one of its subpages. */
function fakeParentError(page: FakePage, parent: FakePage | undefined, parentId: string | null): 'parent_not_found' | 'into_own_subpage' | null {
  if (!parentId) return null
  if (!parent) return 'parent_not_found'
  return parent.path.startsWith(page.path) ? 'into_own_subpage' : null
}

function makeDeps() {
  const pages: FakePage[] = [
    { id: 'about', teamId: 'team_A', status: 'published', parentId: null, path: '/about/', settings: {}, slugs: { en: 'about' } },
    { id: 'contact', teamId: 'team_A', status: 'draft', parentId: null, path: '/contact/', settings: {}, slugs: { en: 'contact' } },
    { id: 'child', teamId: 'team_A', status: 'draft', parentId: 'about', path: '/about/child/', settings: {}, slugs: { en: 'child' } },
    { id: 'zpage', teamId: 'team_Z', status: 'draft', parentId: null, path: '/zpage/', settings: {}, slugs: { en: 'z' } }
  ]
  const inTeam = (teamId: string, id: string) => pages.find(p => p.id === id && p.teamId === teamId)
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
      updatePageSettingsForMcp: vi.fn(async (teamId: string, _userId: string, pageId: string, input: any) => {
        const page = inTeam(teamId, pageId)
        if (!page) return { data: null, error: 'page_not_found' as const }
        const clash = fakeSlugClash(pages, page, input)
        if (clash) return { data: null, error: 'slug_taken' as const, slug: clash }
        fakeApply(page, input)
        return { data: { pageId, status: page.status }, error: null }
      }),
      movePageForMcp: vi.fn(async (teamId: string, _userId: string, pageId: string, parentId: string | null, order: number) => {
        const page = inTeam(teamId, pageId)
        if (!page) return { data: null, error: 'page_not_found' as const }
        const error = fakeParentError(page, inTeam(teamId, String(parentId)), parentId)
        if (error) return { data: null, error }
        page.parentId = parentId
        return { data: { pageId, parentId, order }, error: null }
      })
    },
    room: {
      readCollabRoomDoc: vi.fn(async () => ({ doc: null, error: null })),
      updateCollabRoomDoc: vi.fn(async () => ({ doc: null, error: 'unused' }))
    },
    registry: {},
    checkLayout: () => ({ ok: false, errors: ['unused'], warnings: [] }),
    defaultLocale: 'en',
    pageTypes: ['pages:regular', 'pages:landing']
  }
  return { deps, pages }
}

const json = (res: any) => JSON.parse(res.content[0].text)
const settingsSchema = z.object((updatePageSettings as any).inputSchema)
const moveSchema = z.object((movePage as any).inputSchema)

describe('update_page_settings (#4194)', () => {
  // covers: T1 (U1)
  it('passes the settings through and the result keeps the page status, with the reload note', async () => {
    const { deps, pages } = makeDeps()
    const args = { team: 'team-a', pageId: 'about', visibility: 'members' as const, seoTitle: 'About us', config: { hideNav: true } }
    expect(settingsSchema.safeParse(args).success).toBe(true)
    const res = await updatePageSettingsTool(ctxA, args, deps)
    expect(res.isError).toBeUndefined()
    const out = json(res)
    expect(out).toMatchObject({ pageId: 'about', status: 'published', changed: ['visibility', 'seoTitle', 'config'] })
    expect(out.note).toBe(RELOAD_NOTE)
    expect(out.note).toMatch(/reload it before clicking Save/)
    expect(deps.pages.updatePageSettingsForMcp).toHaveBeenCalledWith('team_A', 'user_1', 'about', { visibility: 'members', seoTitle: 'About us', config: { hideNav: true } })
    expect(pages[0]!.status).toBe('published')
    expect(deps.room.updateCollabRoomDoc).not.toHaveBeenCalled()
  })

  // covers: T1 (U3)
  it('status / publishedAt are refused by the schema and by the tool; the page source is never called', async () => {
    const { deps } = makeDeps()
    for (const extra of [{ status: 'published' }, { publishedAt: '2026-01-01' }]) {
      const args = { team: 'team-a', pageId: 'about', visibility: 'members', ...extra }
      expect(settingsSchema.safeParse(args).success, JSON.stringify(extra)).toBe(false)
      const res = await updatePageSettingsTool(ctxA, args as any, deps)
      expect(res.isError).toBe(true)
      expect(res.content[0]!.text).toMatch(/never publishes/)
    }
    expect(deps.teams.findTeam).not.toHaveBeenCalled()
    expect(deps.pages.updatePageSettingsForMcp).not.toHaveBeenCalled()
  })

  // covers: T1
  it('a translation carrying content is refused by the schema', () => {
    expect(settingsSchema.safeParse({ team: 'team-a', pageId: 'about', translations: { en: { title: 'X' } } }).success).toBe(true)
    expect(settingsSchema.safeParse({ team: 'team-a', pageId: 'about', translations: { en: { title: 'X', content: '{}' } } }).success).toBe(false)
  })

  // covers: T1 (U4)
  it('slug_taken → an error naming the slug and the locale', async () => {
    const { deps } = makeDeps()
    const res = await updatePageSettingsTool(ctxA, { team: 'team-a', pageId: 'about', translations: { en: { slug: 'contact' } } }, deps)
    expect(res).toMatchObject({ isError: true, content: [{ text: 'slug "contact" is already used by another page here (en)' }] })
  })

  // covers: T1
  it('an unknown pageType or nothing to change is refused before the page source', async () => {
    const { deps } = makeDeps()
    expect((await updatePageSettingsTool(ctxA, { team: 'team-a', pageId: 'about', pageType: 'nope' }, deps)).content[0]!.text).toMatch(/unknown pageType "nope"/)
    expect((await updatePageSettingsTool(ctxA, { team: 'team-a', pageId: 'about' }, deps)).content[0]!.text).toMatch(/nothing to change/)
    expect((await updatePageSettingsTool(ctxA, { team: 'team-a', pageId: 'about', translations: { en: {} } }, deps)).content[0]!.text).toMatch(/nothing to change/)
    expect(deps.pages.updatePageSettingsForMcp).not.toHaveBeenCalled()
  })

  // covers: T1 (U7)
  it('another team\'s or an unknown page → page not found', async () => {
    const { deps } = makeDeps()
    for (const pageId of ['zpage', 'nope']) {
      const res = await updatePageSettingsTool(ctxA, { team: 'team-a', pageId, visibility: 'members' }, deps)
      expect(res).toMatchObject({ isError: true, content: [{ text: 'page not found' }] })
    }
  })

  // covers: T1 (U8)
  it('no access, an unknown team or a plain member → refused before any page dep is called', async () => {
    const { deps } = makeDeps()
    expect((await updatePageSettingsTool(undefined, { team: 'team-a', pageId: 'about', visibility: 'members' }, deps)).content[0]!.text).toMatch(/Pas accès/)
    for (const team of ['team-z', 'nope', '']) {
      const res = await updatePageSettingsTool(ctxA, { team, pageId: 'zpage', visibility: 'members' }, deps)
      expect(res).toMatchObject({ isError: true, content: [{ text: 'pas accès aux pages de cette équipe' }] })
    }
    expect(deps.pages.updatePageSettingsForMcp).not.toHaveBeenCalled()
  })
})

describe('move_page (#4194)', () => {
  // covers: T1 (U5)
  it('moves the page and returns its new place with the reload note', async () => {
    const { deps, pages } = makeDeps()
    const args = { team: 'team-a', pageId: 'contact', parentId: 'about', order: 0 }
    expect(moveSchema.safeParse(args).success).toBe(true)
    expect(moveSchema.safeParse({ ...args, parentId: null }).success).toBe(true)
    expect(moveSchema.safeParse({ ...args, order: -1 }).success).toBe(false)
    const out = json(await movePageTool(ctxA, args, deps))
    expect(out).toMatchObject({ pageId: 'contact', parentId: 'about', order: 0, note: RELOAD_NOTE })
    expect(deps.pages.movePageForMcp).toHaveBeenCalledWith('team_A', 'user_1', 'contact', 'about', 0)
    expect(pages.find(p => p.id === 'contact')).toMatchObject({ parentId: 'about', status: 'draft' })
  })

  // covers: T1 (U6)
  it('under itself or one of its own subpages → refused', async () => {
    const { deps } = makeDeps()
    for (const parentId of ['about', 'child']) {
      const res = await movePageTool(ctxA, { team: 'team-a', pageId: 'about', parentId, order: 0 }, deps)
      expect(res).toMatchObject({ isError: true, content: [{ text: 'a page can\'t be moved under itself or one of its own subpages' }] })
    }
  })

  // covers: T1 (U7)
  it('another team\'s page → page not found; another team\'s or unknown parent → parent page not found', async () => {
    const { deps } = makeDeps()
    expect((await movePageTool(ctxA, { team: 'team-a', pageId: 'zpage', parentId: null, order: 0 }, deps)).content[0]!.text).toBe('page not found')
    for (const parentId of ['zpage', 'nope']) {
      expect((await movePageTool(ctxA, { team: 'team-a', pageId: 'contact', parentId, order: 0 }, deps)).content[0]!.text).toBe('parent page not found')
    }
  })

  // covers: T1 (U8)
  it('no access, an unknown team or a plain member → refused before any page dep is called', async () => {
    const { deps } = makeDeps()
    expect((await movePageTool(undefined, { team: 'team-a', pageId: 'about', parentId: null, order: 0 }, deps)).content[0]!.text).toMatch(/Pas accès/)
    for (const team of ['team-z', 'nope', '']) {
      const res = await movePageTool(ctxA, { team, pageId: 'zpage', parentId: null, order: 0 }, deps)
      expect(res).toMatchObject({ isError: true, content: [{ text: 'pas accès aux pages de cette équipe' }] })
    }
    expect(deps.pages.movePageForMcp).not.toHaveBeenCalled()
  })
})
