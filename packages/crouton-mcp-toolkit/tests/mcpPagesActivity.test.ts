/**
 * #4843 T4 — the page tools' Activité recorder.
 *
 * 1. The real `pagesActivityDeps().record` (lib/activity.ts): looks up the
 *    connection's person by id, calls `crouton:activity` with `source: 'claude'`,
 *    `collection: 'pagesPages'`, no `event`, and never throws.
 * 2. The real wiring: `pagesToolDeps().activity` is set.
 * 3. The rule: every page-source WRITE method the real deps expose (anything not
 *    `list…`/`get…`) has a tool that records exactly one entry on success — a new
 *    write method fails this test until its tool records too. The live-editor
 *    tools (`edit_page`, `add_layout`) save nothing and never record.
 * 4. #5108: `save_page` records one `update` carrying the History metadata
 *    (`locales`, `itemTitle`, `versions`), merged with the connection (`agent`).
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import * as Y from 'yjs'
import { seedYFragment } from '@fyit/crouton-collab/shared/tiptap-yjs'
import {
  addLayoutTool, createPageTool, editPageTool, movePageTool, savePageTool, setHomePageTool, updatePageSettingsTool,
  type PagesToolDeps
} from '../server/mcp-pages/lib/tools'
import { pagesActivityDeps } from '../server/mcp-pages/lib/activity'

vi.mock('@fyit/crouton-auth/server/database/schema/auth', () => ({
  user: { id: 'user.id', name: 'user.name', email: 'user.email' },
  oauthConsent: { id: 'oauthConsent.id', clientId: 'oauthConsent.clientId' },
  oauthClient: { clientId: 'oauthClient.clientId', name: 'oauthClient.name' }
}))
vi.mock('@fyit/crouton-collab/server/utils/collabServerDoc', () => ({
  readCollabRoomDoc: vi.fn(), updateCollabRoomDoc: vi.fn(), signalCollectionChange: vi.fn()
}))
vi.mock('@fyit/crouton-pages/server/utils/page-live-source', () => ({
  createPageForMcp: vi.fn(), getStoredPageContentForMcp: vi.fn(), listTeamPagesForMcp: vi.fn(), setHomePageForMcp: vi.fn(), updatePageSettingsForMcp: vi.fn(), movePageForMcp: vi.fn(), savePageContentForMcp: vi.fn()
}))
vi.mock('@fyit/crouton-layout/app/utils/layout-placement-check', () => ({ checkLayoutForPlacement: vi.fn(), newlyStacked: vi.fn(() => []) }))
vi.mock('#crouton-mcp-toolkit/page-catalog', () => ({ coreBlocks: [], pageTypeMessages: {} }))
vi.mock('../server/mcp-pages/lib/team-lookup', () => ({ pagesTeamDeps: () => ({}) }))

const ctxA = { userId: 'user_1', tokenId: 'tok1' }
const input = { teamId: 'team_A', operation: 'create' as const, itemId: 'p1', after: { id: 'p1' }, userId: 'user_1' }

async function rowsOrThrow(rows: unknown[] | Error): Promise<unknown[]> {
  if (rows instanceof Error) throw rows
  return rows
}

/**
 * A fake `useDB()`: the user lookup returns `rows` (or throws); the consent ⋈ client
 * lookup (#5100, picked by its select columns) returns `consentRows` (or throws).
 */
function stubDb(rows: unknown[] | Error, consentRows: unknown[] | Error = []) {
  const where = vi.fn(() => ({ limit: () => rowsOrThrow(rows) }))
  const consentWhere = vi.fn(() => ({ limit: () => rowsOrThrow(consentRows) }))
  const select = vi.fn((cols: Record<string, unknown>) => ('clientId' in cols
    ? { from: () => ({ leftJoin: () => ({ where: consentWhere }) }) }
    : { from: () => ({ where }) }))
  vi.stubGlobal('useDB', () => ({ select }))
  return { select, where, consentWhere }
}

function stubHook(impl: (...args: unknown[]) => Promise<void> = async () => {}) {
  const callHook = vi.fn(impl)
  vi.stubGlobal('useNitroApp', () => ({ hooks: { callHook } }))
  return callHook
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('pagesActivityDeps().record (#4843)', () => {
  // covers: T4
  it('names the person found by id, as claude-sourced pagesPages, with no event', async () => {
    const { select } = stubDb([{ name: 'Ann', email: 'ann@x' }])
    const callHook = stubHook()
    await pagesActivityDeps().record(input)
    expect(select).toHaveBeenCalledWith({ name: 'user.name', email: 'user.email' })
    expect(callHook).toHaveBeenCalledTimes(1)
    const [hook, payload] = callHook.mock.calls[0]! as [string, Record<string, unknown>]
    expect(hook).toBe('crouton:activity')
    expect(payload).toEqual({
      teamId: 'team_A',
      operation: 'create',
      collection: 'pagesPages',
      itemId: 'p1',
      before: undefined,
      after: { id: 'p1' },
      actor: { userId: 'user_1', name: 'Ann' },
      source: 'claude'
    })
    expect(payload).not.toHaveProperty('event')
  })

  // covers: T4
  it('an empty name falls back to the email; no row gives the id only', async () => {
    stubDb([{ name: '', email: 'ann@x' }])
    let callHook = stubHook()
    await pagesActivityDeps().record(input)
    expect((callHook.mock.calls[0]![1] as any).actor).toEqual({ userId: 'user_1', name: 'ann@x' })
    stubDb([])
    callHook = stubHook()
    await pagesActivityDeps().record(input)
    expect((callHook.mock.calls[0]![1] as any).actor).toEqual({ userId: 'user_1' })
  })

  // covers: T4
  it('a throwing lookup or hook still resolves', async () => {
    stubDb(new Error('db down'))
    stubHook()
    await expect(pagesActivityDeps().record(input)).resolves.toBeUndefined()
    stubDb([{ name: 'Ann', email: 'ann@x' }])
    stubHook(async () => { throw new Error('listener down') })
    await expect(pagesActivityDeps().record(input)).resolves.toBeUndefined()
  })
})

describe('pagesActivityDeps().record names the app connection (#5100)', () => {
  // covers: T4
  it('a consentId found → metadata.agent = { consentId, clientId, name }, still source claude', async () => {
    const { select } = stubDb([{ name: 'Ann', email: 'ann@x' }], [{ clientId: 'cl1', name: 'Claude' }])
    const callHook = stubHook()
    await pagesActivityDeps().record({ ...input, consentId: 'c1' })
    expect(select).toHaveBeenCalledWith({ clientId: 'oauthConsent.clientId', name: 'oauthClient.name' })
    expect(callHook).toHaveBeenCalledTimes(1)
    const payload = callHook.mock.calls[0]![1] as Record<string, unknown>
    expect(payload.source).toBe('claude')
    expect(payload.metadata).toEqual({ agent: { consentId: 'c1', clientId: 'cl1', name: 'Claude' } })
  })

  // covers: T4
  it('a throwing consent lookup still records once, with no metadata', async () => {
    stubDb([{ name: 'Ann', email: 'ann@x' }], new Error('consent down'))
    const callHook = stubHook()
    await pagesActivityDeps().record({ ...input, consentId: 'c1' })
    expect(callHook).toHaveBeenCalledTimes(1)
    const payload = callHook.mock.calls[0]![1] as Record<string, unknown>
    expect(payload).not.toHaveProperty('metadata')
    expect(payload.actor).toEqual({ userId: 'user_1', name: 'Ann' })
  })

  // covers: T4
  it('no consentId → no consent query and no metadata', async () => {
    const { consentWhere } = stubDb([{ name: 'Ann', email: 'ann@x' }], [{ clientId: 'cl1', name: 'Claude' }])
    const callHook = stubHook()
    await pagesActivityDeps().record(input)
    expect(consentWhere).not.toHaveBeenCalled()
    expect(callHook.mock.calls[0]![1]).not.toHaveProperty('metadata')
  })

  // covers: T4
  it('a consent with no client name → agent without a name', async () => {
    stubDb([{ name: 'Ann', email: 'ann@x' }], [{ clientId: 'cl1', name: null }])
    const callHook = stubHook()
    await pagesActivityDeps().record({ ...input, consentId: 'c1' })
    expect((callHook.mock.calls[0]![1] as any).metadata).toEqual({ agent: { consentId: 'c1', clientId: 'cl1', name: undefined } })
  })

  // covers: #5108 T3
  it('a text save\'s metadata (locales / itemTitle / versions) is merged with the agent', async () => {
    stubDb([{ name: 'Ann', email: 'ann@x' }], [{ clientId: 'cl1', name: 'Claude' }])
    const callHook = stubHook()
    const metadata = { itemTitle: 'Accueil', locales: ['fr'], versions: { fr: 'v1' } }
    await pagesActivityDeps().record({ ...input, operation: 'update', consentId: 'c1', metadata })
    const payload = callHook.mock.calls[0]![1] as Record<string, unknown>
    expect(payload.source).toBe('claude')
    expect(payload.metadata).toEqual({ ...metadata, agent: { consentId: 'c1', clientId: 'cl1', name: 'Claude' } })
  })

  // covers: #5108 T3
  it('metadata without a connection is kept as is', async () => {
    stubDb([{ name: 'Ann', email: 'ann@x' }])
    const callHook = stubHook()
    await pagesActivityDeps().record({ ...input, metadata: { locales: ['fr'] } })
    expect((callHook.mock.calls[0]![1] as any).metadata).toEqual({ locales: ['fr'] })
  })
})

const SAVE_METADATA = { itemTitle: 'Accueil', locales: ['fr'], versions: { fr: 'v1' } }

/** A live room whose `content-fr` fragment has text. */
function liveDocWithFr(): Y.Doc {
  const doc = new Y.Doc()
  seedYFragment(doc, 'content-fr', { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Bonjour' }] }] })
  return doc
}

/** Fake page source + room where every write succeeds. */
function makeDeps() {
  const activity = { record: vi.fn(async () => {}) }
  const deps: PagesToolDeps = {
    teams: {
      findTeam: vi.fn(async (x: string) => (x === 'team-a' ? { id: 'team_A', slug: 'team-a', name: 'A' } : null)),
      canEditPages: vi.fn(async () => true),
      listUserTeams: vi.fn(async () => [])
    },
    pages: {
      listTeamPagesForMcp: vi.fn(async () => []),
      getStoredPageContentForMcp: vi.fn(async (_t: string, id: string, locale: string) => ({ id, locale, content: null })),
      createPageForMcp: vi.fn(async () => ({ data: { pageId: 'new1' }, error: null })),
      setHomePageForMcp: vi.fn(async (_t: string, pageId: string) => ({ data: { pageId, status: 'draft', previousOrder: 2, wasHome: false }, error: null })),
      updatePageSettingsForMcp: vi.fn(async (_t: string, _u: string, pageId: string) => ({
        data: { pageId, status: 'draft', before: { visibility: 'public' }, after: { visibility: 'members' } }, error: null
      })),
      movePageForMcp: vi.fn(async (_t: string, _u: string, pageId: string, parentId: string | null, order: number) => ({
        data: { pageId, parentId, order, previousParentId: 'other', previousOrder: 3 }, error: null
      })),
      savePageContentForMcp: vi.fn(async (_t: string, _u: string, pageId: string, contents: Record<string, unknown>) => ({
        data: { pageId, saved: Object.keys(contents), before: { translations: {} }, after: { translations: {} }, metadata: SAVE_METADATA }, error: null
      }))
    },
    room: {
      readCollabRoomDoc: vi.fn(async () => ({ doc: liveDocWithFr(), error: null })),
      updateCollabRoomDoc: vi.fn(async (_r: unknown, mutate: (d: Y.Doc) => void) => {
        const doc = new Y.Doc()
        doc.transact(() => mutate(doc))
        return { doc, error: null }
      })
    },
    activity,
    registry: {},
    checkLayout: () => ({ ok: true, tree: { type: 'block', id: 'x' }, errors: [], warnings: [], notes: [] }),
    defaultLocale: 'en',
    pageTypes: ['pages:regular']
  }
  return { deps, activity }
}

const para = { type: 'paragraph', content: [{ type: 'text', text: 'Hi' }] }

/** Each page-source write method → its tool, run once with a successful input. */
const WRITE_TOOLS: Record<string, (deps: PagesToolDeps) => Promise<unknown>> = {
  createPageForMcp: deps => createPageTool(ctxA, { team: 'team-a', locale: 'en', title: 'New', slug: 'new' }, deps),
  setHomePageForMcp: deps => setHomePageTool(ctxA, { team: 'team-a', pageId: 'p1' }, deps),
  updatePageSettingsForMcp: deps => updatePageSettingsTool(ctxA, { team: 'team-a', pageId: 'p1', visibility: 'members' }, deps),
  movePageForMcp: deps => movePageTool(ctxA, { team: 'team-a', pageId: 'p1', parentId: null, order: 0 }, deps),
  savePageContentForMcp: deps => savePageTool(ctxA, { team: 'team-a', pageId: 'p1', locales: ['fr'] }, deps)
}

describe('every page write Claude saves records exactly one Activité entry (#4843)', () => {
  // covers: T4
  it('the real deps wire activity', async () => {
    vi.stubGlobal('useAppConfig', () => ({}))
    vi.stubGlobal('useRuntimeConfig', () => ({}))
    const { pagesToolDeps } = await import('../server/mcp-pages/lib/deps')
    const real = pagesToolDeps()
    expect(real.activity).toBeDefined()
    expect(typeof real.activity!.record).toBe('function')
  })

  // covers: T4
  it('the real page source\'s write methods are exactly the ones covered here', async () => {
    vi.stubGlobal('useAppConfig', () => ({}))
    vi.stubGlobal('useRuntimeConfig', () => ({}))
    const { pagesToolDeps } = await import('../server/mcp-pages/lib/deps')
    const writes = Object.keys(pagesToolDeps().pages).filter(k => !k.startsWith('list') && !k.startsWith('get')).sort()
    expect(writes).toEqual(Object.keys(WRITE_TOOLS).sort())
  })

  for (const [method, run] of Object.entries(WRITE_TOOLS)) {
    // covers: T4
    it(`${method}: its tool records once under the connection's person`, async () => {
      const { deps, activity } = makeDeps()
      const res = await run(deps) as { isError?: boolean }
      expect(res.isError).toBeUndefined()
      expect(deps.pages[method as keyof PagesToolDeps['pages']]).toHaveBeenCalledTimes(1)
      expect(activity.record).toHaveBeenCalledTimes(1)
      // #5100 T5: the connection travels with it
      expect(activity.record).toHaveBeenCalledWith(expect.objectContaining({ userId: 'user_1', teamId: 'team_A', consentId: 'tok1' }))
    })
  }

  // covers: T4
  it('edit_page and add_layout change the open editor only and never record', async () => {
    const { deps, activity } = makeDeps()
    const edited = await editPageTool(ctxA, { team: 'team-a', pageId: 'p1', locale: 'en', action: 'insert', index: 0, blocks: [para] }, deps)
    const placed = await addLayoutTool(ctxA, { team: 'team-a', pageId: 'p1', locale: 'en', index: 0, layout: {} }, deps)
    expect(edited.isError).toBeUndefined()
    expect(placed.isError).toBeUndefined()
    expect(deps.room.updateCollabRoomDoc).toHaveBeenCalledTimes(2)
    expect(activity.record).not.toHaveBeenCalled()
  })

  // covers: #5108 T3
  it('save_page records one update with the save\'s History metadata', async () => {
    const { deps, activity } = makeDeps()
    await savePageTool(ctxA, { team: 'team-a', pageId: 'p1' }, { ...deps, supportedLocales: ['fr', 'nl'] })
    expect(activity.record).toHaveBeenCalledTimes(1)
    expect(activity.record).toHaveBeenCalledWith(expect.objectContaining({
      operation: 'update', itemId: 'p1', teamId: 'team_A', userId: 'user_1', consentId: 'tok1', metadata: SAVE_METADATA
    }))
  })

  // covers: #5108 T3
  it('save_page with nothing to save records nothing', async () => {
    const { deps, activity } = makeDeps()
    ;(deps.room.readCollabRoomDoc as any).mockResolvedValue({ doc: new Y.Doc(), error: null })
    await savePageTool(ctxA, { team: 'team-a', pageId: 'p1', locales: ['fr'] }, deps)
    expect(deps.pages.savePageContentForMcp).not.toHaveBeenCalled()
    const unchanged = makeDeps()
    ;(unchanged.deps.pages.savePageContentForMcp as any).mockResolvedValue({ data: { pageId: 'p1', saved: [], before: null, after: null, metadata: {} }, error: null })
    await savePageTool(ctxA, { team: 'team-a', pageId: 'p1', locales: ['fr'] }, unchanged.deps)
    expect(activity.record).not.toHaveBeenCalled()
    expect(unchanged.activity.record).not.toHaveBeenCalled()
  })
})
