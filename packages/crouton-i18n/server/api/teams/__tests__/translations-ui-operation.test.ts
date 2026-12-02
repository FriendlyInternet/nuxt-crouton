/**
 * #4728 — the translations-ui routes record their change on the SERVER event.
 *
 * They used to call `useNuxtApp().hooks.callHook('crouton:mutation', …)`. In a
 * server route `useNuxtApp()` throws, the catch swallowed it, and nothing was
 * ever recorded — and `crouton:mutation` only has a browser listener anyway.
 * They now emit `crouton:operation` through `useNitroApp()`, the event every
 * other server emitter uses and the one crouton-events saves.
 *
 * The REAL route handlers and the real team lookup run (helpers/teamFixture);
 * only the Nitro app and the DB writes are stubbed globals.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fixture, installTeamFixture, fakeEvent } from '../../../__tests__/helpers/teamFixture'

vi.mock('#imports', () => ({ useRuntimeConfig: () => ({}) }))
vi.mock('@fyit/crouton-auth/server/utils/useServerAuth', () => ({
  requireServerSession: async () => ({ user: fixture.user, session: { activeOrganizationId: null } }),
  useServerAuth: () => ({})
}))
vi.mock('@fyit/crouton-auth/server/utils/team-auth', async () => {
  const { teamAuthModule } = await import('../../../__tests__/helpers/teamFixture')
  return teamAuthModule()
})

installTeamFixture()
const writes = vi.fn(async (..._a: any[]) => ({ id: 't1' }))
const callHook = vi.fn(async (..._a: any[]) => {})

vi.stubGlobal('readBody', async () => ({ keyPath: 'a.b', category: 'ui', values: { en: 'x' } }))
vi.stubGlobal('getSystemTranslationByKeyPath', async () => null)
vi.stubGlobal('createTranslation', writes)
vi.stubGlobal('updateTranslation', writes)
vi.stubGlobal('deleteTranslation', writes)
vi.stubGlobal('verifyTeamTranslation', async () => ({ id: 't1', keyPath: 'a.b' }))
vi.stubGlobal('useNitroApp', () => ({ hooks: { callHook } }))
vi.stubGlobal('getRouterParam', (e: any, n: string) => e.context.params[n])
vi.stubGlobal('getRouterParams', (e: any) => e.context.params)

const routes = {
  created: '../[id]/translations-ui/index.post',
  updated: '../[id]/translations-ui/[translationId].patch',
  deleted: '../[id]/translations-ui/[translationId].delete'
} as const
const ev = () => { const e = fakeEvent(); e.context.params.translationId = 't1'; return e }
const load = async (path: string) => (await import(/* @vite-ignore */ path)).default as any

beforeEach(() => {
  writes.mockClear()
  callHook.mockReset()
  callHook.mockImplementation(async () => {})
  fixture.asked.length = 0
  fixture.pathTeam = 'team-a'
  fixture.roles = { 'team-a': 'admin' }
  fixture.grants = { owner: '*', admin: '*', member: [] }
})

describe('translations-ui emits crouton:operation (#4728)', () => {
  for (const [verb, path] of Object.entries(routes)) {
    // covers: T3
    it(`${verb}: one crouton:operation call with source, type, team and user`, async () => {
      const h = await load(path)
      await h(ev())
      expect(callHook).toHaveBeenCalledTimes(1)
      expect(callHook).toHaveBeenCalledWith('crouton:operation', expect.objectContaining({
        type: `i18n:translation-ui:${verb}`,
        source: 'crouton-i18n',
        teamId: 'team-a',
        userId: fixture.user.id,
        metadata: expect.objectContaining({ translationId: 't1', keyPath: 'a.b' })
      }))
    })

    // covers: T3
    it(`${verb}: a failing listener does not fail the request`, async () => {
      callHook.mockImplementation(async () => { throw new Error('listener down') })
      const h = await load(path)
      await expect(h(ev())).resolves.toMatchObject({ id: 't1' })
      expect(writes).toHaveBeenCalledTimes(1)
    })
  }
})
