/**
 * #5108 T2 — `save_page`, tool side. The team lookups, the page source and the
 * live room are fakes with the real contracts (team by id or slug; team-scoped
 * page lookup; a real Y.Doc room); the real converter (crouton-collab
 * shared/tiptap-yjs) builds the saved docs. The real page-source write is
 * covered by crouton-pages' page-save-for-mcp.test.ts.
 *
 * The rule: the save dep only ever receives languages that have live text, and
 * nothing is saved for a page outside the team (checked before any room read).
 */
import { describe, it, expect, vi } from 'vitest'
import * as Y from 'yjs'
import { seedYFragment, yFragmentToTiptap } from '@fyit/crouton-collab/shared/tiptap-yjs'
import { RELOAD_NOTE, savePageTool, type PagesToolDeps } from '../server/mcp-pages/lib/tools'

const ctxA = { userId: 'user_1', tokenId: 'tok1' }
const para = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })

/** A live room doc with the given languages' text. */
function liveDoc(texts: Record<string, string>): Y.Doc {
  const doc = new Y.Doc()
  for (const [locale, text] of Object.entries(texts)) seedYFragment(doc, `content-${locale}`, para(text))
  return doc
}

function makeDeps(doc: Y.Doc | null, opts: { translations?: Record<string, unknown>, supportedLocales?: string[] } = {}) {
  const pages = [
    { id: 'p1', teamId: 'team_A', translations: opts.translations ?? { fr: { title: 'Accueil', slug: 'accueil' }, nl: { title: 'Welkom', slug: 'welkom' } } },
    { id: 'pB', teamId: 'team_B', translations: { fr: { title: 'Secret', slug: 'secret' } } }
  ]
  const deps: PagesToolDeps = {
    teams: {
      findTeam: vi.fn(async (x: string) => (x === 'team-a' ? { id: 'team_A', slug: 'team-a', name: 'A' } : null)),
      canEditPages: vi.fn(async () => true),
      listUserTeams: vi.fn(async () => [])
    },
    pages: {
      listTeamPagesForMcp: vi.fn(async (teamId: string) => pages.filter(p => p.teamId === teamId)),
      getStoredPageContentForMcp: vi.fn(async (teamId: string, id: string, locale: string) => {
        const page = pages.find(p => p.id === id && p.teamId === teamId)
        return page ? { id, locale, content: null } : null
      }),
      createPageForMcp: vi.fn(),
      savePageContentForMcp: vi.fn(async (_t: string, _u: string, pageId: string, contents: Record<string, unknown>) => ({
        data: { pageId, saved: Object.keys(contents), before: null, after: {}, metadata: { locales: Object.keys(contents) } }, error: null
      }))
    } as PagesToolDeps['pages'],
    room: {
      readCollabRoomDoc: vi.fn(async () => ({ doc, error: null })),
      updateCollabRoomDoc: vi.fn()
    },
    activity: { record: vi.fn(async () => {}) },
    registry: {},
    checkLayout: () => ({ ok: true, errors: [], warnings: [], notes: [] }),
    defaultLocale: 'fr',
    supportedLocales: opts.supportedLocales ?? ['fr', 'nl'],
    pageTypes: ['pages:regular']
  }
  return deps
}

const body = (res: { content: Array<{ text: string }> }) => JSON.parse(res.content[0]!.text)

describe('save_page (#5108)', () => {
  it('saves every language with live text and returns the reload note', async () => {
    const doc = liveDoc({ fr: 'Bonjour', nl: 'Hallo' })
    const deps = makeDeps(doc)
    const res = await savePageTool(ctxA, { team: 'team-a', pageId: 'p1' }, deps)
    expect(res.isError).toBeUndefined()
    expect(deps.pages.savePageContentForMcp).toHaveBeenCalledTimes(1)
    expect(deps.pages.savePageContentForMcp).toHaveBeenCalledWith('team_A', 'user_1', 'p1', {
      fr: yFragmentToTiptap(doc.getXmlFragment('content-fr')),
      nl: yFragmentToTiptap(doc.getXmlFragment('content-nl'))
    })
    expect(body(res)).toEqual({ pageId: 'p1', saved: ['fr', 'nl'], note: RELOAD_NOTE })
  })

  it('a given language with no live text is skipped, never wiped', async () => {
    const deps = makeDeps(liveDoc({ fr: 'Bonjour' }))
    const res = await savePageTool(ctxA, { team: 'team-a', pageId: 'p1', locales: ['nl'] }, deps)
    expect(deps.pages.savePageContentForMcp).not.toHaveBeenCalled()
    expect(body(res)).toEqual({ saved: [], note: 'nothing to save' })
  })

  it('no live text at all saves nothing', async () => {
    const deps = makeDeps(new Y.Doc())
    const res = await savePageTool(ctxA, { team: 'team-a', pageId: 'p1' }, deps)
    expect(deps.pages.savePageContentForMcp).not.toHaveBeenCalled()
    expect(body(res)).toEqual({ saved: [], note: 'nothing to save' })
    const none = makeDeps(null)
    expect(body(await savePageTool(ctxA, { team: 'team-a', pageId: 'p1' }, none))).toEqual({ saved: [], note: 'nothing to save' })
    expect(none.pages.savePageContentForMcp).not.toHaveBeenCalled()
  })

  it('a page outside the team is not found, before any room read', async () => {
    const deps = makeDeps(liveDoc({ fr: 'Bonjour' }))
    const res = await savePageTool(ctxA, { team: 'team-a', pageId: 'pB' }, deps)
    expect(res.isError).toBe(true)
    expect(res.content[0]!.text).toBe('page not found')
    expect(deps.room.readCollabRoomDoc).not.toHaveBeenCalled()
    expect(deps.pages.savePageContentForMcp).not.toHaveBeenCalled()
  })

  it('a team the user can\'t edit is refused before any page or room read', async () => {
    const deps = makeDeps(liveDoc({ fr: 'Bonjour' }))
    const res = await savePageTool(ctxA, { team: 'team-z', pageId: 'p1' }, deps)
    expect(res.isError).toBe(true)
    expect(deps.pages.getStoredPageContentForMcp).not.toHaveBeenCalled()
    expect(deps.room.readCollabRoomDoc).not.toHaveBeenCalled()
  })

  it('a site language with live text but no saved translation is included when locales is omitted', async () => {
    const deps = makeDeps(liveDoc({ fr: 'Bonjour', en: 'Hello' }), { translations: { fr: { title: 'Accueil', slug: 'accueil' } }, supportedLocales: ['en'] })
    const res = await savePageTool(ctxA, { team: 'team-a', pageId: 'p1' }, deps)
    expect(body(res).saved).toEqual(['fr', 'en'])
    const contents = (deps.pages.savePageContentForMcp as any).mock.calls[0][3]
    expect(Object.keys(contents).sort()).toEqual(['en', 'fr'])
  })

  it('text equal to the saved text: nothing to save, no Activité', async () => {
    const deps = makeDeps(liveDoc({ fr: 'Bonjour' }))
    ;(deps.pages.savePageContentForMcp as any).mockResolvedValue({ data: { pageId: 'p1', saved: [], before: null, after: null, metadata: {} }, error: null })
    const res = await savePageTool(ctxA, { team: 'team-a', pageId: 'p1' }, deps)
    expect(body(res)).toEqual({ saved: [], note: 'nothing to save' })
    expect(deps.activity!.record).not.toHaveBeenCalled()
  })

  it('page_not_found from the write is reported as page not found', async () => {
    const deps = makeDeps(liveDoc({ fr: 'Bonjour' }))
    ;(deps.pages.savePageContentForMcp as any).mockResolvedValue({ data: null, error: 'page_not_found' })
    const res = await savePageTool(ctxA, { team: 'team-a', pageId: 'p1' }, deps)
    expect(res.isError).toBe(true)
    expect(res.content[0]!.text).toBe('page not found')
  })

  /** The languages the save dep received for one call of the tool (sorted), or [] when it wasn't called. */
  async function savedLocales(live: Record<string, string>, locales?: string[]): Promise<string[]> {
    const deps = makeDeps(liveDoc(live), { supportedLocales: ['fr', 'nl', 'de'] })
    await savePageTool(ctxA, { team: 'team-a', pageId: 'p1', locales }, deps)
    const call = (deps.pages.savePageContentForMcp as any).mock.calls[0]
    return Object.keys(call?.[3] ?? {}).sort()
  }

  it.each<{ live: Record<string, string>, locales: string[] | undefined, want: string[] }>([
    { live: { fr: 'Bonjour' }, locales: undefined, want: ['fr'] },
    { live: { fr: 'Bonjour' }, locales: ['fr', 'nl', 'de'], want: ['fr'] },
    { live: { nl: 'Hallo', de: 'Guten Tag' }, locales: undefined, want: ['de', 'nl'] },
    { live: { fr: 'Bonjour', nl: 'Hallo' }, locales: ['nl'], want: ['nl'] }
  ])('rule: the save dep only receives languages with live text ($want)', async ({ live, locales, want }) => {
    expect(await savedLocales(live, locales)).toEqual(want)
  })
})
