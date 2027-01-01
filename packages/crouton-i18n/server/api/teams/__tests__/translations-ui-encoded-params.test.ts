/**
 * #6087 — the translations-ui routes import their Nuxt server helpers from
 * `nuxt/server` and read route params with `{ decode: true }`, so an encoded
 * address still reaches the lookups decoded on any server runtime.
 *
 * The REAL route handlers, the real `getRouterParam`/`getQuery` from
 * `nuxt/server` and the real team lookup run (helpers/teamFixture); only the
 * request body, the server hooks and the DB-backed lookups are faked.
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
vi.mock('nuxt/server', async orig => ({
  ...(await orig<typeof import('nuxt/server')>()),
  readBody: async () => ({ values: { en: 'x' } }),
  useServerHooks: () => ({ callHook: async () => {} })
}))

installTeamFixture()
const writes = vi.fn(async (..._a: any[]) => ({ id: 't1' }))
const verifyTeamTranslation = vi.fn(async (..._a: any[]) => ({ id: 't1', keyPath: 'a.b' }))
const getTeamBySlugForTranslations = vi.fn(async (..._a: any[]) => ({ id: 'team-a' }))
const getSystemTranslationsWithTeamOverrides = vi.fn(async (..._a: any[]) => [])

vi.stubGlobal('updateTranslation', writes)
vi.stubGlobal('deleteTranslation', writes)
vi.stubGlobal('verifyTeamTranslation', verifyTeamTranslation)
vi.stubGlobal('getTeamBySlugForTranslations', getTeamBySlugForTranslations)
vi.stubGlobal('getSystemTranslationsWithTeamOverrides', getSystemTranslationsWithTeamOverrides)

const load = async (path: string) => (await import(/* @vite-ignore */ path)).default as any
const ev = () => { const e = fakeEvent(); e.context.params.translationId = 'seed%3Ax'; return e }

beforeEach(() => {
  writes.mockClear()
  verifyTeamTranslation.mockClear()
  getTeamBySlugForTranslations.mockClear()
  getSystemTranslationsWithTeamOverrides.mockClear()
  fixture.asked.length = 0
  fixture.pathTeam = 'team-a'
  fixture.roles = { 'team-a': 'admin' }
  fixture.grants = { owner: '*', admin: '*', member: [] }
})

describe('encoded route params reach the lookups decoded (#6087)', () => {
  it('PATCH seed%3Ax looks up seed:x', async () => {
    const h = await load('../[id]/translations-ui/[translationId].patch')
    await h(ev())
    expect(verifyTeamTranslation).toHaveBeenCalledTimes(1)
    expect(verifyTeamTranslation.mock.calls[0]![0]).toBe('seed:x')
  })

  it('DELETE seed%3Ax looks up seed:x', async () => {
    const h = await load('../[id]/translations-ui/[translationId].delete')
    await h(ev())
    expect(verifyTeamTranslation).toHaveBeenCalledTimes(1)
    expect(verifyTeamTranslation.mock.calls[0]![0]).toBe('seed:x')
  })

  it('with-system caf%C3%A9 looks up the team café', async () => {
    const h = await load('../[id]/translations-ui/with-system.get')
    await h({
      context: { params: { id: 'caf%C3%A9' } },
      url: new URL('http://localhost/api/teams/caf%C3%A9/translations-ui/with-system?locale=nl')
    })
    expect(getTeamBySlugForTranslations).toHaveBeenCalledWith('café')
    expect(getSystemTranslationsWithTeamOverrides).toHaveBeenCalledWith('team-a', 'nl')
  })
})
