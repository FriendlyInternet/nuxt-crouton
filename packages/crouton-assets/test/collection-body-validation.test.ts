import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const hoisted = vi.hoisted(() => ({
  member: { team: { id: 't1' }, user: { id: 'u1' }, membership: { role: 'admin' } },
  create: vi.fn(async (d: any) => d),
  body: undefined as unknown
}))

vi.mock('@fyit/crouton-auth/server/utils/team', () => ({ resolveTeamAndCheckMembership: async () => hoisted.member }))
// can() (#4108): the caller is an admin, which has collections:manage with no site config
vi.mock('@fyit/crouton-auth/server/utils/team-auth', () => ({
  can: async (_t: string, _u: string, action: string) => action === 'collections:manage'
}))
vi.mock('../collections/assets/server/database/queries', () => ({ createCroutonAsset: hoisted.create, updateCroutonAsset: vi.fn() }))
// The real `nuxt/server` module (#6123); the body is steered and the Activité hook (#4785) is a no-op here
vi.mock('nuxt/server', async orig => ({
  ...(await orig<typeof import('nuxt/server')>()),
  readValidatedBody: async (_e: any, parse: (b: unknown) => unknown) => parse(hoisted.body),
  useServerHooks: () => ({ callHook: () => Promise.resolve() })
}))

beforeEach(() => {
  hoisted.create.mockClear()
})
afterEach(() => vi.unstubAllGlobals())

const run = async () => (await import('../collections/assets/server/api/teams/[id]/crouton-assets/index.post')).default({})

describe('assets body validation (#3377)', () => {
  it('rejects a wrong-typed size', async () => {
    hoisted.body = { filename: 'a.png', pathname: 'a.png', size: 'big' }
    await expect(run()).rejects.toThrow()
    expect(hoisted.create).not.toHaveBeenCalled()
  })

  it('ignores a client-supplied userId', async () => {
    hoisted.body = { filename: 'a.png', pathname: 'a.png', size: 10, userId: 'evil', teamId: 'other' }
    await run()
    const arg = hoisted.create.mock.calls[0]![0]
    expect(arg.userId).toBe('u1')
    expect(arg.teamId).toBe('t1')
  })
})
