import { describe, it, expect, vi } from 'vitest'
import { fixture, installTeamFixture, fakeEvent } from './helpers/teamFixture'

// Moved unchanged from collection-events-write.test.ts when the browser write
// endpoint was removed (#4831): the read routes stay, and so does their gate.
vi.mock('#imports', () => ({ useRuntimeConfig: () => ({}) }))
vi.mock('@fyit/crouton-auth/server/utils/useServerAuth', () => ({
  requireServerSession: async () => ({ user: fixture.user, session: { activeOrganizationId: null } }),
  useServerAuth: () => ({})
}))
// requireCan (#4108): real team check, action answered like can() with no site config
vi.mock('@fyit/crouton-auth/server/utils/team-auth', async () => {
  const { teamAuthModule } = await import('./helpers/teamFixture')
  return teamAuthModule()
})

// The real `nuxt/server` module (#6123); the routes import getQuery from it, so the
// query and the runtime config are steered there.
vi.mock('nuxt/server', async orig => ({
  ...(await orig<typeof import('nuxt/server')>()),
  useRuntimeConfig: () => ({ public: { croutonEvents: { snapshotUserName: true } } }),
  getQuery: () => ({})
}))

installTeamFixture()

describe('events read routes are admin-only', () => {
  const routes = [
    '../api/teams/[id]/crouton-events/index.get',
    '../api/teams/[id]/crouton-events/export.get',
    '../api/teams/[id]/crouton-operations/index.get'
  ]
  for (const r of routes) {
    it(`${r}: member 403, admin of another team 403, admin passes the gate`, async () => {
      fixture.pathTeam = 'team-a'
      const h = (await import(/* @vite-ignore */ r)).default as any
      fixture.roles = { 'team-a': 'member' }
      await expect(h(fakeEvent())).rejects.toSatisfy((e: any) => (e.statusCode ?? e.status) === 403)
      fixture.roles = { 'team-b': 'admin' }
      await expect(h(fakeEvent())).rejects.toSatisfy((e: any) => (e.statusCode ?? e.status) === 403)
      fixture.roles = { 'team-a': 'admin' }
      fixture.asked.length = 0
      // Past the gate the handler touches the (fake) query builder; any non-403 outcome proves access.
      const out = await h(fakeEvent()).then(() => ({}), (e: unknown) => Object(e))
      expect([out.statusCode, out.status]).not.toContain(403)
      expect(fixture.asked).toEqual(['activity:view'])
    })
  }
})
