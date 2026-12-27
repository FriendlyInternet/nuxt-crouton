/**
 * #5863 T2 — GET /api/teams/:id/pages-unsaved: members only, one call to the
 * co-editing service, and it says so when it could not ask.
 *
 * The handler runs for real with the real rule (../server-collab/pages-unsaved)
 * on real Yjs rooms. Mocked: `resolveTeamAndCheckMembership` (the real one is
 * proven in crouton-auth's tests), drizzle (a recorder over in-memory rows), and
 * the Nitro globals `useDB` / `useAppConfig` / `useRuntimeConfig` /
 * `listCollabRoomStates` (the real room list is proven in crouton-collab's
 * collab-server-doc tests), as in ./page-discard-live.test.ts.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import * as Y from 'yjs'
import { seedYFragment, tiptapToYFragment, yFragmentToTiptap, hasFragmentContent } from '@fyit/crouton-collab/shared/tiptap-yjs'

const h = vi.hoisted(() => {
  const g = globalThis as any
  g.defineEventHandler = (fn: any) => fn
  g.createError = (err: any) => Object.assign(new Error(err?.statusText || 'error'), err)
  return {
    outsider: false,
    rows: [] as any[],
    listCalls: [] as any[],
    listResult: null as any,
    selected: [] as any[]
  }
})

vi.mock('drizzle-orm', () => ({
  eq: (a: any, b: any) => ({ op: 'eq', a, b })
}))
vi.mock('../collections/pages/server/database/schema', () => ({
  pagesPages: {
    id: 'id', teamId: 'teamId', pageType: 'pageType', translations: 'translations', title: 'title',
    slug: 'slug', seoTitle: 'seoTitle', seoDescription: 'seoDescription', content: 'content'
  }
}))
vi.mock('@fyit/crouton-auth/server/utils/team', () => ({
  resolveTeamAndCheckMembership: async () => {
    if (h.outsider) throw Object.assign(new Error('Not a member of this team'), { status: 403, statusCode: 403 })
    return { team: { id: 'team_1' }, user: { id: 'u1' }, membership: { role: 'member' } }
  }
}))

const g = globalThis as any
g.yFragmentToTiptap = yFragmentToTiptap
g.hasFragmentContent = hasFragmentContent
g.useAppConfig = () => ({ croutonApps: { pages: { id: 'pages', pageTypes: [{ id: 'footer', hasBlockContent: true }] } } })
g.useRuntimeConfig = () => ({ croutonI18n: { defaultLocale: 'en' } })
g.listCollabRoomStates = async (ref: any) => {
  h.listCalls.push(ref)
  return h.listResult
}
g.useDB = () => ({
  select: (fields: any) => {
    h.selected.push(fields)
    let cond: any
    const chain: any = {
      from: () => chain,
      where: (c: any) => { cond = c; return chain },
      then: (res: any, rej: any) => Promise.resolve(h.rows.filter(r => !cond || r[cond.a] === cond.b)).then(res, rej)
    }
    return chain
  }
})

const { default: handler } = await import('../server-collab/pages-unsaved.get')

const para = (t: string) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] })
const doc = (...content: unknown[]) => ({ type: 'doc', content })
const SAVED = doc(para('Saved'))

const pageRow = (id: string, teamId = 'team_1') =>
  ({ id, teamId, pageType: 'pages:regular', translations: { en: { title: id, content: JSON.stringify(SAVED) } } })

function liveRoom(id: string, typed: boolean) {
  const ydoc = new Y.Doc()
  seedYFragment(ydoc, 'content-en', SAVED)
  if (typed) tiptapToYFragment(doc(para('Typed')), ydoc.getXmlFragment('content-en'))
  return { roomId: `pagesPages-${id}`, updatedAt: 1, state: Y.encodeStateAsUpdate(ydoc) }
}

const call = () => (handler as any)({ __params: { id: 'team_1' } })

beforeEach(() => {
  h.outsider = false
  h.listCalls = []
  h.selected = []
  h.rows = [pageRow('P1'), pageRow('P2'), pageRow('X', 'team_2')]
  h.listResult = { available: true, rooms: [liveRoom('P1', true), liveRoom('P2', false), liveRoom('X', true)], truncated: false }
})

describe('GET pages-unsaved (#5863 T2)', () => {
  it('answers the unsaved pages of the caller\'s team only', async () => {
    await expect(call()).resolves.toEqual({ live: 'ok', pageIds: ['P1'] })
    expect(h.selected[0]).toHaveProperty('translations')
    expect(h.selected[0]).toHaveProperty('content')
  })

  it('a non-member is refused as the page list refuses (403), and the co-editing service is not asked', async () => {
    h.outsider = true
    await expect(call()).rejects.toMatchObject({ status: 403 })
    expect(h.listCalls).toEqual([])
    expect(h.selected).toEqual([])
  })

  it('co-editing unavailable → 200 { live: "unavailable", pageIds: [] }, never an empty "all saved"', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    h.listResult = { available: false, reason: 'collab worker answered 401' }
    await expect(call()).resolves.toEqual({ live: 'unavailable', pageIds: [] })
    expect(warn).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })

  it('a cut room list passes truncated: true on with the ids found, logged once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    h.listResult = { ...h.listResult, truncated: true }
    await expect(call()).resolves.toEqual({ live: 'ok', pageIds: ['P1'], truncated: true })
    expect(warn).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })

  it('a team with 50 pages makes exactly one listCollabRoomStates call', async () => {
    h.rows = Array.from({ length: 50 }, (_, i) => pageRow(`P${i}`))
    h.listResult = { available: true, rooms: h.rows.map((r, i) => liveRoom(r.id, i % 10 === 0)), truncated: false }
    const res = await call()
    expect(h.listCalls).toEqual([{ teamId: 'team_1', roomType: 'pagesPages' }])
    expect(res).toEqual({ live: 'ok', pageIds: ['P0', 'P10', 'P20', 'P30', 'P40'] })
  })
})
